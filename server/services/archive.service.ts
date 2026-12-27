import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  ArchiveBatchResult,
  ArchiveSnapshotPayload,
  ArchiveWorkspaceResponse,
  DegreeTrack,
  GradeStatus,
  GraduatedArchiveDossier,
  GraduatedArchiveSummary,
  PendingArchiveStudent,
  RoleCode,
  ScopeLevel,
  StudentLifecycleState,
} from '../../src/types/sis';
import { computeAppreciation, computeGpaLetterGrade, computeLetterGrade } from '../../src/utils/grades';
import { AuthenticatedActor, writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { Decree501Error } from './decree501.service';

const UNIVERSITY_ARCHIVE_ROLES = new Set<string>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
]);

function sha256Hex(content: string): string {
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

function timingSafeHexEquals(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
  } catch {
    return false;
  }
}

export class GraduatedArchiveService {
  constructor(private readonly db: Database.Database) {}

  private getScopeFilterForActor(actor: AuthenticatedActor): {
    sqlClause: string;
    params: unknown[];
    unscopedUniversity: boolean;
    deptIds: string[];
    collegeIds: string[];
  } {
    const baseRole = actor.activeRoleMeta?.baseRoleCode || actor.activeRole;
    const hasUnivScope =
      UNIVERSITY_ARCHIVE_ROLES.has(actor.activeRole) ||
      UNIVERSITY_ARCHIVE_ROLES.has(baseRole) ||
      actor.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
      );

    if (hasUnivScope) {
      return {
        sqlClause: '1=1',
        params: [],
        unscopedUniversity: true,
        deptIds: [],
        collegeIds: [],
      };
    }

