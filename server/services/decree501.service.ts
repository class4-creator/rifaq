import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  GradeStatus,
  StudentAcademicLoadSummary,
  StudentTermAcademicLoad,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { AcademicTermService } from './academic-terms.service';
import { NotificationService } from './notification.service';

export class Decree501Error extends Error {
  constructor(
    public status: number,
    public code: string,
    public messageAr: string,
    public messageEn: string
  ) {
    super(messageEn);
  }
}

export function mapLibyanGradeLabel(
  score: number,
  isRemedial: boolean,
  thresholds?: { excellentMin?: number; veryGoodMin?: number; goodMin?: number }
): { ar: string; en: string } {
  const exc = thresholds?.excellentMin ?? 85;
  const vg = thresholds?.veryGoodMin ?? 75;
  const gd = thresholds?.goodMin ?? 65;
  const suffixAr = isRemedial ? ' (استدراكي)' : '';
  const suffixEn = isRemedial ? ' (Remedial)' : '';
  if (score >= exc) {
    return { ar: `ممتاز${suffixAr}`, en: `Excellent${suffixEn}` };
  }
  if (score >= vg) {
    return { ar: `جيد جداً${suffixAr}`, en: `Very Good${suffixEn}` };
  }
  if (score >= gd) {
    return { ar: `جيد${suffixAr}`, en: `Good${suffixEn}` };
  }
  return { ar: `ضعيف${suffixAr}`, en: `Weak / Fail${suffixEn}` };
}

export class Decree501RulesService {
  constructor(private readonly db: Database.Database) {}

