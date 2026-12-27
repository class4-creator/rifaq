export type LetterGradeCode =
  | 'A+'
  | 'A'
  | 'A-'
  | 'B+'
  | 'B'
  | 'B-'
  | 'C+'
  | 'C'
  | 'C-'
  | 'D+'
  | 'D'
  | 'F'
  | 'P'
  | 'NP'
  | 'DN'
  | 'W'
  | 'I'
  | 'IP'
  | '—';

export type LetterGradeTone =
  | 'excellent'
  | 'good'
  | 'pass'
  | 'fail'
  | 'barred'
  | 'pending'
  | 'masked';

export interface GradeScaleThresholds {
  excellentMin?: number;
  veryGoodMin?: number;
  goodMin?: number;
  minCoursePassGrade?: number;
  maxAbsencePct?: number;
  degreeTrack?: 'HIGH_DIPLOMA_MASTERS' | 'DOCTORATE' | string;
}

export interface LetterGradeInfo {
  code: LetterGradeCode;
  ar: string;
  en: string;
  tone: LetterGradeTone;
  gpaPoints?: number;
}

export interface LetterGradeScaleEntry {
  code: LetterGradeCode;
  rangeLabel: string;
  ar: string;
  en: string;
  tone: LetterGradeTone;
  gpaPoints?: number;
}

// Libyan Academy Study & Examinations Regulation (2022) — Article 33
const DEFAULT_EXCELLENT_MIN = 85;
const DEFAULT_VERY_GOOD_MIN = 75;
const DEFAULT_GOOD_MIN = 65;

export function resolveScaleCutoffs(thresholds?: GradeScaleThresholds) {
  const isDoctorate = thresholds?.degreeTrack === 'DOCTORATE';
  const excellentMin = thresholds?.excellentMin ?? DEFAULT_EXCELLENT_MIN;
  const veryGoodMin = thresholds?.veryGoodMin ?? DEFAULT_VERY_GOOD_MIN;
  const goodMin =
    thresholds?.goodMin ??
    thresholds?.minCoursePassGrade ??
    (isDoctorate ? 71 : DEFAULT_GOOD_MIN);

  return {
    aMin: 90,
    aMinusMin: excellentMin, // 85
    bPlusMin: 80,
    bMin: veryGoodMin, // 75
    bMinusMin: 71,
    cPlusMin: 68,
    cMin: isDoctorate ? 71 : goodMin, // 65 for Master's, 71 for Doctorate
    cMinusMin: 60,
    dPlusMin: 55,
    dMin: 50,
    isDoctorate,
  };
}

/**
 * Convert a numeric percentage score (0–100) to the Libyan Academy 2022 4.0 GPA point scale (Article 33).
 */
export function computeCourseGpaPoints(
  score: number,
  degreeTrack?: 'HIGH_DIPLOMA_MASTERS' | 'DOCTORATE' | string
): number {
  if (!Number.isFinite(score)) return 0;
  const s = Math.max(0, Math.min(100, score));
  const isDoctorate = degreeTrack === 'DOCTORATE';

  if (s >= 90) return 4.0;
  if (s >= 85) return 3.7;
  if (s >= 80) return 3.5;
  if (s >= 75) return 3.0;
  if (s >= 71) return 2.7;

  if (isDoctorate) {
    return 0.0;
  }

  if (s >= 68) return 2.5;
  if (s >= 65) return 2.0;
  if (s >= 60) return 1.7;
  if (s >= 55) return 1.5;
  if (s >= 50) return 1.0;
  return 0.0;
}