    const collegeIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.COLLEGE)
      .map((s) => s.targetId);
    const deptIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT)
      .map((s) => s.targetId);

    const clauses: string[] = [];
    const params: unknown[] = [];

    if (collegeIds.length > 0) {
      clauses.push(`c.id IN (${collegeIds.map(() => '?').join(', ')})`);
      params.push(...collegeIds);
    }
    if (deptIds.length > 0) {
      clauses.push(`d.id IN (${deptIds.map(() => '?').join(', ')})`);
      params.push(...deptIds);
    }

    if (clauses.length === 0) {
      return {
        sqlClause: '1=0',
        params: [],
        unscopedUniversity: false,
        deptIds: [],
        collegeIds: [],
      };
    }

    return {
      sqlClause: `(${clauses.join(' OR ')})`,
      params,
      unscopedUniversity: false,
      deptIds,
      collegeIds,
    };
  }

  private assertActorCanAccessStudentOrg(
    actor: AuthenticatedActor,
    collegeId: string,
    departmentId: string
  ): void {
    const scope = this.getScopeFilterForActor(actor);
    if (scope.unscopedUniversity) return;
    if (scope.collegeIds.includes(collegeId) || scope.deptIds.includes(departmentId)) {
      return;
    }
    throw new Decree501Error(
      403,
      'SCOPE_ISOLATION_VIOLATION',
      'انتهاك العزل الإداري: ملف الطالب خارج النطاق الإداري المخصص لك.',
      'Hierarchical scope isolation: this graduate file lies outside your assigned college/department.'
    );
  }

  buildSnapshotForStudent(studentId: string): {
    snapshot: ArchiveSnapshotPayload;
    snapshotJson: string;
    snapshotSha256: string;
    meta: {
      studentId: string;
      registrationNo: string;
      nationalId: string;
      fullNameAr: string;
      fullNameEn: string;
      collegeId: string;
      collegeNameAr: string;
      collegeNameEn: string;
      departmentId: string;
      departmentNameAr: string;
      departmentNameEn: string;
      programId: string;
      programNameAr: string;
      programNameEn: string;
      degreeTrack: DegreeTrack;
      enrolledTerm: string;
      graduationTerm: string;
      graduationDate: string;
      cumulativeGpa: number;
      earnedCredits: number;
      requiredCredits: number;
      thesisTitleAr: string | null;
      thesisTitleEn: string | null;
      defenseVerdict: string | null;
      graduationDecreeRef: string | null;
      currentState: StudentLifecycleState;
    };
  } {
    const sRow = this.db
      .prepare(
        `SELECT s.*, u.email, u.national_id, u.phone_number, u.full_name_ar, u.full_name_en,
                p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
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

    if (!sRow) {
      throw new Decree501Error(
        404,
        'STUDENT_NOT_FOUND',
        'ملف الطالب غير موجود.',
        'Student record not found.'
      );
    }

    const acadParams = getAcademicParameters(this.db);

    const gradeRows = this.db
      .prepare(
        `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         WHERE ce.student_id = ?
         ORDER BY c.is_remedial ASC, ce.term_code ASC, ce.attempt_number ASC`
      )
      .all(studentId) as Record<string, unknown>[];

    const grades = gradeRows.map((g) => {
      const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
      const isRemedial = Number(g.is_remedial) === 1;
      const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
      const totalScore = Number(g.total_score);
      const status = String(g.status) as GradeStatus;
      return {
        gradeId: String(g.grade_id),
        enrollmentId: String(g.enrollment_id),
        studentId: String(g.student_id),
        studentRegNo: String(sRow.registration_no),
        studentNameAr: String(sRow.full_name_ar),
        studentNameEn: String(sRow.full_name_en),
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
          thresholds: acadParams,
        }).code,
        isPassed,
        status,
        lockedAt: g.locked_at ? String(g.locked_at) : null,
        decreeRef: g.decree_ref ? String(g.decree_ref) : null,
      };
    });

    const thesisRow = this.db
      .prepare('SELECT * FROM theses WHERE student_id = ?')
      .get(studentId) as Record<string, unknown> | undefined;

    let thesis: ArchiveSnapshotPayload['thesis'] = null;
    if (thesisRow) {
      const thesisId = String(thesisRow.id);
      const supervisors = this.db
        .prepare(
          `SELECT sa.id, u.full_name_ar as name_ar, u.full_name_en as name_en,
                  u.academic_rank_ar, u.academic_rank_en, sa.role_type
           FROM supervisor_assignments sa
           JOIN users u ON u.id = sa.supervisor_user_id
           WHERE sa.thesis_id = ?`
        )
        .all(thesisId) as Record<string, unknown>[];

      const periodicReports = this.db
        .prepare('SELECT * FROM periodic_reports WHERE thesis_id = ? ORDER BY submitted_at DESC')
        .all(thesisId) as Record<string, unknown>[];

      const defenseCommittee = this.db
        .prepare('SELECT * FROM defense_committee_members WHERE thesis_id = ?')
        .all(thesisId) as Record<string, unknown>[];

      thesis = {
        id: thesisId,
        studentId,
        titleAr: String(thesisRow.title_ar),
        titleEn: String(thesisRow.title_en),
        proposalApprovedAt: thesisRow.proposal_approved_at
          ? String(thesisRow.proposal_approved_at)
          : null,
        plagiarismPct:
          thesisRow.plagiarism_pct !== null && thesisRow.plagiarism_pct !== undefined
            ? Number(thesisRow.plagiarism_pct)
            : null,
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
          ? (String(thesisRow.verdict) as NonNullable<ArchiveSnapshotPayload['thesis']>['verdict'])
          : null,
        decreeRef: thesisRow.decree_ref ? String(thesisRow.decree_ref) : null,
        midtermEvalStatus: (thesisRow.midterm_eval_status
          ? String(thesisRow.midterm_eval_status)
          : 'PENDING') as NonNullable<ArchiveSnapshotPayload['thesis']>['midtermEvalStatus'],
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

    const transitionRows = this.db
      .prepare(
        `SELECT t.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM student_state_transitions t
         JOIN users u ON u.id = t.actor_user_id
         WHERE t.student_id = ?
         ORDER BY t.created_at ASC, t.rowid ASC`
      )
      .all(studentId) as Record<string, unknown>[];

    const transitions = transitionRows.map((tr) => ({
      id: String(tr.id),
      studentId: String(tr.student_id),
      fromState: String(tr.from_state) as StudentLifecycleState,
      toState: String(tr.to_state) as StudentLifecycleState,
      eventName: String(tr.event_name),
      decreeRef: tr.decree_ref ? String(tr.decree_ref) : null,
      notes: tr.notes ? String(tr.notes) : null,
      actorNameAr: String(tr.actor_name_ar),
      actorNameEn: String(tr.actor_name_en),
      actorRole: String(tr.actor_role),
      createdAt: String(tr.created_at),
    }));

    const docRows = this.db
      .prepare(
        `SELECT dv.hash, dv.serial_no, dv.form_type, dv.is_draft_watermark, dv.decree_ref,
                dv.issued_at, dv.revoked_at, dv.revoked_reason,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.student_id = ?
         ORDER BY dv.issued_at DESC`
      )
      .all(studentId) as Record<string, unknown>[];

    const issuedDocuments = docRows.map((d) => ({
      hash: String(d.hash),
      serialNo: d.serial_no ? String(d.serial_no) : null,
      formType: String(d.form_type),
      isDraftWatermark: Number(d.is_draft_watermark) === 1,
      decreeRef: d.decree_ref ? String(d.decree_ref) : null,
      issuedByNameAr: String(d.issuer_name_ar),
      issuedByNameEn: String(d.issuer_name_en),
      issuedAt: String(d.issued_at),
      revokedAt: d.revoked_at ? String(d.revoked_at) : null,
      revokedReason: d.revoked_reason ? String(d.revoked_reason) : null,
    }));

    const reqRows = this.db
      .prepare(
        `SELECT id, request_type, target_id, details, status, created_at
         FROM student_requests
         WHERE student_id = ?
         ORDER BY created_at DESC`
      )
      .all(studentId) as Record<string, unknown>[];

    const requests = reqRows.map((rq) => ({
      id: String(rq.id),
      requestType: String(rq.request_type),
      targetId: rq.target_id ? String(rq.target_id) : null,
      details: String(rq.details),
      status: String(rq.status),
      createdAt: String(rq.created_at),
    }));

    const attStatsRow = this.db
      .prepare(
        `SELECT
           COUNT(*) as total_sessions,
           SUM(CASE WHEN status = 'PRESENT' THEN 1 ELSE 0 END) as present_count,
           SUM(CASE WHEN status = 'LATE' THEN 1 ELSE 0 END) as late_count,
           SUM(CASE WHEN status = 'EXCUSED' THEN 1 ELSE 0 END) as excused_count,
           SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END) as absent_count
         FROM attendance_records
         WHERE student_id = ?`
      )
      .get(studentId) as {
      total_sessions: number;
      present_count: number | null;
      late_count: number | null;
      excused_count: number | null;
      absent_count: number | null;
    };

    const excuseStatsRow = this.db
      .prepare(
        `SELECT
           COUNT(*) as total_excuses,
           SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END) as approved_excuses
         FROM attendance_excuse_requests
         WHERE student_id = ?`
      )
      .get(studentId) as { total_excuses: number; approved_excuses: number | null };

    const gradTransition = [...transitions]
      .reverse()
      .find((t) => t.toState === StudentLifecycleState.GRADUATED);
    const graduationCert = issuedDocuments.find(
      (d) => d.formType === 'graduation_certificate' && !d.revokedAt && !d.isDraftWatermark
    );
    const graduationDate =
      gradTransition?.createdAt ||
      graduationCert?.issuedAt ||
      thesis?.defenseDate ||
      new Date().toISOString();
    const lastGradeTerm =
      grades.length > 0 ? grades[grades.length - 1].termCode : String(sRow.enrolled_term);
    const graduationTerm = gradTransition
      ? `${graduationDate.slice(0, 4)}`
      : lastGradeTerm;

    const cumulativeGpa = Number(sRow.cumulative_gpa);
    const appreciation = computeAppreciation(cumulativeGpa, acadParams);
    const gpaLetterGrade = computeGpaLetterGrade(cumulativeGpa, acadParams).code;
    const graduationDecreeRef =
      gradTransition?.decreeRef ||
      thesis?.decreeRef ||
      graduationCert?.decreeRef ||
      null;

    const snapshot: ArchiveSnapshotPayload = {
      schemaVersion: 'DEC501-ARC-V1',
      capturedAt: new Date().toISOString(),
      student: {
        id: String(sRow.id),
        registrationNo: String(sRow.registration_no),
        userId: String(sRow.user_id),
        fullNameAr: String(sRow.full_name_ar),
        fullNameEn: String(sRow.full_name_en),
        nationalId: String(sRow.national_id),
        email: String(sRow.email),
        phoneNumber: sRow.phone_number ? String(sRow.phone_number) : null,
        programId: String(sRow.program_id),
        programCode: String(sRow.program_code),
        programNameAr: String(sRow.program_name_ar),
        programNameEn: String(sRow.program_name_en),
        degreeTrack: String(sRow.degree_track) as DegreeTrack,
        departmentId: String(sRow.department_id),
        departmentNameAr: String(sRow.department_name_ar),
        departmentNameEn: String(sRow.department_name_en),
        collegeId: String(sRow.college_id),
        collegeNameAr: String(sRow.college_name_ar),
        collegeNameEn: String(sRow.college_name_en),
        currentState: String(sRow.current_state) as StudentLifecycleState,
        cumulativeGpa,
        gpaLetterGrade,
        appreciationAr: appreciation.ar,
        appreciationEn: appreciation.en,
        earnedCredits: Number(sRow.earned_credits),
        requiredCredits: Number(sRow.required_credits),
        retakenCreditsUsed: Number(sRow.retaken_credits_used),
        maxRetakeCreditsCap: Number(sRow.max_retake_credits_cap),
        academicWarningsCount: Number(sRow.academic_warnings_count),
        usedSuspensionTerms: Number(sRow.used_suspension_terms),
        maxSuspensionTerms: Number(sRow.max_suspension_terms),
        consecutiveInterrupted: Number(sRow.consecutive_interrupted),
        comprehensiveExamPassed: Number(sRow.comprehensive_exam_passed) === 1,
        financialHold: Number(sRow.financial_hold) === 1,
        enrolledTerm: String(sRow.enrolled_term),
        graduationTerm,
        graduationDate,
        graduationDecreeRef,
        minGraduationGpa: Number(sRow.min_graduation_gpa),
        minCoursePassGrade: Number(sRow.min_course_pass_grade),
      },
      coursework: {
        totalCoursesCount: grades.length,
        coreCoursesCount: grades.filter((g) => !g.isRemedial).length,
        remedialCoursesCount: grades.filter((g) => g.isRemedial).length,
        lockedCoursesCount: grades.filter((g) => g.status === GradeStatus.LOCKED_BY_COLLEGE).length,
        grades,
      },
      attendanceSummary: {
        totalSessionsRecorded: Number(attStatsRow?.total_sessions ?? 0),
        presentCount: Number(attStatsRow?.present_count ?? 0),
        lateCount: Number(attStatsRow?.late_count ?? 0),
        excusedCount: Number(attStatsRow?.excused_count ?? 0),
        absentCount: Number(attStatsRow?.absent_count ?? 0),
        excusePetitionsTotal: Number(excuseStatsRow?.total_excuses ?? 0),
        excusePetitionsApproved: Number(excuseStatsRow?.approved_excuses ?? 0),
      },
      thesis,
      transitions,
      issuedDocuments,
      requests,
    };

    const snapshotJson = JSON.stringify(snapshot);
    const snapshotSha256 = sha256Hex(snapshotJson);

    return {
      snapshot,
      snapshotJson,
      snapshotSha256,
      meta: {
        studentId,
        registrationNo: snapshot.student.registrationNo,
        nationalId: snapshot.student.nationalId,
        fullNameAr: snapshot.student.fullNameAr,
        fullNameEn: snapshot.student.fullNameEn,
        collegeId: snapshot.student.collegeId,
        collegeNameAr: snapshot.student.collegeNameAr,
        collegeNameEn: snapshot.student.collegeNameEn,
        departmentId: snapshot.student.departmentId,
        departmentNameAr: snapshot.student.departmentNameAr,
        departmentNameEn: snapshot.student.departmentNameEn,
        programId: snapshot.student.programId,
        programNameAr: snapshot.student.programNameAr,
        programNameEn: snapshot.student.programNameEn,
        degreeTrack: snapshot.student.degreeTrack,
        enrolledTerm: snapshot.student.enrolledTerm,
        graduationTerm,
        graduationDate,
        cumulativeGpa,
        earnedCredits: snapshot.student.earnedCredits,
        requiredCredits: snapshot.student.requiredCredits,
        thesisTitleAr: thesis?.titleAr ?? null,
        thesisTitleEn: thesis?.titleEn ?? null,
        defenseVerdict: thesis?.verdict ?? null,
        graduationDecreeRef,
        currentState: snapshot.student.currentState,
      },
    };
  }

  private nextArchiveRef(): string {
    const year = new Date().getFullYear();
    const prefix = `ARC-501-${year}-`;
    const row = this.db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(archive_ref, LENGTH(?) + 1) AS INTEGER)) as max_seq
         FROM graduated_student_archives
         WHERE archive_ref LIKE ?`
      )
      .get(prefix, `${prefix}%`) as { max_seq: number | null } | undefined;
    const seq = (row?.max_seq ?? 0) + 1;
    return `${prefix}${String(seq).padStart(4, '0')}`;
  }

  private mapSummaryRow(r: Record<string, unknown>): GraduatedArchiveSummary {
    const rawSnapshot = String(r.snapshot_json || '{}');
    const storedHash = String(r.snapshot_sha256 || '');
    const computedHash = sha256Hex(rawSnapshot);
    const integrityVerified = timingSafeHexEquals(storedHash, computedHash);

    let coursesCount = 0;
    let certificatesCount = 0;
    let transitionsCount = 0;
    try {
      const parsed = JSON.parse(rawSnapshot) as Partial<ArchiveSnapshotPayload>;
      coursesCount = parsed.coursework?.totalCoursesCount ?? parsed.coursework?.grades?.length ?? 0;
      certificatesCount = (parsed.issuedDocuments ?? []).filter((d) => !d.revokedAt).length;
      transitionsCount = (parsed.transitions ?? []).length;
    } catch {
      // ignore parse failures cleanly; integrityVerified will be false if tampered
    }

    return {
      id: String(r.id),
      archiveRef: String(r.archive_ref),
      studentId: String(r.student_id),
      registrationNo: String(r.registration_no),
      nationalId: String(r.national_id),
      fullNameAr: String(r.full_name_ar),
      fullNameEn: String(r.full_name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
      departmentId: String(r.department_id),
      departmentNameAr: String(r.department_name_ar),
      departmentNameEn: String(r.department_name_en),
      programId: String(r.program_id),
      programNameAr: String(r.program_name_ar),
      programNameEn: String(r.program_name_en),
      degreeTrack: String(r.degree_track) as DegreeTrack,
      enrolledTerm: String(r.enrolled_term),
      graduationTerm: String(r.graduation_term),
      graduationDate: String(r.graduation_date),
      cumulativeGpa: Number(r.cumulative_gpa),
      earnedCredits: Number(r.earned_credits),
      requiredCredits: Number(r.required_credits),
      thesisTitleAr: r.thesis_title_ar ? String(r.thesis_title_ar) : null,
      thesisTitleEn: r.thesis_title_en ? String(r.thesis_title_en) : null,
      defenseVerdict: r.defense_verdict ? String(r.defense_verdict) : null,
      graduationDecreeRef: r.graduation_decree_ref ? String(r.graduation_decree_ref) : null,
      archiveBoxCode: r.archive_box_code ? String(r.archive_box_code) : null,
      archiveLocation: r.archive_location ? String(r.archive_location) : null,
      archiveNotes: r.archive_notes ? String(r.archive_notes) : null,
      snapshotSha256: storedHash,
      integrityVerified,
      coursesCount,
      certificatesCount,
      transitionsCount,
      archivedByUserId: String(r.archived_by_user_id),
      archivedByNameAr: String(r.archived_by_name_ar),
      archivedByNameEn: String(r.archived_by_name_en),
      archivedByRole: String(r.archived_by_role),
      archivedAt: String(r.archived_at),
      updatedAt: String(r.updated_at),
    };
  }

  listWorkspace(
    actor: AuthenticatedActor,
    filters?: {
      q?: string;
      collegeId?: string;
      departmentId?: string;
      programId?: string;
      degreeTrack?: string;
    }
  ): ArchiveWorkspaceResponse {
    const scope = this.getScopeFilterForActor(actor);

    const archiveConds: string[] = [
      scope.unscopedUniversity
        ? '1=1'
        : (() => {
            const cClauses: string[] = [];
            if (scope.collegeIds.length > 0) {
              cClauses.push(`a.college_id IN (${scope.collegeIds.map(() => '?').join(', ')})`);
            }
            if (scope.deptIds.length > 0) {
              cClauses.push(`a.department_id IN (${scope.deptIds.map(() => '?').join(', ')})`);
            }
            return cClauses.length > 0 ? `(${cClauses.join(' OR ')})` : '1=0';
          })(),
    ];
    const archiveParams: unknown[] = [];
    if (!scope.unscopedUniversity) {
      archiveParams.push(...scope.collegeIds, ...scope.deptIds);
    }

    const q = filters?.q?.trim().toLowerCase() ?? '';
    if (q) {
      const pat = `%${q}%`;
      archiveConds.push(
        `(LOWER(a.archive_ref) LIKE ? OR LOWER(a.registration_no) LIKE ? OR LOWER(a.national_id) LIKE ? OR LOWER(a.full_name_ar) LIKE ? OR LOWER(a.full_name_en) LIKE ? OR LOWER(a.program_name_ar) LIKE ? OR LOWER(a.program_name_en) LIKE ? OR LOWER(COALESCE(a.archive_box_code, '')) LIKE ?)`
      );
      archiveParams.push(pat, pat, pat, pat, pat, pat, pat, pat);
    }
    if (filters?.collegeId) {
      archiveConds.push('a.college_id = ?');
      archiveParams.push(filters.collegeId);
    }
    if (filters?.departmentId) {
      archiveConds.push('a.department_id = ?');
      archiveParams.push(filters.departmentId);
    }
    if (filters?.programId) {
      archiveConds.push('a.program_id = ?');
      archiveParams.push(filters.programId);
    }
    if (filters?.degreeTrack) {
      archiveConds.push('a.degree_track = ?');
      archiveParams.push(filters.degreeTrack);
    }

    const archiveRows = this.db
      .prepare(
        `SELECT a.*
         FROM graduated_student_archives a
         WHERE ${archiveConds.join(' AND ')}
         ORDER BY a.archived_at DESC, a.archive_ref DESC`
      )
      .all(...archiveParams) as Record<string, unknown>[];

    const archivedRecords = archiveRows.map((r) => this.mapSummaryRow(r));

    const pendingConds: string[] = [
      "s.current_state = 'GRADUATED'",
      'NOT EXISTS (SELECT 1 FROM graduated_student_archives ga WHERE ga.student_id = s.id)',
      scope.sqlClause,
    ];
    const pendingParams: unknown[] = [...scope.params];

    if (q) {
      const pat = `%${q}%`;
      pendingConds.push(
        `(LOWER(s.registration_no) LIKE ? OR LOWER(u.national_id) LIKE ? OR LOWER(u.full_name_ar) LIKE ? OR LOWER(u.full_name_en) LIKE ? OR LOWER(p.name_ar) LIKE ? OR LOWER(p.name_en) LIKE ?)`
      );
      pendingParams.push(pat, pat, pat, pat, pat, pat);
    }
    if (filters?.collegeId) {
      pendingConds.push('c.id = ?');
      pendingParams.push(filters.collegeId);
    }
    if (filters?.departmentId) {
      pendingConds.push('d.id = ?');
      pendingParams.push(filters.departmentId);
    }
    if (filters?.programId) {
      pendingConds.push('p.id = ?');
      pendingParams.push(filters.programId);
    }
    if (filters?.degreeTrack) {
      pendingConds.push('p.degree_track = ?');
      pendingParams.push(filters.degreeTrack);
    }

    const pendingRows = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.cumulative_gpa, s.earned_credits, s.financial_hold, s.enrolled_term,
                u.national_id, u.full_name_ar, u.full_name_en,
                p.id as program_id, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track, p.required_credits,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                t.title_ar as thesis_title_ar, t.title_en as thesis_title_en, t.verdict as defense_verdict,
                t.decree_ref as thesis_decree_ref, t.defense_date,
                (SELECT COUNT(*) FROM course_enrollments ce JOIN grades g ON g.enrollment_id = ce.id WHERE ce.student_id = s.id) as total_courses_count,
                (SELECT COUNT(*) FROM course_enrollments ce JOIN grades g ON g.enrollment_id = ce.id WHERE ce.student_id = s.id AND g.status = 'LOCKED_BY_COLLEGE') as locked_courses_count,
                (SELECT dv.serial_no FROM document_verifications dv WHERE dv.student_id = s.id AND dv.form_type = 'graduation_certificate' AND dv.revoked_at IS NULL ORDER BY dv.issued_at DESC LIMIT 1) as cert_serial_no,
                (SELECT st.created_at FROM student_state_transitions st WHERE st.student_id = s.id AND st.to_state = 'GRADUATED' ORDER BY st.created_at DESC LIMIT 1) as grad_transition_at,
                (SELECT st.decree_ref FROM student_state_transitions st WHERE st.student_id = s.id AND st.to_state = 'GRADUATED' ORDER BY st.created_at DESC LIMIT 1) as grad_decree_ref
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN theses t ON t.student_id = s.id
         WHERE ${pendingConds.join(' AND ')}
         ORDER BY s.registration_no ASC`
      )
      .all(...pendingParams) as Record<string, unknown>[];

    const pendingGraduated: PendingArchiveStudent[] = pendingRows.map((p) => {
      const totalCoursesCount = Number(p.total_courses_count ?? 0);
      const lockedCoursesCount = Number(p.locked_courses_count ?? 0);
      return {
        studentId: String(p.id),
        registrationNo: String(p.registration_no),
        nationalId: String(p.national_id),
        fullNameAr: String(p.full_name_ar),
        fullNameEn: String(p.full_name_en),
        collegeId: String(p.college_id),
        collegeNameAr: String(p.college_name_ar),
        collegeNameEn: String(p.college_name_en),
        departmentId: String(p.department_id),
        departmentNameAr: String(p.department_name_ar),
        departmentNameEn: String(p.department_name_en),
        programId: String(p.program_id),
        programNameAr: String(p.program_name_ar),
        programNameEn: String(p.program_name_en),
        degreeTrack: String(p.degree_track) as DegreeTrack,
        enrolledTerm: String(p.enrolled_term),
        graduationDate: p.grad_transition_at
          ? String(p.grad_transition_at)
          : p.defense_date
            ? String(p.defense_date)
            : null,
        graduationDecreeRef: p.grad_decree_ref
          ? String(p.grad_decree_ref)
          : p.thesis_decree_ref
            ? String(p.thesis_decree_ref)
            : null,
        cumulativeGpa: Number(p.cumulative_gpa),
        earnedCredits: Number(p.earned_credits),
        requiredCredits: Number(p.required_credits),
        financialHold: Number(p.financial_hold) === 1,
        thesisTitleAr: p.thesis_title_ar ? String(p.thesis_title_ar) : null,
        thesisTitleEn: p.thesis_title_en ? String(p.thesis_title_en) : null,
        defenseVerdict: p.defense_verdict ? String(p.defense_verdict) : null,
        totalCoursesCount,
        lockedCoursesCount,
        allGradesLocked: totalCoursesCount > 0 && totalCoursesCount === lockedCoursesCount,
        graduationCertSerialNo: p.cert_serial_no ? String(p.cert_serial_no) : null,
      };
    });

    // Unfiltered scope totals for executive KPIs
    const allScopedArchiveRows = this.db
      .prepare(
        `SELECT a.snapshot_json, a.snapshot_sha256
         FROM graduated_student_archives a
         WHERE ${
           scope.unscopedUniversity
             ? '1=1'
             : (() => {
                 const cClauses: string[] = [];
                 if (scope.collegeIds.length > 0) {
                   cClauses.push(`a.college_id IN (${scope.collegeIds.map(() => '?').join(', ')})`);
                 }
                 if (scope.deptIds.length > 0) {
                   cClauses.push(`a.department_id IN (${scope.deptIds.map(() => '?').join(', ')})`);
                 }
                 return cClauses.length > 0 ? `(${cClauses.join(' OR ')})` : '1=0';
               })()
         }`
      )
      .all(...(scope.unscopedUniversity ? [] : [...scope.collegeIds, ...scope.deptIds])) as {
      snapshot_json: string;
      snapshot_sha256: string;
    }[];

    const totalScopedGraduatedCount = (
      this.db
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           WHERE s.current_state = 'GRADUATED' AND ${scope.sqlClause}`
        )
        .get(...scope.params) as { cnt: number }
    ).cnt;

    const integrityVerifiedCount = allScopedArchiveRows.filter((row) =>
      timingSafeHexEquals(row.snapshot_sha256, sha256Hex(row.snapshot_json))
    ).length;

    let certificatesIssuedCount = 0;
    for (const row of allScopedArchiveRows) {
      try {
        const parsed = JSON.parse(row.snapshot_json) as Partial<ArchiveSnapshotPayload>;
        certificatesIssuedCount += (parsed.issuedDocuments ?? []).filter((d) => !d.revokedAt).length;
      } catch {
        // ignore
      }
    }

    return {
      stats: {
        totalGraduated: totalScopedGraduatedCount,
        archivedCount: allScopedArchiveRows.length,
        pendingCount: Math.max(0, totalScopedGraduatedCount - allScopedArchiveRows.length),
        integrityVerifiedCount,
        certificatesIssuedCount,
      },
      archivedRecords,
      pendingGraduated,
    };
  }

  countArchivedForActor(actor: AuthenticatedActor): number {
    const scope = this.getScopeFilterForActor(actor);
    const clause = scope.unscopedUniversity
      ? '1=1'
      : (() => {
          const cClauses: string[] = [];
          if (scope.collegeIds.length > 0) {
            cClauses.push(`a.college_id IN (${scope.collegeIds.map(() => '?').join(', ')})`);
          }
          if (scope.deptIds.length > 0) {
            cClauses.push(`a.department_id IN (${scope.deptIds.map(() => '?').join(', ')})`);
          }
          return cClauses.length > 0 ? `(${cClauses.join(' OR ')})` : '1=0';
        })();
    const params = scope.unscopedUniversity ? [] : [...scope.collegeIds, ...scope.deptIds];
    const row = this.db
      .prepare(`SELECT COUNT(*) as cnt FROM graduated_student_archives a WHERE ${clause}`)
      .get(...params) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  getArchiveDossier(actor: AuthenticatedActor, archiveIdOrRef: string): GraduatedArchiveDossier {
    const key = archiveIdOrRef.trim();
    const row = this.db
      .prepare(
        `SELECT * FROM graduated_student_archives
         WHERE id = ? OR UPPER(archive_ref) = UPPER(?) OR student_id = ?`
      )
      .get(key, key, key) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ARCHIVE_NOT_FOUND',
        'ملف الأرشيف الدائم المطلوب غير موجود.',
        'Permanent graduate archive record not found.'
      );
    }

    this.assertActorCanAccessStudentOrg(
      actor,
      String(row.college_id),
      String(row.department_id)
    );

    const summary = this.mapSummaryRow(row);
    const rawSnapshot = String(row.snapshot_json || '{}');
    const computedSha256 = sha256Hex(rawSnapshot);
    const snapshot = JSON.parse(rawSnapshot) as ArchiveSnapshotPayload;

    return {
      ...summary,
      computedSha256,
      snapshot,
    };
  }

  archiveGraduatedStudent(params: {
    actor: AuthenticatedActor;
    studentId: string;
    archiveBoxCode?: string;
    archiveLocation?: string;
    archiveNotes?: string;
    ipAddress?: string;
  }): GraduatedArchiveDossier {
    const built = this.buildSnapshotForStudent(params.studentId);

    this.assertActorCanAccessStudentOrg(
      params.actor,
      built.meta.collegeId,
      built.meta.departmentId
    );

    if (built.meta.currentState !== StudentLifecycleState.GRADUATED) {
      throw new Decree501Error(
        409,
        'STUDENT_NOT_GRADUATED',
        'تقتصر الأرشفة الدائمة على الطلبة المتخرجين المقفلة ملفاتهم بحالة (متخرج وممنوح الدرجة GRADUATED).',
        'Permanent archival is restricted to students in terminal GRADUATED status.'
      );
    }

    const existing = this.db
      .prepare('SELECT id, archive_ref FROM graduated_student_archives WHERE student_id = ?')
      .get(params.studentId) as { id: string; archive_ref: string } | undefined;

    if (existing) {
      throw new Decree501Error(
        409,
        'ALREADY_ARCHIVED',
        `تمت أرشفة ملف هذا الخريج وحفظه مسبقاً بالمرجع الدائم (${existing.archive_ref}).`,
        `This graduate file has already been permanently archived under (${existing.archive_ref}).`
      );
    }

    const cleanBox = params.archiveBoxCode?.trim().slice(0, 80) || null;
    const cleanLocation = params.archiveLocation?.trim().slice(0, 160) || null;
    const cleanNotes = params.archiveNotes?.trim().slice(0, 600) || null;

    const archiveId = `arc-${crypto.randomUUID().slice(0, 12)}`;
    const archiveRef = this.nextArchiveRef();
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO graduated_student_archives (
             id, archive_ref, student_id, registration_no, national_id,
             full_name_ar, full_name_en,
             college_id, college_name_ar, college_name_en,
             department_id, department_name_ar, department_name_en,
             program_id, program_name_ar, program_name_en,
             degree_track, enrolled_term, graduation_term, graduation_date,
             cumulative_gpa, earned_credits, required_credits,
             thesis_title_ar, thesis_title_en, defense_verdict, graduation_decree_ref,
             archive_box_code, archive_location, archive_notes,
             snapshot_json, snapshot_sha256,
             archived_by_user_id, archived_by_name_ar, archived_by_name_en, archived_by_role,
             archived_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          archiveId,
          archiveRef,
          built.meta.studentId,
          built.meta.registrationNo,
          built.meta.nationalId,
          built.meta.fullNameAr,
          built.meta.fullNameEn,
          built.meta.collegeId,
          built.meta.collegeNameAr,
          built.meta.collegeNameEn,
          built.meta.departmentId,
          built.meta.departmentNameAr,
          built.meta.departmentNameEn,
          built.meta.programId,
          built.meta.programNameAr,
          built.meta.programNameEn,
          built.meta.degreeTrack,
          built.meta.enrolledTerm,
          built.meta.graduationTerm,
          built.meta.graduationDate,
          built.meta.cumulativeGpa,
          built.meta.earnedCredits,
          built.meta.requiredCredits,
          built.meta.thesisTitleAr,
          built.meta.thesisTitleEn,
          built.meta.defenseVerdict,
          built.meta.graduationDecreeRef,
          cleanBox,
          cleanLocation,
          cleanNotes,
          built.snapshotJson,
          built.snapshotSha256,
          params.actor.userId,
          params.actor.fullNameAr,
          params.actor.fullNameEn,
          params.actor.activeRole,
          nowIso,
          nowIso
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'ARCHIVE_GRADUATED_STUDENT',
        entityType: 'GraduateArchive',
        entityId: archiveId,
        oldValues: null,
        newValues: {
          archiveRef,
          studentId: built.meta.studentId,
          registrationNo: built.meta.registrationNo,
          snapshotSha256: built.snapshotSha256,
          archiveBoxCode: cleanBox,
          archiveLocation: cleanLocation,
        },
        decreeRef: built.meta.graduationDecreeRef ?? archiveRef,
        ipAddress: params.ipAddress,
      });
    })();

    return this.getArchiveDossier(params.actor, archiveId);
  }

  archiveBatchGraduatedStudents(params: {
    actor: AuthenticatedActor;
    studentIds: string[];
    archiveBoxCode?: string;
    archiveLocation?: string;
    archiveNotes?: string;
    ipAddress?: string;
  }): ArchiveBatchResult {
    const uniqueIds = Array.from(
      new Set(params.studentIds.map((s) => String(s).trim()).filter(Boolean))
    ).slice(0, 50);

    if (uniqueIds.length === 0) {
      throw new Decree501Error(
        400,
        'NO_STUDENTS_SELECTED',
        'يرجى تحديد طالب متخرج واحد على الأقل لتنفيذ الأرشفة الدائمة.',
        'Select at least one graduated student to archive.'
      );
    }

    const results: ArchiveBatchResult['results'] = [];
    for (const studentId of uniqueIds) {
      const stuMeta = this.db
        .prepare(
          `SELECT s.id, s.registration_no, u.full_name_ar, u.full_name_en
           FROM students s
           JOIN users u ON u.id = s.user_id
           WHERE s.id = ?`
        )
        .get(studentId) as
        | { id: string; registration_no: string; full_name_ar: string; full_name_en: string }
        | undefined;

      try {
        const archived = this.archiveGraduatedStudent({
          actor: params.actor,
          studentId,
          archiveBoxCode: params.archiveBoxCode,
          archiveLocation: params.archiveLocation,
          archiveNotes: params.archiveNotes,
          ipAddress: params.ipAddress,
        });
        results.push({
          studentId,
          registrationNo: archived.registrationNo,
          fullNameAr: archived.fullNameAr,
          fullNameEn: archived.fullNameEn,
          ok: true,
          archiveId: archived.id,
          archiveRef: archived.archiveRef,
        });
      } catch (err) {
        const dErr =
          err instanceof Decree501Error
            ? err
            : new Decree501Error(500, 'ARCHIVE_ERROR', 'تعذرت الأرشفة.', 'Archival error.');
        results.push({
          studentId,
          registrationNo: stuMeta?.registration_no || studentId,
          fullNameAr: stuMeta?.full_name_ar || studentId,
          fullNameEn: stuMeta?.full_name_en || studentId,
          ok: false,
          messageAr: dErr.messageAr,
          messageEn: dErr.messageEn,
        });
      }
    }

    const succeededCount = results.filter((r) => r.ok).length;
    const failedCount = results.length - succeededCount;

    if (succeededCount > 0) {
      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'BATCH_ARCHIVE_GRADUATED_STUDENTS',
        entityType: 'GraduateArchive',
        entityId: `batch-${crypto.randomUUID().slice(0, 8)}`,
        oldValues: null,
        newValues: {
          total: results.length,
          succeededCount,
          failedCount,
          archiveRefs: results.filter((r) => r.ok).map((r) => r.archiveRef),
        },
        decreeRef: 'DEC-501-ARCHIVE-BATCH',
        ipAddress: params.ipAddress,
      });
    }

    return {
      summary: {
        total: results.length,
        succeededCount,
        failedCount,
      },
      results,
    };
  }

  updatePhysicalLocation(params: {
    actor: AuthenticatedActor;
    archiveId: string;
    archiveBoxCode?: string | null;
    archiveLocation?: string | null;
    archiveNotes?: string | null;
    ipAddress?: string;
  }): GraduatedArchiveDossier {
    const row = this.db
      .prepare('SELECT * FROM graduated_student_archives WHERE id = ? OR UPPER(archive_ref) = UPPER(?)')
      .get(params.archiveId.trim(), params.archiveId.trim()) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ARCHIVE_NOT_FOUND',
        'ملف الأرشيف الدائم المطلوب غير موجود.',
        'Permanent graduate archive record not found.'
      );
    }

    this.assertActorCanAccessStudentOrg(
      params.actor,
      String(row.college_id),
      String(row.department_id)
    );

    const nextBox =
      params.archiveBoxCode !== undefined
        ? params.archiveBoxCode?.trim().slice(0, 80) || null
        : row.archive_box_code
          ? String(row.archive_box_code)
          : null;
    const nextLocation =
      params.archiveLocation !== undefined
        ? params.archiveLocation?.trim().slice(0, 160) || null
        : row.archive_location
          ? String(row.archive_location)
          : null;
    const nextNotes =
      params.archiveNotes !== undefined
        ? params.archiveNotes?.trim().slice(0, 600) || null
        : row.archive_notes
          ? String(row.archive_notes)
          : null;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE graduated_student_archives
           SET archive_box_code = ?, archive_location = ?, archive_notes = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextBox, nextLocation, nextNotes, nowIso, String(row.id));

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'UPDATE_ARCHIVE_STORAGE_REF',
        entityType: 'GraduateArchive',
        entityId: String(row.id),
        oldValues: {
          archiveBoxCode: row.archive_box_code ?? null,
          archiveLocation: row.archive_location ?? null,
          archiveNotes: row.archive_notes ?? null,
        },
        newValues: {
          archiveBoxCode: nextBox,
          archiveLocation: nextLocation,
          archiveNotes: nextNotes,
        },
        decreeRef: String(row.archive_ref),
        ipAddress: params.ipAddress,
      });
    })();

    return this.getArchiveDossier(params.actor, String(row.id));
  }
}
