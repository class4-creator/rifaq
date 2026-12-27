import type Database from 'better-sqlite3';
import {
  CommandCenterSummaryResponse,
  RoleCode,
  ScopeLevel,
} from '../../src/types/sis';
import { type AuthenticatedActor, getEffectiveRoleCode } from '../auth';
import { GraduatedArchiveService } from './archive.service';
import { AttendanceService } from './attendance.service';
import { DocumentReissueService } from './document-reissue.service';
import { NotificationOutboxService } from './outbox.service';

const UNIVERSITY_WIDE_VIEW_ROLES = new Set<string>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.FINANCE_OFFICER,
]);

export function createActorScopePredicate(
  db: Database.Database,
  actor: AuthenticatedActor
) {
  const effectiveBaseRole = getEffectiveRoleCode(actor);
  const hasUniversityAccess =
    UNIVERSITY_WIDE_VIEW_ROLES.has(actor.activeRole) ||
    UNIVERSITY_WIDE_VIEW_ROLES.has(effectiveBaseRole) ||
    actor.scopes.some(
      (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
    );
  const collegeScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COLLEGE).map((s) => s.targetId)
  );
  const deptScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT).map((s) => s.targetId)
  );
  const courseScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COURSE).map((s) => s.targetId)
  );
  const thesisScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.THESIS).map((s) => s.targetId)
  );

  let taughtCourseIds: Set<string> | null = null;
  let taughtStudentIds: Set<string> | null = null;
  let supervisedStudentIds: Set<string> | null = null;
  let thesisScopedStudentIds: Set<string> | null = null;

  const ensureTaughtSets = () => {
    if (taughtCourseIds && taughtStudentIds) return;
    const crsRows = db
      .prepare('SELECT id FROM courses WHERE instructor_user_id = ?')
      .all(actor.userId) as Array<{ id: string }>;
    taughtCourseIds = new Set(crsRows.map((c) => String(c.id)));
    const stuRows = db
      .prepare(
        `SELECT DISTINCT ce.student_id
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         WHERE c.instructor_user_id = ?`
      )
      .all(actor.userId) as Array<{ student_id: string }>;
    taughtStudentIds = new Set(stuRows.map((s) => String(s.student_id)));
  };

  const ensureSupervisedSet = () => {
    if (supervisedStudentIds) return;
    const rows = db
      .prepare(
        `SELECT DISTINCT t.student_id
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         WHERE sa.supervisor_user_id = ?`
      )
      .all(actor.userId) as Array<{ student_id: string }>;
    supervisedStudentIds = new Set(rows.map((r) => String(r.student_id)));
  };

  const ensureThesisStudentSet = () => {
    if (thesisScopedStudentIds) return;
    if (thesisScopes.size === 0) {
      thesisScopedStudentIds = new Set();
      return;
    }
    const placeholders = Array.from(thesisScopes)
      .map(() => '?')
      .join(', ');
    const rows = db
      .prepare(`SELECT DISTINCT student_id FROM theses WHERE id IN (${placeholders})`)
      .all(...Array.from(thesisScopes)) as Array<{ student_id: string }>;
    thesisScopedStudentIds = new Set(rows.map((r) => String(r.student_id)));
  };

  return (ctx: {
    studentId?: string | null;
    collegeId?: string | null;
    departmentId?: string | null;
    courseId?: string | null;
    thesisId?: string | null;
  }): boolean => {
    if (
      actor.activeRole === RoleCode.GRADUATE_STUDENT ||
      effectiveBaseRole === RoleCode.GRADUATE_STUDENT
    ) {
      return Boolean(actor.linkedStudentId && ctx.studentId === actor.linkedStudentId);
    }
    if (hasUniversityAccess) return true;
    if (ctx.collegeId && collegeScopes.has(ctx.collegeId)) return true;
    if (ctx.departmentId && deptScopes.has(ctx.departmentId)) return true;
    if (ctx.courseId && courseScopes.has(ctx.courseId)) return true;
    if (ctx.thesisId && thesisScopes.has(ctx.thesisId)) return true;
    if (
      actor.activeRole === RoleCode.COURSE_INSTRUCTOR ||
      effectiveBaseRole === RoleCode.COURSE_INSTRUCTOR
    ) {
      ensureTaughtSets();
      if (ctx.courseId && taughtCourseIds!.has(ctx.courseId)) return true;
      if (ctx.studentId && taughtStudentIds!.has(ctx.studentId)) return true;
    }
    if (
      actor.activeRole === RoleCode.ACADEMIC_SUPERVISOR ||
      effectiveBaseRole === RoleCode.ACADEMIC_SUPERVISOR
    ) {
      ensureSupervisedSet();
      if (ctx.studentId && supervisedStudentIds!.has(ctx.studentId)) return true;
    }
    if (!ctx.thesisId && ctx.studentId && thesisScopes.size > 0) {
      ensureThesisStudentSet();
      if (thesisScopedStudentIds!.has(ctx.studentId)) return true;
    }
    if (!ctx.courseId && ctx.studentId && courseScopes.size > 0) {
      const coursePlaceholders = Array.from(courseScopes)
        .map(() => '?')
        .join(', ');
      const matched = db
        .prepare(
          `SELECT 1 FROM course_enrollments WHERE student_id = ? AND course_id IN (${coursePlaceholders}) LIMIT 1`
        )
        .get(ctx.studentId, ...Array.from(courseScopes));
      if (matched) return true;
    }
    return false;
  };
}