export function computeLetterGrade(input: {
  totalScore: number | 'MASKED_FINANCIAL_HOLD' | null | undefined;
  isPassed?: boolean | null;
  isRemedial?: boolean;
  isBarredFromExam?: boolean;
  isWithdrawn?: boolean;
  isIncomplete?: boolean;
  status?: string;
  thresholds?: GradeScaleThresholds;
}): LetterGradeInfo {
  if (input.totalScore === 'MASKED_FINANCIAL_HOLD') {
    return {
      code: '—',
      ar: 'محجوب مالياً',
      en: 'Financially Masked',
      tone: 'masked',
    };
  }

  if (input.isWithdrawn) {
    return {
      code: 'W',
      ar: 'منسحب (W)',
      en: 'Withdrawn (W)',
      tone: 'pending',
    };
  }

  if (input.isIncomplete) {
    return {
      code: 'I',
      ar: 'غير مكتمل (I)',
      en: 'Incomplete (I)',
      tone: 'pending',
    };
  }

  if (input.isBarredFromExam) {
    const maxAbs = input.thresholds?.maxAbsencePct ?? 25;
    return {
      code: 'DN',
      ar: `محروم غياب (≥${maxAbs}%)`,
      en: `Barred (Absence ≥${maxAbs}%)`,
      tone: 'barred',
      gpaPoints: 0.0,
    };
  }

  const numericScore =
    typeof input.totalScore === 'number' && Number.isFinite(input.totalScore)
      ? input.totalScore
      : null;

  if (
    numericScore === null ||
    (input.isPassed === null && input.status === 'DRAFT' && numericScore === 0)
  ) {
    return {
      code: 'IP',
      ar: 'قيد الرصد',
      en: 'Pending',
      tone: 'pending',
    };
  }

  const cutoffs = resolveScaleCutoffs(input.thresholds);

  if (input.isRemedial) {
    const passed =
      input.isPassed !== null && input.isPassed !== undefined
        ? Boolean(input.isPassed)
        : numericScore >= cutoffs.cMin;
    return passed
      ? {
          code: 'P',
          ar: 'ناجح (استدراكي)',
          en: 'Pass (Remedial)',
          tone: 'pass',
        }
      : {
          code: 'NP',
          ar: 'راسب (استدراكي)',
          en: 'Fail (Remedial)',
          tone: 'fail',
        };
  }

  // Exact Libyan Academy 2022 Regulation — Article 33
  if (numericScore >= cutoffs.aMin) {
    return { code: 'A', ar: 'ممتاز', en: 'Excellent', tone: 'excellent', gpaPoints: 4.0 };
  }
  if (numericScore >= cutoffs.aMinusMin) {
    return { code: 'A-', ar: 'ممتاز (-)', en: 'Excellent (-)', tone: 'excellent', gpaPoints: 3.7 };
  }
  if (numericScore >= cutoffs.bPlusMin) {
    return { code: 'B+', ar: 'جيد جداً (+)', en: 'Very Good (+)', tone: 'good', gpaPoints: 3.5 };
  }
  if (numericScore >= cutoffs.bMin) {
    return { code: 'B', ar: 'جيد جداً', en: 'Very Good', tone: 'good', gpaPoints: 3.0 };
  }
  if (numericScore >= cutoffs.bMinusMin) {
    return {
      code: 'B-',
      ar: cutoffs.isDoctorate ? 'جيد جداً (-) (الحد الأدنى للدكتوراه)' : 'جيد جداً (-)',
      en: cutoffs.isDoctorate ? 'Very Good (-) (Ph.D. Min Pass)' : 'Very Good (-)',
      tone: cutoffs.isDoctorate ? 'pass' : 'good',
      gpaPoints: 2.7,
    };
  }

  if (cutoffs.isDoctorate) {
    return { code: 'F', ar: 'راسب', en: 'Fail', tone: 'fail', gpaPoints: 0.0 };
  }

  if (numericScore >= cutoffs.cPlusMin) {
    return { code: 'C+', ar: 'جيد (+)', en: 'Good (+)', tone: 'pass', gpaPoints: 2.5 };
  }
  if (numericScore >= cutoffs.cMin) {
    return { code: 'C', ar: 'جيد', en: 'Good', tone: 'pass', gpaPoints: 2.0 };
  }
  if (numericScore >= cutoffs.cMinusMin) {
    return { code: 'C-', ar: 'مقبول / راسب ماجستير', en: 'Below Pass (C-)', tone: 'fail', gpaPoints: 1.7 };
  }
  if (numericScore >= cutoffs.dPlusMin) {
    return { code: 'D+', ar: 'ضعيف (+) / راسب', en: 'Fail (D+)', tone: 'fail', gpaPoints: 1.5 };
  }
  if (numericScore >= cutoffs.dMin) {
    return { code: 'D', ar: 'ضعيف / راسب', en: 'Fail (D)', tone: 'fail', gpaPoints: 1.0 };
  }
  return { code: 'F', ar: 'راسب', en: 'Fail', tone: 'fail', gpaPoints: 0.0 };
}