  validateCourseRetake(studentId: string, courseId: string, isRetakeForImprovement: boolean): void {
    const student = this.db
      .prepare(
        `SELECT s.*, p.max_retake_credits_cap, p.min_course_pass_grade
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(studentId) as
      | {
          id: string;
          financial_hold: number;
          retaken_credits_used: number;
          max_retake_credits_cap: number;
          min_course_pass_grade: number;
        }
      | undefined;

    if (!student) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    if (student.financial_hold === 1) {
      throw new Decree501Error(
        400,
        'FINANCIAL_HOLD_BLOCK',
        'يُمنع تسجيل المقررات لوجود حجز مالي على ملف الطالب.',
        'Course registration blocked due to active financial hold.'
      );
    }

    const course = this.db
      .prepare('SELECT id, credits, is_remedial, code FROM courses WHERE id = ?')
      .get(courseId) as { id: string; credits: number; is_remedial: number; code: string } | undefined;

    if (!course) {
      throw new Decree501Error(404, 'COURSE_NOT_FOUND', 'المقرر غير موجود.', 'Course not found.');
    }

    const priorAttempts = this.db
      .prepare(
        `SELECT ce.id, ce.attempt_number, g.total_score, g.is_passed, g.status
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ? AND ce.course_id = ?
         ORDER BY ce.attempt_number DESC`
      )
      .all(studentId, courseId) as {
      id: string;
      attempt_number: number;
      total_score: number;
      is_passed: number | null;
      status: GradeStatus;
    }[];

    if (priorAttempts.length > 0) {
      const latest = priorAttempts[0];
      if (latest.status !== GradeStatus.LOCKED_BY_COLLEGE) {
        throw new Decree501Error(
          400,
          'PRIOR_GRADE_NOT_LOCKED',
          'لا يجوز إعادة المقرر قبل اعتماد وقفل نتيجة المحاولة السابقة من عميد الكلية.',
          'Previous attempt grade must be LOCKED_BY_COLLEGE before re-registering.'
        );
      }

      const acadParams = getAcademicParameters(this.db);
      if (latest.is_passed === 1 && latest.total_score >= acadParams.maxRetakeThresholdScore) {
        throw new Decree501Error(
          400,
          'RETAKE_FORBIDDEN_ABOVE_75',
          `يحظر القرار 501 إعادة المقرر لتحسين المعدل إذا سبق النجاح فيه بدرجة ${acadParams.maxRetakeThresholdScore}% فأكثر.`,
          `Decree 501 forbids retaking a course previously passed with ${acadParams.maxRetakeThresholdScore}% or higher.`
        );
      }

      if ((latest.is_passed === 1 || isRetakeForImprovement) && course.is_remedial === 0) {
        if (student.retaken_credits_used + course.credits > student.max_retake_credits_cap) {
          throw new Decree501Error(
            400,
            'RETAKE_CAP_EXCEEDED',
            `تم استنفاد الحد الأقصى لوحدات الإعادة المسموح بها (${student.max_retake_credits_cap} وحدات دراسية).`,
            `Retake cap exceeded: ${student.retaken_credits_used} + ${course.credits} > ${student.max_retake_credits_cap} credits.`
          );
        }
      }
    }
  }

  calculateStudentAcademicLoad(studentId: string, focusTermCode?: string): StudentAcademicLoadSummary {
    const acadParams = getAcademicParameters(this.db);
    const maxTermCreditsLoad = acadParams.maxTermCreditsLoad ?? 9;
    const minTermCreditsLoad = acadParams.minTermCreditsLoad ?? 6;

    const rows = this.db
      .prepare(
        `SELECT ce.id as enrollment_id, ce.term_code, ce.course_id,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, g.status as grade_status
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ?
         ORDER BY ce.term_code DESC, c.code ASC`
      )
      .all(studentId) as Array<{
      enrollment_id: string;
      term_code: string;
      course_id: string;
      course_code: string;
      course_title_ar: string;
      course_title_en: string;
      credits: number;
      is_remedial: number;
      grade_status: GradeStatus;
    }>;

    const termMap = new Map<
      string,
      {
        coreCredits: number;
        remedialCredits: number;
        courses: StudentTermAcademicLoad['courses'];
      }
    >();

    for (const r of rows) {
      const term = r.term_code || '—';
      let bucket = termMap.get(term);
      if (!bucket) {
        bucket = { coreCredits: 0, remedialCredits: 0, courses: [] };
        termMap.set(term, bucket);
      }
      const credits = Number(r.credits ?? 0);
      const isRemedial = Number(r.is_remedial) === 1;
      if (isRemedial) {
        bucket.remedialCredits += credits;
      } else {
        bucket.coreCredits += credits;
      }
      bucket.courses.push({
        enrollmentId: r.enrollment_id,
        courseId: r.course_id,
        courseCode: r.course_code,
        courseTitleAr: r.course_title_ar,
        courseTitleEn: r.course_title_en,
        credits,
        isRemedial,
        gradeStatus: r.grade_status,
      });
    }

    const terms: StudentTermAcademicLoad[] = Array.from(termMap.entries()).map(([termCode, data]) => {
      const totalCredits = data.coreCredits + data.remedialCredits;
      const isOverloaded = totalCredits > maxTermCreditsLoad;
      const isUnderloaded = totalCredits > 0 && totalCredits < minTermCreditsLoad;
      return {
        termCode,
        coreCredits: data.coreCredits,
        remedialCredits: data.remedialCredits,
        totalCredits,
        coursesCount: data.courses.length,
        maxAllowedCredits: maxTermCreditsLoad,
        minRecommendedCredits: minTermCreditsLoad,
        isOverloaded,
        isUnderloaded,
        excessCredits: Math.max(0, totalCredits - maxTermCreditsLoad),
        courses: data.courses,
      };
    });

    const currentTermRow = this.db
      .prepare('SELECT label_ar, code FROM academic_terms WHERE is_current = 1 LIMIT 1')
      .get() as { label_ar: string; code: string } | undefined;

    const resolvedFocusTerm =
      focusTermCode?.trim() ||
      (currentTermRow && terms.some((tm) => tm.termCode === currentTermRow.label_ar || tm.termCode === currentTermRow.code)
        ? terms.find((tm) => tm.termCode === currentTermRow.label_ar || tm.termCode === currentTermRow.code)!.termCode
        : currentTermRow?.label_ar || terms[0]?.termCode || null);

    const existingFocus = resolvedFocusTerm
      ? terms.find((tm) => tm.termCode === resolvedFocusTerm) ?? null
      : null;

    const focusTermLoad: StudentTermAcademicLoad | null = existingFocus
      ? existingFocus
      : resolvedFocusTerm
        ? {
            termCode: resolvedFocusTerm,
            coreCredits: 0,
            remedialCredits: 0,
            totalCredits: 0,
            coursesCount: 0,
            maxAllowedCredits: maxTermCreditsLoad,
            minRecommendedCredits: minTermCreditsLoad,
            isOverloaded: false,
            isUnderloaded: false,
            excessCredits: 0,
            courses: [],
          }
        : null;

    const overloadedTerms = terms.filter((tm) => tm.isOverloaded);

    return {
      studentId,
      maxTermCreditsLoad,
      minTermCreditsLoad,
      focusTermCode: resolvedFocusTerm,
      focusTermLoad,
      hasAnyOverload: overloadedTerms.length > 0,
      overloadedTerms,
      terms,
    };
  }

  computeStudentElectivePoolStatus(params: {
    studentId: string;
    courseId?: string;
  }): {
    programId: string;
    programCode: string;
    programNameAr: string;
    programNameEn: string;
    isElective: boolean;
    isOutOfProgramElective: boolean;
    otherProgramCode: string | null;
    otherProgramNameAr: string | null;
    otherProgramNameEn: string | null;
    registeredElectiveCredits: number;
    earnedElectiveCredits: number;
    courseCredits: number;
    alreadyCounted: boolean;
    projectedElectiveCredits: number;
    requiredElectiveCredits: number;
    maxElectiveCredits: number;
    remainingElectivePoolCredits: number;
    remainingRequiredElectiveCredits: number;
  } | null {
    const stu = this.db
      .prepare(
        `SELECT s.id, s.program_id,
                p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en,
                COALESCE(p.required_elective_credits, 0) as required_elective_credits,
                COALESCE(p.max_elective_credits, 0) as max_elective_credits
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          program_id: string;
          program_code: string;
          program_name_ar: string;
          program_name_en: string;
          required_elective_credits: number;
          max_elective_credits: number;
        }
      | undefined;
    if (!stu) return null;

    const poolRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(c.credits), 0) as pool_credits
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         WHERE psp.program_id = ?
           AND psp.requirement_type = 'ELECTIVE'
           AND c.is_remedial = 0`
      )
      .get(stu.program_id) as { pool_credits: number } | undefined;
    const poolCredits = Number(poolRow?.pool_credits ?? 0);
    const maxElectiveCredits =
      Number(stu.max_elective_credits ?? 0) > 0
        ? Number(stu.max_elective_credits)
        : poolCredits;
    const requiredElectiveCredits = Number(stu.required_elective_credits ?? 0);

    const countedRows = this.db
      .prepare(
        `SELECT DISTINCT psp.course_id, c.credits,
                EXISTS (
                  SELECT 1
                  FROM course_enrollments ce2
                  JOIN grades g2 ON g2.enrollment_id = ce2.id
                  WHERE ce2.student_id = ?
                    AND ce2.course_id = psp.course_id
                    AND g2.is_passed = 1
                ) as is_passed_any
         FROM program_study_plan_courses psp
         JOIN courses c ON c.id = psp.course_id
         WHERE psp.program_id = ?
           AND psp.requirement_type = 'ELECTIVE'
           AND c.is_remedial = 0
           AND EXISTS (
             SELECT 1
             FROM course_enrollments ce
             LEFT JOIN grades g ON g.enrollment_id = ce.id
             WHERE ce.student_id = ?
               AND ce.course_id = psp.course_id
               AND (g.is_passed = 1 OR (g.is_passed IS NULL AND ce.is_barred_from_exam = 0))
           )`
      )
      .all(params.studentId, stu.program_id, params.studentId) as Array<{
      course_id: string;
      credits: number;
      is_passed_any: number;
    }>;

    let registeredElectiveCredits = 0;
    let earnedElectiveCredits = 0;
    const countedIds = new Set<string>();
    for (const r of countedRows) {
      const cr = Number(r.credits ?? 0);
      registeredElectiveCredits += cr;
      if (Number(r.is_passed_any) === 1) earnedElectiveCredits += cr;
      countedIds.add(String(r.course_id));
    }

    let isElective = false;
    let isOutOfProgramElective = false;
    let otherProgramCode: string | null = null;
    let otherProgramNameAr: string | null = null;
    let otherProgramNameEn: string | null = null;
    let courseCredits = 0;
    let alreadyCounted = false;

    if (params.courseId) {
      const courseRow = this.db
        .prepare(`SELECT id, credits, is_remedial FROM courses WHERE id = ?`)
        .get(params.courseId) as { id: string; credits: number; is_remedial: number } | undefined;
      courseCredits = Number(courseRow?.credits ?? 0);
      alreadyCounted = countedIds.has(params.courseId);

      const ownPlan = this.db
        .prepare(
          `SELECT requirement_type
           FROM program_study_plan_courses
           WHERE program_id = ? AND course_id = ?
           LIMIT 1`
        )
        .get(stu.program_id, params.courseId) as { requirement_type: string } | undefined;

      if (ownPlan?.requirement_type === 'ELECTIVE' && Number(courseRow?.is_remedial ?? 0) === 0) {
        isElective = true;
      } else if (!ownPlan && Number(courseRow?.is_remedial ?? 0) === 0) {
        const otherElective = this.db
          .prepare(
            `SELECT p.code, p.name_ar, p.name_en
             FROM program_study_plan_courses psp
             JOIN academic_programs p ON p.id = psp.program_id
             WHERE psp.program_id != ?
               AND psp.course_id = ?
               AND psp.requirement_type = 'ELECTIVE'
             LIMIT 1`
          )
          .get(stu.program_id, params.courseId) as
          | { code: string; name_ar: string; name_en: string }
          | undefined;
        if (otherElective) {
          isOutOfProgramElective = true;
          otherProgramCode = otherElective.code;
          otherProgramNameAr = otherElective.name_ar;
          otherProgramNameEn = otherElective.name_en;
        }
      }
    }

    const projectedElectiveCredits =
      isElective && !alreadyCounted
        ? registeredElectiveCredits + courseCredits
        : registeredElectiveCredits;

    return {
      programId: stu.program_id,
      programCode: stu.program_code,
      programNameAr: stu.program_name_ar,
      programNameEn: stu.program_name_en,
      isElective,
      isOutOfProgramElective,
      otherProgramCode,
      otherProgramNameAr,
      otherProgramNameEn,
      registeredElectiveCredits,
      earnedElectiveCredits,
      courseCredits,
      alreadyCounted,
      projectedElectiveCredits,
      requiredElectiveCredits,
      maxElectiveCredits,
      remainingElectivePoolCredits: Math.max(0, maxElectiveCredits - registeredElectiveCredits),
      remainingRequiredElectiveCredits: Math.max(
        0,
        requiredElectiveCredits - earnedElectiveCredits
      ),
    };
  }

  validatePrerequisitesAndThesisGate(params: {
    studentId: string;
    courseId: string;
  }): {
    ok: true;
  } | {
    ok: false;
    code:
      | 'PREREQUISITE_NOT_MET'
      | 'THESIS_CREDITS_NOT_MET'
      | 'ELECTIVE_CREDITS_NOT_MET'
      | 'ELECTIVE_POOL_LIMIT_EXCEEDED'
      | 'OUT_OF_PROGRAM_ELECTIVE';
    messageAr: string;
    messageEn: string;
    missingPrerequisites?: Array<{ id: string; code: string; titleAr: string; titleEn: string }>;
    earnedCredits?: number;
    requiredCredits?: number;
    earnedElectiveCredits?: number;
    requiredElectiveCredits?: number;
    registeredElectiveCredits?: number;
    projectedElectiveCredits?: number;
    maxElectiveCredits?: number;
  } {
    const stu = this.db
      .prepare(
        `SELECT s.id, s.program_id, s.earned_credits, p.required_credits,
                COALESCE(p.required_elective_credits, 0) as required_elective_credits
         FROM students s
         JOIN academic_programs p ON p.id = s.program_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          program_id: string;
          earned_credits: number;
          required_credits: number;
          required_elective_credits: number;
        }
      | undefined;

    if (!stu) return { ok: true };

    // 1. Check if this course is classified as THESIS inside the student's study plan (requires full program required_credits & elective quota)
    const planItem = this.db
      .prepare(
        `SELECT requirement_type
         FROM program_study_plan_courses
         WHERE program_id = ? AND course_id = ?
         LIMIT 1`
      )
      .get(stu.program_id, params.courseId) as { requirement_type: string } | undefined;

    const earnedCredits = Number(stu.earned_credits ?? 0);
    const requiredCredits = Number(stu.required_credits ?? 30);
    const requiredElectiveCredits = Number(stu.required_elective_credits ?? 0);
    if (planItem?.requirement_type === 'THESIS') {
      if (earnedCredits < requiredCredits) {
        return {
          ok: false,
          code: 'THESIS_CREDITS_NOT_MET',
          earnedCredits,
          requiredCredits,
          messageAr: `لا يمكن تسجيل مقرر الرسالة/الأطروحة قبل إتمام ${requiredCredits} وحدة دراسية معتمدة (المنجز حالياً: ${earnedCredits} وحدة).`,
          messageEn: `Cannot register Master's Thesis before completing ${requiredCredits} required credits (currently earned: ${earnedCredits}).`,
        };
      }
      if (requiredElectiveCredits > 0) {
        const elecRow = this.db
          .prepare(
            `SELECT COALESCE(SUM(c.credits), 0) as earned_elec
             FROM program_study_plan_courses psp
             JOIN courses c ON c.id = psp.course_id
             WHERE psp.program_id = ?
               AND psp.requirement_type = 'ELECTIVE'
               AND c.is_remedial = 0
               AND EXISTS (
                 SELECT 1
                 FROM course_enrollments ce
                 JOIN grades g ON g.enrollment_id = ce.id
                 WHERE ce.student_id = ?
                   AND ce.course_id = psp.course_id
                   AND g.is_passed = 1
               )`
          )
          .get(stu.program_id, params.studentId) as { earned_elec: number } | undefined;
        const earnedElectiveCredits = Number(elecRow?.earned_elec ?? 0);
        if (earnedElectiveCredits < requiredElectiveCredits) {
          return {
            ok: false,
            code: 'ELECTIVE_CREDITS_NOT_MET',
            earnedElectiveCredits,
            requiredElectiveCredits,
            messageAr: `لا يمكن تسجيل مقرر الرسالة قبل استيفاء ${requiredElectiveCredits} وحدة من المقررات الاختيارية (المنجز حالياً: ${earnedElectiveCredits} وحدة).`,
            messageEn: `Cannot register Master's Thesis before completing ${requiredElectiveCredits} required elective credits (currently earned: ${earnedElectiveCredits}).`,
          };
        }
      }
    }

    // 2. Check all linked course_prerequisites for a passing attempt
    const prereqs = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en
         FROM course_prerequisites cp
         JOIN courses c ON c.id = cp.prerequisite_course_id
         WHERE cp.course_id = ?
         ORDER BY c.code ASC`
      )
      .all(params.courseId) as Array<{
      id: string;
      code: string;
      title_ar: string;
      title_en: string;
    }>;

    if (prereqs.length > 0) {
      const missing: Array<{ id: string; code: string; titleAr: string; titleEn: string }> = [];
      const hasPassedStmt = this.db.prepare(
        `SELECT 1
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ?
           AND ce.course_id = ?
           AND g.is_passed = 1
         LIMIT 1`
      );
      for (const p of prereqs) {
        const passed = hasPassedStmt.get(params.studentId, p.id);
        if (!passed) {
          missing.push({
            id: p.id,
            code: p.code,
            titleAr: p.title_ar,
            titleEn: p.title_en,
          });
        }
      }
      if (missing.length > 0) {
        const codesList = missing.map((m) => m.code).join(', ');
        return {
          ok: false,
          code: 'PREREQUISITE_NOT_MET',
          missingPrerequisites: missing,
          messageAr: `لا يمكن تسجيل المقرر لعدم استيفاء المتطلب السابق: ${codesList}. يتطلب استثناءً بقرار من رئيس القسم.`,
          messageEn: `Cannot register course: missing prerequisite(s) ${codesList}. Requires a Head of Department decree override.`,
        };
      }
    }

    // 3. Validate elective selection against program elective pool rule (Accounting: 12 cr, EPM: 24 cr)
    const elecStatus = this.computeStudentElectivePoolStatus({
      studentId: params.studentId,
      courseId: params.courseId,
    });
    if (elecStatus) {
      if (elecStatus.isOutOfProgramElective) {
        return {
          ok: false,
          code: 'OUT_OF_PROGRAM_ELECTIVE',
          registeredElectiveCredits: elecStatus.registeredElectiveCredits,
          maxElectiveCredits: elecStatus.maxElectiveCredits,
          messageAr: `هذا المقرر اختياري تابع لبرنامج آخر (${elecStatus.otherProgramNameAr ?? elecStatus.otherProgramCode}) ولا يندرج ضمن قائمة المقررات الاختيارية لبرنامج ${elecStatus.programNameAr}.`,
          messageEn: `This elective belongs to another program (${elecStatus.otherProgramNameEn ?? elecStatus.otherProgramCode}) and is outside the ${elecStatus.programNameEn} elective pool.`,
        };
      }
      if (
        elecStatus.isElective &&
        elecStatus.maxElectiveCredits > 0 &&
        !elecStatus.alreadyCounted &&
        elecStatus.projectedElectiveCredits > elecStatus.maxElectiveCredits
      ) {
        return {
          ok: false,
          code: 'ELECTIVE_POOL_LIMIT_EXCEEDED',
          registeredElectiveCredits: elecStatus.registeredElectiveCredits,
          projectedElectiveCredits: elecStatus.projectedElectiveCredits,
          maxElectiveCredits: elecStatus.maxElectiveCredits,
          messageAr: `يتجاوز هذا التسجيل الحد الأقصى للمقررات الاختيارية في برنامج ${elecStatus.programNameAr} (${elecStatus.maxElectiveCredits} وحدة دراسية؛ المسجل/المجتاز حالياً: ${elecStatus.registeredElectiveCredits}، الإجمالي المتوقع: ${elecStatus.projectedElectiveCredits}).`,
          messageEn: `Registration exceeds the ${elecStatus.maxElectiveCredits}-credit elective pool limit for ${elecStatus.programNameEn} (current active/earned: ${elecStatus.registeredElectiveCredits}, projected: ${elecStatus.projectedElectiveCredits}).`,
        };
      }
    }

    return { ok: true };
  }

  registerCourse(params: {
    studentId: string;
    courseId: string;
    termCode: string;
    isRetakeForImprovement: boolean;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
    overridePrerequisite?: boolean;
    overrideDecreeRef?: string;
    overrideNotes?: string;
    canOverridePrerequisite?: boolean;
  }) {
    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: params.termCode,
      windowType: 'REGISTRATION',
      targetId: params.studentId,
      requireCataloguedTerm: false,
    });

    this.validateCourseRetake(params.studentId, params.courseId, params.isRetakeForImprovement);

    const gate = this.validatePrerequisitesAndThesisGate({
      studentId: params.studentId,
      courseId: params.courseId,
    });
    let appliedPrereqOverride: {
      code: string;
      decreeRef: string;
      notes: string | null;
      missingPrerequisites?: string[];
      earnedCredits?: number;
      requiredCredits?: number;
      earnedElectiveCredits?: number;
      requiredElectiveCredits?: number;
      registeredElectiveCredits?: number;
      projectedElectiveCredits?: number;
      maxElectiveCredits?: number;
    } | null = null;

    if (!gate.ok) {
      if (!params.overridePrerequisite) {
        throw new Decree501Error(409, gate.code, gate.messageAr, gate.messageEn);
      }
      if (!params.canOverridePrerequisite) {
        throw new Decree501Error(
          403,
          'PREREQUISITE_OVERRIDE_FORBIDDEN',
          'استثناء المتطلبات السابقة أو ضوابط المقررات الاختيارية والرسالة مقصور على رئيس القسم المختص بقرار رسمي.',
          'Overriding prerequisites, elective pool limits, or the thesis credit requirement is restricted to the Head of Department with an official decree.'
        );
      }
      const cleanDecree =
        typeof params.overrideDecreeRef === 'string' ? params.overrideDecreeRef.trim() : '';
      if (cleanDecree.length < 3) {
        throw new Decree501Error(
          400,
          'OVERRIDE_DECREE_REQUIRED',
          'يجب إدخال رقم القرار الرسمي لتسجيل الاستثناء الأكاديمي.',
          'An official decree reference is required to authorize this academic registration override.'
        );
      }
      appliedPrereqOverride = {
        code: gate.code,
        decreeRef: cleanDecree.slice(0, 120),
        notes:
          typeof params.overrideNotes === 'string' && params.overrideNotes.trim()
            ? params.overrideNotes.trim().slice(0, 300)
            : null,
        ...(gate.missingPrerequisites
          ? { missingPrerequisites: gate.missingPrerequisites.map((m) => m.code) }
          : {}),
        ...(gate.earnedCredits !== undefined ? { earnedCredits: gate.earnedCredits } : {}),
        ...(gate.requiredCredits !== undefined ? { requiredCredits: gate.requiredCredits } : {}),
        ...(gate.earnedElectiveCredits !== undefined
          ? { earnedElectiveCredits: gate.earnedElectiveCredits }
          : {}),
        ...(gate.requiredElectiveCredits !== undefined
          ? { requiredElectiveCredits: gate.requiredElectiveCredits }
          : {}),
        ...(gate.registeredElectiveCredits !== undefined
          ? { registeredElectiveCredits: gate.registeredElectiveCredits }
          : {}),
        ...(gate.projectedElectiveCredits !== undefined
          ? { projectedElectiveCredits: gate.projectedElectiveCredits }
          : {}),
        ...(gate.maxElectiveCredits !== undefined
          ? { maxElectiveCredits: gate.maxElectiveCredits }
          : {}),
      };
    }

    const course = this.db
      .prepare('SELECT id, code, credits, is_remedial FROM courses WHERE id = ?')
      .get(params.courseId) as { id: string; code: string; credits: number; is_remedial: number };

    const priorCountRow = this.db
      .prepare('SELECT COUNT(*) as cnt FROM course_enrollments WHERE student_id = ? AND course_id = ?')
      .get(params.studentId, params.courseId) as { cnt: number };
    const attemptNumber = priorCountRow.cnt + 1;

    const enrollmentId = `enr-${crypto.randomUUID()}`;
    const gradeId = `grd-${crypto.randomUUID()}`;

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO course_enrollments (
            id, student_id, course_id, term_code, attempt_number,
            is_retake_for_improvement, absence_percentage, has_approved_excuse, is_barred_from_exam
          ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0)`
        )
        .run(
          enrollmentId,
          params.studentId,
          params.courseId,
          params.termCode,
          attemptNumber,
          params.isRetakeForImprovement ? 1 : 0
        );

      this.db
        .prepare(
          `INSERT INTO grades (
            id, enrollment_id, midterm_score, research_activity, final_exam_score,
            total_score, grade_label_ar, grade_label_en, is_passed, status
          ) VALUES (?, ?, 0, 0, 0, 0, 'قيد الرصد', 'Pending', NULL, 'DRAFT')`
        )
        .run(gradeId, enrollmentId);

      if (attemptNumber > 1 && params.isRetakeForImprovement && course.is_remedial === 0) {
        this.db
          .prepare('UPDATE students SET retaken_credits_used = retaken_credits_used + ? WHERE id = ?')
          .run(course.credits, params.studentId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: appliedPrereqOverride ? 'REGISTER_COURSE_PREREQ_OVERRIDE' : 'REGISTER_COURSE',
        entityType: 'CourseEnrollment',
        entityId: enrollmentId,
        oldValues: null,
        newValues: {
          studentId: params.studentId,
          courseId: params.courseId,
          attemptNumber,
          isRetakeForImprovement: params.isRetakeForImprovement,
          ...(appliedPrereqOverride ? { prerequisiteOverride: appliedPrereqOverride } : {}),
        },
        decreeRef: appliedPrereqOverride ? appliedPrereqOverride.decreeRef : 'Decree-501-Registration',
        ipAddress: params.ipAddress,
      });
    });

    tx();

    const academicLoad = this.calculateStudentAcademicLoad(params.studentId, params.termCode);
    const termLoad = academicLoad.focusTermLoad;
    let overloadAlert: { logId: string; messagePreview: string } | null = null;

    if (termLoad && termLoad.isOverloaded) {
      const dispatched = new NotificationService(this.db).dispatchAcademicLoadOverloadAlertSync({
        studentId: params.studentId,
        termCode: params.termCode,
        totalCredits: termLoad.totalCredits,
        maxAllowedCredits: termLoad.maxAllowedCredits,
        courseId: course.id,
        courseCode: course.code,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        ipAddress: params.ipAddress,
      });
      if (dispatched) {
        overloadAlert = { logId: dispatched.logId, messagePreview: dispatched.messagePreview };
      }
    }

    const electiveValidation = this.computeStudentElectivePoolStatus({
      studentId: params.studentId,
      courseId: params.courseId,
    });

    return {
      enrollmentId,
      gradeId,
      attemptNumber,
      academicLoad,
      overloadAlert,
      electiveValidation: electiveValidation
        ? {
            isElective: electiveValidation.isElective,
            registeredElectiveCredits: electiveValidation.registeredElectiveCredits,
            earnedElectiveCredits: electiveValidation.earnedElectiveCredits,
            requiredElectiveCredits: electiveValidation.requiredElectiveCredits,
            maxElectiveCredits: electiveValidation.maxElectiveCredits,
            remainingElectivePoolCredits: electiveValidation.remainingElectivePoolCredits,
            remainingRequiredElectiveCredits: electiveValidation.remainingRequiredElectiveCredits,
          }
        : null,
    };
  }

  dropCourseEnrollment(params: {
    enrollmentId: string;
    reason?: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const row = this.db
      .prepare(
        `SELECT ce.id, ce.student_id, ce.course_id, ce.term_code, ce.attempt_number,
                ce.is_retake_for_improvement, ce.is_barred_from_exam,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial,
                g.id as grade_id, g.status as grade_status
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         LEFT JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.id = ?`
      )
      .get(params.enrollmentId) as
      | {
          id: string;
          student_id: string;
          course_id: string;
          term_code: string;
          attempt_number: number;
          is_retake_for_improvement: number;
          is_barred_from_exam: number;
          course_code: string;
          course_title_ar: string;
          course_title_en: string;
          credits: number;
          is_remedial: number;
          grade_id: string | null;
          grade_status: GradeStatus | null;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ENROLLMENT_NOT_FOUND',
        'سجل تسجيل المقرر غير موجود.',
        'Course enrollment record not found.'
      );
    }

    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: row.term_code,
      windowType: 'ADD_DROP',
      targetId: row.student_id,
      requireCataloguedTerm: false,
    });

    if (row.grade_status && row.grade_status !== GradeStatus.DRAFT) {
      throw new Decree501Error(
        409,
        'ENROLLMENT_GRADE_SUBMITTED',
        'لا يمكن إسقاط مقرر بعد تسليم أو اعتماد درجاته؛ يُرجى استخدام نموذج الانسحاب الرسمي وفق اللائحة 501.',
        'Cannot drop a course after grades have been submitted or locked; please use official withdrawal.'
      );
    }

    if (Number(row.is_barred_from_exam) === 1) {
      throw new Decree501Error(
        409,
        'STUDENT_BARRED_FROM_EXAM',
        'لا يمكن إسقاط مقرر صدر فيه حرمان غياب (تجاوز 25%).',
        'Cannot drop a course with active >25% absence exam barring.'
      );
    }

    const cleanReason =
      typeof params.reason === 'string' && params.reason.trim()
        ? params.reason.trim().slice(0, 400)
        : null;

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM course_enrollments WHERE id = ?').run(row.id);

      if (
        Number(row.attempt_number) > 1 &&
        Number(row.is_retake_for_improvement) === 1 &&
        Number(row.is_remedial) === 0
      ) {
        this.db
          .prepare(
            'UPDATE students SET retaken_credits_used = MAX(0, retaken_credits_used - ?) WHERE id = ?'
          )
          .run(Number(row.credits), row.student_id);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'DROP_COURSE_ENROLLMENT',
        entityType: 'CourseEnrollment',
        entityId: row.id,
        oldValues: {
          studentId: row.student_id,
          courseId: row.course_id,
          courseCode: row.course_code,
          termCode: row.term_code,
          attemptNumber: row.attempt_number,
          isRetakeForImprovement: Number(row.is_retake_for_improvement) === 1,
          credits: row.credits,
        },
        newValues: {
          dropped: true,
          reason: cleanReason,
        },
        decreeRef: 'Decree-501-AddDrop',
        ipAddress: params.ipAddress,
      });
    })();

    const gpaMetrics = this.recalculateStudentGPA(row.student_id);
    const academicLoad = this.calculateStudentAcademicLoad(row.student_id, row.term_code);

    return {
      dropped: true,
      enrollmentId: row.id,
      studentId: row.student_id,
      courseId: row.course_id,
      courseCode: row.course_code,
      termCode: row.term_code,
      gpaMetrics,
      academicLoad,
    };
  }

  evaluateAndSaveGrade(params: {
    enrollmentId: string;
    midtermScore: number;
    researchActivity: number;
    finalExamScore: number;
    absencePercentage: number;
    hasApprovedExcuse: boolean;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }) {
    const row = this.db
      .prepare(
        `SELECT g.id as grade_id, g.status, ce.student_id, ce.course_id, ce.term_code, ce.section_code,
                ce.attendance_warning_issued, ce.attendance_barring_logged,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.is_remedial, p.min_course_pass_grade
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         JOIN students s ON s.id = ce.student_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE ce.id = ?`
      )
      .get(params.enrollmentId) as
      | {
          grade_id: string;
          status: GradeStatus;
          student_id: string;
          course_id: string;
          term_code: string;
          section_code: string;
          attendance_warning_issued: number;
          attendance_barring_logged: number;
          course_code: string;
          course_title_ar: string;
          course_title_en: string;
          is_remedial: number;
          min_course_pass_grade: number;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(404, 'ENROLLMENT_NOT_FOUND', 'سجل التسجيل غير موجود.', 'Enrollment not found.');
    }

    if (row.status === GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'السجل معتمد ومقفل نهائياً من عميد الكلية (HTTP 423 Locked) — يتطلب فتح مراجعة موضوعية.',
        'Grade is LOCKED_BY_COLLEGE (423 Locked). Open an objective review to amend.'
      );
    }

    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: row.term_code,
      windowType: 'GRADE_ENTRY',
      targetId: row.course_id,
      requireCataloguedTerm: false,
    });

    if (
      !Number.isFinite(params.midtermScore) ||
      !Number.isFinite(params.researchActivity) ||
      !Number.isFinite(params.finalExamScore) ||
      params.midtermScore < 0 ||
      params.midtermScore > 20 ||
      params.researchActivity < 0 ||
      params.researchActivity > 20 ||
      params.finalExamScore < 0 ||
      params.finalExamScore > 60
    ) {
      throw new Decree501Error(
        400,
        'INVALID_SCORE_RANGE',
        'نطاق الدرجات غير صحيح: النصفي (0-20)، النشاط (0-20)، النهائي (0-60).',
        'Scores out of bounds: midterm (0-20), activity (0-20), final (0-60).'
      );
    }

    if (
      !Number.isFinite(params.absencePercentage) ||
      params.absencePercentage < 0 ||
      params.absencePercentage > 100
    ) {
      throw new Decree501Error(
        400,
        'INVALID_ABSENCE_PERCENTAGE',
        'نسبة الغياب يجب أن تكون قيمة رقمية بين 0% و 100%.',
        'Absence percentage must be a finite number between 0% and 100%.'
      );
    }

    const acadParams = getAcademicParameters(this.db);
    // Libyan Academy 2022 Regulation — Article 37: ≥ 25% unexcused absence bars from final exam & awards F
    const isBarred = params.absencePercentage >= acadParams.maxAbsencePct && !params.hasApprovedExcuse;
    const prevWarnFlag = Number(row.attendance_warning_issued ?? 0) === 1;
    const nextWarnFlag = !isBarred && params.absencePercentage > acadParams.absenceWarningPct;
    const effectiveFinal = isBarred ? 0 : params.finalExamScore;
    const effectiveTotal = isBarred
      ? 0
      : Number((params.midtermScore + params.researchActivity + effectiveFinal).toFixed(2));
    const isPassed = isBarred ? false : effectiveTotal >= row.min_course_pass_grade;
    const labels = isBarred
      ? {
          ar: `محروم (غياب ≥ ${acadParams.maxAbsencePct}%)`,
          en: `Barred (Absence ≥ ${acadParams.maxAbsencePct}%)`,
        }
      : mapLibyanGradeLabel(effectiveTotal, row.is_remedial === 1, acadParams);
    const notifService = new NotificationService(this.db);

    const tx = this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE course_enrollments
           SET absence_percentage = ?, has_approved_excuse = ?, is_barred_from_exam = ?,
               attendance_warning_issued = ?, attendance_barring_logged = ?
           WHERE id = ?`
        )
        .run(
          params.absencePercentage,
          params.hasApprovedExcuse ? 1 : 0,
          isBarred ? 1 : 0,
          nextWarnFlag ? 1 : 0,
          isBarred ? 1 : 0,
          params.enrollmentId
        );

      this.db
        .prepare(
          `UPDATE grades
           SET midterm_score = ?, research_activity = ?, final_exam_score = ?,
               total_score = ?, grade_label_ar = ?, grade_label_en = ?, is_passed = ?
           WHERE id = ?`
        )
        .run(
          params.midtermScore,
          params.researchActivity,
          effectiveFinal,
          effectiveTotal,
          labels.ar,
          labels.en,
          isPassed ? 1 : 0,
          row.grade_id
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: isBarred ? 'EVALUATE_GRADE_BARRED_ABSENCE' : 'EVALUATE_GRADE',
        entityType: 'Grade',
        entityId: row.grade_id,
        oldValues: { status: row.status },
        newValues: {
          midtermScore: params.midtermScore,
          researchActivity: params.researchActivity,
          finalExamScore: effectiveFinal,
          totalScore: effectiveTotal,
          isPassed,
          isBarredFromExam: isBarred,
          absencePercentage: params.absencePercentage,
        },
        decreeRef: isBarred ? 'Decree-501-Absence-25Pct' : 'Decree-501-Grade-Eval',
        ipAddress: params.ipAddress,
      });

      if (nextWarnFlag && !prevWarnFlag) {
        notifService.dispatchAttendanceWarningAlertSync({
          studentId: row.student_id,
          courseId: row.course_id,
          courseCode: row.course_code,
          courseTitleAr: row.course_title_ar,
          courseTitleEn: row.course_title_en,
          termCode: row.term_code,
          sectionCode: row.section_code,
          absencePercentage: params.absencePercentage,
          warningThresholdPct: acadParams.absenceWarningPct,
          maxAbsencePct: acadParams.maxAbsencePct,
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        });
      }
    });

    tx();
    return {
      gradeId: row.grade_id,
      isBarredFromExam: isBarred,
      finalExamScore: effectiveFinal,
      totalScore: effectiveTotal,
      isPassed,
      gradeLabelAr: labels.ar,
      gradeLabelEn: labels.en,
    };
  }

  recalculateStudentGPA(studentId: string): {
    cumulativeGpa: number;
    earnedCredits: number;
  } {
    // Only LOCKED_BY_COLLEGE core courses (is_remedial === 0) count toward GPA and earned credits.
    // For retaken core courses, use the latest LOCKED_BY_COLLEGE attempt per course.
    const lockedCoreRows = this.db
      .prepare(
        `SELECT ce.course_id, ce.attempt_number, c.credits, g.total_score, g.is_passed
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         WHERE ce.student_id = ?
           AND c.is_remedial = 0
           AND g.status = 'LOCKED_BY_COLLEGE'
         ORDER BY ce.course_id ASC, ce.attempt_number DESC, COALESCE(g.locked_at, '') DESC, ce.rowid DESC`
      )
      .all(studentId) as {
      course_id: string;
      attempt_number: number;
      credits: number;
      total_score: number;
      is_passed: number;
    }[];

    const latestByCourse = new Map<
      string,
      { credits: number; totalScore: number; isPassed: boolean }
    >();

    for (const row of lockedCoreRows) {
      if (!latestByCourse.has(row.course_id)) {
        latestByCourse.set(row.course_id, {
          credits: row.credits,
          totalScore: row.total_score,
          isPassed: row.is_passed === 1,
        });
      }
    }

    let weightedSum = 0;
    let totalAttemptedCredits = 0;
    let earnedCredits = 0;

    for (const entry of latestByCourse.values()) {
      weightedSum += entry.totalScore * entry.credits;
      totalAttemptedCredits += entry.credits;
      if (entry.isPassed) {
        earnedCredits += entry.credits;
      }
    }

    const transferRow = this.db
      .prepare(
        `SELECT COALESCE(SUM(credited_hours), 0) as transfer_credits
         FROM credit_transfer_equivalencies
         WHERE student_id = ? AND status = 'APPROVED'`
      )
      .get(studentId) as { transfer_credits: number } | undefined;

    earnedCredits += Number(transferRow?.transfer_credits ?? 0);

    const cumulativeGpa =
      totalAttemptedCredits > 0 ? Number((weightedSum / totalAttemptedCredits).toFixed(2)) : 0;

    this.db
      .prepare('UPDATE students SET cumulative_gpa = ?, earned_credits = ? WHERE id = ?')
      .run(cumulativeGpa, earnedCredits, studentId);

    return { cumulativeGpa, earnedCredits };
  }
}
