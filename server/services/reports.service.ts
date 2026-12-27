import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import QRCode from 'qrcode';
import {
  BatchStudentProfileBundle,
  BatchStudentProfilesIssuedPayload,
  DegreeTrack,
  DocumentQrLookupPayload,
  GradeRow,
  GradeStatus,
  GraduationEligibilityStatus,
  GraduationPipelineCandidate,
  GraduationPipelineResponse,
  IssuedDocumentSummary,
  LifecycleTransitionLog,
  PublicVerifyResult,
  ReportFormMeta,
  ReportFormType,
  RoleCode,
  StudentLifecycleState,
  StudentProfileQrPayload,
  StudentRecord,
  ThesisRecord,
  VerifiedDocumentPayload,
} from '../../src/types/sis';
import { computeAppreciation, computeGpaLetterGrade, computeLetterGrade } from '../../src/utils/grades';
import { getJwtSecret, writeAuditLog } from '../auth';
import { AcademicParameters, getAcademicParameters } from './academic-params';
import { Decree501Error } from './decree501.service';
import { enqueueGraduationPackageIssuedNotification } from './notification.service';

const STU_QR_TOKEN_RE = /^STUQR1\.([A-Za-z0-9_-]{20,700})\.([A-Za-z0-9_-]{43})$/;
const STUDENT_QR_TTL_SECONDS = 365 * 24 * 60 * 60;

function getStudentQrSigningKey(): string {
  const envKey = process.env.QR_SIGNING_SECRET?.trim();
  if (envKey && envKey.length >= 16) {
    return envKey;
  }
  return getJwtSecret();
}

export function computeDocumentHmacDigest(params: {
  hash: string;
  serialNo: string;
  formType: string;
  targetId: string;
  issuedAt: string;
}): string {
  const canonical = `${params.hash}|${params.serialNo}|${params.formType}|${params.targetId}|${params.issuedAt}`;
  return crypto
    .createHmac('sha256', getStudentQrSigningKey())
    .update(canonical)
    .digest('base64url');
}