export function computeGpaLetterGrade(
  gpa: number | 'MASKED_FINANCIAL_HOLD' | null | undefined,
  thresholds?: GradeScaleThresholds
): LetterGradeInfo {
  if (gpa === 'MASKED_FINANCIAL_HOLD') {
    return {
      code: '—',
      ar: 'محجوب مالياً',
      en: 'Financially Masked',
      tone: 'masked',
    };
  }
  if (typeof gpa !== 'number' || !Number.isFinite(gpa)) {
    return {
      code: '—',
      ar: 'غير متاح',
      en: 'N/A',
      tone: 'pending',
    };
  }
  const minPass =
    thresholds?.degreeTrack === 'DOCTORATE'
      ? 71
      : (thresholds?.goodMin ?? thresholds?.minCoursePassGrade ?? DEFAULT_GOOD_MIN);
  return computeLetterGrade({
    totalScore: gpa,
    isPassed: gpa >= minPass,
    isRemedial: false,
    isBarredFromExam: false,
    thresholds,
  });
}

export function computeAppreciation(
  gpa: number,
  thresholds: { excellentMin: number; veryGoodMin: number; goodMin: number }
): { ar: string; en: string } {
  if (gpa >= thresholds.excellentMin) return { ar: 'ممتاز', en: 'Excellent' };
  if (gpa >= thresholds.veryGoodMin) return { ar: 'جيد جداً', en: 'Very Good' };
  if (gpa >= thresholds.goodMin) return { ar: 'جيد', en: 'Good' };
  return { ar: 'غير مستوفٍ للحد الأدنى', en: 'Below Threshold' };
}

export function getLetterGradeTextColor(tone: LetterGradeTone): string {
  switch (tone) {
    case 'excellent':
      return 'text-emerald-800';
    case 'good':
      return 'text-teal-800';
    case 'pass':
      return 'text-sky-800';
    case 'fail':
      return 'text-red-700';
    case 'barred':
      return 'text-amber-800';
    case 'masked':
      return 'text-red-700';
    case 'pending':
    default:
      return 'text-slate-500';
  }
}

