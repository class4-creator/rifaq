import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  CreditTransferEquivalencyRecord,
  DegreeTrack,
  RoleCode,
  StudentLifecycleState,
  StudentTransferQuotaSummary,
  TransferEquivalencyStatus,
  TransferEquivalencyWorkspaceResponse,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { Decree501Error, Decree501RulesService } from './decree501.service';
import { maskEmailAddress } from './notification.service';

// Libyan Academy 2022 Regulation — Article 17: min grade B (75% / 3.0), syllabus >= 75%, max 50% of required courses
export const TRANSFER_MIN_EXTERNAL_GRADE = 75;
export const TRANSFER_MIN_SYLLABUS_MATCH_PCT = 75;
export const TRANSFER_MAX_PROGRAM_PCT = 50;

const TERMINAL_TRANSFER_STATES = new Set<StudentLifecycleState>([
  StudentLifecycleState.GRADUATED,
  StudentLifecycleState.DISMISSED_ACADEMIC,
  StudentLifecycleState.DISMISSED_PLAGIARISM,
  StudentLifecycleState.WITHDRAWN,
]);

export interface ScopePredicateContext {
  studentId?: string | null;
  collegeId?: string | null;
  departmentId?: string | null;
  courseId?: string | null;
  thesisId?: string | null;
}

export class CreditTransferEquivalencyService {
  constructor(private readonly db: Database.Database) {}

