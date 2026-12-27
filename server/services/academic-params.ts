import type Database from 'better-sqlite3';
import { StudentLifecycleState } from '../../src/types/sis';

export interface AcademicParameters {
  minCoursePassGrade: number;
  minGraduationGpa: number;
  excellentMin: number;
  veryGoodMin: number;
  goodMin: number;
  maxRetakeCreditsCap: number;
  maxRetakeThresholdScore: number;
  maxTermCreditsLoad: number;
  minTermCreditsLoad: number;
  graduationTermMaxCreditsLoad: number;
  maxAbsencePct: number;
  maxSuspensionTerms: number;
  maxAcademicWarnings: number;
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
  qrRotationSeconds: number;
  lateGraceMinutes: number;
  lateToAbsentRatio: number;
  absenceWarningPct: number;
  maxPlagiarismPct: number;
  maxConsecutiveInterruptedTerms: number;
  enforceFinancialHoldMasking: boolean;
  allowStudentExcusePetitions: boolean;
  requirePrivilegedMfa: boolean;
  // Libyan Academy Study & Examinations Regulation (2022)
  addDropWindowWeeks: number;
  withdrawalDeadlineWeek: number;
  incompleteMaxGradeScore: number;
  minTransferGradeScore: number;
  maxTransferEquivalencyPct: number;
  minTransferSyllabusSimilarityPct: number;
  extensionRequestLeadMonths: number;
  masterMinDurationMonths: number;
  masterMaxDurationMonths: number;
  masterMaxExtensionMonths: number;
  phdMinDurationMonths: number;
  phdMaxDurationMonths: number;
  phdMaxExtensionMonths: number;
  masterDefenseNoticeWeeks: number;
  phdDefenseNoticeWeeks: number;
  defenseCommitteeMaxMonths: number;
  minorRevisionMaxMonths: number;
  majorRevisionMaxMonths: number;
  masterRedefenseMonths: number;
  phdRedefenseMonths: number;
  bindingDecreeMaxMonths: number;
  requiredPrintCopies: number;
  requiredDigitalCopies: number;
  diplomaExitMinCredits: number;
  diplomaExitMinGpa: number;
  topStudentExemptionMaxTimes: number;
  topStudentExemptionMinCourses: number;
}

