import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DegreeTrack,
  GradeGateEligibilityNotice,
  GradeOverrideRequest,
  GradeOverrideRequestStatus,
  GradeStatus,
  StudentLifecycleState,
} from '../../src/types/sis';
import { type AuthenticatedActor, writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { AcademicTermService } from './academic-terms.service';
import { createActorScopePredicate } from './command-center.service';
import { Decree501Error, Decree501RulesService, mapLibyanGradeLabel } from './decree501.service';
import { maskEmailAddress } from './notification.service';
import { NotificationOutboxService } from './outbox.service';

export class GradeWorkflowService {
  private readonly rules: Decree501RulesService;

  constructor(private readonly db: Database.Database) {
    this.rules = new Decree501RulesService(db);
  }

  private assertGradeColumnSeparation(
    actorUserId: string,
    gradeIds: string[],
    columns: Array<'submitted_by_user_id' | 'dept_approved_by_user_id'>,
    messageAr: string,
    messageEn: string
  ) {
    if (gradeIds.length === 0 || columns.length === 0) return;
    const idPlaceholders = gradeIds.map(() => '?').join(',');
    const colChecks = columns.map((c) => `${c} = ?`).join(' OR ');
    const colParams = columns.map(() => actorUserId);
    const conflict = this.db
      .prepare(
        `SELECT id FROM grades
         WHERE id IN (${idPlaceholders})
           AND (${colChecks})
         LIMIT 1`
      )
      .get(...gradeIds, ...colParams) as { id: string } | undefined;

    if (conflict) {
      throw new Decree501Error(403, 'SEGREGATION_OF_DUTIES_VIOLATION', messageAr, messageEn);
    }
  }

  private assertMakerCheckerSeparation(
    actorUserId: string,
    priorActions: string[],
    entityTypes: string[],
    entityIds: string[],
    messageAr: string,
    messageEn: string
  ) {
    if (entityIds.length === 0) return;
    const actionPlaceholders = priorActions.map(() => '?').join(',');
    const typePlaceholders = entityTypes.map(() => '?').join(',');
    const idPlaceholders = entityIds.map(() => '?').join(',');
    const conflict = this.db
      .prepare(
        `SELECT id, action FROM audit_logs
         WHERE user_id = ?
           AND action IN (${actionPlaceholders})
           AND entity_type IN (${typePlaceholders})
           AND entity_id IN (${idPlaceholders})
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(actorUserId, ...priorActions, ...entityTypes, ...entityIds) as
      | { id: string; action: string }
      | undefined;

    if (conflict) {
      throw new Decree501Error(403, 'SEGREGATION_OF_DUTIES_VIOLATION', messageAr, messageEn);
    }
  }

  private evaluateGateEligibilityAfterGradeLock(
    studentId: string,
    actorUserId: string,
    actorRole: string
  ): GradeGateEligibilityNotice | null {
    const stu = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.current_state, s.earned_credits, s.cumulative_gpa,
                s.comprehensive_exam_passed,
                p.degree_track, p.required_credits, p.min_graduation_gpa
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(studentId) as
      | {
          id: string;
          registration_no: string;
          current_state: StudentLifecycleState;
          earned_credits: number;
          cumulative_gpa: number;
          comprehensive_exam_passed: number;
          degree_track: DegreeTrack;
          required_credits: number;
          min_graduation_gpa: number;
        }
      | undefined;

    if (!stu || stu.current_state !== StudentLifecycleState.ACTIVE_COURSEWORK) {
      return null;
    }

    const acadParams = getAcademicParameters(this.db);
    const minGradGpa = Math.max(acadParams.minGraduationGpa, Number(stu.min_graduation_gpa ?? 70));
    const earned = Number(stu.earned_credits ?? 0);
    const required = Number(stu.required_credits ?? 24);
    const gpa = Number(stu.cumulative_gpa ?? 0);

    if (earned < required || gpa < minGradGpa) {
      return null;
    }

    const recommendedGate: 'COMPREHENSIVE_EXAM_PENDING' | 'THESIS_PROPOSAL_PENDING' =
      stu.degree_track === DegreeTrack.DOCTORATE && Number(stu.comprehensive_exam_passed) !== 1
        ? 'COMPREHENSIVE_EXAM_PENDING'
        : 'THESIS_PROPOSAL_PENDING';

    const subject =
      recommendedGate === 'COMPREHENSIVE_EXAM_PENDING'
        ? `استيفاء المقررات — جاهز للامتحان الشامل (${stu.registration_no})`
        : `استيفاء المقررات — جاهز لتسجيل مقترح الرسالة (${stu.registration_no})`;

    const existingUnread = this.db
      .prepare(
        `SELECT id FROM notification_logs
         WHERE student_id = ? AND event_type = 'CUSTOM_LIFECYCLE_ALERT' AND subject = ? AND read_at IS NULL
         LIMIT 1`
      )
      .get(stu.id, subject) as { id: string } | undefined;

    let notifId: string | null = existingUnread?.id ?? null;
    if (!existingUnread) {
      notifId = `notif-${crypto.randomUUID()}`;
      const msg =
        recommendedGate === 'COMPREHENSIVE_EXAM_PENDING'
          ? `استوفى الطالب (${stu.registration_no}) جميع الوحدات المطلوبة (${earned}/${required}) بمعدل (${gpa.toFixed(2)}%) وهو جاهز للإحالة إلى الامتحان الشامل للدكتوراه.`
          : `استوفى الطالب (${stu.registration_no}) جميع الوحدات المطلوبة (${earned}/${required}) بمعدل (${gpa.toFixed(2)}%) وهو جاهز لاعتماد مقترح الرسالة العلمية.`;

      this.db
        .prepare(
          `INSERT INTO notification_logs (
             id, student_id, event_type, channel, subject,
             recipient_phone_masked, recipient_email_masked,
             message_preview, provider, status, triggered_by_user_id
           ) VALUES (?, ?, 'CUSTOM_LIFECYCLE_ALERT', 'IN_APP', ?, 'PORTAL_INBOX', 'PORTAL_INBOX', ?, 'builtin_portal_inbox', 'SENT', ?)`
        )
        .run(notifId, stu.id, subject, msg, actorUserId);

      writeAuditLog(this.db, {
        userId: actorUserId,
        roleUsed: actorRole,
        action: 'AUTO_EVALUATE_GATE_READINESS',
        entityType: 'Student',
        entityId: stu.id,
        newValues: {
          recommendedGate,
          earnedCredits: earned,
          requiredCredits: required,
          cumulativeGpa: gpa,
        },
        decreeRef: 'Decree-501-AutoGateCheck',
      });
    }

    return {
      studentId: stu.id,
      registrationNo: stu.registration_no,
      recommendedGate,
      earnedCredits: earned,
      requiredCredits: required,
      cumulativeGpa: gpa,
      minGraduationGpa: minGradGpa,
      notificationLogId: notifId,
    };
  }

  private getGradeContext(gradeId: string) {
    const row = this.db
      .prepare(
        `SELECT g.*, ce.student_id, ce.course_id, ce.term_code, ce.is_barred_from_exam,
                c.is_remedial, c.department_id, d.college_id, p.min_course_pass_grade
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE g.id = ?`
      )
      .get(gradeId) as
      | {
          id: string;
          enrollment_id: string;
          midterm_score: number;
          research_activity: number;
          final_exam_score: number;
          total_score: number;
          status: GradeStatus;
          locked_at: string | null;
          decree_ref: string | null;
          student_id: string;
          course_id: string;
          term_code: string;
          is_barred_from_exam: number;
          is_remedial: number;
          department_id: string;
          college_id: string;
          min_course_pass_grade: number;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(404, 'GRADE_NOT_FOUND', 'سجل الدرجة غير موجود.', 'Grade record not found.');
    }
    return row;
  }

  submitByInstructor(gradeId: string, actorUserId: string, actorRole: string, ipAddress?: string) {
    const row = this.getGradeContext(gradeId);
    if (row.status !== GradeStatus.DRAFT) {
      throw new Decree501Error(
        409,
        'INVALID_GRADE_TRANSITION',
        'يمكن إحالة الدرجة للقسم فقط عندما تكون في حالة مسودة (DRAFT).',
        `Cannot submit grade from status ${row.status}.`
      );
    }

    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: row.term_code,
      windowType: 'GRADE_ENTRY',
      targetId: row.course_id,
      requireCataloguedTerm: false,
    });

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE grades SET status = ?, submitted_by_user_id = ? WHERE id = ?')
        .run(GradeStatus.SUBMITTED_BY_INSTRUCTOR, actorUserId, gradeId);
      writeAuditLog(this.db, {
        userId: actorUserId,
        roleUsed: actorRole,
        action: 'SUBMIT_GRADE_BY_INSTRUCTOR',
        entityType: 'Grade',
        entityId: gradeId,
        oldValues: { status: row.status },
        newValues: { status: GradeStatus.SUBMITTED_BY_INSTRUCTOR },
        decreeRef: 'Grade-Tier-1-Submit',
        ipAddress,
      });
    })();

    return { gradeId, status: GradeStatus.SUBMITTED_BY_INSTRUCTOR };
  }

  approveByDepartment(gradeId: string, actorUserId: string, actorRole: string, ipAddress?: string) {
    const row = this.getGradeContext(gradeId);
    if (row.status !== GradeStatus.SUBMITTED_BY_INSTRUCTOR) {
      throw new Decree501Error(
        409,
        'INVALID_GRADE_TRANSITION',
        'يتطلب اعتماد القسم أن تكون الدرجة محالة من أستاذ المقرر أولاً.',
        `Cannot approve grade from status ${row.status}.`
      );
    }

    this.assertGradeColumnSeparation(
      actorUserId,
      [gradeId],
      ['submitted_by_user_id'],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد الدرجة أو أحالها أن يعتمدها على مستوى القسم.',
      'Separation of Powers (SoD): The submitting instructor cannot approve their own grade at the department tier.'
    );

    this.assertMakerCheckerSeparation(
      actorUserId,
      ['UPDATE_GRADE_SCORES', 'SUBMIT_GRADE_BY_INSTRUCTOR', 'BATCH_SUBMIT_COURSE_GRADES'],
      ['Grade', 'Course'],
      [gradeId, row.course_id],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد الدرجة أو أحالها أن يعتمدها على مستوى القسم.',
      'Separation of Powers (SoD): The submitting instructor cannot approve their own grade at the department tier.'
    );

    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: row.term_code,
      windowType: 'GRADE_ENTRY',
      targetId: row.course_id,
      requireCataloguedTerm: false,
    });

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE grades SET status = ?, dept_approved_by_user_id = ? WHERE id = ?')
        .run(GradeStatus.APPROVED_BY_DEPT, actorUserId, gradeId);
      writeAuditLog(this.db, {
        userId: actorUserId,
        roleUsed: actorRole,
        action: 'APPROVE_GRADE_BY_DEPT',
        entityType: 'Grade',
        entityId: gradeId,
        oldValues: { status: row.status },
        newValues: { status: GradeStatus.APPROVED_BY_DEPT },
        decreeRef: 'Grade-Tier-2-Dept',
        ipAddress,
      });
    })();

    return { gradeId, status: GradeStatus.APPROVED_BY_DEPT };
  }

  lockByCollegeDean(
    gradeId: string,
    decreeRef: string,
    actorUserId: string,
    actorRole: string,
    ipAddress?: string
  ) {
    const row = this.getGradeContext(gradeId);
    if (row.status !== GradeStatus.APPROVED_BY_DEPT) {
      throw new Decree501Error(
        409,
        'INVALID_GRADE_TRANSITION',
        'يشترط للقفل النهائي اعتماد الدرجة من منسق القسم مسبقاً.',
        `Grade must be APPROVED_BY_DEPT before locking (current: ${row.status}).`
      );
    }

    this.assertGradeColumnSeparation(
      actorUserId,
      [gradeId],
      ['submitted_by_user_id', 'dept_approved_by_user_id'],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد الدرجة أو اعتمدها بالقسم أن يقفلها نهائياً بالكلية.',
      'Separation of Powers (SoD): Prior grade submitter or department approver cannot perform final college lock.'
    );

    this.assertMakerCheckerSeparation(
      actorUserId,
      [
        'UPDATE_GRADE_SCORES',
        'SUBMIT_GRADE_BY_INSTRUCTOR',
        'BATCH_SUBMIT_COURSE_GRADES',
        'APPROVE_GRADE_BY_DEPT',
        'BATCH_APPROVE_COURSE_BY_DEPT',
      ],
      ['Grade', 'Course'],
      [gradeId, row.course_id],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد الدرجة أو اعتمدها بالقسم أن يقفلها نهائياً بالكلية.',
      'Separation of Powers (SoD): Prior grade submitter or department approver cannot perform final college lock.'
    );

    if (!decreeRef || decreeRef.trim().length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يجب إدخال رقم قرار الاعتماد النهائي عند قفل الدرجة.',
        'A valid decreeRef is required to lock a grade.'
      );
    }

    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: row.term_code,
      windowType: 'GRADE_LOCK',
      targetId: row.course_id,
      requireCataloguedTerm: false,
    });

    const lockedAt = new Date().toISOString();
    let gpaSummary = { cumulativeGpa: 0, earnedCredits: 0 };
    let gateEligibilityNotice: GradeGateEligibilityNotice | null = null;

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE grades SET status = ?, locked_by_user_id = ?, locked_at = ?, decree_ref = ? WHERE id = ?')
        .run(GradeStatus.LOCKED_BY_COLLEGE, actorUserId, lockedAt, decreeRef.trim(), gradeId);

      gpaSummary = this.rules.recalculateStudentGPA(row.student_id);
      gateEligibilityNotice = this.evaluateGateEligibilityAfterGradeLock(
        row.student_id,
        actorUserId,
        actorRole
      );

      writeAuditLog(this.db, {
        userId: actorUserId,
        roleUsed: actorRole,
        action: 'LOCK_GRADE_BY_COLLEGE',
        entityType: 'Grade',
        entityId: gradeId,
        oldValues: { status: row.status },
        newValues: {
          status: GradeStatus.LOCKED_BY_COLLEGE,
          lockedAt,
          cumulativeGpa: gpaSummary.cumulativeGpa,
        },
        decreeRef: decreeRef.trim(),
        ipAddress,
      });
    })();

    return {
      gradeId,
      status: GradeStatus.LOCKED_BY_COLLEGE,
      lockedAt,
      ...gpaSummary,
      gateEligibilityNotice,
    };
  }

  batchEvaluateCourseGrades(params: {
    courseId: string;
    entries: Array<{
      enrollmentId: string;
      midtermScore: number;
      researchActivity: number;
      finalExamScore: number;
      absencePercentage: number;
      hasApprovedExcuse: boolean;
    }>;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    if (!Array.isArray(params.entries) || params.entries.length === 0) {
      throw new Decree501Error(
        400,
        'EMPTY_BATCH_ENTRIES',
        'يرجى إدخال درجة واحدة على الأقل للحفظ الجماعي.',
        'At least one grade entry is required.'
      );
    }

    const updated: Array<{ enrollmentId: string; totalScore: number; isBarredFromExam: boolean }> =
      [];

    this.db.transaction(() => {
      for (const entry of params.entries) {
        const ownerCheck = this.db
          .prepare('SELECT course_id FROM course_enrollments WHERE id = ?')
          .get(entry.enrollmentId) as { course_id: string } | undefined;

        if (!ownerCheck || ownerCheck.course_id !== params.courseId) {
          throw new Decree501Error(
            400,
            'ENROLLMENT_COURSE_MISMATCH',
            `التسجيل (${entry.enrollmentId}) لا ينتمي لهذه المادة.`,
            `Enrollment ${entry.enrollmentId} does not belong to course ${params.courseId}.`
          );
        }

        const evaluated = this.rules.evaluateAndSaveGrade({
          enrollmentId: entry.enrollmentId,
          midtermScore: entry.midtermScore,
          researchActivity: entry.researchActivity,
          finalExamScore: entry.finalExamScore,
          absencePercentage: entry.absencePercentage,
          hasApprovedExcuse: entry.hasApprovedExcuse,
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        });
        updated.push({
          enrollmentId: entry.enrollmentId,
          totalScore: evaluated.totalScore,
          isBarredFromExam: evaluated.isBarredFromExam,
        });
      }
    })();

    return {
      courseId: params.courseId,
      updatedCount: updated.length,
      updated,
    };
  }

  submitCourseByInstructor(params: {
    courseId: string;
    termCode?: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const query = params.termCode
      ? `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND ce.term_code = ? AND g.status = 'DRAFT'`
      : `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND g.status = 'DRAFT'`;

    const rows = (
      params.termCode
        ? this.db.prepare(query).all(params.courseId, params.termCode)
        : this.db.prepare(query).all(params.courseId)
    ) as { id: string; status: GradeStatus; student_id: string; term_code: string }[];

    if (rows.length === 0) {
      throw new Decree501Error(
        409,
        'NO_ELIGIBLE_GRADES',
        'لا توجد درجات في حالة مسودة (DRAFT) لهذه المادة لإحالتها جماعياً.',
        'No DRAFT grades found for this course to submit.'
      );
    }

    const termSvc = new AcademicTermService(this.db);
    for (const tc of new Set(rows.map((r) => r.term_code))) {
      termSvc.assertTermWindowOpen({
        termCode: tc,
        windowType: 'GRADE_ENTRY',
        targetId: params.courseId,
        requireCataloguedTerm: false,
      });
    }

    const gradeIds = rows.map((r) => r.id);
    this.db.transaction(() => {
      const updateStmt = this.db.prepare(
        'UPDATE grades SET status = ?, submitted_by_user_id = ? WHERE id = ?'
      );
      for (const gradeId of gradeIds) {
        updateStmt.run(GradeStatus.SUBMITTED_BY_INSTRUCTOR, params.actorUserId, gradeId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'BATCH_SUBMIT_COURSE_GRADES',
        entityType: 'Course',
        entityId: params.courseId,
        oldValues: { status: GradeStatus.DRAFT, count: gradeIds.length },
        newValues: {
          status: GradeStatus.SUBMITTED_BY_INSTRUCTOR,
          termCode: params.termCode ?? null,
          updatedCount: gradeIds.length,
          gradeIds,
        },
        decreeRef: 'Course-Batch-Tier-1-Submit',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      courseId: params.courseId,
      termCode: params.termCode ?? null,
      status: GradeStatus.SUBMITTED_BY_INSTRUCTOR,
      updatedCount: gradeIds.length,
      gradeIds,
    };
  }

  approveCourseByDepartment(params: {
    courseId: string;
    termCode?: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const query = params.termCode
      ? `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND ce.term_code = ? AND g.status = 'SUBMITTED_BY_INSTRUCTOR'`
      : `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND g.status = 'SUBMITTED_BY_INSTRUCTOR'`;

    const rows = (
      params.termCode
        ? this.db.prepare(query).all(params.courseId, params.termCode)
        : this.db.prepare(query).all(params.courseId)
    ) as { id: string; status: GradeStatus; student_id: string; term_code: string }[];

    if (rows.length === 0) {
      throw new Decree501Error(
        409,
        'NO_ELIGIBLE_GRADES',
        'لا توجد درجات محالة من أستاذ هذه المادة لاعتمادها على مستوى القسم.',
        'No instructor-submitted grades found for this course to approve.'
      );
    }

    const gradeIds = rows.map((r) => r.id);
    this.assertGradeColumnSeparation(
      params.actorUserId,
      gradeIds,
      ['submitted_by_user_id'],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد درجات المادة أو أحالها أن يعتمدها على مستوى القسم.',
      'Separation of Powers (SoD): Course submitter cannot approve their own course grades at the department tier.'
    );
    this.assertMakerCheckerSeparation(
      params.actorUserId,
      ['UPDATE_GRADE_SCORES', 'SUBMIT_GRADE_BY_INSTRUCTOR', 'BATCH_SUBMIT_COURSE_GRADES'],
      ['Grade', 'Course'],
      [...gradeIds, params.courseId],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد درجات المادة أو أحالها أن يعتمدها على مستوى القسم.',
      'Separation of Powers (SoD): Course submitter cannot approve their own course grades at the department tier.'
    );

    const termSvc = new AcademicTermService(this.db);
    for (const tc of new Set(rows.map((r) => r.term_code))) {
      termSvc.assertTermWindowOpen({
        termCode: tc,
        windowType: 'GRADE_ENTRY',
        targetId: params.courseId,
        requireCataloguedTerm: false,
      });
    }
    this.db.transaction(() => {
      const updateStmt = this.db.prepare(
        'UPDATE grades SET status = ?, dept_approved_by_user_id = ? WHERE id = ?'
      );
      for (const gradeId of gradeIds) {
        updateStmt.run(GradeStatus.APPROVED_BY_DEPT, params.actorUserId, gradeId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'BATCH_APPROVE_COURSE_BY_DEPT',
        entityType: 'Course',
        entityId: params.courseId,
        oldValues: { status: GradeStatus.SUBMITTED_BY_INSTRUCTOR, count: gradeIds.length },
        newValues: {
          status: GradeStatus.APPROVED_BY_DEPT,
          termCode: params.termCode ?? null,
          updatedCount: gradeIds.length,
          gradeIds,
        },
        decreeRef: 'Course-Batch-Tier-2-Dept',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      courseId: params.courseId,
      termCode: params.termCode ?? null,
      status: GradeStatus.APPROVED_BY_DEPT,
      updatedCount: gradeIds.length,
      gradeIds,
    };
  }

  lockCourseByCollegeDean(params: {
    courseId: string;
    termCode?: string;
    decreeRef: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    if (!params.decreeRef || params.decreeRef.trim().length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يجب إدخال رقم قرار الاعتماد النهائي عند قفل نتائج المادة.',
        'A valid decreeRef is required to lock course grades.'
      );
    }

    const query = params.termCode
      ? `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND ce.term_code = ? AND g.status = 'APPROVED_BY_DEPT'`
      : `SELECT g.id, g.status, ce.student_id, ce.term_code
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.course_id = ? AND g.status = 'APPROVED_BY_DEPT'`;

    const rows = (
      params.termCode
        ? this.db.prepare(query).all(params.courseId, params.termCode)
        : this.db.prepare(query).all(params.courseId)
    ) as { id: string; status: GradeStatus; student_id: string; term_code: string }[];

    if (rows.length === 0) {
      throw new Decree501Error(
        409,
        'NO_ELIGIBLE_GRADES',
        'لا توجد درجات معتمدة من القسم لهذه المادة لقفلها نهائياً بالكلية.',
        'No department-approved grades found for this course to lock.'
      );
    }

    const lockedAt = new Date().toISOString();
    const cleanRef = params.decreeRef.trim();
    const gradeIds = rows.map((r) => r.id);
    this.assertGradeColumnSeparation(
      params.actorUserId,
      gradeIds,
      ['submitted_by_user_id', 'dept_approved_by_user_id'],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد درجات المادة أو اعتمدها بالقسم أن يقفلها نهائياً بالكلية.',
      'Separation of Powers (SoD): Prior submitter or department approver cannot perform final college lock.'
    );
    this.assertMakerCheckerSeparation(
      params.actorUserId,
      [
        'UPDATE_GRADE_SCORES',
        'SUBMIT_GRADE_BY_INSTRUCTOR',
        'BATCH_SUBMIT_COURSE_GRADES',
        'APPROVE_GRADE_BY_DEPT',
        'BATCH_APPROVE_COURSE_BY_DEPT',
      ],
      ['Grade', 'Course'],
      [...gradeIds, params.courseId],
      'فصل السلطات (تعارض المصالح): لا يجوز لمن رصد درجات المادة أو اعتمدها بالقسم أن يقفلها نهائياً بالكلية.',
      'Separation of Powers (SoD): Prior submitter or department approver cannot perform final college lock.'
    );

    const termSvc = new AcademicTermService(this.db);
    for (const tc of new Set(rows.map((r) => r.term_code))) {
      termSvc.assertTermWindowOpen({
        termCode: tc,
        windowType: 'GRADE_LOCK',
        targetId: params.courseId,
        requireCataloguedTerm: false,
      });
    }

    const uniqueStudentIds = Array.from(new Set(rows.map((r) => r.student_id)));
    const gateEligibleNotices: GradeGateEligibilityNotice[] = [];

    this.db.transaction(() => {
      const updateStmt = this.db.prepare(
        'UPDATE grades SET status = ?, locked_by_user_id = ?, locked_at = ?, decree_ref = ? WHERE id = ?'
      );
      for (const gradeId of gradeIds) {
        updateStmt.run(GradeStatus.LOCKED_BY_COLLEGE, params.actorUserId, lockedAt, cleanRef, gradeId);
      }

      for (const studentId of uniqueStudentIds) {
        this.rules.recalculateStudentGPA(studentId);
        const notice = this.evaluateGateEligibilityAfterGradeLock(
          studentId,
          params.actorUserId,
          params.actorRole
        );
        if (notice) gateEligibleNotices.push(notice);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'BATCH_LOCK_COURSE_BY_COLLEGE',
        entityType: 'Course',
        entityId: params.courseId,
        oldValues: { status: GradeStatus.APPROVED_BY_DEPT, count: gradeIds.length },
        newValues: {
          status: GradeStatus.LOCKED_BY_COLLEGE,
          termCode: params.termCode ?? null,
          lockedAt,
          updatedCount: gradeIds.length,
          affectedStudentIds: uniqueStudentIds,
        },
        decreeRef: cleanRef,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      courseId: params.courseId,
      termCode: params.termCode ?? null,
      status: GradeStatus.LOCKED_BY_COLLEGE,
      lockedAt,
      updatedCount: gradeIds.length,
      affectedStudentsCount: uniqueStudentIds.length,
      gradeIds,
      gateEligibleNotices,
    };
  }

  openObjectiveReview(
    gradeId: string,
    requestRef: string,
    actorUserId: string,
    actorRole: string,
    ipAddress?: string
  ) {
    const row = this.getGradeContext(gradeId);
    if (row.status !== GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        409,
        'ONLY_LOCKED_REVIEWABLE',
        'المراجعة الموضوعية تفتح فقط للدرجات المعتمدة والمقفلة (LOCKED_BY_COLLEGE).',
        `Objective review requires grade status LOCKED_BY_COLLEGE (current: ${row.status}).`
      );
    }

    if (!requestRef || requestRef.trim().length < 3) {
      throw new Decree501Error(
        400,
        'REQUEST_REF_REQUIRED',
        'يرجى إدخال رقم مرجع طلب المراجعة الموضوعية.',
        'requestRef is required to open Objective Review.'
      );
    }

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE grades SET status = ? WHERE id = ?')
        .run(GradeStatus.UNDER_OBJECTIVE_REVIEW, gradeId);

      writeAuditLog(this.db, {
        userId: actorUserId,
        roleUsed: actorRole,
        action: 'OPEN_OBJECTIVE_GRADE_REVIEW',
        entityType: 'Grade',
        entityId: gradeId,
        oldValues: { status: row.status },
        newValues: { status: GradeStatus.UNDER_OBJECTIVE_REVIEW, requestRef: requestRef.trim() },
        decreeRef: requestRef.trim(),
        ipAddress,
      });
    })();

    return { gradeId, status: GradeStatus.UNDER_OBJECTIVE_REVIEW };
  }

  commitObjectiveReviewDecision(params: {
    gradeId: string;
    newFinalExamScore: number;
    committeeReportRef: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const row = this.getGradeContext(params.gradeId);
    if (row.status !== GradeStatus.UNDER_OBJECTIVE_REVIEW) {
      throw new Decree501Error(
        409,
        'NOT_UNDER_REVIEW',
        'هذا السجل ليس في حالة مراجعة موضوعية مفتوحة.',
        `Grade is not UNDER_OBJECTIVE_REVIEW (current: ${row.status}).`
      );
    }

    this.assertMakerCheckerSeparation(
      params.actorUserId,
      ['OPEN_OBJECTIVE_GRADE_REVIEW'],
      ['Grade'],
      [params.gradeId],
      'فصل السلطات: لا يجوز لمن فتح طلب المراجعة الموضوعية أن يبت في نتيجتها بنفسه.',
      'Separation of Powers (SoD): The official who opened the objective review cannot commit the committee decision.'
    );

    if (
      !Number.isFinite(params.newFinalExamScore) ||
      params.newFinalExamScore < 0 ||
      params.newFinalExamScore > 60
    ) {
      throw new Decree501Error(
        400,
        'INVALID_FINAL_SCORE',
        'درجة الامتحان النهائي يجب أن تكون بين 0 و 60.',
        'Final exam score must be between 0 and 60.'
      );
    }

    if (!params.committeeReportRef || params.committeeReportRef.trim().length < 3) {
      throw new Decree501Error(
        400,
        'COMMITTEE_REPORT_REF_REQUIRED',
        'يجب إدخال رقم مرجع محضر لجنة المراجعة الموضوعية.',
        'committeeReportRef is required.'
      );
    }

    const acadParams = getAcademicParameters(this.db);
    const effectiveFinal = row.is_barred_from_exam === 1 ? 0 : params.newFinalExamScore;
    const newTotal =
      row.is_barred_from_exam === 1
        ? 0
        : Number((row.midterm_score + row.research_activity + effectiveFinal).toFixed(2));
    const newPassed =
      row.is_barred_from_exam === 1 ? false : newTotal >= row.min_course_pass_grade;
    const labels =
      row.is_barred_from_exam === 1
        ? {
            ar: `محروم (تجاوز ${acadParams.maxAbsencePct}% غياب)`,
            en: `Barred (Absence > ${acadParams.maxAbsencePct}%)`,
          }
        : mapLibyanGradeLabel(newTotal, row.is_remedial === 1, acadParams);

    const relockedAt = new Date().toISOString();
    let gpaSummary = { cumulativeGpa: 0, earnedCredits: 0 };

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE grades
           SET final_exam_score = ?, total_score = ?, grade_label_ar = ?, grade_label_en = ?,
               is_passed = ?, status = 'LOCKED_BY_COLLEGE', locked_by_user_id = ?, locked_at = ?, decree_ref = ?
           WHERE id = ?`
        )
        .run(
          effectiveFinal,
          newTotal,
          labels.ar,
          labels.en,
          newPassed ? 1 : 0,
          params.actorUserId,
          relockedAt,
          params.committeeReportRef.trim(),
          params.gradeId
        );

      gpaSummary = this.rules.recalculateStudentGPA(row.student_id);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'COMMIT_OBJECTIVE_REVIEW_DECISION',
        entityType: 'Grade',
        entityId: params.gradeId,
        oldValues: {
          finalExamScore: row.final_exam_score,
          totalScore: row.total_score,
          status: row.status,
        },
        newValues: {
          finalExamScore: effectiveFinal,
          totalScore: newTotal,
          status: GradeStatus.LOCKED_BY_COLLEGE,
          cumulativeGpa: gpaSummary.cumulativeGpa,
        },
        decreeRef: params.committeeReportRef.trim(),
        ipAddress: params.ipAddress,
      });
    })();

    return {
      gradeId: params.gradeId,
      finalExamScore: effectiveFinal,
      totalScore: newTotal,
      status: GradeStatus.LOCKED_BY_COLLEGE,
      ...gpaSummary,
    };
  }

  private mapOverrideRequestRow(r: Record<string, unknown>): GradeOverrideRequest {
    let notifiedHodNames: string[] = [];
    try {
      const parsed = JSON.parse(String(r.notified_hod_names_json ?? '[]'));
      if (Array.isArray(parsed)) {
        notifiedHodNames = parsed.map((item) => String(item));
      }
    } catch {
      notifiedHodNames = [];
    }

    return {
      id: String(r.id),
      gradeId: String(r.grade_id),
      enrollmentId: String(r.enrollment_id),
      courseId: String(r.course_id),
      courseCode: String(r.course_code),
      courseTitleAr: String(r.course_title_ar),
      courseTitleEn: String(r.course_title_en),
      termCode: String(r.term_code),
      studentId: String(r.student_id),
      studentRegNo: String(r.student_reg_no),
      studentNameAr: String(r.student_name_ar),
      studentNameEn: String(r.student_name_en),
      departmentId: String(r.department_id),
      departmentNameAr: String(r.department_name_ar),
      departmentNameEn: String(r.department_name_en),
      collegeId: String(r.college_id),
      requestedByUserId: String(r.requested_by_user_id),
      requestedByNameAr: String(r.requested_by_name_ar),
      requestedByNameEn: String(r.requested_by_name_en),
      previousStatus: String(r.previous_status) as GradeStatus,
      currentMidtermScore: Number(r.current_midterm_score ?? 0),
      currentResearchActivity: Number(r.current_research_activity ?? 0),
      currentFinalExamScore: Number(r.current_final_exam_score ?? 0),
      currentTotalScore: Number(r.current_total_score ?? 0),
      proposedMidtermScore:
        r.proposed_midterm_score === null || r.proposed_midterm_score === undefined
          ? null
          : Number(r.proposed_midterm_score),
      proposedResearchActivity:
        r.proposed_research_activity === null || r.proposed_research_activity === undefined
          ? null
          : Number(r.proposed_research_activity),
      proposedFinalExamScore:
        r.proposed_final_exam_score === null || r.proposed_final_exam_score === undefined
          ? null
          : Number(r.proposed_final_exam_score),
      proposedTotalScore:
        r.proposed_total_score === null || r.proposed_total_score === undefined
          ? null
          : Number(r.proposed_total_score),
      reason: String(r.reason),
      status: String(r.status) as GradeOverrideRequestStatus,
      notifiedHodCount: Number(r.notified_hod_count ?? 0),
      notifiedHodNames,
      reviewedByUserId: r.reviewed_by_user_id ? String(r.reviewed_by_user_id) : null,
      reviewedByNameAr: r.reviewed_by_name_ar ? String(r.reviewed_by_name_ar) : null,
      reviewedByNameEn: r.reviewed_by_name_en ? String(r.reviewed_by_name_en) : null,
      reviewerNotes: r.reviewer_notes ? String(r.reviewer_notes) : null,
      createdAt: String(r.created_at),
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
    };
  }

  getGradeOverrideRequestById(requestId: string): GradeOverrideRequest {
    const row = this.db
      .prepare(
        `SELECT gor.*,
                ce.term_code,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                s.registration_no as student_reg_no,
                su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                ru.full_name_ar as requested_by_name_ar, ru.full_name_en as requested_by_name_en,
                rv.full_name_ar as reviewed_by_name_ar, rv.full_name_en as reviewed_by_name_en
         FROM grade_override_requests gor
         JOIN course_enrollments ce ON ce.id = gor.enrollment_id
         JOIN courses c ON c.id = gor.course_id
         JOIN departments d ON d.id = gor.department_id
         JOIN students s ON s.id = gor.student_id
         JOIN users su ON su.id = s.user_id
         JOIN users ru ON ru.id = gor.requested_by_user_id
         LEFT JOIN users rv ON rv.id = gor.reviewed_by_user_id
         WHERE gor.id = ?`
      )
      .get(requestId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'OVERRIDE_REQUEST_NOT_FOUND',
        'طلب تعديل الدرجة غير موجود.',
        'Grade override request not found.'
      );
    }

    return this.mapOverrideRequestRow(row);
  }

  listGradeOverrideRequests(
    actor: AuthenticatedActor,
    filters?: { courseId?: string; status?: string; departmentId?: string }
  ): GradeOverrideRequest[] {
    const isInScope = createActorScopePredicate(this.db, actor);
    const clauses: string[] = [];
    const params: unknown[] = [];

    if (filters?.courseId) {
      clauses.push('gor.course_id = ?');
      params.push(filters.courseId);
    }
    if (filters?.departmentId) {
      clauses.push('gor.department_id = ?');
      params.push(filters.departmentId);
    }
    if (
      filters?.status &&
      ['PENDING_DEPT_APPROVAL', 'APPROVED', 'REJECTED'].includes(filters.status)
    ) {
      clauses.push('gor.status = ?');
      params.push(filters.status);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT gor.*,
                ce.term_code,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                s.registration_no as student_reg_no,
                su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                ru.full_name_ar as requested_by_name_ar, ru.full_name_en as requested_by_name_en,
                rv.full_name_ar as reviewed_by_name_ar, rv.full_name_en as reviewed_by_name_en
         FROM grade_override_requests gor
         JOIN course_enrollments ce ON ce.id = gor.enrollment_id
         JOIN courses c ON c.id = gor.course_id
         JOIN departments d ON d.id = gor.department_id
         JOIN students s ON s.id = gor.student_id
         JOIN users su ON su.id = s.user_id
         JOIN users ru ON ru.id = gor.requested_by_user_id
         LEFT JOIN users rv ON rv.id = gor.reviewed_by_user_id
         ${whereSql}
         ORDER BY CASE WHEN gor.status = 'PENDING_DEPT_APPROVAL' THEN 0 ELSE 1 END,
                  gor.created_at DESC`
      )
      .all(...params) as Record<string, unknown>[];

    return rows
      .filter((r) =>
        isInScope({
          studentId: String(r.student_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
          courseId: String(r.course_id),
        })
      )
      .map((r) => this.mapOverrideRequestRow(r));
  }

  requestGradeOverride(params: {
    gradeId: string;
    reason: string;
    proposedMidtermScore?: number | null;
    proposedResearchActivity?: number | null;
    proposedFinalExamScore?: number | null;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const row = this.getGradeContext(params.gradeId);

    if (
      ![
        GradeStatus.SUBMITTED_BY_INSTRUCTOR,
        GradeStatus.APPROVED_BY_DEPT,
        GradeStatus.LOCKED_BY_COLLEGE,
      ].includes(row.status)
    ) {
      throw new Decree501Error(
        409,
        'INVALID_GRADE_TRANSITION',
        row.status === GradeStatus.DRAFT
          ? 'الدرجة لا تزال مسودة (DRAFT) ويمكن تعديلها مباشرة دون الحاجة إلى طلب استثناء.'
          : 'لا يمكن طلب تعديل استثنائي لدرجة قيد المراجعة الموضوعية حالياً.',
        row.status === GradeStatus.DRAFT
          ? 'Grade is still in DRAFT status and can be edited directly without an override request.'
          : `Cannot request grade override from status ${row.status}.`
      );
    }

    const cleanReason = String(params.reason ?? '').trim();
    if (cleanReason.length < 10 || cleanReason.length > 1000) {
      throw new Decree501Error(
        400,
        'INVALID_OVERRIDE_REASON',
        'يجب توثيق مبرر واضح لطلب تعديل الدرجة (من 10 إلى 1000 حرف).',
        'A documented reason between 10 and 1000 characters is required for a grade override request.'
      );
    }

    const existingPending = this.db
      .prepare(
        `SELECT id FROM grade_override_requests
         WHERE grade_id = ? AND status = 'PENDING_DEPT_APPROVAL'
         LIMIT 1`
      )
      .get(params.gradeId) as { id: string } | undefined;

    if (existingPending) {
      throw new Decree501Error(
        409,
        'OVERRIDE_ALREADY_PENDING',
        'يوجد طلب تعديل معلق بانتظار موافقة رئيس القسم لهذه الدرجة بالفعل.',
        'A grade override request is already pending Head of Department approval for this grade.'
      );
    }

    const hasMid =
      params.proposedMidtermScore !== null && params.proposedMidtermScore !== undefined;
    const hasAct =
      params.proposedResearchActivity !== null && params.proposedResearchActivity !== undefined;
    const hasFin =
      params.proposedFinalExamScore !== null && params.proposedFinalExamScore !== undefined;
    const hasAnyProposed = hasMid || hasAct || hasFin;

    let proposedMidterm: number | null = null;
    let proposedActivity: number | null = null;
    let proposedFinal: number | null = null;
    let proposedTotal: number | null = null;

    if (hasAnyProposed) {
      proposedMidterm = hasMid ? Number(params.proposedMidtermScore) : Number(row.midterm_score);
      proposedActivity = hasAct
        ? Number(params.proposedResearchActivity)
        : Number(row.research_activity);
      proposedFinal = hasFin
        ? Number(params.proposedFinalExamScore)
        : Number(row.final_exam_score);

      if (!Number.isFinite(proposedMidterm) || proposedMidterm < 0 || proposedMidterm > 20) {
        throw new Decree501Error(
          400,
          'INVALID_MIDTERM_SCORE',
          'الدرجة النصفية المقترحة يجب أن تكون بين 0 و 20.',
          'Proposed midterm score must be between 0 and 20.'
        );
      }
      if (!Number.isFinite(proposedActivity) || proposedActivity < 0 || proposedActivity > 20) {
        throw new Decree501Error(
          400,
          'INVALID_ACTIVITY_SCORE',
          'درجة النشاط البحثي المقترحة يجب أن تكون بين 0 و 20.',
          'Proposed research activity score must be between 0 and 20.'
        );
      }
      if (!Number.isFinite(proposedFinal) || proposedFinal < 0 || proposedFinal > 60) {
        throw new Decree501Error(
          400,
          'INVALID_FINAL_SCORE',
          'درجة الامتحان النهائي المقترحة يجب أن تكون بين 0 و 60.',
          'Proposed final exam score must be between 0 and 60.'
        );
      }

      proposedTotal =
        row.is_barred_from_exam === 1
          ? 0
          : Number((proposedMidterm + proposedActivity + proposedFinal).toFixed(2));
    }

    const meta = this.db
      .prepare(
        `SELECT c.code as course_code, c.title_ar as course_title_ar,
                s.registration_no, su.full_name_ar as student_name_ar,
                d.name_ar as department_name_ar,
                iu.full_name_ar as instructor_name_ar, iu.full_name_en as instructor_name_en
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ?
         JOIN users su ON su.id = s.user_id
         JOIN users iu ON iu.id = ?
         WHERE c.id = ?`
      )
      .get(row.student_id, params.actorUserId, row.course_id) as
      | {
          course_code: string;
          course_title_ar: string;
          registration_no: string;
          student_name_ar: string;
          department_name_ar: string;
          instructor_name_ar: string;
          instructor_name_en: string;
        }
      | undefined;

    const hodRecipients = this.db
      .prepare(
        `SELECT DISTINCT u.id, u.full_name_ar, u.full_name_en, u.email
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         JOIN user_scopes us ON us.user_id = u.id
         WHERE COALESCE(u.is_active, 1) = 1
           AND (ur.expires_at IS NULL OR datetime(ur.expires_at) > datetime('now'))
           AND ur.role_code = 'HEAD_OF_DEPARTMENT'
           AND (
             (us.scope_level = 'DEPARTMENT' AND us.target_id = ?)
             OR (us.scope_level = 'COLLEGE' AND us.target_id = ?)
             OR us.scope_level = 'UNIVERSITY'
           )`
      )
      .all(row.department_id, row.college_id) as Array<{
      id: string;
      full_name_ar: string;
      full_name_en: string;
      email: string | null;
    }>;

    const externalHods = hodRecipients.filter((h) => h.id !== params.actorUserId);
    const targets = externalHods.length > 0 ? externalHods : hodRecipients;
    const notifiedNames = targets.map((h) => h.full_name_ar || h.full_name_en);

    const requestId = `gor-${crypto.randomUUID()}`;
    const subject = `طلب تعديل درجة معتمدة — ${meta?.course_code ?? row.course_id} (${meta?.registration_no ?? ''}) | Grade Override Approval Required`;
    const scoreChangeText =
      proposedTotal !== null
        ? `الدرجة الحالية: ${row.total_score} ← المقترحة: ${proposedTotal}`
        : `الدرجة الحالية: ${row.total_score} (طلب إعادة فتح للتعديل)`;
    const previewMsg = `تقدم أستاذ المقرر (${meta?.instructor_name_ar ?? params.actorUserId}) بطلب تعديل درجة معتمدة للطالب ${meta?.student_name_ar ?? ''} (${meta?.registration_no ?? ''}) في مقرر ${meta?.course_code ?? ''} (${row.term_code}). ${scoreChangeText}. المبرر: ${cleanReason.slice(0, 350)}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO grade_override_requests (
             id, grade_id, enrollment_id, course_id, student_id, department_id,
             requested_by_user_id, previous_status,
             current_midterm_score, current_research_activity, current_final_exam_score, current_total_score,
             proposed_midterm_score, proposed_research_activity, proposed_final_exam_score, proposed_total_score,
             reason, status, notified_hod_count, notified_hod_names_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_DEPT_APPROVAL', ?, ?)`
        )
        .run(
          requestId,
          params.gradeId,
          row.enrollment_id,
          row.course_id,
          row.student_id,
          row.department_id,
          params.actorUserId,
          row.status,
          row.midterm_score,
          row.research_activity,
          row.final_exam_score,
          row.total_score,
          proposedMidterm,
          proposedActivity,
          proposedFinal,
          proposedTotal,
          cleanReason,
          targets.length,
          JSON.stringify(notifiedNames)
        );

      const outbox = new NotificationOutboxService(this.db);
      const insertNotif = this.db.prepare(
        `INSERT INTO notification_logs (
           id, student_id, recipient_user_id, event_type, channel, subject,
           recipient_phone_masked, recipient_email_masked, course_id, term_code,
           message_preview, provider, status, triggered_by_user_id
         ) VALUES (?, ?, ?, 'GRADE_OVERRIDE_REQUESTED', ?, ?, 'PORTAL_INBOX', ?, ?, ?, ?, 'builtin_portal_inbox', 'SENT', ?)`
      );

      if (targets.length > 0) {
        for (const hod of targets) {
          const notifId = `notif-${crypto.randomUUID()}`;
          const channel = hod.email ? 'EMAIL_AND_IN_APP' : 'IN_APP';
          insertNotif.run(
            notifId,
            row.student_id,
            hod.id,
            channel,
            subject,
            maskEmailAddress(hod.email),
            row.course_id,
            row.term_code,
            previewMsg.slice(0, 1000),
            params.actorUserId
          );

          outbox.enqueue({
            notificationLogId: notifId,
            studentId: row.student_id,
            eventType: 'GRADE_OVERRIDE_REQUESTED',
            channel: 'IN_APP',
            recipient: hod.id,
            subject,
            payloadText: previewMsg,
            idempotencyKey: `gor-${requestId}-${hod.id}-inapp`,
          });

          if (hod.email) {
            outbox.enqueue({
              notificationLogId: notifId,
              studentId: row.student_id,
              eventType: 'GRADE_OVERRIDE_REQUESTED',
              channel: 'EMAIL',
              recipient: hod.email,
              subject,
              payloadText: previewMsg,
              idempotencyKey: `gor-${requestId}-${hod.id}-email`,
            });
          }
        }
      } else {
        const notifId = `notif-${crypto.randomUUID()}`;
        insertNotif.run(
          notifId,
          row.student_id,
          null,
          'IN_APP',
          subject,
          'DEPT_HOD_QUEUE',
          row.course_id,
          row.term_code,
          previewMsg.slice(0, 1000),
          params.actorUserId
        );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'REQUEST_GRADE_OVERRIDE',
        entityType: 'GradeOverrideRequest',
        entityId: requestId,
        oldValues: {
          gradeId: params.gradeId,
          status: row.status,
          totalScore: row.total_score,
        },
        newValues: {
          gradeId: params.gradeId,
          courseId: row.course_id,
          departmentId: row.department_id,
          proposedTotalScore: proposedTotal,
          reason: cleanReason,
          notifiedHodIds: targets.map((h) => h.id),
        },
        decreeRef: 'Grade-Override-Request',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      request: this.getGradeOverrideRequestById(requestId),
      notifiedHeads: targets.map((h) => ({
        userId: h.id,
        fullNameAr: h.full_name_ar,
        fullNameEn: h.full_name_en,
      })),
    };
  }

  resolveGradeOverrideRequest(params: {
    requestId: string;
    decision: 'APPROVED' | 'REJECTED';
    reviewerNotes?: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const reqRow = this.db
      .prepare(`SELECT * FROM grade_override_requests WHERE id = ?`)
      .get(params.requestId) as
      | {
          id: string;
          grade_id: string;
          enrollment_id: string;
          course_id: string;
          student_id: string;
          department_id: string;
          requested_by_user_id: string;
          previous_status: GradeStatus;
          proposed_midterm_score: number | null;
          proposed_research_activity: number | null;
          proposed_final_exam_score: number | null;
          proposed_total_score: number | null;
          status: GradeOverrideRequestStatus;
        }
      | undefined;

    if (!reqRow) {
      throw new Decree501Error(
        404,
        'OVERRIDE_REQUEST_NOT_FOUND',
        'طلب تعديل الدرجة غير موجود.',
        'Grade override request not found.'
      );
    }

    if (reqRow.status !== 'PENDING_DEPT_APPROVAL') {
      throw new Decree501Error(
        409,
        'OVERRIDE_ALREADY_RESOLVED',
        'تم البت في طلب تعديل الدرجة هذا مسبقاً.',
        `Grade override request has already been resolved (${reqRow.status}).`
      );
    }

    if (reqRow.requested_by_user_id === params.actorUserId) {
      throw new Decree501Error(
        403,
        'SEGREGATION_OF_DUTIES_VIOLATION',
        'فصل السلطات: لا يجوز لمقدم طلب تعديل الدرجة أن يعتمد طلبه بنفسه.',
        'Separation of Powers (SoD): The instructor who requested the grade override cannot approve or reject their own request.'
      );
    }

    const cleanNotes = String(params.reviewerNotes ?? '').trim();
    if (params.decision === 'REJECTED' && cleanNotes.length < 5) {
      throw new Decree501Error(
        400,
        'REVIEWER_NOTES_REQUIRED',
        'يجب توثيق سبب رفض طلب تعديل الدرجة (5 أحرف على الأقل).',
        'Reviewer notes (at least 5 characters) are required when rejecting a grade override request.'
      );
    }

    const gradeCtx = this.getGradeContext(reqRow.grade_id);
    const nowIso = new Date().toISOString();
    let updatedGradeStatus = gradeCtx.status;
    let gpaSummary: { cumulativeGpa: number; earnedCredits: number } | null = null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE grade_override_requests
           SET status = ?, reviewed_by_user_id = ?, reviewer_notes = ?, reviewed_at = ?
           WHERE id = ?`
        )
        .run(params.decision, params.actorUserId, cleanNotes || null, nowIso, params.requestId);

      if (params.decision === 'APPROVED') {
        const hasProposed =
          reqRow.proposed_midterm_score !== null ||
          reqRow.proposed_research_activity !== null ||
          reqRow.proposed_final_exam_score !== null;

        if (hasProposed) {
          const acadParams = getAcademicParameters(this.db);
          const nextMid =
            reqRow.proposed_midterm_score !== null
              ? Number(reqRow.proposed_midterm_score)
              : gradeCtx.midterm_score;
          const nextAct =
            reqRow.proposed_research_activity !== null
              ? Number(reqRow.proposed_research_activity)
              : gradeCtx.research_activity;
          const nextFin =
            reqRow.proposed_final_exam_score !== null
              ? Number(reqRow.proposed_final_exam_score)
              : gradeCtx.final_exam_score;

          const effectiveFin = gradeCtx.is_barred_from_exam === 1 ? 0 : nextFin;
          const nextTotal =
            gradeCtx.is_barred_from_exam === 1
              ? 0
              : Number((nextMid + nextAct + effectiveFin).toFixed(2));
          const nextPassed =
            gradeCtx.is_barred_from_exam === 1
              ? false
              : nextTotal >= gradeCtx.min_course_pass_grade;
          const labels =
            gradeCtx.is_barred_from_exam === 1
              ? {
                  ar: `محروم (تجاوز ${acadParams.maxAbsencePct}% غياب)`,
                  en: `Barred (Absence > ${acadParams.maxAbsencePct}%)`,
                }
              : mapLibyanGradeLabel(nextTotal, gradeCtx.is_remedial === 1, acadParams);

          this.db
            .prepare(
              `UPDATE grades
               SET midterm_score = ?, research_activity = ?, final_exam_score = ?, total_score = ?,
                   grade_label_ar = ?, grade_label_en = ?, is_passed = ?,
                   status = 'DRAFT', submitted_by_user_id = NULL, dept_approved_by_user_id = NULL,
                   locked_by_user_id = NULL, locked_at = NULL, decree_ref = NULL
               WHERE id = ?`
            )
            .run(
              nextMid,
              nextAct,
              effectiveFin,
              nextTotal,
              labels.ar,
              labels.en,
              nextPassed ? 1 : 0,
              reqRow.grade_id
            );
        } else {
          this.db
            .prepare(
              `UPDATE grades
               SET status = 'DRAFT', submitted_by_user_id = NULL, dept_approved_by_user_id = NULL,
                   locked_by_user_id = NULL, locked_at = NULL, decree_ref = NULL
               WHERE id = ?`
            )
            .run(reqRow.grade_id);
        }

        updatedGradeStatus = GradeStatus.DRAFT;

        if (
          gradeCtx.status === GradeStatus.LOCKED_BY_COLLEGE ||
          gradeCtx.status === GradeStatus.UNDER_OBJECTIVE_REVIEW
        ) {
          gpaSummary = this.rules.recalculateStudentGPA(reqRow.student_id);
        }
      }

      const notifId = `notif-${crypto.randomUUID()}`;
      const decisionSubject =
        params.decision === 'APPROVED'
          ? 'تمت الموافقة على طلب تعديل الدرجة وإعادة فتحها | Grade Override Approved'
          : 'تم رفض طلب تعديل الدرجة | Grade Override Rejected';
      const decisionPreview =
        params.decision === 'APPROVED'
          ? `وافق رئيس القسم على طلب تعديل الدرجة وأُعيد فتح السجل في حالة مسودة (DRAFT) لاستكمال الرصد والاعتماد.${cleanNotes ? ` ملاحظات: ${cleanNotes}` : ''}`
          : `رفض رئيس القسم طلب تعديل الدرجة. السبب: ${cleanNotes}`;

      this.db
        .prepare(
          `INSERT INTO notification_logs (
             id, student_id, recipient_user_id, event_type, channel, subject,
             recipient_phone_masked, recipient_email_masked, course_id, term_code,
             message_preview, provider, status, triggered_by_user_id
           ) VALUES (?, ?, ?, 'GRADE_OVERRIDE_RESOLVED', 'IN_APP', ?, 'PORTAL_INBOX', 'PORTAL_INBOX', ?, ?, ?, 'builtin_portal_inbox', 'SENT', ?)`
        )
        .run(
          notifId,
          reqRow.student_id,
          reqRow.requested_by_user_id,
          decisionSubject,
          reqRow.course_id,
          gradeCtx.term_code,
          decisionPreview.slice(0, 1000),
          params.actorUserId
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action:
          params.decision === 'APPROVED' ? 'APPROVE_GRADE_OVERRIDE' : 'REJECT_GRADE_OVERRIDE',
        entityType: 'GradeOverrideRequest',
        entityId: params.requestId,
        oldValues: {
          requestStatus: reqRow.status,
          gradeStatus: gradeCtx.status,
          totalScore: gradeCtx.total_score,
        },
        newValues: {
          requestStatus: params.decision,
          gradeStatus: updatedGradeStatus,
          reviewerNotes: cleanNotes || null,
          cumulativeGpa: gpaSummary?.cumulativeGpa ?? null,
        },
        decreeRef: 'Grade-Override-Resolution',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      request: this.getGradeOverrideRequestById(params.requestId),
      gradeStatus: updatedGradeStatus,
      reopenedToDraft: params.decision === 'APPROVED',
      gpaSummary,
    };
  }
}