export class CommandCenterService {
  constructor(private readonly db: Database.Database) {}

  getSummary(actor: AuthenticatedActor): CommandCenterSummaryResponse {
    const effectiveRole = (getEffectiveRoleCode(actor) as RoleCode) || RoleCode.GRADUATE_STUDENT;
    const isInScope = createActorScopePredicate(this.db, actor);

    const gradeCounts = {
      draft: 0,
      submitted: 0,
      deptApproved: 0,
      underReview: 0,
      locked: 0,
      total: 0,
    };
    const underReviewSpotlight: CommandCenterSummaryResponse['underReviewSpotlight'] = [];

    if (
      [
        RoleCode.COURSE_INSTRUCTOR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.GRADE_REVIEW_COMMITTEE,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ].includes(effectiveRole)
    ) {
      const gradeRows = this.db
        .prepare(
          `SELECT g.id as grade_id, g.status, g.total_score,
                  ce.student_id, ce.course_id, ce.term_code,
                  c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                  c.department_id, d.college_id,
                  u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                  s.registration_no
           FROM grades g
           JOIN course_enrollments ce ON ce.id = g.enrollment_id
           JOIN courses c ON c.id = ce.course_id
           JOIN departments d ON d.id = c.department_id
           JOIN students s ON s.id = ce.student_id
           JOIN users u ON u.id = s.user_id
           ORDER BY c.code ASC, s.registration_no ASC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const r of gradeRows) {
        if (
          !isInScope({
            studentId: String(r.student_id),
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
            courseId: String(r.course_id),
          })
        ) {
          continue;
        }
        const status = String(r.status);
        gradeCounts.total += 1;
        if (status === 'DRAFT') gradeCounts.draft += 1;
        else if (status === 'SUBMITTED_BY_INSTRUCTOR') gradeCounts.submitted += 1;
        else if (status === 'APPROVED_BY_DEPT') gradeCounts.deptApproved += 1;
        else if (status === 'UNDER_OBJECTIVE_REVIEW') {
          gradeCounts.underReview += 1;
          if (underReviewSpotlight.length < 5) {
            underReviewSpotlight.push({
              gradeId: String(r.grade_id),
              studentNameAr: String(r.student_name_ar),
              studentNameEn: String(r.student_name_en),
              courseCode: String(r.course_code),
              courseTitleAr: String(r.course_title_ar),
              courseTitleEn: String(r.course_title_en),
              termCode: String(r.term_code),
              totalScore: r.total_score === null || r.total_score === undefined ? null : Number(r.total_score),
            });
          }
        } else if (status === 'LOCKED_BY_COLLEGE') gradeCounts.locked += 1;
      }
    }

    let pendingApplicationsCount = 0;
    const pendingApplicationsSpotlight: CommandCenterSummaryResponse['pendingApplicationsSpotlight'] = [];
    if (
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ].includes(effectiveRole)
    ) {
      const appRows = this.db
        .prepare(
          `SELECT a.id, a.tracking_code, a.full_name_ar, a.full_name_en, a.status,
                  p.name_ar as program_name_ar, p.name_en as program_name_en,
                  p.department_id, d.college_id
           FROM admission_applications a
           JOIN academic_programs p ON p.id = a.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE a.status IN ('SUBMITTED', 'DEPT_SCREENING', 'INTERVIEW_SCHEDULED', 'WAITLISTED')
           ORDER BY a.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const r of appRows) {
        if (
          !isInScope({
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
          })
        ) {
          continue;
        }
        pendingApplicationsCount += 1;
        if (pendingApplicationsSpotlight.length < 3) {
          pendingApplicationsSpotlight.push({
            id: String(r.id),
            trackingCode: String(r.tracking_code),
            fullNameAr: String(r.full_name_ar),
            fullNameEn: String(r.full_name_en),
            programNameAr: String(r.program_name_ar),
            programNameEn: String(r.program_name_en),
            status: String(r.status),
          });
        }
      }
    }

    let pendingRequestsCount = 0;
    const pendingRequestsSpotlight: CommandCenterSummaryResponse['pendingRequestsSpotlight'] = [];
    if (
      [
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.GRADUATE_STUDENT,
      ].includes(effectiveRole)
    ) {
      const reqRows = this.db
        .prepare(
          `SELECT r.id, r.student_id, r.request_type, r.status,
                  s.registration_no, u.full_name_ar, u.full_name_en,
                  p.department_id, d.college_id
           FROM student_requests r
           JOIN students s ON s.id = r.student_id
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE r.status = 'PENDING'
           ORDER BY r.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const r of reqRows) {
        if (
          !isInScope({
            studentId: String(r.student_id),
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
          })
        ) {
          continue;
        }
        pendingRequestsCount += 1;
        if (pendingRequestsSpotlight.length < 3) {
          pendingRequestsSpotlight.push({
            id: String(r.id),
            studentId: String(r.student_id),
            registrationNo: String(r.registration_no),
            studentNameAr: String(r.full_name_ar),
            studentNameEn: String(r.full_name_en),
            requestType: String(r.request_type),
            status: String(r.status),
          });
        }
      }
    }

    let pendingExcusesCount = 0;
    const pendingExcusesSpotlight: CommandCenterSummaryResponse['pendingExcusesSpotlight'] = [];
    let attendanceCoursesCount = 0;
    if ([RoleCode.COURSE_INSTRUCTOR, RoleCode.HEAD_OF_DEPARTMENT].includes(effectiveRole)) {
      const attendanceSvc = new AttendanceService(this.db);
      const pendingExcuses = attendanceSvc.listExcuseRequests(actor, { status: 'PENDING' });
      pendingExcusesCount = pendingExcuses.length;
      for (const ex of pendingExcuses.slice(0, 3)) {
        pendingExcusesSpotlight.push({
          id: ex.id,
          courseCode: ex.courseCode,
          studentNameAr: ex.studentNameAr,
          studentNameEn: ex.studentNameEn,
          status: ex.status,
        });
      }
      attendanceCoursesCount = attendanceSvc.listAttendanceCourses(actor).length;
    }

    const reissues: CommandCenterSummaryResponse['reissues'] = {
      needFinanceCount: 0,
      paidReadyCount: 0,
      paidSpotlight: [],
    };
    if (
      [RoleCode.FINANCE_OFFICER, RoleCode.GRAD_REGISTRAR, RoleCode.GRADUATE_STUDENT].includes(
        effectiveRole
      )
    ) {
      const reissueSvc = new DocumentReissueService(this.db);
      const workspace = reissueSvc.listWorkspace({ actor });
      for (const item of workspace.requests) {
        if (item.status === 'PENDING_FEE' || item.status === 'FEE_ASSESSED') {
          reissues.needFinanceCount += 1;
        } else if (item.status === 'PAID') {
          reissues.paidReadyCount += 1;
          if (reissues.paidSpotlight.length < 3) {
            reissues.paidSpotlight.push({
              id: item.id,
              studentId: item.studentId,
              registrationNo: item.registrationNo,
              studentNameAr: item.studentNameAr,
              studentNameEn: item.studentNameEn,
              reissueType: item.reissueType,
              copyCount: item.copyCount,
              status: item.status,
            });
          }
        }
      }
    }

    let tuitionStats: CommandCenterSummaryResponse['tuitionStats'] = null;
    if (effectiveRole === RoleCode.FINANCE_OFFICER) {
      const stuRows = this.db
        .prepare(
          `SELECT s.id as student_id,
                  COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                  COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0) as balance_due
           FROM students s
           LEFT JOIN tuition_ledger_entries tle ON tle.student_id = s.id
           GROUP BY s.id`
        )
        .all() as Array<{ student_id: string; balance_due: number }>;

      let pendingStudentsCount = 0;
      let totalOutstanding = 0;
      for (const r of stuRows) {
        const due = Number(r.balance_due ?? 0);
        if (due > 0) {
          pendingStudentsCount += 1;
          totalOutstanding += due;
        }
      }
      tuitionStats = {
        pendingStudentsCount,
        totalOutstanding: Number(totalOutstanding.toFixed(2)),
      };
    }

    let pendingTransfersCount = 0;
    if (
      [
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      ].includes(effectiveRole)
    ) {
      const transferRows = this.db
        .prepare(
          `SELECT cte.student_id, p.department_id, d.college_id
           FROM credit_transfer_equivalencies cte
           JOIN students s ON s.id = cte.student_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE cte.status IN ('SUBMITTED', 'DEPT_REVIEWED')`
        )
        .all() as Array<{ student_id: string; department_id: string; college_id: string }>;

      for (const r of transferRows) {
        if (
          isInScope({
            studentId: r.student_id,
            departmentId: r.department_id,
            collegeId: r.college_id,
          })
        ) {
          pendingTransfersCount += 1;
        }
      }
    }

    let archiveCount = 0;
    if ([RoleCode.GRAD_REGISTRAR, RoleCode.UNIVERSITY_VP_ACADEMIC].includes(effectiveRole)) {
      const archiveSvc = new GraduatedArchiveService(this.db);
      archiveCount = archiveSvc.countArchivedForActor(actor);
    }

    let postureSummary: CommandCenterSummaryResponse['postureSummary'] = null;
    if ([RoleCode.SYSTEM_ADMIN, RoleCode.QUALITY_ASSURANCE_OFFICER].includes(effectiveRole)) {
      const totalRoles = (
        this.db.prepare('SELECT COUNT(*) as cnt FROM roles').get() as { cnt: number }
      ).cnt;
      const privilegedRows = this.db
        .prepare(
          `SELECT DISTINCT u.id,
                  (
                    EXISTS(SELECT 1 FROM user_mfa_devices m WHERE m.user_id = u.id AND m.is_verified = 1)
                    OR EXISTS(SELECT 1 FROM mfa_backup_codes bc WHERE bc.user_id = u.id AND bc.used = 0)
                  ) as has_mfa
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           WHERE COALESCE(u.is_active, 1) = 1
             AND ur.role_code != 'GRADUATE_STUDENT'`
        )
        .all() as Array<{ id: string; has_mfa: number }>;

      const roleExpiryStats = this.db
        .prepare(
          `SELECT SUM(CASE WHEN expires_at IS NOT NULL AND datetime(expires_at) <= datetime('now') THEN 1 ELSE 0 END) as expired_cnt,
                  SUM(CASE WHEN expires_at IS NOT NULL AND datetime(expires_at) > datetime('now') AND datetime(expires_at) <= datetime('now', '+14 days') THEN 1 ELSE 0 END) as expiring_soon_cnt
           FROM user_roles`
        )
        .get() as { expired_cnt: number | null; expiring_soon_cnt: number | null };

      const auditLogsCount = (
        this.db.prepare('SELECT COUNT(*) as cnt FROM audit_logs').get() as { cnt: number }
      ).cnt;

      postureSummary = {
        totalRoles: Number(totalRoles ?? 0),
        privilegedUsersCount: privilegedRows.length,
        privilegedMfaUsersCount: privilegedRows.filter((p) => Number(p.has_mfa) === 1).length,
        expiringSoonRolesCount: Number(roleExpiryStats?.expiring_soon_cnt ?? 0),
        expiredRolesCount: Number(roleExpiryStats?.expired_cnt ?? 0),
        auditLogsCount: Number(auditLogsCount ?? 0),
      };
    }

    let outboxStats: CommandCenterSummaryResponse['outboxStats'] = null;
    if ([RoleCode.SYSTEM_ADMIN, RoleCode.UNIVERSITY_GRAD_DIRECTOR].includes(effectiveRole)) {
      outboxStats = new NotificationOutboxService(this.db).getStats();
    }

    let pendingGradeOverridesCount = 0;
    const pendingGradeOverridesSpotlight: NonNullable<
      CommandCenterSummaryResponse['pendingGradeOverridesSpotlight']
    > = [];
    if (
      [
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      ].includes(effectiveRole)
    ) {
      const overrideRows = this.db
        .prepare(
          `SELECT gor.id, gor.grade_id, gor.course_id, gor.student_id, gor.department_id,
                  gor.created_at, d.college_id, c.code as course_code,
                  su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                  ru.full_name_ar as requested_by_name_ar, ru.full_name_en as requested_by_name_en
           FROM grade_override_requests gor
           JOIN courses c ON c.id = gor.course_id
           JOIN departments d ON d.id = gor.department_id
           JOIN students s ON s.id = gor.student_id
           JOIN users su ON su.id = s.user_id
           JOIN users ru ON ru.id = gor.requested_by_user_id
           WHERE gor.status = 'PENDING_DEPT_APPROVAL'
           ORDER BY gor.created_at DESC`
        )
        .all() as Array<Record<string, unknown>>;

      for (const r of overrideRows) {
        if (
          !isInScope({
            studentId: String(r.student_id),
            departmentId: String(r.department_id),
            collegeId: String(r.college_id),
            courseId: String(r.course_id),
          })
        ) {
          continue;
        }
        pendingGradeOverridesCount += 1;
        if (pendingGradeOverridesSpotlight.length < 4) {
          pendingGradeOverridesSpotlight.push({
            id: String(r.id),
            gradeId: String(r.grade_id),
            courseCode: String(r.course_code),
            studentNameAr: String(r.student_name_ar),
            studentNameEn: String(r.student_name_en),
            requestedByNameAr: String(r.requested_by_name_ar),
            requestedByNameEn: String(r.requested_by_name_en),
            createdAt: String(r.created_at),
          });
        }
      }
    }

    return {
      activeRole: effectiveRole,
      gradeCounts,
      pendingApplicationsCount,
      pendingApplicationsSpotlight,
      pendingRequestsCount,
      pendingRequestsSpotlight,
      pendingExcusesCount,
      pendingExcusesSpotlight,
      attendanceCoursesCount,
      reissues,
      underReviewSpotlight,
      tuitionStats,
      pendingTransfersCount,
      archiveCount,
      postureSummary,
      outboxStats,
      pendingGradeOverridesCount,
      pendingGradeOverridesSpotlight,
    };
  }
}
