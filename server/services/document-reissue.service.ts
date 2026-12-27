import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DocumentReissueFeeSchedule,
  DocumentReissueRequestItem,
  DocumentReissueStatus,
  DocumentReissueType,
  DocumentReissueWorkspaceResponse,
  RoleCode,
  ScopeLevel,
  VerifiedDocumentPayload,
} from '../../src/types/sis';
import { writeAuditLog, type AuthenticatedActor } from '../auth';
import { Decree501Error } from './decree501.service';
import {
  assertGraduationDocumentEligible,
  type OfficialReportsService,
} from './reports.service';

const FEE_SETTING_KEY = 'document_reissue_fees';

const DEFAULT_FEE_SCHEDULE: DocumentReissueFeeSchedule = {
  enrollmentCertificateFee: 50,
  officialTranscriptFee: 75,
  bothFee: 110,
  currency: 'LYD',
  updatedAt: null,
  updatedByNameAr: null,
  updatedByNameEn: null,
};

const REQUEST_CREATE_ROLES = new Set<RoleCode>([
  RoleCode.GRADUATE_STUDENT,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

const DOCUMENT_ISSUE_ROLES = new Set<RoleCode>([
  RoleCode.GRAD_REGISTRAR,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

const VIEW_ROLES = new Set<RoleCode>([
  RoleCode.FINANCE_OFFICER,
  RoleCode.GRADUATE_STUDENT,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.SYSTEM_ADMIN,
]);

const REJECT_ROLES = new Set<RoleCode>([
  RoleCode.FINANCE_OFFICER,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

export class DocumentReissueService {
  constructor(private readonly db: Database.Database) {}

  private getEffectiveRole(actor: AuthenticatedActor): RoleCode {
    return ((actor.activeRoleMeta?.baseRoleCode as RoleCode | null) || actor.activeRole) as RoleCode;
  }

  private assertNotQaWrite(actor: AuthenticatedActor) {
    if (
      actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      actor.activeRoleMeta?.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      actor.activeRoleMeta?.isReadOnly
    ) {
      throw new Decree501Error(
        403,
        'QA_READ_ONLY',
        'صلاحية ضمان الجودة مقيدة بالقراءة فقط ولا يُسمح لها بتنفيذ أي تعديلات مالية أو إصدار وثائق.',
        'Quality Assurance role is strictly read-only.'
      );
    }
  }

  private assertFinanceOfficerOnly(actor: AuthenticatedActor) {
    this.assertNotQaWrite(actor);
    const effRole = this.getEffectiveRole(actor);
    if (effRole !== RoleCode.FINANCE_OFFICER) {
      throw new Decree501Error(
        403,
        'FINANCE_AUTHORITY_REQUIRED',
        'فصل السلطات: تحديد قيمة الرسوم وتأكيد السداد المالي سلطة حصرية للقسم المالي (FINANCE_OFFICER) فقط.',
        'Separation of Powers: Only FINANCE_OFFICER may determine fees or record fee payments.'
      );
    }
  }

  private assertStudentInScope(actor: AuthenticatedActor, studentId: string) {
    const effRole = this.getEffectiveRole(actor);
    if (effRole === RoleCode.GRADUATE_STUDENT) {
      if (actor.linkedStudentId !== studentId) {
        throw new Decree501Error(
          403,
          'STUDENT_ISOLATION',
          'عزل الطالب: لا يمكنك الوصول أو تقديم طلبات لملف طالب آخر.',
          'Student Isolation: Cannot access or submit requests for another student.'
        );
      }
      return;
    }

    if (
      [
        RoleCode.FINANCE_OFFICER,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
        RoleCode.SYSTEM_ADMIN,
      ].includes(effRole) ||
      actor.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
      )
    ) {
      return;
    }

    const stuRow = this.db
      .prepare(
        `SELECT p.department_id, d.college_id
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(studentId) as { department_id: string; college_id: string } | undefined;

    if (!stuRow) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (effRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR) {
      const collegeIds = new Set(
        actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COLLEGE).map((s) => s.targetId)
      );
      if (!collegeIds.has(String(stuRow.college_id))) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: الطالب خارج نطاق الكلية المخصص لك.',
          'Scope Isolation: Student is outside your assigned college scope.'
        );
      }
      return;
    }

    if (effRole === RoleCode.HEAD_OF_DEPARTMENT) {
      const deptIds = new Set(
        actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT).map((s) => s.targetId)
      );
      if (!deptIds.has(String(stuRow.department_id))) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: الطالب خارج نطاق القسم العلمي المخصص لك.',
          'Scope Isolation: Student is outside your assigned department scope.'
        );
      }
      return;
    }

    throw new Decree501Error(403, 'FORBIDDEN_ROLE', 'غير مصرح بهذا الإجراء.', 'Unauthorized role.');
  }

  getFeeSchedule(): DocumentReissueFeeSchedule {
    const row = this.db
      .prepare('SELECT value, updated_at FROM system_config WHERE key = ?')
      .get(FEE_SETTING_KEY) as { value: string; updated_at: string } | undefined;

    if (!row) {
      return { ...DEFAULT_FEE_SCHEDULE };
    }

    try {
      const parsed = JSON.parse(row.value) as Partial<DocumentReissueFeeSchedule>;
      return {
        enrollmentCertificateFee:
          typeof parsed.enrollmentCertificateFee === 'number' &&
          Number.isFinite(parsed.enrollmentCertificateFee)
            ? parsed.enrollmentCertificateFee
            : DEFAULT_FEE_SCHEDULE.enrollmentCertificateFee,
        officialTranscriptFee:
          typeof parsed.officialTranscriptFee === 'number' &&
          Number.isFinite(parsed.officialTranscriptFee)
            ? parsed.officialTranscriptFee
            : DEFAULT_FEE_SCHEDULE.officialTranscriptFee,
        bothFee:
          typeof parsed.bothFee === 'number' && Number.isFinite(parsed.bothFee)
            ? parsed.bothFee
            : DEFAULT_FEE_SCHEDULE.bothFee,
        currency: 'LYD',
        updatedAt: row.updated_at || null,
        updatedByNameAr:
          typeof parsed.updatedByNameAr === 'string' ? parsed.updatedByNameAr : null,
        updatedByNameEn:
          typeof parsed.updatedByNameEn === 'string' ? parsed.updatedByNameEn : null,
      };
    } catch {
      return { ...DEFAULT_FEE_SCHEDULE };
    }
  }

  updateFeeSchedule(params: {
    actor: AuthenticatedActor;
    enrollmentCertificateFee: number;
    officialTranscriptFee: number;
    bothFee: number;
    ipAddress?: string;
  }): DocumentReissueFeeSchedule {
    this.assertFinanceOfficerOnly(params.actor);

    const enrFee = Math.round(Number(params.enrollmentCertificateFee) * 100) / 100;
    const trnFee = Math.round(Number(params.officialTranscriptFee) * 100) / 100;
    const bothFee = Math.round(Number(params.bothFee) * 100) / 100;

    for (const val of [enrFee, trnFee, bothFee]) {
      if (!Number.isFinite(val) || val <= 0 || val > 5000) {
        throw new Decree501Error(
          400,
          'INVALID_REISSUE_FEE',
          'قيمة الرسوم يجب أن تكون رقماً موجباً بين 1 و 5000 د.ل.',
          'Fee amounts must be finite positive numbers between 1 and 5000 LYD.'
        );
      }
    }

    const oldSchedule = this.getFeeSchedule();
    const nowIso = new Date().toISOString();
    const payload = {
      enrollmentCertificateFee: enrFee,
      officialTranscriptFee: trnFee,
      bothFee,
      currency: 'LYD',
      updatedByNameAr: params.actor.fullNameAr,
      updatedByNameEn: params.actor.fullNameEn,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO system_config (key, value, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET
             value = excluded.value,
             updated_at = excluded.updated_at`
        )
        .run(FEE_SETTING_KEY, JSON.stringify(payload), nowIso);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'UPDATE_DOCUMENT_REISSUE_FEES',
        entityType: 'SystemSetting',
        entityId: FEE_SETTING_KEY,
        oldValues: {
          enrollmentCertificateFee: oldSchedule.enrollmentCertificateFee,
          officialTranscriptFee: oldSchedule.officialTranscriptFee,
          bothFee: oldSchedule.bothFee,
        },
        newValues: {
          enrollmentCertificateFee: enrFee,
          officialTranscriptFee: trnFee,
          bothFee,
          currency: 'LYD',
        },
        decreeRef: 'FINANCE-FEE-SCHEDULE',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getFeeSchedule();
  }

  private mapRowToItem(r: Record<string, unknown>): DocumentReissueRequestItem {
    return {
      id: String(r.id),
      studentId: String(r.student_id),
      registrationNo: String(r.registration_no),
      studentNameAr: String(r.student_name_ar),
      studentNameEn: String(r.student_name_en),
      programNameAr: String(r.program_name_ar),
      programNameEn: String(r.program_name_en),
      departmentId: String(r.department_id),
      departmentNameAr: String(r.department_name_ar),
      departmentNameEn: String(r.department_name_en),
      collegeId: String(r.college_id),
      financialHold: Number(r.financial_hold ?? 0) === 1,
      reissueType: String(r.reissue_type) as DocumentReissueType,
      copyCount: Number(r.copy_count ?? 1),
      reason: String(r.reason),
      status: String(r.status) as DocumentReissueStatus,
      suggestedFeeAmount: Number(r.suggested_fee_amount ?? 0),
      assessedFeeAmount:
        r.assessed_fee_amount !== null && r.assessed_fee_amount !== undefined
          ? Number(r.assessed_fee_amount)
          : null,
      currency: 'LYD',
      receiptNo: r.receipt_no ? String(r.receipt_no) : null,
      financeNotes: r.finance_notes ? String(r.finance_notes) : null,
      rejectionReason: r.rejection_reason ? String(r.rejection_reason) : null,
      feeAssessedByNameAr: r.fee_by_name_ar ? String(r.fee_by_name_ar) : null,
      feeAssessedByNameEn: r.fee_by_name_en ? String(r.fee_by_name_en) : null,
      feeAssessedAt: r.fee_assessed_at ? String(r.fee_assessed_at) : null,
      paidByNameAr: r.paid_by_name_ar ? String(r.paid_by_name_ar) : null,
      paidByNameEn: r.paid_by_name_en ? String(r.paid_by_name_en) : null,
      paidAt: r.paid_at ? String(r.paid_at) : null,
      issuedEnrollmentHash: r.issued_enrollment_hash ? String(r.issued_enrollment_hash) : null,
      issuedTranscriptHash: r.issued_transcript_hash ? String(r.issued_transcript_hash) : null,
      issuedByNameAr: r.issued_by_name_ar ? String(r.issued_by_name_ar) : null,
      issuedByNameEn: r.issued_by_name_en ? String(r.issued_by_name_en) : null,
      issuedAt: r.issued_at ? String(r.issued_at) : null,
      requestedByNameAr: String(r.req_by_name_ar),
      requestedByNameEn: String(r.req_by_name_en),
      requestedByRole: String(r.requested_by_role),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  private getById(requestId: string): DocumentReissueRequestItem {
    const row = this.db
      .prepare(
        `SELECT dr.*,
                s.registration_no, s.financial_hold,
                su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id,
                fu.full_name_ar as fee_by_name_ar, fu.full_name_en as fee_by_name_en,
                pu.full_name_ar as paid_by_name_ar, pu.full_name_en as paid_by_name_en,
                iu.full_name_ar as issued_by_name_ar, iu.full_name_en as issued_by_name_en,
                ru.full_name_ar as req_by_name_ar, ru.full_name_en as req_by_name_en
         FROM document_reissue_requests dr
         JOIN students s ON s.id = dr.student_id
         JOIN users su ON su.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN users ru ON ru.id = dr.requested_by_user_id
         LEFT JOIN users fu ON fu.id = dr.fee_assessed_by_user_id
         LEFT JOIN users pu ON pu.id = dr.paid_by_user_id
         LEFT JOIN users iu ON iu.id = dr.issued_by_user_id
         WHERE dr.id = ?`
      )
      .get(requestId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'REISSUE_REQUEST_NOT_FOUND',
        'طلب إعادة استخراج الوثيقة غير موجود.',
        'Document re-issuance request not found.'
      );
    }

    return this.mapRowToItem(row);
  }

  listWorkspace(params: {
    actor: AuthenticatedActor;
    studentId?: string;
    status?: string;
  }): DocumentReissueWorkspaceResponse {
    const effRole = this.getEffectiveRole(params.actor);
    if (!VIEW_ROLES.has(effRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك الصلاحية اللائحية للاطلاع على طلبات إعادة استخراج الوثائق.',
        `Role ${params.actor.activeRole} is not authorized to view document re-issuance requests.`
      );
    }

    const rows = this.db
      .prepare(
        `SELECT dr.*,
                s.registration_no, s.financial_hold,
                su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id,
                fu.full_name_ar as fee_by_name_ar, fu.full_name_en as fee_by_name_en,
                pu.full_name_ar as paid_by_name_ar, pu.full_name_en as paid_by_name_en,
                iu.full_name_ar as issued_by_name_ar, iu.full_name_en as issued_by_name_en,
                ru.full_name_ar as req_by_name_ar, ru.full_name_en as req_by_name_en
         FROM document_reissue_requests dr
         JOIN students s ON s.id = dr.student_id
         JOIN users su ON su.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN users ru ON ru.id = dr.requested_by_user_id
         LEFT JOIN users fu ON fu.id = dr.fee_assessed_by_user_id
         LEFT JOIN users pu ON pu.id = dr.paid_by_user_id
         LEFT JOIN users iu ON iu.id = dr.issued_by_user_id
         ORDER BY CASE dr.status
           WHEN 'PENDING_FEE' THEN 0
           WHEN 'FEE_ASSESSED' THEN 1
           WHEN 'PAID' THEN 2
           WHEN 'ISSUED' THEN 3
           ELSE 4
         END, dr.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const collegeIds = new Set(
      params.actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COLLEGE).map((s) => s.targetId)
    );
    const deptIds = new Set(
      params.actor.scopes
        .filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT)
        .map((s) => s.targetId)
    );
    const hasUniv =
      [
        RoleCode.FINANCE_OFFICER,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
        RoleCode.SYSTEM_ADMIN,
      ].includes(effRole) ||
      params.actor.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
      );

    const statusFilter = params.status?.trim().toUpperCase() || '';
    const studentFilter = params.studentId?.trim() || '';

    const requests = rows
      .map((r) => this.mapRowToItem(r))
      .filter((item) => {
        if (effRole === RoleCode.GRADUATE_STUDENT) {
          if (item.studentId !== params.actor.linkedStudentId) return false;
        } else if (!hasUniv) {
          if (effRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR && !collegeIds.has(item.collegeId)) {
            return false;
          }
          if (effRole === RoleCode.HEAD_OF_DEPARTMENT && !deptIds.has(item.departmentId)) {
            return false;
          }
        }
        if (studentFilter && item.studentId !== studentFilter) return false;
        if (statusFilter && statusFilter !== 'ALL' && item.status !== statusFilter) return false;
        return true;
      });

    const isReadOnly =
      params.actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      params.actor.activeRoleMeta?.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      Boolean(params.actor.activeRoleMeta?.isReadOnly);

    return {
      feeSchedule: this.getFeeSchedule(),
      requests,
      canCreateRequest: !isReadOnly && REQUEST_CREATE_ROLES.has(effRole),
      canAssessAndCollectFee: !isReadOnly && effRole === RoleCode.FINANCE_OFFICER,
      canIssueDocument: !isReadOnly && DOCUMENT_ISSUE_ROLES.has(effRole),
      isReadOnly,
    };
  }

  createRequest(params: {
    actor: AuthenticatedActor;
    studentId: string;
    reissueType: DocumentReissueType;
    copyCount?: number;
    reason: string;
    ipAddress?: string;
  }): DocumentReissueRequestItem {
    this.assertNotQaWrite(params.actor);
    const effRole = this.getEffectiveRole(params.actor);
    if (!REQUEST_CREATE_ROLES.has(effRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك الصلاحية اللائحية لتقديم طلب إعادة استخراج وثائق.',
        `Role ${params.actor.activeRole} is not authorized to submit document re-issuance requests.`
      );
    }

    const studentId = String(params.studentId ?? '').trim();
    if (!studentId) {
      throw new Decree501Error(400, 'MISSING_STUDENT_ID', 'يرجى تحديد الطالب.', 'Student ID is required.');
    }
    this.assertStudentInScope(params.actor, studentId);

    const reissueType = String(params.reissueType ?? '').trim().toUpperCase() as DocumentReissueType;
    if (
      reissueType !== 'ENROLLMENT_CERTIFICATE' &&
      reissueType !== 'OFFICIAL_TRANSCRIPT' &&
      reissueType !== 'BOTH'
    ) {
      throw new Decree501Error(
        400,
        'INVALID_REISSUE_TYPE',
        'نوع الوثيقة المطلوب إعادة استخراجها غير صالح.',
        'Invalid re-issuance document type.'
      );
    }

    if (reissueType === 'OFFICIAL_TRANSCRIPT' || reissueType === 'BOTH') {
      assertGraduationDocumentEligible(this.db, studentId, 'official_transcript');
    }

    const copyCountRaw = Number(params.copyCount ?? 1);
    const copyCount = Number.isFinite(copyCountRaw)
      ? Math.max(1, Math.min(10, Math.round(copyCountRaw)))
      : 1;

    const reason = String(params.reason ?? '').trim().slice(0, 500);
    if (reason.length < 3) {
      throw new Decree501Error(
        400,
        'MISSING_REASON',
        'يرجى توضيح سبب طلب إعادة الاستخراج (بدل فاقد، نسخة إضافية، تصديق...).',
        'Please specify the reason for re-issuance.'
      );
    }

    const schedule = this.getFeeSchedule();
    const unitFee =
      reissueType === 'ENROLLMENT_CERTIFICATE'
        ? schedule.enrollmentCertificateFee
        : reissueType === 'OFFICIAL_TRANSCRIPT'
          ? schedule.officialTranscriptFee
          : schedule.bothFee;
    const suggestedFeeAmount = Math.round(unitFee * copyCount * 100) / 100;

    const id = `reiss-${crypto.randomUUID().slice(0, 8)}`;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_reissue_requests (
             id, student_id, reissue_type, copy_count, reason, status,
             suggested_fee_amount, currency, requested_by_user_id, requested_by_role,
             created_at, updated_at
           ) VALUES (?, ?, ?, ?, ?, 'PENDING_FEE', ?, 'LYD', ?, ?, ?, ?)`
        )
        .run(
          id,
          studentId,
          reissueType,
          copyCount,
          reason,
          suggestedFeeAmount,
          params.actor.userId,
          params.actor.activeRole,
          nowIso,
          nowIso
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'REQUEST_DOCUMENT_REISSUE',
        entityType: 'DocumentReissueRequest',
        entityId: id,
        oldValues: null,
        newValues: {
          studentId,
          reissueType,
          copyCount,
          suggestedFeeAmount,
          reason,
        },
        decreeRef: 'DECREE-501-DOC-REISSUE',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getById(id);
  }

  assessFee(params: {
    actor: AuthenticatedActor;
    requestId: string;
    feeAmount: number;
    financeNotes?: string;
    ipAddress?: string;
  }): DocumentReissueRequestItem {
    this.assertFinanceOfficerOnly(params.actor);

    const existing = this.getById(params.requestId);
    if (existing.status !== 'PENDING_FEE' && existing.status !== 'FEE_ASSESSED') {
      throw new Decree501Error(
        409,
        'INVALID_REISSUE_STATE_FOR_FEE',
        'لا يمكن تعديل رسوم طلب تم سداده أو إصداره أو رفضه.',
        'Cannot assess or modify fee once request is paid, issued, or rejected.'
      );
    }

    const feeAmount = Math.round(Number(params.feeAmount) * 100) / 100;
    if (!Number.isFinite(feeAmount) || feeAmount <= 0 || feeAmount > 20000) {
      throw new Decree501Error(
        400,
        'INVALID_REISSUE_FEE',
        'يرجى تحديد قيمة رسوم صحيحة بالدينار الليبي (أكبر من 0 وحتى 20000 د.ل).',
        'Fee amount must be a valid number between 0.01 and 20000 LYD.'
      );
    }

    const financeNotes = params.financeNotes?.trim().slice(0, 500) || null;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE document_reissue_requests
           SET assessed_fee_amount = ?,
               status = 'FEE_ASSESSED',
               finance_notes = COALESCE(?, finance_notes),
               fee_assessed_by_user_id = ?,
               fee_assessed_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          feeAmount,
          financeNotes,
          params.actor.userId,
          nowIso,
          nowIso,
          params.requestId
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'ASSESS_DOCUMENT_REISSUE_FEE',
        entityType: 'DocumentReissueRequest',
        entityId: params.requestId,
        oldValues: {
          status: existing.status,
          assessedFeeAmount: existing.assessedFeeAmount,
        },
        newValues: {
          status: 'FEE_ASSESSED',
          assessedFeeAmount: feeAmount,
          currency: 'LYD',
          financeNotes,
        },
        decreeRef: 'FINANCE-FEE-ASSESSMENT',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getById(params.requestId);
  }

  recordPayment(params: {
    actor: AuthenticatedActor;
    requestId: string;
    receiptNo: string;
    feeAmount?: number;
    financeNotes?: string;
    ipAddress?: string;
  }): DocumentReissueRequestItem {
    this.assertFinanceOfficerOnly(params.actor);

    const existing = this.getById(params.requestId);
    if (existing.status === 'PAID' || existing.status === 'ISSUED') {
      throw new Decree501Error(
        409,
        'REISSUE_ALREADY_PAID',
        'تم تسجيل سداد رسوم هذا الطلب مسبقاً.',
        'Payment for this re-issuance request has already been recorded.'
      );
    }
    if (existing.status === 'REJECTED') {
      throw new Decree501Error(
        409,
        'REISSUE_REQUEST_REJECTED',
        'لا يمكن تحصيل رسوم لطلب مرفوض.',
        'Cannot collect payment for a rejected request.'
      );
    }

    const receiptNo = String(params.receiptNo ?? '').trim().slice(0, 80);
    if (receiptNo.length < 3) {
      throw new Decree501Error(
        400,
        'MISSING_RECEIPT_NO',
        'يرجى إدخال رقم الإيصال المالي المعتمد.',
        'Official financial receipt number is required (min 3 characters).'
      );
    }

    const dupReceipt = this.db
      .prepare(
        `SELECT id FROM document_reissue_requests
         WHERE LOWER(receipt_no) = LOWER(?) AND id != ? AND status != 'REJECTED'
         UNION ALL
         SELECT id FROM tuition_ledger_entries WHERE LOWER(receipt_no) = LOWER(?)
         LIMIT 1`
      )
      .get(receiptNo, params.requestId, receiptNo) as { id: string } | undefined;
    if (dupReceipt) {
      throw new Decree501Error(
        409,
        'DUPLICATE_RECEIPT_NO',
        `رقم الإيصال المالي (${receiptNo}) مسجل مسبقاً في النظام ولا يجوز تكراره.`,
        `Financial receipt number (${receiptNo}) has already been recorded in the ledger.`
      );
    }

    const requestedFee =
      params.feeAmount !== undefined && Number.isFinite(Number(params.feeAmount))
        ? Math.round(Number(params.feeAmount) * 100) / 100
        : null;

    if (
      existing.assessedFeeAmount !== null &&
      requestedFee !== null &&
      Math.abs(requestedFee - existing.assessedFeeAmount) > 0.001
    ) {
      throw new Decree501Error(
        409,
        'FEE_ASSESSMENT_MISMATCH',
        `قيمة الرسوم المقدّرة مسبقاً (${existing.assessedFeeAmount} د.ل) لا تطابق المبلغ المدخل (${requestedFee} د.ل). يرجى تعديل تقدير الرسوم أولاً.`,
        `Payment amount (${requestedFee} LYD) mismatches pre-assessed fee (${existing.assessedFeeAmount} LYD).`
      );
    }

    const finalFee = existing.assessedFeeAmount !== null ? existing.assessedFeeAmount : requestedFee;

    if (finalFee === null || !Number.isFinite(finalFee) || finalFee <= 0 || finalFee > 20000) {
      throw new Decree501Error(
        400,
        'FEE_ASSESSMENT_REQUIRED',
        'يجب أن يحدد القسم المالي قيمة الرسوم (أكبر من 0 د.ل) قبل تسجيل السداد.',
        'Finance Department must determine a positive fee amount before recording payment.'
      );
    }

    const financeNotes = params.financeNotes?.trim().slice(0, 500) || null;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE document_reissue_requests
           SET assessed_fee_amount = ?,
               fee_assessed_by_user_id = COALESCE(fee_assessed_by_user_id, ?),
               fee_assessed_at = COALESCE(fee_assessed_at, ?),
               receipt_no = ?,
               finance_notes = COALESCE(?, finance_notes),
               status = 'PAID',
               paid_by_user_id = ?,
               paid_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          finalFee,
          params.actor.userId,
          nowIso,
          receiptNo,
          financeNotes,
          params.actor.userId,
          nowIso,
          nowIso,
          params.requestId
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'CONFIRM_DOCUMENT_REISSUE_PAYMENT',
        entityType: 'DocumentReissueRequest',
        entityId: params.requestId,
        oldValues: {
          status: existing.status,
          assessedFeeAmount: existing.assessedFeeAmount,
        },
        newValues: {
          status: 'PAID',
          assessedFeeAmount: finalFee,
          receiptNo,
          currency: 'LYD',
        },
        decreeRef: receiptNo,
        ipAddress: params.ipAddress,
      });
    })();

    return this.getById(params.requestId);
  }

  rejectRequest(params: {
    actor: AuthenticatedActor;
    requestId: string;
    reason: string;
    ipAddress?: string;
  }): DocumentReissueRequestItem {
    this.assertNotQaWrite(params.actor);
    const effRole = this.getEffectiveRole(params.actor);
    if (!REJECT_ROLES.has(effRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك صلاحية رفض طلبات إعادة استخراج الوثائق.',
        'You are not authorized to reject document re-issuance requests.'
      );
    }

    const existing = this.getById(params.requestId);
    this.assertStudentInScope(params.actor, existing.studentId);

    if (existing.status === 'ISSUED') {
      throw new Decree501Error(
        409,
        'REISSUE_ALREADY_ISSUED',
        'لا يمكن رفض طلب تم إصدار وثائقه بالفعل.',
        'Cannot reject a request whose documents have already been issued.'
      );
    }

    const reason = String(params.reason ?? '').trim().slice(0, 500) || 'رفض إداري / مالي';
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE document_reissue_requests
           SET status = 'REJECTED',
               rejection_reason = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(reason, nowIso, params.requestId);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'REJECT_DOCUMENT_REISSUE_REQUEST',
        entityType: 'DocumentReissueRequest',
        entityId: params.requestId,
        oldValues: { status: existing.status },
        newValues: { status: 'REJECTED', rejectionReason: reason },
        decreeRef: 'DECREE-501-DOC-REISSUE-REJECT',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getById(params.requestId);
  }

  async issueDocuments(params: {
    actor: AuthenticatedActor;
    requestId: string;
    reportsService: OfficialReportsService;
    baseUrl: string;
    ipAddress?: string;
  }): Promise<{
    request: DocumentReissueRequestItem;
    issuedDocuments: VerifiedDocumentPayload[];
  }> {
    this.assertNotQaWrite(params.actor);
    const effRole = this.getEffectiveRole(params.actor);
    if (!DOCUMENT_ISSUE_ROLES.has(effRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'فصل السلطات: إصدار الإفادات وكشوف الدرجات المعاد استخراجها مقتصر على المسجل العام والإدارة الأكاديمية.',
        'Separation of Powers: Only Registrar / Academic Leadership may issue re-extracted official documents.'
      );
    }

    const existing = this.getById(params.requestId);
    this.assertStudentInScope(params.actor, existing.studentId);

    if (existing.status === 'ISSUED') {
      throw new Decree501Error(
        409,
        'REISSUE_ALREADY_ISSUED',
        'تم استخراج وإصدار وثائق هذا الطلب مسبقاً.',
        'Documents for this re-issuance request have already been issued.'
      );
    }

    if (existing.status !== 'PAID' || existing.assessedFeeAmount === null || !existing.receiptNo) {
      throw new Decree501Error(
        409,
        'REISSUE_FEE_NOT_PAID',
        'يجب أن يحدد القسم المالي قيمة الرسوم وتأكيد سدادها برقم إيصال رسمي قبل استخراج الوثيقة.',
        'Finance Department must determine and confirm fee payment before re-issuing official documents.'
      );
    }

    if (existing.financialHold) {
      throw new Decree501Error(
        409,
        'FINANCIAL_HOLD_ACTIVE',
        'يوجد حجز مالي نشط على ملف الطالب؛ يرجى الإفراج المالي أولاً قبل استخراج النسخة المعتمدة.',
        'Active financial hold blocks re-issuance of cleared official documents.'
      );
    }

    const commonMeta = {
      isReissue: true,
      reissueRequestId: existing.id,
      reissueDocScope: existing.reissueType,
      reissueFeeAmount: existing.assessedFeeAmount,
      reissueCurrency: 'LYD',
      financeReceiptNo: existing.receiptNo,
      copyCount: existing.copyCount,
      reason: existing.reason,
    };

    const issuedDocuments: VerifiedDocumentPayload[] = [];
    let enrollmentHash: string | null = null;
    let transcriptHash: string | null = null;

    if (
      existing.reissueType === 'ENROLLMENT_CERTIFICATE' ||
      existing.reissueType === 'BOTH'
    ) {
      const doc = await params.reportsService.issueVerifiedReport({
        studentId: existing.studentId,
        formType: 'enrollment_certificate',
        actorUserId: params.actor.userId,
        actorRole: params.actor.activeRole,
        baseUrl: params.baseUrl,
        ipAddress: params.ipAddress,
        formMeta: commonMeta,
        decreeRefOverride: existing.receiptNo,
      });
      enrollmentHash = doc.hash;
      issuedDocuments.push(doc);
    }

    if (
      existing.reissueType === 'OFFICIAL_TRANSCRIPT' ||
      existing.reissueType === 'BOTH'
    ) {
      const doc = await params.reportsService.issueVerifiedReport({
        studentId: existing.studentId,
        formType: 'official_transcript',
        actorUserId: params.actor.userId,
        actorRole: params.actor.activeRole,
        baseUrl: params.baseUrl,
        ipAddress: params.ipAddress,
        formMeta: commonMeta,
        decreeRefOverride: existing.receiptNo,
      });
      transcriptHash = doc.hash;
      issuedDocuments.push(doc);
    }

    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE document_reissue_requests
           SET status = 'ISSUED',
               issued_enrollment_hash = ?,
               issued_transcript_hash = ?,
               issued_by_user_id = ?,
               issued_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          enrollmentHash,
          transcriptHash,
          params.actor.userId,
          nowIso,
          nowIso,
          existing.id
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'ISSUE_REISSUED_DOCUMENTS',
        entityType: 'DocumentReissueRequest',
        entityId: existing.id,
        oldValues: { status: 'PAID' },
        newValues: {
          status: 'ISSUED',
          issuedEnrollmentHash: enrollmentHash,
          issuedTranscriptHash: transcriptHash,
          receiptNo: existing.receiptNo,
          assessedFeeAmount: existing.assessedFeeAmount,
        },
        decreeRef: existing.receiptNo ?? existing.id,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      request: this.getById(existing.id),
      issuedDocuments,
    };
  }
}
