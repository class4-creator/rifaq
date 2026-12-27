import React, { useMemo, useState } from 'react';
import { BarChart3, Lock, TrendingUp } from 'lucide-react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AcademicParameters,
  AcademicTermRecord,
  GradeRow,
  GradeStatus,
  StudentRecord,
} from '../../types/sis';
import { computeGpaLetterGrade, getLetterGradeTextColor } from '../../utils/grades';
import { formatNumberEn } from '../../utils/numbers';

interface StudentProgressChartsProps {
  student: StudentRecord;
  enrollments: GradeRow[];
  governedTerms: AcademicTermRecord[];
  academicParams?: AcademicParameters;
  isAr: boolean;
}

interface TermMetricsPoint {
  termKey: string;
  label: string;
  shortLabel: string;
  sortOrder: number;
  termGpa: number | null;
  cumulativeGpa: number | null;
  lockedCredits: number;
  inProgressCredits: number;
  notPassedCredits: number;
  remedialCredits: number;
  gradedCoreCourses: number;
  hasProvisional: boolean;
}

interface CreditSlice {
  id: 'earned' | 'inProgress' | 'remaining';
  label: string;
  value: number;
  color: string;
}

const SEASON_PATTERNS: { re: RegExp; order: number; en: string; ar: string }[] = [
  { re: /ربيع|spring/i, order: 1, en: 'Spring', ar: 'ربيع' },
  { re: /صيف|summer/i, order: 2, en: 'Summer', ar: 'صيف' },
  { re: /خريف|fall|autumn/i, order: 3, en: 'Fall', ar: 'خريف' },
];

function resolveTermMeta(
  rawTermCode: string,
  governedTerms: AcademicTermRecord[],
  isAr: boolean
): { label: string; shortLabel: string; sortOrder: number } {
  const clean = rawTermCode.trim();
  const matched = governedTerms.find(
    (t) =>
      t.labelAr === clean ||
      t.labelEn.toLowerCase() === clean.toLowerCase() ||
      t.code.toLowerCase() === clean.toLowerCase()
  );

  if (matched) {
    const semOrder = matched.season === 'SPRING' ? 1 : matched.season === 'SUMMER' ? 2 : 3;
    const timestamp = Date.parse(matched.startDate);
    const parsedYear = Number.parseInt(matched.academicYear, 10);
    const sortOrder = Number.isFinite(timestamp)
      ? timestamp
      : Number.isFinite(matched.sortOrder)
        ? matched.sortOrder
        : (Number.isFinite(parsedYear) ? parsedYear : 2000) * 100 + semOrder;
    const label = isAr ? matched.labelAr : matched.labelEn;
    return { label, shortLabel: label, sortOrder };
  }

  const yearMatch = clean.match(/\b(19|20)\d{2}\b/);
  const year = yearMatch ? Number(yearMatch[0]) : 2000;
  const season = SEASON_PATTERNS.find((p) => p.re.test(clean));

  if (season && yearMatch) {
    const label = isAr ? `${season.ar} ${year}` : `${season.en} ${year}`;
    return {
      label,
      shortLabel: label,
      sortOrder: year * 100 + season.order,
    };
  }

  const numericTermMatch = clean.match(/(\d{4})[-_/](\d{1,2})/);
  if (numericTermMatch) {
    const yr = Number(numericTermMatch[1]);
    const part = Number(numericTermMatch[2]);
    return {
      label: clean,
      shortLabel: clean,
      sortOrder: yr * 100 + part,
    };
  }

  return {
    label: clean || (isAr ? 'غير محدد' : 'Unspecified'),
    shortLabel: clean || '—',
    sortOrder: year * 100,
  };
}

function isEvaluatedCoreRow(row: GradeRow): boolean {
  if (row.isRemedial) return false;
  if (row.totalScore === 'MASKED_FINANCIAL_HOLD') return false;
  if (row.status === GradeStatus.LOCKED_BY_COLLEGE) return true;
  if (row.isBarredFromExam) return true;
  if (row.isPassed !== null) return true;
  return typeof row.totalScore === 'number' && row.totalScore > 0;
}

const CreditDonutTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload: CreditSlice }>;
  totalRequired: number;
  isAr: boolean;
}> = ({ active, payload, totalRequired, isAr }) => {
  if (!active || !payload?.length) return null;
  const item = payload[0].payload;
  const pct = totalRequired > 0 ? ((item.value / totalRequired) * 100).toFixed(1) : '0.0';
  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-md text-xs space-y-0.5"
    >
      <div className="flex items-center gap-2 font-semibold text-slate-900">
        <span
          className="w-2.5 h-2.5 rounded-sm shrink-0"
          style={{ backgroundColor: item.color }}
          aria-hidden="true"
        />
        <span>{item.label}</span>
      </div>
      <div className="font-mono tabular-nums text-slate-700">
        {formatNumberEn(item.value)} {isAr ? 'وحدة دراسية' : 'credits'} ({pct}%)
      </div>
    </div>
  );
};

const TermCreditsTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload: TermMetricsPoint }>;
  isAr: boolean;
}> = ({ active, payload, isAr }) => {
  if (!active || !payload?.length) return null;
  const pt = payload[0].payload;
  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-md text-xs space-y-1 min-w-[180px]"
    >
      <div className="font-semibold text-slate-900 border-b border-slate-100 pb-1">
        {pt.label}
      </div>
      <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-emerald-800">
        <span>{isAr ? 'منجزة معتمدة:' : 'Earned (Locked):'}</span>
        <span className="font-semibold">{formatNumberEn(pt.lockedCredits)}</span>
      </div>
      {pt.inProgressCredits > 0 && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-amber-700">
          <span>{isAr ? 'قيد الدراسة/الاعتماد:' : 'In Progress:'}</span>
          <span className="font-semibold">{formatNumberEn(pt.inProgressCredits)}</span>
        </div>
      )}
      {pt.notPassedCredits > 0 && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-red-700">
          <span>{isAr ? 'غير مجتازة:' : 'Not Passed:'}</span>
          <span className="font-semibold">{formatNumberEn(pt.notPassedCredits)}</span>
        </div>
      )}
      {pt.remedialCredits > 0 && (
        <div className="flex items-center justify-between gap-4 font-mono tabular-nums text-slate-500 pt-0.5 border-t border-slate-100">
          <span>{isAr ? 'استدراكية:' : 'Remedial:'}</span>
          <span>{formatNumberEn(pt.remedialCredits)}</span>
        </div>
      )}
    </div>
  );
};

const GpaTrendTooltip: React.FC<{
  active?: boolean;
  payload?: Array<{ payload: TermMetricsPoint }>;
  academicParams?: AcademicParameters;
  isAr: boolean;
}> = ({ active, payload, academicParams, isAr }) => {
  if (!active || !payload?.length) return null;
  const pt = payload[0].payload;
  const cumLetter =
    pt.cumulativeGpa !== null ? computeGpaLetterGrade(pt.cumulativeGpa, academicParams) : null;
  const termLetter =
    pt.termGpa !== null ? computeGpaLetterGrade(pt.termGpa, academicParams) : null;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 shadow-md text-xs space-y-1.5 min-w-[205px]"
    >
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 pb-1">
        <span className="font-semibold text-slate-900">{pt.label}</span>
        <span className="font-mono text-[11px] text-slate-500">
          {pt.hasProvisional
            ? isAr
              ? 'يشمل قيد الاعتماد'
              : 'Incl. provisional'
            : isAr
              ? 'معتمد ومقفل'
              : 'Official locked'}
        </span>
      </div>

      {pt.cumulativeGpa !== null && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">
            {isAr ? 'المعدل التراكمي:' : 'Cumulative GPA:'}
          </span>
          <span
            dir="ltr"
            className="inline-flex items-baseline gap-1.5 font-mono tabular-nums font-semibold text-emerald-800 whitespace-nowrap"
          >
            <span>{pt.cumulativeGpa.toFixed(2)}%</span>
            {cumLetter && (
              <span className={getLetterGradeTextColor(cumLetter.tone)}>
                {cumLetter.code}
              </span>
            )}
          </span>
        </div>
      )}

      {pt.termGpa !== null && (
        <div className="flex items-center justify-between gap-4">
          <span className="text-slate-600">{isAr ? 'معدل الفصل:' : 'Term GPA:'}</span>
          <span className="font-mono tabular-nums font-semibold text-sky-700">
            {pt.termGpa.toFixed(2)}%
            {termLetter && (
              <span className={`ms-1.5 ${getLetterGradeTextColor(termLetter.tone)}`}>
                {termLetter.code}
              </span>
            )}
          </span>
        </div>
      )}

      <div className="text-[11px] text-slate-500 font-mono tabular-nums pt-0.5 border-t border-slate-100">
        {isAr
          ? `${formatNumberEn(pt.gradedCoreCourses)} مقرر تخصص مقيّم`
          : `${formatNumberEn(pt.gradedCoreCourses)} evaluated core ${
              pt.gradedCoreCourses === 1 ? 'course' : 'courses'
            }`}
      </div>
    </div>
  );
};

