import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AuditLogEntry,
  CourseSectionAttendanceTrendSeries,
  DefenseVerdict,
  DegreeTrack,
  DepartmentLookup,
  FacultyAdminDutyItem,
  FacultyAdminDutyType,
  FacultyCoursePerformance,
  FacultyDepartmentRef,
  FacultyPerformanceDossier,
  FacultyPerformanceLimits,
  FacultyPerformanceOverviewResponse,
  FacultyPerformanceRateBreakdown,
  FacultyPerformanceRatingCode,
  FacultyPerformanceSummary,
  FacultyThesisSupervisionItem,
  FacultyWorkloadComplianceStatus,
  GradeStatus,
  RoleCode,
  ScopeLevel,
  SectionAttendanceRiskStatus,
  SectionAttendanceTrendPoint,
  SectionAttendanceTrendsPayload,
  StudentLifecycleState,
} from '../../src/types/sis';
import {
  computeGpaLetterGrade,
  computeLetterGrade,
  type GradeScaleThresholds,
} from '../../src/utils/grades';
import { writeAuditLog, type AuthenticatedActor } from '../auth';
import { TERMINAL_STUDENT_STATES, getAcademicParameters } from './academic-params';
import { Decree501Error } from './decree501.service';

const UNIVERSITY_WIDE_VIEW_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
]);

const SELF_ONLY_FACULTY_ROLES = new Set<RoleCode>([
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
]);

function computeLoadStatus(current: number, cap: number): FacultyWorkloadComplianceStatus {
  if (current > cap) return 'EXCEEDS_CAP';
  if (current === cap) return 'AT_CAP';
  return 'WITHIN_CAP';
}

function roundTwo(val: number): number {
  return Math.round(val * 100) / 100;
}

function resolvePerformanceRating(scorePct: number): {
  code: FacultyPerformanceRatingCode;
  labelAr: string;
  labelEn: string;
} {
  if (scorePct >= 90) {
    return { code: 'EXCELLENT', labelAr: 'ممتاز', labelEn: 'Excellent' };
  }
  if (scorePct >= 80) {
    return { code: 'VERY_GOOD', labelAr: 'جيد جداً', labelEn: 'Very Good' };
  }
  if (scorePct >= 70) {
    return { code: 'GOOD', labelAr: 'جيد', labelEn: 'Good' };
  }
  if (scorePct >= 60) {
    return { code: 'ACCEPTABLE', labelAr: 'مقبول', labelEn: 'Acceptable' };
  }
  return { code: 'NEEDS_ATTENTION', labelAr: 'يحتاج متابعة', labelEn: 'Needs Attention' };
}

function computePerformanceRateBreakdown(params: {
  totalEnrollments: number;
  evaluatedCount: number;
  passRatePct: number | null;
  gradeCompletionRatePct: number;
  averageAttendanceRatePct: number | null;
  thesesCount: number;
  satisfactoryRatePct: number | null;
  plagiarismViolationsCount: number;
  exceedsTeachingCap: boolean;
  exceedsSupervisionCap: boolean;
  pendingDraftGrades: number;
  openSessions: number;
  pendingExcusesCount: number;
}): FacultyPerformanceRateBreakdown {
  const teachingScorePct =
    params.totalEnrollments > 0
      ? params.evaluatedCount > 0 && params.passRatePct !== null
        ? roundTwo(params.passRatePct * 0.7 + params.gradeCompletionRatePct * 0.3)
        : roundTwo(params.gradeCompletionRatePct)
      : null;

  const attendanceScorePct =
    params.averageAttendanceRatePct !== null ? roundTwo(params.averageAttendanceRatePct) : null;

  const supervisionScorePct =
    params.thesesCount > 0
      ? Math.max(
          0,
          Math.min(
            100,
            roundTwo((params.satisfactoryRatePct ?? 85) - params.plagiarismViolationsCount * 20)
          )
        )
      : null;

  let complianceRaw = 100;
  if (params.exceedsTeachingCap) complianceRaw -= 20;
  if (params.exceedsSupervisionCap) complianceRaw -= 20;
  if (params.pendingDraftGrades > 0) complianceRaw -= 10;
  if (params.openSessions > 0) complianceRaw -= 10;
  if (params.pendingExcusesCount > 0) complianceRaw -= 10;
  if (params.plagiarismViolationsCount > 0) complianceRaw -= 20;
  const complianceScorePct = Math.max(0, Math.min(100, roundTwo(complianceRaw)));

  const dimensions: Array<{ score: number | null; weight: number }> = [
    { score: teachingScorePct, weight: 0.35 },
    { score: attendanceScorePct, weight: 0.25 },
    { score: supervisionScorePct, weight: 0.25 },
    { score: complianceScorePct, weight: 0.15 },
  ];

  let activeWeightSum = 0;
  let weightedSum = 0;
  let activeDimensionsCount = 0;
  for (const dim of dimensions) {
    if (dim.score !== null) {
      activeWeightSum += dim.weight;
      weightedSum += dim.score * dim.weight;
      activeDimensionsCount += 1;
    }
  }

  const overallScorePct = activeWeightSum > 0 ? roundTwo(weightedSum / activeWeightSum) : complianceScorePct;
  const rating = resolvePerformanceRating(overallScorePct);

  return {
    overallScorePct,
    ratingCode: rating.code,
    ratingLabelAr: rating.labelAr,
    ratingLabelEn: rating.labelEn,
    teachingScorePct,
    attendanceScorePct,
    supervisionScorePct,
    complianceScorePct,
    activeDimensionsCount,
  };
}

export class FacultyPerformanceService {
  constructor(private readonly db: Database.Database) {}

  private getLimits(): FacultyPerformanceLimits {
    const p = getAcademicParameters(this.db);
    return {
      maxCoursesPerLecturer: p.maxCoursesPerLecturer,
      maxConcurrentSupervisedStudents: p.maxConcurrentSupervisedStudents,
      maxAbsencePct: p.maxAbsencePct,
      minCoursePassGrade: p.minCoursePassGrade,
      plagiarismCeilingPct: p.maxPlagiarismPct,
    };
  }

