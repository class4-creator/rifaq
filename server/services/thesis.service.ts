import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DefensePreflightReadinessResult,
  DefenseVerdict,
  DegreeTrack,
  MasterMidtermEvalStatus,
  RoleCode,
  StudentLifecycleState,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import {
  TERMINAL_STUDENT_STATES,
  countConcurrentSupervisedStudents,
  getAcademicParameters,
} from './academic-params';
import { AcademicTermService } from './academic-terms.service';
import { Decree501Error } from './decree501.service';
import { StudentLifecycleService } from './lifecycle.service';
import { getMissingMandatoryStudyPlanCourses } from './study-plan.service';

export class ThesisResearchService {
  private readonly lifecycle: StudentLifecycleService;

  constructor(private readonly db: Database.Database) {
    this.lifecycle = new StudentLifecycleService(db);
  }

  upsertThesisProposal(params: {
    studentId: string;
    titleAr: string;
    titleEn: string;
    supervisorUserId?: string;
    coSupervisorUserId?: string;
    decreeRef?: string;
    approveProposal?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const cleanTitleAr = params.titleAr.trim();
    const cleanTitleEn = params.titleEn.trim();
    if (cleanTitleAr.length < 5 || cleanTitleEn.length < 5) {
      throw new Decree501Error(
        400,
        'INVALID_THESIS_TITLE',
        'يجب إدخال عنوان الرسالة باللغتين العربية والإنجليزية (5 أحرف فأكثر).',
        'Thesis title in Arabic and English (at least 5 characters each) is required.'
      );
    }

    const student = this.db
      .prepare('SELECT id, current_state FROM students WHERE id = ?')
      .get(params.studentId) as { id: string; current_state: StudentLifecycleState } | undefined;

    if (!student) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (params.supervisorUserId) {
      const supervisor = this.db
        .prepare('SELECT id FROM users WHERE id = ?')
        .get(params.supervisorUserId) as { id: string } | undefined;
      if (!supervisor) {
        throw new Decree501Error(
          404,
          'SUPERVISOR_NOT_FOUND',
          'حساب المشرف العلمي المحدد غير موجود.',
          'Specified supervisor user not found.'
        );
      }
    }

    if (params.coSupervisorUserId) {
      if (params.coSupervisorUserId === params.supervisorUserId) {
        throw new Decree501Error(
          400,
          'DUPLICATE_SUPERVISOR',
          'لا يمكن تعيين نفس العضو كمشرف رئيسي ومشرف مساعد في آنٍ واحد.',
          'Primary supervisor and co-supervisor cannot be the same faculty member.'
        );
      }
      const coSup = this.db
        .prepare('SELECT id FROM users WHERE id = ?')
        .get(params.coSupervisorUserId) as { id: string } | undefined;
      if (!coSup) {
        throw new Decree501Error(
          404,
          'CO_SUPERVISOR_NOT_FOUND',
          'حساب المشرف المساعد المحدد غير موجود.',
          'Specified co-supervisor user not found.'
        );
      }
    }

    const existing = this.db
      .prepare('SELECT id, title_ar, title_en FROM theses WHERE student_id = ?')
      .get(params.studentId) as { id: string; title_ar: string; title_en: string } | undefined;

    const thesisId = existing?.id || `ths-${crypto.randomUUID().slice(0, 8)}`;

    if (!TERMINAL_STUDENT_STATES.includes(student.current_state)) {
      const acadParams = getAcademicParameters(this.db);
      const candidates = [params.supervisorUserId, params.coSupervisorUserId].filter(
        (id): id is string => Boolean(id)
      );
      for (const candidateSupId of candidates) {
        const alreadyAssignedHere = existing
          ? this.db
              .prepare(
                'SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ?'
              )
              .get(existing.id, candidateSupId)
          : undefined;
        if (!alreadyAssignedHere) {
          const activeCount = countConcurrentSupervisedStudents(
            this.db,
            candidateSupId,
            existing?.id
          );
          if (activeCount >= acadParams.maxConcurrentSupervisedStudents) {
            throw new Decree501Error(
              409,
              'SUPERVISION_CONCURRENT_LIMIT_EXCEEDED',
              `لا يمكن تكليف المشرف العلمي لتجاوز الحد الأقصى للطلبة المشرف عليهم بالتزامن (${activeCount}/${acadParams.maxConcurrentSupervisedStudents}).`,
              `Concurrent supervision limit reached for this faculty member (${activeCount}/${acadParams.maxConcurrentSupervisedStudents}).`
            );
          }
        }
      }
    }

    const nowIso = new Date().toISOString();
    const cleanRef = params.decreeRef?.trim() || 'Decree-501-Thesis-Proposal';

    this.db.transaction(() => {
      if (existing) {
        this.db
          .prepare(
            `UPDATE theses
             SET title_ar = ?, title_en = ?, decree_ref = COALESCE(?, decree_ref),
                 proposal_approved_at = CASE WHEN ? = 1 THEN COALESCE(proposal_approved_at, ?) ELSE proposal_approved_at END
             WHERE id = ?`
          )
          .run(
            cleanTitleAr,
            cleanTitleEn,
            params.decreeRef?.trim() || null,
            params.approveProposal ? 1 : 0,
            nowIso,
            thesisId
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO theses (id, student_id, title_ar, title_en, proposal_approved_at, decree_ref)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(
            thesisId,
            params.studentId,
            cleanTitleAr,
            cleanTitleEn,
            params.approveProposal ? nowIso : null,
            cleanRef
          );
      }

      if (params.supervisorUserId) {
        const currentPrimary = this.db
          .prepare(
            "SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND role_type = 'PRIMARY'"
          )
          .get(thesisId) as { id: string } | undefined;
        if (currentPrimary) {
          this.db
            .prepare('UPDATE supervisor_assignments SET supervisor_user_id = ? WHERE id = ?')
            .run(params.supervisorUserId, currentPrimary.id);
        } else {
          this.db
            .prepare(
              "INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, 'PRIMARY')"
            )
            .run(`sup-${crypto.randomUUID().slice(0, 8)}`, thesisId, params.supervisorUserId);
        }
        const hasPrimaryScope = this.db
          .prepare(
            "SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'THESIS' AND target_id = ?"
          )
          .get(params.supervisorUserId, thesisId);
        if (!hasPrimaryScope) {
          this.db
            .prepare(
              "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'THESIS', ?)"
            )
            .run(`scope-${crypto.randomUUID().slice(0, 8)}`, params.supervisorUserId, thesisId);
        }
      }

      if (params.coSupervisorUserId) {
        const currentCo = this.db
          .prepare(
            "SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND role_type = 'CO_SUPERVISOR'"
          )
          .get(thesisId) as { id: string } | undefined;
        if (currentCo) {
          this.db
            .prepare('UPDATE supervisor_assignments SET supervisor_user_id = ? WHERE id = ?')
            .run(params.coSupervisorUserId, currentCo.id);
        } else {
          this.db
            .prepare(
              "INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, 'CO_SUPERVISOR')"
            )
            .run(`sup-${crypto.randomUUID().slice(0, 8)}`, thesisId, params.coSupervisorUserId);
        }
        const hasCoScope = this.db
          .prepare(
            "SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'THESIS' AND target_id = ?"
          )
          .get(params.coSupervisorUserId, thesisId);
        if (!hasCoScope) {
          this.db
            .prepare(
              "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'THESIS', ?)"
            )
            .run(`scope-${crypto.randomUUID().slice(0, 8)}`, params.coSupervisorUserId, thesisId);
        }
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: existing ? 'UPDATE_THESIS_PROPOSAL' : 'REGISTER_THESIS_PROPOSAL',
        entityType: 'Thesis',
        entityId: thesisId,
        oldValues: existing ? { titleAr: existing.title_ar, titleEn: existing.title_en } : null,
        newValues: {
          studentId: params.studentId,
          titleAr: cleanTitleAr,
          titleEn: cleanTitleEn,
          supervisorUserId: params.supervisorUserId ?? null,
          coSupervisorUserId: params.coSupervisorUserId ?? null,
          approveProposal: Boolean(params.approveProposal),
        },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });

      if (
        params.approveProposal &&
        student.current_state === StudentLifecycleState.THESIS_PROPOSAL_PENDING &&
        (params.actorRole === RoleCode.HEAD_OF_DEPARTMENT ||
          params.actorRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
          params.actorRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR)
      ) {
        this.lifecycle.transitionState({
          studentId: params.studentId,
          eventName: 'REGISTER_THESIS_AND_SUPERVISOR',
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          decreeRef: cleanRef,
          notes: cleanTitleAr,
          ipAddress: params.ipAddress,
        });
      }
    })();

    return { thesisId, studentId: params.studentId };
  }

  assignSupervisor(params: {
    thesisId: string;
    supervisorUserId: string;
    roleType: 'PRIMARY' | 'CO_SUPERVISOR';
    decreeRef?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare(
        `SELECT t.id, t.student_id, s.current_state
         FROM theses t
         JOIN students s ON s.id = t.student_id
         WHERE t.id = ?`
      )
      .get(params.thesisId) as
      | { id: string; student_id: string; current_state: StudentLifecycleState }
      | undefined;
    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    const supUser = this.db
      .prepare('SELECT id, full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.supervisorUserId) as
      | { id: string; full_name_ar: string; full_name_en: string }
      | undefined;
    if (!supUser) {
      throw new Decree501Error(
        404,
        'SUPERVISOR_NOT_FOUND',
        'حساب المشرف العلمي غير موجود.',
        'Supervisor account not found.'
      );
    }

    const otherRole = params.roleType === 'PRIMARY' ? 'CO_SUPERVISOR' : 'PRIMARY';
    const duplicateInOtherRole = this.db
      .prepare(
        'SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ? AND role_type = ?'
      )
      .get(params.thesisId, params.supervisorUserId, otherRole) as { id: string } | undefined;
    if (duplicateInOtherRole) {
      throw new Decree501Error(
        409,
        'DUPLICATE_SUPERVISOR',
        'هذا العضو معيّن بالفعل في دور إشرافي آخر لهذه الرسالة.',
        'This faculty member is already assigned to another supervision role on this thesis.'
      );
    }

    if (!TERMINAL_STUDENT_STATES.includes(thesis.current_state)) {
      const alreadyOnThesis = this.db
        .prepare(
          'SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ?'
        )
        .get(params.thesisId, params.supervisorUserId);
      if (!alreadyOnThesis) {
        const acadParams = getAcademicParameters(this.db);
        const activeCount = countConcurrentSupervisedStudents(
          this.db,
          params.supervisorUserId,
          params.thesisId
        );
        if (activeCount >= acadParams.maxConcurrentSupervisedStudents) {
          throw new Decree501Error(
            409,
            'SUPERVISION_CONCURRENT_LIMIT_EXCEEDED',
            `لا يمكن تكليف المشرف العلمي لتجاوز الحد الأقصى للطلبة المشرف عليهم بالتزامن (${activeCount}/${acadParams.maxConcurrentSupervisedStudents}).`,
            `Concurrent supervision limit reached for this faculty member (${activeCount}/${acadParams.maxConcurrentSupervisedStudents}).`
          );
        }
      }
    }

    const assignmentId = `sup-${crypto.randomUUID().slice(0, 8)}`;
    const cleanRef = params.decreeRef?.trim() || 'Decree-501-Supervision';

    this.db.transaction(() => {
      if (params.roleType === 'PRIMARY') {
        const existingPrimary = this.db
          .prepare(
            "SELECT id, supervisor_user_id FROM supervisor_assignments WHERE thesis_id = ? AND role_type = 'PRIMARY'"
          )
          .get(params.thesisId) as { id: string; supervisor_user_id: string } | undefined;
        if (existingPrimary) {
          this.db
            .prepare('UPDATE supervisor_assignments SET supervisor_user_id = ? WHERE id = ?')
            .run(params.supervisorUserId, existingPrimary.id);
        } else {
          this.db
            .prepare(
              'INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)'
            )
            .run(assignmentId, params.thesisId, params.supervisorUserId, 'PRIMARY');
        }
      } else {
        const existingSame = this.db
          .prepare(
            "SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ? AND role_type = 'CO_SUPERVISOR'"
          )
          .get(params.thesisId, params.supervisorUserId) as { id: string } | undefined;
        if (existingSame) {
          throw new Decree501Error(
            409,
            'ALREADY_ASSIGNED',
            'هذا المشرف المساعد معيّن بالفعل لهذه الرسالة.',
            'This co-supervisor is already assigned to the thesis.'
          );
        }
        this.db
          .prepare(
            'INSERT INTO supervisor_assignments (id, thesis_id, supervisor_user_id, role_type) VALUES (?, ?, ?, ?)'
          )
          .run(assignmentId, params.thesisId, params.supervisorUserId, 'CO_SUPERVISOR');
      }

      const hasThesisScope = this.db
        .prepare(
          "SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'THESIS' AND target_id = ?"
        )
        .get(params.supervisorUserId, params.thesisId);
      if (!hasThesisScope) {
        this.db
          .prepare(
            "INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'THESIS', ?)"
          )
          .run(`scope-${crypto.randomUUID().slice(0, 8)}`, params.supervisorUserId, params.thesisId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ASSIGN_THESIS_SUPERVISOR',
        entityType: 'Thesis',
        entityId: params.thesisId,
        newValues: {
          studentId: thesis.student_id,
          supervisorUserId: params.supervisorUserId,
          supervisorNameAr: supUser.full_name_ar,
          roleType: params.roleType,
        },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });
    })();

    return { thesisId: params.thesisId, supervisorUserId: params.supervisorUserId, roleType: params.roleType };
  }

  removeSupervisor(params: {
    thesisId: string;
    assignmentId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const existing = this.db
      .prepare('SELECT id, supervisor_user_id, role_type FROM supervisor_assignments WHERE id = ? AND thesis_id = ?')
      .get(params.assignmentId, params.thesisId) as
      | { id: string; supervisor_user_id: string; role_type: string }
      | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'SUPERVISOR_ASSIGNMENT_NOT_FOUND',
        'تكليف الإشراف المطلوب غير موجود.',
        'Supervisor assignment not found.'
      );
    }

    if (existing.role_type === 'PRIMARY') {
      throw new Decree501Error(
        409,
        'PRIMARY_SUPERVISOR_REQUIRED',
        'لا يمكن إزالة المشرف الرئيسي؛ يرجى استبداله بمشرف رئيسي آخر.',
        'Cannot remove the primary supervisor directly; replace with another primary supervisor instead.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM supervisor_assignments WHERE id = ?').run(existing.id);
      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'REMOVE_THESIS_SUPERVISOR',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: {
          assignmentId: existing.id,
          supervisorUserId: existing.supervisor_user_id,
          roleType: existing.role_type,
        },
        decreeRef: 'Decree-501-Supervision',
        ipAddress: params.ipAddress,
      });
    })();

