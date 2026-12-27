import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  RoleCode,
  StudentThesisMilestonesResponse,
  ThesisMilestoneRecord,
  ThesisMilestoneReviewQueueResponse,
  ThesisMilestoneStageCode,
  ThesisMilestoneStatus,
  ThesisMilestoneSummary,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { Decree501Error } from './decree501.service';

export interface ThesisMilestoneScopeContext {
  studentId: string;
  departmentId: string;
  collegeId: string;
}

interface StageTemplate {
  code: ThesisMilestoneStageCode;
  order: number;
  titleAr: string;
  titleEn: string;
  descriptionAr: string;
  descriptionEn: string;
}

export const MILESTONE_STAGE_TEMPLATES: readonly StageTemplate[] = [
  {
    code: 'PROPOSAL_DRAFT',
    order: 1,
    titleAr: 'مسودة المقترح وخطة البحث',
    titleEn: 'Proposal Draft & Research Plan',
    descriptionAr: 'تقديم الإطار العام للمشكلة وأهداف الدراسة والمنهجية المقترحة والجدول الزمني للبحث.',
    descriptionEn: 'Submit problem statement, objectives, proposed methodology, and research schedule.',
  },
  {
    code: 'LITERATURE_AND_CHAPTERS',
    order: 2,
    titleAr: 'الإطار النظري والفصول الأولية',
    titleEn: 'Literature Review & Core Chapters',
    descriptionAr: 'إنجاز الدراسات السابقة والمفاهيم النظرية والفصول الأساسية للرسالة للمراجعة العلمية.',
    descriptionEn: 'Complete prior studies, theoretical framework, and initial core chapters for review.',
  },
  {
    code: 'MIDTERM_PACKAGE',
    order: 3,
    titleAr: 'ملف تقييم منتصف المدة',
    titleEn: 'Mid-Term Evaluation Package',
    descriptionAr: 'تجميع تقرير الإنجاز المرحلي والنتائج المبدئية استعداداً لتقييم منتصف المدة بالقسم العلمي.',
    descriptionEn: 'Compile progress summary and preliminary results ahead of departmental mid-term evaluation.',
  },
  {
    code: 'PRE_DEFENSE_CHECK',
    order: 4,
    titleAr: 'المسودة الكاملة وفحص الاستلال',
    titleEn: 'Full Draft & Plagiarism Check',
    descriptionAr: 'رفع المسودة الكاملة المراجعة لغوياً مع الإقرار بالالتزام بالأمانة العلمية ونسبة الاستلال الأولية.',
    descriptionEn: 'Submit complete edited thesis draft with academic integrity declaration and similarity check.',
  },
  {
    code: 'FINAL_BOUND_ARCHIVE',
    order: 5,
    titleAr: 'النسخة النهائية وإيداع التعديلات',
    titleEn: 'Final Archive Copy & Revisions',
    descriptionAr: 'إيداع النسخة النهائية المستوفية لملاحظات لجنة المناقشة تمهيداً لإجازة منح الدرجة العلمية.',
    descriptionEn: 'Deposit final revised manuscript addressing defense committee feedback for degree conferral.',
  },
];

const STAGE_BY_CODE = new Map<ThesisMilestoneStageCode, StageTemplate>(
  MILESTONE_STAGE_TEMPLATES.map((t) => [t.code, t])
);

function maskEmailAddress(email: string | null | undefined): string | null {
  if (!email) return null;
  const trimmed = String(email).trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx <= 1) return '***';
  return `${trimmed.slice(0, 2)}***${trimmed.slice(atIdx)}`;
}

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDateOffsetIso(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}