export const DEFAULT_ACADEMIC_PARAMS: AcademicParameters = {
  // Article 33 & 40–41: Master's pass = C (65% / 2.0), Grad GPA = B (75% / 3.0)
  minCoursePassGrade: 65,
  minGraduationGpa: 75,
  excellentMin: 85,
  veryGoodMin: 75,
  goodMin: 65,
  // Article 25 & 33: Cannot retake passed course with >= B (75%)
  maxRetakeCreditsCap: 9,
  maxRetakeThresholdScore: 75,
  // Article 23: Min 6 (2 courses), Max 9 (3 courses), Graduation term exception 12 (4 courses)
  maxTermCreditsLoad: 9,
  minTermCreditsLoad: 6,
  graduationTermMaxCreditsLoad: 12,
  // Article 37: >= 25% unexcused absence bars from final exam & awards F
  maxAbsencePct: 25,
  // Article 27: Max 2 suspension terms
  maxSuspensionTerms: 2,
  // Article 39: 3 consecutive academic warnings trigger dismissal
  maxAcademicWarnings: 3,
  maxCoursesPerLecturer: 2,
  maxConcurrentSupervisedStudents: 5,
  qrRotationSeconds: 30,
  lateGraceMinutes: 15,
  lateToAbsentRatio: 3,
  absenceWarningPct: 15,
  maxPlagiarismPct: 20,
  // Article 21 & 39.4: 2 consecutive interrupted terms without excuse
  maxConsecutiveInterruptedTerms: 2,
  enforceFinancialHoldMasking: true,
  allowStudentExcusePetitions: true,
  requirePrivilegedMfa: false,
  // Articles 28–32: Add/Drop, Withdrawal (W), Incomplete (I)
  addDropWindowWeeks: 2,
  withdrawalDeadlineWeek: 10,
  incompleteMaxGradeScore: 79,
  // Article 17: Transfer Equivalency (min B = 75%, max 50% of courses, >=75% syllabus match)
  minTransferGradeScore: 75,
  maxTransferEquivalencyPct: 50,
  minTransferSyllabusSimilarityPct: 75,
  // Articles 34–35: Study Duration & Extensions
  extensionRequestLeadMonths: 4,
  masterMinDurationMonths: 24,
  masterMaxDurationMonths: 42,
  masterMaxExtensionMonths: 6,
  phdMinDurationMonths: 36,
  phdMaxDurationMonths: 60,
  phdMaxExtensionMonths: 12,
  // Articles 61, 63, 66–67: Defense Notice, Revision Caps, Binding & Deposit
  masterDefenseNoticeWeeks: 2,
  phdDefenseNoticeWeeks: 4,
  defenseCommitteeMaxMonths: 3,
  minorRevisionMaxMonths: 3,
  majorRevisionMaxMonths: 6,
  masterRedefenseMonths: 6,
  phdRedefenseMonths: 12,
  bindingDecreeMaxMonths: 1,
  requiredPrintCopies: 3,
  requiredDigitalCopies: 3,
  // Article 5: Postgraduate Diploma Exit
  diplomaExitMinCredits: 24,
  diplomaExitMinGpa: 65,
  // Article 22: Top-student tuition exemption
  topStudentExemptionMaxTimes: 2,
  topStudentExemptionMinCourses: 3,
};

export const TERMINAL_STUDENT_STATES: readonly StudentLifecycleState[] = [
  StudentLifecycleState.GRADUATED,
  StudentLifecycleState.DISMISSED_ACADEMIC,
  StudentLifecycleState.DISMISSED_PLAGIARISM,
  StudentLifecycleState.WITHDRAWN,
];

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Math.round(num)));
}

function clampNum(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, Number(num.toFixed(2))));
}

function parseBoolParam(val: unknown, fallback: boolean): boolean {
  if (typeof val === 'boolean') return val;
  if (val === 1 || val === 'true') return true;
  if (val === 0 || val === 'false') return false;
  return fallback;
}