export function verifyDocumentHmacDigest(params: {
  hash: string;
  serialNo: string;
  formType: string;
  targetId: string;
  issuedAt: string;
  providedDigest: string;
}): boolean {
  const expected = computeDocumentHmacDigest({
    hash: params.hash,
    serialNo: params.serialNo,
    formType: params.formType,
    targetId: params.targetId,
    issuedAt: params.issuedAt,
  });
  const a = Buffer.from(params.providedDigest, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const ALLOWED_STUDENT_FORM_TYPES = new Set<ReportFormType>([
  'official_transcript',
  'graduation_certificate',
  'enrollment_certificate',
  'thesis_proposal_form',
  'periodic_progress_report',
  'defense_committee_formation',
  'defense_verdict_minutes',
  'suspension_request_form',
  'course_withdrawal_form',
  'incomplete_course_form',
  'file_withdrawal_form',
]);

function buildSerialNo(formType: ReportFormType, hash: string, issuedAt: string): string {
  const year = issuedAt.slice(0, 4) || String(new Date().getFullYear());
  const shortHash = hash.slice(0, 6).toUpperCase();
  switch (formType) {
    case 'graduation_certificate':
      return `GRAD-${year}-${shortHash}`;
    case 'enrollment_certificate':
      return `ENR-${year}-${shortHash}`;
    case 'official_transcript':
      return `TRN-${year}-${shortHash}`;
    case 'course_results_roster':
      return `CRS-${year}-${shortHash}`;
    case 'batch_student_profiles':
      return `BAT-${year}-${shortHash}`;
    case 'student_profile_credential':
      return `IDQR-${year}-${shortHash}`;
    case 'suspension_request_form':
      return `SUSP-${year}-${shortHash}`;
    case 'course_withdrawal_form':
      return `WDR-${year}-${shortHash}`;
    case 'incomplete_course_form':
      return `INC-${year}-${shortHash}`;
    case 'file_withdrawal_form':
      return `FILE-${year}-${shortHash}`;
    default:
      return `DOC-${year}-${shortHash}`;
  }
}

export const GRADUATION_ELIGIBILITY_FORM_TYPES = new Set<ReportFormType>([
  'graduation_certificate',
  'official_transcript',
]);

const COMPOSITE_ELIGIBILITY_SELECT_SQL = `
  SELECT s.id as student_id, s.current_state, s.cumulative_gpa, s.earned_credits,
         s.comprehensive_exam_passed, s.financial_hold,
         s.clearance_completed, s.clearance_completed_at, s.clearance_decree_ref, s.clearance_notes,
         p.degree_track, p.required_credits, p.min_graduation_gpa,
         t.id as thesis_id, t.proposal_approved_at, t.plagiarism_pct, t.verdict, t.revisions_completed_at,
         COALESCE((
           SELECT COUNT(*)
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           LEFT JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.student_id = s.id AND c.is_remedial = 1 AND COALESCE(g.is_passed, 0) = 0
         ), 0) as unpassed_remedial_cnt,
         COALESCE((
           SELECT COUNT(*)
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           WHERE ce.student_id = s.id AND c.is_remedial = 0 AND ce.is_barred_from_exam = 1 AND ce.has_approved_excuse = 0
         ), 0) as active_barring_cnt,
         COALESCE((
           SELECT COUNT(*)
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.student_id = s.id
         ), 0) as total_grades_cnt,
         COALESCE((
           SELECT SUM(CASE WHEN g.status != 'LOCKED_BY_COLLEGE' THEN 1 ELSE 0 END)
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.student_id = s.id
         ), 0) as unlocked_grades_cnt,
         COALESCE((
           SELECT COUNT(*)
           FROM grade_override_requests gor
           WHERE gor.student_id = s.id AND gor.status = 'PENDING_DEPT_APPROVAL'
         ), 0) as pending_overrides_cnt,
         COALESCE((
           SELECT ROUND(
             COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
             COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
             2
           )
           FROM tuition_ledger_entries tle
           WHERE tle.student_id = s.id
         ), 0) as tuition_balance_due,
         COALESCE((
           SELECT COUNT(*)
           FROM document_reissue_requests drr
           WHERE drr.student_id = s.id AND drr.status IN ('PENDING_FEE', 'FEE_ASSESSED')
         ), 0) as unpaid_reissue_cnt,
         COALESCE((
           SELECT COUNT(*)
           FROM program_study_plan_courses psp
           JOIN courses c ON c.id = psp.course_id
           WHERE psp.program_id = s.program_id
             AND c.is_remedial = 0
             AND psp.requirement_type NOT IN ('REMEDIAL', 'THESIS')
             AND (psp.is_mandatory = 1 OR psp.requirement_type IN ('GENERAL', 'CORE_MANDATORY', 'RESEARCH_SEMINAR'))
             AND NOT EXISTS (
               SELECT 1
               FROM course_enrollments ce
               JOIN grades g ON g.enrollment_id = ce.id
               WHERE ce.student_id = s.id
                 AND ce.course_id = psp.course_id
                 AND g.is_passed = 1
             )
         ), 0) as missing_mandatory_courses_cnt
  FROM students s
  JOIN academic_programs p ON p.id = s.program_id
  LEFT JOIN theses t ON t.student_id = s.id
`;

function buildEligibilityFromCompositeRow(
  row: Record<string, unknown>,
  academicParams: AcademicParameters
): GraduationEligibilityStatus {
  const studentId = String(row.student_id);
  const currentState = String(row.current_state) as StudentLifecycleState;
  const degreeTrack = String(row.degree_track) as DegreeTrack;
  const earnedCredits = Number(row.earned_credits ?? 0);
  const requiredCredits = Number(row.required_credits ?? 0);
  const cumulativeGpa = Number(row.cumulative_gpa ?? 0);
  const minGraduationGpa = Number(row.min_graduation_gpa ?? 70);
  const comprehensiveExamRequired = degreeTrack === DegreeTrack.DOCTORATE;
  const comprehensiveExamPassed = Number(row.comprehensive_exam_passed) === 1;
  const financialHold = Number(row.financial_hold) === 1;
  const clearanceCompleted = Number(row.clearance_completed) === 1;
  const clearanceCompletedAt = row.clearance_completed_at ? String(row.clearance_completed_at) : null;
  const clearanceDecreeRef = row.clearance_decree_ref ? String(row.clearance_decree_ref) : null;
  const clearanceNotes = row.clearance_notes ? String(row.clearance_notes) : null;

  const unpassedRemedialCount = Number(row.unpassed_remedial_cnt ?? 0);
  const activeAttendanceBarringCount = Number(row.active_barring_cnt ?? 0);

  const thesisExists = Boolean(row.thesis_id);
  const thesisProposalApproved = Boolean(row.proposal_approved_at);
  const thesisVerdict = row.verdict ? String(row.verdict) : null;
  const revisionsCompleted =
    thesisVerdict === 'APPROVED_MINOR_REVISIONS'
      ? Boolean(row.revisions_completed_at)
      : true;
  const plagiarismPct =
    row.plagiarism_pct !== null && row.plagiarism_pct !== undefined
      ? Number(row.plagiarism_pct)
      : null;
  const plagiarismOk =
    plagiarismPct === null || plagiarismPct <= academicParams.maxPlagiarismPct;
  const verdictApproved =
    thesisVerdict === 'APPROVED_AS_IS' ||
    (thesisVerdict === 'APPROVED_MINOR_REVISIONS' && revisionsCompleted);

  const totalGradesCount = Number(row.total_grades_cnt ?? 0);
  const unlockedGradesCount = Number(row.unlocked_grades_cnt ?? 0);
  const pendingGradeOverridesCount = Number(row.pending_overrides_cnt ?? 0);
  const tuitionBalanceDue = Math.round(Number(row.tuition_balance_due ?? 0) * 100) / 100;
  const unpaidReissueRequestsCount = Number(row.unpaid_reissue_cnt ?? 0);
  const missingMandatoryCoursesCount = Number(row.missing_mandatory_courses_cnt ?? 0);

  const isGraduated = currentState === StudentLifecycleState.GRADUATED;
  const requirementsCompleted =
    earnedCredits >= requiredCredits &&
    cumulativeGpa >= minGraduationGpa &&
    unpassedRemedialCount === 0 &&
    missingMandatoryCoursesCount === 0 &&
    activeAttendanceBarringCount === 0 &&
    (!comprehensiveExamRequired || comprehensiveExamPassed) &&
    thesisExists &&
    thesisProposalApproved &&
    plagiarismOk &&
    verdictApproved;
  const gradesApproved =
    totalGradesCount > 0 && unlockedGradesCount === 0 && pendingGradeOverridesCount === 0;
  const feesPaidInFull =
    !financialHold && tuitionBalanceDue <= 0.009 && unpaidReissueRequestsCount === 0;

  const blockersAr: string[] = [];
  const blockersEn: string[] = [];

  if (!isGraduated) {
    blockersAr.push(`حالة الطالب الحالية ليست «خريج» (${currentState})`);
    blockersEn.push(`Student lifecycle status is not GRADUATED (${currentState})`);
  }

  if (!requirementsCompleted) {
    const reqReasonsAr: string[] = [];
    const reqReasonsEn: string[] = [];
    if (earnedCredits < requiredCredits) {
      reqReasonsAr.push(`الوحدات المنجزة (${earnedCredits}/${requiredCredits})`);
      reqReasonsEn.push(`credits (${earnedCredits}/${requiredCredits})`);
    }
    if (cumulativeGpa < minGraduationGpa) {
      reqReasonsAr.push(`المعدل التراكمي (${cumulativeGpa.toFixed(2)}% < ${minGraduationGpa.toFixed(2)}%)`);
      reqReasonsEn.push(`GPA (${cumulativeGpa.toFixed(2)}% < ${minGraduationGpa.toFixed(2)}%)`);
    }
    if (unpassedRemedialCount > 0) {
      reqReasonsAr.push(`مقررات استدراكية غير مجتازة (${unpassedRemedialCount})`);
      reqReasonsEn.push(`unpassed remedial courses (${unpassedRemedialCount})`);
    }
    if (missingMandatoryCoursesCount > 0) {
      reqReasonsAr.push(`مقررات خطة دراسية إجبارية غير مجتازة (${missingMandatoryCoursesCount})`);
      reqReasonsEn.push(`unpassed mandatory study plan courses (${missingMandatoryCoursesCount})`);
    }
    if (activeAttendanceBarringCount > 0) {
      reqReasonsAr.push(`حرمان غياب غير معذور (${activeAttendanceBarringCount})`);
      reqReasonsEn.push(`unexcused attendance barring (${activeAttendanceBarringCount})`);
    }
    if (comprehensiveExamRequired && !comprehensiveExamPassed) {
      reqReasonsAr.push('عدم اجتياز الامتحان الشامل للدكتوراه');
      reqReasonsEn.push('Ph.D. comprehensive exam not passed');
    }
    if (!thesisExists || !thesisProposalApproved || !verdictApproved) {
      reqReasonsAr.push('عدم إجازة مناقشة الرسالة أو اعتماد التعديلات النهائية');
      reqReasonsEn.push('thesis defense verdict or required revisions not finalized');
    } else if (!plagiarismOk) {
      reqReasonsAr.push(`تجاوز نسبة الاقتباس المسموحة (${plagiarismPct}% > ${academicParams.maxPlagiarismPct}%)`);
      reqReasonsEn.push(`plagiarism above cap (${plagiarismPct}% > ${academicParams.maxPlagiarismPct}%)`);
    }
    blockersAr.push(`عدم استكمال متطلبات التخرج: ${reqReasonsAr.join('، ')}`);
    blockersEn.push(`Incomplete graduation requirements: ${reqReasonsEn.join(', ')}`);
  }

  if (!gradesApproved) {
    const gradeReasonsAr: string[] = [];
    const gradeReasonsEn: string[] = [];
    if (totalGradesCount === 0) {
      gradeReasonsAr.push('لا توجد درجات مقررات مرصودة');
      gradeReasonsEn.push('no recorded course grades');
    }
    if (unlockedGradesCount > 0) {
      gradeReasonsAr.push(`${unlockedGradesCount} نتيجة غير مقفلة باعتماد الكلية`);
      gradeReasonsEn.push(`${unlockedGradesCount} grade(s) not locked by college`);
    }
    if (pendingGradeOverridesCount > 0) {
      gradeReasonsAr.push(`${pendingGradeOverridesCount} طلب تعديل/مراجعة درجة معلق`);
      gradeReasonsEn.push(`${pendingGradeOverridesCount} pending grade override request(s)`);
    }
    blockersAr.push(`النتائج غير معتمدة بالكامل: ${gradeReasonsAr.join('، ')}`);
    blockersEn.push(`Course grades not fully approved: ${gradeReasonsEn.join(', ')}`);
  }

  if (!feesPaidInFull) {
    const feeReasonsAr: string[] = [];
    const feeReasonsEn: string[] = [];
    if (financialHold) {
      feeReasonsAr.push('حجز مالي نشط على الملف');
      feeReasonsEn.push('active financial hold');
    }
    if (tuitionBalanceDue > 0.009) {
      feeReasonsAr.push(`رصيد رسوم غير مدفوع (${tuitionBalanceDue.toFixed(2)} د.ل)`);
      feeReasonsEn.push(`unpaid tuition balance (${tuitionBalanceDue.toFixed(2)} LYD)`);
    }
    if (unpaidReissueRequestsCount > 0) {
      feeReasonsAr.push(`رسوم إعادة استخراج غير مدفوعة (${unpaidReissueRequestsCount})`);
      feeReasonsEn.push(`unpaid document reissue request(s) (${unpaidReissueRequestsCount})`);
    }
    blockersAr.push(`الرسوم المالية غير مسددة بالكامل: ${feeReasonsAr.join('، ')}`);
    blockersEn.push(`Financial obligations not settled in full: ${feeReasonsEn.join(', ')}`);
  }

  if (!clearanceCompleted) {
    blockersAr.push('لم يتم إتمام واعتماد إخلاء الطرف الإداري والمكتبي');
    blockersEn.push('Administrative and library graduation clearance not completed');
  }

  return {
    studentId,
    eligible:
      isGraduated &&
      requirementsCompleted &&
      gradesApproved &&
      feesPaidInFull &&
      clearanceCompleted,
    checks: {
      isGraduated,
      requirementsCompleted,
      gradesApproved,
      feesPaidInFull,
      clearanceCompleted,
    },
    details: {
      earnedCredits,
      requiredCredits,
      cumulativeGpa,
      minGraduationGpa,
      unpassedRemedialCount,
      activeAttendanceBarringCount,
      comprehensiveExamRequired,
      comprehensiveExamPassed,
      thesisExists,
      thesisProposalApproved,
      thesisVerdict,
      revisionsCompleted,
      plagiarismPct,
      maxPlagiarismPct: academicParams.maxPlagiarismPct,
      totalGradesCount,
      unlockedGradesCount,
      pendingGradeOverridesCount,
      financialHold,
      tuitionBalanceDue,
      unpaidReissueRequestsCount,
      missingMandatoryCoursesCount,
      clearanceCompleted,
      clearanceCompletedAt,
      clearanceDecreeRef,
      clearanceNotes,
    },
    blockersAr,
    blockersEn,
  };
}

export function evaluateGraduationDocumentEligibility(
  db: Database.Database,
  studentId: string,
  cachedAcademicParams?: AcademicParameters
): GraduationEligibilityStatus {
  const row = db
    .prepare(`${COMPOSITE_ELIGIBILITY_SELECT_SQL} WHERE s.id = ?`)
    .get(studentId) as Record<string, unknown> | undefined;

  if (!row) {
    throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
  }

  const academicParams = cachedAcademicParams ?? getAcademicParameters(db);
  return buildEligibilityFromCompositeRow(row, academicParams);
}

export function evaluateGraduationEligibilityBatch(
  db: Database.Database,
  studentIds: string[],
  cachedAcademicParams?: AcademicParameters
): Map<string, GraduationEligibilityStatus> {
  const result = new Map<string, GraduationEligibilityStatus>();
  const uniqueIds = Array.from(
    new Set(studentIds.map((id) => String(id ?? '').trim()).filter(Boolean))
  );
  if (uniqueIds.length === 0) return result;

  const academicParams = cachedAcademicParams ?? getAcademicParameters(db);
  const CHUNK_SIZE = 400;
  for (let i = 0; i < uniqueIds.length; i += CHUNK_SIZE) {
    const chunk = uniqueIds.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => '?').join(', ');
    const rows = db
      .prepare(`${COMPOSITE_ELIGIBILITY_SELECT_SQL} WHERE s.id IN (${placeholders})`)
      .all(...chunk) as Record<string, unknown>[];
    for (const row of rows) {
      const status = buildEligibilityFromCompositeRow(row, academicParams);
      result.set(status.studentId, status);
    }
  }
  return result;
}

export function assertGraduationDocumentEligible(
  db: Database.Database,
  studentId: string,
  formType?: ReportFormType,
  cachedAcademicParams?: AcademicParameters
): GraduationEligibilityStatus {
  const status = evaluateGraduationDocumentEligibility(db, studentId, cachedAcademicParams);
  if (!status.eligible) {
    const docLabelAr =
      formType === 'official_transcript'
        ? 'كشف درجات الخريج الرسمي'
        : 'الإفادة النهائية / شهادة التخرج';
    const docLabelEn =
      formType === 'official_transcript'
        ? 'Official Graduate Transcript'
        : 'Final Graduation Attestation & Certificate';
    throw new Decree501Error(
      409,
      'GRADUATION_ELIGIBILITY_NOT_MET',
      `لا يمكن إصدار أو طباعة ${docLabelAr} إلا للخريجين الفعليين المستوفين لكافة الشروط النظامية: ${status.blockersAr.join(' • ')}.`,
      `Cannot issue or print ${docLabelEn}; candidate must be an actual cleared graduate meeting all 5 statutory criteria: ${status.blockersEn.join(' • ')}.`
    );
  }
  return status;
}

export class OfficialReportsService {
  constructor(private readonly db: Database.Database) {}

  private loadStudentAndAcademicContext(studentId: string) {
    const studentRow = this.db
      .prepare(
        `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                p.min_graduation_gpa, p.min_course_pass_grade,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         WHERE s.id = ?`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!studentRow) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    const gradeRows = this.db
      .prepare(
        `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                s.registration_no as student_reg_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         WHERE ce.student_id = ?
         ORDER BY c.is_remedial ASC, ce.term_code ASC, ce.attempt_number ASC`
      )
      .all(studentId) as Record<string, unknown>[];

    const thesisRow = this.db
      .prepare('SELECT * FROM theses WHERE student_id = ?')
      .get(studentId) as Record<string, unknown> | undefined;

    let thesis: VerifiedDocumentPayload['thesis'] = null;
    if (thesisRow) {
      const supervisors = this.db
        .prepare(
          `SELECT sa.id, u.full_name_ar as name_ar, u.full_name_en as name_en,
                  u.academic_rank_ar, u.academic_rank_en, sa.role_type
           FROM supervisor_assignments sa
           JOIN users u ON u.id = sa.supervisor_user_id
           WHERE sa.thesis_id = ?`
        )
        .all(thesisRow.id as string) as Record<string, unknown>[];

      const periodicReports = this.db
        .prepare('SELECT * FROM periodic_reports WHERE thesis_id = ? ORDER BY submitted_at DESC')
        .all(thesisRow.id as string) as Record<string, unknown>[];

      const defenseCommittee = this.db
        .prepare('SELECT * FROM defense_committee_members WHERE thesis_id = ?')
        .all(thesisRow.id as string) as Record<string, unknown>[];

      thesis = {
        id: String(thesisRow.id),
        studentId: String(thesisRow.student_id),
        titleAr: String(thesisRow.title_ar),
        titleEn: String(thesisRow.title_en),
        proposalApprovedAt: thesisRow.proposal_approved_at
          ? String(thesisRow.proposal_approved_at)
          : null,
        plagiarismPct: thesisRow.plagiarism_pct !== null ? Number(thesisRow.plagiarism_pct) : null,
        isReadyForDefense: Number(thesisRow.is_ready_for_defense) === 1,
        defenseDate: thesisRow.defense_date ? String(thesisRow.defense_date) : null,
        defenseVenue: thesisRow.defense_venue ? String(thesisRow.defense_venue) : null,
        defenseNotes: thesisRow.defense_notes ? String(thesisRow.defense_notes) : null,
        revisionsCompletedAt: thesisRow.revisions_completed_at
          ? String(thesisRow.revisions_completed_at)
          : null,
        revisionsDecreeRef: thesisRow.revisions_decree_ref
          ? String(thesisRow.revisions_decree_ref)
          : null,
        verdict: thesisRow.verdict
          ? (String(thesisRow.verdict) as NonNullable<VerifiedDocumentPayload['thesis']>['verdict'])
          : null,
        decreeRef: thesisRow.decree_ref ? String(thesisRow.decree_ref) : null,
        midtermEvalStatus: (thesisRow.midterm_eval_status
          ? String(thesisRow.midterm_eval_status)
          : 'PENDING') as NonNullable<VerifiedDocumentPayload['thesis']>['midtermEvalStatus'],
        midtermEvalScore:
          thesisRow.midterm_eval_score !== null && thesisRow.midterm_eval_score !== undefined
            ? Number(thesisRow.midterm_eval_score)
            : null,
        midtermEvalDate: thesisRow.midterm_eval_date ? String(thesisRow.midterm_eval_date) : null,
        midtermEvalDecreeRef: thesisRow.midterm_eval_decree_ref
          ? String(thesisRow.midterm_eval_decree_ref)
          : null,
        midtermEvalRemarksAr: thesisRow.midterm_eval_remarks_ar
          ? String(thesisRow.midterm_eval_remarks_ar)
          : null,
        midtermEvalRemarksEn: thesisRow.midterm_eval_remarks_en
          ? String(thesisRow.midterm_eval_remarks_en)
          : null,
        supervisors: supervisors.map((sp) => ({
          id: String(sp.id),
          nameAr: String(sp.name_ar),
          nameEn: String(sp.name_en),
          academicRankAr: String(sp.academic_rank_ar),
          academicRankEn: String(sp.academic_rank_en),
          roleType: sp.role_type as 'PRIMARY' | 'CO_SUPERVISOR',
        })),
        periodicReports: periodicReports.map((pr) => ({
          id: String(pr.id),
          reportTerm: String(pr.report_term),
          completionPct: Number(pr.completion_pct),
          isSatisfactory: Number(pr.is_satisfactory) === 1,
          remarksAr: String(pr.remarks_ar),
          remarksEn: String(pr.remarks_en),
          submittedAt: String(pr.submitted_at),
        })),
        defenseCommittee: defenseCommittee.map((dc) => ({
          id: String(dc.id),
          memberNameAr: String(dc.member_name_ar),
          memberNameEn: String(dc.member_name_en),
          affiliationAr: String(dc.affiliation_ar),
          affiliationEn: String(dc.affiliation_en),
          roleLabel: dc.role_label as
            | 'CHAIR'
            | 'INTERNAL_EXAMINER'
            | 'EXTERNAL_EXAMINER'
            | 'SUPERVISOR',
          expiresAt: dc.expires_at ? String(dc.expires_at) : null,
        })),
      };
    }

    return { studentRow, gradeRows, thesis };
  }

  private mapStudentPayload(
    studentRow: Record<string, unknown>,
    gradeRows: Record<string, unknown>[],
    maskForStudent: boolean,
    cachedAcademicParams?: AcademicParameters
  ): {
    student: VerifiedDocumentPayload['student'];
    grades: VerifiedDocumentPayload['grades'];
  } {
    const financialHold = Number(studentRow.financial_hold) === 1;
    const student: VerifiedDocumentPayload['student'] = {
      id: String(studentRow.id),
      registrationNo: String(studentRow.registration_no),
      userId: String(studentRow.user_id),
      fullNameAr: String(studentRow.full_name_ar),
      fullNameEn: String(studentRow.full_name_en),
      nationalId: String(studentRow.national_id),
      programId: String(studentRow.program_id),
      programNameAr: String(studentRow.program_name_ar),
      programNameEn: String(studentRow.program_name_en),
      degreeTrack: studentRow.degree_track as VerifiedDocumentPayload['student']['degreeTrack'],
      departmentId: String(studentRow.department_id),
      departmentNameAr: String(studentRow.department_name_ar),
      departmentNameEn: String(studentRow.department_name_en),
      collegeId: String(studentRow.college_id),
      collegeNameAr: String(studentRow.college_name_ar),
      collegeNameEn: String(studentRow.college_name_en),
      currentState: studentRow.current_state as StudentLifecycleState,
      cumulativeGpa: maskForStudent ? 'MASKED_FINANCIAL_HOLD' : Number(studentRow.cumulative_gpa),
      earnedCredits: Number(studentRow.earned_credits),
      requiredCredits: Number(studentRow.required_credits),
      retakenCreditsUsed: Number(studentRow.retaken_credits_used),
      maxRetakeCreditsCap: Number(studentRow.max_retake_credits_cap),
      academicWarningsCount: Number(studentRow.academic_warnings_count),
      usedSuspensionTerms: Number(studentRow.used_suspension_terms),
      maxSuspensionTerms: Number(studentRow.max_suspension_terms),
      consecutiveInterrupted: Number(studentRow.consecutive_interrupted),
      comprehensiveExamPassed: Number(studentRow.comprehensive_exam_passed) === 1,
      financialHold,
      enrolledTerm: String(studentRow.enrolled_term),
      minGraduationGpa: Number(studentRow.min_graduation_gpa),
      minCoursePassGrade: Number(studentRow.min_course_pass_grade),
    };

    const academicParams = cachedAcademicParams ?? getAcademicParameters(this.db);
    const grades: VerifiedDocumentPayload['grades'] = gradeRows.map((g) => {
      const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
      const isRemedial = Number(g.is_remedial) === 1;
      const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
      const totalScore = maskForStudent ? ('MASKED_FINANCIAL_HOLD' as const) : Number(g.total_score);
      const status = g.status as GradeStatus;
      return {
        gradeId: String(g.grade_id),
        enrollmentId: String(g.enrollment_id),
        studentId: String(g.student_id),
        studentRegNo: String(g.student_reg_no),
        studentNameAr: String(g.student_name_ar),
        studentNameEn: String(g.student_name_en),
        departmentId: String(g.department_id),
        departmentNameAr: String(g.department_name_ar),
        departmentNameEn: String(g.department_name_en),
        collegeId: String(g.college_id),
        courseId: String(g.course_id),
        courseCode: String(g.course_code),
        courseTitleAr: String(g.course_title_ar),
        courseTitleEn: String(g.course_title_en),
        credits: Number(g.credits),
        isRemedial,
        termCode: String(g.term_code),
        attemptNumber: Number(g.attempt_number),
        isRetakeForImprovement: Number(g.is_retake_for_improvement) === 1,
        absencePercentage: Number(g.absence_percentage),
        hasApprovedExcuse: Number(g.has_approved_excuse) === 1,
        isBarredFromExam,
        midtermScore: maskForStudent ? 'MASKED_FINANCIAL_HOLD' : Number(g.midterm_score),
        researchActivity: maskForStudent ? 'MASKED_FINANCIAL_HOLD' : Number(g.research_activity),
        finalExamScore: maskForStudent ? 'MASKED_FINANCIAL_HOLD' : Number(g.final_exam_score),
        totalScore,
        gradeLabelAr: maskForStudent ? 'محجوب مالي' : String(g.grade_label_ar),
        gradeLabelEn: maskForStudent ? 'MASKED_FINANCIAL_HOLD' : String(g.grade_label_en),
        letterGrade: computeLetterGrade({
          totalScore,
          isPassed,
          isRemedial,
          isBarredFromExam,
          status,
          thresholds: academicParams,
        }).code,
        isPassed,
        status,
        lockedAt: g.locked_at ? String(g.locked_at) : null,
        decreeRef: g.decree_ref ? String(g.decree_ref) : null,
      };
    });

    return { student, grades };
  }

  async issueVerifiedReport(params: {
    studentId: string;
    formType: ReportFormType;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
    formMeta?: Partial<ReportFormMeta>;
    decreeRefOverride?: string;
  }): Promise<VerifiedDocumentPayload> {
    if (!ALLOWED_STUDENT_FORM_TYPES.has(params.formType)) {
      throw new Decree501Error(
        400,
        'INVALID_FORM_TYPE',
        'نوع الوثيقة أو الشهادة المطلوبة غير صالح.',
        'Invalid certificate or official report formType.'
      );
    }

    const academicParams = getAcademicParameters(this.db);
    if (GRADUATION_ELIGIBILITY_FORM_TYPES.has(params.formType)) {
      assertGraduationDocumentEligible(this.db, params.studentId, params.formType, academicParams);
    }

    const { studentRow, gradeRows, thesis } = this.loadStudentAndAcademicContext(params.studentId);
    const isStudentPreview = params.actorRole === RoleCode.GRADUATE_STUDENT;
    const financialHold =
      academicParams.enforceFinancialHoldMasking && Number(studentRow.financial_hold) === 1;
    const currentState = String(studentRow.current_state) as StudentLifecycleState;
    const maskForStudent = isStudentPreview && financialHold;

    const rawMeta = params.formMeta ?? {};
    const resolvedMeta: ReportFormMeta = {};
    if (typeof rawMeta.termCode === 'string' && rawMeta.termCode.trim()) {
      resolvedMeta.termCode = rawMeta.termCode.trim().slice(0, 60);
    }
    if (typeof rawMeta.reason === 'string' && rawMeta.reason.trim()) {
      resolvedMeta.reason = rawMeta.reason.trim().slice(0, 500);
    }
    if (typeof rawMeta.clearanceNotes === 'string' && rawMeta.clearanceNotes.trim()) {
      resolvedMeta.clearanceNotes = rawMeta.clearanceNotes.trim().slice(0, 500);
    }
    if (typeof rawMeta.incompleteDeadline === 'string' && rawMeta.incompleteDeadline.trim()) {
      resolvedMeta.incompleteDeadline = rawMeta.incompleteDeadline.trim().slice(0, 40);
    }
    if (rawMeta.withdrawalScope === 'COURSE' || rawMeta.withdrawalScope === 'SEMESTER') {
      resolvedMeta.withdrawalScope = rawMeta.withdrawalScope;
    } else if (params.formType === 'course_withdrawal_form') {
      resolvedMeta.withdrawalScope = 'COURSE';
    }
    if (params.formType === 'suspension_request_form') {
      const maxSusp = Math.max(1, Number(studentRow.max_suspension_terms) || 2);
      const reqTerms = Number(rawMeta.suspensionTerms);
      resolvedMeta.suspensionTerms =
        Number.isFinite(reqTerms) && reqTerms >= 1 ? Math.min(Math.round(reqTerms), maxSusp) : 1;
    }
    if (rawMeta.isReissue === true) {
      resolvedMeta.isReissue = true;
      if (typeof rawMeta.reissueRequestId === 'string' && rawMeta.reissueRequestId.trim()) {
        resolvedMeta.reissueRequestId = rawMeta.reissueRequestId.trim().slice(0, 80);
      }
      if (
        rawMeta.reissueDocScope === 'ENROLLMENT_CERTIFICATE' ||
        rawMeta.reissueDocScope === 'OFFICIAL_TRANSCRIPT' ||
        rawMeta.reissueDocScope === 'BOTH'
      ) {
        resolvedMeta.reissueDocScope = rawMeta.reissueDocScope;
      }
      if (typeof rawMeta.reissueFeeAmount === 'number' && Number.isFinite(rawMeta.reissueFeeAmount)) {
        resolvedMeta.reissueFeeAmount = Math.round(rawMeta.reissueFeeAmount * 100) / 100;
        resolvedMeta.reissueCurrency = 'LYD';
      }
      if (typeof rawMeta.financeReceiptNo === 'string' && rawMeta.financeReceiptNo.trim()) {
        resolvedMeta.financeReceiptNo = rawMeta.financeReceiptNo.trim().slice(0, 80);
      }
      if (typeof rawMeta.copyCount === 'number' && Number.isFinite(rawMeta.copyCount)) {
        resolvedMeta.copyCount = Math.max(1, Math.min(10, Math.round(rawMeta.copyCount)));
      }
    }

    let resolvedCourseId: string | null = null;
    if (typeof rawMeta.courseId === 'string' && rawMeta.courseId.trim()) {
      const targetCourseId = rawMeta.courseId.trim().slice(0, 120);
      const matchedGrade = gradeRows.find(
        (g) =>
          String(g.course_id) === targetCourseId &&
          (!resolvedMeta.termCode || String(g.term_code) === resolvedMeta.termCode)
      ) ?? gradeRows.find((g) => String(g.course_id) === targetCourseId);

      if (matchedGrade) {
        resolvedCourseId = String(matchedGrade.course_id);
        resolvedMeta.courseId = resolvedCourseId;
        resolvedMeta.courseCode = String(matchedGrade.course_code);
        resolvedMeta.courseTitleAr = String(matchedGrade.course_title_ar);
        resolvedMeta.courseTitleEn = String(matchedGrade.course_title_en);
        resolvedMeta.courseCredits = Number(matchedGrade.credits);
        if (!resolvedMeta.termCode) {
          resolvedMeta.termCode = String(matchedGrade.term_code);
        }
        resolvedMeta.midtermScore = maskForStudent
          ? 'MASKED_FINANCIAL_HOLD'
          : Number(matchedGrade.midterm_score);
        resolvedMeta.researchActivity = maskForStudent
          ? 'MASKED_FINANCIAL_HOLD'
          : Number(matchedGrade.research_activity);
        resolvedMeta.hasApprovedExcuse = Number(matchedGrade.has_approved_excuse) === 1;
        resolvedMeta.absencePercentage = Number(matchedGrade.absence_percentage);
      } else {
        const courseRow = this.db
          .prepare('SELECT id, code, title_ar, title_en, credits FROM courses WHERE id = ?')
          .get(targetCourseId) as
          | { id: string; code: string; title_ar: string; title_en: string; credits: number }
          | undefined;
        if (!courseRow) {
          throw new Decree501Error(
            404,
            'COURSE_NOT_FOUND',
            'المقرر الدراسي المحدد في النموذج غير موجود.',
            'Selected course for the report form was not found.'
          );
        }
        resolvedCourseId = courseRow.id;
        resolvedMeta.courseId = courseRow.id;
        resolvedMeta.courseCode = courseRow.code;
        resolvedMeta.courseTitleAr = courseRow.title_ar;
        resolvedMeta.courseTitleEn = courseRow.title_en;
        resolvedMeta.courseCredits = Number(courseRow.credits);
      }
    }

    const finalFormMeta = Object.keys(resolvedMeta).length > 0 ? resolvedMeta : null;

    const isDraftWatermark =
      isStudentPreview ||
      (!GRADUATION_ELIGIBILITY_FORM_TYPES.has(params.formType) &&
        financialHold &&
        (params.formType === 'enrollment_certificate' ||
          params.formType === 'file_withdrawal_form')) ||
      (params.formType === 'enrollment_certificate' &&
        [
          StudentLifecycleState.APPLICANT,
          StudentLifecycleState.DISMISSED_ACADEMIC,
          StudentLifecycleState.DISMISSED_PLAGIARISM,
          StudentLifecycleState.WITHDRAWN,
        ].includes(currentState)) ||
      (params.formType === 'suspension_request_form' &&
        [
          StudentLifecycleState.DISMISSED_ACADEMIC,
          StudentLifecycleState.DISMISSED_PLAGIARISM,
          StudentLifecycleState.WITHDRAWN,
          StudentLifecycleState.GRADUATED,
        ].includes(currentState)) ||
      (params.formType === 'defense_verdict_minutes' && (!thesis || !thesis.verdict));

    const issuedAt = new Date().toISOString();
    const rawPayload = `${params.studentId}|${params.formType}|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(rawPayload).digest('hex');
    const serialNo = buildSerialNo(params.formType, hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      margin: 1,
      width: 128,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const issuer = this.db
      .prepare('SELECT full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.actorUserId) as { full_name_ar: string; full_name_en: string };

    const decreeRef =
      params.decreeRefOverride?.trim() || thesis?.decreeRef || `${serialNo}`;
    const rawGpa = Number(studentRow.cumulative_gpa);
    const appreciation = computeAppreciation(rawGpa, academicParams);

    const hmacDigest = computeDocumentHmacDigest({
      hash,
      serialNo,
      formType: params.formType,
      targetId: params.studentId,
      issuedAt,
    });

    const snapshot = {
      algorithm: 'HMAC-SHA256',
      hmacDigest,
      degreeTrack: String(studentRow.degree_track),
      collegeNameAr: String(studentRow.college_name_ar),
      collegeNameEn: String(studentRow.college_name_en),
      departmentNameAr: String(studentRow.department_name_ar),
      departmentNameEn: String(studentRow.department_name_en),
      cumulativeGpa: maskForStudent || financialHold ? null : rawGpa,
      gpaMasked: maskForStudent || financialHold,
      appreciationAr: maskForStudent || financialHold ? null : appreciation.ar,
      appreciationEn: maskForStudent || financialHold ? null : appreciation.en,
      earnedCredits: Number(studentRow.earned_credits),
      requiredCredits: Number(studentRow.required_credits),
      studentState: currentState,
      thesisTitleAr: thesis?.titleAr ?? null,
      thesisTitleEn: thesis?.titleEn ?? null,
      defenseVerdict: thesis?.verdict ?? null,
      termCode: finalFormMeta?.termCode ?? null,
      formMeta: finalFormMeta,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_verifications (
             hash, serial_no, form_type, student_id, course_id, is_draft_watermark,
             decree_ref, snapshot_json, issued_by_user_id, issued_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          hash,
          serialNo,
          params.formType,
          params.studentId,
          resolvedCourseId,
          isDraftWatermark ? 1 : 0,
          decreeRef,
          JSON.stringify(snapshot),
          params.actorUserId,
          issuedAt
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: `ISSUE_OFFICIAL_FORM_${params.formType.toUpperCase()}`,
        entityType: 'DocumentVerification',
        entityId: hash,
        oldValues: null,
        newValues: {
          serialNo,
          formType: params.formType,
          studentId: params.studentId,
          courseId: resolvedCourseId,
          termCode: finalFormMeta?.termCode ?? null,
          isDraftWatermark,
          signatureAlgorithm: 'HMAC-SHA256',
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    const { student, grades } = this.mapStudentPayload(
      studentRow,
      gradeRows,
      maskForStudent,
      academicParams
    );

    return {
      hash,
      serialNo,
      formType: params.formType,
      issuedAt,
      isDraftWatermark,
      qrDataUrl,
      verifyUrl,
      decreeRef,
      issuedByNameAr: issuer.full_name_ar,
      issuedByNameEn: issuer.full_name_en,
      graduationAppreciation: maskForStudent ? null : appreciation,
      gpaLetterGrade: maskForStudent ? null : computeGpaLetterGrade(rawGpa, academicParams).code,
      formMeta: finalFormMeta,
      signatureVerified: true,
      signatureAlgorithm: 'HMAC-SHA256',
      verificationCount: 0,
      lastVerifiedAt: null,
      revokedAt: null,
      revokedReason: null,
      revokedByNameAr: null,
      revokedByNameEn: null,
      student,
      grades,
      thesis,
    };
  }

  async getStudentDocumentByHash(params: {
    hash: string;
    baseUrl: string;
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope?: (ctx: {
      studentId?: string | null;
      collegeId?: string | null;
      departmentId?: string | null;
      courseId?: string | null;
      thesisId?: string | null;
    }) => boolean;
  }): Promise<VerifiedDocumentPayload> {
    const token = params.hash.trim();
    const record = this.db
      .prepare(
        `SELECT dv.*,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en,
                u_rev.full_name_ar as revoker_name_ar, u_rev.full_name_en as revoker_name_en
         FROM document_verifications dv
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         LEFT JOIN users u_rev ON u_rev.id = dv.revoked_by_user_id
         WHERE dv.hash = ? OR UPPER(COALESCE(dv.serial_no, '')) = UPPER(?)`
      )
      .get(token, token) as Record<string, unknown> | undefined;

    if (!record || !record.student_id) {
      throw new Decree501Error(
        404,
        'DOCUMENT_NOT_FOUND',
        'الوثيقة المطلوبة غير موجودة أو خاصة بمقرر دراسي.',
        'Requested student certificate or transcript record was not found.'
      );
    }

    const studentId = String(record.student_id);
    if (params.actorRole === RoleCode.GRADUATE_STUDENT && params.linkedStudentId !== studentId) {
      throw new Decree501Error(
        403,
        'STUDENT_ISOLATION',
        'يمكنك عرض وثائقك الشخصية الصادرة فقط.',
        'Students may only open their own issued documents.'
      );
    }

    const { studentRow, gradeRows, thesis } = this.loadStudentAndAcademicContext(studentId);
    if (
      params.actorRole !== RoleCode.GRADUATE_STUDENT &&
      params.isInScope &&
      !params.isInScope({
        studentId,
        departmentId: String(studentRow.department_id),
        collegeId: String(studentRow.college_id),
        thesisId: thesis?.id ?? null,
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذه الوثيقة تخص طالباً خارج النطاق الإداري المخصص لك.',
        'Hierarchical scope isolation: access denied to document outside your assigned academic scope.'
      );
    }
    const academicParams = getAcademicParameters(this.db);
    const isStudentPreview = params.actorRole === RoleCode.GRADUATE_STUDENT;
    const financialHold =
      academicParams.enforceFinancialHoldMasking && Number(studentRow.financial_hold) === 1;
    const maskForStudent = isStudentPreview && financialHold;

    const hash = String(record.hash);
    const issuedAt = String(record.issued_at);
    const formType = String(record.form_type) as ReportFormType;
    if (GRADUATION_ELIGIBILITY_FORM_TYPES.has(formType)) {
      if (Number(record.is_draft_watermark) === 1) {
        throw new Decree501Error(
          409,
          'GRADUATION_ELIGIBILITY_NOT_MET',
          'لا يمكن فتح أو طباعة نسخة مسودة من الإفادة النهائية أو كشف درجات الخريج.',
          'Draft graduation attestations or graduate transcripts cannot be opened for official printing or PDF export.'
        );
      }
      assertGraduationDocumentEligible(this.db, studentId, formType, academicParams);
    }
    const serialNo = record.serial_no
      ? String(record.serial_no)
      : buildSerialNo(formType, hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      margin: 1,
      width: 128,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const rawGpa = Number(studentRow.cumulative_gpa);
    const appreciation = computeAppreciation(rawGpa, academicParams);
    const { student, grades } = this.mapStudentPayload(
      studentRow,
      gradeRows,
      maskForStudent,
      academicParams
    );

    let snapshotObj: Record<string, unknown> = {};
    if (record.snapshot_json) {
      try {
        snapshotObj = JSON.parse(String(record.snapshot_json)) as Record<string, unknown>;
      } catch {
        snapshotObj = {};
      }
    }
    const hmacDigest =
      typeof snapshotObj.hmacDigest === 'string' ? snapshotObj.hmacDigest : null;
    const signatureVerified = hmacDigest
      ? verifyDocumentHmacDigest({
          hash,
          serialNo,
          formType,
          targetId: studentId,
          issuedAt,
          providedDigest: hmacDigest,
        })
      : formType === 'student_profile_credential';

    const rawFormMeta =
      snapshotObj.formMeta && typeof snapshotObj.formMeta === 'object'
        ? (snapshotObj.formMeta as ReportFormMeta)
        : null;
    const formMeta: ReportFormMeta | null = rawFormMeta
      ? {
          ...rawFormMeta,
          midtermScore:
            maskForStudent && rawFormMeta.midtermScore !== undefined
              ? 'MASKED_FINANCIAL_HOLD'
              : rawFormMeta.midtermScore,
          researchActivity:
            maskForStudent && rawFormMeta.researchActivity !== undefined
              ? 'MASKED_FINANCIAL_HOLD'
              : rawFormMeta.researchActivity,
        }
      : null;

    return {
      hash,
      serialNo,
      formType,
      issuedAt,
      isDraftWatermark: Number(record.is_draft_watermark) === 1,
      qrDataUrl,
      verifyUrl,
      decreeRef: record.decree_ref ? String(record.decree_ref) : null,
      issuedByNameAr: String(record.issuer_name_ar),
      issuedByNameEn: String(record.issuer_name_en),
      graduationAppreciation: maskForStudent ? null : appreciation,
      gpaLetterGrade: maskForStudent ? null : computeGpaLetterGrade(rawGpa, academicParams).code,
      formMeta,
      signatureVerified,
      signatureAlgorithm:
        typeof snapshotObj.algorithm === 'string' ? snapshotObj.algorithm : undefined,
      verificationCount: Number(record.verification_count ?? 0),
      lastVerifiedAt: record.last_verified_at ? String(record.last_verified_at) : null,
      revokedAt: record.revoked_at ? String(record.revoked_at) : null,
      revokedReason: record.revoked_reason ? String(record.revoked_reason) : null,
      revokedByNameAr: record.revoker_name_ar ? String(record.revoker_name_ar) : null,
      revokedByNameEn: record.revoker_name_en ? String(record.revoker_name_en) : null,
      student,
      grades,
      thesis,
    };
  }

  async getDocumentQrByHash(params: {
    hash: string;
    baseUrl: string;
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope?: (ctx: {
      studentId?: string | null;
      collegeId?: string | null;
      departmentId?: string | null;
      courseId?: string | null;
      thesisId?: string | null;
    }) => boolean;
  }): Promise<DocumentQrLookupPayload> {
    const token = params.hash.trim();
    const record = this.db
      .prepare(
        `SELECT dv.*,
                s.registration_no,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.department_id as stu_dept_id, d_stu.college_id as stu_college_id,
                t.id as thesis_id,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.department_id as crs_dept_id, d_crs.college_id as crs_college_id,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         LEFT JOIN students s ON s.id = dv.student_id
         LEFT JOIN users u_stu ON u_stu.id = s.user_id
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN departments d_stu ON d_stu.id = p.department_id
         LEFT JOIN theses t ON t.student_id = s.id
         LEFT JOIN courses c ON c.id = dv.course_id
         LEFT JOIN departments d_crs ON d_crs.id = c.department_id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.hash = ? OR UPPER(COALESCE(dv.serial_no, '')) = UPPER(?)`
      )
      .get(token, token) as Record<string, unknown> | undefined;

    if (!record) {
      throw new Decree501Error(
        404,
        'DOCUMENT_NOT_FOUND',
        'الوثيقة المطلوبة غير موجودة في سجل التوثيق.',
        'Requested document verification record was not found.'
      );
    }

    let snapshotObj: Record<string, unknown> = {};
    if (record.snapshot_json) {
      try {
        snapshotObj = JSON.parse(String(record.snapshot_json)) as Record<string, unknown>;
      } catch {
        snapshotObj = {};
      }
    }

    const formType = String(record.form_type) as ReportFormType;
    const studentId = record.student_id ? String(record.student_id) : null;
    const courseId = record.course_id ? String(record.course_id) : null;

    if (params.actorRole === RoleCode.GRADUATE_STUDENT && (!studentId || params.linkedStudentId !== studentId)) {
      throw new Decree501Error(
        403,
        'STUDENT_ISOLATION',
        'يمكنك عرض رموز التحقق الخاصة بوثائقك الشخصية فقط.',
        'Students can only access QR verification details for their own documents.'
      );
    }

    if (params.actorRole !== RoleCode.GRADUATE_STUDENT && params.isInScope) {
      let allowed = false;
      if (!studentId && !courseId && formType === 'batch_student_profiles') {
        const batchStudentIds = Array.isArray(snapshotObj.studentIds)
          ? snapshotObj.studentIds.map((id) => String(id))
          : [];
        const batchDeptIds = Array.isArray(snapshotObj.departmentIds)
          ? snapshotObj.departmentIds.map((id) => (id ? String(id) : null))
          : [];
        const batchCollegeIds = Array.isArray(snapshotObj.collegeIds)
          ? snapshotObj.collegeIds.map((id) => (id ? String(id) : null))
          : [];
        allowed =
          batchStudentIds.length > 0 &&
          batchStudentIds.every((sid, i) =>
            params.isInScope!({
              studentId: sid,
              departmentId: batchDeptIds[i] ?? null,
              collegeId: batchCollegeIds[i] ?? null,
            })
          );
      } else {
        allowed = params.isInScope({
          studentId,
          courseId,
          departmentId: record.stu_dept_id
            ? String(record.stu_dept_id)
            : record.crs_dept_id
              ? String(record.crs_dept_id)
              : null,
          collegeId: record.stu_college_id
            ? String(record.stu_college_id)
            : record.crs_college_id
              ? String(record.crs_college_id)
              : null,
          thesisId: record.thesis_id ? String(record.thesis_id) : null,
        });
      }
      if (!allowed) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'انتهاك العزل الإداري: هذه الوثيقة خارج نطاق صلاحياتك.',
          'Hierarchical scope isolation: document is outside your assigned academic scope.'
        );
      }
    }

    const hash = String(record.hash);
    const issuedAt = String(record.issued_at);
    const serialNo = record.serial_no
      ? String(record.serial_no)
      : buildSerialNo(formType, hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 192,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const hmacDigest =
      typeof snapshotObj.hmacDigest === 'string' ? snapshotObj.hmacDigest : null;
    const batchTargetId =
      formType === 'batch_student_profiles' && Array.isArray(snapshotObj.studentIds)
        ? snapshotObj.studentIds.map(String).join(',')
        : typeof snapshotObj.targetId === 'string'
          ? snapshotObj.targetId
          : '';
    const targetId = studentId ?? courseId ?? batchTargetId;
    const signatureVerified = hmacDigest
      ? verifyDocumentHmacDigest({
          hash,
          serialNo,
          formType,
          targetId,
          issuedAt,
          providedDigest: hmacDigest,
        })
      : formType === 'student_profile_credential';

    return {
      hash,
      serialNo,
      formType,
      issuedAt,
      isDraftWatermark: Number(record.is_draft_watermark) === 1,
      revokedAt: record.revoked_at ? String(record.revoked_at) : null,
      revokedReason: record.revoked_reason ? String(record.revoked_reason) : null,
      decreeRef: record.decree_ref ? String(record.decree_ref) : null,
      issuedByNameAr: String(record.issuer_name_ar),
      issuedByNameEn: String(record.issuer_name_en),
      verifyUrl,
      qrDataUrl,
      signatureVerified,
      signatureAlgorithm:
        typeof snapshotObj.algorithm === 'string' ? snapshotObj.algorithm : undefined,
      verificationCount: Number(record.verification_count ?? 0),
      lastVerifiedAt: record.last_verified_at ? String(record.last_verified_at) : null,
      studentNameAr: record.student_name_ar ? String(record.student_name_ar) : null,
      studentNameEn: record.student_name_en ? String(record.student_name_en) : null,
      registrationNo: record.registration_no ? String(record.registration_no) : null,
      courseCode: record.course_code ? String(record.course_code) : null,
      courseTitleAr: record.course_title_ar ? String(record.course_title_ar) : null,
      courseTitleEn: record.course_title_en ? String(record.course_title_en) : null,
      batchTargetSummaryAr:
        (formType === 'faculty_assignment_303' || formType === 'faculty_comprehensive_assignment') &&
        typeof snapshotObj.facultyNameAr === 'string'
          ? `${snapshotObj.facultyNameAr}${typeof snapshotObj.termCode === 'string' ? ` (${snapshotObj.termCode})` : ''}`
          : null,
      batchTargetSummaryEn:
        (formType === 'faculty_assignment_303' || formType === 'faculty_comprehensive_assignment') &&
        typeof snapshotObj.facultyNameEn === 'string'
          ? `${snapshotObj.facultyNameEn}${typeof snapshotObj.termCode === 'string' ? ` (${snapshotObj.termCode})` : ''}`
          : null,
    };
  }

  listIssuedDocuments(params: {
    formType?: string;
    formTypes?: string[];
    studentId?: string;
    status?: string;
    dateFrom?: string;
    dateTo?: string;
    q?: string;
    limit?: number;
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope?: (ctx: {
      studentId?: string | null;
      collegeId?: string | null;
      departmentId?: string | null;
      courseId?: string | null;
      thesisId?: string | null;
    }) => boolean;
  }): IssuedDocumentSummary[] {
    const conditions: string[] = [];
    const sqlParams: unknown[] = [];

    if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
      conditions.push('dv.student_id = ?');
      sqlParams.push(params.linkedStudentId ?? '__none__');
    } else if (params.studentId) {
      conditions.push('dv.student_id = ?');
      sqlParams.push(params.studentId);
    }

    if (params.formTypes && params.formTypes.length > 0) {
      const cleanTypes = params.formTypes.map((ft) => ft.trim()).filter(Boolean);
      if (cleanTypes.length > 0) {
        const placeholders = cleanTypes.map(() => '?').join(', ');
        conditions.push(`dv.form_type IN (${placeholders})`);
        sqlParams.push(...cleanTypes);
      }
    } else if (params.formType) {
      conditions.push('dv.form_type = ?');
      sqlParams.push(params.formType);
    }

    if (params.status === 'REVOKED') {
      conditions.push('dv.revoked_at IS NOT NULL');
    } else if (params.status === 'DRAFT') {
      conditions.push('dv.revoked_at IS NULL AND dv.is_draft_watermark = 1');
    } else if (params.status === 'VALID') {
      conditions.push('dv.revoked_at IS NULL AND dv.is_draft_watermark = 0');
    }

    if (params.dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(params.dateFrom)) {
      conditions.push('dv.issued_at >= ?');
      sqlParams.push(params.dateFrom);
    }

    if (params.dateTo && /^\d{4}-\d{2}-\d{2}$/.test(params.dateTo)) {
      conditions.push('dv.issued_at <= ?');
      sqlParams.push(`${params.dateTo}T23:59:59.999Z`);
    }

    if (params.q) {
      const pattern = `%${params.q.trim().slice(0, 120).toLowerCase()}%`;
      conditions.push(
        "(LOWER(dv.hash) LIKE ? OR LOWER(COALESCE(dv.serial_no, '')) LIKE ? OR LOWER(COALESCE(dv.decree_ref, '')) LIKE ? OR LOWER(COALESCE(s.registration_no, '')) LIKE ? OR LOWER(COALESCE(u_stu.full_name_ar, '')) LIKE ? OR LOWER(COALESCE(u_stu.full_name_en, '')) LIKE ? OR LOWER(COALESCE(c.code, '')) LIKE ?)"
      );
      sqlParams.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const limit = Math.min(Math.max(Number(params.limit) || 40, 1), 120);
    const fetchLimit = params.isInScope ? 500 : limit;

    const rows = this.db
      .prepare(
        `SELECT dv.*,
                s.registration_no,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.department_id as stu_dept_id, d_stu.college_id as stu_college_id,
                t.id as thesis_id,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.department_id as crs_dept_id, d_crs.college_id as crs_college_id,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en,
                u_rev.full_name_ar as revoker_name_ar, u_rev.full_name_en as revoker_name_en
         FROM document_verifications dv
         LEFT JOIN students s ON s.id = dv.student_id
         LEFT JOIN users u_stu ON u_stu.id = s.user_id
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN departments d_stu ON d_stu.id = p.department_id
         LEFT JOIN theses t ON t.student_id = s.id
         LEFT JOIN courses c ON c.id = dv.course_id
         LEFT JOIN departments d_crs ON d_crs.id = c.department_id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         LEFT JOIN users u_rev ON u_rev.id = dv.revoked_by_user_id
         ${whereSql}
         ORDER BY dv.issued_at DESC
         LIMIT ?`
      )
      .all(...sqlParams, fetchLimit) as Record<string, unknown>[];

    const parseSnapshot = (raw: unknown): Record<string, unknown> => {
      if (!raw || typeof raw !== 'string') return {};
      try {
        return JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return {};
      }
    };

    const parsedRows = rows.map((r) => ({ row: r, snapshot: parseSnapshot(r.snapshot_json) }));

    const scopedRows =
      params.actorRole !== RoleCode.GRADUATE_STUDENT && params.isInScope
        ? parsedRows
            .filter(({ row: r, snapshot }) => {
              const ft = String(r.form_type);
              if (!r.student_id && !r.course_id && ft === 'batch_student_profiles') {
                const batchStudentIds = Array.isArray(snapshot.studentIds)
                  ? snapshot.studentIds.map((id) => String(id))
                  : [];
                const batchDeptIds = Array.isArray(snapshot.departmentIds)
                  ? snapshot.departmentIds.map((id) => (id ? String(id) : null))
                  : [];
                const batchCollegeIds = Array.isArray(snapshot.collegeIds)
                  ? snapshot.collegeIds.map((id) => (id ? String(id) : null))
                  : [];
                return (
                  batchStudentIds.length > 0 &&
                  batchStudentIds.every((sid, i) =>
                    params.isInScope!({
                      studentId: sid,
                      departmentId: batchDeptIds[i] ?? null,
                      collegeId: batchCollegeIds[i] ?? null,
                    })
                  )
                );
              }
              return params.isInScope!({
                studentId: r.student_id ? String(r.student_id) : null,
                departmentId: r.stu_dept_id
                  ? String(r.stu_dept_id)
                  : r.crs_dept_id
                    ? String(r.crs_dept_id)
                    : null,
                collegeId: r.stu_college_id
                  ? String(r.stu_college_id)
                  : r.crs_college_id
                    ? String(r.crs_college_id)
                    : null,
                courseId: r.course_id ? String(r.course_id) : null,
                thesisId: r.thesis_id ? String(r.thesis_id) : null,
              });
            })
            .slice(0, limit)
        : parsedRows.slice(0, limit);

    return scopedRows.map(({ row: r, snapshot }) => {
      const formType = String(r.form_type) as ReportFormType;
      const hash = String(r.hash);
      const issuedAt = String(r.issued_at);

      let batchItemCount: number | null = null;
      let batchTargetSummaryAr: string | null = null;
      let batchTargetSummaryEn: string | null = null;
      const termCode = typeof snapshot.termCode === 'string' ? snapshot.termCode : null;

      if (formType === 'batch_student_profiles') {
        const count =
          typeof snapshot.studentCount === 'number'
            ? snapshot.studentCount
            : Array.isArray(snapshot.studentIds)
              ? snapshot.studentIds.length
              : null;
        const regNos = Array.isArray(snapshot.registrationNos)
          ? snapshot.registrationNos.map(String)
          : [];
        batchItemCount = count;
        const regPreview =
          regNos.length > 3
            ? `${regNos.slice(0, 3).join(', ')} (+${regNos.length - 3})`
            : regNos.join(', ');
        batchTargetSummaryAr = count
          ? `${count} ملفات طلبة${regPreview ? ` · ${regPreview}` : ''}`
          : null;
        batchTargetSummaryEn = count
          ? `${count} student profile(s)${regPreview ? ` · ${regPreview}` : ''}`
          : null;
      } else if (formType === 'course_results_roster') {
        const count =
          typeof snapshot.totalStudents === 'number' ? snapshot.totalStudents : null;
        batchItemCount = count;
        const code = r.course_code ? String(r.course_code) : '';
        batchTargetSummaryAr =
          code || count
            ? `${code}${termCode ? ` (${termCode})` : ''}${count !== null ? ` · ${count} طالب` : ''}`
            : null;
        batchTargetSummaryEn =
          code || count
            ? `${code}${termCode ? ` (${termCode})` : ''}${count !== null ? ` · ${count} students` : ''}`
            : null;
      } else if (
        formType === 'faculty_assignment_303' ||
        formType === 'faculty_comprehensive_assignment'
      ) {
        const facNameAr =
          typeof snapshot.facultyNameAr === 'string' ? snapshot.facultyNameAr : '';
        const facNameEn =
          typeof snapshot.facultyNameEn === 'string' ? snapshot.facultyNameEn : '';
        const hrs =
          typeof snapshot.totalSemesterHours === 'number' ? snapshot.totalSemesterHours : null;
        const crsCount =
          typeof snapshot.coursesCount === 'number' ? snapshot.coursesCount : null;
        batchItemCount = hrs ?? crsCount;
        batchTargetSummaryAr =
          facNameAr
            ? `${facNameAr}${termCode ? ` (${termCode})` : ''}${hrs !== null ? ` · ${hrs} ساعة` : ''}`
            : null;
        batchTargetSummaryEn =
          facNameEn
            ? `${facNameEn}${termCode ? ` (${termCode})` : ''}${hrs !== null ? ` · ${hrs} hrs` : ''}`
            : null;
      }

      return {
        hash,
        serialNo: r.serial_no ? String(r.serial_no) : buildSerialNo(formType, hash, issuedAt),
        formType,
        studentId: r.student_id ? String(r.student_id) : null,
        registrationNo: r.registration_no ? String(r.registration_no) : null,
        studentNameAr: r.student_name_ar ? String(r.student_name_ar) : null,
        studentNameEn: r.student_name_en ? String(r.student_name_en) : null,
        programNameAr: r.program_name_ar ? String(r.program_name_ar) : null,
        programNameEn: r.program_name_en ? String(r.program_name_en) : null,
        courseId: r.course_id ? String(r.course_id) : null,
        courseCode: r.course_code ? String(r.course_code) : null,
        courseTitleAr: r.course_title_ar ? String(r.course_title_ar) : null,
        courseTitleEn: r.course_title_en ? String(r.course_title_en) : null,
        isDraftWatermark: Number(r.is_draft_watermark) === 1,
        decreeRef: r.decree_ref ? String(r.decree_ref) : null,
        issuedByNameAr: String(r.issuer_name_ar),
        issuedByNameEn: String(r.issuer_name_en),
        issuedAt,
        verificationCount: Number(r.verification_count ?? 0),
        lastVerifiedAt: r.last_verified_at ? String(r.last_verified_at) : null,
        revokedAt: r.revoked_at ? String(r.revoked_at) : null,
        revokedReason: r.revoked_reason ? String(r.revoked_reason) : null,
        revokedByNameAr: r.revoker_name_ar ? String(r.revoker_name_ar) : null,
        revokedByNameEn: r.revoker_name_en ? String(r.revoker_name_en) : null,
        batchItemCount,
        batchTargetSummaryAr,
        batchTargetSummaryEn,
        termCode,
      };
    });
  }

  revokeDocument(params: {
    hash: string;
    reason: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const cleanHash = params.hash.trim();
    const cleanReason = params.reason.trim().slice(0, 300);
    if (cleanReason.length < 4) {
      throw new Decree501Error(
        400,
        'REVOCATION_REASON_REQUIRED',
        'يرجى توضيح سبب إلغاء الوثيقة (4 أحرف فأكثر).',
        'A clear revocation reason (at least 4 characters) is required.'
      );
    }

    const existing = this.db
      .prepare('SELECT hash, serial_no, form_type, student_id, decree_ref, revoked_at FROM document_verifications WHERE hash = ?')
      .get(cleanHash) as
      | {
          hash: string;
          serial_no: string | null;
          form_type: string;
          student_id: string | null;
          decree_ref: string | null;
          revoked_at: string | null;
        }
      | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'DOCUMENT_NOT_FOUND',
        'رمز الوثيقة غير موجود في السجل الرسمي.',
        'Document verification hash not found.'
      );
    }

    if (existing.revoked_at) {
      throw new Decree501Error(
        409,
        'ALREADY_REVOKED',
        'هذه الوثيقة ملغاة مسبقاً.',
        'This document has already been revoked.'
      );
    }

    const revokedAt = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE document_verifications
           SET revoked_at = ?, revoked_by_user_id = ?, revoked_reason = ?
           WHERE hash = ?`
        )
        .run(revokedAt, params.actorUserId, cleanReason, existing.hash);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'REVOKE_OFFICIAL_DOCUMENT',
        entityType: 'DocumentVerification',
        entityId: existing.hash,
        oldValues: { status: 'ACTIVE' },
        newValues: {
          status: 'REVOKED',
          serialNo: existing.serial_no,
          formType: existing.form_type,
          studentId: existing.student_id,
          revokedReason: cleanReason,
        },
        decreeRef: existing.decree_ref,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      hash: existing.hash,
      revokedAt,
      revokedReason: cleanReason,
    };
  }

  async issueCourseRosterReport(params: {
    courseId: string;
    termCode?: string;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
  }) {
    const course = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.credits, c.is_remedial,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                u_inst.full_name_ar as instructor_name_ar, u_inst.full_name_en as instructor_name_en
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN colleges col ON col.id = d.college_id
         LEFT JOIN users u_inst ON u_inst.id = c.instructor_user_id
         WHERE c.id = ?`
      )
      .get(params.courseId) as Record<string, unknown> | undefined;

    if (!course) {
      throw new Decree501Error(404, 'COURSE_NOT_FOUND', 'المقرر غير موجود.', 'Course not found.');
    }

    const sql = params.termCode
      ? `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                s.registration_no as student_reg_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         WHERE ce.course_id = ? AND ce.term_code = ?
         ORDER BY s.registration_no ASC`
      : `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                s.registration_no as student_reg_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         WHERE ce.course_id = ?
         ORDER BY ce.term_code ASC, s.registration_no ASC`;

    const gradeRows = (
      params.termCode
        ? this.db.prepare(sql).all(params.courseId, params.termCode)
        : this.db.prepare(sql).all(params.courseId)
    ) as Record<string, unknown>[];

    if (gradeRows.length === 0) {
      throw new Decree501Error(
        404,
        'NO_COURSE_ENROLLMENTS',
        'لا توجد نتائج طلبة مسجلة لهذا المقرر.',
        'No student enrollments found for this course.'
      );
    }

    const hasUnlocked = gradeRows.some((g) => g.status !== GradeStatus.LOCKED_BY_COLLEGE);
    const isDraftWatermark = hasUnlocked;
    const issuedAt = new Date().toISOString();
    const rawPayload = `course|${params.courseId}|${params.termCode || 'ALL'}|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(rawPayload).digest('hex');
    const serialNo = buildSerialNo('course_results_roster', hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      margin: 1,
      width: 128,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const issuer = this.db
      .prepare('SELECT full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.actorUserId) as { full_name_ar: string; full_name_en: string };

    const firstDecreeRef = gradeRows.find((g) => g.decree_ref)?.decree_ref;
    const decreeRef = firstDecreeRef ? String(firstDecreeRef) : serialNo;

    const academicParams = getAcademicParameters(this.db);
    const grades = gradeRows.map((g) => {
      const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
      const isRemedial = Number(g.is_remedial) === 1;
      const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
      const totalScore = Number(g.total_score);
      const status = g.status as GradeStatus;
      return {
        gradeId: String(g.grade_id),
        enrollmentId: String(g.enrollment_id),
        studentId: String(g.student_id),
        studentRegNo: String(g.student_reg_no),
        studentNameAr: String(g.student_name_ar),
        studentNameEn: String(g.student_name_en),
        departmentId: String(g.department_id),
        departmentNameAr: String(g.department_name_ar),
        departmentNameEn: String(g.department_name_en),
        collegeId: String(g.college_id),
        courseId: String(g.course_id),
        courseCode: String(g.course_code),
        courseTitleAr: String(g.course_title_ar),
        courseTitleEn: String(g.course_title_en),
        credits: Number(g.credits),
        isRemedial,
        termCode: String(g.term_code),
        attemptNumber: Number(g.attempt_number),
        isRetakeForImprovement: Number(g.is_retake_for_improvement) === 1,
        absencePercentage: Number(g.absence_percentage),
        hasApprovedExcuse: Number(g.has_approved_excuse) === 1,
        isBarredFromExam,
        midtermScore: Number(g.midterm_score),
        researchActivity: Number(g.research_activity),
        finalExamScore: Number(g.final_exam_score),
        totalScore,
        gradeLabelAr: String(g.grade_label_ar),
        gradeLabelEn: String(g.grade_label_en),
        letterGrade: computeLetterGrade({
          totalScore,
          isPassed,
          isRemedial,
          isBarredFromExam,
          status,
          thresholds: academicParams,
        }).code,
        isPassed,
        status,
        lockedAt: g.locked_at ? String(g.locked_at) : null,
        decreeRef: g.decree_ref ? String(g.decree_ref) : null,
      };
    });

    const passedCount = grades.filter((g) => g.isPassed === true).length;
    const barredCount = grades.filter((g) => g.isBarredFromExam).length;
    const failedCount = grades.filter((g) => g.isPassed === false).length;
    const avgScore =
      grades.length > 0
        ? Number((grades.reduce((acc, g) => acc + Number(g.totalScore), 0) / grades.length).toFixed(2))
        : 0;
    const averageLetterGrade =
      grades.length > 0 ? computeGpaLetterGrade(avgScore, academicParams).code : null;

    const hmacDigest = computeDocumentHmacDigest({
      hash,
      serialNo,
      formType: 'course_results_roster',
      targetId: params.courseId,
      issuedAt,
    });

    const snapshot = {
      algorithm: 'HMAC-SHA256',
      hmacDigest,
      collegeNameAr: String(course.college_name_ar),
      collegeNameEn: String(course.college_name_en),
      departmentNameAr: String(course.department_name_ar),
      departmentNameEn: String(course.department_name_en),
      termCode: params.termCode || grades[0].termCode,
      totalStudents: grades.length,
      passedCount,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_verifications (
             hash, serial_no, form_type, student_id, course_id,
             is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
           ) VALUES (?, ?, 'course_results_roster', NULL, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          hash,
          serialNo,
          params.courseId,
          isDraftWatermark ? 1 : 0,
          decreeRef,
          JSON.stringify(snapshot),
          params.actorUserId,
          issuedAt
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ISSUE_OFFICIAL_COURSE_ROSTER',
        entityType: 'DocumentVerification',
        entityId: hash,
        oldValues: null,
        newValues: {
          serialNo,
          formType: 'course_results_roster',
          courseId: params.courseId,
          termCode: params.termCode ?? null,
          studentCount: gradeRows.length,
          isDraftWatermark,
          signatureAlgorithm: 'HMAC-SHA256',
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      hash,
      serialNo,
      formType: 'course_results_roster' as const,
      issuedAt,
      isDraftWatermark,
      qrDataUrl,
      verifyUrl,
      signatureVerified: true,
      signatureAlgorithm: 'HMAC-SHA256',
      verificationCount: 0,
      lastVerifiedAt: null,
      decreeRef,
      issuedByNameAr: issuer.full_name_ar,
      issuedByNameEn: issuer.full_name_en,
      course: {
        id: String(course.id),
        code: String(course.code),
        titleAr: String(course.title_ar),
        titleEn: String(course.title_en),
        credits: Number(course.credits),
        isRemedial: Number(course.is_remedial) === 1,
        termCode: params.termCode || grades[0].termCode,
        departmentNameAr: String(course.department_name_ar),
        departmentNameEn: String(course.department_name_en),
        collegeNameAr: String(course.college_name_ar),
        collegeNameEn: String(course.college_name_en),
        instructorNameAr: course.instructor_name_ar ? String(course.instructor_name_ar) : '—',
        instructorNameEn: course.instructor_name_en ? String(course.instructor_name_en) : '—',
      },
      summary: {
        totalStudents: grades.length,
        passedCount,
        failedCount,
        barredCount,
        averageScore: avgScore,
        averageLetterGrade,
      },
      grades,
    };
  }

  getGraduationPipeline(params: {
    actorRole: RoleCode;
    isInScope?: (ctx: {
      studentId?: string | null;
      collegeId?: string | null;
      departmentId?: string | null;
      thesisId?: string | null;
    }) => boolean;
  }): GraduationPipelineResponse {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.registration_no, u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id,
                (SELECT t.id FROM theses t WHERE t.student_id = s.id LIMIT 1) as thesis_id,
                EXISTS(
                  SELECT 1 FROM document_verifications dv
                  WHERE dv.student_id = s.id AND dv.form_type = 'graduation_certificate'
                    AND dv.revoked_at IS NULL AND dv.is_draft_watermark = 0
                ) as has_final_certificate,
                EXISTS(
                  SELECT 1 FROM document_verifications dv
                  WHERE dv.student_id = s.id AND dv.form_type = 'official_transcript'
                    AND dv.revoked_at IS NULL AND dv.is_draft_watermark = 0
                ) as has_official_transcript,
                ga.archive_ref
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         LEFT JOIN graduated_student_archives ga ON ga.student_id = s.id
         WHERE s.current_state = 'GRADUATED'
         ORDER BY s.registration_no ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const scopedRows = params.isInScope
      ? rows.filter((r) =>
          params.isInScope!({
            studentId: String(r.id),
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
            thesisId: r.thesis_id ? String(r.thesis_id) : null,
          })
        )
      : rows;

    const academicParams = getAcademicParameters(this.db);
    const eligibilityMap = evaluateGraduationEligibilityBatch(
      this.db,
      scopedRows.map((r) => String(r.id)),
      academicParams
    );

    let readyForIssuanceCount = 0;
    let pendingClearanceCount = 0;
    let pendingFeesOrAcademicCount = 0;
    let fullyIssuedCount = 0;
    let archivedCount = 0;

    const candidates: GraduationPipelineCandidate[] = [];
    for (const r of scopedRows) {
      const studentId = String(r.id);
      const eligibility = eligibilityMap.get(studentId);
      if (!eligibility) continue;
      const hasFinalCertificate = Number(r.has_final_certificate) === 1;
      const hasOfficialTranscript = Number(r.has_official_transcript) === 1;
      const archiveRef = r.archive_ref ? String(r.archive_ref) : null;
      const isArchived = Boolean(archiveRef);

      if (isArchived) archivedCount += 1;
      if (hasFinalCertificate && hasOfficialTranscript) {
        fullyIssuedCount += 1;
      } else if (eligibility.eligible) {
        readyForIssuanceCount += 1;
      } else if (
        eligibility.checks.requirementsCompleted &&
        eligibility.checks.gradesApproved &&
        eligibility.checks.feesPaidInFull &&
        !eligibility.checks.clearanceCompleted
      ) {
        pendingClearanceCount += 1;
      } else {
        pendingFeesOrAcademicCount += 1;
      }

      candidates.push({
        studentId,
        registrationNo: String(r.registration_no),
        fullNameAr: String(r.full_name_ar),
        fullNameEn: String(r.full_name_en),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        degreeTrack: String(r.degree_track) as DegreeTrack,
        eligibility,
        hasFinalCertificate,
        hasOfficialTranscript,
        isArchived,
        archiveRef,
      });
    }

    return {
      summary: {
        totalGraduated: candidates.length,
        readyForIssuanceCount,
        pendingClearanceCount,
        pendingFeesOrAcademicCount,
        fullyIssuedCount,
        archivedCount,
      },
      candidates,
    };
  }

  async issueGraduationPackage(params: {
    studentId: string;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
    decreeRefOverride?: string;
  }): Promise<{
    certificate: VerifiedDocumentPayload;
    transcript: VerifiedDocumentPayload;
    decreeRef: string;
    issuedAt: string;
    notificationEnqueued: boolean;
  }> {
    const academicParams = getAcademicParameters(this.db);
    const eligibility = assertGraduationDocumentEligible(
      this.db,
      params.studentId,
      'graduation_certificate',
      academicParams
    );
    const { studentRow, gradeRows, thesis } = this.loadStudentAndAcademicContext(params.studentId);

    const issuer = this.db
      .prepare('SELECT full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.actorUserId) as { full_name_ar: string; full_name_en: string };

    const issuedAt = new Date().toISOString();
    const cleanBase = params.baseUrl.replace(/\/+$/, '');

    const certHash = crypto
      .createHash('sha256')
      .update(`${params.studentId}|graduation_certificate|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`)
      .digest('hex');
    const certSerialNo = buildSerialNo('graduation_certificate', certHash, issuedAt);
    const certVerifyUrl = `${cleanBase}/?verify=${certHash}`;

    const trnHash = crypto
      .createHash('sha256')
      .update(`${params.studentId}|official_transcript|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`)
      .digest('hex');
    const trnSerialNo = buildSerialNo('official_transcript', trnHash, issuedAt);
    const trnVerifyUrl = `${cleanBase}/?verify=${trnHash}`;

    const [certQrDataUrl, trnQrDataUrl] = await Promise.all([
      QRCode.toDataURL(certVerifyUrl, {
        margin: 1,
        width: 128,
        color: { dark: '#0f172a', light: '#ffffff' },
      }),
      QRCode.toDataURL(trnVerifyUrl, {
        margin: 1,
        width: 128,
        color: { dark: '#0f172a', light: '#ffffff' },
      }),
    ]);

    const decreeRef =
      params.decreeRefOverride?.trim() ||
      thesis?.decreeRef ||
      eligibility.details.clearanceDecreeRef ||
      certSerialNo;
    const rawGpa = Number(studentRow.cumulative_gpa);
    const appreciation = computeAppreciation(rawGpa, academicParams);
    const gpaLetterGrade = computeGpaLetterGrade(rawGpa, academicParams).code;

    const buildSnapshotJson = (hash: string, serialNo: string, formType: ReportFormType) => {
      const hmacDigest = computeDocumentHmacDigest({
        hash,
        serialNo,
        formType,
        targetId: params.studentId,
        issuedAt,
      });
      return JSON.stringify({
        algorithm: 'HMAC-SHA256',
        hmacDigest,
        degreeTrack: String(studentRow.degree_track),
        collegeNameAr: String(studentRow.college_name_ar),
        collegeNameEn: String(studentRow.college_name_en),
        departmentNameAr: String(studentRow.department_name_ar),
        departmentNameEn: String(studentRow.department_name_en),
        cumulativeGpa: rawGpa,
        gpaMasked: false,
        appreciationAr: appreciation.ar,
        appreciationEn: appreciation.en,
        earnedCredits: Number(studentRow.earned_credits),
        requiredCredits: Number(studentRow.required_credits),
        studentState: String(studentRow.current_state),
        thesisTitleAr: thesis?.titleAr ?? null,
        thesisTitleEn: thesis?.titleEn ?? null,
        defenseVerdict: thesis?.verdict ?? null,
        termCode: null,
        formMeta: null,
      });
    };

    const certSnapshotJson = buildSnapshotJson(certHash, certSerialNo, 'graduation_certificate');
    const trnSnapshotJson = buildSnapshotJson(trnHash, trnSerialNo, 'official_transcript');

    this.db.transaction(() => {
      const insertStmt = this.db.prepare(
        `INSERT INTO document_verifications (
           hash, serial_no, form_type, student_id, course_id, is_draft_watermark,
           decree_ref, snapshot_json, issued_by_user_id, issued_at
         ) VALUES (?, ?, ?, ?, NULL, 0, ?, ?, ?, ?)`
      );
      insertStmt.run(
        certHash,
        certSerialNo,
        'graduation_certificate',
        params.studentId,
        decreeRef,
        certSnapshotJson,
        params.actorUserId,
        issuedAt
      );
      insertStmt.run(
        trnHash,
        trnSerialNo,
        'official_transcript',
        params.studentId,
        decreeRef,
        trnSnapshotJson,
        params.actorUserId,
        issuedAt
      );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ISSUE_GRADUATION_PACKAGE',
        entityType: 'Student',
        entityId: params.studentId,
        oldValues: null,
        newValues: {
          certificateHash: certHash,
          certificateSerialNo: certSerialNo,
          transcriptHash: trnHash,
          transcriptSerialNo: trnSerialNo,
          decreeRef,
          signatureAlgorithm: 'HMAC-SHA256',
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    const notifResult = enqueueGraduationPackageIssuedNotification(this.db, {
      studentId: params.studentId,
      certSerialNo,
      transcriptSerialNo: trnSerialNo,
      decreeRef,
      actorUserId: params.actorUserId,
    });

    const { student, grades } = this.mapStudentPayload(studentRow, gradeRows, false, academicParams);

    const buildDocPayload = (
      hash: string,
      serialNo: string,
      formType: ReportFormType,
      verifyUrl: string,
      qrDataUrl: string
    ): VerifiedDocumentPayload => ({
      hash,
      serialNo,
      formType,
      issuedAt,
      isDraftWatermark: false,
      qrDataUrl,
      verifyUrl,
      decreeRef,
      issuedByNameAr: issuer.full_name_ar,
      issuedByNameEn: issuer.full_name_en,
      graduationAppreciation: appreciation,
      gpaLetterGrade,
      formMeta: null,
      signatureVerified: true,
      signatureAlgorithm: 'HMAC-SHA256',
      verificationCount: 0,
      lastVerifiedAt: null,
      revokedAt: null,
      revokedReason: null,
      revokedByNameAr: null,
      revokedByNameEn: null,
      student,
      grades,
      thesis,
    });

    return {
      certificate: buildDocPayload(
        certHash,
        certSerialNo,
        'graduation_certificate',
        certVerifyUrl,
        certQrDataUrl
      ),
      transcript: buildDocPayload(
        trnHash,
        trnSerialNo,
        'official_transcript',
        trnVerifyUrl,
        trnQrDataUrl
      ),
      decreeRef,
      issuedAt,
      notificationEnqueued: notifResult.enqueued,
    };
  }

  private loadBatchStudentProfileBundles(
    orderedIds: string[],
    actorRole: RoleCode,
    cachedAcademicParams?: AcademicParameters
  ): BatchStudentProfileBundle[] {
    if (orderedIds.length === 0) return [];
    const academicParams = cachedAcademicParams ?? getAcademicParameters(this.db);
    const maskForStudent =
      actorRole === RoleCode.GRADUATE_STUDENT && academicParams.enforceFinancialHoldMasking;
    const placeholders = orderedIds.map(() => '?').join(', ');

    const studentRows = this.db
      .prepare(
        `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                p.min_graduation_gpa, p.min_course_pass_grade,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                COALESCE((
                  SELECT ROUND(
                    COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                    COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                    2
                  )
                  FROM tuition_ledger_entries tle
                  WHERE tle.student_id = s.id
                ), 0) as tuition_balance_due
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         WHERE s.id IN (${placeholders})`
      )
      .all(...orderedIds) as Record<string, unknown>[];

    const gradeRowsAll = this.db
      .prepare(
        `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                s.registration_no as student_reg_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         WHERE ce.student_id IN (${placeholders})
         ORDER BY c.is_remedial ASC, ce.term_code ASC, ce.attempt_number ASC`
      )
      .all(...orderedIds) as Record<string, unknown>[];

    const gradesByStudent = new Map<string, GradeRow[]>();
    for (const g of gradeRowsAll) {
      const sid = String(g.student_id);
      const stuFinHold = studentRows.find((sr) => String(sr.id) === sid)?.financial_hold;
      const mask = maskForStudent && Number(stuFinHold) === 1;
      const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
      const isRemedial = Number(g.is_remedial) === 1;
      const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
      const totalScore = mask ? ('MASKED_FINANCIAL_HOLD' as const) : Number(g.total_score);
      const status = g.status as GradeStatus;
      const row: GradeRow = {
        gradeId: String(g.grade_id),
        enrollmentId: String(g.enrollment_id),
        studentId: sid,
        studentRegNo: String(g.student_reg_no),
        studentNameAr: String(g.student_name_ar),
        studentNameEn: String(g.student_name_en),
        departmentId: String(g.department_id),
        departmentNameAr: String(g.department_name_ar),
        departmentNameEn: String(g.department_name_en),
        collegeId: String(g.college_id),
        courseId: String(g.course_id),
        courseCode: String(g.course_code),
        courseTitleAr: String(g.course_title_ar),
        courseTitleEn: String(g.course_title_en),
        credits: Number(g.credits),
        isRemedial,
        termCode: String(g.term_code),
        attemptNumber: Number(g.attempt_number),
        isRetakeForImprovement: Number(g.is_retake_for_improvement) === 1,
        absencePercentage: Number(g.absence_percentage),
        hasApprovedExcuse: Number(g.has_approved_excuse) === 1,
        isBarredFromExam,
        midtermScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.midterm_score),
        researchActivity: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.research_activity),
        finalExamScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.final_exam_score),
        totalScore,
        gradeLabelAr: mask ? 'محجوب لوجود حجز مالي' : String(g.grade_label_ar),
        gradeLabelEn: mask ? 'MASKED_FINANCIAL_HOLD' : String(g.grade_label_en),
        letterGrade: computeLetterGrade({
          totalScore,
          isPassed,
          isRemedial,
          isBarredFromExam,
          status,
          thresholds: academicParams,
        }).code,
        isPassed,
        status,
        lockedAt: g.locked_at ? String(g.locked_at) : null,
        decreeRef: g.decree_ref ? String(g.decree_ref) : null,
      };
      const arr = gradesByStudent.get(sid);
      if (arr) arr.push(row);
      else gradesByStudent.set(sid, [row]);
    }

    const thesisRows = this.db
      .prepare(`SELECT * FROM theses WHERE student_id IN (${placeholders})`)
      .all(...orderedIds) as Record<string, unknown>[];

    const supervisorsByThesis = new Map<string, ThesisRecord['supervisors']>();
    const reportsByThesis = new Map<string, ThesisRecord['periodicReports']>();
    const committeeByThesis = new Map<string, ThesisRecord['defenseCommittee']>();

    if (thesisRows.length > 0) {
      const thesisIds = thesisRows.map((t) => String(t.id));
      const tPlaceholders = thesisIds.map(() => '?').join(', ');

      const supervisorRows = this.db
        .prepare(
          `SELECT sa.id, sa.thesis_id, u.full_name_ar as name_ar, u.full_name_en as name_en,
                  u.academic_rank_ar, u.academic_rank_en, sa.role_type
           FROM supervisor_assignments sa
           JOIN users u ON u.id = sa.supervisor_user_id
           WHERE sa.thesis_id IN (${tPlaceholders})`
        )
        .all(...thesisIds) as Record<string, unknown>[];
      for (const sp of supervisorRows) {
        const tid = String(sp.thesis_id);
        const item = {
          id: String(sp.id),
          nameAr: String(sp.name_ar),
          nameEn: String(sp.name_en),
          academicRankAr: String(sp.academic_rank_ar),
          academicRankEn: String(sp.academic_rank_en),
          roleType: sp.role_type as 'PRIMARY' | 'CO_SUPERVISOR',
        };
        const arr = supervisorsByThesis.get(tid);
        if (arr) arr.push(item);
        else supervisorsByThesis.set(tid, [item]);
      }

      const reportRows = this.db
        .prepare(
          `SELECT * FROM periodic_reports WHERE thesis_id IN (${tPlaceholders}) ORDER BY submitted_at DESC`
        )
        .all(...thesisIds) as Record<string, unknown>[];
      for (const pr of reportRows) {
        const tid = String(pr.thesis_id);
        const item = {
          id: String(pr.id),
          reportTerm: String(pr.report_term),
          completionPct: Number(pr.completion_pct),
          isSatisfactory: Number(pr.is_satisfactory) === 1,
          remarksAr: String(pr.remarks_ar),
          remarksEn: String(pr.remarks_en),
          submittedAt: String(pr.submitted_at),
        };
        const arr = reportsByThesis.get(tid);
        if (arr) arr.push(item);
        else reportsByThesis.set(tid, [item]);
      }

      const committeeRows = this.db
        .prepare(`SELECT * FROM defense_committee_members WHERE thesis_id IN (${tPlaceholders})`)
        .all(...thesisIds) as Record<string, unknown>[];
      for (const dc of committeeRows) {
        const tid = String(dc.thesis_id);
        const item = {
          id: String(dc.id),
          memberNameAr: String(dc.member_name_ar),
          memberNameEn: String(dc.member_name_en),
          affiliationAr: String(dc.affiliation_ar),
          affiliationEn: String(dc.affiliation_en),
          roleLabel: dc.role_label as
            | 'CHAIR'
            | 'INTERNAL_EXAMINER'
            | 'EXTERNAL_EXAMINER'
            | 'SUPERVISOR',
          expiresAt: dc.expires_at ? String(dc.expires_at) : null,
        };
        const arr = committeeByThesis.get(tid);
        if (arr) arr.push(item);
        else committeeByThesis.set(tid, [item]);
      }
    }

    const thesisByStudent = new Map<string, ThesisRecord>();
    for (const t of thesisRows) {
      const tid = String(t.id);
      const sid = String(t.student_id);
      thesisByStudent.set(sid, {
        id: tid,
        studentId: sid,
        titleAr: String(t.title_ar),
        titleEn: String(t.title_en),
        proposalApprovedAt: t.proposal_approved_at ? String(t.proposal_approved_at) : null,
        plagiarismPct: t.plagiarism_pct !== null ? Number(t.plagiarism_pct) : null,
        isReadyForDefense: Number(t.is_ready_for_defense) === 1,
        defenseDate: t.defense_date ? String(t.defense_date) : null,
        defenseVenue: t.defense_venue ? String(t.defense_venue) : null,
        defenseNotes: t.defense_notes ? String(t.defense_notes) : null,
        revisionsCompletedAt: t.revisions_completed_at ? String(t.revisions_completed_at) : null,
        revisionsDecreeRef: t.revisions_decree_ref ? String(t.revisions_decree_ref) : null,
        verdict: t.verdict ? (String(t.verdict) as ThesisRecord['verdict']) : null,
        decreeRef: t.decree_ref ? String(t.decree_ref) : null,
        midtermEvalStatus: (t.midterm_eval_status
          ? String(t.midterm_eval_status)
          : 'PENDING') as ThesisRecord['midtermEvalStatus'],
        midtermEvalScore:
          t.midterm_eval_score !== null && t.midterm_eval_score !== undefined
            ? Number(t.midterm_eval_score)
            : null,
        midtermEvalDate: t.midterm_eval_date ? String(t.midterm_eval_date) : null,
        midtermEvalDecreeRef: t.midterm_eval_decree_ref ? String(t.midterm_eval_decree_ref) : null,
        midtermEvalRemarksAr: t.midterm_eval_remarks_ar ? String(t.midterm_eval_remarks_ar) : null,
        midtermEvalRemarksEn: t.midterm_eval_remarks_en ? String(t.midterm_eval_remarks_en) : null,
        supervisors: supervisorsByThesis.get(tid) ?? [],
        periodicReports: reportsByThesis.get(tid) ?? [],
        defenseCommittee: committeeByThesis.get(tid) ?? [],
      });
    }

    const transitionRowsAll = this.db
      .prepare(
        `SELECT t.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM student_state_transitions t
         JOIN users u ON u.id = t.actor_user_id
         WHERE t.student_id IN (${placeholders})
         ORDER BY t.created_at DESC`
      )
      .all(...orderedIds) as Record<string, unknown>[];

    const transitionsByStudent = new Map<string, LifecycleTransitionLog[]>();
    for (const tr of transitionRowsAll) {
      const sid = String(tr.student_id);
      const item: LifecycleTransitionLog = {
        id: String(tr.id),
        studentId: sid,
        fromState: String(tr.from_state) as StudentLifecycleState,
        toState: String(tr.to_state) as StudentLifecycleState,
        eventName: String(tr.event_name),
        decreeRef: tr.decree_ref ? String(tr.decree_ref) : null,
        notes: tr.notes ? String(tr.notes) : null,
        actorNameAr: String(tr.actor_name_ar),
        actorNameEn: String(tr.actor_name_en),
        actorRole: String(tr.actor_role),
        createdAt: String(tr.created_at),
      };
      const arr = transitionsByStudent.get(sid);
      if (arr) arr.push(item);
      else transitionsByStudent.set(sid, [item]);
    }

    const studentMap = new Map(studentRows.map((sr) => [String(sr.id), sr]));
    const bundles: BatchStudentProfileBundle[] = [];

    for (const sid of orderedIds) {
      const r = studentMap.get(sid);
      if (!r) continue;
      const financialHold = Number(r.financial_hold) === 1;
      const shouldMask = maskForStudent && financialHold;
      const student: StudentRecord = {
        id: sid,
        registrationNo: String(r.registration_no),
        userId: String(r.user_id),
        fullNameAr: String(r.full_name_ar),
        fullNameEn: String(r.full_name_en),
        nationalId: String(r.national_id),
        programId: String(r.program_id),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        degreeTrack: String(r.degree_track) as DegreeTrack,
        departmentId: String(r.department_id),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        collegeId: String(r.college_id),
        collegeNameAr: String(r.college_name_ar),
        collegeNameEn: String(r.college_name_en),
        currentState: String(r.current_state) as StudentLifecycleState,
        cumulativeGpa: shouldMask ? 'MASKED_FINANCIAL_HOLD' : Number(r.cumulative_gpa),
        earnedCredits: Number(r.earned_credits),
        requiredCredits: Number(r.required_credits),
        retakenCreditsUsed: Number(r.retaken_credits_used),
        maxRetakeCreditsCap: Number(r.max_retake_credits_cap),
        academicWarningsCount: Number(r.academic_warnings_count),
        usedSuspensionTerms: Number(r.used_suspension_terms),
        maxSuspensionTerms: Number(r.max_suspension_terms),
        consecutiveInterrupted: Number(r.consecutive_interrupted),
        comprehensiveExamPassed: Number(r.comprehensive_exam_passed) === 1,
        financialHold,
        enrolledTerm: String(r.enrolled_term),
        minGraduationGpa: Number(r.min_graduation_gpa),
        minCoursePassGrade: Number(r.min_course_pass_grade),
        email: r.email ? String(r.email) : undefined,
        phoneNumber: r.phone_number ? String(r.phone_number) : null,
        clearanceCompleted: Number(r.clearance_completed ?? 0) === 1,
        clearanceCompletedAt: r.clearance_completed_at ? String(r.clearance_completed_at) : null,
        clearanceDecreeRef: r.clearance_decree_ref ? String(r.clearance_decree_ref) : null,
        clearanceNotes: r.clearance_notes ? String(r.clearance_notes) : null,
        feeBalanceDue:
          r.tuition_balance_due !== undefined && r.tuition_balance_due !== null
            ? Math.round(Number(r.tuition_balance_due) * 100) / 100
            : undefined,
      };

      bundles.push({
        student,
        enrollments: gradesByStudent.get(sid) ?? [],
        thesis: thesisByStudent.get(sid) ?? null,
        transitions: transitionsByStudent.get(sid) ?? [],
      });
    }

    return bundles;
  }

  async issueBatchStudentProfilesReport(params: {
    studentIds: string[];
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
    includeBundles?: boolean;
    isInScope?: (ctx: {
      studentId?: string | null;
      collegeId?: string | null;
      departmentId?: string | null;
      courseId?: string | null;
      thesisId?: string | null;
    }) => boolean;
  }): Promise<BatchStudentProfilesIssuedPayload> {
    const uniqueIds: string[] = [];
    const seen = new Set<string>();
    for (const rawId of params.studentIds) {
      const clean = String(rawId ?? '').trim();
      if (!clean || clean.length > 120 || seen.has(clean)) continue;
      seen.add(clean);
      uniqueIds.push(clean);
    }

    if (uniqueIds.length === 0) {
      throw new Decree501Error(
        400,
        'BATCH_STUDENTS_REQUIRED',
        'يرجى تحديد طالب واحد على الأقل لإصدار حزمة التقارير.',
        'At least one studentId is required to issue a batch student profiles report.'
      );
    }

    if (uniqueIds.length > 200) {
      throw new Decree501Error(
        400,
        'BATCH_LIMIT_EXCEEDED',
        'الحد الأقصى لحزمة تقارير ملفات الطلبة هو 200 طالب في العملية الواحدة.',
        'Batch student profiles report supports up to 200 students per request.'
      );
    }

    const placeholders = uniqueIds.map(() => '?').join(', ');
    const rows = this.db
      .prepare(
        `SELECT s.id, s.registration_no, p.department_id, d.college_id,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.name_ar as college_name_ar, c.name_en as college_name_en,
                (SELECT t.id FROM theses t WHERE t.student_id = s.id ORDER BY t.proposal_approved_at DESC LIMIT 1) as thesis_id
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         WHERE s.id IN (${placeholders})`
      )
      .all(...uniqueIds) as Array<{
      id: string;
      registration_no: string;
      department_id: string;
      college_id: string;
      department_name_ar: string;
      department_name_en: string;
      college_name_ar: string;
      college_name_en: string;
      thesis_id: string | null;
    }>;

    const byId = new Map(rows.map((r) => [String(r.id), r]));
    const orderedRows = uniqueIds
      .map((id) => byId.get(id))
      .filter((r): r is NonNullable<typeof r> => Boolean(r));

    if (orderedRows.length !== uniqueIds.length) {
      throw new Decree501Error(
        404,
        'STUDENT_NOT_FOUND',
        'تعذر العثور على أحد ملفات الطلبة المحددة في الحزمة.',
        'One or more selected students were not found.'
      );
    }

    if (params.isInScope) {
      const outOfScope = orderedRows.find(
        (r) =>
          !params.isInScope!({
            studentId: String(r.id),
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
            thesisId: r.thesis_id ? String(r.thesis_id) : null,
          })
      );
      if (outOfScope) {
        throw new Decree501Error(
          403,
          'SCOPE_VIOLATION',
          'غير مصرح لك بإصدار حزمة تقارير تتضمن طالباً خارج نطاق صلاحياتك.',
          'Access denied: batch contains a student outside your assigned academic scope.'
        );
      }
    }

    const issuedAt = new Date().toISOString();
    const orderedIds = orderedRows.map((r) => String(r.id));
    const registrationNos = orderedRows.map((r) => String(r.registration_no));
    const departmentIds = orderedRows.map((r) => String(r.department_id));
    const collegeIds = orderedRows.map((r) => String(r.college_id));
    const targetId = orderedIds.join(',');
    const rawPayload = `batch_profiles|${targetId}|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(rawPayload).digest('hex');
    const serialNo = buildSerialNo('batch_student_profiles', hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      margin: 1,
      width: 128,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const issuer = this.db
      .prepare('SELECT full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.actorUserId) as { full_name_ar: string; full_name_en: string };

    const hmacDigest = computeDocumentHmacDigest({
      hash,
      serialNo,
      formType: 'batch_student_profiles',
      targetId,
      issuedAt,
    });

    const distinctColleges = Array.from(new Set(orderedRows.map((r) => String(r.college_name_ar))));
    const distinctCollegesEn = Array.from(new Set(orderedRows.map((r) => String(r.college_name_en))));
    const distinctDepts = Array.from(new Set(orderedRows.map((r) => String(r.department_name_ar))));
    const distinctDeptsEn = Array.from(new Set(orderedRows.map((r) => String(r.department_name_en))));

    const snapshot = {
      algorithm: 'HMAC-SHA256',
      hmacDigest,
      batchKind: 'student_profiles',
      studentCount: orderedIds.length,
      studentIds: orderedIds,
      registrationNos,
      departmentIds,
      collegeIds,
      collegeNameAr:
        distinctColleges.length === 1 ? distinctColleges[0] : `${distinctColleges.length} كليات`,
      collegeNameEn:
        distinctCollegesEn.length === 1 ? distinctCollegesEn[0] : `${distinctCollegesEn.length} Colleges`,
      departmentNameAr:
        distinctDepts.length === 1 ? distinctDepts[0] : `${distinctDepts.length} أقسام علمية`,
      departmentNameEn:
        distinctDeptsEn.length === 1 ? distinctDeptsEn[0] : `${distinctDeptsEn.length} Departments`,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_verifications (
             hash, serial_no, form_type, student_id, course_id,
             is_draft_watermark, decree_ref, snapshot_json, issued_by_user_id, issued_at
           ) VALUES (?, ?, 'batch_student_profiles', NULL, NULL, 0, ?, ?, ?, ?)`
        )
        .run(
          hash,
          serialNo,
          serialNo,
          JSON.stringify(snapshot),
          params.actorUserId,
          issuedAt
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ISSUE_BATCH_STUDENT_PROFILES_REPORT',
        entityType: 'DocumentVerification',
        entityId: hash,
        oldValues: null,
        newValues: {
          serialNo,
          formType: 'batch_student_profiles',
          studentCount: orderedIds.length,
          registrationNos: registrationNos.slice(0, 20),
          signatureAlgorithm: 'HMAC-SHA256',
        },
        decreeRef: serialNo,
        ipAddress: params.ipAddress,
      });
    })();

    const profiles = params.includeBundles
      ? this.loadBatchStudentProfileBundles(orderedIds, params.actorRole)
      : undefined;

    return {
      hash,
      serialNo,
      formType: 'batch_student_profiles',
      issuedAt,
      studentCount: orderedIds.length,
      registrationNos,
      verifyUrl,
      qrDataUrl,
      signatureAlgorithm: 'HMAC-SHA256',
      issuedByNameAr: issuer.full_name_ar,
      issuedByNameEn: issuer.full_name_en,
      ...(profiles ? { profiles } : {}),
    };
  }

  async issueStudentProfileQr(params: {
    studentId: string;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
  }): Promise<StudentProfileQrPayload> {
    const { studentRow, gradeRows, thesis } = this.loadStudentAndAcademicContext(params.studentId);
    const currentState = String(studentRow.current_state) as StudentLifecycleState;
    const acadParams = getAcademicParameters(this.db);
    const financialHold =
      acadParams.enforceFinancialHoldMasking && Number(studentRow.financial_hold) === 1;
    const isStudentPreview = params.actorRole === RoleCode.GRADUATE_STUDENT;
    const maskForStudent = isStudentPreview && financialHold;

    const isDraftWatermark =
      isStudentPreview ||
      [
        StudentLifecycleState.APPLICANT,
        StudentLifecycleState.DISMISSED_ACADEMIC,
        StudentLifecycleState.DISMISSED_PLAGIARISM,
        StudentLifecycleState.WITHDRAWN,
      ].includes(currentState);

    const issuedAtDate = new Date();
    const issuedAt = issuedAtDate.toISOString();
    const iat = Math.floor(issuedAtDate.getTime() / 1000);
    const exp = iat + STUDENT_QR_TTL_SECONDS;
    const expiresAt = new Date(exp * 1000).toISOString();
    const credentialId = crypto.randomBytes(8).toString('hex');

    const tokenPayload = {
      v: 1,
      typ: 'STUDENT_PROFILE_QR',
      cid: credentialId,
      sid: params.studentId,
      reg: String(studentRow.registration_no),
      st: currentState,
      iat,
      exp,
    };

    const payloadB64 = Buffer.from(JSON.stringify(tokenPayload), 'utf8').toString('base64url');
    const signingInput = `STUQR1.${payloadB64}`;
    const sigB64 = crypto
      .createHmac('sha256', getStudentQrSigningKey())
      .update(signingInput)
      .digest('base64url');
    const signedToken = `${signingInput}.${sigB64}`;

    const hash = crypto.createHash('sha256').update(signedToken).digest('hex');
    const serialNo = buildSerialNo('student_profile_credential', hash, issuedAt);
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${signedToken}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 220,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const issuer = this.db
      .prepare('SELECT full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.actorUserId) as { full_name_ar: string; full_name_en: string };

    const decreeRef = serialNo;
    const rawGpa = Number(studentRow.cumulative_gpa);
    const appreciation = computeAppreciation(rawGpa, acadParams);

    const snapshot = {
      credentialId,
      expiresAt,
      algorithm: 'HMAC-SHA256',
      degreeTrack: String(studentRow.degree_track),
      collegeNameAr: String(studentRow.college_name_ar),
      collegeNameEn: String(studentRow.college_name_en),
      departmentNameAr: String(studentRow.department_name_ar),
      departmentNameEn: String(studentRow.department_name_en),
      cumulativeGpa: financialHold ? null : rawGpa,
      gpaMasked: financialHold,
      appreciationAr: financialHold ? null : appreciation.ar,
      appreciationEn: financialHold ? null : appreciation.en,
      earnedCredits: Number(studentRow.earned_credits),
      requiredCredits: Number(studentRow.required_credits),
      studentState: currentState,
      thesisTitleAr: thesis?.titleAr ?? null,
      thesisTitleEn: thesis?.titleEn ?? null,
      defenseVerdict: thesis?.verdict ?? null,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_verifications (
             hash, serial_no, form_type, student_id, is_draft_watermark,
             decree_ref, snapshot_json, issued_by_user_id, issued_at
           ) VALUES (?, ?, 'student_profile_credential', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          hash,
          serialNo,
          params.studentId,
          isDraftWatermark ? 1 : 0,
          decreeRef,
          JSON.stringify(snapshot),
          params.actorUserId,
          issuedAt
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ISSUE_STUDENT_PROFILE_QR',
        entityType: 'DocumentVerification',
        entityId: hash,
        oldValues: null,
        newValues: {
          serialNo,
          credentialId,
          formType: 'student_profile_credential',
          studentId: params.studentId,
          registrationNo: String(studentRow.registration_no),
          algorithm: 'HMAC-SHA256',
          expiresAt,
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    const { student } = this.mapStudentPayload(studentRow, gradeRows, maskForStudent, acadParams);

    return {
      credentialId,
      serialNo,
      hash,
      signedToken,
      verifyUrl,
      qrDataUrl,
      algorithm: 'HMAC-SHA256',
      issuedAt,
      expiresAt,
      isDraftWatermark,
      decreeRef,
      issuedByNameAr: issuer.full_name_ar,
      issuedByNameEn: issuer.full_name_en,
      student,
    };
  }

  verifyStudentProfileQrToken(rawToken: string): {
    httpStatus: number;
    result: PublicVerifyResult;
  } {
    const token = rawToken.trim();
    const match = STU_QR_TOKEN_RE.exec(token);
    if (!match) {
      return {
        httpStatus: 400,
        result: {
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr: 'صيغة رمز البطاقة الموقّع غير صالحة.',
          messageEn: 'Malformed signed student credential QR token.',
        },
      };
    }

    const [, payloadB64, sigB64] = match;
    const expectedSig = crypto
      .createHmac('sha256', getStudentQrSigningKey())
      .update(`STUQR1.${payloadB64}`)
      .digest('base64url');

    const providedBuf = Buffer.from(sigB64, 'utf8');
    const expectedBuf = Buffer.from(expectedSig, 'utf8');

    if (
      providedBuf.length !== expectedBuf.length ||
      !crypto.timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return {
        httpStatus: 401,
        result: {
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr:
            'فشل التحقق التشفيري (HMAC-SHA256): التوقيع الرقمي لبطاقة الطالب غير صالح أو تعرض الرابط للتعديل.',
          messageEn:
            'Cryptographic signature verification failed (HMAC-SHA256): credential QR link is invalid or tampered.',
        },
      };
    }

    let parsed: {
      v?: unknown;
      typ?: unknown;
      cid?: unknown;
      sid?: unknown;
      reg?: unknown;
      iat?: unknown;
      exp?: unknown;
    };
    try {
      parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as typeof parsed;
    } catch {
      return {
        httpStatus: 400,
        result: {
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr: 'تعذر فك حزمة البيانات الموقعة في رمز QR.',
          messageEn: 'Failed to decode signed student credential payload.',
        },
      };
    }

    if (
      parsed.v !== 1 ||
      parsed.typ !== 'STUDENT_PROFILE_QR' ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.cid !== 'string' ||
      typeof parsed.iat !== 'number' ||
      typeof parsed.exp !== 'number'
    ) {
      return {
        httpStatus: 400,
        result: {
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr: 'حزمة بيانات بطاقة الطالب غير مكتملة.',
          messageEn: 'Signed student credential payload is missing required claims.',
        },
      };
    }

    const expiresAt = new Date(parsed.exp * 1000).toISOString();
    if (Date.now() / 1000 > parsed.exp) {
      return {
        httpStatus: 410,
        result: {
          valid: false,
          status: 'EXPIRED',
          signatureVerified: true,
          signatureAlgorithm: 'HMAC-SHA256',
          expiresAt,
          messageAr: 'انتهت صلاحية رمز التحقق التشفيري لهذه البطاقة. يرجى توليد رمز جديد من بوابة الطالب.',
          messageEn:
            'This cryptographically signed student credential QR has expired. Please generate a fresh QR code from the student portal.',
        },
      };
    }

    const hash = crypto.createHash('sha256').update(token).digest('hex');
    const dvRow = this.db
      .prepare(
        `SELECT dv.*, u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.hash = ?`
      )
      .get(hash) as Record<string, unknown> | undefined;

    if (dvRow && dvRow.student_id && String(dvRow.student_id) !== parsed.sid) {
      return {
        httpStatus: 401,
        result: {
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr: 'تعارض في ربط معرف الطالب للرمز الموقّع.',
          messageEn: 'Student credential binding mismatch.',
        },
      };
    }

    const revokedAt = dvRow?.revoked_at ? String(dvRow.revoked_at) : null;
    const revokedReason = dvRow?.revoked_reason ? String(dvRow.revoked_reason) : null;
    const isRevoked = Boolean(revokedAt);

    let studentRow: Record<string, unknown>;
    let thesis: VerifiedDocumentPayload['thesis'];
    try {
      const ctx = this.loadStudentAndAcademicContext(parsed.sid);
      studentRow = ctx.studentRow;
      thesis = ctx.thesis;
    } catch {
      return {
        httpStatus: 404,
        result: {
          valid: false,
          status: 'NOT_FOUND',
          signatureVerified: true,
          signatureAlgorithm: 'HMAC-SHA256',
          messageAr: 'ملف الطالب المرتبط بالرمز لم يعد موجوداً في السجل.',
          messageEn: 'Student profile referenced by this QR credential no longer exists.',
        },
      };
    }

    const currentState = String(studentRow.current_state) as StudentLifecycleState;
    const acadParams = getAcademicParameters(this.db);
    const financialHold =
      acadParams.enforceFinancialHoldMasking && Number(studentRow.financial_hold) === 1;
    const rawGpa = Number(studentRow.cumulative_gpa);
    const appreciation = computeAppreciation(rawGpa, acadParams);
    const issuedAt = dvRow?.issued_at
      ? String(dvRow.issued_at)
      : new Date(parsed.iat * 1000).toISOString();
    const serialNo = dvRow?.serial_no
      ? String(dvRow.serial_no)
      : buildSerialNo('student_profile_credential', hash, issuedAt);
    const isDraftWatermark =
      (dvRow ? Number(dvRow.is_draft_watermark) === 1 : false) ||
      [
        StudentLifecycleState.APPLICANT,
        StudentLifecycleState.DISMISSED_ACADEMIC,
        StudentLifecycleState.DISMISSED_PLAGIARISM,
        StudentLifecycleState.WITHDRAWN,
      ].includes(currentState);

    const verifiedAt = new Date().toISOString();
    let verificationCount = Number(dvRow?.verification_count ?? 0);
    if (dvRow) {
      verificationCount += 1;
      this.db
        .prepare(
          'UPDATE document_verifications SET verification_count = ?, last_verified_at = ? WHERE hash = ?'
        )
        .run(verificationCount, verifiedAt, hash);
    }

    return {
      httpStatus: 200,
      result: {
        valid: !isRevoked,
        revoked: isRevoked,
        status: isRevoked ? 'REVOKED' : isDraftWatermark ? 'DRAFT' : 'VALID',
        signatureVerified: true,
        signatureAlgorithm: 'HMAC-SHA256',
        verifiedAt,
        verificationCount,
        lastVerifiedAt: verifiedAt,
        liveDbMatched: true,
        liveDbNoteAr: 'متطابق لحظياً مع قاعدة البيانات',
        liveDbNoteEn: 'Live-matched against database',
        hash,
        serialNo,
        formType: 'student_profile_credential',
        registrationNo: String(studentRow.registration_no),
        studentNameAr: String(studentRow.full_name_ar),
        studentNameEn: String(studentRow.full_name_en),
        programNameAr: String(studentRow.program_name_ar),
        programNameEn: String(studentRow.program_name_en),
        degreeTrack: String(studentRow.degree_track) as PublicVerifyResult['degreeTrack'],
        collegeNameAr: String(studentRow.college_name_ar),
        collegeNameEn: String(studentRow.college_name_en),
        departmentNameAr: String(studentRow.department_name_ar),
        departmentNameEn: String(studentRow.department_name_en),
        cumulativeGpa: financialHold ? null : rawGpa,
        gpaMasked: financialHold,
        appreciationAr: financialHold ? null : appreciation.ar,
        appreciationEn: financialHold ? null : appreciation.en,
        earnedCredits: Number(studentRow.earned_credits),
        requiredCredits: Number(studentRow.required_credits),
        studentState: currentState,
        thesisTitleAr: thesis?.titleAr ?? null,
        thesisTitleEn: thesis?.titleEn ?? null,
        defenseVerdict: thesis?.verdict ?? null,
        isDraftWatermark,
        decreeRef: dvRow?.decree_ref ? String(dvRow.decree_ref) : serialNo,
        issuedByNameAr: dvRow?.issuer_name_ar ? String(dvRow.issuer_name_ar) : 'بوابة الطالب الجامعية',
        issuedByNameEn: dvRow?.issuer_name_en ? String(dvRow.issuer_name_en) : 'Al-Rifaq Graduate SIS',
        issuedAt,
        expiresAt,
        revokedAt,
        revokedReason,
      },
    };
  }
}