function computeSummary(items: ThesisMilestoneRecord[]): ThesisMilestoneSummary {
  const total = items.length;
  const notStarted = items.filter((m) => m.status === 'NOT_STARTED').length;
  const submitted = items.filter((m) => m.status === 'SUBMITTED').length;
  const needsRevision = items.filter((m) => m.status === 'NEEDS_REVISION').length;
  const approved = items.filter((m) => m.status === 'APPROVED').length;
  const rejected = items.filter((m) => m.status === 'REJECTED').length;
  const overdue = items.filter((m) => m.isOverdue).length;
  const dueSoon = items.filter((m) => m.isDueSoon).length;
  const completionPct = total > 0 ? Math.round((approved / total) * 100) : 0;
  return {
    total,
    notStarted,
    submitted,
    needsRevision,
    approved,
    rejected,
    overdue,
    dueSoon,
    completionPct,
  };
}

export class ThesisMilestonesService {
  constructor(private readonly db: Database.Database) {}

  private ensureMilestonesForThesis(thesisId: string, studentId: string): void {
    const existingCount = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM thesis_milestones WHERE thesis_id = ?')
      .get(thesisId) as { cnt: number };
    if (existingCount.cnt >= MILESTONE_STAGE_TEMPLATES.length) {
      return;
    }

    const thesis = this.db
      .prepare(
        `SELECT proposal_approved_at, midterm_eval_status, plagiarism_pct,
                is_ready_for_defense, revisions_completed_at, defense_date
         FROM theses WHERE id = ?`
      )
      .get(thesisId) as
      | {
          proposal_approved_at: string | null;
          midterm_eval_status: string | null;
          plagiarism_pct: number | null;
          is_ready_for_defense: number;
          revisions_completed_at: string | null;
          defense_date: string | null;
        }
      | undefined;

    if (!thesis) return;

    const insertStmt = this.db.prepare(
      `INSERT OR IGNORE INTO thesis_milestones (
         id, thesis_id, student_id, stage_code, title_ar, title_en,
         due_date, status, submitted_at, reviewed_at, reviewer_feedback
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      for (const tpl of MILESTONE_STAGE_TEMPLATES) {
        let initialStatus: ThesisMilestoneStatus = 'NOT_STARTED';
        let reviewedAt: string | null = null;
        let submittedAt: string | null = null;
        let feedback: string | null = null;
        let defaultDue: string | null = null;

        if (tpl.code === 'PROPOSAL_DRAFT' && thesis.proposal_approved_at) {
          initialStatus = 'APPROVED';
          submittedAt = thesis.proposal_approved_at;
          reviewedAt = thesis.proposal_approved_at;
          feedback = 'معتمد مسبقاً ضمن سجل المقترح العلمي.';
        } else if (tpl.code === 'MIDTERM_PACKAGE' && thesis.midterm_eval_status === 'PASSED') {
          initialStatus = 'APPROVED';
          submittedAt = nowIso;
          reviewedAt = nowIso;
          feedback = 'تم اجتياز تقييم منتصف المدة بنجاح.';
        } else if (
          tpl.code === 'PRE_DEFENSE_CHECK' &&
          thesis.is_ready_for_defense &&
          typeof thesis.plagiarism_pct === 'number' &&
          thesis.plagiarism_pct <= 20
        ) {
          initialStatus = 'APPROVED';
          submittedAt = nowIso;
          reviewedAt = nowIso;
          feedback = `تم توثيق نسبة الاستلال (${thesis.plagiarism_pct}%).`;
        } else if (tpl.code === 'FINAL_BOUND_ARCHIVE' && thesis.revisions_completed_at) {
          initialStatus = 'APPROVED';
          submittedAt = thesis.revisions_completed_at;
          reviewedAt = thesis.revisions_completed_at;
          feedback = 'تم اعتماد النسخة النهائية وإغلاق التعديلات.';
        } else {
          // Set gentle forward-looking default milestones for active stages
          const offsetDays = tpl.order * 30;
          defaultDue = getDateOffsetIso(offsetDays);
        }

        insertStmt.run(
          `tm-${crypto.randomUUID().slice(0, 12)}`,
          thesisId,
          studentId,
          tpl.code,
          tpl.titleAr,
          tpl.titleEn,
          defaultDue,
          initialStatus,
          submittedAt,
          reviewedAt,
          feedback
        );
      }
    })();
  }

  private mapRow(row: Record<string, unknown>): ThesisMilestoneRecord {
    const stageCode = String(row.stage_code) as ThesisMilestoneStageCode;
    const tpl = STAGE_BY_CODE.get(stageCode) ?? MILESTONE_STAGE_TEMPLATES[0];
    const status = String(row.status) as ThesisMilestoneStatus;
    const dueDate = row.due_date ? String(row.due_date).slice(0, 10) : null;
    const today = getTodayIso();
    const weekAhead = getDateOffsetIso(7);
    const actionable = status === 'NOT_STARTED' || status === 'NEEDS_REVISION';
    const isOverdue = Boolean(dueDate && actionable && dueDate < today);
    const isDueSoon = Boolean(dueDate && actionable && dueDate >= today && dueDate <= weekAhead);

    return {
      id: String(row.id),
      thesisId: String(row.thesis_id),
      studentId: String(row.student_id),
      registrationNo: String(row.registration_no ?? ''),
      studentNameAr: String(row.student_name_ar ?? ''),
      studentNameEn: String(row.student_name_en ?? ''),
      programNameAr: String(row.program_name_ar ?? ''),
      programNameEn: String(row.program_name_en ?? ''),
      departmentId: String(row.department_id ?? ''),
      departmentNameAr: String(row.department_name_ar ?? ''),
      departmentNameEn: String(row.department_name_en ?? ''),
      thesisTitleAr: String(row.thesis_title_ar ?? ''),
      thesisTitleEn: String(row.thesis_title_en ?? ''),
      primarySupervisorNameAr: row.primary_sup_name_ar ? String(row.primary_sup_name_ar) : null,
      primarySupervisorNameEn: row.primary_sup_name_en ? String(row.primary_sup_name_en) : null,
      stageCode,
      stageOrder: tpl.order,
      titleAr: String(row.title_ar ?? tpl.titleAr),
      titleEn: String(row.title_en ?? tpl.titleEn),
      descriptionAr: tpl.descriptionAr,
      descriptionEn: tpl.descriptionEn,
      summaryText: row.summary_text ? String(row.summary_text) : null,
      documentRef: row.document_ref ? String(row.document_ref) : null,
      declaredSimilarityPct:
        row.declared_similarity_pct !== null && row.declared_similarity_pct !== undefined
          ? Number(row.declared_similarity_pct)
          : null,
      plagiarismDeclared: Boolean(Number(row.plagiarism_declared ?? 0)),
      dueDate,
      status,
      isOverdue,
      isDueSoon,
      submissionCount: Number(row.submission_count ?? 0),
      submittedAt: row.submitted_at ? String(row.submitted_at) : null,
      reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
      reviewedByNameAr: row.reviewer_name_ar ? String(row.reviewer_name_ar) : null,
      reviewedByNameEn: row.reviewer_name_en ? String(row.reviewer_name_en) : null,
      reviewerFeedback: row.reviewer_feedback ? String(row.reviewer_feedback) : null,
      lastRemindedAt: row.last_reminded_at ? String(row.last_reminded_at) : null,
      createdAt: String(row.created_at ?? ''),
      updatedAt: String(row.updated_at ?? ''),
    };
  }

  private readonly baseSelectSql = `
    SELECT tm.*,
           s.registration_no,
           su.full_name_ar AS student_name_ar,
           su.full_name_en AS student_name_en,
           p.name_ar AS program_name_ar,
           p.name_en AS program_name_en,
           d.id AS department_id,
           d.college_id,
           d.name_ar AS department_name_ar,
           d.name_en AS department_name_en,
           t.title_ar AS thesis_title_ar,
           t.title_en AS thesis_title_en,
           psup_u.full_name_ar AS primary_sup_name_ar,
           psup_u.full_name_en AS primary_sup_name_en,
           ru.full_name_ar AS reviewer_name_ar,
           ru.full_name_en AS reviewer_name_en
    FROM thesis_milestones tm
    JOIN theses t ON t.id = tm.thesis_id
    JOIN students s ON s.id = tm.student_id
    JOIN users su ON su.id = s.user_id
    JOIN academic_programs p ON p.id = s.program_id
    JOIN departments d ON d.id = p.department_id
    LEFT JOIN supervisor_assignments psa
      ON psa.thesis_id = t.id AND psa.role_type = 'PRIMARY'
    LEFT JOIN users psup_u ON psup_u.id = psa.supervisor_user_id
    LEFT JOIN users ru ON ru.id = tm.reviewed_by_user_id
  `;

  private notifyStudent(params: {
    studentId: string;
    studentEmail: string | null;
    subject: string;
    message: string;
    actorUserId: string;
    eventType?: string;
  }): void {
    this.db
      .prepare(
        `INSERT INTO notification_logs (
           id, student_id, event_type, channel, subject,
           recipient_phone_masked, recipient_email_masked,
           message_preview, provider, status, triggered_by_user_id
         ) VALUES (?, ?, ?, 'IN_APP', ?, 'PORTAL_INBOX', ?, ?, 'portal_inbox', 'SENT', ?)`
      )
      .run(
        `ntf-${crypto.randomUUID()}`,
        params.studentId,
        params.eventType ?? 'THESIS_MILESTONE',
        params.subject,
        maskEmailAddress(params.studentEmail),
        params.message,
        params.actorUserId
      );
  }

  getStudentMilestones(params: {
    studentId: string;
    actorRole: RoleCode;
    linkedStudentId?: string | null;
    isInScope: (ctx: ThesisMilestoneScopeContext) => boolean;
  }): StudentThesisMilestonesResponse {
    const stu = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.program_id,
                u.full_name_ar, u.full_name_en,
                p.name_ar AS program_name_ar, p.name_en AS program_name_en,
                d.id AS department_id, d.college_id,
                d.name_ar AS department_name_ar, d.name_en AS department_name_en
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as Record<string, unknown> | undefined;

    if (!stu) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (params.actorRole === RoleCode.GRADUATE_STUDENT) {
      if (params.linkedStudentId !== params.studentId) {
        throw new Decree501Error(
          403,
          'STUDENT_ISOLATION',
          'يمكنك الاطلاع على مراحل بحثك فقط.',
          'Students can only view their own thesis milestones.'
        );
      }
    } else if (
      !params.isInScope({
        studentId: String(stu.id),
        departmentId: String(stu.department_id),
        collegeId: String(stu.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'ملف هذا الطالب خارج نطاق صلاحياتك.',
        'Student is outside your authorized scope.'
      );
    }

    const thesis = this.db
      .prepare(
        `SELECT t.id, t.title_ar, t.title_en, t.plagiarism_pct, t.defense_date, t.decree_ref,
                psup_u.full_name_ar AS primary_sup_name_ar,
                psup_u.full_name_en AS primary_sup_name_en
         FROM theses t
         LEFT JOIN supervisor_assignments psa
           ON psa.thesis_id = t.id AND psa.role_type = 'PRIMARY'
         LEFT JOIN users psup_u ON psup_u.id = psa.supervisor_user_id
         WHERE t.student_id = ?`
      )
      .get(params.studentId) as Record<string, unknown> | undefined;

    if (!thesis) {
      return {
        hasThesis: false,
        thesis: null,
        summary: computeSummary([]),
        milestones: [],
      };
    }

    const thesisId = String(thesis.id);
    this.ensureMilestonesForThesis(thesisId, params.studentId);

    const rows = this.db
      .prepare(`${this.baseSelectSql} WHERE tm.thesis_id = ?`)
      .all(thesisId) as Record<string, unknown>[];

    const milestones = rows.map((r) => this.mapRow(r)).sort((a, b) => a.stageOrder - b.stageOrder);

    return {
      hasThesis: true,
      thesis: {
        id: thesisId,
        titleAr: String(thesis.title_ar),
        titleEn: String(thesis.title_en),
        studentId: String(stu.id),
        registrationNo: String(stu.registration_no),
        studentNameAr: String(stu.full_name_ar),
        studentNameEn: String(stu.full_name_en),
        programNameAr: String(stu.program_name_ar),
        programNameEn: String(stu.program_name_en),
        departmentNameAr: String(stu.department_name_ar),
        departmentNameEn: String(stu.department_name_en),
        primarySupervisorNameAr: thesis.primary_sup_name_ar ? String(thesis.primary_sup_name_ar) : null,
        primarySupervisorNameEn: thesis.primary_sup_name_en ? String(thesis.primary_sup_name_en) : null,
        plagiarismPct:
          thesis.plagiarism_pct !== null && thesis.plagiarism_pct !== undefined
            ? Number(thesis.plagiarism_pct)
            : null,
        defenseDate: thesis.defense_date ? String(thesis.defense_date) : null,
        decreeRef: thesis.decree_ref ? String(thesis.decree_ref) : null,
      },
      summary: computeSummary(milestones),
      milestones,
    };
  }

  listReviewQueue(params: {
    actorRole: RoleCode;
    isInScope: (ctx: ThesisMilestoneScopeContext) => boolean;
    departmentId?: string;
    statusFilter?: string;
    stageFilter?: string;
    search?: string;
  }): ThesisMilestoneReviewQueueResponse {
    // Lazily ensure all existing theses have default milestones provisioned
    const theses = this.db
      .prepare('SELECT id, student_id FROM theses')
      .all() as { id: string; student_id: string }[];
    for (const th of theses) {
      this.ensureMilestonesForThesis(th.id, th.student_id);
    }

    const rows = this.db
      .prepare(`${this.baseSelectSql} ORDER BY tm.updated_at DESC`)
      .all() as Record<string, unknown>[];

    const scopedAll = rows
      .filter((r) => {
        if (params.departmentId && String(r.department_id) !== params.departmentId) {
          return false;
        }
        return params.isInScope({
          studentId: String(r.student_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
        });
      })
      .map((r) => this.mapRow(r));

    const summary = computeSummary(scopedAll);
    const searchLower = (params.search ?? '').trim().toLowerCase();

    const filtered = scopedAll
      .filter((item) => {
        if (params.stageFilter && params.stageFilter !== 'ALL' && item.stageCode !== params.stageFilter) {
          return false;
        }
        if (params.statusFilter && params.statusFilter !== 'ALL') {
          if (params.statusFilter === 'OVERDUE') {
            if (!item.isOverdue) return false;
          } else if (params.statusFilter === 'DUE_SOON') {
            if (!item.isDueSoon) return false;
          } else if (item.status !== params.statusFilter) {
            return false;
          }
        }
        if (searchLower) {
          const hay = [
            item.studentNameAr,
            item.studentNameEn,
            item.registrationNo,
            item.thesisTitleAr,
            item.thesisTitleEn,
            item.titleAr,
            item.titleEn,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(searchLower)) return false;
        }
        return true;
      })
      .sort((a, b) => {
        // Surface submitted & overdue first
        const priority = (m: ThesisMilestoneRecord) => {
          if (m.status === 'SUBMITTED') return 0;
          if (m.isOverdue) return 1;
          if (m.status === 'NEEDS_REVISION') return 2;
          if (m.isDueSoon) return 3;
          if (m.status === 'NOT_STARTED') return 4;
          if (m.status === 'REJECTED') return 5;
          return 6;
        };
        const pDiff = priority(a) - priority(b);
        if (pDiff !== 0) return pDiff;
        return a.stageOrder - b.stageOrder;
      });

    return { summary, items: filtered };
  }

  submitMilestone(params: {
    milestoneId: string;
    studentId: string;
    summaryText: string;
    documentRef?: string;
    declaredSimilarityPct?: number | null;
    plagiarismDeclared: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): ThesisMilestoneRecord {
    const cleanSummary = params.summaryText.trim();
    if (cleanSummary.length < 10) {
      throw new Decree501Error(
        400,
        'MILESTONE_SUMMARY_REQUIRED',
        'يرجى كتابة ملخص واضح للإنجاز لا يقل عن 10 أحرف.',
        'Please provide a progress summary of at least 10 characters.'
      );
    }
    if (!params.plagiarismDeclared) {
      throw new Decree501Error(
        400,
        'PLAGIARISM_DECLARATION_REQUIRED',
        'يجب تأكيد إقرار الأمانة العلمية قبل تسليم المرحلة البحثية.',
        'Academic integrity declaration must be checked before submitting.'
      );
    }

    const simPct =
      params.declaredSimilarityPct !== undefined && params.declaredSimilarityPct !== null
        ? Number(params.declaredSimilarityPct)
        : null;
    if (simPct !== null && (!Number.isFinite(simPct) || simPct < 0 || simPct > 100)) {
      throw new Decree501Error(
        400,
        'INVALID_SIMILARITY_PCT',
        'نسبة الاستلال الذاتية يجب أن تكون بين 0 و 100.',
        'Declared similarity percentage must be between 0 and 100.'
      );
    }

    const existing = this.db
      .prepare(
        `SELECT tm.*, su.email AS student_email, su.full_name_ar AS student_name_ar, s.registration_no
         FROM thesis_milestones tm
         JOIN students s ON s.id = tm.student_id
         JOIN users su ON su.id = s.user_id
         WHERE tm.id = ?`
      )
      .get(params.milestoneId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'MILESTONE_NOT_FOUND', 'المرحلة البحثية غير موجودة.', 'Milestone not found.');
    }
    if (String(existing.student_id) !== params.studentId) {
      throw new Decree501Error(
        403,
        'STUDENT_ISOLATION',
        'لا يمكنك تسليم مرحلة تخص طالباً آخر.',
        'Students can only submit their own milestones.'
      );
    }
    if (String(existing.status) === 'APPROVED') {
      throw new Decree501Error(
        409,
        'MILESTONE_ALREADY_APPROVED',
        'تم اعتماد هذه المرحلة مسبقاً ولا يمكن إعادة تسليمها.',
        'This milestone has already been approved and cannot be resubmitted.'
      );
    }

    const nowIso = new Date().toISOString();
    const cleanRef = params.documentRef?.trim() || null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE thesis_milestones
           SET summary_text = ?,
               document_ref = ?,
               declared_similarity_pct = ?,
               plagiarism_declared = 1,
               status = 'SUBMITTED',
               submission_count = submission_count + 1,
               submitted_at = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(cleanSummary, cleanRef, simPct, nowIso, nowIso, params.milestoneId);

      // Confirmation notice to student inbox
      this.notifyStudent({
        studentId: params.studentId,
        studentEmail: existing.student_email ? String(existing.student_email) : null,
        subject: `تم تسليم المرحلة البحثية: ${String(existing.title_ar)}`,
        message: `تم استلام تسليمكم للمرحلة (${String(existing.title_ar)}) وهي الآن قيد المراجعة العلمية من المشرف والقسم المختص.`,
        actorUserId: params.actorUserId,
        eventType: 'THESIS_MILESTONE',
      });

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'SUBMIT_THESIS_MILESTONE',
        entityType: 'ThesisMilestone',
        entityId: params.milestoneId,
        oldValues: { status: String(existing.status) },
        newValues: { status: 'SUBMITTED', declaredSimilarityPct: simPct, hasDocumentRef: Boolean(cleanRef) },
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.db
      .prepare(`${this.baseSelectSql} WHERE tm.id = ?`)
      .get(params.milestoneId) as Record<string, unknown>;
    return this.mapRow(updated);
  }

  reviewMilestone(params: {
    milestoneId: string;
    decision: 'APPROVED' | 'NEEDS_REVISION' | 'REJECTED';
    reviewerFeedback?: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: ThesisMilestoneScopeContext) => boolean;
    ipAddress?: string;
  }): ThesisMilestoneRecord {
    const feedback = (params.reviewerFeedback ?? '').trim();
    if (
      (params.decision === 'NEEDS_REVISION' || params.decision === 'REJECTED') &&
      feedback.length < 5
    ) {
      throw new Decree501Error(
        400,
        'FEEDBACK_REQUIRED',
        'يرجى كتابة ملاحظات المراجعة للطالب عند طلب التعديل أو الرفض (5 أحرف فأكثر).',
        'Reviewer feedback (5+ chars) is required when requesting revisions or rejecting.'
      );
    }

    const existing = this.db
      .prepare(
        `SELECT tm.*, p.department_id, d.college_id,
                su.email AS student_email, s.registration_no
         FROM thesis_milestones tm
         JOIN students s ON s.id = tm.student_id
         JOIN users su ON su.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE tm.id = ?`
      )
      .get(params.milestoneId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'MILESTONE_NOT_FOUND', 'المرحلة البحثية غير موجودة.', 'Milestone not found.');
    }

    if (
      !params.isInScope({
        studentId: String(existing.student_id),
        departmentId: String(existing.department_id),
        collegeId: String(existing.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'هذه المرحلة البحثية خارج نطاق صلاحياتك.',
        'Milestone is outside your authorized scope.'
      );
    }

    const nowIso = new Date().toISOString();
    const statusLabelAr =
      params.decision === 'APPROVED'
        ? 'تم اعتماد المرحلة'
        : params.decision === 'NEEDS_REVISION'
          ? 'مطلوب تعديلات وإعادة التسليم'
          : 'تم رفض التسليم';

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE thesis_milestones
           SET status = ?,
               reviewed_at = ?,
               reviewed_by_user_id = ?,
               reviewer_feedback = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          params.decision,
          nowIso,
          params.actorUserId,
          feedback || (params.decision === 'APPROVED' ? 'معتمد وفق الضوابط العلمية.' : null),
          nowIso,
          params.milestoneId
        );

      this.notifyStudent({
        studentId: String(existing.student_id),
        studentEmail: existing.student_email ? String(existing.student_email) : null,
        subject: `${statusLabelAr}: ${String(existing.title_ar)}`,
        message: feedback
          ? `${statusLabelAr} للمرحلة (${String(existing.title_ar)}). ملاحظات المراجع: ${feedback}`
          : `${statusLabelAr} للمرحلة (${String(existing.title_ar)}) بنجاح.`,
        actorUserId: params.actorUserId,
        eventType: 'THESIS_MILESTONE',
      });

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: `REVIEW_THESIS_MILESTONE_${params.decision}`,
        entityType: 'ThesisMilestone',
        entityId: params.milestoneId,
        oldValues: { status: String(existing.status) },
        newValues: { status: params.decision, feedback },
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.db
      .prepare(`${this.baseSelectSql} WHERE tm.id = ?`)
      .get(params.milestoneId) as Record<string, unknown>;
    return this.mapRow(updated);
  }

  updateDueDate(params: {
    milestoneId: string;
    dueDate: string;
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: ThesisMilestoneScopeContext) => boolean;
    ipAddress?: string;
  }): ThesisMilestoneRecord {
    const cleanDate = params.dueDate.trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
      throw new Decree501Error(
        400,
        'INVALID_DUE_DATE',
        'يرجى إدخال تاريخ استحقاق صحيح (YYYY-MM-DD).',
        'Please provide a valid due date (YYYY-MM-DD).'
      );
    }

    const existing = this.db
      .prepare(
        `SELECT tm.*, p.department_id, d.college_id, su.email AS student_email
         FROM thesis_milestones tm
         JOIN students s ON s.id = tm.student_id
         JOIN users su ON su.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE tm.id = ?`
      )
      .get(params.milestoneId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'MILESTONE_NOT_FOUND', 'المرحلة البحثية غير موجودة.', 'Milestone not found.');
    }

    if (
      !params.isInScope({
        studentId: String(existing.student_id),
        departmentId: String(existing.department_id),
        collegeId: String(existing.college_id),
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'هذه المرحلة البحثية خارج نطاق صلاحياتك.',
        'Milestone is outside your authorized scope.'
      );
    }

    const nowIso = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE thesis_milestones SET due_date = ?, updated_at = ? WHERE id = ?')
        .run(cleanDate, nowIso, params.milestoneId);

      this.notifyStudent({
        studentId: String(existing.student_id),
        studentEmail: existing.student_email ? String(existing.student_email) : null,
        subject: `تحديث موعد تسليم: ${String(existing.title_ar)}`,
        message: `تم تحديد الموعد المستهدف لتسليم المرحلة (${String(existing.title_ar)}) بتاريخ ${cleanDate}.`,
        actorUserId: params.actorUserId,
        eventType: 'THESIS_MILESTONE',
      });

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'UPDATE_THESIS_MILESTONE_DUE_DATE',
        entityType: 'ThesisMilestone',
        entityId: params.milestoneId,
        oldValues: { dueDate: existing.due_date ? String(existing.due_date) : null },
        newValues: { dueDate: cleanDate },
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.db
      .prepare(`${this.baseSelectSql} WHERE tm.id = ?`)
      .get(params.milestoneId) as Record<string, unknown>;
    return this.mapRow(updated);
  }

  sendAutomatedReminders(params: {
    actorUserId: string;
    actorRole: RoleCode;
    isInScope: (ctx: ThesisMilestoneScopeContext) => boolean;
    departmentId?: string;
    ipAddress?: string;
  }): { remindedCount: number; overdueCount: number; dueSoonCount: number; skippedRecentCount: number } {
    const queue = this.listReviewQueue({
      actorRole: params.actorRole,
      isInScope: params.isInScope,
      departmentId: params.departmentId,
    });

    const sevenDaysAgoIso = new Date(Date.now() - 7 * 86400000).toISOString();
    const nowIso = new Date().toISOString();

    let remindedCount = 0;
    let overdueCount = 0;
    let dueSoonCount = 0;
    let skippedRecentCount = 0;

    const emailLookup = this.db.prepare(
      `SELECT u.email FROM students s JOIN users u ON u.id = s.user_id WHERE s.id = ?`
    );

    this.db.transaction(() => {
      for (const item of queue.items) {
        if (!item.isOverdue && !item.isDueSoon) continue;
        if (item.lastRemindedAt && item.lastRemindedAt >= sevenDaysAgoIso) {
          skippedRecentCount += 1;
          continue;
        }

        const stuEmailRow = emailLookup.get(item.studentId) as { email: string } | undefined;
        const isOverdue = item.isOverdue;
        if (isOverdue) overdueCount += 1;
        else dueSoonCount += 1;

        this.notifyStudent({
          studentId: item.studentId,
          studentEmail: stuEmailRow?.email ?? null,
          subject: isOverdue
            ? `تذكير عاجل: تأخر تسليم المرحلة البحثية (${item.titleAr})`
            : `تذكير بقرب موعد تسليم المرحلة البحثية (${item.titleAr})`,
          message: isOverdue
            ? `تجاوزت المرحلة البحثية (${item.titleAr}) موعدها المحدد (${item.dueDate}). يرجى رفع مسودة التقدم عبر بوابة الطالب والتنسيق مع المشرف.`
            : `يقترب موعد تسليم المرحلة البحثية (${item.titleAr}) المحدد بتاريخ (${item.dueDate}). يرجى استكمال المتطلبات والرفع عبر بوابة الطالب.`,
          actorUserId: params.actorUserId,
          eventType: 'THESIS_MILESTONE',
        });

        this.db
          .prepare('UPDATE thesis_milestones SET last_reminded_at = ?, updated_at = ? WHERE id = ?')
          .run(nowIso, nowIso, item.id);

        remindedCount += 1;
      }

      if (remindedCount > 0) {
        writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'SEND_THESIS_MILESTONE_REMINDERS',
          entityType: 'ThesisMilestone',
          entityId: params.departmentId || 'ALL_SCOPED',
          newValues: { remindedCount, overdueCount, dueSoonCount, skippedRecentCount },
          ipAddress: params.ipAddress,
        });
      }
    })();

    return { remindedCount, overdueCount, dueSoonCount, skippedRecentCount };
  }
}