export function sanitizeAcademicParameters(
  raw: Record<string, unknown> | null | undefined,
  base: AcademicParameters = DEFAULT_ACADEMIC_PARAMS
): AcademicParameters {
  const src = raw ?? {};
  return {
    minCoursePassGrade: clampNum(src.minCoursePassGrade, base.minCoursePassGrade, 50, 100),
    minGraduationGpa: clampNum(src.minGraduationGpa, base.minGraduationGpa, 50, 100),
    excellentMin: clampNum(src.excellentMin, base.excellentMin, 70, 100),
    veryGoodMin: clampNum(src.veryGoodMin, base.veryGoodMin, 60, 95),
    goodMin: clampNum(src.goodMin, base.goodMin, 50, 90),
    maxRetakeCreditsCap: clampInt(src.maxRetakeCreditsCap, base.maxRetakeCreditsCap, 0, 30),
    maxRetakeThresholdScore: clampNum(src.maxRetakeThresholdScore, base.maxRetakeThresholdScore, 50, 100),
    maxTermCreditsLoad: clampInt(src.maxTermCreditsLoad, base.maxTermCreditsLoad, 3, 24),
    minTermCreditsLoad: clampInt(src.minTermCreditsLoad, base.minTermCreditsLoad, 0, 12),
    graduationTermMaxCreditsLoad: clampInt(
      src.graduationTermMaxCreditsLoad,
      base.graduationTermMaxCreditsLoad,
      6,
      24
    ),
    maxAbsencePct: clampNum(src.maxAbsencePct, base.maxAbsencePct, 5, 100),
    maxSuspensionTerms: clampInt(src.maxSuspensionTerms, base.maxSuspensionTerms, 1, 10),
    maxAcademicWarnings: clampInt(src.maxAcademicWarnings, base.maxAcademicWarnings, 1, 10),
    maxCoursesPerLecturer: clampInt(src.maxCoursesPerLecturer, base.maxCoursesPerLecturer, 1, 10),
    maxConcurrentSupervisedStudents: clampInt(
      src.maxConcurrentSupervisedStudents,
      base.maxConcurrentSupervisedStudents,
      1,
      20
    ),
    qrRotationSeconds: clampInt(src.qrRotationSeconds, base.qrRotationSeconds, 10, 120),
    lateGraceMinutes: clampInt(src.lateGraceMinutes, base.lateGraceMinutes, 1, 60),
    lateToAbsentRatio: clampInt(src.lateToAbsentRatio, base.lateToAbsentRatio, 1, 10),
    absenceWarningPct: clampInt(src.absenceWarningPct, base.absenceWarningPct, 5, 50),
    maxPlagiarismPct: clampNum(src.maxPlagiarismPct, base.maxPlagiarismPct, 5, 50),
    maxConsecutiveInterruptedTerms: clampInt(
      src.maxConsecutiveInterruptedTerms,
      base.maxConsecutiveInterruptedTerms,
      1,
      6
    ),
    enforceFinancialHoldMasking: parseBoolParam(
      src.enforceFinancialHoldMasking,
      base.enforceFinancialHoldMasking
    ),
    allowStudentExcusePetitions: parseBoolParam(
      src.allowStudentExcusePetitions,
      base.allowStudentExcusePetitions
    ),
    requirePrivilegedMfa: parseBoolParam(
      src.requirePrivilegedMfa,
      base.requirePrivilegedMfa
    ),
    addDropWindowWeeks: clampInt(src.addDropWindowWeeks, base.addDropWindowWeeks, 1, 6),
    withdrawalDeadlineWeek: clampInt(src.withdrawalDeadlineWeek, base.withdrawalDeadlineWeek, 4, 16),
    incompleteMaxGradeScore: clampNum(src.incompleteMaxGradeScore, base.incompleteMaxGradeScore, 65, 100),
    minTransferGradeScore: clampNum(src.minTransferGradeScore, base.minTransferGradeScore, 65, 100),
    maxTransferEquivalencyPct: clampNum(
      src.maxTransferEquivalencyPct,
      base.maxTransferEquivalencyPct,
      10,
      75
    ),
    minTransferSyllabusSimilarityPct: clampNum(
      src.minTransferSyllabusSimilarityPct,
      base.minTransferSyllabusSimilarityPct,
      50,
      100
    ),
    extensionRequestLeadMonths: clampInt(
      src.extensionRequestLeadMonths,
      base.extensionRequestLeadMonths,
      1,
      12
    ),
    masterMinDurationMonths: clampInt(src.masterMinDurationMonths, base.masterMinDurationMonths, 12, 48),
    masterMaxDurationMonths: clampInt(src.masterMaxDurationMonths, base.masterMaxDurationMonths, 24, 72),
    masterMaxExtensionMonths: clampInt(src.masterMaxExtensionMonths, base.masterMaxExtensionMonths, 0, 24),
    phdMinDurationMonths: clampInt(src.phdMinDurationMonths, base.phdMinDurationMonths, 24, 60),
    phdMaxDurationMonths: clampInt(src.phdMaxDurationMonths, base.phdMaxDurationMonths, 36, 96),
    phdMaxExtensionMonths: clampInt(src.phdMaxExtensionMonths, base.phdMaxExtensionMonths, 0, 36),
    masterDefenseNoticeWeeks: clampInt(src.masterDefenseNoticeWeeks, base.masterDefenseNoticeWeeks, 1, 8),
    phdDefenseNoticeWeeks: clampInt(src.phdDefenseNoticeWeeks, base.phdDefenseNoticeWeeks, 2, 12),
    defenseCommitteeMaxMonths: clampInt(src.defenseCommitteeMaxMonths, base.defenseCommitteeMaxMonths, 1, 12),
    minorRevisionMaxMonths: clampInt(src.minorRevisionMaxMonths, base.minorRevisionMaxMonths, 1, 12),
    majorRevisionMaxMonths: clampInt(src.majorRevisionMaxMonths, base.majorRevisionMaxMonths, 1, 18),
    masterRedefenseMonths: clampInt(src.masterRedefenseMonths, base.masterRedefenseMonths, 1, 24),
    phdRedefenseMonths: clampInt(src.phdRedefenseMonths, base.phdRedefenseMonths, 3, 24),
    bindingDecreeMaxMonths: clampInt(src.bindingDecreeMaxMonths, base.bindingDecreeMaxMonths, 1, 6),
    requiredPrintCopies: clampInt(src.requiredPrintCopies, base.requiredPrintCopies, 1, 10),
    requiredDigitalCopies: clampInt(src.requiredDigitalCopies, base.requiredDigitalCopies, 1, 10),
    diplomaExitMinCredits: clampInt(src.diplomaExitMinCredits, base.diplomaExitMinCredits, 12, 36),
    diplomaExitMinGpa: clampNum(src.diplomaExitMinGpa, base.diplomaExitMinGpa, 60, 85),
    topStudentExemptionMaxTimes: clampInt(
      src.topStudentExemptionMaxTimes,
      base.topStudentExemptionMaxTimes,
      0,
      6
    ),
    topStudentExemptionMinCourses: clampInt(
      src.topStudentExemptionMinCourses,
      base.topStudentExemptionMinCourses,
      1,
      6
    ),
  };
}