export const StudentProgressCharts: React.FC<StudentProgressChartsProps> = ({
  student,
  enrollments,
  governedTerms,
  academicParams,
  isAr,
}) => {
  const [creditView, setCreditView] = useState<'overall' | 'byTerm'>('overall');
  const [gpaScope, setGpaScope] = useState<'allEvaluated' | 'lockedOnly'>('allEvaluated');

  const isFinancialHoldMasked =
    student.financialHold ||
    student.cumulativeGpa === 'MASKED_FINANCIAL_HOLD' ||
    enrollments.some((e) => !e.isRemedial && e.totalScore === 'MASKED_FINANCIAL_HOLD');

  const hasProvisionalCoreGrades = useMemo(
    () =>
      !isFinancialHoldMasked &&
      enrollments.some(
        (e) =>
          !e.isRemedial &&
          e.status !== GradeStatus.LOCKED_BY_COLLEGE &&
          isEvaluatedCoreRow(e)
      ),
    [enrollments, isFinancialHoldMasked]
  );

  // Deduplicate active/in-progress core credits that aren't already earned via a locked pass
  const creditSummary = useMemo(() => {
    const lockedPassedCourseIds = new Set<string>();
    for (const row of enrollments) {
      if (!row.isRemedial && row.status === GradeStatus.LOCKED_BY_COLLEGE && row.isPassed === true) {
        lockedPassedCourseIds.add(row.courseId);
      }
    }

    const inProgressByCourse = new Map<string, number>();
    let recordedLockedPassedCredits = 0;
    const countedLocked = new Set<string>();
    let remedialTotal = 0;
    let remedialPassed = 0;

    for (const row of enrollments) {
      if (row.isRemedial) {
        remedialTotal += 1;
        if (row.isPassed === true) remedialPassed += 1;
        continue;
      }
      if (row.status === GradeStatus.LOCKED_BY_COLLEGE && row.isPassed === true) {
        if (!countedLocked.has(row.courseId)) {
          countedLocked.add(row.courseId);
          recordedLockedPassedCredits += row.credits;
        }
      } else if (
        row.status !== GradeStatus.LOCKED_BY_COLLEGE &&
        !lockedPassedCourseIds.has(row.courseId) &&
        !row.isBarredFromExam
      ) {
        inProgressByCourse.set(row.courseId, row.credits);
      }
    }

    const rawInProgressCredits = Array.from(inProgressByCourse.values()).reduce(
      (acc, cr) => acc + cr,
      0
    );
    const earned = Math.max(0, student.earnedCredits);
    const required = Math.max(1, student.requiredCredits);
    const remainingBeforePending = Math.max(0, required - earned);
    const inProgress = Math.min(rawInProgressCredits, remainingBeforePending);
    const remaining = Math.max(0, required - earned - inProgress);
    const completionPct = Math.min(100, Number(((earned / required) * 100).toFixed(1)));
    const priorCreditedCredits = Math.max(0, earned - recordedLockedPassedCredits);

    return {
      earned,
      required,
      inProgress,
      rawInProgressCredits,
      remaining,
      completionPct,
      priorCreditedCredits,
      remedialTotal,
      remedialPassed,
    };
  }, [enrollments, student.earnedCredits, student.requiredCredits]);

  const creditSlices = useMemo<CreditSlice[]>(() => {
    const slices: CreditSlice[] = [
      {
        id: 'earned',
        label: isAr ? 'وحدات منجزة ومعتمدة' : 'Earned Core Credits',
        value: creditSummary.earned,
        color: '#065f46',
      },
    ];
    if (creditSummary.inProgress > 0) {
      slices.push({
        id: 'inProgress',
        label: isAr ? 'وحدات قيد الدراسة / الاعتماد' : 'In-Progress Credits',
        value: creditSummary.inProgress,
        color: '#d97706',
      });
    }
    if (creditSummary.remaining > 0 || creditSummary.earned === 0) {
      slices.push({
        id: 'remaining',
        label: isAr ? 'وحدات متبقية للتخرج' : 'Remaining Required',
        value: creditSummary.remaining,
        color: '#e2e8f0',
      });
    }
    return slices;
  }, [creditSummary, isAr]);

  const termTimeline = useMemo<TermMetricsPoint[]>(() => {
    if (enrollments.length === 0) return [];

    const byTerm = new Map<
      string,
      {
        meta: { label: string; shortLabel: string; sortOrder: number };
        rows: GradeRow[];
      }
    >();

    for (const row of enrollments) {
      const key = row.termCode?.trim() || 'UNSPECIFIED';
      const existing = byTerm.get(key);
      if (existing) {
        existing.rows.push(row);
      } else {
        byTerm.set(key, {
          meta: resolveTermMeta(key, governedTerms, isAr),
          rows: [row],
        });
      }
    }

    const sortedTerms = Array.from(byTerm.entries()).sort(
      (a, b) => a[1].meta.sortOrder - b[1].meta.sortOrder || a[0].localeCompare(b[0])
    );

    const cumulativeLatestByCourse = new Map<
      string,
      { attemptNumber: number; credits: number; totalScore: number }
    >();

    return sortedTerms.map(([termKey, group]) => {
      let lockedCredits = 0;
      let inProgressCredits = 0;
      let notPassedCredits = 0;
      let remedialCredits = 0;

      let termWeightedSum = 0;
      let termWeightCredits = 0;
      let gradedCoreCourses = 0;
      let hasProvisional = false;

      for (const r of group.rows) {
        if (r.isRemedial) {
          remedialCredits += r.credits;
          continue;
        }

        if (r.status === GradeStatus.LOCKED_BY_COLLEGE) {
          if (r.isPassed) {
            lockedCredits += r.credits;
          } else {
            notPassedCredits += r.credits;
          }
        } else if (r.isBarredFromExam || r.isPassed === false) {
          notPassedCredits += r.credits;
        } else {
          inProgressCredits += r.credits;
        }

        if (isFinancialHoldMasked) continue;

        const includeRow =
          gpaScope === 'lockedOnly'
            ? r.status === GradeStatus.LOCKED_BY_COLLEGE && typeof r.totalScore === 'number'
            : isEvaluatedCoreRow(r);

        if (includeRow && typeof r.totalScore === 'number') {
          gradedCoreCourses += 1;
          termWeightedSum += r.totalScore * r.credits;
          termWeightCredits += r.credits;
          if (r.status !== GradeStatus.LOCKED_BY_COLLEGE) {
            hasProvisional = true;
          }

          const prevCourse = cumulativeLatestByCourse.get(r.courseId);
          if (!prevCourse || r.attemptNumber >= prevCourse.attemptNumber) {
            cumulativeLatestByCourse.set(r.courseId, {
              attemptNumber: r.attemptNumber,
              credits: r.credits,
              totalScore: r.totalScore,
            });
          }
        }
      }

      let cumulativeWeightedSum = 0;
      let cumulativeCredits = 0;
      for (const entry of cumulativeLatestByCourse.values()) {
        cumulativeWeightedSum += entry.totalScore * entry.credits;
        cumulativeCredits += entry.credits;
      }

      const termGpa =
        termWeightCredits > 0 ? Number((termWeightedSum / termWeightCredits).toFixed(2)) : null;
      const cumulativeGpa =
        cumulativeCredits > 0
          ? Number((cumulativeWeightedSum / cumulativeCredits).toFixed(2))
          : null;

      return {
        termKey,
        label: group.meta.label,
        shortLabel: group.meta.shortLabel,
        sortOrder: group.meta.sortOrder,
        termGpa,
        cumulativeGpa,
        lockedCredits,
        inProgressCredits,
        notPassedCredits,
        remedialCredits,
        gradedCoreCourses,
        hasProvisional,
      };
    });
  }, [enrollments, governedTerms, gpaScope, isAr, isFinancialHoldMasked]);

  const gpaPoints = useMemo(
    () => termTimeline.filter((pt) => pt.cumulativeGpa !== null || pt.termGpa !== null),
    [termTimeline]
  );

  const gpaYAxisDomain = useMemo<[number, number]>(() => {
    const scores: number[] = [student.minGraduationGpa, student.minCoursePassGrade];
    for (const pt of gpaPoints) {
      if (pt.cumulativeGpa !== null) scores.push(pt.cumulativeGpa);
      if (pt.termGpa !== null) scores.push(pt.termGpa);
    }
    const minVal = Math.min(...scores);
    const floor = minVal >= 55 ? Math.max(0, Math.floor((minVal - 10) / 5) * 5) : 0;
    return [floor, 100];
  }, [gpaPoints, student.minCoursePassGrade, student.minGraduationGpa]);

  const latestGpaDelta = useMemo(() => {
    if (isFinancialHoldMasked) return null;
    if (typeof student.cumulativeGpa === 'number') {
      return Number((student.cumulativeGpa - student.minGraduationGpa).toFixed(2));
    }
    return null;
  }, [isFinancialHoldMasked, student.cumulativeGpa, student.minGraduationGpa]);

  return (
    <section
      aria-label={
        isAr
          ? 'مؤشرات إتمام الوحدات ومسار المعدل التراكمي'
          : 'Credit Completion and GPA Trend Visualizations'
      }
      className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      {/* Section Header */}
      <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {isAr
              ? 'تقدم إتمام الوحدات ومسار المعدل التراكمي'
              : 'Credit Completion & GPA Trend'}
          </h3>
          <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
            <span>
              {isAr
                ? `${formatNumberEn(creditSummary.earned)} من أصل ${formatNumberEn(
                    creditSummary.required
                  )} وحدة تخصصية (${formatNumberEn(creditSummary.completionPct)}%)`
                : `${formatNumberEn(creditSummary.earned)} of ${formatNumberEn(
                    creditSummary.required
                  )} core credits (${formatNumberEn(creditSummary.completionPct)}%)`}
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr
                ? `الحد الأدنى للتخرج ${formatNumberEn(student.minGraduationGpa)}%`
                : `Graduation threshold ${formatNumberEn(student.minGraduationGpa)}%`}
            </span>
          </p>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-600 flex items-center gap-2">
          {latestGpaDelta !== null && (
            <span className={latestGpaDelta >= 0 ? 'text-emerald-800 font-medium' : 'text-red-700 font-medium'}>
              {latestGpaDelta >= 0 ? '+' : ''}
              {latestGpaDelta.toFixed(2)}%{' '}
              {isAr ? 'عن حد التخرج' : 'vs. threshold'}
            </span>
          )}
        </div>
      </div>

      {/* 2-Column Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
        {/* Left: Credit Completion Progress */}
        <div className="lg:col-span-5 p-5 flex flex-col gap-4 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BarChart3 className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
              <h4 className="text-xs font-semibold text-slate-900 truncate">
                {isAr ? 'نسبة إنجاز الوحدات الدراسية' : 'Credit Completion Progress'}
              </h4>
            </div>

            {termTimeline.length > 0 && (
              <div
                role="group"
                aria-label={isAr ? 'طريقة عرض الوحدات' : 'Credit chart mode'}
                className="no-print inline-flex items-center rounded-md bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={creditView === 'overall'}
                  onClick={() => setCreditView('overall')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    creditView === 'overall'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'الإجمالي' : 'Overall'}
                </button>
                <button
                  type="button"
                  aria-pressed={creditView === 'byTerm'}
                  onClick={() => setCreditView('byTerm')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    creditView === 'byTerm'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'حسب الفصل' : 'By Term'}
                </button>
              </div>
            )}
          </div>

          {creditView === 'overall' ? (
            <>
              <div
                className="relative h-[200px] w-full min-w-0"
                dir="ltr"
                role="img"
                aria-label={
                  isAr
                    ? `مخطط دائري يوضح إنجاز ${formatNumberEn(creditSummary.earned)} من أصل ${formatNumberEn(
                        creditSummary.required
                      )} وحدة دراسية بنسبة ${formatNumberEn(creditSummary.completionPct)}%`
                    : `Donut chart showing ${formatNumberEn(creditSummary.earned)} of ${formatNumberEn(
                        creditSummary.required
                      )} required credits completed (${formatNumberEn(creditSummary.completionPct)}%)`
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={creditSlices}
                      dataKey="value"
                      nameKey="label"
                      cx="50%"
                      cy="50%"
                      startAngle={90}
                      endAngle={-270}
                      innerRadius={56}
                      outerRadius={82}
                      paddingAngle={creditSlices.length > 1 ? 2 : 0}
                      stroke="#ffffff"
                      strokeWidth={2}
                      isAnimationActive={false}
                    >
                      {creditSlices.map((slice) => (
                        <Cell key={slice.id} fill={slice.color} />
                      ))}
                    </Pie>
                    <Tooltip
                      content={
                        <CreditDonutTooltip
                          totalRequired={creditSummary.required}
                          isAr={isAr}
                        />
                      }
                    />
                  </PieChart>
                </ResponsiveContainer>

                <div
                  className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center"
                  aria-hidden="true"
                >
                  <span className="text-2xl font-semibold font-mono tabular-nums text-slate-900 leading-none">
                    {formatNumberEn(creditSummary.completionPct)}%
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-slate-500 mt-1.5">
                    {formatNumberEn(creditSummary.earned)} / {formatNumberEn(creditSummary.required)}{' '}
                    {isAr ? 'وحدة' : 'cr.'}
                  </span>
                </div>
              </div>

              <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
                <div className="py-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-slate-700">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0 bg-[#065f46]"
                      aria-hidden="true"
                    />
                    <span>{isAr ? 'الوحدات المنجزة المعتمدة' : 'Earned Core Credits'}</span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatNumberEn(creditSummary.earned)}
                  </span>
                </div>

                {creditSummary.inProgress > 0 && (
                  <div className="py-2 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-slate-700">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0 bg-[#d97706]"
                        aria-hidden="true"
                      />
                      <span>
                        {isAr ? 'وحدات قيد الدراسة / الاعتماد' : 'In-Progress / Pending Lock'}
                      </span>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-amber-800">
                      {formatNumberEn(creditSummary.inProgress)}
                    </span>
                  </div>
                )}

                <div className="py-2 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-slate-700">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0 bg-slate-200 border border-slate-300"
                      aria-hidden="true"
                    />
                    <span>{isAr ? 'المتبقي لمتطلب الدرجة' : 'Remaining Required'}</span>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-slate-700">
                    {formatNumberEn(creditSummary.remaining)}
                  </span>
                </div>

                {creditSummary.remedialTotal > 0 && (
                  <div className="py-2 flex items-center justify-between gap-3 text-slate-500">
                    <span>
                      {isAr
                        ? 'مقررات استدراكية (خارج احتساب المعدل)'
                        : 'Qualifying Remedial (Non-GPA)'}
                    </span>
                    <span className="font-mono tabular-nums">
                      {formatNumberEn(creditSummary.remedialPassed)} /{' '}
                      {formatNumberEn(creditSummary.remedialTotal)}{' '}
                      {isAr ? 'ناجح' : 'passed'}
                    </span>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="space-y-3 flex-1 flex flex-col justify-between">
              <div
                className="h-[220px] w-full min-w-0"
                dir="ltr"
                role="img"
                aria-label={
                  isAr
                    ? `مخطط أعمدة الوحدات الدراسية عبر ${formatNumberEn(termTimeline.length)} فصول`
                    : `Bar chart of credit hours across ${formatNumberEn(termTimeline.length)} terms`
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={termTimeline}
                    margin={{ top: 8, right: 8, left: -16, bottom: 4 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip content={<TermCreditsTooltip isAr={isAr} />} />
                    <Bar
                      dataKey="lockedCredits"
                      stackId="credits"
                      fill="#065f46"
                      radius={[0, 0, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="inProgressCredits"
                      stackId="credits"
                      fill="#d97706"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                    <Bar
                      dataKey="notPassedCredits"
                      stackId="credits"
                      fill="#dc2626"
                      radius={[3, 3, 0, 0]}
                      maxBarSize={36}
                      isAnimationActive={false}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#065f46]" aria-hidden="true" />
                    {isAr ? 'معتمدة' : 'Earned'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#d97706]" aria-hidden="true" />
                    {isAr ? 'قيد الدراسة' : 'In Progress'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-[#dc2626]" aria-hidden="true" />
                    {isAr ? 'غير مجتازة' : 'Not Passed'}
                  </span>
                </div>
                {creditSummary.priorCreditedCredits > 0 && (
                  <span className="font-mono tabular-nums text-slate-500">
                    {isAr
                      ? `+${formatNumberEn(creditSummary.priorCreditedCredits)} وحدات معادلة/سابقة`
                      : `+${formatNumberEn(creditSummary.priorCreditedCredits)} prior credits`}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right: GPA Trend Over Terms */}
        <div className="lg:col-span-7 p-5 flex flex-col gap-4 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <TrendingUp className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
              <h4 className="text-xs font-semibold text-slate-900 truncate">
                {isAr ? 'مسار المعدل الفصلي والتراكمي عبر الفصول' : 'GPA Trend Over Terms'}
              </h4>
            </div>

            {hasProvisionalCoreGrades && (
              <div
                role="group"
                aria-label={isAr ? 'نطاق حساب المعدل' : 'GPA series filter'}
                className="no-print inline-flex items-center rounded-md bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={gpaScope === 'allEvaluated'}
                  onClick={() => setGpaScope('allEvaluated')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    gpaScope === 'allEvaluated'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'كافة المرصودة' : 'All Graded'}
                </button>
                <button
                  type="button"
                  aria-pressed={gpaScope === 'lockedOnly'}
                  onClick={() => setGpaScope('lockedOnly')}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    gpaScope === 'lockedOnly'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'المعتمدة فقط' : 'Official Locked'}
                </button>
              </div>
            )}
          </div>

          {isFinancialHoldMasked ? (
            <div className="min-h-[240px] flex-1 rounded-md border border-dashed border-red-200 bg-red-50/40 px-6 py-10 flex flex-col items-center justify-center text-center gap-2">
              <Lock className="w-5 h-5 text-red-700" aria-hidden="true" />
              <p className="text-xs font-semibold text-red-900">
                {isAr
                  ? 'بيانات المعدل محجوبة مؤقتاً بسبب وجود حجز مالي'
                  : 'GPA Trend Masked Due to Active Financial Hold'}
              </p>
              <p className="text-xs text-red-700 max-w-md">
                {isAr
                  ? 'يظهر مخطط تطور المعدل التراكمي فور تسوية الوضع المالي ورفع الحجز عن ملف الطالب.'
                  : 'Term and cumulative GPA analytics will unlock once the financial hold on this student record is cleared.'}
              </p>
            </div>
          ) : gpaPoints.length === 0 ? (
            <div className="min-h-[240px] flex-1 rounded-md border border-dashed border-slate-200 bg-slate-50/60 px-6 py-10 flex flex-col items-center justify-center text-center gap-1.5">
              <p className="text-xs font-semibold text-slate-800">
                {isAr
                  ? 'لا توجد نتائج تخصصية مقيّمة لعرض مسار المعدل حتى الآن'
                  : 'No evaluated core course grades available yet'}
              </p>
              <p className="text-xs text-slate-500 max-w-md">
                {isAr
                  ? 'سيتم رسم منحنى المعدل الفصلي والتراكمي تلقائياً بمجرد رصد أو اعتماد درجات المقررات التخصصية (تُستثنى المقررات الاستدراكية).'
                  : 'Term and cumulative GPA trajectories will plot automatically once core graduate coursework grades are recorded or locked (remedial courses are excluded).'}
              </p>
            </div>
          ) : (
            <>
              <div
                className="h-[240px] w-full min-w-0"
                dir="ltr"
                role="img"
                aria-label={
                  isAr
                    ? `مخطط خطي لمسار المعدل التراكمي والفصلي عبر ${formatNumberEn(gpaPoints.length)} فصول دراسية`
                    : `Line chart of term and cumulative GPA across ${formatNumberEn(gpaPoints.length)} academic terms`
                }
              >
                <ResponsiveContainer width="100%" height="100%">
                  <ComposedChart
                    data={gpaPoints}
                    margin={{ top: 14, right: 18, left: -10, bottom: 4 }}
                  >
                    <defs>
                      <linearGradient id="studentCumGpaFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#065f46" stopOpacity={0.16} />
                        <stop offset="95%" stopColor="#065f46" stopOpacity={0.01} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis
                      dataKey="shortLabel"
                      tick={{ fontSize: 11, fill: '#475569' }}
                      axisLine={{ stroke: '#cbd5e1' }}
                      tickLine={false}
                      padding={{ left: 16, right: 16 }}
                    />
                    <YAxis
                      domain={gpaYAxisDomain}
                      tick={{ fontSize: 11, fill: '#64748b' }}
                      tickFormatter={(val: number) => `${val}%`}
                      axisLine={false}
                      tickLine={false}
                      width={44}
                    />
                    <Tooltip
                      content={
                        <GpaTrendTooltip academicParams={academicParams} isAr={isAr} />
                      }
                    />
                    <ReferenceLine
                      y={student.minGraduationGpa}
                      stroke="#b45309"
                      strokeDasharray="5 4"
                      strokeWidth={1.5}
                      label={{
                        value: isAr
                          ? `حد التخرج ${student.minGraduationGpa}%`
                          : `Grad Min ${student.minGraduationGpa}%`,
                        position: 'insideTopRight',
                        fill: '#b45309',
                        fontSize: 10,
                        fontWeight: 600,
                      }}
                    />
                    {student.minCoursePassGrade < student.minGraduationGpa &&
                      student.minCoursePassGrade >= gpaYAxisDomain[0] && (
                        <ReferenceLine
                          y={student.minCoursePassGrade}
                          stroke="#94a3b8"
                          strokeDasharray="2 4"
                          strokeWidth={1}
                        />
                      )}
                    <Area
                      type="monotone"
                      dataKey="cumulativeGpa"
                      stroke="#065f46"
                      strokeWidth={2.5}
                      fill="url(#studentCumGpaFill)"
                      dot={{ r: 4.5, fill: '#065f46', stroke: '#ffffff', strokeWidth: 2 }}
                      activeDot={{ r: 6, fill: '#065f46', stroke: '#ffffff', strokeWidth: 2 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                    <Line
                      type="monotone"
                      dataKey="termGpa"
                      stroke="#0284c7"
                      strokeWidth={2}
                      strokeDasharray="4 3"
                      dot={{ r: 3.5, fill: '#ffffff', stroke: '#0284c7', strokeWidth: 2 }}
                      activeDot={{ r: 5.5, fill: '#0284c7', stroke: '#ffffff', strokeWidth: 2 }}
                      connectNulls
                      isAnimationActive={false}
                    />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>

              <div className="border-t border-slate-100 pt-2.5 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600">
                <div className="flex flex-wrap items-center gap-4">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-4 h-0.5 bg-[#065f46]" aria-hidden="true" />
                    <span>{isAr ? 'المعدل التراكمي' : 'Cumulative GPA'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-4 border-t-2 border-dashed border-[#0284c7]"
                      aria-hidden="true"
                    />
                    <span>{isAr ? 'معدل الفصل' : 'Term GPA'}</span>
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span
                      className="w-4 border-t-2 border-dashed border-[#b45309]"
                      aria-hidden="true"
                    />
                    <span>
                      {isAr
                        ? `الحد الأدنى للتخرج (${formatNumberEn(student.minGraduationGpa)}%)`
                        : `Grad Threshold (${formatNumberEn(student.minGraduationGpa)}%)`}
                    </span>
                  </span>
                </div>

                {gpaScope === 'allEvaluated' && hasProvisionalCoreGrades && (
                  <span className="text-amber-700 font-medium">
                    {isAr
                      ? 'يتضمن مقررات قيد الاعتماد قبل القفل النهائي'
                      : 'Includes grades pending final college lock'}
                  </span>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
};
