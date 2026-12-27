import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  type AcademicProgramRecord,
  type CoursePrerequisiteSummary,
  type CourseRecord,
  DegreeTrack,
  type ProgramStudyPlanCourseItem,
  type ProgramStudyPlanSemesterSummary,
  type ProgramStudyPlanStudentProgress,
  type ProgramStudyPlanSummary,
  type ProgramStudyPlanWorkspaceResponse,
  RoleCode,
  type StudyPlanRequirementType,
  type StudyPlanStudentCourseStatus,
} from '../../src/types/sis';
import { computeCourseGpaPoints, computeLetterGrade } from '../../src/utils/grades';
import {
  type AuthenticatedActor,
  checkRbacAndScope,
  getEffectiveRoleCode,
  resolveEffectiveScopeTarget,
  writeAuditLog,
} from '../auth';
import { TERMINAL_STUDENT_STATES } from './academic-params';

export class StudyPlanError extends Error {
  status: number;
  code: string;
  messageAr: string;
  messageEn: string;

  constructor(status: number, code: string, messageAr: string, messageEn: string) {
    super(messageEn);
    this.name = 'StudyPlanError';
    this.status = status;
    this.code = code;
    this.messageAr = messageAr;
    this.messageEn = messageEn;
  }
}

const VALID_REQUIREMENT_TYPES = new Set<StudyPlanRequirementType>([
  'GENERAL',
  'CORE_MANDATORY',
  'ELECTIVE',
  'RESEARCH_SEMINAR',
  'THESIS',
  'REMEDIAL',
]);

const TERMINAL_STATES_SQL_PLACEHOLDERS = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');

export interface MissingMandatoryCourseItem {
  courseId: string;
  courseCode: string;
  titleAr: string;
  titleEn: string;
  requirementType: StudyPlanRequirementType;
}

export function getMissingMandatoryStudyPlanCourses(
  db: Database.Database,
  studentId: string
): MissingMandatoryCourseItem[] {
  const rows = db
    .prepare(
      `SELECT psp.course_id, c.code, c.title_ar, c.title_en, psp.requirement_type
       FROM students s
       JOIN program_study_plan_courses psp ON psp.program_id = s.program_id
       JOIN courses c ON c.id = psp.course_id
       WHERE s.id = ?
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
       ORDER BY psp.recommended_semester ASC, c.code ASC`
    )
    .all(studentId) as Array<{
    course_id: string;
    code: string;
    title_ar: string;
    title_en: string;
    requirement_type: StudyPlanRequirementType;
  }>;

  return rows.map((r) => ({
    courseId: String(r.course_id),
    courseCode: String(r.code),
    titleAr: String(r.title_ar),
    titleEn: String(r.title_en),
    requirementType: String(r.requirement_type) as StudyPlanRequirementType,
  }));
}

export class StudyPlanService {
  constructor(private readonly db: Database.Database) {}

  private fetchProgramRecord(programId: string): AcademicProgramRecord | null {
    const row = this.db
      .prepare(
        `SELECT p.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id) as students_count,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id AND s.current_state NOT IN (${TERMINAL_STATES_SQL_PLACEHOLDERS})) as active_students_count,
                (SELECT COUNT(*) FROM courses c WHERE c.department_id = p.department_id AND c.is_remedial = 0 AND COALESCE(c.is_archived, 0) = 0) as courses_count,
                (SELECT COUNT(*) FROM admission_applications aa WHERE aa.program_id = p.id) as applications_count,
                (SELECT COUNT(*) FROM program_study_plan_courses psp WHERE psp.program_id = p.id) as study_plan_courses_count,
                (SELECT COALESCE(SUM(CASE WHEN c.is_remedial = 0 AND psp.requirement_type NOT IN ('REMEDIAL', 'THESIS') THEN c.credits ELSE 0 END), 0)
                 FROM program_study_plan_courses psp
                 JOIN courses c ON c.id = psp.course_id
                 WHERE psp.program_id = p.id) as study_plan_credits
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         JOIN colleges col ON col.id = d.college_id
         WHERE p.id = ?`
      )
      .get(...TERMINAL_STUDENT_STATES, programId) as Record<string, unknown> | undefined;

    if (!row) return null;

    return {
      id: String(row.id),
      departmentId: String(row.department_id),
      departmentNameAr: String(row.department_name_ar),
      departmentNameEn: String(row.department_name_en),
      collegeId: String(row.college_id),
      collegeNameAr: String(row.college_name_ar),
      collegeNameEn: String(row.college_name_en),
      code: String(row.code),
      nameAr: String(row.name_ar),
      nameEn: String(row.name_en),
      degreeTrack: String(row.degree_track) as DegreeTrack,
      requiredCredits: Number(row.required_credits),
      requiredElectiveCredits: Number(row.required_elective_credits ?? 0),
      maxElectiveCredits: Number(row.max_elective_credits ?? 0),
      minCoursePassGrade: Number(row.min_course_pass_grade),
      minGraduationGpa: Number(row.min_graduation_gpa),
      minDurationMonths: Number(row.min_duration_months),
      maxDurationMonths: Number(row.max_duration_months),
      maxExtensionMonths: Number(row.max_extension_months),
      maxSuspensionTerms: Number(row.max_suspension_terms),
      maxRetakeCreditsCap: Number(row.max_retake_credits_cap),
      studentsCount: Number(row.students_count ?? 0),
      activeStudentsCount: Number(row.active_students_count ?? 0),
      coursesCount: Number(row.courses_count ?? 0),
      applicationsCount: Number(row.applications_count ?? 0),
      studyPlanCoursesCount: Number(row.study_plan_courses_count ?? 0),
      studyPlanCredits: Number(row.study_plan_credits ?? 0),
    };
  }