export function validateAcademicParametersRelationships(
  p: AcademicParameters
): { valid: true } | { valid: false; code: string; messageAr: string; messageEn: string } {
  if (p.excellentMin <= p.veryGoodMin || p.veryGoodMin <= p.goodMin || p.goodMin < p.minCoursePassGrade) {
    return {
      valid: false,
      code: 'INVALID_GRADE_SCALE',
      messageAr:
        'تسلسل التقديرات غير منطقي: يجب أن يكون (ممتاز > جيد جداً > جيد ≥ حد النجاح بالمقرر).',
      messageEn:
        'Invalid grade threshold order: Excellent must exceed Very Good, which must exceed Good (>= min course pass grade).',
    };
  }
  if (p.absenceWarningPct >= p.maxAbsencePct) {
    return {
      valid: false,
      code: 'INVALID_ABSENCE_THRESHOLDS',
      messageAr: 'عتبة التنبيه المبكر للغياب يجب أن تكون أقل من نسبة الحرمان النهائي.',
      messageEn: 'Early absence warning threshold must be strictly lower than the barring limit.',
    };
  }
  if (p.minGraduationGpa < p.minCoursePassGrade) {
    return {
      valid: false,
      code: 'INVALID_GRADUATION_GPA',
      messageAr: 'الحد الأدنى لمعدل التخرج لا يجوز أن يقل عن حد النجاح في المقرر.',
      messageEn: 'Minimum graduation GPA cannot be lower than minimum course pass grade.',
    };
  }
  if (p.minTermCreditsLoad > p.maxTermCreditsLoad) {
    return {
      valid: false,
      code: 'INVALID_TERM_CREDIT_LOAD_BOUNDS',
      messageAr: 'الحد الأدنى للعبء الأكاديمي الفصلي لا يجوز أن يتجاوز الحد الأقصى المسموح به.',
      messageEn: 'Minimum term credit load cannot exceed maximum allowed term credit load.',
    };
  }
  return { valid: true };
}