export function getLetterGradeScaleRows(
  thresholds?: GradeScaleThresholds
): LetterGradeScaleEntry[] {
  const isDoctorate = thresholds?.degreeTrack === 'DOCTORATE';
  const maxAbs = thresholds?.maxAbsencePct ?? 25;

  if (isDoctorate) {
    return [
      { code: 'A', rangeLabel: '90 – 100%', gpaPoints: 4.0, ar: 'ممتاز', en: 'Excellent', tone: 'excellent' },
      { code: 'A-', rangeLabel: '85 – 89%', gpaPoints: 3.7, ar: 'ممتاز (-)', en: 'Excellent (-)', tone: 'excellent' },
      { code: 'B+', rangeLabel: '80 – 84%', gpaPoints: 3.5, ar: 'جيد جداً (+)', en: 'Very Good (+)', tone: 'good' },
      { code: 'B', rangeLabel: '75 – 79%', gpaPoints: 3.0, ar: 'جيد جداً (معدل التخرج)', en: 'Very Good (Grad GPA)', tone: 'good' },
      { code: 'B-', rangeLabel: '71 – 74%', gpaPoints: 2.7, ar: 'جيد جداً (-) (الحد الأدنى للنجاح)', en: 'Very Good (-) (Min Pass)', tone: 'pass' },
      { code: 'F', rangeLabel: '0 – 70%', gpaPoints: 0.0, ar: 'راسب', en: 'Fail', tone: 'fail' },
      { code: 'W', rangeLabel: 'Week ≤ 10', ar: 'منسحب بعذر', en: 'Withdrawn', tone: 'pending' },
      { code: 'I', rangeLabel: 'Max B (79%)', ar: 'غير مكتمل', en: 'Incomplete', tone: 'pending' },
      { code: 'DN', rangeLabel: `≥ ${maxAbs}% Abs.`, ar: 'محروم من الامتحان للغياب', en: `Barred (Absence ≥${maxAbs}%)`, tone: 'barred' },
    ];
  }

  return [
    { code: 'A', rangeLabel: '90 – 100%', gpaPoints: 4.0, ar: 'ممتاز', en: 'Excellent', tone: 'excellent' },
    { code: 'A-', rangeLabel: '85 – 89%', gpaPoints: 3.7, ar: 'ممتاز (-)', en: 'Excellent (-)', tone: 'excellent' },
    { code: 'B+', rangeLabel: '80 – 84%', gpaPoints: 3.5, ar: 'جيد جداً (+)', en: 'Very Good (+)', tone: 'good' },
    { code: 'B', rangeLabel: '75 – 79%', gpaPoints: 3.0, ar: 'جيد جداً (معدل التخرج)', en: 'Very Good (Grad GPA)', tone: 'good' },
    { code: 'B-', rangeLabel: '71 – 74%', gpaPoints: 2.7, ar: 'جيد جداً (-)', en: 'Very Good (-)', tone: 'good' },
    { code: 'C+', rangeLabel: '68 – 70%', gpaPoints: 2.5, ar: 'جيد (+)', en: 'Good (+)', tone: 'pass' },
    { code: 'C', rangeLabel: '65 – 67%', gpaPoints: 2.0, ar: 'جيد (الحد الأدنى للنجاح)', en: 'Good (Min Pass)', tone: 'pass' },
    { code: 'C-', rangeLabel: '60 – 64%', gpaPoints: 1.7, ar: 'راسب (ماجستير)', en: 'Below Pass (C-)', tone: 'fail' },
    { code: 'D+', rangeLabel: '55 – 59%', gpaPoints: 1.5, ar: 'راسب', en: 'Fail (D+)', tone: 'fail' },
    { code: 'D', rangeLabel: '50 – 54%', gpaPoints: 1.0, ar: 'راسب', en: 'Fail (D)', tone: 'fail' },
    { code: 'F', rangeLabel: '0 – 49%', gpaPoints: 0.0, ar: 'راسب', en: 'Fail', tone: 'fail' },
    { code: 'P', rangeLabel: '≥ 65%', ar: 'ناجح (استدراكي)', en: 'Pass (Remedial)', tone: 'pass' },
    { code: 'NP', rangeLabel: '< 65%', ar: 'راسب (استدراكي)', en: 'Fail (Remedial)', tone: 'fail' },
    { code: 'W', rangeLabel: 'Week ≤ 10', ar: 'منسحب بعذر', en: 'Withdrawn', tone: 'pending' },
    { code: 'I', rangeLabel: 'Max B (79%)', ar: 'غير مكتمل', en: 'Incomplete', tone: 'pending' },
    { code: 'DN', rangeLabel: `≥ ${maxAbs}% Abs.`, ar: 'محروم من الامتحان للغياب', en: `Barred (Absence ≥${maxAbs}%)`, tone: 'barred' },
    { code: 'IP', rangeLabel: 'Draft', ar: 'قيد الرصد', en: 'In Progress / Pending', tone: 'pending' },
  ];
}