  private getPrerequisitesMap(): Map<string, CoursePrerequisiteSummary[]> {
    const rows = this.db
      .prepare(
        `SELECT cp.course_id, p.id as prereq_id, p.code, p.title_ar, p.title_en, p.is_remedial
         FROM course_prerequisites cp
         JOIN courses p ON p.id = cp.prerequisite_course_id
         ORDER BY p.code ASC`
      )
      .all() as Array<{
      course_id: string;
      prereq_id: string;
      code: string;
      title_ar: string;
      title_en: string;
      is_remedial: number;
    }>;

    const map = new Map<string, CoursePrerequisiteSummary[]>();
    for (const r of rows) {
      const list = map.get(r.course_id) ?? [];
      list.push({
        id: String(r.prereq_id),
        code: String(r.code),
        titleAr: String(r.title_ar),
        titleEn: String(r.title_en),
        isRemedial: Number(r.is_remedial) === 1,
      });
      map.set(r.course_id, list);
    }
    return map;
  }

  private assertCourseScopeForPrereqs(
    actor: AuthenticatedActor,
    courseDeptId: string,
    courseCollegeId: string
  ): void {
    const role = getEffectiveRoleCode(actor);
    if (role === RoleCode.SYSTEM_ADMIN) {
      const check = checkRbacAndScope(
        actor,
        'PUT',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        throw new StudyPlanError(
          check.status,
          check.code || 'FORBIDDEN',
          check.messageAr || 'غير مصرح بتعديل متطلبات المقرر.',
          check.messageEn || 'Not authorized to update course prerequisites.'
        );
      }
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: courseDeptId,
      collegeId: courseCollegeId,
    });
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      throw new StudyPlanError(
        check.status,
        check.code || 'SCOPE_ISOLATION_VIOLATION',
        check.messageAr ||
          'لا يمكن تعديل المتطلبات السابقة لمقرر يتبع قسماً علمياً خارج نطاق صلاحيتك.',
        check.messageEn ||
          'Cannot modify prerequisites of a course belonging to a department outside your scope.'
      );
    }
  }

  private assertElectiveQuotaMaintained(
    programId: string,
    excludingItemId: string,
    courseCode: string,
    action: 'REMOVE' | 'RECLASSIFY'
  ): void {
    const prog = this.db
      .prepare(
        `SELECT code, name_ar, name_en, COALESCE(required_elective_credits, 0) as required_elective_credits
         FROM academic_programs
         WHERE id = ?`
      )
      .get(programId) as
      | {
          code: string;
          name_ar: string;
          name_en: string;
          required_elective_credits: number;
        }
      | undefined;

    if (!prog || prog.required_elective_credits <= 0) return;

    const remainingRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(c.credits), 0) as total_credits
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         WHERE psp.program_id = ?
           AND psp.id != ?
           AND psp.requirement_type = 'ELECTIVE'
           AND COALESCE(c.is_archived, 0) = 0
           AND COALESCE(c.is_remedial, 0) = 0`
      )
      .get(programId, excludingItemId) as { total_credits: number };

    const remainingCredits = Number(remainingRow?.total_credits ?? 0);
    if (remainingCredits < prog.required_elective_credits) {
      const actionAr = action === 'REMOVE' ? 'حذف المقرر الاختياري' : 'تغيير تصنيف المقرر الاختياري';
      const actionEn =
        action === 'REMOVE' ? 'removing elective course' : 'reclassifying elective course';
      throw new StudyPlanError(
        409,
        'ELECTIVE_QUOTA_VIOLATION',
        `لا يمكن ${actionAr} (${courseCode}) من خطة برنامج (${prog.name_ar}): ستنخفض الساعات الاختيارية المتاحة إلى (${remainingCredits}) وحدة، وهو أقل من الحد الإلزامي المطلوب (${prog.required_elective_credits}) وحدة.`,
        `Cannot complete ${actionEn} (${courseCode}) in program (${prog.name_en}): remaining elective pool (${remainingCredits} cr) would fall below the required minimum (${prog.required_elective_credits} cr).`
      );
    }
  }

  private validateAndNormalizePrerequisites(
    courseId: string,
    rawIds: unknown,
    existingPrereqIds: string[] = []
  ): string[] {
    if (!Array.isArray(rawIds)) {
      throw new StudyPlanError(
        400,
        'INVALID_PREREQUISITES',
        'قائمة المتطلبات السابقة غير صالحة.',
        'Prerequisites list must be an array of course IDs.'
      );
    }

    const nextIds = Array.from(
      new Set(
        rawIds
          .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
          .map((id) => id.trim())
      )
    );

    if (nextIds.includes(courseId)) {
      throw new StudyPlanError(
        400,
        'SELF_PREREQUISITE_FORBIDDEN',
        'لا يمكن تحديد المقرر نفسه كمتطلب سابق لذاته.',
        'A course cannot list itself as a prerequisite.'
      );
    }

    const existingSet = new Set(existingPrereqIds);
    const findCourseStmt = this.db.prepare(
      'SELECT id, code, COALESCE(is_archived, 0) as is_archived FROM courses WHERE id = ?'
    );
    for (const pid of nextIds) {
      const found = findCourseStmt.get(pid) as
        | { id: string; code: string; is_archived: number }
        | undefined;
      if (!found) {
        throw new StudyPlanError(
          404,
          'PREREQUISITE_COURSE_NOT_FOUND',
          'أحد المقررات المختارة كمتطلب سابق غير موجود في الدليل.',
          'One of the selected prerequisite courses was not found.'
        );
      }
      if (Number(found.is_archived) === 1 && !existingSet.has(pid)) {
        throw new StudyPlanError(
          409,
          'COURSE_ARCHIVED',
          `لا يمكن ربط المقرر المؤرشف (${found.code}) كمتطلب سابق جديد.`,
          `Cannot link archived course (${found.code}) as a new prerequisite.`
        );
      }
    }

    // Transitive circular dependency BFS check
    const allEdges = this.db
      .prepare('SELECT course_id, prerequisite_course_id FROM course_prerequisites')
      .all() as Array<{ course_id: string; prerequisite_course_id: string }>;
    const adj = new Map<string, string[]>();
    for (const edge of allEdges) {
      if (edge.course_id === courseId) continue;
      const list = adj.get(edge.course_id) ?? [];
      list.push(edge.prerequisite_course_id);
      adj.set(edge.course_id, list);
    }

    const visited = new Set<string>();
    const queue = [...nextIds];
    while (queue.length > 0) {
      const curr = queue.shift()!;
      if (curr === courseId) {
        throw new StudyPlanError(
          400,
          'CIRCULAR_PREREQUISITE',
          'تعذر الحفظ: يوجد تعارض دائري في سلسلة المتطلبات السابقة للمقررات.',
          'Circular prerequisite dependency detected across course chain.'
        );
      }
      if (visited.has(curr)) continue;
      visited.add(curr);
      for (const dep of adj.get(curr) ?? []) {
        if (!visited.has(dep)) queue.push(dep);
      }
    }

    return nextIds;
  }

  private getCourseCurrentPrerequisiteIds(courseId: string): string[] {
    return (
      this.db
        .prepare(
          'SELECT prerequisite_course_id FROM course_prerequisites WHERE course_id = ? ORDER BY prerequisite_course_id ASC'
        )
        .all(courseId) as Array<{ prerequisite_course_id: string }>
    ).map((r) => r.prerequisite_course_id);
  }

  private applyCoursePrerequisites(courseId: string, nextIds: string[]): void {
    this.db.prepare('DELETE FROM course_prerequisites WHERE course_id = ?').run(courseId);
    const insertPrereq = this.db.prepare(
      'INSERT OR IGNORE INTO course_prerequisites (course_id, prerequisite_course_id) VALUES (?, ?)'
    );
    for (const pid of nextIds) {
      insertPrereq.run(courseId, pid);
    }
  }

  getProgramStudyPlan(
    programId: string,
    options?: { studentId?: string; canManage?: boolean }
  ): ProgramStudyPlanWorkspaceResponse {
    const program = this.fetchProgramRecord(programId);
    if (!program) {
      throw new StudyPlanError(
        404,
        'PROGRAM_NOT_FOUND',
        'البرنامج الأكاديمي المطلوب غير موجود.',
        'Academic program was not found.'
      );
    }

    const prereqMap = this.getPrerequisitesMap();

    let studentFinancialHold = false;
    let studentMeta:
      | {
          id: string;
          registration_no: string;
          full_name_ar: string;
          full_name_en: string;
          current_state: string;
          earned_credits: number;
          cumulative_gpa: number;
          financial_hold: number;
          academic_warnings_count: number;
        }
      | undefined;
    const studentEnrollmentMap = new Map<
      string,
      {
        status: StudyPlanStudentCourseStatus;
        gradeLabelAr: string | null;
        gradeLabelEn: string | null;
        totalScore: number | null;
      }
    >();

    if (options?.studentId) {
      studentMeta = this.db
        .prepare(
          `SELECT s.id, s.registration_no, u.full_name_ar, u.full_name_en,
                  s.current_state, s.earned_credits, s.cumulative_gpa,
                  s.financial_hold, s.academic_warnings_count
           FROM students s
           JOIN users u ON u.id = s.user_id
           WHERE s.id = ?`
        )
        .get(options.studentId) as typeof studentMeta;

      if (studentMeta) {
        studentFinancialHold = Number(studentMeta.financial_hold) === 1;
        const enrRows = this.db
          .prepare(
            `SELECT ce.course_id, ce.is_barred_from_exam,
                    g.total_score, g.is_passed, g.status as grade_status,
                    g.grade_label_ar, g.grade_label_en
             FROM course_enrollments ce
             LEFT JOIN grades g ON g.enrollment_id = ce.id
             WHERE ce.student_id = ?
             ORDER BY ce.attempt_number DESC`
          )
          .all(options.studentId) as Array<{
          course_id: string;
          is_barred_from_exam: number;
          total_score: number | null;
          is_passed: number | null;
          grade_status: string | null;
          grade_label_ar: string | null;
          grade_label_en: string | null;
        }>;

        for (const er of enrRows) {
          const prev = studentEnrollmentMap.get(er.course_id);
          // Prefer PASSED over ENROLLED over FAILED_OR_RETAKE
          let nextStatus: StudyPlanStudentCourseStatus = 'ENROLLED';
          if (er.is_passed === 1) {
            nextStatus = 'PASSED';
          } else if (er.is_passed === 0 || Number(er.is_barred_from_exam) === 1) {
            nextStatus = 'FAILED_OR_RETAKE';
          }

          if (!prev || (prev.status !== 'PASSED' && nextStatus === 'PASSED')) {
            studentEnrollmentMap.set(er.course_id, {
              status: nextStatus,
              gradeLabelAr: er.grade_label_ar,
              gradeLabelEn: er.grade_label_en,
              totalScore: er.total_score !== null ? Number(er.total_score) : null,
            });
          }
        }
      }
    }

    const planRows = this.db
      .prepare(
        `SELECT psp.*,
                c.code as course_code,
                c.title_ar as course_title_ar,
                c.title_en as course_title_en,
                c.credits,
                c.theory_hours,
                c.practical_hours,
                c.is_remedial,
                c.department_id,
                c.instructor_user_id,
                d.name_ar as department_name_ar,
                d.name_en as department_name_en,
                u.full_name_ar as instructor_name_ar,
                u.full_name_en as instructor_name_en
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         WHERE psp.program_id = ?
         ORDER BY psp.recommended_semester ASC,
                  CASE psp.requirement_type
                    WHEN 'REMEDIAL' THEN 0
                    WHEN 'GENERAL' THEN 1
                    WHEN 'CORE_MANDATORY' THEN 2
                    WHEN 'RESEARCH_SEMINAR' THEN 3
                    WHEN 'ELECTIVE' THEN 4
                    WHEN 'THESIS' THEN 5
                    ELSE 6
                  END ASC,
                  c.code ASC`
      )
      .all(programId) as Array<Record<string, unknown>>;

    const assignedCourseIds = new Set<string>();
    const items: ProgramStudyPlanCourseItem[] = planRows.map((row) => {
      const courseId = String(row.course_id);
      assignedCourseIds.add(courseId);
      const prereqs = prereqMap.get(courseId) ?? [];
      const stuProg = options?.studentId ? studentEnrollmentMap.get(courseId) : undefined;
      const missingPrereqCodes = options?.studentId
        ? prereqs
            .filter((p) => studentEnrollmentMap.get(p.id)?.status !== 'PASSED')
            .map((p) => p.code)
        : [];
      const letterInfo =
        options?.studentId && stuProg && stuProg.totalScore !== null && !studentFinancialHold
          ? computeLetterGrade({
              totalScore: stuProg.totalScore,
              isPassed: stuProg.status === 'PASSED',
              isRemedial: Number(row.is_remedial) === 1,
              thresholds: { degreeTrack: program.degreeTrack },
            })
          : null;
      return {
        id: String(row.id),
        programId: String(row.program_id),
        courseId,
        courseCode: String(row.course_code),
        courseTitleAr: String(row.course_title_ar),
        courseTitleEn: String(row.course_title_en),
        credits: Number(row.credits),
        theoryHours:
          row.theory_hours !== undefined && row.theory_hours !== null
            ? Number(row.theory_hours)
            : Number(row.credits),
        practicalHours:
          row.practical_hours !== undefined && row.practical_hours !== null
            ? Number(row.practical_hours)
            : 0,
        isRemedial: Number(row.is_remedial) === 1,
        departmentId: String(row.department_id),
        departmentNameAr: String(row.department_name_ar),
        departmentNameEn: String(row.department_name_en),
        instructorUserId: row.instructor_user_id ? String(row.instructor_user_id) : null,
        instructorNameAr: row.instructor_name_ar ? String(row.instructor_name_ar) : null,
        instructorNameEn: row.instructor_name_en ? String(row.instructor_name_en) : null,
        prerequisites: prereqs,
        requirementType: String(row.requirement_type) as StudyPlanRequirementType,
        recommendedSemester: Number(row.recommended_semester),
        isMandatory: Number(row.is_mandatory) === 1,
        notes: row.notes ? String(row.notes) : null,
        ...(options?.studentId
          ? {
              studentStatus: stuProg ? stuProg.status : 'NOT_STARTED',
              studentGradeLabelAr: stuProg?.gradeLabelAr ?? null,
              studentGradeLabelEn: stuProg?.gradeLabelEn ?? null,
              studentScore: stuProg
                ? studentFinancialHold
                  ? ('MASKED_FINANCIAL_HOLD' as const)
                  : stuProg.totalScore
                : null,
              studentGpaPoints:
                letterInfo?.gpaPoints !== undefined ? letterInfo.gpaPoints : null,
              studentLetterGrade: letterInfo ? letterInfo.code : null,
              prerequisitesMet: missingPrereqCodes.length === 0,
              missingPrerequisiteCodes: missingPrereqCodes,
            }
          : {}),
        createdAt: String(row.created_at),
        updatedAt: String(row.updated_at),
      };
    });

    // All catalog courses (for prerequisite pickers & unassigned courses)
    const allCatalogRows = this.db
      .prepare(
        `SELECT c.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                u.full_name_ar as instructor_name_ar, u.full_name_en as instructor_name_en,
                (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = c.id) as enrolled_count
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN colleges col ON col.id = d.college_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         WHERE COALESCE(c.is_archived, 0) = 0
         ORDER BY CASE WHEN c.department_id = ? THEN 0 ELSE 1 END ASC, c.is_remedial ASC, c.code ASC`
      )
      .all(program.departmentId) as Array<Record<string, unknown>>;

    const catalogCourses: CourseRecord[] = allCatalogRows.map((c) => {
      const courseId = String(c.id);
      return {
        id: courseId,
        departmentId: String(c.department_id),
        departmentNameAr: String(c.department_name_ar),
        departmentNameEn: String(c.department_name_en),
        collegeId: String(c.college_id),
        collegeNameAr: String(c.college_name_ar),
        collegeNameEn: String(c.college_name_en),
        code: String(c.code),
        titleAr: String(c.title_ar),
        titleEn: String(c.title_en),
        credits: Number(c.credits),
        theoryHours: c.theory_hours !== undefined && c.theory_hours !== null ? Number(c.theory_hours) : Number(c.credits),
        practicalHours: c.practical_hours !== undefined && c.practical_hours !== null ? Number(c.practical_hours) : 0,
        isRemedial: Number(c.is_remedial) === 1,
        instructorUserId: c.instructor_user_id ? String(c.instructor_user_id) : null,
        instructorNameAr: c.instructor_name_ar ? String(c.instructor_name_ar) : null,
        instructorNameEn: c.instructor_name_en ? String(c.instructor_name_en) : null,
        enrolledCount: Number(c.enrolled_count ?? 0),
        prerequisites: prereqMap.get(courseId) ?? [],
      };
    });

    const availableCourses = catalogCourses.filter((c) => !assignedCourseIds.has(c.id));

    // Compute Decree 501 credit allocation summary
    let generalCredits = 0;
    let coreMandatoryCredits = 0;
    let electiveCredits = 0;
    let researchSeminarCredits = 0;
    let thesisCredits = 0;
    let remedialCredits = 0;
    const semesterMap = new Map<number, ProgramStudyPlanSemesterSummary>();

    for (const item of items) {
      let semBucket = semesterMap.get(item.recommendedSemester);
      if (!semBucket) {
        semBucket = {
          semester: item.recommendedSemester,
          coursesCount: 0,
          degreeCredits: 0,
          remedialCredits: 0,
        };
        semesterMap.set(item.recommendedSemester, semBucket);
      }
      semBucket.coursesCount += 1;

      if (item.isRemedial || item.requirementType === 'REMEDIAL') {
        remedialCredits += item.credits;
        semBucket.remedialCredits += item.credits;
      } else if (item.requirementType === 'THESIS') {
        thesisCredits += item.credits;
        semBucket.degreeCredits += item.credits;
      } else {
        semBucket.degreeCredits += item.credits;
        if (item.requirementType === 'GENERAL') {
          generalCredits += item.credits;
        } else if (item.requirementType === 'CORE_MANDATORY') {
          coreMandatoryCredits += item.credits;
        } else if (item.requirementType === 'ELECTIVE') {
          electiveCredits += item.credits;
        } else if (item.requirementType === 'RESEARCH_SEMINAR') {
          researchSeminarCredits += item.credits;
        }
      }
    }

    const mandatoryCredits = generalCredits + coreMandatoryCredits + researchSeminarCredits;
    const requiredElectiveCredits = Number(program.requiredElectiveCredits ?? 0);
    const totalPlannedCredits = mandatoryCredits + electiveCredits;
    const creditsDelta = totalPlannedCredits - program.requiredCredits;
    const isCreditTargetMatched =
      requiredElectiveCredits > 0
        ? mandatoryCredits + requiredElectiveCredits === program.requiredCredits &&
          electiveCredits >= requiredElectiveCredits
        : totalPlannedCredits === program.requiredCredits;
    const semesterBreakdown = Array.from(semesterMap.values()).sort(
      (a, b) => a.semester - b.semester
    );

    const summary: ProgramStudyPlanSummary = {
      totalItemsCount: items.length,
      totalPlannedCredits,
      coreMandatoryCredits,
      generalCredits,
      mandatoryCredits,
      electiveCredits,
      requiredElectiveCredits,
      maxElectiveCredits: Number(program.maxElectiveCredits ?? 0) || electiveCredits,
      researchSeminarCredits,
      thesisCredits,
      remedialCredits,
      requiredCredits: program.requiredCredits,
      creditsDelta,
      isCreditTargetMatched,
      semestersCount: semesterBreakdown.length,
      semesterBreakdown,
    };

    let studentProgress: ProgramStudyPlanStudentProgress | null = null;
    if (studentMeta) {
      let earnedMandatoryCredits = 0;
      let passedMandatoryCount = 0;
      let totalMandatoryCount = 0;
      let earnedElectiveCredits = 0;
      let registeredElectiveCredits = 0;

      for (const item of items) {
        if (item.isRemedial || item.requirementType === 'REMEDIAL' || item.requirementType === 'THESIS') {
          continue;
        }
        const isMand =
          item.isMandatory ||
          item.requirementType === 'GENERAL' ||
          item.requirementType === 'CORE_MANDATORY' ||
          item.requirementType === 'RESEARCH_SEMINAR';
        if (isMand) {
          totalMandatoryCount += 1;
          if (item.studentStatus === 'PASSED') {
            passedMandatoryCount += 1;
            earnedMandatoryCredits += item.credits;
          }
        } else if (item.requirementType === 'ELECTIVE') {
          if (item.studentStatus === 'PASSED') {
            earnedElectiveCredits += item.credits;
            registeredElectiveCredits += item.credits;
          } else if (item.studentStatus === 'ENROLLED') {
            registeredElectiveCredits += item.credits;
          }
        }
      }

      const earnedTotalCredits = Number(studentMeta.earned_credits ?? 0);
      const requiredTotalCredits = program.requiredCredits;
      const gpaPct = Number(studentMeta.cumulative_gpa ?? 0);
      const gpa4 = computeCourseGpaPoints(gpaPct, program.degreeTrack);
      const cumLetter = studentFinancialHold
        ? '—'
        : computeLetterGrade({
            totalScore: gpaPct,
            isPassed: gpaPct >= program.minCoursePassGrade,
            thresholds: { degreeTrack: program.degreeTrack },
          }).code;

      studentProgress = {
        studentId: studentMeta.id,
        registrationNo: studentMeta.registration_no,
        fullNameAr: studentMeta.full_name_ar,
        fullNameEn: studentMeta.full_name_en,
        currentState: studentMeta.current_state,
        earnedTotalCredits,
        requiredTotalCredits,
        earnedMandatoryCredits,
        requiredMandatoryCredits: mandatoryCredits,
        passedMandatoryCount,
        totalMandatoryCount,
        remainingMandatoryCount: Math.max(0, totalMandatoryCount - passedMandatoryCount),
        earnedElectiveCredits,
        registeredElectiveCredits,
        requiredElectiveCredits,
        maxElectiveCredits: Number(program.maxElectiveCredits ?? 0) || electiveCredits,
        remainingElectiveCredits: Math.max(0, requiredElectiveCredits - earnedElectiveCredits),
        remainingElectivePoolCredits: Math.max(
          0,
          (Number(program.maxElectiveCredits ?? 0) || electiveCredits) - registeredElectiveCredits
        ),
        cumulativeGpaPct: studentFinancialHold ? 'MASKED_FINANCIAL_HOLD' : gpaPct,
        cumulativeGpa4: studentFinancialHold ? 'MASKED_FINANCIAL_HOLD' : gpa4,
        cumulativeLetterGrade: cumLetter,
        financialHold: studentFinancialHold,
        thesisEligible: earnedTotalCredits >= requiredTotalCredits,
        thesisRemainingCredits: Math.max(0, requiredTotalCredits - earnedTotalCredits),
        academicWarningsCount: Number(studentMeta.academic_warnings_count ?? 0),
      };
    }

    return {
      program,
      items,
      availableCourses,
      catalogCourses,
      summary,
      studentProgress,
      canManage: Boolean(options?.canManage),
    };
  }

  addCourseToStudyPlan(
    programId: string,
    payload: {
      courseId?: unknown;
      requirementType?: unknown;
      recommendedSemester?: unknown;
      isMandatory?: unknown;
      notes?: unknown;
      prerequisiteIds?: unknown;
    },
    actor: AuthenticatedActor,
    ipAddress?: string
  ): { item: ProgramStudyPlanCourseItem; workspace: ProgramStudyPlanWorkspaceResponse } {
    const program = this.fetchProgramRecord(programId);
    if (!program) {
      throw new StudyPlanError(
        404,
        'PROGRAM_NOT_FOUND',
        'البرنامج الأكاديمي غير موجود.',
        'Academic program was not found.'
      );
    }

    const courseId = typeof payload.courseId === 'string' ? payload.courseId.trim() : '';
    if (!courseId) {
      throw new StudyPlanError(
        400,
        'COURSE_ID_REQUIRED',
        'يرجى اختيار المقرر الدراسي المطلوب إضافته للخطة.',
        'Please select a course to add to the study plan.'
      );
    }

    const course = this.db
      .prepare(
        `SELECT c.*, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as
      | {
          id: string;
          code: string;
          title_ar: string;
          title_en: string;
          credits: number;
          is_remedial: number;
          is_archived?: number;
          department_id: string;
          college_id: string;
        }
      | undefined;

    if (!course) {
      throw new StudyPlanError(
        404,
        'COURSE_NOT_FOUND',
        'المقرر الدراسي المختار غير موجود في الدليل.',
        'Selected course was not found in the catalog.'
      );
    }

    if (Number(course.is_archived ?? 0) === 1) {
      throw new StudyPlanError(
        409,
        'COURSE_ARCHIVED',
        `لا يمكن إضافة المقرر المؤرشف (${course.code}) إلى خطة دراسية نشطة. يرجى استعادته من الأرشيف أولاً إذا لزم الأمر.`,
        `Cannot add archived course (${course.code}) to an active study plan. Restore it from the archive first if needed.`
      );
    }

    const isCourseRemedial = Number(course.is_remedial) === 1;
    const rawType =
      typeof payload.requirementType === 'string' && payload.requirementType.trim()
        ? (payload.requirementType.trim().toUpperCase() as StudyPlanRequirementType)
        : isCourseRemedial
          ? 'REMEDIAL'
          : 'CORE_MANDATORY';

    if (!VALID_REQUIREMENT_TYPES.has(rawType)) {
      throw new StudyPlanError(
        400,
        'INVALID_REQUIREMENT_TYPE',
        'تصنيف المقرر غير صالح؛ يجب اختيار متطلب عام أو إجباري أو اختياري أو استدراكي أو حلقة بحث أو رسالة.',
        'Invalid requirement type; must be GENERAL, CORE_MANDATORY, ELECTIVE, RESEARCH_SEMINAR, THESIS, or REMEDIAL.'
      );
    }

    if (isCourseRemedial && rawType !== 'REMEDIAL') {
      throw new StudyPlanError(
        400,
        'REMEDIAL_REQUIREMENT_MISMATCH',
        `المقرر (${course.code}) مصنف في الدليل كمقرر استدراكي، لذا يجب أن يكون تصنيفه في الخطة الدراسية "استدراكي".`,
        `Course (${course.code}) is marked remedial in the catalog and must use requirement type REMEDIAL.`
      );
    }

    if (!isCourseRemedial && rawType === 'REMEDIAL') {
      throw new StudyPlanError(
        400,
        'NON_REMEDIAL_COURSE_MISMATCH',
        `المقرر (${course.code}) مقرر تخصصي نظامي وليس استدراكياً، لذا لا يمكن تصنيفه كمقرر استدراكي بالخطة.`,
        `Course (${course.code}) is a regular degree course and cannot be classified as REMEDIAL.`
      );
    }

    const semNum =
      payload.recommendedSemester === undefined || payload.recommendedSemester === null
        ? 1
        : Math.round(Number(payload.recommendedSemester));
    if (!Number.isFinite(semNum) || semNum < 1 || semNum > 8) {
      throw new StudyPlanError(
        400,
        'INVALID_RECOMMENDED_SEMESTER',
        'الفصل الدراسي المقترح يجب أن يكون بين 1 و 8.',
        'Recommended semester must be an integer between 1 and 8.'
      );
    }

    const duplicate = this.db
      .prepare('SELECT id FROM program_study_plan_courses WHERE program_id = ? AND course_id = ?')
      .get(programId, courseId) as { id: string } | undefined;
    if (duplicate) {
      throw new StudyPlanError(
        409,
        'DUPLICATE_STUDY_PLAN_COURSE',
        `المقرر (${course.code}) مضاف بالفعل إلى الخطة الدراسية لهذا البرنامج.`,
        `Course (${course.code}) is already assigned to this program study plan.`
      );
    }

    const isMandatory =
      payload.isMandatory !== undefined
        ? Boolean(payload.isMandatory)
        : rawType === 'GENERAL' ||
          rawType === 'CORE_MANDATORY' ||
          rawType === 'RESEARCH_SEMINAR' ||
          rawType === 'THESIS';

    const notesRaw =
      typeof payload.notes === 'string' && payload.notes.trim()
        ? payload.notes.trim().slice(0, 300)
        : null;

    let nextPrereqIds: string[] | null = null;
    const prevPrereqIds = this.getCourseCurrentPrerequisiteIds(courseId);
    if (payload.prerequisiteIds !== undefined) {
      nextPrereqIds = this.validateAndNormalizePrerequisites(
        courseId,
        payload.prerequisiteIds,
        prevPrereqIds
      );
      const sameSet =
        nextPrereqIds.length === prevPrereqIds.length &&
        [...nextPrereqIds].sort().every((id, idx) => id === prevPrereqIds[idx]);
      if (!sameSet) {
        this.assertCourseScopeForPrereqs(actor, course.department_id, course.college_id);
      } else {
        nextPrereqIds = null;
      }
    }

    const itemId = `psp-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO program_study_plan_courses (
            id, program_id, course_id, requirement_type, recommended_semester,
            is_mandatory, notes, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          itemId,
          programId,
          courseId,
          rawType,
          semNum,
          isMandatory ? 1 : 0,
          notesRaw,
          actor.userId,
          nowIso,
          nowIso
        );

      if (nextPrereqIds !== null) {
        this.applyCoursePrerequisites(courseId, nextPrereqIds);
      }

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'ADD_STUDY_PLAN_COURSE',
        entityType: 'ProgramStudyPlan',
        entityId: itemId,
        oldValues: nextPrereqIds !== null ? { prerequisiteIds: prevPrereqIds } : null,
        newValues: {
          programId,
          programCode: program.code,
          courseId,
          courseCode: course.code,
          requirementType: rawType,
          recommendedSemester: semNum,
          isMandatory,
          notes: notesRaw,
          ...(nextPrereqIds !== null ? { prerequisiteIds: nextPrereqIds } : {}),
        },
        decreeRef: 'Decree-501-Study-Plan',
        ipAddress,
      });
    })();

    const workspace = this.getProgramStudyPlan(programId, { canManage: true });
    const item = workspace.items.find((i) => i.id === itemId)!;
    return { item, workspace };
  }

  updateStudyPlanCourse(
    programId: string,
    itemId: string,
    payload: {
      requirementType?: unknown;
      recommendedSemester?: unknown;
      isMandatory?: unknown;
      notes?: unknown;
      prerequisiteIds?: unknown;
    },
    actor: AuthenticatedActor,
    ipAddress?: string
  ): { item: ProgramStudyPlanCourseItem; workspace: ProgramStudyPlanWorkspaceResponse } {
    const existing = this.db
      .prepare(
        `SELECT psp.*, c.code as course_code, c.is_remedial, c.department_id, d.college_id
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         JOIN departments d ON d.id = c.department_id
         WHERE psp.id = ? AND psp.program_id = ?`
      )
      .get(itemId, programId) as
      | {
          id: string;
          program_id: string;
          course_id: string;
          course_code: string;
          is_remedial: number;
          department_id: string;
          college_id: string;
          requirement_type: StudyPlanRequirementType;
          recommended_semester: number;
          is_mandatory: number;
          notes: string | null;
        }
      | undefined;

    if (!existing) {
      throw new StudyPlanError(
        404,
        'STUDY_PLAN_ITEM_NOT_FOUND',
        'عنصر المقرر غير موجود في الخطة الدراسية لهذا البرنامج.',
        'Study plan course item was not found for this program.'
      );
    }

    const isCourseRemedial = Number(existing.is_remedial) === 1;
    const nextType =
      payload.requirementType !== undefined
        ? (String(payload.requirementType).trim().toUpperCase() as StudyPlanRequirementType)
        : existing.requirement_type;

    if (!VALID_REQUIREMENT_TYPES.has(nextType)) {
      throw new StudyPlanError(
        400,
        'INVALID_REQUIREMENT_TYPE',
        'تصنيف المقرر غير صالح؛ يجب اختيار متطلب عام أو إجباري أو اختياري أو استدراكي أو حلقة بحث أو رسالة.',
        'Invalid requirement type; must be GENERAL, CORE_MANDATORY, ELECTIVE, RESEARCH_SEMINAR, THESIS, or REMEDIAL.'
      );
    }

    if (isCourseRemedial && nextType !== 'REMEDIAL') {
      throw new StudyPlanError(
        400,
        'REMEDIAL_REQUIREMENT_MISMATCH',
        `المقرر (${existing.course_code}) مقرر استدراكي ولا يمكن تغيير تصنيفه من "استدراكي".`,
        `Course (${existing.course_code}) is remedial and must remain REMEDIAL.`
      );
    }

    if (!isCourseRemedial && nextType === 'REMEDIAL') {
      throw new StudyPlanError(
        400,
        'NON_REMEDIAL_COURSE_MISMATCH',
        `المقرر (${existing.course_code}) مقرر نظامي ولا يمكن تصنيفه كمقرر استدراكي.`,
        `Course (${existing.course_code}) is non-remedial and cannot use REMEDIAL requirement type.`
      );
    }

    if (existing.requirement_type === 'ELECTIVE' && nextType !== 'ELECTIVE') {
      this.assertElectiveQuotaMaintained(programId, existing.id, existing.course_code, 'RECLASSIFY');
    }

    const nextSemester =
      payload.recommendedSemester !== undefined
        ? Math.round(Number(payload.recommendedSemester))
        : Number(existing.recommended_semester);
    if (!Number.isFinite(nextSemester) || nextSemester < 1 || nextSemester > 8) {
      throw new StudyPlanError(
        400,
        'INVALID_RECOMMENDED_SEMESTER',
        'الفصل الدراسي المقترح يجب أن يكون بين 1 و 8.',
        'Recommended semester must be between 1 and 8.'
      );
    }

    const nextMandatory =
      payload.isMandatory !== undefined
        ? Boolean(payload.isMandatory)
        : nextType === 'GENERAL' ||
            nextType === 'CORE_MANDATORY' ||
            nextType === 'RESEARCH_SEMINAR' ||
            nextType === 'THESIS'
          ? true
          : nextType === 'ELECTIVE' || nextType === 'REMEDIAL'
            ? payload.requirementType !== undefined
              ? false
              : Number(existing.is_mandatory) === 1
            : Number(existing.is_mandatory) === 1;

    const nextNotes =
      payload.notes === undefined
        ? existing.notes
        : typeof payload.notes === 'string' && payload.notes.trim()
          ? payload.notes.trim().slice(0, 300)
          : null;

    let nextPrereqIds: string[] | null = null;
    const prevPrereqIds = this.getCourseCurrentPrerequisiteIds(existing.course_id);
    if (payload.prerequisiteIds !== undefined) {
      nextPrereqIds = this.validateAndNormalizePrerequisites(
        existing.course_id,
        payload.prerequisiteIds,
        prevPrereqIds
      );
      const sameSet =
        nextPrereqIds.length === prevPrereqIds.length &&
        [...nextPrereqIds].sort().every((id, idx) => id === prevPrereqIds[idx]);
      if (!sameSet) {
        this.assertCourseScopeForPrereqs(actor, existing.department_id, existing.college_id);
      } else {
        nextPrereqIds = null;
      }
    }

    const nowIso = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE program_study_plan_courses
           SET requirement_type = ?, recommended_semester = ?, is_mandatory = ?, notes = ?, updated_at = ?
           WHERE id = ? AND program_id = ?`
        )
        .run(nextType, nextSemester, nextMandatory ? 1 : 0, nextNotes, nowIso, itemId, programId);

      if (nextPrereqIds !== null) {
        this.applyCoursePrerequisites(existing.course_id, nextPrereqIds);
      }

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_STUDY_PLAN_COURSE',
        entityType: 'ProgramStudyPlan',
        entityId: itemId,
        oldValues: {
          programId,
          courseId: existing.course_id,
          courseCode: existing.course_code,
          requirementType: existing.requirement_type,
          recommendedSemester: existing.recommended_semester,
          isMandatory: Number(existing.is_mandatory) === 1,
          notes: existing.notes,
          ...(nextPrereqIds !== null ? { prerequisiteIds: prevPrereqIds } : {}),
        },
        newValues: {
          programId,
          courseId: existing.course_id,
          courseCode: existing.course_code,
          requirementType: nextType,
          recommendedSemester: nextSemester,
          isMandatory: nextMandatory,
          notes: nextNotes,
          ...(nextPrereqIds !== null ? { prerequisiteIds: nextPrereqIds } : {}),
        },
        decreeRef: 'Decree-501-Study-Plan',
        ipAddress,
      });
    })();

    const workspace = this.getProgramStudyPlan(programId, { canManage: true });
    const item = workspace.items.find((i) => i.id === itemId)!;
    return { item, workspace };
  }

  removeStudyPlanCourse(
    programId: string,
    itemId: string,
    actor: AuthenticatedActor,
    ipAddress?: string
  ): { deleted: true; workspace: ProgramStudyPlanWorkspaceResponse } {
    const existing = this.db
      .prepare(
        `SELECT psp.*, c.code as course_code
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         WHERE psp.id = ? AND psp.program_id = ?`
      )
      .get(itemId, programId) as
      | {
          id: string;
          program_id: string;
          course_id: string;
          course_code: string;
          requirement_type: string;
          recommended_semester: number;
        }
      | undefined;

    if (!existing) {
      throw new StudyPlanError(
        404,
        'STUDY_PLAN_ITEM_NOT_FOUND',
        'عنصر المقرر غير موجود في الخطة الدراسية لهذا البرنامج.',
        'Study plan course item was not found for this program.'
      );
    }

    if (existing.requirement_type === 'ELECTIVE') {
      this.assertElectiveQuotaMaintained(programId, existing.id, existing.course_code, 'REMOVE');
    }

    this.db.transaction(() => {
      this.db
        .prepare('DELETE FROM program_study_plan_courses WHERE id = ? AND program_id = ?')
        .run(itemId, programId);

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'REMOVE_STUDY_PLAN_COURSE',
        entityType: 'ProgramStudyPlan',
        entityId: itemId,
        oldValues: {
          programId,
          courseId: existing.course_id,
          courseCode: existing.course_code,
          requirementType: existing.requirement_type,
          recommendedSemester: existing.recommended_semester,
        },
        newValues: null,
        decreeRef: 'Decree-501-Study-Plan',
        ipAddress,
      });
    })();

    const workspace = this.getProgramStudyPlan(programId, { canManage: true });
    return { deleted: true, workspace };
  }

  copyStudyPlanFromProgram(
    targetProgramId: string,
    sourceProgramId: string,
    actor: AuthenticatedActor,
    ipAddress?: string
  ): { addedCount: number; skippedCount: number; workspace: ProgramStudyPlanWorkspaceResponse } {
    const cleanSourceId = sourceProgramId.trim();
    if (!cleanSourceId) {
      throw new StudyPlanError(
        400,
        'SOURCE_PROGRAM_REQUIRED',
        'يرجى تحديد البرنامج المصدر المراد نسخ الخطة الدراسية منه.',
        'Source program ID is required.'
      );
    }
    if (cleanSourceId === targetProgramId) {
      throw new StudyPlanError(
        400,
        'CANNOT_COPY_SAME_PROGRAM',
        'لا يمكن استيراد الخطة الدراسية من نفس البرنامج.',
        'Cannot copy a study plan from the same program.'
      );
    }

    const targetProgram = this.fetchProgramRecord(targetProgramId);
    if (!targetProgram) {
      throw new StudyPlanError(
        404,
        'PROGRAM_NOT_FOUND',
        'البرنامج المستهدف غير موجود.',
        'Target program was not found.'
      );
    }
    const sourceProgram = this.fetchProgramRecord(cleanSourceId);
    if (!sourceProgram) {
      throw new StudyPlanError(
        404,
        'SOURCE_PROGRAM_NOT_FOUND',
        'البرنامج المصدر غير موجود.',
        'Source program was not found.'
      );
    }

    const sourceItems = this.db
      .prepare(
        `SELECT psp.*
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         WHERE psp.program_id = ?
           AND COALESCE(c.is_archived, 0) = 0`
      )
      .all(cleanSourceId) as Array<{
      course_id: string;
      requirement_type: string;
      recommended_semester: number;
      is_mandatory: number;
      notes: string | null;
    }>;

    const existingCourseIds = new Set(
      (
        this.db
          .prepare('SELECT course_id FROM program_study_plan_courses WHERE program_id = ?')
          .all(targetProgramId) as Array<{ course_id: string }>
      ).map((r) => r.course_id)
    );

    let addedCount = 0;
    let skippedCount = 0;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      const insertStmt = this.db.prepare(
        `INSERT INTO program_study_plan_courses (
          id, program_id, course_id, requirement_type, recommended_semester,
          is_mandatory, notes, created_by_user_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      for (const item of sourceItems) {
        if (existingCourseIds.has(item.course_id)) {
          skippedCount += 1;
          continue;
        }
        insertStmt.run(
          `psp-${crypto.randomUUID().slice(0, 10)}`,
          targetProgramId,
          item.course_id,
          item.requirement_type,
          item.recommended_semester,
          item.is_mandatory,
          item.notes,
          actor.userId,
          nowIso,
          nowIso
        );
        addedCount += 1;
      }

      if (addedCount > 0) {
        writeAuditLog(this.db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'COPY_STUDY_PLAN',
          entityType: 'ProgramStudyPlan',
          entityId: targetProgramId,
          oldValues: null,
          newValues: {
            targetProgramId,
            targetProgramCode: targetProgram.code,
            sourceProgramId: cleanSourceId,
            sourceProgramCode: sourceProgram.code,
            addedCount,
            skippedCount,
          },
          decreeRef: 'Decree-501-Study-Plan',
          ipAddress,
        });
      }
    })();

    const workspace = this.getProgramStudyPlan(targetProgramId, { canManage: true });
    return { addedCount, skippedCount, workspace };
  }
}
