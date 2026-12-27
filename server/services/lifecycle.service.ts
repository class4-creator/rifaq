import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { DegreeTrack, RoleCode, StudentLifecycleState } from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { AcademicTermService } from './academic-terms.service';
import { Decree501Error } from './decree501.service';
import { enqueueGraduationReadinessNotificationIfEligible } from './notification.service';
import { evaluateGraduationDocumentEligibility } from './reports.service';
import { getMissingMandatoryStudyPlanCourses } from './study-plan.service';

export const TERMINAL_STATES = new Set<StudentLifecycleState>([
  StudentLifecycleState.GRADUATED,
  StudentLifecycleState.DISMISSED_ACADEMIC,
  StudentLifecycleState.DISMISSED_PLAGIARISM,
  StudentLifecycleState.WITHDRAWN,
]);

export interface TransitionRule {
  eventName: string;
  labelAr: string;
  labelEn: string;
  fromStates: StudentLifecycleState[];
  nextState: StudentLifecycleState;
  allowedRoles: RoleCode[];
}

export const LIFECYCLE_TRANSITIONS: TransitionRule[] = [
  {
    eventName: 'APPROVE_ADMISSION',
    labelAr: 'اعتماد القبول المبدئي',
    labelEn: 'Approve Provisional Admission',
    fromStates: [StudentLifecycleState.APPLICANT],
    nextState: StudentLifecycleState.ADMITTED_PROVISIONAL,
    allowedRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'ENROLL_REMEDIAL',
    labelAr: 'التقييد بالمقررات الاستدراكية',
    labelEn: 'Enroll in Remedial Courses',
    fromStates: [StudentLifecycleState.ADMITTED_PROVISIONAL],
    nextState: StudentLifecycleState.ENROLLED_REMEDIAL,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'ACTIVATE_COURSEWORK',
    labelAr: 'الانتظام في مقررات التخصص',
    labelEn: 'Activate Core Coursework',
    fromStates: [
      StudentLifecycleState.ADMITTED_PROVISIONAL,
      StudentLifecycleState.ENROLLED_REMEDIAL,
    ],
    nextState: StudentLifecycleState.ACTIVE_COURSEWORK,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'ADVANCE_TO_COMPREHENSIVE_EXAM',
    labelAr: 'الإحالة للامتحان الشامل (دكتوراه)',
    labelEn: 'Advance to Comprehensive Exam (PhD)',
    fromStates: [StudentLifecycleState.ACTIVE_COURSEWORK],
    nextState: StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'ADVANCE_TO_THESIS_PROPOSAL',
    labelAr: 'الترشيح لتسجيل عنوان الرسالة',
    labelEn: 'Advance to Thesis Proposal',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
    ],
    nextState: StudentLifecycleState.THESIS_PROPOSAL_PENDING,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'REGISTER_THESIS_AND_SUPERVISOR',
    labelAr: 'اعتماد عنوان الرسالة والمشرف',
    labelEn: 'Register Thesis & Supervisor',
    fromStates: [StudentLifecycleState.THESIS_PROPOSAL_PENDING],
    nextState: StudentLifecycleState.ACTIVE_RESEARCH,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
  {
    eventName: 'SCHEDULE_DEFENSE',
    labelAr: 'تحديد موعد المناقشة وتشكيل اللجنة',
    labelEn: 'Schedule Defense & Committee',
    fromStates: [
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.DEFENSE_SCHEDULED,
    allowedRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'RECORD_MINOR_REVISIONS',
    labelAr: 'إقرار تعديلات طفيفة (3 أشهر)',
    labelEn: 'Record Minor Revisions (3 Months)',
    fromStates: [StudentLifecycleState.DEFENSE_SCHEDULED],
    nextState: StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
    allowedRoles: [RoleCode.DEFENSE_COMMITTEE],
  },
  {
    eventName: 'RECORD_MAJOR_REVISIONS',
    labelAr: 'إقرار تعديلات جوهرية وإعادة مناقشة',
    labelEn: 'Record Major Revisions (Re-Defense)',
    fromStates: [StudentLifecycleState.DEFENSE_SCHEDULED],
    nextState: StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    allowedRoles: [RoleCode.DEFENSE_COMMITTEE],
  },
  {
    eventName: 'AWARD_DEGREE',
    labelAr: 'منح الدرجة العلمية (تخرج نهائي)',
    labelEn: 'Award Degree (Graduated)',
    fromStates: [
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.GRADUATED,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC],
  },
  {
    eventName: 'APPROVE_SUSPENSION',
    labelAr: 'الموافقة على إيقاف قيد فصلي',
    labelEn: 'Approve Semester Suspension',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
    ],
    nextState: StudentLifecycleState.SUSPENDED,
    allowedRoles: [RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'RESUME_FROM_SUSPENSION',
    labelAr: 'استئناف القيد بعد الإيقاف',
    labelEn: 'Resume Study After Suspension',
    fromStates: [StudentLifecycleState.SUSPENDED, StudentLifecycleState.INTERRUPTED],
    nextState: StudentLifecycleState.ACTIVE_COURSEWORK,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
  },
  {
    eventName: 'MARK_INTERRUPTED',
    labelAr: 'تسجيل انقطاع عن الدراسة',
    labelEn: 'Mark Interrupted',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
    ],
    nextState: StudentLifecycleState.INTERRUPTED,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.HEAD_OF_DEPARTMENT],
  },
  {
    eventName: 'TRIGGER_ACADEMIC_DISMISSAL',
    labelAr: 'قرار فصل أكاديمي نهائي',
    labelEn: 'Trigger Academic Dismissal',
    fromStates: [
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
      StudentLifecycleState.THESIS_PROPOSAL_PENDING,
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.SUSPENDED,
      StudentLifecycleState.INTERRUPTED,
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ],
    nextState: StudentLifecycleState.DISMISSED_ACADEMIC,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC],
  },
  {
    eventName: 'TRIGGER_PLAGIARISM_DISMISSAL',
    labelAr: 'فصل نهائي للإخلال بالأمانة العلمية',
    labelEn: 'Dismiss for Plagiarism',
    fromStates: [
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.DEFENSE_SCHEDULED,
    ],
    nextState: StudentLifecycleState.DISMISSED_PLAGIARISM,
    allowedRoles: [RoleCode.UNIVERSITY_VP_ACADEMIC, RoleCode.DEFENSE_COMMITTEE],
  },
  {
    eventName: 'WITHDRAW',
    labelAr: 'سحب الملف نهائياً',
    labelEn: 'Permanent Withdrawal',
    fromStates: [
      StudentLifecycleState.APPLICANT,
      StudentLifecycleState.ADMITTED_PROVISIONAL,
      StudentLifecycleState.ENROLLED_REMEDIAL,
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.SUSPENDED,
    ],
    nextState: StudentLifecycleState.WITHDRAWN,
    allowedRoles: [RoleCode.GRAD_REGISTRAR, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  },
];