export function getAcademicParameters(db: Database.Database): AcademicParameters {
  const row = db
    .prepare("SELECT value FROM system_config WHERE key = 'academic_parameters'")
    .get() as { value: string } | undefined;
  if (!row) return { ...DEFAULT_ACADEMIC_PARAMS };
  try {
    const parsed = JSON.parse(row.value) as Record<string, unknown>;
    return sanitizeAcademicParameters(parsed, DEFAULT_ACADEMIC_PARAMS);
  } catch {
    return { ...DEFAULT_ACADEMIC_PARAMS };
  }
}

export function countLecturerCourses(
  db: Database.Database,
  instructorUserId: string,
  excludeCourseId?: string
): number {
  if (excludeCourseId) {
    const row = db
      .prepare(
        'SELECT COUNT(*) as cnt FROM courses WHERE instructor_user_id = ? AND id != ?'
      )
      .get(instructorUserId, excludeCourseId) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM courses WHERE instructor_user_id = ?')
    .get(instructorUserId) as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function countConcurrentSupervisedStudents(
  db: Database.Database,
  supervisorUserId: string,
  excludeThesisId?: string
): number {
  const placeholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
  if (excludeThesisId) {
    const row = db
      .prepare(
        `SELECT COUNT(DISTINCT t.student_id) as cnt
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         JOIN students s ON s.id = t.student_id
         WHERE sa.supervisor_user_id = ?
           AND s.current_state NOT IN (${placeholders})
           AND t.id != ?`
      )
      .get(supervisorUserId, ...TERMINAL_STUDENT_STATES, excludeThesisId) as { cnt: number };
    return Number(row?.cnt ?? 0);
  }

  const row = db
    .prepare(
      `SELECT COUNT(DISTINCT t.student_id) as cnt
       FROM supervisor_assignments sa
       JOIN theses t ON t.id = sa.thesis_id
       JOIN students s ON s.id = t.student_id
       WHERE sa.supervisor_user_id = ?
         AND s.current_state NOT IN (${placeholders})`
    )
    .get(supervisorUserId, ...TERMINAL_STUDENT_STATES) as { cnt: number };
  return Number(row?.cnt ?? 0);
}

export function countFacultyAdminLoad(
  db: Database.Database,
  userId: string
): {
  activeDutiesCount: number;
  adminCourseEquivalentLoad: number;
  adminWeeklyHours: number;
} {
  const row = db
    .prepare(
      `SELECT COUNT(*) as cnt,
              COALESCE(SUM(course_equivalent_load), 0) as equiv_load,
              COALESCE(SUM(weekly_hours), 0) as hrs
       FROM faculty_admin_duties
       WHERE user_id = ? AND is_active = 1`
    )
    .get(userId) as { cnt: number; equiv_load: number; hrs: number } | undefined;

  return {
    activeDutiesCount: Number(row?.cnt ?? 0),
    adminCourseEquivalentLoad: Number(Number(row?.equiv_load ?? 0).toFixed(2)),
    adminWeeklyHours: Number(row?.hrs ?? 0),
  };
}

export function getFacultyEffectiveTeachingWorkload(
  db: Database.Database,
  userId: string,
  excludeCourseId?: string
): {
  taughtCoursesCount: number;
  activeDutiesCount: number;
  adminCourseEquivalentLoad: number;
  adminWeeklyHours: number;
  effectiveTeachingLoad: number;
} {
  const taughtCoursesCount = countLecturerCourses(db, userId, excludeCourseId);
  const admin = countFacultyAdminLoad(db, userId);
  return {
    taughtCoursesCount,
    activeDutiesCount: admin.activeDutiesCount,
    adminCourseEquivalentLoad: admin.adminCourseEquivalentLoad,
    adminWeeklyHours: admin.adminWeeklyHours,
    effectiveTeachingLoad: Number((taughtCoursesCount + admin.adminCourseEquivalentLoad).toFixed(2)),
  };
}