  private mapRow(row: Record<string, unknown>): CreditTransferEquivalencyRecord {
    return {
      id: String(row.id),
      studentId: String(row.student_id),
      registrationNo: String(row.registration_no),
      studentNameAr: String(row.student_name_ar),
      studentNameEn: String(row.student_name_en),
      programId: String(row.program_id),
      programNameAr: String(row.program_name_ar),
      programNameEn: String(row.program_name_en),
      degreeTrack: String(row.degree_track) as DegreeTrack,
      departmentId: String(row.department_id),
      departmentNameAr: String(row.department_name_ar),
      departmentNameEn: String(row.department_name_en),
      collegeId: String(row.college_id),
      requiredCredits: Number(row.required_credits),
      earnedCredits: Number(row.earned_credits),
      sourceInstitutionAr: String(row.source_institution_ar),
      sourceInstitutionEn: String(row.source_institution_en),
      sourceCountry: String(row.source_country),
      sourceProgram: String(row.source_program),
      sourceCourseCode: String(row.source_course_code),
      sourceCourseTitleAr: String(row.source_course_title_ar),
      sourceCourseTitleEn: String(row.source_course_title_en),
      sourceCredits: Number(row.source_credits),
      sourceGrade: Number(row.source_grade),
      sourceCompletionYear: String(row.source_completion_year),
      equivalentCourseId: String(row.equivalent_course_id),
      equivalentCourseCode: String(row.equivalent_course_code),
      equivalentCourseTitleAr: String(row.equivalent_course_title_ar),
      equivalentCourseTitleEn: String(row.equivalent_course_title_en),
      equivalentCourseCredits: Number(row.equivalent_course_credits),
      equivalentCourseIsRemedial: Number(row.equivalent_course_is_remedial) === 1,
      creditedHours: Number(row.credited_hours),
      syllabusMatchPct: Number(row.syllabus_match_pct),
      status: String(row.status) as TransferEquivalencyStatus,
      decreeRef: row.decree_ref ? String(row.decree_ref) : null,
      committeeNotes: row.committee_notes ? String(row.committee_notes) : null,
      rejectionReason: row.rejection_reason ? String(row.rejection_reason) : null,
      submittedByUserId: String(row.submitted_by_user_id),
      submittedByNameAr: String(row.submitted_by_name_ar),
      submittedByNameEn: String(row.submitted_by_name_en),
      submittedByRole: String(row.submitted_by_role),
      reviewedByUserId: row.reviewed_by_user_id ? String(row.reviewed_by_user_id) : null,
      reviewedByNameAr: row.reviewed_by_name_ar ? String(row.reviewed_by_name_ar) : null,
      reviewedByNameEn: row.reviewed_by_name_en ? String(row.reviewed_by_name_en) : null,
      reviewedByRole: row.reviewed_by_role ? String(row.reviewed_by_role) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private queryRows(studentIdFilter?: string): Record<string, unknown>[] {
    const baseSql = `
      SELECT teq.*,
             s.registration_no, s.earned_credits, s.program_id,
             u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
             p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track, p.required_credits,
             d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
             c.code as equivalent_course_code, c.title_ar as equivalent_course_title_ar,
             c.title_en as equivalent_course_title_en, c.credits as equivalent_course_credits,
             c.is_remedial as equivalent_course_is_remedial,
             u_sub.full_name_ar as submitted_by_name_ar, u_sub.full_name_en as submitted_by_name_en,
             u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en
      FROM credit_transfer_equivalencies teq
      JOIN students s ON s.id = teq.student_id
      JOIN users u_stu ON u_stu.id = s.user_id
      JOIN academic_programs p ON p.id = s.program_id
      JOIN departments d ON d.id = p.department_id
      JOIN courses c ON c.id = teq.equivalent_course_id
      JOIN users u_sub ON u_sub.id = teq.submitted_by_user_id
      LEFT JOIN users u_rev ON u_rev.id = teq.reviewed_by_user_id
      ${studentIdFilter ? 'WHERE teq.student_id = ?' : ''}
      ORDER BY CASE teq.status
        WHEN 'UNDER_DEPT_REVIEW' THEN 0
        WHEN 'PENDING' THEN 1
        WHEN 'APPROVED' THEN 2
        ELSE 3
      END, teq.created_at DESC
    `;
    return (
      studentIdFilter
        ? this.db.prepare(baseSql).all(studentIdFilter)
        : this.db.prepare(baseSql).all()
    ) as Record<string, unknown>[];
  }

  getStudentTransferQuota(studentId: string): StudentTransferQuotaSummary | null {
    const stu = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.earned_credits,
                u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.required_credits
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!stu) return null;

    const reqCredits = Number(stu.required_credits);
    const maxTransferableCredits = Math.floor((reqCredits * TRANSFER_MAX_PROGRAM_PCT) / 100);
    const agg = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN credited_hours ELSE 0 END), 0) as approved_credits,
           COALESCE(SUM(CASE WHEN status IN ('PENDING', 'UNDER_DEPT_REVIEW') THEN credited_hours ELSE 0 END), 0) as pending_credits,
           COALESCE(SUM(CASE WHEN status = 'APPROVED' THEN 1 ELSE 0 END), 0) as approved_count,
           COALESCE(SUM(CASE WHEN status IN ('PENDING', 'UNDER_DEPT_REVIEW') THEN 1 ELSE 0 END), 0) as pending_count
         FROM credit_transfer_equivalencies
         WHERE student_id = ?`
      )
      .get(studentId) as {
      approved_credits: number;
      pending_credits: number;
      approved_count: number;
      pending_count: number;
    };

    const approvedTransferCredits = Number(agg?.approved_credits ?? 0);
    return {
      studentId: String(stu.id),
      registrationNo: String(stu.registration_no),
      studentNameAr: String(stu.full_name_ar),
      studentNameEn: String(stu.full_name_en),
      programNameAr: String(stu.program_name_ar),
      programNameEn: String(stu.program_name_en),
      requiredCredits: reqCredits,
      earnedCredits: Number(stu.earned_credits),
      maxTransferableCredits,
      approvedTransferCredits,
      pendingTransferCredits: Number(agg?.pending_credits ?? 0),
      remainingTransferQuota: Math.max(0, maxTransferableCredits - approvedTransferCredits),
      approvedCount: Number(agg?.approved_count ?? 0),
      pendingCount: Number(agg?.pending_count ?? 0),
    };
  }

  getWorkspace(params: {
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope: (ctx: ScopePredicateContext) => boolean;
    studentId?: string;
    status?: string;
  }): TransferEquivalencyWorkspaceResponse {
    const rawRows = this.queryRows(params.studentId);
    const scopedRows = rawRows.filter((r) => {
      if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
        return String(r.student_id) === params.linkedStudentId;
      }
      return params.isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      });
    });

    const mappedAll = scopedRows.map((r) => this.mapRow(r));
    const filtered = params.status && params.status !== 'ALL'
      ? mappedAll.filter((item) => item.status === params.status)
      : mappedAll;

    const studentMap = new Map<string, StudentTransferQuotaSummary>();
    for (const item of mappedAll) {
      if (!studentMap.has(item.studentId)) {
        const q = this.getStudentTransferQuota(item.studentId);
        if (q) studentMap.set(item.studentId, q);
      }
    }

    const approvedItems = mappedAll.filter((r) => r.status === 'APPROVED');

    return {
      rules: {
        minExternalGrade: TRANSFER_MIN_EXTERNAL_GRADE,
        minSyllabusMatchPct: TRANSFER_MIN_SYLLABUS_MATCH_PCT,
        maxProgramTransferPct: TRANSFER_MAX_PROGRAM_PCT,
      },
      summary: {
        totalRequests: mappedAll.length,
        pendingCount: mappedAll.filter((r) => r.status === 'PENDING').length,
        underReviewCount: mappedAll.filter((r) => r.status === 'UNDER_DEPT_REVIEW').length,
        approvedCount: approvedItems.length,
        rejectedOrRevokedCount: mappedAll.filter(
          (r) => r.status === 'REJECTED' || r.status === 'REVOKED'
        ).length,
        totalApprovedCredits: approvedItems.reduce((sum, r) => sum + r.creditedHours, 0),
        uniqueStudentsCount: studentMap.size,
      },
      equivalencies: filtered,
      studentQuotas: Array.from(studentMap.values()),
    };
  }

  createRequest(params: {
    studentId: string;
    sourceInstitutionAr: string;
    sourceInstitutionEn?: string;
    sourceCountry?: string;
    sourceProgram: string;
    sourceCourseCode: string;
    sourceCourseTitleAr: string;
    sourceCourseTitleEn?: string;
    sourceCredits: number;
    sourceGrade: number;
    sourceCompletionYear: string;
    equivalentCourseId: string;
    creditedHours: number;
    syllabusMatchPct: number;
    committeeNotes?: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: ScopePredicateContext) => boolean;
    ipAddress?: string;
  }): CreditTransferEquivalencyRecord {
    const studentRow = this.db
      .prepare(
        `SELECT s.id, s.current_state, p.department_id, p.required_credits, d.college_id
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          current_state: StudentLifecycleState;
          department_id: string;
          required_credits: number;
          college_id: string;
        }
      | undefined;

    if (!studentRow) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (
      !params.isInScope({
        studentId: studentRow.id,
        departmentId: studentRow.department_id,
        collegeId: studentRow.college_id,
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
        'Hierarchical scope isolation: student is outside your assigned scope.'
      );
    }

    if (TERMINAL_TRANSFER_STATES.has(studentRow.current_state)) {
      throw new Decree501Error(
        400,
        'TERMINAL_STUDENT_STATE',
        'لا يمكن فتح طلب معادلة مقرر لطالب متخرج أو مفصول أو منسحب.',
        'Cannot submit a transfer equivalency request for a graduated, dismissed, or withdrawn student.'
      );
    }

    const courseRow = this.db
      .prepare(
        `SELECT c.id, c.code, c.credits, c.is_remedial, COALESCE(c.is_archived, 0) as is_archived, c.department_id, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(params.equivalentCourseId) as
      | {
          id: string;
          code: string;
          credits: number;
          is_remedial: number;
          is_archived: number;
          department_id: string;
          college_id: string;
        }
      | undefined;

    if (!courseRow) {
      throw new Decree501Error(404, 'COURSE_NOT_FOUND', 'المقرر المكافئ غير موجود.', 'Equivalent course not found.');
    }

    if (Number(courseRow.is_archived) === 1) {
      throw new Decree501Error(
        409,
        'COURSE_ARCHIVED',
        `لا يمكن اختيار المقرر المؤرشف (${courseRow.code}) كمقرر مكافئ لطلب معادلة جديد.`,
        `Archived course (${courseRow.code}) cannot be selected as an equivalent course for a new transfer request.`
      );
    }

    if (courseRow.is_remedial === 1) {
      throw new Decree501Error(
        400,
        'REMEDIAL_TRANSFER_FORBIDDEN',
        'المقررات الاستدراكية لا تدخل ضمن نظام معادلة الساعات المحولة.',
        'Remedial courses cannot be used for credit transfer equivalency.'
      );
    }

    const srcCredits = Number(params.sourceCredits);
    const credHours = Number(params.creditedHours);
    const srcGrade = Number(params.sourceGrade);
    const matchPct = Number(params.syllabusMatchPct);

    if (!Number.isInteger(srcCredits) || srcCredits < 1 || srcCredits > 6) {
      throw new Decree501Error(
        400,
        'INVALID_SOURCE_CREDITS',
        'ساعات المقرر المحول يجب أن تكون عدداً صحيحاً بين 1 و 6.',
        'Source course credits must be an integer between 1 and 6.'
      );
    }
    if (!Number.isInteger(credHours) || credHours < 1 || credHours > 6) {
      throw new Decree501Error(
        400,
        'INVALID_CREDITED_HOURS',
        'الساعات المعادلة المحتسبة يجب أن تكون عدداً صحيحاً بين 1 و 6.',
        'Credited equivalency hours must be an integer between 1 and 6.'
      );
    }
    if (credHours > courseRow.credits || credHours > srcCredits) {
      throw new Decree501Error(
        400,
        'CREDITED_HOURS_EXCEED_SOURCE_OR_TARGET',
        `لا يجوز أن تتجاوز الساعات المعادلة (${credHours}) وحدات المقرر المحول (${srcCredits}) أو المكافئ (${courseRow.credits}).`,
        `Credited hours (${credHours}) cannot exceed source credits (${srcCredits}) or target course credits (${courseRow.credits}).`
      );
    }
    if (!Number.isFinite(srcGrade) || srcGrade < 0 || srcGrade > 100) {
      throw new Decree501Error(
        400,
        'INVALID_SOURCE_GRADE',
        'الدرجة المحولة يجب أن تكون بين 0 و 100%.',
        'Source grade must be between 0 and 100%.'
      );
    }
    if (!Number.isInteger(matchPct) || matchPct < 0 || matchPct > 100) {
      throw new Decree501Error(
        400,
        'INVALID_SYLLABUS_MATCH',
        'نسبة تطابق المفردات العلمية يجب أن تكون بين 0 و 100%.',
        'Syllabus alignment percentage must be an integer between 0 and 100.'
      );
    }

    const duplicateEquiv = this.db
      .prepare(
        `SELECT id, status FROM credit_transfer_equivalencies
         WHERE student_id = ? AND equivalent_course_id = ? AND status IN ('PENDING', 'UNDER_DEPT_REVIEW', 'APPROVED')
         LIMIT 1`
      )
      .get(params.studentId, params.equivalentCourseId) as { id: string; status: string } | undefined;

    if (duplicateEquiv) {
      throw new Decree501Error(
        409,
        'DUPLICATE_TRANSFER_COURSE',
        `يوجد بالفعل طلب أو معادلة (${duplicateEquiv.status}) للمقرر المكافئ (${courseRow.code}).`,
        `An active or approved transfer equivalency (${duplicateEquiv.status}) already exists for ${courseRow.code}.`
      );
    }

    const alreadyPassedInternal = this.db
      .prepare(
        `SELECT g.id FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ? AND ce.course_id = ? AND g.is_passed = 1
         LIMIT 1`
      )
      .get(params.studentId, params.equivalentCourseId);

    if (alreadyPassedInternal) {
      throw new Decree501Error(
        409,
        'COURSE_ALREADY_PASSED_INTERNALLY',
        `اجتاز الطالب المقرر (${courseRow.code}) فعلياً داخل الجامعة ولا يجوز معادلته.`,
        `Student already passed ${courseRow.code} internally at Al-Rifaq.`
      );
    }

    const instAr = params.sourceInstitutionAr.trim();
    const instEn = (params.sourceInstitutionEn ?? '').trim() || instAr;
    const titleAr = params.sourceCourseTitleAr.trim();
    const titleEn = (params.sourceCourseTitleEn ?? '').trim() || titleAr;
    const srcCode = params.sourceCourseCode.trim().toUpperCase();
    const srcProg = params.sourceProgram.trim();
    const srcCountry = (params.sourceCountry ?? 'Libya').trim() || 'Libya';
    const completionYear = params.sourceCompletionYear.trim();

    if (!instAr || !titleAr || !srcCode || !srcProg || !completionYear) {
      throw new Decree501Error(
        400,
        'MISSING_TRANSFER_FIELDS',
        'يرجى استيفاء بيانات المؤسسة المحولة والبرنامج ورمز واسم المقرر وسنة الإتمام.',
        'Please complete source institution, program, course code, title, and completion year.'
      );
    }

    const id = `teq-${crypto.randomUUID()}`;
    const initialStatus: TransferEquivalencyStatus =
      params.actorRole === RoleCode.GRAD_REGISTRAR ? 'PENDING' : 'UNDER_DEPT_REVIEW';

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO credit_transfer_equivalencies (
             id, student_id, source_institution_ar, source_institution_en, source_country,
             source_program, source_course_code, source_course_title_ar, source_course_title_en,
             source_credits, source_grade, source_completion_year, equivalent_course_id,
             credited_hours, syllabus_match_pct, status, committee_notes,
             submitted_by_user_id, submitted_by_role
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.studentId,
          instAr,
          instEn,
          srcCountry,
          srcProg,
          srcCode,
          titleAr,
          titleEn,
          srcCredits,
          srcGrade,
          completionYear,
          params.equivalentCourseId,
          credHours,
          matchPct,
          initialStatus,
          params.committeeNotes?.trim() || null,
          params.actorUserId,
          params.actorRole
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CREATE_TRANSFER_EQUIVALENCY_REQUEST',
        entityType: 'CreditTransferEquivalency',
        entityId: id,
        oldValues: null,
        newValues: {
          studentId: params.studentId,
          sourceInstitutionAr: instAr,
          sourceCourseCode: srcCode,
          sourceGrade: srcGrade,
          equivalentCourseId: params.equivalentCourseId,
          equivalentCourseCode: courseRow.code,
          creditedHours: credHours,
          syllabusMatchPct: matchPct,
          status: initialStatus,
        },
        decreeRef: 'Decree-501-TransferEquivalency',
        ipAddress: params.ipAddress,
      });
    })();

    const created = this.queryRows(params.studentId).find((r) => String(r.id) === id);
    return this.mapRow(created!);
  }

  evaluateRequest(params: {
    equivalencyId: string;
    action: 'MARK_UNDER_REVIEW' | 'APPROVE' | 'REJECT' | 'REVOKE';
    decreeRef?: string;
    reason?: string;
    committeeNotes?: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: ScopePredicateContext) => boolean;
    ipAddress?: string;
  }): { record: CreditTransferEquivalencyRecord; updatedEarnedCredits: number } {
    const row = this.db
      .prepare(
        `SELECT teq.*,
                s.registration_no, s.current_state, s.earned_credits,
                u.email as student_email, u.phone_number as student_phone,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                p.required_credits, d.id as department_id, d.college_id,
                c.code as equivalent_course_code, c.title_ar as equivalent_course_title_ar,
                c.title_en as equivalent_course_title_en
         FROM credit_transfer_equivalencies teq
         JOIN students s ON s.id = teq.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN courses c ON c.id = teq.equivalent_course_id
         WHERE teq.id = ?`
      )
      .get(params.equivalencyId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'EQUIVALENCY_NOT_FOUND',
        'طلب معادلة المقرر غير موجود.',
        'Transfer equivalency record not found.'
      );
    }

    const studentId = String(row.student_id);
    if (
      !params.isInScope({
        studentId,
        departmentId: String(row.department_id),
        collegeId: String(row.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: ملف المعادلة خارج النطاق الإداري المخصص لك.',
        'Hierarchical scope isolation: transfer equivalency is outside your assigned scope.'
      );
    }

    const prevStatus = String(row.status) as TransferEquivalencyStatus;
    const nowIso = new Date().toISOString();
    const cleanDecree = params.decreeRef?.trim() || null;
    const cleanReason = params.reason?.trim() || null;
    const cleanNotes = params.committeeNotes?.trim() || (row.committee_notes ? String(row.committee_notes) : null);

    if (params.action === 'MARK_UNDER_REVIEW') {
      if (prevStatus !== 'PENDING') {
        throw new Decree501Error(
          400,
          'INVALID_STATUS_TRANSITION',
          'يمكن إحالة الطلبات التي في حالة الانتظار فقط للتقييم العلمي.',
          'Only PENDING requests can be moved to Under Department Review.'
        );
      }

      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE credit_transfer_equivalencies
             SET status = 'UNDER_DEPT_REVIEW', committee_notes = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(cleanNotes, nowIso, params.equivalencyId);

        writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'TRANSFER_EQUIVALENCY_UNDER_REVIEW',
          entityType: 'CreditTransferEquivalency',
          entityId: params.equivalencyId,
          oldValues: { status: prevStatus },
          newValues: { status: 'UNDER_DEPT_REVIEW' },
          decreeRef: 'Decree-501-TransferReview',
          ipAddress: params.ipAddress,
        });
      })();

      const updated = this.queryRows(studentId).find((r) => String(r.id) === params.equivalencyId);
      return { record: this.mapRow(updated!), updatedEarnedCredits: Number(row.earned_credits) };
    }

    if (params.action === 'APPROVE') {
      if (prevStatus !== 'PENDING' && prevStatus !== 'UNDER_DEPT_REVIEW') {
        throw new Decree501Error(
          400,
          'INVALID_STATUS_TRANSITION',
          'الطلب معالج مسبقاً ولا يمكن اعتماده مجدداً.',
          'Request has already been finalized and cannot be re-approved.'
        );
      }
      if (!cleanDecree || cleanDecree.length < 3) {
        throw new Decree501Error(
          400,
          'DECREE_REF_REQUIRED',
          'يشترط إدخال رقم قرار لجنة المعادلة / مجلس القسم للاعتماد الرسمي.',
          'An official equivalency decree reference (3+ chars) is required to approve.'
        );
      }
      const sourceGrade = Number(row.source_grade);
      if (sourceGrade < TRANSFER_MIN_EXTERNAL_GRADE) {
        throw new Decree501Error(
          400,
          'EXTERNAL_GRADE_BELOW_THRESHOLD',
          `يحظر القرار 501 معادلة المقررات ذات التقدير الأقل من ${TRANSFER_MIN_EXTERNAL_GRADE}% (الدرجة المسجلة: ${sourceGrade}%).`,
          `Decree 501 forbids transferring courses graded below ${TRANSFER_MIN_EXTERNAL_GRADE}% (recorded: ${sourceGrade}%).`
        );
      }
      const syllabusPct = Number(row.syllabus_match_pct);
      if (syllabusPct < TRANSFER_MIN_SYLLABUS_MATCH_PCT) {
        throw new Decree501Error(
          400,
          'SYLLABUS_MATCH_BELOW_THRESHOLD',
          `تتطلب اللائحة تطابق المفردات بنسبة ${TRANSFER_MIN_SYLLABUS_MATCH_PCT}% على الأقل (النسبة المسجلة: ${syllabusPct}%).`,
          `Minimum ${TRANSFER_MIN_SYLLABUS_MATCH_PCT}% syllabus alignment is required (recorded: ${syllabusPct}%).`
        );
      }

      const requiredCredits = Number(row.required_credits);
      const maxTransferable = Math.floor((requiredCredits * TRANSFER_MAX_PROGRAM_PCT) / 100);
      const existingApprovedRow = this.db
        .prepare(
          `SELECT COALESCE(SUM(credited_hours), 0) as total
           FROM credit_transfer_equivalencies
           WHERE student_id = ? AND status = 'APPROVED'`
        )
        .get(studentId) as { total: number };
      const existingApproved = Number(existingApprovedRow?.total ?? 0);
      const candidateHours = Number(row.credited_hours);

      if (existingApproved + candidateHours > maxTransferable) {
        throw new Decree501Error(
          400,
          'TRANSFER_CAP_EXCEEDED',
          `تجاوز الحد الأقصى للمعادلة (${TRANSFER_MAX_PROGRAM_PCT}% من وحدات البرنامج = ${maxTransferable} وحدة): المعتمد حالياً ${existingApproved} + المطلوب ${candidateHours}.`,
          `Transfer credit cap exceeded (max ${TRANSFER_MAX_PROGRAM_PCT}% of program = ${maxTransferable} cr): ${existingApproved} + ${candidateHours} > ${maxTransferable}.`
        );
      }

      let updatedEarnedCredits = Number(row.earned_credits);
      const rulesSvc = new Decree501RulesService(this.db);

      this.db.transaction(() => {
        this.db
          .prepare(
            `UPDATE credit_transfer_equivalencies
             SET status = 'APPROVED', decree_ref = ?, committee_notes = ?, rejection_reason = NULL,
                 reviewed_by_user_id = ?, reviewed_by_role = ?, reviewed_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            cleanDecree,
            cleanNotes,
            params.actorUserId,
            params.actorRole,
            nowIso,
            nowIso,
            params.equivalencyId
          );

        const recalc = rulesSvc.recalculateStudentGPA(studentId);
        updatedEarnedCredits = recalc.earnedCredits;

        writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'APPROVE_TRANSFER_EQUIVALENCY',
          entityType: 'CreditTransferEquivalency',
          entityId: params.equivalencyId,
          oldValues: { status: prevStatus },
          newValues: {
            status: 'APPROVED',
            decreeRef: cleanDecree,
            creditedHours: candidateHours,
            equivalentCourseCode: row.equivalent_course_code,
            updatedEarnedCredits,
          },
          decreeRef: cleanDecree,
          ipAddress: params.ipAddress,
        });

        this.insertStudentTransferNotification({
          studentId,
          courseId: String(row.equivalent_course_id),
          subject: `اعتماد معادلة مقرر محول (${String(row.equivalent_course_code)}) — ${candidateHours} وحدات`,
          messagePreview:
            `تم اعتماد معادلة المقرر المحول (${String(row.source_course_code)} - ${String(row.source_institution_ar)}) بالمقرر (${String(row.equivalent_course_code)}) بعدد (${candidateHours}) وحدات بموجب القرار (${cleanDecree}). إجمالي الوحدات المنجزة الآن: ${updatedEarnedCredits}.`,
          recipientEmail: row.student_email ? String(row.student_email) : null,
          triggeredByUserId: params.actorUserId,
        });
      })();

      const updated = this.queryRows(studentId).find((r) => String(r.id) === params.equivalencyId);
      return { record: this.mapRow(updated!), updatedEarnedCredits };
    }

    // REJECT or REVOKE
    if (!cleanReason || cleanReason.length < 5) {
      throw new Decree501Error(
        400,
        'REASON_REQUIRED',
        'يرجى ذكر سبب الرفض أو الإلغاء الرسمي (5 أحرف فأكثر).',
        'Please specify an official rejection/revocation reason (5+ chars).'
      );
    }

    const nextStatus: TransferEquivalencyStatus =
      params.action === 'REVOKE' ? 'REVOKED' : 'REJECTED';

    if (nextStatus === 'REJECTED' && prevStatus !== 'PENDING' && prevStatus !== 'UNDER_DEPT_REVIEW') {
      throw new Decree501Error(
        400,
        'INVALID_STATUS_TRANSITION',
        'يمكن رفض الطلبات المعلقة أو قيد المراجعة فقط.',
        'Only PENDING or UNDER_DEPT_REVIEW requests can be rejected.'
      );
    }
    if (nextStatus === 'REVOKED' && prevStatus !== 'APPROVED') {
      throw new Decree501Error(
        400,
        'INVALID_STATUS_TRANSITION',
        'يمكن إلغاء صلاحية المعادلات المعتمدة فقط.',
        'Only APPROVED equivalencies can be revoked.'
      );
    }

    let updatedEarnedCredits = Number(row.earned_credits);
    const rulesSvc = new Decree501RulesService(this.db);

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE credit_transfer_equivalencies
           SET status = ?, decree_ref = COALESCE(?, decree_ref), committee_notes = ?, rejection_reason = ?,
               reviewed_by_user_id = ?, reviewed_by_role = ?, reviewed_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextStatus,
          cleanDecree,
          cleanNotes,
          cleanReason,
          params.actorUserId,
          params.actorRole,
          nowIso,
          nowIso,
          params.equivalencyId
        );

      if (prevStatus === 'APPROVED') {
        updatedEarnedCredits = rulesSvc.recalculateStudentGPA(studentId).earnedCredits;
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action:
          nextStatus === 'REVOKED'
            ? 'REVOKE_TRANSFER_EQUIVALENCY'
            : 'REJECT_TRANSFER_EQUIVALENCY',
        entityType: 'CreditTransferEquivalency',
        entityId: params.equivalencyId,
        oldValues: { status: prevStatus },
        newValues: {
          status: nextStatus,
          reason: cleanReason,
          decreeRef: cleanDecree,
          updatedEarnedCredits,
        },
        decreeRef: cleanDecree || `TEQ-${nextStatus}`,
        ipAddress: params.ipAddress,
      });

      this.insertStudentTransferNotification({
        studentId,
        courseId: String(row.equivalent_course_id),
        subject:
          nextStatus === 'REVOKED'
            ? `إلغاء معادلة مقرر (${String(row.equivalent_course_code)})`
            : `عدم اعتماد معادلة مقرر (${String(row.equivalent_course_code)})`,
        messagePreview:
          nextStatus === 'REVOKED'
            ? `تم إلغاء معادلة المقرر (${String(row.equivalent_course_code)}). السبب: ${cleanReason}`
            : `تعذر اعتماد معادلة المقرر المحول (${String(row.source_course_code)}) بالمقرر (${String(row.equivalent_course_code)}). السبب: ${cleanReason}`,
        recipientEmail: row.student_email ? String(row.student_email) : null,
        triggeredByUserId: params.actorUserId,
      });
    })();

    const updated = this.queryRows(studentId).find((r) => String(r.id) === params.equivalencyId);
    return { record: this.mapRow(updated!), updatedEarnedCredits };
  }

  private insertStudentTransferNotification(params: {
    studentId: string;
    courseId: string;
    subject: string;
    messagePreview: string;
    recipientEmail: string | null;
    triggeredByUserId: string;
  }) {
    const id = `ntf-${crypto.randomUUID()}`;
    this.db
      .prepare(
        `INSERT INTO notification_logs (
           id, student_id, event_type, channel, subject,
           recipient_phone_masked, recipient_email_masked, course_id,
           term_code, absence_percentage, message_preview, provider, status, triggered_by_user_id
         ) VALUES (?, ?, 'TRANSFER_EQUIVALENCY_DECISION', 'IN_APP', ?, 'PORTAL_INBOX', ?, ?, NULL, NULL, ?, 'portal_inbox', 'SENT', ?)`
      )
      .run(
        id,
        params.studentId,
        params.subject,
        maskEmailAddress(params.recipientEmail),
        params.courseId,
        params.messagePreview,
        params.triggeredByUserId
      );
  }
}