export class StudentLifecycleService {
  constructor(private readonly db: Database.Database) {}

  transitionState(params: {
    studentId: string;
    eventName: string;
    actorUserId: string;
    actorRole: RoleCode;
    decreeRef?: string;
    notes?: string;
    ipAddress?: string;
  }) {
    const student = this.db
      .prepare(
        `SELECT s.*, p.degree_track, p.required_credits, p.min_graduation_gpa, p.max_suspension_terms
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          current_state: StudentLifecycleState;
          cumulative_gpa: number;
          earned_credits: number;
          used_suspension_terms: number;
          consecutive_interrupted: number;
          comprehensive_exam_passed: number;
          financial_hold: number;
          degree_track: DegreeTrack;
          required_credits: number;
          min_graduation_gpa: number;
          max_suspension_terms: number;
        }
      | undefined;

    if (!student) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (TERMINAL_STATES.has(student.current_state)) {
      throw new Decree501Error(
        423,
        'TERMINAL_STATE_LOCKED',
        `ملف الطالب في حالة نهائية مقفلة (${student.current_state}) ولا يقبل أي انتقالات جديدة.`,
        `Student is in immutable terminal state (${student.current_state}). HTTP 423 Locked.`
      );
    }

    const rule = LIFECYCLE_TRANSITIONS.find((t) => t.eventName === params.eventName);
    if (!rule) {
      throw new Decree501Error(400, 'UNKNOWN_EVENT', 'حدث انتقال غير معروف.', 'Unknown transition event.');
    }

    if (!rule.allowedRoles.includes(params.actorRole)) {
      throw new Decree501Error(
        403,
        'ROLE_NOT_ALLOWED_FOR_TRANSITION',
        `الدور (${params.actorRole}) غير مخوّل لتنفيذ انتقال (${params.eventName}).`,
        `Role ${params.actorRole} is not permitted to trigger ${params.eventName}.`
      );
    }

    if (!rule.fromStates.includes(student.current_state)) {
      throw new Decree501Error(
        409,
        'INVALID_STATE_TRANSITION',
        `لا يجوز الانتقال عبر (${params.eventName}) من الحالة الحالية (${student.current_state}).`,
        `Illegal transition ${params.eventName} from state ${student.current_state}.`
      );
    }

    if (
      params.eventName === 'TRIGGER_PLAGIARISM_DISMISSAL' &&
      params.actorRole === RoleCode.DEFENSE_COMMITTEE &&
      student.current_state !== StudentLifecycleState.DEFENSE_SCHEDULED
    ) {
      throw new Decree501Error(
        403,
        'ROLE_NOT_ALLOWED_FOR_TRANSITION',
        'يجوز للجنة المناقشة والحكم تنفيذ الفصل بسبب الاستلال فقط أثناء مرحلة المناقشة المجدولة (DEFENSE_SCHEDULED).',
        'Defense Committee can only trigger plagiarism dismissal while the student is in DEFENSE_SCHEDULED.'
      );
    }

    // Statutory Decree 501 Guard Validators
    if (params.eventName === 'ACTIVATE_COURSEWORK') {
      if (student.financial_hold === 1) {
        throw new Decree501Error(
          409,
          'FINANCIAL_HOLD_ACTIVE',
          'لا يمكن تفعيل القيد في مقررات التخصص لوجود حجز مالي.',
          'Cannot activate coursework while financialHold is active.'
        );
      }
      const unpassedRemedial = this.db
        .prepare(
          `SELECT COUNT(*) as cnt
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           LEFT JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.student_id = ? AND c.is_remedial = 1 AND COALESCE(g.is_passed, 0) = 0`
        )
        .get(params.studentId) as { cnt: number };
      if (unpassedRemedial.cnt > 0) {
        throw new Decree501Error(
          409,
          'UNPASSED_REMEDIAL_COURSES',
          'يشترط القرار 501 اجتياز كافة المقررات الاستدراكية قبل الانتظام في مقررات التخصص.',
          'All remedial courses must be passed before activating core coursework.'
        );
      }
    }

    if (params.eventName === 'ADVANCE_TO_COMPREHENSIVE_EXAM') {
      if (student.degree_track !== DegreeTrack.DOCTORATE) {
        throw new Decree501Error(
          409,
          'DOCTORATE_ONLY_GATE',
          'الامتحان الشامل مقتصر على مسار الإجازة الدقيقة (الدكتوراه) فقط.',
          'Comprehensive exam applies strictly to Doctorate track.'
        );
      }
      if (student.earned_credits < student.required_credits) {
        throw new Decree501Error(
          409,
          'INSUFFICIENT_CREDITS',
          `الوحدات المنجزة (${student.earned_credits}) أقل من المطلوب (${student.required_credits}).`,
          `Earned credits (${student.earned_credits}) below required (${student.required_credits}).`
        );
      }
    }

    if (params.eventName === 'ADVANCE_TO_THESIS_PROPOSAL') {
      if (student.earned_credits < student.required_credits) {
        throw new Decree501Error(
          409,
          'INSUFFICIENT_CREDITS',
          `يشترط إنجاز (${student.required_credits}) وحدة دراسية قبل تسجيل عنوان الرسالة.`,
          `Requires ${student.required_credits} earned credits before thesis proposal.`
        );
      }
      if (student.cumulative_gpa < student.min_graduation_gpa) {
        throw new Decree501Error(
          409,
          'GPA_BELOW_THRESHOLD',
          `المعدل التراكمي (${student.cumulative_gpa}%) أقل من الحد الأدنى اللائحي (${student.min_graduation_gpa}%).`,
          `Cumulative GPA (${student.cumulative_gpa}%) is below minimum (${student.min_graduation_gpa}%).`
        );
      }
      if (student.degree_track === DegreeTrack.DOCTORATE && student.comprehensive_exam_passed !== 1) {
        throw new Decree501Error(
          409,
          'COMPREHENSIVE_EXAM_REQUIRED',
          'بوابة الدكتوراه: لا يجوز الانتقال لتسجيل عنوان الأطروحة قبل اجتياز الامتحان الشامل.',
          'Doctorate Gate: Comprehensive Exam must be passed before advancing to THESIS_PROPOSAL_PENDING.'
        );
      }
    }

    if (
      params.eventName === 'ADVANCE_TO_THESIS_PROPOSAL' ||
      params.eventName === 'AWARD_DEGREE'
    ) {
      const barredCourse = this.db
        .prepare(
          `SELECT c.code, ce.absence_percentage
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           WHERE ce.student_id = ?
             AND c.is_remedial = 0
             AND ce.is_barred_from_exam = 1
             AND ce.has_approved_excuse = 0
           ORDER BY ce.absence_percentage DESC
           LIMIT 1`
        )
        .get(params.studentId) as { code: string; absence_percentage: number } | undefined;

      if (barredCourse) {
        throw new Decree501Error(
          409,
          'ATTENDANCE_BARRING_ACTIVE',
          `لا يمكن إتمام الانتقال لوجود حرمان نشط من الامتحان بسبب الغياب في المقرر (${barredCourse.code}: ${barredCourse.absence_percentage}%).`,
          `Cannot complete transition while exam barring due to absence is active in ${barredCourse.code} (${barredCourse.absence_percentage}%).`
        );
      }
    }

    if (
      params.eventName === 'ADVANCE_TO_COMPREHENSIVE_EXAM' ||
      params.eventName === 'ADVANCE_TO_THESIS_PROPOSAL' ||
      params.eventName === 'AWARD_DEGREE'
    ) {
      const missingMandatory = getMissingMandatoryStudyPlanCourses(this.db, params.studentId);
      if (missingMandatory.length > 0) {
        const codes = missingMandatory.map((c) => c.courseCode).join(', ');
        throw new Decree501Error(
          409,
          'MANDATORY_STUDY_PLAN_INCOMPLETE',
          `يتعذر تنفيذ الانتقال لعدم اجتياز المقررات الإجبارية في الخطة الدراسية (${codes}).`,
          `Cannot advance because mandatory study plan courses are incomplete (${codes}).`
        );
      }
    }

    if (params.eventName === 'SCHEDULE_DEFENSE') {
      const thesis = this.db
        .prepare('SELECT id, is_ready_for_defense, midterm_eval_status FROM theses WHERE student_id = ?')
        .get(params.studentId) as
        | { id: string; is_ready_for_defense: number; midterm_eval_status: string | null }
        | undefined;
      if (!thesis || thesis.is_ready_for_defense !== 1) {
        throw new Decree501Error(
          409,
          'THESIS_NOT_READY',
          'الرسالة غير مؤهلة للمناقشة بعد (يتطلب اعتماد الاستلال والتقارير الدورية).',
          'Thesis must be marked ready for defense before scheduling defense.'
        );
      }
      if (
        student.degree_track === DegreeTrack.HIGH_DIPLOMA_MASTERS &&
        thesis.midterm_eval_status !== 'PASSED'
      ) {
        throw new Decree501Error(
          409,
          'MASTERS_MIDTERM_EVAL_REQUIRED',
          'يشترط اجتياز تقييم منتصف المدة لرسالة الماجستير قبل الانتقال لمرحلة جدولة المناقشة.',
          "Master's Mid-Term Research Evaluation must be PASSED before advancing to defense scheduling."
        );
      }
    }

    const acadParams = getAcademicParameters(this.db);
    if (params.eventName === 'APPROVE_SUSPENSION') {
      const maxSusp = Math.min(student.max_suspension_terms, acadParams.maxSuspensionTerms);
      if (student.used_suspension_terms >= maxSusp) {
        throw new Decree501Error(
          409,
          'SUSPENSION_QUOTA_EXHAUSTED',
          `تم استنفاد الحد الأقصى لفصول إيقاف القيد (${maxSusp} فصول).`,
          `Suspension quota exhausted (${student.used_suspension_terms}/${maxSusp}).`
        );
      }
    }

    if (params.eventName === 'MARK_INTERRUPTED') {
      if (Number(student.consecutive_interrupted ?? 0) >= acadParams.maxConsecutiveInterruptedTerms) {
        throw new Decree501Error(
          409,
          'INTERRUPTION_LIMIT_EXCEEDED',
          `تجاوز الطالب الحد الأقصى لفصول الانقطاع المتتالية (${acadParams.maxConsecutiveInterruptedTerms}) — يستوجب العرض للفصل الأكاديمي.`,
          `Student reached max consecutive interrupted terms (${acadParams.maxConsecutiveInterruptedTerms}); academic dismissal review required.`
        );
      }
    }

    if (params.eventName === 'APPROVE_SUSPENSION') {
      new AcademicTermService(this.db).assertTermWindowOpen({
        windowType: 'SUSPENSION',
        targetId: params.studentId,
        requireCataloguedTerm: false,
      });
    }
    if (params.eventName === 'WITHDRAW') {
      new AcademicTermService(this.db).assertTermWindowOpen({
        windowType: 'WITHDRAWAL',
        targetId: params.studentId,
        requireCataloguedTerm: false,
      });
    }

    const transitionId = `trn-${crypto.randomUUID()}`;
    let auditLogId = '';
    const tx = this.db.transaction(() => {
      if (params.eventName === 'APPROVE_SUSPENSION') {
        this.db
          .prepare(
            'UPDATE students SET current_state = ?, used_suspension_terms = used_suspension_terms + 1 WHERE id = ?'
          )
          .run(rule.nextState, params.studentId);
      } else if (params.eventName === 'MARK_INTERRUPTED') {
        this.db
          .prepare(
            'UPDATE students SET current_state = ?, consecutive_interrupted = consecutive_interrupted + 1 WHERE id = ?'
          )
          .run(rule.nextState, params.studentId);
      } else if (params.eventName === 'RESUME_FROM_SUSPENSION') {
        this.db
          .prepare('UPDATE students SET current_state = ?, consecutive_interrupted = 0 WHERE id = ?')
          .run(rule.nextState, params.studentId);
      } else {
        this.db
          .prepare('UPDATE students SET current_state = ? WHERE id = ?')
          .run(rule.nextState, params.studentId);
      }

      this.db
        .prepare(
          `INSERT INTO student_state_transitions (
            id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          transitionId,
          params.studentId,
          student.current_state,
          rule.nextState,
          params.eventName,
          params.decreeRef ?? null,
          params.notes ?? null,
          params.actorUserId,
          params.actorRole
        );

      auditLogId = writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: `LIFECYCLE_${params.eventName}`,
        entityType: 'Student',
        entityId: params.studentId,
        oldValues: { currentState: student.current_state },
        newValues: { currentState: rule.nextState, notes: params.notes ?? null },
        decreeRef: params.decreeRef ?? 'Decree-501-Lifecycle',
        ipAddress: params.ipAddress,
      });
    });

    tx();

    if (rule.nextState === StudentLifecycleState.GRADUATED) {
      const eligibility = evaluateGraduationDocumentEligibility(this.db, params.studentId, acadParams);
      enqueueGraduationReadinessNotificationIfEligible(this.db, {
        studentId: params.studentId,
        isEligible: eligibility.eligible,
        clearanceDecreeRef: eligibility.details.clearanceDecreeRef ?? params.decreeRef ?? transitionId,
        actorUserId: params.actorUserId,
      });
    }

    return {
      transitionId,
      auditLogId,
      fromState: student.current_state,
      toState: rule.nextState,
    };
  }

  revertBatchFromAuditLogs(params: {
    batchAuditLogId: string;
    studentIds?: string[];
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
    verifyStudentScope?: (ctx: {
      studentId: string;
      departmentId: string;
      collegeId: string;
    }) => void;
  }) {
    const batchRow = this.db
      .prepare(
        `SELECT id, user_id, action, entity_type, entity_id, old_values, new_values, decree_ref, created_at
         FROM audit_logs
         WHERE id = ?`
      )
      .get(params.batchAuditLogId) as
      | {
          id: string;
          user_id: string;
          action: string;
          entity_type: string;
          entity_id: string;
          old_values: string | null;
          new_values: string | null;
          decree_ref: string | null;
          created_at: string;
        }
      | undefined;

    if (!batchRow || batchRow.action !== 'BATCH_LIFECYCLE_UPDATE') {
      throw new Decree501Error(
        404,
        'BATCH_AUDIT_LOG_NOT_FOUND',
        'تعذر العثور على سجل التدقيق الخاص بالتحديث الجماعي المطلوب التراجع عنه.',
        'Batch lifecycle audit log entry was not found.'
      );
    }

    const alreadyReverted = this.db
      .prepare(
        `SELECT id FROM audit_logs WHERE action = 'REVERT_BATCH_LIFECYCLE_UPDATE' AND entity_id = ? LIMIT 1`
      )
      .get(batchRow.id) as { id: string } | undefined;

    if (alreadyReverted) {
      throw new Decree501Error(
        409,
        'BATCH_ALREADY_REVERTED',
        'تم التراجع عن هذا التحديث الجماعي مسبقاً ولا يمكن تكرار التراجع.',
        'This batch lifecycle update has already been reverted.'
      );
    }

    let parsedNew: { itemAuditLogIds?: unknown; eventName?: unknown } = {};
    try {
      parsedNew = batchRow.new_values ? JSON.parse(batchRow.new_values) : {};
    } catch {
      parsedNew = {};
    }

    const itemAuditLogIds = Array.isArray(parsedNew.itemAuditLogIds)
      ? parsedNew.itemAuditLogIds.filter((x): x is string => typeof x === 'string' && x.length > 0)
      : [];

    if (itemAuditLogIds.length === 0) {
      throw new Decree501Error(
        400,
        'NO_REVERTABLE_ITEMS',
        'لا توجد سجلات طلابية قابلة للاستعادة ضمن سجل التدقيق المحدد.',
        'No revertable student transitions found in the specified audit log entry.'
      );
    }

    const auditItemStmt = this.db.prepare(
      `SELECT id, action, entity_type, entity_id, old_values, new_values, decree_ref
       FROM audit_logs
       WHERE id = ?`
    );

    const existingItemRevertsStmt = this.db.prepare(
      `SELECT id, old_values
       FROM audit_logs
       WHERE action = 'LIFECYCLE_REVERT'
         AND entity_type = 'Student'
         AND entity_id = ?`
    );

    const hasAuditItemBeenReverted = (studentId: string, sourceAuditLogId: string): boolean => {
      const rows = existingItemRevertsStmt.all(studentId) as Array<{
        id: string;
        old_values: string | null;
      }>;
      return rows.some((row) => {
        if (!row.old_values) return false;
        try {
          const parsed = JSON.parse(row.old_values) as { revertedAuditLogId?: unknown };
          return parsed.revertedAuditLogId === sourceAuditLogId;
        } catch {
          return false;
        }
      });
    };

    const studentCtxStmt = this.db.prepare(
      `SELECT s.id, s.registration_no, s.current_state, s.used_suspension_terms,
              u.full_name_ar, u.full_name_en, p.department_id, d.college_id
       FROM students s
       JOIN users u ON u.id = s.user_id
       JOIN academic_programs p ON p.id = s.program_id
       JOIN departments d ON d.id = p.department_id
       WHERE s.id = ?`
    );

    interface PlannedRevert {
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      sourceAuditLogId: string;
      sourceAction: string;
      fromStateToRestore: StudentLifecycleState;
      expectedCurrentState: StudentLifecycleState;
      decreeRef: string | null;
      decrementSuspension: boolean;
    }

    const requestedStudentSet =
      Array.isArray(params.studentIds) && params.studentIds.length > 0
        ? new Set(params.studentIds)
        : null;

    const allBatchEntries: Array<{
      studentId: string;
      itemLogId: string;
      itemLogAction: string;
      itemLogDecreeRef: string | null;
      prevState: StudentLifecycleState;
      appliedState: StudentLifecycleState;
      alreadyRevertedIndividually: boolean;
    }> = [];
    const seenStudents = new Set<string>();

    for (const itemAuditId of itemAuditLogIds) {
      const itemLog = auditItemStmt.get(itemAuditId) as
        | {
            id: string;
            action: string;
            entity_type: string;
            entity_id: string;
            old_values: string | null;
            new_values: string | null;
            decree_ref: string | null;
          }
        | undefined;

      if (
        !itemLog ||
        itemLog.entity_type !== 'Student' ||
        !itemLog.action.startsWith('LIFECYCLE_')
      ) {
        throw new Decree501Error(
          400,
          'INVALID_ITEM_AUDIT_LOG',
          'سجل التدقيق الفرعي غير صالح للاستعادة.',
          'Referenced item audit log entry is invalid for lifecycle revert.'
        );
      }

      if (seenStudents.has(itemLog.entity_id)) {
        continue;
      }
      seenStudents.add(itemLog.entity_id);

      let itemOld: { currentState?: unknown } = {};
      let itemNew: { currentState?: unknown } = {};
      try {
        itemOld = itemLog.old_values ? JSON.parse(itemLog.old_values) : {};
        itemNew = itemLog.new_values ? JSON.parse(itemLog.new_values) : {};
      } catch {
        throw new Decree501Error(
          500,
          'CORRUPT_AUDIT_PAYLOAD',
          'تعذر قراءة بيانات الحالة السابقة من سجل التدقيق.',
          'Failed to parse previous state from audit log entry.'
        );
      }

      const prevState = itemOld.currentState as StudentLifecycleState | undefined;
      const appliedState = itemNew.currentState as StudentLifecycleState | undefined;

      if (
        !prevState ||
        !appliedState ||
        !Object.values(StudentLifecycleState).includes(prevState) ||
        !Object.values(StudentLifecycleState).includes(appliedState)
      ) {
        throw new Decree501Error(
          400,
          'MISSING_AUDIT_STATE_SNAPSHOT',
          'سجل التدقيق لا يحتوي على لقطة صالحة للحالة السابقة.',
          'Audit log entry does not contain valid state snapshots.'
        );
      }

      allBatchEntries.push({
        studentId: itemLog.entity_id,
        itemLogId: itemLog.id,
        itemLogAction: itemLog.action,
        itemLogDecreeRef: itemLog.decree_ref,
        prevState,
        appliedState,
        alreadyRevertedIndividually: hasAuditItemBeenReverted(itemLog.entity_id, itemLog.id),
      });
    }

    if (requestedStudentSet) {
      for (const reqStudentId of requestedStudentSet) {
        if (!seenStudents.has(reqStudentId)) {
          throw new Decree501Error(
            400,
            'STUDENT_NOT_IN_BATCH',
            'الطالب المحدد غير مشمول في سجل التحديث الجماعي.',
            `Student ${reqStudentId} was not part of this batch lifecycle update.`
          );
        }
      }
    }

    const targetEntries = allBatchEntries.filter((entry) => {
      if (requestedStudentSet) {
        if (!requestedStudentSet.has(entry.studentId)) return false;
        if (entry.alreadyRevertedIndividually) {
          throw new Decree501Error(
            409,
            'STUDENT_ALREADY_REVERTED',
            'تم التراجع عن انتقال هذا الطالب في العملية الجماعية مسبقاً.',
            'This student transition has already been reverted.'
          );
        }
        return true;
      }
      return !entry.alreadyRevertedIndividually;
    });

    if (targetEntries.length === 0) {
      throw new Decree501Error(
        409,
        'BATCH_ALREADY_REVERTED',
        'تم التراجع عن كافة انتقالات هذا التحديث الجماعي مسبقاً.',
        'All transitions in this batch lifecycle update have already been reverted.'
      );
    }

    const planned: PlannedRevert[] = [];

    for (const entry of targetEntries) {
      const stu = studentCtxStmt.get(entry.studentId) as
        | {
            id: string;
            registration_no: string;
            current_state: StudentLifecycleState;
            used_suspension_terms: number;
            full_name_ar: string;
            full_name_en: string;
            department_id: string;
            college_id: string;
          }
        | undefined;

      if (!stu) {
        throw new Decree501Error(
          404,
          'STUDENT_NOT_FOUND',
          'ملف أحد الطلبة المشمولين في التحديث لم يعد موجوداً.',
          `Student record ${entry.studentId} not found.`
        );
      }

      if (params.verifyStudentScope) {
        params.verifyStudentScope({
          studentId: stu.id,
          departmentId: stu.department_id,
          collegeId: stu.college_id,
        });
      }

      if (stu.current_state !== entry.appliedState) {
        throw new Decree501Error(
          409,
          'STATE_MODIFIED_SINCE_BATCH',
          `تغيرت حالة الطالب (${stu.registration_no}) بعد التحديث الجماعي ولا يمكن التراجع تلقائياً.`,
          `Student ${stu.registration_no} state changed after the batch update (current: ${stu.current_state}, expected: ${entry.appliedState}).`
        );
      }

      planned.push({
        studentId: stu.id,
        registrationNo: stu.registration_no,
        fullNameAr: stu.full_name_ar,
        fullNameEn: stu.full_name_en,
        sourceAuditLogId: entry.itemLogId,
        sourceAction: entry.itemLogAction,
        fromStateToRestore: entry.prevState,
        expectedCurrentState: entry.appliedState,
        decreeRef: entry.itemLogDecreeRef,
        decrementSuspension: entry.itemLogAction === 'LIFECYCLE_APPROVE_SUSPENSION',
      });
    }

    const remainingRevertableCount = allBatchEntries.filter(
      (entry) =>
        !entry.alreadyRevertedIndividually &&
        !planned.some((p) => p.studentId === entry.studentId)
    ).length;

    let revertBatchAuditLogId: string | null = null;
    const revertedItems: Array<{
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      restoredFromState: StudentLifecycleState;
      restoredToState: StudentLifecycleState;
      revertAuditLogId: string;
      sourceAuditLogId: string;
    }> = [];

    const tx = this.db.transaction(() => {
      const txAlreadyReverted = this.db
        .prepare(
          `SELECT id FROM audit_logs WHERE action = 'REVERT_BATCH_LIFECYCLE_UPDATE' AND entity_id = ? LIMIT 1`
        )
        .get(batchRow.id) as { id: string } | undefined;

      if (txAlreadyReverted) {
        throw new Decree501Error(
          409,
          'BATCH_ALREADY_REVERTED',
          'تم التراجع عن هذا التحديث الجماعي مسبقاً ولا يمكن تكرار التراجع.',
          'This batch lifecycle update has already been reverted.'
        );
      }

      for (const item of planned) {
        if (hasAuditItemBeenReverted(item.studentId, item.sourceAuditLogId)) {
          throw new Decree501Error(
            409,
            'STUDENT_ALREADY_REVERTED',
            'تم التراجع عن انتقال هذا الطالب مسبقاً.',
            'This student transition has already been reverted.'
          );
        }

        const freshStu = this.db
          .prepare('SELECT current_state FROM students WHERE id = ?')
          .get(item.studentId) as { current_state: StudentLifecycleState } | undefined;

        if (!freshStu || freshStu.current_state !== item.expectedCurrentState) {
          throw new Decree501Error(
            409,
            'STATE_MODIFIED_SINCE_BATCH',
            `تغيرت حالة الطالب (${item.registrationNo}) بعد التحديث الجماعي ولا يمكن التراجع تلقائياً.`,
            `Student ${item.registrationNo} state changed after the batch update.`
          );
        }

        if (item.decrementSuspension) {
          this.db
            .prepare(
              'UPDATE students SET current_state = ?, used_suspension_terms = MAX(0, used_suspension_terms - 1) WHERE id = ?'
            )
            .run(item.fromStateToRestore, item.studentId);
        } else {
          this.db
            .prepare('UPDATE students SET current_state = ? WHERE id = ?')
            .run(item.fromStateToRestore, item.studentId);
        }

        const revertTransitionId = `trn-${crypto.randomUUID()}`;
        this.db
          .prepare(
            `INSERT INTO student_state_transitions (
              id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            revertTransitionId,
            item.studentId,
            item.expectedCurrentState,
            item.fromStateToRestore,
            requestedStudentSet ? 'REVERT_INDIVIDUAL_BATCH_LIFECYCLE' : 'REVERT_BATCH_LIFECYCLE',
            item.decreeRef ?? batchRow.decree_ref ?? 'REVERT-BATCH',
            requestedStudentSet
              ? `Individual revert from batch ${batchRow.id} (audit log ${item.sourceAuditLogId})`
              : `Reverted via audit log ${item.sourceAuditLogId}`,
            params.actorUserId,
            params.actorRole
          );

        const revertAuditLogId = writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'LIFECYCLE_REVERT',
          entityType: 'Student',
          entityId: item.studentId,
          oldValues: {
            currentState: item.expectedCurrentState,
            revertedAuditLogId: item.sourceAuditLogId,
            revertedAction: item.sourceAction,
            batchAuditLogId: batchRow.id,
          },
          newValues: {
            currentState: item.fromStateToRestore,
            batchAuditLogId: batchRow.id,
          },
          decreeRef: item.decreeRef ?? batchRow.decree_ref ?? 'Decree-501-Lifecycle-Revert',
          ipAddress: params.ipAddress,
        });

        revertedItems.push({
          studentId: item.studentId,
          registrationNo: item.registrationNo,
          fullNameAr: item.fullNameAr,
          fullNameEn: item.fullNameEn,
          restoredFromState: item.expectedCurrentState,
          restoredToState: item.fromStateToRestore,
          revertAuditLogId,
          sourceAuditLogId: item.sourceAuditLogId,
        });
      }

      if (remainingRevertableCount === 0) {
        revertBatchAuditLogId = writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'REVERT_BATCH_LIFECYCLE_UPDATE',
          entityType: 'BatchLifecycleUpdate',
          entityId: batchRow.id,
          oldValues: {
            revertedBatchAuditLogId: batchRow.id,
            eventName: parsedNew.eventName ?? null,
            revertedCount: revertedItems.length,
          },
          newValues: {
            restoredStudents: revertedItems.map((r) => ({
              studentId: r.studentId,
              registrationNo: r.registrationNo,
              fromState: r.restoredFromState,
              toState: r.restoredToState,
              sourceAuditLogId: r.sourceAuditLogId,
            })),
          },
          decreeRef: batchRow.decree_ref ?? 'Decree-501-Lifecycle-Revert',
          ipAddress: params.ipAddress,
        });
      }
    });

    tx();

    return {
      revertBatchAuditLogId,
      revertedBatchAuditLogId: batchRow.id,
      revertedCount: revertedItems.length,
      remainingRevertableCount,
      isPartialRevert: remainingRevertableCount > 0,
      items: revertedItems,
    };
  }
}