  private getAvailableTerms(): string[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT term_code FROM (
           SELECT term_code FROM course_enrollments
           UNION
           SELECT term_code FROM attendance_sessions
         )
         WHERE term_code IS NOT NULL AND TRIM(term_code) != ''
         ORDER BY term_code DESC`
      )
      .all() as { term_code: string }[];
    return rows.map((r) => String(r.term_code));
  }

  private getDepartmentsList(): DepartmentLookup[] {
    const rows = this.db
      .prepare(
        `SELECT d.id, d.code, d.name_ar, d.name_en, d.college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         ORDER BY c.code ASC, d.code ASC`
      )
      .all() as Record<string, unknown>[];

    return rows.map((d) => ({
      id: String(d.id),
      code: String(d.code),
      nameAr: String(d.name_ar),
      nameEn: String(d.name_en),
      collegeId: String(d.college_id),
      collegeNameAr: String(d.college_name_ar),
      collegeNameEn: String(d.college_name_en),
    }));
  }

  private getActorScopeFilter(actor: AuthenticatedActor): {
    mode: 'ALL' | 'COLLEGE' | 'DEPARTMENT' | 'SELF';
    collegeIds: Set<string>;
    departmentIds: Set<string>;
  } {
    if (UNIVERSITY_WIDE_VIEW_ROLES.has(actor.activeRole)) {
      return { mode: 'ALL', collegeIds: new Set(), departmentIds: new Set() };
    }

    if (
      actor.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
      )
    ) {
      return { mode: 'ALL', collegeIds: new Set(), departmentIds: new Set() };
    }

    if (actor.activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR) {
      const collegeIds = new Set(
        actor.scopes
          .filter((s) => s.scopeLevel === ScopeLevel.COLLEGE)
          .map((s) => s.targetId)
      );
      return { mode: 'COLLEGE', collegeIds, departmentIds: new Set() };
    }

    if (actor.activeRole === RoleCode.HEAD_OF_DEPARTMENT) {
      const departmentIds = new Set(
        actor.scopes
          .filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT)
          .map((s) => s.targetId)
      );
      return { mode: 'DEPARTMENT', collegeIds: new Set(), departmentIds };
    }

    if (SELF_ONLY_FACULTY_ROLES.has(actor.activeRole)) {
      return { mode: 'SELF', collegeIds: new Set(), departmentIds: new Set() };
    }

    throw new Decree501Error(
      403,
      'FORBIDDEN_ROLE',
      'ليس لديك الصلاحية اللائحية للاطلاع على تقارير أداء الأساتذة.',
      `Role ${actor.activeRole} is not authorized to access faculty performance reports.`
    );
  }

  private loadProfessorUserRows(): Record<string, unknown>[] {
    return this.db
      .prepare(
        `SELECT u.id, u.email, u.national_id, u.full_name_ar, u.full_name_en,
                u.academic_rank_ar, u.academic_rank_en,
                GROUP_CONCAT(DISTINCT ur.role_code) as role_codes
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         WHERE u.id IN (
           SELECT user_id FROM user_roles WHERE role_code IN ('COURSE_INSTRUCTOR', 'ACADEMIC_SUPERVISOR', 'DEFENSE_COMMITTEE', 'GRADE_REVIEW_COMMITTEE')
           UNION
           SELECT DISTINCT instructor_user_id FROM courses WHERE instructor_user_id IS NOT NULL
           UNION
           SELECT DISTINCT supervisor_user_id FROM supervisor_assignments
           UNION
           SELECT DISTINCT opened_by_user_id FROM attendance_sessions
           UNION
           SELECT DISTINCT user_id FROM faculty_admin_duties
         )
         GROUP BY u.id
         ORDER BY u.full_name_ar ASC`
      )
      .all() as Record<string, unknown>[];
  }

  private loadProfessorDepartments(userId: string): FacultyDepartmentRef[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id, d.name_ar, d.name_en, c.id as college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         WHERE d.id IN (
           SELECT department_id FROM courses WHERE instructor_user_id = ?
           UNION
           SELECT ap.department_id
           FROM supervisor_assignments sa
           JOIN theses t ON t.id = sa.thesis_id
           JOIN students s ON s.id = t.student_id
           JOIN academic_programs ap ON ap.id = s.program_id
           WHERE sa.supervisor_user_id = ?
           UNION
           SELECT target_id FROM user_scopes WHERE user_id = ? AND scope_level = 'DEPARTMENT'
           UNION
           SELECT crs.department_id
           FROM user_scopes us
           JOIN courses crs ON crs.id = us.target_id
           WHERE us.user_id = ? AND us.scope_level = 'COURSE'
         )
         ORDER BY c.code ASC, d.code ASC`
      )
      .all(userId, userId, userId, userId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      nameAr: String(r.name_ar),
      nameEn: String(r.name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
    }));
  }

  private loadProfessorAdminDuties(userId: string): FacultyAdminDutyItem[] {
    const rows = this.db
      .prepare(
        `SELECT fad.*,
                u.full_name_ar as user_name_ar, u.full_name_en as user_name_en,
                ab.full_name_ar as assigned_by_name_ar, ab.full_name_en as assigned_by_name_en
         FROM faculty_admin_duties fad
         JOIN users u ON u.id = fad.user_id
         LEFT JOIN users ab ON ab.id = fad.assigned_by_user_id
         WHERE fad.user_id = ?
         ORDER BY fad.is_active DESC, fad.start_date DESC, fad.created_at DESC`
      )
      .all(userId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userFullNameAr: String(r.user_name_ar ?? ''),
      userFullNameEn: String(r.user_name_en ?? ''),
      dutyType: String(r.duty_type) as FacultyAdminDutyType,
      titleAr: String(r.title_ar),
      titleEn: String(r.title_en),
      courseEquivalentLoad: Number(r.course_equivalent_load ?? 0),
      weeklyHours: Number(r.weekly_hours ?? 0),
      decreeRef: String(r.decree_ref),
      startDate: String(r.start_date),
      endDate: r.end_date ? String(r.end_date) : null,
      isActive: Number(r.is_active) === 1,
      notes: r.notes ? String(r.notes) : null,
      assignedByUserId: String(r.assigned_by_user_id),
      assignedByNameAr: r.assigned_by_name_ar ? String(r.assigned_by_name_ar) : undefined,
      assignedByNameEn: r.assigned_by_name_en ? String(r.assigned_by_name_en) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  private buildProfessorMetrics(
    userRow: Record<string, unknown>,
    limits: FacultyPerformanceLimits,
    thresholds: GradeScaleThresholds,
    termCode?: string
  ): {
    summary: FacultyPerformanceSummary;
    courses: FacultyCoursePerformance[];
    theses: FacultyThesisSupervisionItem[];
    adminDuties: FacultyAdminDutyItem[];
    gradeDistribution: {
      excellent: number;
      veryGood: number;
      good: number;
      fail: number;
      pending: number;
    };
    letterDistribution: FacultyPerformanceDossier['letterDistribution'];
    gradeStatusBreakdown: {
      draft: number;
      submitted: number;
      approvedByDept: number;
      lockedByCollege: number;
      underReview: number;
    };
  } {
    const userId = String(userRow.id);
    const roles = String(userRow.role_codes ?? '')
      .split(',')
      .filter(Boolean) as RoleCode[];
    const departments = this.loadProfessorDepartments(userId);

    // 1. Courses taught
    const courseRows = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.credits, c.is_remedial,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN colleges col ON col.id = d.college_id
         WHERE c.instructor_user_id = ?
         ORDER BY c.is_remedial ASC, c.code ASC`
      )
      .all(userId) as Record<string, unknown>[];

    const courses: FacultyCoursePerformance[] = [];
    const gradeDistribution = {
      excellent: 0,
      veryGood: 0,
      good: 0,
      fail: 0,
      pending: 0,
    };
    const letterDistribution: FacultyPerformanceDossier['letterDistribution'] = {
      aPlus: 0,
      a: 0,
      aMinus: 0,
      bPlus: 0,
      b: 0,
      cPlus: 0,
      c: 0,
      f: 0,
      remedialPass: 0,
      remedialFail: 0,
      barred: 0,
      pending: 0,
    };
    const totalStatusBreakdown = {
      draft: 0,
      submitted: 0,
      approvedByDept: 0,
      lockedByCollege: 0,
      underReview: 0,
    };

    let totalCredits = 0;
    let totalEnrollments = 0;
    let totalEvaluated = 0;
    let totalPassed = 0;
    let totalFailed = 0;
    let totalBarred = 0;
    let totalScoreSum = 0;
    let totalScoreCount = 0;

    let totalSessions = 0;
    let totalFinalizedSessions = 0;
    let totalOpenSessions = 0;
    let totalCancelledSessions = 0;
    let totalPresent = 0;
    let totalLate = 0;
    let totalAbsent = 0;
    let totalExcused = 0;
    let totalPendingExcuses = 0;

    for (const c of courseRows) {
      const courseId = String(c.id);
      const credits = Number(c.credits);
      totalCredits += credits;

      const enrollSql = termCode
        ? `SELECT ce.id as enrollment_id, ce.term_code, ce.is_barred_from_exam,
                  g.total_score, g.is_passed, g.status
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.course_id = ? AND ce.term_code = ?`
        : `SELECT ce.id as enrollment_id, ce.term_code, ce.is_barred_from_exam,
                  g.total_score, g.is_passed, g.status
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           WHERE ce.course_id = ?`;

      const enrollments = (
        termCode
          ? this.db.prepare(enrollSql).all(courseId, termCode)
          : this.db.prepare(enrollSql).all(courseId)
      ) as Record<string, unknown>[];

      const termsSet = new Set<string>();
      const breakdown = {
        draft: 0,
        submitted: 0,
        approvedByDept: 0,
        lockedByCollege: 0,
        underReview: 0,
      };
      let evaluatedCount = 0;
      let passedCount = 0;
      let failedCount = 0;
      let pendingCount = 0;
      let barredCount = 0;
      let courseScoreSum = 0;
      let courseScoreCount = 0;

      for (const row of enrollments) {
        if (row.term_code) termsSet.add(String(row.term_code));
        const status = String(row.status) as GradeStatus;
        if (status === GradeStatus.DRAFT) breakdown.draft += 1;
        else if (status === GradeStatus.SUBMITTED_BY_INSTRUCTOR) breakdown.submitted += 1;
        else if (status === GradeStatus.APPROVED_BY_DEPT) breakdown.approvedByDept += 1;
        else if (status === GradeStatus.LOCKED_BY_COLLEGE) breakdown.lockedByCollege += 1;
        else if (status === GradeStatus.UNDER_OBJECTIVE_REVIEW) breakdown.underReview += 1;

        const isBarred = Number(row.is_barred_from_exam) === 1;
        if (isBarred) {
          barredCount += 1;
        }

        const isPassed = row.is_passed === null || row.is_passed === undefined ? null : Number(row.is_passed) === 1;
        const score = Number(row.total_score ?? 0);
        const letterInfo = computeLetterGrade({
          totalScore: score,
          isPassed,
          isRemedial: Number(c.is_remedial) === 1,
          isBarredFromExam: isBarred,
          status,
          thresholds,
        });

        switch (letterInfo.code) {
          case 'A+':
            letterDistribution.aPlus += 1;
            break;
          case 'A':
            letterDistribution.a += 1;
            break;
          case 'A-':
            letterDistribution.aMinus += 1;
            break;
          case 'B+':
            letterDistribution.bPlus += 1;
            break;
          case 'B':
            letterDistribution.b += 1;
            break;
          case 'C+':
            letterDistribution.cPlus += 1;
            break;
          case 'C':
            letterDistribution.c += 1;
            break;
          case 'F':
            letterDistribution.f += 1;
            break;
          case 'P':
            letterDistribution.remedialPass += 1;
            break;
          case 'NP':
            letterDistribution.remedialFail += 1;
            break;
          case 'DN':
            letterDistribution.barred += 1;
            break;
          case 'IP':
            letterDistribution.pending += 1;
            break;
        }

        if (isPassed === null) {
          pendingCount += 1;
          gradeDistribution.pending += 1;
        } else {
          evaluatedCount += 1;
          courseScoreSum += score;
          courseScoreCount += 1;
          totalScoreSum += score;
          totalScoreCount += 1;
          if (isPassed) {
            passedCount += 1;
            if (score >= (thresholds.excellentMin ?? 85)) gradeDistribution.excellent += 1;
            else if (score >= (thresholds.veryGoodMin ?? 75)) gradeDistribution.veryGood += 1;
            else gradeDistribution.good += 1;
          } else {
            failedCount += 1;
            gradeDistribution.fail += 1;
          }
        }
      }

      totalStatusBreakdown.draft += breakdown.draft;
      totalStatusBreakdown.submitted += breakdown.submitted;
      totalStatusBreakdown.approvedByDept += breakdown.approvedByDept;
      totalStatusBreakdown.lockedByCollege += breakdown.lockedByCollege;
      totalStatusBreakdown.underReview += breakdown.underReview;

      totalEnrollments += enrollments.length;
      totalEvaluated += evaluatedCount;
      totalPassed += passedCount;
      totalFailed += failedCount;
      totalBarred += barredCount;

      // Attendance sessions on this course
      const sessSql = termCode
        ? `SELECT id, status, term_code FROM attendance_sessions WHERE course_id = ? AND term_code = ?`
        : `SELECT id, status, term_code FROM attendance_sessions WHERE course_id = ?`;
      const sessRows = (
        termCode
          ? this.db.prepare(sessSql).all(courseId, termCode)
          : this.db.prepare(sessSql).all(courseId)
      ) as { id: string; status: string; term_code: string }[];

      let cTotalSess = 0;
      let cFinSess = 0;
      let cOpenSess = 0;
      let cCancSess = 0;
      const finalizedSessionIds: string[] = [];

      for (const s of sessRows) {
        if (s.term_code) termsSet.add(String(s.term_code));
        cTotalSess += 1;
        if (s.status === 'FINALIZED') {
          cFinSess += 1;
          finalizedSessionIds.push(s.id);
        } else if (s.status === 'OPEN') {
          cOpenSess += 1;
        } else if (s.status === 'CANCELLED') {
          cCancSess += 1;
        }
      }

      totalSessions += cTotalSess;
      totalFinalizedSessions += cFinSess;
      totalOpenSessions += cOpenSess;
      totalCancelledSessions += cCancSess;

      let cPresent = 0;
      let cLate = 0;
      let cAbsent = 0;
      let cExcused = 0;

      if (finalizedSessionIds.length > 0) {
        const placeholders = finalizedSessionIds.map(() => '?').join(', ');
        const attRows = this.db
          .prepare(
            `SELECT status, COUNT(*) as cnt
             FROM attendance_records
             WHERE session_id IN (${placeholders})
             GROUP BY status`
          )
          .all(...finalizedSessionIds) as { status: string; cnt: number }[];
        for (const a of attRows) {
          if (a.status === 'PRESENT') cPresent += Number(a.cnt);
          else if (a.status === 'LATE') cLate += Number(a.cnt);
          else if (a.status === 'ABSENT') cAbsent += Number(a.cnt);
          else if (a.status === 'EXCUSED') cExcused += Number(a.cnt);
        }
      }

      totalPresent += cPresent;
      totalLate += cLate;
      totalAbsent += cAbsent;
      totalExcused += cExcused;

      const cAttTotal = cPresent + cLate + cAbsent + cExcused;
      const courseAttendanceRate =
        cAttTotal > 0 ? roundTwo(((cPresent + cLate + cExcused) / cAttTotal) * 100) : null;

      // Pending excuse petitions for this course
      const excSql = termCode
        ? `SELECT COUNT(*) as cnt
           FROM attendance_excuse_requests er
           JOIN attendance_records ar ON ar.id = er.attendance_record_id
           JOIN attendance_sessions s ON s.id = ar.session_id
           WHERE s.course_id = ? AND s.term_code = ? AND er.status = 'PENDING'`
        : `SELECT COUNT(*) as cnt
           FROM attendance_excuse_requests er
           JOIN attendance_records ar ON ar.id = er.attendance_record_id
           JOIN attendance_sessions s ON s.id = ar.session_id
           WHERE s.course_id = ? AND er.status = 'PENDING'`;
      const pendingExcusesRow = (
        termCode
          ? this.db.prepare(excSql).get(courseId, termCode)
          : this.db.prepare(excSql).get(courseId)
      ) as { cnt: number } | undefined;
      const cPendingExcuses = Number(pendingExcusesRow?.cnt ?? 0);
      totalPendingExcuses += cPendingExcuses;

      const submittedOrHigher = enrollments.length - breakdown.draft;
      const gradeCompletionRatePct =
        enrollments.length > 0 ? roundTwo((submittedOrHigher / enrollments.length) * 100) : 0;

      const courseAvgScore =
        courseScoreCount > 0 ? roundTwo(courseScoreSum / courseScoreCount) : null;

      courses.push({
        courseId,
        code: String(c.code),
        titleAr: String(c.title_ar),
        titleEn: String(c.title_en),
        credits,
        isRemedial: Number(c.is_remedial) === 1,
        departmentId: String(c.department_id),
        departmentNameAr: String(c.department_name_ar),
        departmentNameEn: String(c.department_name_en),
        collegeId: String(c.college_id),
        collegeNameAr: String(c.college_name_ar),
        collegeNameEn: String(c.college_name_en),
        terms: Array.from(termsSet).sort(),
        enrolledCount: enrollments.length,
        evaluatedCount,
        passedCount,
        failedCount,
        pendingCount,
        barredCount,
        passRatePct: evaluatedCount > 0 ? roundTwo((passedCount / evaluatedCount) * 100) : null,
        averageScore: courseAvgScore,
        averageLetterGrade:
          courseAvgScore !== null
            ? computeLetterGrade({
                totalScore: courseAvgScore,
                isPassed: courseAvgScore >= (thresholds.minCoursePassGrade ?? 65),
                isRemedial: Number(c.is_remedial) === 1,
                isBarredFromExam: false,
                thresholds,
              }).code
            : null,
        gradeCompletionRatePct,
        gradeStatusBreakdown: breakdown,
        totalSessions: cTotalSess,
        finalizedSessions: cFinSess,
        openSessions: cOpenSess,
        cancelledSessions: cCancSess,
        averageAttendanceRatePct: courseAttendanceRate,
        pendingExcusesCount: cPendingExcuses,
      });
    }

    // Also include attendance sessions opened directly by this user on courses where instructor_user_id might differ
    const extraReviewedRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM attendance_excuse_requests
         WHERE reviewed_by_user_id = ?`
      )
      .get(userId) as { cnt: number } | undefined;
    const excusesReviewedCount = Number(extraReviewedRow?.cnt ?? 0);

    // 2. Supervised theses & periodic reports
    const thesisRows = this.db
      .prepare(
        `SELECT t.id as thesis_id, t.student_id, t.title_ar, t.title_en,
                t.proposal_approved_at, t.plagiarism_pct, t.is_ready_for_defense,
                t.defense_date, t.verdict,
                sa.role_type,
                s.registration_no, s.current_state,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                ap.degree_track, ap.name_ar as program_name_ar, ap.name_en as program_name_en
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         JOIN students s ON s.id = t.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs ap ON ap.id = s.program_id
         WHERE sa.supervisor_user_id = ?
         ORDER BY s.current_state ASC, s.registration_no ASC`
      )
      .all(userId) as Record<string, unknown>[];

    const terminalSet = new Set<string>(TERMINAL_STUDENT_STATES);
    const activeStudentIds = new Set<string>();
    const theses: FacultyThesisSupervisionItem[] = [];

    let mastersCount = 0;
    let doctorateCount = 0;
    let graduatedCount = 0;
    let readyForDefenseCount = 0;
    let totalPeriodicReports = 0;
    let satisfactoryReportsCount = 0;
    let unsatisfactoryReportsCount = 0;
    let latestCompletionSum = 0;
    let latestCompletionCount = 0;
    let plagiarismSum = 0;
    let plagiarismCount = 0;
    let plagiarismViolationsCount = 0;

    for (const tr of thesisRows) {
      const thesisId = String(tr.thesis_id);
      const studentId = String(tr.student_id);
      const currentState = String(tr.current_state) as StudentLifecycleState;
      const degreeTrack = String(tr.degree_track) as DegreeTrack;

      if (!terminalSet.has(currentState)) {
        activeStudentIds.add(studentId);
      }
      if (currentState === StudentLifecycleState.GRADUATED) {
        graduatedCount += 1;
      }
      if (degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS) mastersCount += 1;
      else if (degreeTrack === DegreeTrack.DOCTORATE) doctorateCount += 1;

      if (Number(tr.is_ready_for_defense) === 1) {
        readyForDefenseCount += 1;
      }

      const plagPct =
        tr.plagiarism_pct !== null && tr.plagiarism_pct !== undefined
          ? Number(tr.plagiarism_pct)
          : null;
      if (plagPct !== null) {
        plagiarismSum += plagPct;
        plagiarismCount += 1;
        if (plagPct > limits.plagiarismCeilingPct) {
          plagiarismViolationsCount += 1;
        }
      }

      const prRows = this.db
        .prepare(
          `SELECT report_term, completion_pct, is_satisfactory, submitted_at
           FROM periodic_reports
           WHERE thesis_id = ?
           ORDER BY submitted_at DESC`
        )
        .all(thesisId) as {
        report_term: string;
        completion_pct: number;
        is_satisfactory: number;
        submitted_at: string;
      }[];

      let thSat = 0;
      let thUnsat = 0;
      for (const pr of prRows) {
        if (Number(pr.is_satisfactory) === 1) thSat += 1;
        else thUnsat += 1;
      }

      totalPeriodicReports += prRows.length;
      satisfactoryReportsCount += thSat;
      unsatisfactoryReportsCount += thUnsat;

      const latestCompletionPct = prRows.length > 0 ? Number(prRows[0].completion_pct) : null;
      const latestReportTerm = prRows.length > 0 ? String(prRows[0].report_term) : null;

      if (latestCompletionPct !== null) {
        latestCompletionSum += latestCompletionPct;
        latestCompletionCount += 1;
      }

      theses.push({
        thesisId,
        studentId,
        registrationNo: String(tr.registration_no),
        studentNameAr: String(tr.student_name_ar),
        studentNameEn: String(tr.student_name_en),
        degreeTrack,
        programNameAr: String(tr.program_name_ar),
        programNameEn: String(tr.program_name_en),
        currentState,
        roleType: String(tr.role_type) as 'PRIMARY' | 'CO_SUPERVISOR',
        titleAr: String(tr.title_ar),
        titleEn: String(tr.title_en),
        proposalApprovedAt: tr.proposal_approved_at ? String(tr.proposal_approved_at) : null,
        plagiarismPct: plagPct,
        isReadyForDefense: Number(tr.is_ready_for_defense) === 1,
        defenseDate: tr.defense_date ? String(tr.defense_date) : null,
        verdict: tr.verdict ? (String(tr.verdict) as DefenseVerdict) : null,
        periodicReportsCount: prRows.length,
        satisfactoryReportsCount: thSat,
        unsatisfactoryReportsCount: thUnsat,
        latestCompletionPct,
        latestReportTerm,
      });
    }

    const adminDuties = this.loadProfessorAdminDuties(userId);
    const activeAdminDuties = adminDuties.filter((d) => d.isActive);
    const adminCourseEquiv = roundTwo(
      activeAdminDuties.reduce((sum, d) => sum + Number(d.courseEquivalentLoad || 0), 0)
    );
    const adminWeeklyHours = activeAdminDuties.reduce(
      (sum, d) => sum + Number(d.weeklyHours || 0),
      0
    );
    const effectiveTeachingLoad = roundTwo(courseRows.length + adminCourseEquiv);

    const teachingLoadStatus = computeLoadStatus(courseRows.length, limits.maxCoursesPerLecturer);
    const effectiveTeachingLoadStatus = computeLoadStatus(
      effectiveTeachingLoad,
      limits.maxCoursesPerLecturer
    );
    const supervisionLoadStatus = computeLoadStatus(
      activeStudentIds.size,
      limits.maxConcurrentSupervisedStudents
    );

    const totalAttRecs = totalPresent + totalLate + totalAbsent + totalExcused;
    const averageAttendanceRatePct =
      totalAttRecs > 0
        ? roundTwo(((totalPresent + totalLate + totalExcused) / totalAttRecs) * 100)
        : null;

    const gradeCompletionRatePct =
      totalEnrollments > 0
        ? roundTwo(((totalEnrollments - totalStatusBreakdown.draft) / totalEnrollments) * 100)
        : 0;

    let alertsCount = 0;
    if (
      teachingLoadStatus === 'EXCEEDS_CAP' ||
      effectiveTeachingLoadStatus === 'EXCEEDS_CAP'
    ) {
      alertsCount += 1;
    }
    if (supervisionLoadStatus === 'EXCEEDS_CAP') alertsCount += 1;
    if (totalStatusBreakdown.draft > 0) alertsCount += 1;
    if (totalOpenSessions > 0) alertsCount += 1;
    if (totalPendingExcuses > 0) alertsCount += 1;
    if (plagiarismViolationsCount > 0) alertsCount += 1;

    const overallAvgScore =
      totalScoreCount > 0 ? roundTwo(totalScoreSum / totalScoreCount) : null;
    const passRatePct = totalEvaluated > 0 ? roundTwo((totalPassed / totalEvaluated) * 100) : null;
    const satisfactoryRatePct =
      totalPeriodicReports > 0
        ? roundTwo((satisfactoryReportsCount / totalPeriodicReports) * 100)
        : null;

    const performanceRate = computePerformanceRateBreakdown({
      totalEnrollments,
      evaluatedCount: totalEvaluated,
      passRatePct,
      gradeCompletionRatePct,
      averageAttendanceRatePct,
      thesesCount: theses.length,
      satisfactoryRatePct,
      plagiarismViolationsCount,
      exceedsTeachingCap:
        teachingLoadStatus === 'EXCEEDS_CAP' || effectiveTeachingLoadStatus === 'EXCEEDS_CAP',
      exceedsSupervisionCap: supervisionLoadStatus === 'EXCEEDS_CAP',
      pendingDraftGrades: totalStatusBreakdown.draft,
      openSessions: totalOpenSessions,
      pendingExcusesCount: totalPendingExcuses,
    });

    const summary: FacultyPerformanceSummary = {
      userId,
      email: String(userRow.email),
      nationalId: String(userRow.national_id),
      fullNameAr: String(userRow.full_name_ar),
      fullNameEn: String(userRow.full_name_en),
      academicRankAr: String(userRow.academic_rank_ar),
      academicRankEn: String(userRow.academic_rank_en),
      roles,
      departments,
      teaching: {
        coursesCount: courseRows.length,
        maxCoursesPerLecturer: limits.maxCoursesPerLecturer,
        loadStatus: teachingLoadStatus,
        totalCredits,
        totalEnrollments,
        evaluatedCount: totalEvaluated,
        passedCount: totalPassed,
        failedCount: totalFailed,
        barredCount: totalBarred,
        passRatePct,
        averageScore: overallAvgScore,
        averageLetterGrade:
          overallAvgScore !== null
            ? computeGpaLetterGrade(overallAvgScore, thresholds).code
            : null,
        gradeCompletionRatePct,
        pendingDraftGrades: totalStatusBreakdown.draft,
        underReviewGrades: totalStatusBreakdown.underReview,
      },
      administrative: {
        activeDutiesCount: activeAdminDuties.length,
        totalDutiesCount: adminDuties.length,
        courseEquivalentLoad: adminCourseEquiv,
        weeklyHours: adminWeeklyHours,
        effectiveTeachingLoad,
        effectiveTeachingLoadStatus,
        duties: adminDuties,
      },
      attendance: {
        totalSessions,
        finalizedSessions: totalFinalizedSessions,
        openSessions: totalOpenSessions,
        cancelledSessions: totalCancelledSessions,
        presentCount: totalPresent,
        lateCount: totalLate,
        absentCount: totalAbsent,
        excusedCount: totalExcused,
        averageAttendanceRatePct,
        pendingExcusesCount: totalPendingExcuses,
        excusesReviewedCount,
      },
      supervision: {
        activeSupervisedCount: activeStudentIds.size,
        maxConcurrentSupervisedStudents: limits.maxConcurrentSupervisedStudents,
        loadStatus: supervisionLoadStatus,
        totalSupervisedCount: theses.length,
        mastersCount,
        doctorateCount,
        graduatedCount,
        readyForDefenseCount,
        totalPeriodicReports,
        satisfactoryReportsCount,
        unsatisfactoryReportsCount,
        satisfactoryRatePct,
        avgThesisCompletionPct:
          latestCompletionCount > 0
            ? roundTwo(latestCompletionSum / latestCompletionCount)
            : null,
        avgPlagiarismPct: plagiarismCount > 0 ? roundTwo(plagiarismSum / plagiarismCount) : null,
        plagiarismViolationsCount,
      },
      alertsCount,
      performanceRate,
    };

    return {
      summary,
      courses,
      theses,
      adminDuties,
      gradeDistribution,
      letterDistribution,
      gradeStatusBreakdown: totalStatusBreakdown,
    };
  }

  private isProfessorVisibleInScope(
    summary: FacultyPerformanceSummary,
    scope: ReturnType<FacultyPerformanceService['getActorScopeFilter']>,
    actorUserId: string
  ): boolean {
    if (scope.mode === 'ALL') return true;
    if (scope.mode === 'SELF') return summary.userId === actorUserId;
    if (scope.mode === 'COLLEGE') {
      return summary.departments.some((d) => scope.collegeIds.has(d.collegeId));
    }
    if (scope.mode === 'DEPARTMENT') {
      return summary.departments.some((d) => scope.departmentIds.has(d.id));
    }
    return false;
  }

  private buildSectionAttendanceTrends(params: {
    actor: AuthenticatedActor;
    scope: ReturnType<FacultyPerformanceService['getActorScopeFilter']>;
    limits: FacultyPerformanceLimits;
    warningThresholdPct: number;
    termCode?: string;
    departmentIdFilter?: string;
  }): SectionAttendanceTrendsPayload {
    const requestedTerm = params.termCode?.trim() || '';

    const currentTermRow = requestedTerm
      ? (this.db
          .prepare(
            `SELECT label_ar, label_en, classes_start, start_date, classes_end, end_date
             FROM academic_terms
             WHERE label_ar = ? OR label_en = ? OR code = ?
             LIMIT 1`
          )
          .get(requestedTerm, requestedTerm, requestedTerm) as
          | {
              label_ar: string;
              label_en: string;
              classes_start: string | null;
              start_date: string | null;
              classes_end: string | null;
              end_date: string | null;
            }
          | undefined)
      : (this.db
          .prepare(
            `SELECT label_ar, label_en, classes_start, start_date, classes_end, end_date
             FROM academic_terms
             WHERE is_current = 1
             ORDER BY sort_order DESC
             LIMIT 1`
          )
          .get() as
          | {
              label_ar: string;
              label_en: string;
              classes_start: string | null;
              start_date: string | null;
              classes_end: string | null;
              end_date: string | null;
            }
          | undefined);

    const targetTermCode =
      requestedTerm || currentTermRow?.label_ar || 'خريف 2026';

    const rows = this.db
      .prepare(
        `SELECT s.id as session_id,
                s.course_id,
                s.term_code,
                s.session_number,
                s.opened_at,
                s.finalized_at,
                s.topic_ar,
                s.topic_en,
                s.opened_by_user_id,
                CASE
                  WHEN UPPER(COALESCE(s.section_code, 'ALL')) = 'ALL'
                    THEN UPPER(COALESCE(ce.section_code, 'SEC-A'))
                  ELSE UPPER(COALESCE(s.section_code, 'SEC-A'))
                END as resolved_section,
                c.code as course_code,
                c.title_ar as course_title_ar,
                c.title_en as course_title_en,
                c.department_id,
                c.instructor_user_id,
                d.name_ar as department_name_ar,
                d.name_en as department_name_en,
                d.college_id,
                COALESCE(u.full_name_ar, '') as instructor_name_ar,
                COALESCE(u.full_name_en, '') as instructor_name_en,
                SUM(CASE WHEN ar.status = 'PRESENT' THEN 1 ELSE 0 END) as present_cnt,
                SUM(CASE WHEN ar.status = 'LATE' THEN 1 ELSE 0 END) as late_cnt,
                SUM(CASE WHEN ar.status = 'ABSENT' THEN 1 ELSE 0 END) as absent_cnt,
                SUM(CASE WHEN ar.status = 'EXCUSED' THEN 1 ELSE 0 END) as excused_cnt,
                COUNT(ar.id) as total_cnt
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         JOIN attendance_records ar ON ar.session_id = s.id
         JOIN course_enrollments ce ON ce.id = ar.enrollment_id
         WHERE s.term_code = ?
           AND s.status = 'FINALIZED'
         GROUP BY s.id, resolved_section
         ORDER BY s.opened_at ASC, s.session_number ASC`
      )
      .all(targetTermCode) as Record<string, unknown>[];

    const enrollmentCountsRows = this.db
      .prepare(
        `SELECT course_id, UPPER(COALESCE(section_code, 'SEC-A')) as section_code, COUNT(*) as cnt
         FROM course_enrollments
         WHERE term_code = ?
         GROUP BY course_id, UPPER(COALESCE(section_code, 'SEC-A'))`
      )
      .all(targetTermCode) as { course_id: string; section_code: string; cnt: number }[];

    const enrolledCountMap = new Map<string, number>();
    for (const r of enrollmentCountsRows) {
      enrolledCountMap.set(`${r.course_id}::${r.section_code}`, Number(r.cnt ?? 0));
    }

    const grouped = new Map<
      string,
      {
        courseId: string;
        courseCode: string;
        courseTitleAr: string;
        courseTitleEn: string;
        sectionCode: string;
        departmentId: string;
        departmentNameAr: string;
        departmentNameEn: string;
        collegeId: string;
        instructorUserId: string | null;
        instructorNameAr: string;
        instructorNameEn: string;
        termCode: string;
        sessions: Record<string, unknown>[];
      }
    >();

    for (const r of rows) {
      const departmentId = String(r.department_id);
      const collegeId = String(r.college_id);
      const instructorUserId = r.instructor_user_id ? String(r.instructor_user_id) : null;
      const openedByUserId = r.opened_by_user_id ? String(r.opened_by_user_id) : null;

      if (params.scope.mode === 'COLLEGE' && !params.scope.collegeIds.has(collegeId)) {
        continue;
      }
      if (params.scope.mode === 'DEPARTMENT' && !params.scope.departmentIds.has(departmentId)) {
        continue;
      }
      if (
        params.scope.mode === 'SELF' &&
        instructorUserId !== params.actor.userId &&
        openedByUserId !== params.actor.userId
      ) {
        continue;
      }
      if (params.departmentIdFilter && departmentId !== params.departmentIdFilter) {
        continue;
      }

      const courseId = String(r.course_id);
      const sectionCode = String(r.resolved_section || 'SEC-A');
      const key = `${courseId}::${sectionCode}`;
      if (!grouped.has(key)) {
        grouped.set(key, {
          courseId,
          courseCode: String(r.course_code),
          courseTitleAr: String(r.course_title_ar),
          courseTitleEn: String(r.course_title_en),
          sectionCode,
          departmentId,
          departmentNameAr: String(r.department_name_ar),
          departmentNameEn: String(r.department_name_en),
          collegeId,
          instructorUserId,
          instructorNameAr: String(r.instructor_name_ar || ''),
          instructorNameEn: String(r.instructor_name_en || ''),
          termCode: String(r.term_code),
          sessions: [],
        });
      }
      grouped.get(key)!.sessions.push(r);
    }

    const sections: CourseSectionAttendanceTrendSeries[] = [];
    const maxAbsencePct = params.limits.maxAbsencePct;
    const warningThresholdPct = params.warningThresholdPct;

    for (const [sectionKey, bucket] of grouped.entries()) {
      let cumPresent = 0;
      let cumLate = 0;
      let cumAbsent = 0;
      let cumExcused = 0;
      let cumTotal = 0;

      const points: SectionAttendanceTrendPoint[] = [];
      for (const s of bucket.sessions) {
        const present = Number(s.present_cnt ?? 0);
        const late = Number(s.late_cnt ?? 0);
        const absent = Number(s.absent_cnt ?? 0);
        const excused = Number(s.excused_cnt ?? 0);
        const total = Number(s.total_cnt ?? 0);
        if (total <= 0) continue;

        cumPresent += present;
        cumLate += late;
        cumAbsent += absent;
        cumExcused += excused;
        cumTotal += total;

        const sessionDate = String(s.opened_at ?? '').slice(0, 10);
        const sessionNumber = Number(s.session_number ?? points.length + 1);
        const sessionAttendanceRatePct = roundTwo(((present + late + excused) / total) * 100);
        const cumulativeAttendanceRatePct = roundTwo(
          ((cumPresent + cumLate + cumExcused) / cumTotal) * 100
        );
        const cumulativeAbsenceRatePct = roundTwo((cumAbsent / cumTotal) * 100);
        const shortDate = sessionDate.length === 10 ? sessionDate.slice(5) : sessionDate;

        points.push({
          sessionNumber,
          sessionDate,
          label: `S${sessionNumber} (${shortDate})`,
          topicAr: s.topic_ar ? String(s.topic_ar) : null,
          topicEn: s.topic_en ? String(s.topic_en) : null,
          sessionAttendanceRatePct,
          cumulativeAttendanceRatePct,
          cumulativeAbsenceRatePct,
          presentCount: present,
          lateCount: late,
          absentCount: absent,
          excusedCount: excused,
          totalCount: total,
        });
      }

      if (points.length === 0) continue;

      const lastPoint = points[points.length - 1];
      let riskStatus: SectionAttendanceRiskStatus = 'NORMAL';
      if (lastPoint.cumulativeAbsenceRatePct >= maxAbsencePct) {
        riskStatus = 'AT_OR_OVER_BARRIER';
      } else if (lastPoint.cumulativeAbsenceRatePct >= warningThresholdPct) {
        riskStatus = 'APPROACHING_BARRIER';
      }

      sections.push({
        sectionKey,
        courseId: bucket.courseId,
        courseCode: bucket.courseCode,
        courseTitleAr: bucket.courseTitleAr,
        courseTitleEn: bucket.courseTitleEn,
        sectionCode: bucket.sectionCode,
        departmentId: bucket.departmentId,
        departmentNameAr: bucket.departmentNameAr,
        departmentNameEn: bucket.departmentNameEn,
        collegeId: bucket.collegeId,
        instructorUserId: bucket.instructorUserId,
        instructorNameAr: bucket.instructorNameAr,
        instructorNameEn: bucket.instructorNameEn,
        termCode: bucket.termCode,
        sessionsCount: points.length,
        finalizedSessionsCount: points.length,
        enrolledCount: enrolledCountMap.get(sectionKey) ?? 0,
        latestAttendanceRatePct: lastPoint.cumulativeAttendanceRatePct,
        latestAbsenceRatePct: lastPoint.cumulativeAbsenceRatePct,
        riskStatus,
        points,
      });
    }

    const riskRank: Record<SectionAttendanceRiskStatus, number> = {
      AT_OR_OVER_BARRIER: 0,
      APPROACHING_BARRIER: 1,
      NORMAL: 2,
    };
    sections.sort((a, b) => {
      const rankDiff = riskRank[a.riskStatus] - riskRank[b.riskStatus];
      if (rankDiff !== 0) return rankDiff;
      if (b.latestAbsenceRatePct !== a.latestAbsenceRatePct) {
        return b.latestAbsenceRatePct - a.latestAbsenceRatePct;
      }
      return `${a.courseCode}-${a.sectionCode}`.localeCompare(`${b.courseCode}-${b.sectionCode}`);
    });

    return {
      termCode: targetTermCode,
      termLabelAr: currentTermRow?.label_ar || targetTermCode,
      termLabelEn: currentTermRow?.label_en || targetTermCode,
      termStartDate: currentTermRow?.classes_start || currentTermRow?.start_date || null,
      termEndDate: currentTermRow?.classes_end || currentTermRow?.end_date || null,
      maxAbsencePct,
      warningThresholdPct,
      sections,
    };
  }

  getOverview(params: {
    actor: AuthenticatedActor;
    termCode?: string;
    departmentId?: string;
  }): FacultyPerformanceOverviewResponse {
    const scope = this.getActorScopeFilter(params.actor);
    const academicParams = getAcademicParameters(this.db);
    const limits = this.getLimits();
    const termCode = params.termCode?.trim() || undefined;
    const departmentIdFilter = params.departmentId?.trim() || undefined;

    const userRows = this.loadProfessorUserRows();
    const professors: FacultyPerformanceSummary[] = [];

    for (const userRow of userRows) {
      const built = this.buildProfessorMetrics(userRow, limits, academicParams, termCode);
      if (!this.isProfessorVisibleInScope(built.summary, scope, params.actor.userId)) {
        continue;
      }
      if (
        departmentIdFilter &&
        !built.summary.departments.some((d) => d.id === departmentIdFilter)
      ) {
        continue;
      }
      professors.push(built.summary);
    }

    const allDepartments = this.getDepartmentsList().filter((d) => {
      if (scope.mode === 'COLLEGE') return scope.collegeIds.has(d.collegeId);
      if (scope.mode === 'DEPARTMENT') return scope.departmentIds.has(d.id);
      return true;
    });

    const sectionAttendanceTrends = this.buildSectionAttendanceTrends({
      actor: params.actor,
      scope,
      limits,
      warningThresholdPct: academicParams.absenceWarningPct ?? 15,
      termCode,
      departmentIdFilter,
    });

    return {
      professors,
      availableTerms: this.getAvailableTerms(),
      departments: allDepartments,
      limits,
      sectionAttendanceTrends,
      generatedAt: new Date().toISOString(),
    };
  }

  getProfessorDossier(params: {
    actor: AuthenticatedActor;
    professorId: string;
    termCode?: string;
  }): FacultyPerformanceDossier {
    const scope = this.getActorScopeFilter(params.actor);
    const academicParams = getAcademicParameters(this.db);
    const limits = this.getLimits();
    const termCode = params.termCode?.trim() || undefined;

    const userRow = this.db
      .prepare(
        `SELECT u.id, u.email, u.national_id, u.full_name_ar, u.full_name_en,
                u.academic_rank_ar, u.academic_rank_en,
                GROUP_CONCAT(DISTINCT ur.role_code) as role_codes
         FROM users u
         LEFT JOIN user_roles ur ON ur.user_id = u.id
         WHERE u.id = ?
         GROUP BY u.id`
      )
      .get(params.professorId) as Record<string, unknown> | undefined;

    if (!userRow) {
      throw new Decree501Error(
        404,
        'PROFESSOR_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    const built = this.buildProfessorMetrics(userRow, limits, academicParams, termCode);
    if (!this.isProfessorVisibleInScope(built.summary, scope, params.actor.userId)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'هذا الأستاذ خارج النطاق الإداري المخصص لك.',
        'Access denied: faculty member is outside your administrative scope.'
      );
    }

    const auditRows = this.db
      .prepare(
        `SELECT a.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         WHERE a.user_id = ?
           AND a.action NOT IN ('LOGIN_SUCCESS')
         ORDER BY a.created_at DESC
         LIMIT 12`
      )
      .all(params.professorId) as Record<string, unknown>[];

    const recentAuditActions: AuditLogEntry[] = auditRows.map((a) => {
      let oldValues: Record<string, unknown> | null = null;
      let newValues: Record<string, unknown> | null = null;
      try {
        oldValues = a.old_values ? (JSON.parse(String(a.old_values)) as Record<string, unknown>) : null;
      } catch {
        oldValues = null;
      }
      try {
        newValues = a.new_values ? (JSON.parse(String(a.new_values)) as Record<string, unknown>) : null;
      } catch {
        newValues = null;
      }
      return {
        id: String(a.id),
        userId: String(a.user_id),
        actorNameAr: String(a.actor_name_ar),
        actorNameEn: String(a.actor_name_en),
        roleUsed: String(a.role_used),
        action: String(a.action),
        entityType: String(a.entity_type),
        entityId: String(a.entity_id),
        oldValues,
        newValues,
        decreeRef: a.decree_ref ? String(a.decree_ref) : null,
        ipAddress: String(a.ip_address),
        createdAt: String(a.created_at),
      };
    });

    return {
      summary: built.summary,
      limits,
      gradeDistribution: built.gradeDistribution,
      letterDistribution: built.letterDistribution,
      gradeStatusBreakdown: built.gradeStatusBreakdown,
      courses: built.courses,
      theses: built.theses,
      adminDuties: built.adminDuties,
      recentAuditActions,
      availableTerms: this.getAvailableTerms(),
      generatedAt: new Date().toISOString(),
    };
  }

  private assertFacultyScopeForMutation(actor: AuthenticatedActor, targetUserId: string) {
    const scope = this.getActorScopeFilter(actor);
    if (scope.mode === 'ALL') return;
    if (scope.mode === 'SELF') {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'لا يملك عضو هيئة التدريس صلاحية إسناد أو تعديل المهام الإدارية لنفسه.',
        'Faculty members cannot self-assign or modify their own administrative workload duties.'
      );
    }

    const collegeIds = new Set<string>();
    const departmentIds = new Set<string>();

    for (const d of this.loadProfessorDepartments(targetUserId)) {
      collegeIds.add(d.collegeId);
      departmentIds.add(d.id);
    }

    const explicitScopes = this.db
      .prepare('SELECT scope_level, target_id FROM user_scopes WHERE user_id = ?')
      .all(targetUserId) as Array<{ scope_level: string; target_id: string }>;

    for (const sc of explicitScopes) {
      if (sc.scope_level === ScopeLevel.COLLEGE && sc.target_id) {
        collegeIds.add(sc.target_id);
      } else if (sc.scope_level === ScopeLevel.DEPARTMENT && sc.target_id) {
        departmentIds.add(sc.target_id);
        const deptRow = this.db
          .prepare('SELECT college_id FROM departments WHERE id = ?')
          .get(sc.target_id) as { college_id: string } | undefined;
        if (deptRow?.college_id) {
          collegeIds.add(deptRow.college_id);
        }
      }
    }

    const inScope =
      scope.mode === 'COLLEGE'
        ? Array.from(collegeIds).some((cid) => scope.collegeIds.has(cid))
        : Array.from(departmentIds).some((did) => scope.departmentIds.has(did));

    if (!inScope) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'عضو هيئة التدريس خارج النطاق الإداري المخصص لك.',
        'Faculty member is outside your assigned college/department scope.'
      );
    }
  }

  assignAdminDuty(params: {
    actor: AuthenticatedActor;
    userId: string;
    dutyType: FacultyAdminDutyType;
    titleAr: string;
    titleEn: string;
    courseEquivalentLoad: number;
    weeklyHours: number;
    decreeRef: string;
    startDate: string;
    endDate?: string | null;
    notes?: string | null;
    ipAddress?: string;
  }): FacultyAdminDutyItem {
    const allowedTypes = new Set<FacultyAdminDutyType>([
      'DEPT_HEAD',
      'GRAD_COORDINATOR',
      'COLLEGE_DEAN',
      'VP_ACADEMIC',
      'QA_COMMITTEE',
      'SCIENTIFIC_COMMITTEE',
      'EXAM_CONTROL',
      'OTHER',
    ]);
    if (!allowedTypes.has(params.dutyType)) {
      throw new Decree501Error(
        400,
        'INVALID_DUTY_TYPE',
        'نوع المهمة الإدارية غير معتمد.',
        'Unsupported administrative duty type.'
      );
    }

    const userRow = this.db
      .prepare('SELECT id, full_name_ar, full_name_en FROM users WHERE id = ?')
      .get(params.userId) as { id: string; full_name_ar: string; full_name_en: string } | undefined;
    if (!userRow) {
      throw new Decree501Error(
        404,
        'PROFESSOR_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty user not found.'
      );
    }

    this.assertFacultyScopeForMutation(params.actor, params.userId);

    const titleAr = params.titleAr.trim().slice(0, 160);
    const titleEn = (params.titleEn.trim() || titleAr).slice(0, 160);
    const decreeRef = params.decreeRef.trim().slice(0, 80);
    const startDate = params.startDate.trim().slice(0, 32);
    const endDate = params.endDate?.trim().slice(0, 32) || null;
    const notes = params.notes?.trim().slice(0, 500) || null;

    if (titleAr.length < 3 || decreeRef.length < 3 || !startDate) {
      throw new Decree501Error(
        400,
        'INVALID_ADMIN_DUTY_INPUT',
        'يرجى إدخال مسمى المهمة الإدارية ورقم القرار وتاريخ التكليف.',
        'Duty title, official decree reference, and start date are required.'
      );
    }

    const equivLoad = Number(params.courseEquivalentLoad);
    const weeklyHrs = Math.round(Number(params.weeklyHours));
    if (!Number.isFinite(equivLoad) || equivLoad < 0.25 || equivLoad > 4) {
      throw new Decree501Error(
        400,
        'INVALID_EQUIVALENT_LOAD',
        'معادل العبء التدريسي للمهمة الإدارية يجب أن يكون بين 0.25 و 4 مقررات.',
        'Administrative course-equivalent load must be between 0.25 and 4.0 courses.'
      );
    }
    if (!Number.isFinite(weeklyHrs) || weeklyHrs < 1 || weeklyHrs > 40) {
      throw new Decree501Error(
        400,
        'INVALID_WEEKLY_HOURS',
        'الساعات الأسبوعية للمهمة الإدارية يجب أن تكون بين 1 و 40 ساعة.',
        'Administrative weekly hours must be between 1 and 40.'
      );
    }

    const normalizedEquiv = Math.round(equivLoad * 4) / 4;
    const id = `fad-${crypto.randomUUID().slice(0, 8)}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO faculty_admin_duties (
             id, user_id, duty_type, title_ar, title_en, course_equivalent_load,
             weekly_hours, decree_ref, start_date, end_date, is_active, notes, assigned_by_user_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
        )
        .run(
          id,
          params.userId,
          params.dutyType,
          titleAr,
          titleEn,
          normalizedEquiv,
          weeklyHrs,
          decreeRef,
          startDate,
          endDate,
          notes,
          params.actor.userId
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'ASSIGN_FACULTY_ADMIN_DUTY',
        entityType: 'FacultyAdminDuty',
        entityId: id,
        oldValues: null,
        newValues: {
          facultyUserId: params.userId,
          dutyType: params.dutyType,
          titleAr,
          courseEquivalentLoad: normalizedEquiv,
          weeklyHours: weeklyHrs,
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    const duties = this.loadProfessorAdminDuties(params.userId);
    const created = duties.find((d) => d.id === id);
    if (!created) {
      throw new Decree501Error(500, 'DUTY_INSERT_FAILED', 'تعذر حفظ المهمة الإدارية.', 'Failed to save duty.');
    }
    return created;
  }

  updateAdminDuty(params: {
    actor: AuthenticatedActor;
    dutyId: string;
    isActive?: boolean;
    courseEquivalentLoad?: number;
    weeklyHours?: number;
    endDate?: string | null;
    notes?: string | null;
    decreeRef?: string;
    ipAddress?: string;
  }): FacultyAdminDutyItem {
    const existing = this.db
      .prepare('SELECT * FROM faculty_admin_duties WHERE id = ?')
      .get(params.dutyId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'ADMIN_DUTY_NOT_FOUND',
        'سجل المهمة الإدارية غير موجود.',
        'Administrative duty record not found.'
      );
    }

    const userId = String(existing.user_id);
    this.assertFacultyScopeForMutation(params.actor, userId);

    const nextActive =
      params.isActive !== undefined ? (params.isActive ? 1 : 0) : Number(existing.is_active);
    const nextEquiv =
      params.courseEquivalentLoad !== undefined
        ? Math.round(Number(params.courseEquivalentLoad) * 4) / 4
        : Number(existing.course_equivalent_load);
    const nextHrs =
      params.weeklyHours !== undefined
        ? Math.round(Number(params.weeklyHours))
        : Number(existing.weekly_hours);
    const nextEndDate =
      params.endDate !== undefined
        ? params.endDate?.trim() || null
        : existing.end_date
          ? String(existing.end_date)
          : null;
    const nextNotes =
      params.notes !== undefined
        ? params.notes?.trim() || null
        : existing.notes
          ? String(existing.notes)
          : null;
    const nextDecree =
      params.decreeRef && params.decreeRef.trim().length >= 3
        ? params.decreeRef.trim()
        : String(existing.decree_ref);

    if (!Number.isFinite(nextEquiv) || nextEquiv < 0.25 || nextEquiv > 4) {
      throw new Decree501Error(
        400,
        'INVALID_EQUIVALENT_LOAD',
        'معادل العبء التدريسي للمهمة الإدارية يجب أن يكون بين 0.25 و 4 مقررات.',
        'Administrative course-equivalent load must be between 0.25 and 4.0 courses.'
      );
    }
    if (!Number.isFinite(nextHrs) || nextHrs < 1 || nextHrs > 40) {
      throw new Decree501Error(
        400,
        'INVALID_WEEKLY_HOURS',
        'الساعات الأسبوعية للمهمة الإدارية يجب أن تكون بين 1 و 40 ساعة.',
        'Administrative weekly hours must be between 1 and 40.'
      );
    }

    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE faculty_admin_duties
           SET is_active = ?, course_equivalent_load = ?, weekly_hours = ?,
               end_date = ?, notes = ?, decree_ref = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextActive, nextEquiv, nextHrs, nextEndDate, nextNotes, nextDecree, nowIso, params.dutyId);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'UPDATE_FACULTY_ADMIN_DUTY',
        entityType: 'FacultyAdminDuty',
        entityId: params.dutyId,
        oldValues: {
          isActive: Number(existing.is_active) === 1,
          courseEquivalentLoad: Number(existing.course_equivalent_load),
          weeklyHours: Number(existing.weekly_hours),
        },
        newValues: {
          isActive: nextActive === 1,
          courseEquivalentLoad: nextEquiv,
          weeklyHours: nextHrs,
        },
        decreeRef: nextDecree,
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.loadProfessorAdminDuties(userId).find((d) => d.id === params.dutyId);
    return updated!;
  }

  removeAdminDuty(params: {
    actor: AuthenticatedActor;
    dutyId: string;
    ipAddress?: string;
  }) {
    const existing = this.db
      .prepare('SELECT * FROM faculty_admin_duties WHERE id = ?')
      .get(params.dutyId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'ADMIN_DUTY_NOT_FOUND',
        'سجل المهمة الإدارية غير موجود.',
        'Administrative duty record not found.'
      );
    }

    this.assertFacultyScopeForMutation(params.actor, String(existing.user_id));

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM faculty_admin_duties WHERE id = ?').run(params.dutyId);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'REMOVE_FACULTY_ADMIN_DUTY',
        entityType: 'FacultyAdminDuty',
        entityId: params.dutyId,
        oldValues: {
          facultyUserId: String(existing.user_id),
          dutyType: String(existing.duty_type),
          courseEquivalentLoad: Number(existing.course_equivalent_load),
        },
        newValues: null,
        decreeRef: String(existing.decree_ref),
        ipAddress: params.ipAddress,
      });
    })();

    return { deleted: true, dutyId: params.dutyId };
  }
}