    return { removed: true, assignmentId: existing.id };
  }

  submitPeriodicReport(params: {
    thesisId: string;
    reportTerm?: string;
    completionPct: number;
    isSatisfactory: boolean;
    remarksAr?: string;
    remarksEn?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare('SELECT id, student_id FROM theses WHERE id = ?')
      .get(params.thesisId) as { id: string; student_id: string } | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (
      !Number.isFinite(params.completionPct) ||
      params.completionPct < 0 ||
      params.completionPct > 100
    ) {
      throw new Decree501Error(
        400,
        'INVALID_COMPLETION_PCT',
        'نسبة الإنجاز يجب أن تكون بين 0 و 100.',
        'Completion percentage must be between 0 and 100.'
      );
    }

    const termService = new AcademicTermService(this.db);
    const resolvedReportTerm =
      (params.reportTerm ?? '').trim() ||
      termService.getCurrentActiveTerm()?.label_ar ||
      '';
    if (!resolvedReportTerm) {
      throw new Decree501Error(
        400,
        'TERM_REQUIRED',
        'يرجى تحديد الفصل الدراسي للتقرير الدوري أو تفعيل فصل دراسي حالي في التقويم الأكاديمي.',
        'Please specify the report term or activate a current academic term in the calendar.'
      );
    }

    termService.assertTermWindowOpen({
      termCode: resolvedReportTerm,
      windowType: 'PERIODIC_REPORT',
      targetId: thesis.student_id,
      requireCataloguedTerm: false,
    });

    const reportId = `pr-${crypto.randomUUID().slice(0, 8)}`;
    let warningsCount = 0;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO periodic_reports (id, thesis_id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          reportId,
          params.thesisId,
          resolvedReportTerm,
          Math.round(params.completionPct),
          params.isSatisfactory ? 1 : 0,
          (params.remarksAr ?? '').trim() || (params.isSatisfactory ? 'تقدم مرضٍ' : 'تقدم غير مرضٍ'),
          (params.remarksEn ?? '').trim() || (params.isSatisfactory ? 'Satisfactory progress' : 'Unsatisfactory progress')
        );

      if (!params.isSatisfactory) {
        this.db
          .prepare('UPDATE students SET academic_warnings_count = academic_warnings_count + 1 WHERE id = ?')
          .run(thesis.student_id);
      }

      const stu = this.db
        .prepare('SELECT academic_warnings_count FROM students WHERE id = ?')
        .get(thesis.student_id) as { academic_warnings_count: number };
      warningsCount = stu.academic_warnings_count;

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: params.isSatisfactory
          ? 'SUBMIT_PERIODIC_REPORT'
          : 'ACADEMIC_WARNING_FROM_PERIODIC_REPORT',
        entityType: 'PeriodicReport',
        entityId: reportId,
        newValues: {
          thesisId: params.thesisId,
          studentId: thesis.student_id,
          completionPct: Math.round(params.completionPct),
          isSatisfactory: params.isSatisfactory,
          academicWarningsCount: warningsCount,
        },
        decreeRef: 'Decree-501-Periodic-Progress',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      reportId,
      studentId: thesis.student_id,
      reportTerm: resolvedReportTerm,
      warningTriggered: !params.isSatisfactory,
      academicWarningsCount: warningsCount,
    };
  }

  recordMidtermEvaluation(params: {
    thesisId: string;
    status: Exclude<MasterMidtermEvalStatus, 'PENDING'>;
    score?: number | null;
    evaluationDate?: string;
    decreeRef: string;
    remarksAr: string;
    remarksEn?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare(
        `SELECT t.id, t.student_id, t.midterm_eval_status, s.current_state, p.degree_track
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE t.id = ?`
      )
      .get(params.thesisId) as
      | {
          id: string;
          student_id: string;
          midterm_eval_status: MasterMidtermEvalStatus;
          current_state: StudentLifecycleState;
          degree_track: DegreeTrack;
        }
      | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (TERMINAL_STUDENT_STATES.includes(thesis.current_state)) {
      throw new Decree501Error(
        423,
        'TERMINAL_STATE_LOCKED',
        'ملف الطالب في حالة نهائية مقفلة ولا يقبل تسجيل تقييم منتصف المدة.',
        'Student is in an immutable terminal state.'
      );
    }

    if (!['PASSED', 'REMEDIATION_REQUIRED', 'FAILED'].includes(params.status)) {
      throw new Decree501Error(
        400,
        'INVALID_MIDTERM_EVAL_STATUS',
        'نتيجة تقييم منتصف المدة يجب أن تكون: مجتاز، يستلزم استكمالاً، أو غير مجتاز.',
        'Mid-term evaluation status must be PASSED, REMEDIATION_REQUIRED, or FAILED.'
      );
    }

    let normalizedScore: number | null = null;
    if (params.score !== undefined && params.score !== null && String(params.score).trim() !== '') {
      const numeric = Number(params.score);
      if (!Number.isFinite(numeric) || numeric < 0 || numeric > 100) {
        throw new Decree501Error(
          400,
          'INVALID_MIDTERM_EVAL_SCORE',
          'درجة تقييم منتصف المدة يجب أن تكون بين 0 و 100.',
          'Mid-term evaluation score must be between 0 and 100.'
        );
      }
      normalizedScore = Number(numeric.toFixed(2));
    }

    const cleanDecree = params.decreeRef.trim();
    if (cleanDecree.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يجب إدخال رقم محضر / قرار لجنة تقييم منتصف المدة (3 أحرف فأكثر).',
        'A decree or committee minutes reference (3+ chars) is required.'
      );
    }

    const cleanRemarksAr = params.remarksAr.trim();
    if (cleanRemarksAr.length < 3) {
      throw new Decree501Error(
        400,
        'REMARKS_REQUIRED',
        'يجب إدخال توصيات وملاحظات تقييم منتصف المدة.',
        'Mid-term evaluation remarks are required.'
      );
    }

    const cleanRemarksEn =
      (params.remarksEn ?? '').trim() ||
      (params.status === 'PASSED'
        ? "Passed Master's mid-term research evaluation."
        : params.status === 'REMEDIATION_REQUIRED'
          ? 'Mid-term evaluation requires methodological/progress remediation before defense.'
          : 'Failed mid-term evaluation; academic warning issued.');

    const cleanDate =
      params.evaluationDate && /^\d{4}-\d{2}-\d{2}$/.test(params.evaluationDate.trim())
        ? params.evaluationDate.trim()
        : new Date().toISOString().slice(0, 10);

    let warningsCount = 0;
    const warningTriggered = params.status === 'FAILED';

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE theses
           SET midterm_eval_status = ?,
               midterm_eval_score = ?,
               midterm_eval_date = ?,
               midterm_eval_decree_ref = ?,
               midterm_eval_remarks_ar = ?,
               midterm_eval_remarks_en = ?,
               midterm_eval_by_user_id = ?
           WHERE id = ?`
        )
        .run(
          params.status,
          normalizedScore,
          cleanDate,
          cleanDecree,
          cleanRemarksAr,
          cleanRemarksEn,
          params.actorUserId,
          params.thesisId
        );

      if (warningTriggered) {
        this.db
          .prepare('UPDATE students SET academic_warnings_count = academic_warnings_count + 1 WHERE id = ?')
          .run(thesis.student_id);
      }

      const stu = this.db
        .prepare('SELECT academic_warnings_count FROM students WHERE id = ?')
        .get(thesis.student_id) as { academic_warnings_count: number };
      warningsCount = Number(stu.academic_warnings_count ?? 0);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action:
          params.status === 'FAILED'
            ? 'MASTERS_MIDTERM_EVAL_FAILED_WARNING'
            : 'RECORD_MASTERS_MIDTERM_EVALUATION',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: { midtermEvalStatus: thesis.midterm_eval_status },
        newValues: {
          studentId: thesis.student_id,
          degreeTrack: thesis.degree_track,
          midtermEvalStatus: params.status,
          midtermEvalScore: normalizedScore,
          midtermEvalDate: cleanDate,
          academicWarningsCount: warningsCount,
        },
        decreeRef: cleanDecree,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      thesisId: params.thesisId,
      studentId: thesis.student_id,
      midtermEvalStatus: params.status,
      midtermEvalScore: normalizedScore,
      midtermEvalDate: cleanDate,
      midtermEvalDecreeRef: cleanDecree,
      warningTriggered,
      academicWarningsCount: warningsCount,
    };
  }

  recordPlagiarismCheck(params: {
    thesisId: string;
    plagiarismPct: number;
    markReadyForDefense: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare('SELECT id, student_id, plagiarism_pct, is_ready_for_defense FROM theses WHERE id = ?')
      .get(params.thesisId) as
      | { id: string; student_id: string; plagiarism_pct: number | null; is_ready_for_defense: number }
      | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (
      !Number.isFinite(params.plagiarismPct) ||
      params.plagiarismPct < 0 ||
      params.plagiarismPct > 100
    ) {
      throw new Decree501Error(
        400,
        'INVALID_PLAGIARISM_PCT',
        'نسبة الاستلال العلمي يجب أن تكون بين 0% و 100%.',
        'Plagiarism percentage must be between 0% and 100%.'
      );
    }

    const maxPlagiarismPct = getAcademicParameters(this.db).maxPlagiarismPct;
    const exceededThreshold = params.plagiarismPct > maxPlagiarismPct;
    if (params.markReadyForDefense && exceededThreshold) {
      throw new Decree501Error(
        409,
        'PLAGIARISM_THRESHOLD_EXCEEDED',
        `يرفض القرار 501 تأهيل الرسالة للمناقشة لتجاوز نسبة الاستلال (${params.plagiarismPct}%) الحد الأقصى (${maxPlagiarismPct}%).`,
        `Decree 501 blocks defense readiness: plagiarism ${params.plagiarismPct}% exceeds ${maxPlagiarismPct}% limit.`
      );
    }

    const readyFlag = !exceededThreshold && params.markReadyForDefense ? 1 : 0;

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE theses SET plagiarism_pct = ?, is_ready_for_defense = ? WHERE id = ?')
        .run(Number(params.plagiarismPct.toFixed(2)), readyFlag, params.thesisId);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'RECORD_PLAGIARISM_CHECK',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: {
          plagiarismPct: thesis.plagiarism_pct,
          isReadyForDefense: thesis.is_ready_for_defense === 1,
        },
        newValues: {
          plagiarismPct: Number(params.plagiarismPct.toFixed(2)),
          isReadyForDefense: readyFlag === 1,
        },
        decreeRef: 'Decree-501-Academic-Integrity',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      thesisId: params.thesisId,
      plagiarismPct: Number(params.plagiarismPct.toFixed(2)),
      isReadyForDefense: readyFlag === 1,
      exceededThreshold,
    };
  }

  addDefenseCommitteeMember(params: {
    thesisId: string;
    userId?: string | null;
    memberNameAr: string;
    memberNameEn: string;
    affiliationAr: string;
    affiliationEn: string;
    roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
    email?: string | null;
    expiresAt?: string | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare('SELECT id FROM theses WHERE id = ?')
      .get(params.thesisId) as { id: string } | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (!params.memberNameAr.trim() || !params.memberNameEn.trim()) {
      throw new Decree501Error(
        400,
        'MEMBER_NAME_REQUIRED',
        'يجب إدخال اسم عضو اللجنة بالعربية والإنجليزية.',
        'Committee member Arabic and English names are required.'
      );
    }

    const cleanEmail = params.email ? params.email.trim().toLowerCase() : null;
    if (cleanEmail && (cleanEmail.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail))) {
      throw new Decree501Error(
        400,
        'INVALID_COMMITTEE_EMAIL',
        'البريد الإلكتروني لعضو لجنة المناقشة غير صالح.',
        'Committee member email address is invalid.'
      );
    }

    const stripLeadingAl = (word: string) =>
      word.startsWith('ال') && word.length > 3 ? word.slice(2) : word;

    const normalizeName = (raw: string) => {
      let s = raw
        .trim()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .toLowerCase();
      s = s.replace(/[.,،:;'"()\-_/]+/g, ' ').replace(/\s+/g, ' ').trim();
      for (let i = 0; i < 3; i++) {
        s = s
          .replace(/^(?:ا\s*د|د|ا|م|س|prof|dr|mr|ms|mrs|eng)(?:\s+|$)/i, '')
          .trim();
      }
      return s;
    };

    const namesEquivalent = (a: string, b: string) => {
      const na = normalizeName(a);
      const nb = normalizeName(b);
      if (!na || !nb) return false;
      if (na === nb) return true;
      const ta = na.split(' ').filter(Boolean);
      const tb = nb.split(' ').filter(Boolean);
      if (ta.length >= 2 && tb.length >= 2) {
        if (
          ta[0] === tb[0] &&
          stripLeadingAl(ta[ta.length - 1]) === stripLeadingAl(tb[tb.length - 1]) &&
          (ta.length === 2 || tb.length === 2)
        ) {
          return true;
        }
      }
      return false;
    };

    const cleanNameAr = params.memberNameAr.trim();
    const cleanNameEn = params.memberNameEn.trim();

    let resolvedMemberUserId: string | null =
      typeof params.userId === 'string' && params.userId.trim() ? params.userId.trim() : null;

    if (resolvedMemberUserId) {
      const userRow = this.db
        .prepare('SELECT id FROM users WHERE id = ?')
        .get(resolvedMemberUserId) as { id: string } | undefined;
      if (!userRow) {
        throw new Decree501Error(
          404,
          'COMMITTEE_MEMBER_USER_NOT_FOUND',
          'حساب عضو لجنة المناقشة المحدد غير موجود.',
          'Specified committee member user account was not found.'
        );
      }
    } else if (cleanEmail) {
      const byEmail = this.db
        .prepare('SELECT id FROM users WHERE LOWER(email) = ?')
        .get(cleanEmail) as { id: string } | undefined;
      if (byEmail) resolvedMemberUserId = byEmail.id;
    }

    if (!resolvedMemberUserId) {
      const candidates = this.db
        .prepare('SELECT id, full_name_ar, full_name_en FROM users WHERE COALESCE(is_active, 1) = 1')
        .all() as Array<{ id: string; full_name_ar: string; full_name_en: string }>;
      const matched = candidates.find(
        (u) =>
          namesEquivalent(u.full_name_ar, cleanNameAr) ||
          namesEquivalent(u.full_name_en, cleanNameEn)
      );
      if (matched) resolvedMemberUserId = matched.id;
    }

    // Conflict-of-Interest Guardrail 1: Thesis supervisors cannot sit as Chair / Internal / External Examiners
    const assignedSupervisors = this.db
      .prepare(
        `SELECT sa.supervisor_user_id, u.email, u.full_name_ar, u.full_name_en
         FROM supervisor_assignments sa
         JOIN users u ON u.id = sa.supervisor_user_id
         WHERE sa.thesis_id = ?`
      )
      .all(params.thesisId) as Array<{
      supervisor_user_id: string;
      email: string;
      full_name_ar: string;
      full_name_en: string;
    }>;

    const matchesThesisSupervisor = assignedSupervisors.some((sup) => {
      if (resolvedMemberUserId && sup.supervisor_user_id === resolvedMemberUserId) return true;
      if (cleanEmail && sup.email.toLowerCase() === cleanEmail) return true;
      return (
        namesEquivalent(sup.full_name_ar, cleanNameAr) ||
        namesEquivalent(sup.full_name_en, cleanNameEn)
      );
    });

    if (matchesThesisSupervisor && params.roleLabel !== 'SUPERVISOR') {
      throw new Decree501Error(
        409,
        'DEFENSE_COMMITTEE_SUPERVISOR_CONFLICT',
        'تضارب مصالح (القرار 501): لا يجوز تعيين المشرف العلمي للرسالة بصفة رئيس لجنة أو ممتحن داخلي/خارجي في مناقشة نفس الرسالة.',
        'Conflict of Interest (Decree 501): A thesis supervisor cannot be appointed as Chair, Internal Examiner, or External Examiner for the same thesis.'
      );
    }

    if (!resolvedMemberUserId && !cleanEmail) {
      throw new Decree501Error(
        400,
        'COMMITTEE_IDENTITY_REQUIRED',
        'يجب اختيار حساب عضو هيئة التدريس أو إدخال البريد الإلكتروني للعضو لضمان فحص تضارب المصالح.',
        'Either an internal faculty userId or an email address is required for defense committee members to enforce COI verification.'
      );
    }

    // Conflict-of-Interest Guardrail 2: University executive approvers (VP Academic / Grad Director) cannot serve as Chair/Examiner
    if (resolvedMemberUserId && params.roleLabel !== 'SUPERVISOR') {
      const execConflict = this.db
        .prepare(
          `SELECT role_code FROM user_roles
           WHERE user_id = ?
             AND role_code IN ('UNIVERSITY_VP_ACADEMIC', 'UNIVERSITY_GRAD_DIRECTOR')
             AND (expires_at IS NULL OR datetime(expires_at) > datetime('now'))`
        )
        .get(resolvedMemberUserId) as { role_code: string } | undefined;

      if (execConflict) {
        throw new Decree501Error(
          409,
          'DEFENSE_COMMITTEE_AUTHORITY_CONFLICT',
          'فصل السلطات التحكيمية: لا يجوز إسناد رئاسة أو عضوية تحكيم لجنة المناقشة إلى وكيل الجامعة أو مدير إدارة الدراسات العليا لتعارضها مع سلطة الاعتماد والمنح النهائي.',
          'Arbitration Separation of Powers: University VP Academic and Grad Director cannot serve as Defense Committee Chair or Examiner on theses they approve/award.'
        );
      }
    }

    const memberId = `dcm-${crypto.randomUUID().slice(0, 8)}`;
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO defense_committee_members (id, thesis_id, user_id, member_name_ar, member_name_en, affiliation_ar, affiliation_en, role_label, email, expires_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          memberId,
          params.thesisId,
          resolvedMemberUserId,
          cleanNameAr,
          cleanNameEn,
          params.affiliationAr.trim() || 'جامعة الرفاق الأهلية',
          params.affiliationEn.trim() || 'Al-Rifaq University',
          params.roleLabel,
          cleanEmail,
          params.expiresAt?.trim() || null
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'ADD_DEFENSE_COMMITTEE_MEMBER',
        entityType: 'DefenseCommitteeMember',
        entityId: memberId,
        newValues: {
          thesisId: params.thesisId,
          userId: resolvedMemberUserId,
          memberNameAr: cleanNameAr,
          roleLabel: params.roleLabel,
          expiresAt: params.expiresAt?.trim() || null,
        },
        decreeRef: 'Decree-501-Defense-Committee',
        ipAddress: params.ipAddress,
      });
    })();

    return { memberId, userId: resolvedMemberUserId };
  }

  removeDefenseCommitteeMember(params: {
    thesisId: string;
    memberId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare('SELECT id, verdict FROM theses WHERE id = ?')
      .get(params.thesisId) as { id: string; verdict: string | null } | undefined;
    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }
    if (thesis.verdict) {
      throw new Decree501Error(
        409,
        'VIVA_VERDICT_ALREADY_RECORDED',
        'لا يمكن تعديل لجنة المناقشة بعد تثبيت قرار الحكم النهائي.',
        'Cannot modify the defense committee after the viva verdict has been recorded.'
      );
    }

    const member = this.db
      .prepare('SELECT id, member_name_ar, role_label FROM defense_committee_members WHERE id = ? AND thesis_id = ?')
      .get(params.memberId, params.thesisId) as
      | { id: string; member_name_ar: string; role_label: string }
      | undefined;
    if (!member) {
      throw new Decree501Error(
        404,
        'COMMITTEE_MEMBER_NOT_FOUND',
        'عضو لجنة المناقشة غير موجود.',
        'Defense committee member not found.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM defense_committee_members WHERE id = ?').run(member.id);
      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'REMOVE_DEFENSE_COMMITTEE_MEMBER',
        entityType: 'DefenseCommitteeMember',
        entityId: member.id,
        oldValues: {
          thesisId: params.thesisId,
          memberNameAr: member.member_name_ar,
          roleLabel: member.role_label,
        },
        decreeRef: 'Decree-501-Defense-Committee',
        ipAddress: params.ipAddress,
      });
    })();

    return { removed: true, memberId: member.id };
  }

  validateDefensePreflightReadiness(thesisId: string): DefensePreflightReadinessResult {
    const row = this.db
      .prepare(
        `SELECT t.id as thesis_id, t.student_id, t.is_ready_for_defense, t.plagiarism_pct,
                t.midterm_eval_status,
                s.registration_no, s.earned_credits, s.cumulative_gpa, s.financial_hold,
                s.comprehensive_exam_passed,
                p.degree_track, p.required_credits, p.min_graduation_gpa
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE t.id = ?`
      )
      .get(thesisId) as
      | {
          thesis_id: string;
          student_id: string;
          is_ready_for_defense: number;
          plagiarism_pct: number | null;
          midterm_eval_status: MasterMidtermEvalStatus | null;
          registration_no: string;
          earned_credits: number;
          cumulative_gpa: number;
          financial_hold: number;
          comprehensive_exam_passed: number;
          degree_track: DegreeTrack;
          required_credits: number;
          min_graduation_gpa: number;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    const acadParams = getAcademicParameters(this.db);
    const maxPlagiarismPct = Number(acadParams.maxPlagiarismPct ?? 20);
    const minGradGpa = Math.max(Number(acadParams.minGraduationGpa ?? 70), Number(row.min_graduation_gpa ?? 70));
    const plagiarismPct =
      row.plagiarism_pct === null || row.plagiarism_pct === undefined ? null : Number(row.plagiarism_pct);
    const isReadyFlag = Number(row.is_ready_for_defense) === 1;
    const earnedCredits = Number(row.earned_credits ?? 0);
    const requiredCredits = Number(row.required_credits ?? 24);
    const cumulativeGpa = Number(row.cumulative_gpa ?? 0);
    const financialHold = Number(row.financial_hold) === 1;
    const comprehensiveExamPassed =
      row.degree_track !== DegreeTrack.DOCTORATE || Number(row.comprehensive_exam_passed) === 1;
    const midtermEvaluationPassed =
      row.degree_track !== DegreeTrack.HIGH_DIPLOMA_MASTERS ||
      row.midterm_eval_status === 'PASSED';

    const satisfactoryReportRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM periodic_reports
         WHERE thesis_id = ? AND is_satisfactory = 1`
      )
      .get(thesisId) as { cnt: number };
    const hasSatisfactoryPeriodicReport = Number(satisfactoryReportRow?.cnt ?? 0) > 0;

    const committeeMembers = this.db
      .prepare(
        `SELECT user_id, member_name_ar, member_name_en, role_label, email
         FROM defense_committee_members
         WHERE thesis_id = ?`
      )
      .all(thesisId) as Array<{
      user_id: string | null;
      member_name_ar: string;
      member_name_en: string;
      role_label: string;
      email: string | null;
    }>;

    const hasChair = committeeMembers.some((m) => m.role_label === 'CHAIR');
    const hasExternalExaminer = committeeMembers.some((m) => m.role_label === 'EXTERNAL_EXAMINER');

    const normalizeName = (raw: string) =>
      raw
        .trim()
        .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/ى/g, 'ي')
        .toLowerCase()
        .replace(/[.,،:;'"()\-_/]+/g, ' ')
        .replace(/\s+/g, ' ')
        .replace(/^(?:ا\s*د|د|ا|م|س|prof|dr|mr|ms|mrs|eng)(?:\s+|$)/i, '')
        .trim();

    const assignedSupervisors = this.db
      .prepare(
        `SELECT sa.supervisor_user_id, u.email, u.full_name_ar, u.full_name_en
         FROM supervisor_assignments sa
         JOIN users u ON u.id = sa.supervisor_user_id
         WHERE sa.thesis_id = ?`
      )
      .all(thesisId) as Array<{
      supervisor_user_id: string;
      email: string;
      full_name_ar: string;
      full_name_en: string;
    }>;

    const hasSupervisorConflict = committeeMembers.some((m) => {
      if (m.role_label === 'SUPERVISOR') return false;
      const cleanEmail = m.email ? m.email.trim().toLowerCase() : '';
      const mNameAr = normalizeName(m.member_name_ar || '');
      const mNameEn = normalizeName(m.member_name_en || '');
      return assignedSupervisors.some((sup) => {
        if (m.user_id && sup.supervisor_user_id === m.user_id) return true;
        if (cleanEmail && sup.email.trim().toLowerCase() === cleanEmail) return true;
        return (
          (Boolean(mNameAr) && normalizeName(sup.full_name_ar) === mNameAr) ||
          (Boolean(mNameEn) && normalizeName(sup.full_name_en) === mNameEn)
        );
      });
    });

    const blockers: DefensePreflightReadinessResult['blockers'] = [];
    if (!midtermEvaluationPassed) {
      blockers.push({
        code: 'MASTERS_MIDTERM_EVAL_REQUIRED',
        messageAr:
          'يشترط القرار 501 اجتياز تقييم منتصف المدة لرسالة الماجستير كشرط أساسي قبل التقدم للمناقشة.',
        messageEn:
          "Decree 501 requires passing the mandatory Master's Mid-Term Research Evaluation before Viva defense.",
      });
    }
    if (!hasSatisfactoryPeriodicReport) {
      blockers.push({
        code: 'PERIODIC_REPORT_REQUIRED',
        messageAr: 'يشترط توثيق تقرير متابعة دوري مرضٍ واحد على الأقل قبل المناقشة.',
        messageEn: 'At least one satisfactory periodic progress report is required before defense.',
      });
    }
    if (!isReadyFlag || plagiarismPct === null || plagiarismPct > maxPlagiarismPct) {
      blockers.push({
        code: 'PLAGIARISM_OR_READINESS_FAILED',
        messageAr: `يجب توثيق اجتياز الاستلال العلمي (≤ ${maxPlagiarismPct}%) وتأهيل الرسالة للمناقشة.`,
        messageEn: `Plagiarism clearance (<= ${maxPlagiarismPct}%) and defense readiness sign-off are required.`,
      });
    }
    if (committeeMembers.length < 2 || !hasChair || !hasExternalExaminer) {
      blockers.push({
        code: 'VIVA_COMMITTEE_INCOMPLETE',
        messageAr: 'يشترط تشكيل لجنة المناقشة بحد أدنى (رئيس لجنة + ممتحن خارجي).',
        messageEn: 'Defense committee must include at least a Chair and an External Examiner.',
      });
    }
    if (hasSupervisorConflict) {
      blockers.push({
        code: 'DEFENSE_COMMITTEE_SUPERVISOR_CONFLICT',
        messageAr: 'تضارب مصالح: المشرف العلمي مسجل كرئيس أو ممتحن ضمن لجنة المناقشة.',
        messageEn: 'Conflict of interest: Thesis supervisor overlaps with Chair/Examiner committee roster.',
      });
    }
    if (earnedCredits < requiredCredits) {
      blockers.push({
        code: 'INSUFFICIENT_CREDITS',
        messageAr: `الوحدات المنجزة (${earnedCredits}) أقل من متطلب البرنامج (${requiredCredits}).`,
        messageEn: `Earned credits (${earnedCredits}) are below program requirement (${requiredCredits}).`,
      });
    }
    if (cumulativeGpa < minGradGpa) {
      blockers.push({
        code: 'CUMULATIVE_GPA_BELOW_THRESHOLD',
        messageAr: `المعدل التراكمي (${cumulativeGpa.toFixed(2)}%) أقل من الحد الأدنى للتخرج (${minGradGpa}%).`,
        messageEn: `Cumulative GPA (${cumulativeGpa.toFixed(2)}%) is below graduation minimum (${minGradGpa}%).`,
      });
    }
    if (financialHold) {
      blockers.push({
        code: 'FINANCIAL_HOLD_ACTIVE',
        messageAr: 'يوجد حجز مالي نشط على ملف الطالب.',
        messageEn: 'Student has an active financial hold.',
      });
    }
    if (!comprehensiveExamPassed) {
      blockers.push({
        code: 'COMPREHENSIVE_EXAM_NOT_PASSED',
        messageAr: 'يشترط اجتياز الامتحان الشامل لبرنامج الدكتوراه قبل المناقشة.',
        messageEn: 'Ph.D. Comprehensive Exam must be passed before Viva scheduling.',
      });
    }

    const missingMandatoryCourses = getMissingMandatoryStudyPlanCourses(this.db, row.student_id);
    if (missingMandatoryCourses.length > 0) {
      const codesList = missingMandatoryCourses.map((c) => c.courseCode).join(', ');
      blockers.push({
        code: 'MANDATORY_STUDY_PLAN_INCOMPLETE',
        messageAr: `لم يُستوفَ اجتياز كافة المقررات الإجبارية في الخطة الدراسية (${codesList}).`,
        messageEn: `Mandatory study plan courses not yet passed (${codesList}).`,
      });
    }

    return {
      thesisId: row.thesis_id,
      studentId: row.student_id,
      registrationNo: row.registration_no,
      degreeTrack: row.degree_track,
      isReady: blockers.length === 0,
      blockers,
      metrics: {
        plagiarismPct,
        maxPlagiarismPct,
        isReadyFlag,
        committeeMembersCount: committeeMembers.length,
        hasChair,
        hasExternalExaminer,
        earnedCredits,
        requiredCredits,
        cumulativeGpa,
        minGraduationGpa: minGradGpa,
        financialHold,
        comprehensiveExamPassed,
        midtermEvaluationPassed,
        hasSatisfactoryPeriodicReport,
        hasSupervisorConflict,
        missingMandatoryCoursesCount: missingMandatoryCourses.length,
        missingMandatoryCourseCodes: missingMandatoryCourses.map((c) => c.courseCode),
      },
    };
  }

  scheduleVivaDefense(params: {
    thesisId: string;
    defenseDate: string;
    defenseVenue: string;
    decreeRef: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare(
        `SELECT t.id, t.student_id, t.is_ready_for_defense, t.plagiarism_pct,
                t.defense_date, t.defense_venue, t.midterm_eval_status, p.degree_track
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE t.id = ?`
      )
      .get(params.thesisId) as
      | {
          id: string;
          student_id: string;
          is_ready_for_defense: number;
          plagiarism_pct: number | null;
          defense_date: string | null;
          defense_venue: string | null;
          midterm_eval_status: MasterMidtermEvalStatus | null;
          degree_track: DegreeTrack;
        }
      | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (
      thesis.degree_track === DegreeTrack.HIGH_DIPLOMA_MASTERS &&
      thesis.midterm_eval_status !== 'PASSED'
    ) {
      throw new Decree501Error(
        409,
        'MASTERS_MIDTERM_EVAL_REQUIRED',
        'يشترط القرار 501 اجتياز تقييم منتصف المدة لرسالة الماجستير كشرط أساسي قبل جدولة المناقشة (الفايفا).',
        "Decree 501 requires passing the mandatory Master's Mid-Term Research Evaluation before scheduling the Viva."
      );
    }

    const satReport = this.db
      .prepare('SELECT COUNT(*) as cnt FROM periodic_reports WHERE thesis_id = ? AND is_satisfactory = 1')
      .get(params.thesisId) as { cnt: number };
    if (Number(satReport?.cnt ?? 0) === 0) {
      throw new Decree501Error(
        409,
        'PERIODIC_REPORT_REQUIRED',
        'يشترط توثيق تقرير متابعة دوري مرضٍ واحد على الأقل قبل جدولة المناقشة.',
        'At least one satisfactory periodic progress report is required before scheduling the Viva.'
      );
    }

    const maxPlagiarismPct = getAcademicParameters(this.db).maxPlagiarismPct;
    if (thesis.is_ready_for_defense !== 1 || (thesis.plagiarism_pct !== null && thesis.plagiarism_pct > maxPlagiarismPct)) {
      throw new Decree501Error(
        409,
        'THESIS_NOT_READY_FOR_VIVA',
        `يجب توثيق اجتياز فحص الاستلال العلمي (≤ ${maxPlagiarismPct}%) وتأهيل الرسالة قبل تحديد موعد المناقشة (الفايفا).`,
        `Plagiarism audit (<= ${maxPlagiarismPct}%) and defense readiness sign-off are required before scheduling the Viva.`
      );
    }

    const missingMandatory = getMissingMandatoryStudyPlanCourses(this.db, thesis.student_id);
    if (missingMandatory.length > 0) {
      const codes = missingMandatory.map((c) => c.courseCode).join(', ');
      throw new Decree501Error(
        409,
        'MANDATORY_STUDY_PLAN_INCOMPLETE',
        `لا يمكن جدولة المناقشة قبل اجتياز جميع المقررات الإجبارية في الخطة الدراسية (${codes}).`,
        `Mandatory program study plan courses must be passed before scheduling the Viva (${codes}).`
      );
    }

    const members = this.db
      .prepare('SELECT role_label FROM defense_committee_members WHERE thesis_id = ?')
      .all(params.thesisId) as { role_label: string }[];
    const hasChair = members.some((m) => m.role_label === 'CHAIR');
    const hasExternal = members.some((m) => m.role_label === 'EXTERNAL_EXAMINER');
    if (members.length < 2 || !hasChair || !hasExternal) {
      throw new Decree501Error(
        409,
        'VIVA_COMMITTEE_INCOMPLETE',
        'يشترط القرار 501 تشكيل لجنة المناقشة بحد أدنى (رئيس لجنة + ممتحن خارجي) قبل جدولة الفايفا.',
        'Decree 501 requires at least a Committee Chair and an External Examiner on the Viva committee before scheduling.'
      );
    }

    const cleanDate = params.defenseDate.trim();
    const cleanVenue = params.defenseVenue.trim();
    const cleanRef = params.decreeRef.trim();
    if (!cleanDate || cleanVenue.length < 3 || cleanRef.length < 3) {
      throw new Decree501Error(
        400,
        'INVALID_VIVA_DETAILS',
        'يرجى إدخال تاريخ المناقشة، القاعة/المكان، ورقم قرار التشكيل والجدولة.',
        'Defense date, venue/hall, and decree reference are required.'
      );
    }

    new AcademicTermService(this.db).assertTermWindowOpen({
      windowType: 'DEFENSE_SCHEDULE',
      targetId: thesis.student_id,
      requireCataloguedTerm: false,
    });

    const student = this.db
      .prepare('SELECT current_state FROM students WHERE id = ?')
      .get(thesis.student_id) as { current_state: StudentLifecycleState };

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE theses SET defense_date = ?, defense_venue = ?, decree_ref = ? WHERE id = ?')
        .run(cleanDate, cleanVenue, cleanRef, params.thesisId);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'SCHEDULE_VIVA_DEFENSE',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: {
          defenseDate: thesis.defense_date,
          defenseVenue: thesis.defense_venue,
        },
        newValues: {
          studentId: thesis.student_id,
          defenseDate: cleanDate,
          defenseVenue: cleanVenue,
        },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });

      if (
        [
          StudentLifecycleState.ACTIVE_RESEARCH,
          StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
          StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
        ].includes(student.current_state)
      ) {
        this.lifecycle.transitionState({
          studentId: thesis.student_id,
          eventName: 'SCHEDULE_DEFENSE',
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          decreeRef: cleanRef,
          notes: `Viva scheduled: ${cleanDate} @ ${cleanVenue}`,
          ipAddress: params.ipAddress,
        });
      }
    })();

    return {
      thesisId: params.thesisId,
      defenseDate: cleanDate,
      defenseVenue: cleanVenue,
      decreeRef: cleanRef,
    };
  }

  recordDefenseVerdict(params: {
    thesisId: string;
    verdict: DefenseVerdict;
    defenseDate?: string;
    defenseNotes?: string;
    decreeRef: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare('SELECT id, student_id, verdict FROM theses WHERE id = ?')
      .get(params.thesisId) as { id: string; student_id: string; verdict: string | null } | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (!params.decreeRef || params.decreeRef.trim().length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يجب إدخال رقم محضر / قرار لجنة المناقشة.',
        'A valid decreeRef is required to record defense verdict.'
      );
    }

    const supConflict = this.db
      .prepare('SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ?')
      .get(params.thesisId, params.actorUserId) as { id: string } | undefined;
    if (supConflict) {
      throw new Decree501Error(
        403,
        'SEGREGATION_OF_DUTIES_VIOLATION',
        'تضارب مصالح (SoD): لا يجوز للمشرف العلمي على الرسالة تسجيل قرار لجنة المناقشة والحكم لنفس الطالب.',
        'Segregation of Duties (SoD): A thesis supervisor cannot record the final defense verdict for their own supervised thesis.'
      );
    }

    const cleanDate = params.defenseDate?.trim() || new Date().toISOString().slice(0, 10);
    const cleanRef = params.decreeRef.trim();
    const cleanNotes = params.defenseNotes?.trim() || null;

    this.db.transaction(() => {
      this.db
        .prepare(
          'UPDATE theses SET verdict = ?, defense_date = ?, defense_notes = COALESCE(?, defense_notes), decree_ref = ? WHERE id = ?'
        )
        .run(params.verdict, cleanDate, cleanNotes, cleanRef, params.thesisId);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'RECORD_DEFENSE_VERDICT',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: { verdict: thesis.verdict },
        newValues: { verdict: params.verdict, defenseDate: cleanDate, defenseNotes: cleanNotes },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });

      const student = this.db
        .prepare('SELECT current_state FROM students WHERE id = ?')
        .get(thesis.student_id) as { current_state: StudentLifecycleState };

      if (student.current_state === StudentLifecycleState.DEFENSE_SCHEDULED) {
        if (params.verdict === DefenseVerdict.APPROVED_MINOR_REVISIONS) {
          this.lifecycle.transitionState({
            studentId: thesis.student_id,
            eventName: 'RECORD_MINOR_REVISIONS',
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            decreeRef: cleanRef,
            notes: cleanNotes || 'Defense Committee Verdict: Minor Revisions',
            ipAddress: params.ipAddress,
          });
        } else if (params.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS) {
          this.lifecycle.transitionState({
            studentId: thesis.student_id,
            eventName: 'RECORD_MAJOR_REVISIONS',
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            decreeRef: cleanRef,
            notes: cleanNotes || 'Defense Committee Verdict: Major Revisions',
            ipAddress: params.ipAddress,
          });
        } else if (params.verdict === DefenseVerdict.REJECTED_PLAGIARISM) {
          this.lifecycle.transitionState({
            studentId: thesis.student_id,
            eventName: 'TRIGGER_PLAGIARISM_DISMISSAL',
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            decreeRef: cleanRef,
            notes: cleanNotes || 'Defense Committee Verdict: Rejected for Plagiarism',
            ipAddress: params.ipAddress,
          });
        }
      }
    })();

    return { thesisId: params.thesisId, verdict: params.verdict, defenseDate: cleanDate };
  }

  certifyRevisionsCompletion(params: {
    thesisId: string;
    decreeRef: string;
    notes?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const thesis = this.db
      .prepare(
        `SELECT t.id, t.student_id, t.verdict, t.revisions_completed_at, s.current_state
         FROM theses t
         JOIN students s ON s.id = t.student_id
         WHERE t.id = ?`
      )
      .get(params.thesisId) as
      | {
          id: string;
          student_id: string;
          verdict: string | null;
          revisions_completed_at: string | null;
          current_state: StudentLifecycleState;
        }
      | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    if (thesis.revisions_completed_at) {
      throw new Decree501Error(
        409,
        'REVISIONS_ALREADY_CERTIFIED',
        'تم اعتماد استكمال تعديلات ما بعد المناقشة مسبقاً لهذا الملف.',
        'Post-defense thesis revisions have already been certified complete.'
      );
    }

    const isMajor =
      thesis.verdict === 'RESUBMIT_MAJOR_REVISIONS' ||
      thesis.current_state === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS;
    const isMinor =
      thesis.verdict === 'APPROVED_MINOR_REVISIONS' ||
      thesis.current_state === StudentLifecycleState.DEFENSE_MINOR_REVISIONS;

    if (!isMajor && !isMinor) {
      throw new Decree501Error(
        409,
        'REVISIONS_NOT_PENDING',
        'الرسالة ليست في مرحلة انتظار استكمال تعديلات ما بعد المناقشة.',
        'Thesis is not currently awaiting post-defense revisions.'
      );
    }

    if (isMajor) {
      if (params.actorRole !== RoleCode.DEFENSE_COMMITTEE) {
        throw new Decree501Error(
          403,
          'MAJOR_REVISIONS_DEFENSE_ONLY',
          'فصل السلطات (القرار 501): اعتماد استكمال التعديلات الجوهرية وإعادة المناقشة محصور بلجنة المناقشة والحكم فقط.',
          'Segregation of Duties (Decree 501): Certifying completion of Major Revisions is restricted strictly to the Defense Committee.'
        );
      }
      const isThesisSupervisor = this.db
        .prepare(
          'SELECT id FROM supervisor_assignments WHERE thesis_id = ? AND supervisor_user_id = ?'
        )
        .get(params.thesisId, params.actorUserId);
      if (isThesisSupervisor) {
        throw new Decree501Error(
          409,
          'DEFENSE_COMMITTEE_SUPERVISOR_CONFLICT',
          'تضارب مصالح: لا يجوز للمشرف العلمي اعتماد استكمال التعديلات الجوهرية للرسالة التي يشرف عليها.',
          'Conflict of Interest: A thesis supervisor cannot certify major revisions for their own supervised thesis.'
        );
      }
    }

    const cleanRef = params.decreeRef.trim();
    if (cleanRef.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يرجى إدخال مرجع محضر استكمال التعديلات.',
        'A decree or sign-off reference is required to certify revision completion.'
      );
    }

    const completedAt = new Date().toISOString();
    const cleanNotes = params.notes?.trim() || null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE theses
           SET revisions_completed_at = ?, revisions_decree_ref = ?,
               defense_notes = COALESCE(?, defense_notes)
           WHERE id = ?`
        )
        .run(completedAt, cleanRef, cleanNotes, params.thesisId);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CERTIFY_THESIS_REVISIONS',
        entityType: 'Thesis',
        entityId: params.thesisId,
        oldValues: { revisionsCompletedAt: thesis.revisions_completed_at },
        newValues: {
          studentId: thesis.student_id,
          revisionsCompletedAt: completedAt,
          notes: cleanNotes,
        },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      thesisId: params.thesisId,
      revisionsCompletedAt: completedAt,
      revisionsDecreeRef: cleanRef,
    };
  }
}
