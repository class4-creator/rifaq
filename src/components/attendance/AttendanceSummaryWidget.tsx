import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  CalendarCheck2,
  FileText,
  ShieldAlert,
} from 'lucide-react';
import {
  AcademicParameters,
  GradeRow,
  StudentAttendanceOverview,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { AttendanceStandingBadge } from '../ui/MicroInteractions';

type RiskTier = 'BARRED' | 'NEAR_BARRING' | 'WARNING_ACTIVE' | 'NEAR_WARNING' | 'GOOD';

interface CourseAttendanceItem {
  key: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  sectionCode: string | null;
  absencePct: number;
  attendanceRate: number;
  isBarredFromExam: boolean;
  hasApprovedExcuse: boolean;
  totalSessions: number | null;
  presentCount: number | null;
  lateCount: number | null;
  excusedCount: number | null;
  effectiveAbsences: number | null;
  riskTier: RiskTier;
  riskRank: number;
}

interface AttendanceSummaryWidgetProps {
  studentId: string;
  enrollments: GradeRow[];
  attendanceOverview: StudentAttendanceOverview | null;
  academicParams?: AcademicParameters;
  isAr: boolean;
  onOpenAttendanceTab: () => void;
  onOpenCoursesTab?: () => void;
  onSubmitExcuse?: () => void;
}

const RISK_RANK: Record<RiskTier, number> = {
  BARRED: 4,
  NEAR_BARRING: 3,
  WARNING_ACTIVE: 2,
  NEAR_WARNING: 1,
  GOOD: 0,
};

function classifyRiskTier(params: {
  absencePct: number;
  isBarredFromExam: boolean;
  warningPct: number;
  barringPct: number;
}): RiskTier {
  const { absencePct, isBarredFromExam, warningPct, barringPct } = params;
  const nearWarningFloor = Math.max(
    Math.min(warningPct * 0.65, warningPct - 2),
    warningPct - 5
  );
  const nearBarringFloor = Math.max(warningPct + 1, barringPct - 5);

  if (isBarredFromExam || absencePct > barringPct) return 'BARRED';
  if (absencePct >= nearBarringFloor) return 'NEAR_BARRING';
  if (absencePct >= warningPct) return 'WARNING_ACTIVE';
  if (absencePct >= nearWarningFloor) return 'NEAR_WARNING';
  return 'GOOD';
}

export const AttendanceSummaryWidget: React.FC<AttendanceSummaryWidgetProps> = ({
  studentId,
  enrollments,
  attendanceOverview,
  academicParams,
  isAr,
  onOpenAttendanceTab,
  onOpenCoursesTab,
  onSubmitExcuse,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | 'flagged'>('all');

  const activeOverview =
    attendanceOverview && attendanceOverview.studentId === studentId ? attendanceOverview : null;

  const warningPct =
    activeOverview?.policy?.absenceWarningPct ?? academicParams?.absenceWarningPct ?? 15;
  const barringPct =
    activeOverview?.policy?.maxAbsencePct ?? academicParams?.maxAbsencePct ?? 25;

  const courses = useMemo<CourseAttendanceItem[]>(() => {
    const itemsMap = new Map<string, CourseAttendanceItem>();

    if (activeOverview?.courseStats?.length) {
      for (const cs of activeOverview.courseStats) {
        const absencePct = Math.max(0, Number(cs.absencePercentage ?? 0));
        const attendanceRate = Math.max(0, Math.min(100, Number((100 - absencePct).toFixed(1))));
        const riskTier = classifyRiskTier({
          absencePct,
          isBarredFromExam: Boolean(cs.isBarredFromExam),
          warningPct,
          barringPct,
        });
        itemsMap.set(cs.enrollmentId, {
          key: cs.enrollmentId,
          courseCode: cs.courseCode,
          courseTitleAr: cs.courseTitleAr,
          courseTitleEn: cs.courseTitleEn,
          termCode: cs.termCode,
          sectionCode: cs.sectionCode,
          absencePct,
          attendanceRate,
          isBarredFromExam: Boolean(cs.isBarredFromExam),
          hasApprovedExcuse: Boolean(cs.hasApprovedExcuse),
          totalSessions: cs.totalFinalizedSessions,
          presentCount: cs.presentCount,
          lateCount: cs.lateCount,
          excusedCount: cs.excusedCount,
          effectiveAbsences: cs.effectiveAbsences,
          riskTier,
          riskRank: RISK_RANK[riskTier],
        });
      }
    }

    for (const row of enrollments) {
      if (itemsMap.has(row.enrollmentId)) continue;
      const absencePct = Math.max(0, Number(row.absencePercentage ?? 0));
      const attendanceRate = Math.max(0, Math.min(100, Number((100 - absencePct).toFixed(1))));
      const riskTier = classifyRiskTier({
        absencePct,
        isBarredFromExam: Boolean(row.isBarredFromExam),
        warningPct,
        barringPct,
      });
      itemsMap.set(row.enrollmentId, {
        key: row.enrollmentId,
        courseCode: row.courseCode,
        courseTitleAr: row.courseTitleAr,
        courseTitleEn: row.courseTitleEn,
        termCode: row.termCode,
        sectionCode: null,
        absencePct,
        attendanceRate,
        isBarredFromExam: Boolean(row.isBarredFromExam),
        hasApprovedExcuse: Boolean(row.hasApprovedExcuse),
        totalSessions: null,
        presentCount: null,
        lateCount: null,
        excusedCount: null,
        effectiveAbsences: null,
        riskTier,
        riskRank: RISK_RANK[riskTier],
      });
    }

    return Array.from(itemsMap.values()).sort(
      (a, b) =>
        b.riskRank - a.riskRank ||
        b.absencePct - a.absencePct ||
        a.courseCode.localeCompare(b.courseCode)
    );
  }, [activeOverview, barringPct, enrollments, warningPct]);

  const summary = useMemo(() => {
    let totalFinalizedSessions = 0;
    let totalEffectiveAbsences = 0;
    let totalPresent = 0;
    let totalLate = 0;
    let totalExcused = 0;
    let warningZoneCount = 0;
    let barringZoneCount = 0;

    for (const c of courses) {
      if (c.riskTier === 'NEAR_WARNING' || c.riskTier === 'WARNING_ACTIVE') {
        warningZoneCount += 1;
      } else if (c.riskTier === 'NEAR_BARRING' || c.riskTier === 'BARRED') {
        barringZoneCount += 1;
      }

      if (c.totalSessions !== null && c.totalSessions > 0) {
        totalFinalizedSessions += c.totalSessions;
        totalEffectiveAbsences += c.effectiveAbsences ?? 0;
        totalPresent += c.presentCount ?? 0;
        totalLate += c.lateCount ?? 0;
        totalExcused += c.excusedCount ?? 0;
      }
    }

    const avgAbsencePct =
      totalFinalizedSessions > 0
        ? (totalEffectiveAbsences / totalFinalizedSessions) * 100
        : courses.length > 0
          ? courses.reduce((acc, c) => acc + c.absencePct, 0) / courses.length
          : 0;

    const overallAttendanceRate = Math.max(
      0,
      Math.min(100, Number((100 - avgAbsencePct).toFixed(1)))
    );

    const flaggedCourses = courses.filter((c) => c.riskRank > 0);
    const highestRiskTier = courses[0]?.riskTier ?? 'GOOD';

    return {
      totalCourses: courses.length,
      flaggedCount: flaggedCourses.length,
      flaggedCourses,
      warningZoneCount,
      barringZoneCount,
      totalFinalizedSessions,
      totalPresent,
      totalLate,
      totalExcused,
      overallAttendanceRate,
      highestRiskTier,
    };
  }, [courses]);

  const displayedCourses = useMemo(() => {
    if (filterMode === 'flagged' && summary.flaggedCount > 0) {
      return summary.flaggedCourses;
    }
    return courses;
  }, [courses, filterMode, summary.flaggedCount, summary.flaggedCourses]);

  // Scale the horizontal absence threshold track cleanly beyond the barring threshold
  const scaleMaxPct = Math.max(35, Math.ceil(barringPct * 1.4));
  const warningTickLeftPct = Math.min(100, (warningPct / scaleMaxPct) * 100);
  const barringTickLeftPct = Math.min(100, (barringPct / scaleMaxPct) * 100);

  // SVG circular gauge geometry
  const gaugeRadius = 42;
  const gaugeCircumference = 2 * Math.PI * gaugeRadius;
  const gaugeStrokeDashoffset =
    gaugeCircumference * (1 - Math.max(0, Math.min(100, summary.overallAttendanceRate)) / 100);

  const gaugeStrokeColor =
    summary.highestRiskTier === 'BARRED' || summary.highestRiskTier === 'NEAR_BARRING'
      ? '#dc2626'
      : summary.highestRiskTier === 'WARNING_ACTIVE' || summary.highestRiskTier === 'NEAR_WARNING'
        ? '#d97706'
        : '#065f46';

  const formatPct = (val: number) =>
    `${formatNumberEn(val, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

  const statusMeta = (item: CourseAttendanceItem) => {
    const toWarning = Math.max(0, Number((warningPct - item.absencePct).toFixed(1)));
    const toBarring = Math.max(0, Number((barringPct - item.absencePct).toFixed(1)));

    switch (item.riskTier) {
      case 'BARRED':
        return {
          label: isAr ? 'محروم من الامتحان' : 'Barred from Exam',
          detail: item.hasApprovedExcuse
            ? isAr
              ? `تجاوز ${formatNumberEn(barringPct)}% مع تسجيل عذر معتمد`
              : `Exceeded ${formatNumberEn(barringPct)}% with approved excuse`
            : isAr
              ? `تجاوز سقف الحرمان (${formatNumberEn(barringPct)}%) وفق اللائحة 501`
              : `Exceeded ${formatNumberEn(barringPct)}% exam barring cap`,
          textClass: 'text-red-700',
          barClass: 'bg-red-600',
          tone: 'barred' as const,
        };
      case 'NEAR_BARRING':
        return {
          label: isAr ? `قريب من الحرمان (${formatNumberEn(barringPct)}%)` : `Nearing ${formatNumberEn(barringPct)}% Bar`,
          detail: isAr
            ? `متبقي ${formatPct(toBarring)} فقط قبل الحرمان من الامتحان النهائي`
            : `Only ${formatPct(toBarring)} margin left before ${formatNumberEn(barringPct)}% exam barring`,
          textClass: 'text-red-700',
          barClass: 'bg-red-600',
          tone: 'barred' as const,
        };
      case 'WARNING_ACTIVE':
        return {
          label: isAr ? `تنبيه غياب (${formatNumberEn(warningPct)}%+)`: `${formatNumberEn(warningPct)}%+ Warning`,
          detail: isAr
            ? `تجاوز حد التنبيه (${formatNumberEn(warningPct)}%) · متبقي ${formatPct(toBarring)} لسقف الحرمان`
            : `Warning threshold active · ${formatPct(toBarring)} below ${formatNumberEn(barringPct)}% bar`,
          textClass: 'text-amber-700',
          barClass: 'bg-amber-500',
          tone: 'warning' as const,
        };
      case 'NEAR_WARNING':
        return {
          label: isAr ? `يقترب من التنبيه (${formatNumberEn(warningPct)}%)` : `Nearing ${formatNumberEn(warningPct)}% Warning`,
          detail: isAr
            ? `متبقي ${formatPct(toWarning)} للوصول إلى حد التنبيه المبكر (${formatNumberEn(warningPct)}%)`
            : `${formatPct(toWarning)} away from ${formatNumberEn(warningPct)}% warning threshold`,
          textClass: 'text-amber-700',
          barClass: 'bg-amber-500',
          tone: 'warning' as const,
        };
      default:
        return {
          label: isAr ? 'منتظم' : 'Good Standing',
          detail: isAr
            ? `ضمن النطاق الآمن · متبقي ${formatPct(toWarning)} عن حد التنبيه`
            : `Safe range · ${formatPct(toWarning)} below ${formatNumberEn(warningPct)}% warning`,
          textClass: 'text-emerald-800',
          barClass: 'bg-emerald-700',
          tone: 'good' as const,
        };
    }
  };

  return (
    <section
      aria-label={isAr ? 'ملخص الحضور والإنذارات المبكرة' : 'Attendance Summary'}
      className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      {/* Header Bar */}
      <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <CalendarCheck2 className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'ملخص الحضور ومؤشر الحرمان' : 'Attendance Summary'}
            </h3>
          </div>
          <p className="text-xs text-slate-500 mt-0.5 flex flex-wrap items-center gap-x-2">
            <span className="font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(summary.totalCourses)} مقررات`
                : `${formatNumberEn(summary.totalCourses)} ${summary.totalCourses === 1 ? 'course' : 'courses'}`}
            </span>
            <span aria-hidden="true">·</span>
            <span
              className={`font-mono tabular-nums ${
                summary.flaggedCount > 0 ? 'text-amber-800 font-medium' : 'text-slate-600'
              }`}
            >
              {isAr
                ? `${formatNumberEn(summary.flaggedCount)} تنبيهات نشطة`
                : `${formatNumberEn(summary.flaggedCount)} flagged`}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {isAr
                ? `حد التنبيه ${formatNumberEn(warningPct)}% · سقف الحرمان ${formatNumberEn(barringPct)}%`
                : `Warning ${formatNumberEn(warningPct)}% · Bar ${formatNumberEn(barringPct)}%`}
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {summary.flaggedCount > 0 && (
            <div
              role="group"
              aria-label={isAr ? 'تصفية المقررات حسب الحضور' : 'Filter courses by attendance alert'}
              className="inline-flex items-center rounded-md bg-slate-100 p-0.5"
            >
              <button
                type="button"
                aria-pressed={filterMode === 'all'}
                onClick={() => setFilterMode('all')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  filterMode === 'all'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr
                  ? `الكل (${formatNumberEn(summary.totalCourses)})`
                  : `All (${formatNumberEn(summary.totalCourses)})`}
              </button>
              <button
                type="button"
                aria-pressed={filterMode === 'flagged'}
                onClick={() => setFilterMode('flagged')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                  filterMode === 'flagged'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {isAr
                  ? `المنبّهة (${formatNumberEn(summary.flaggedCount)})`
                  : `Flagged (${formatNumberEn(summary.flaggedCount)})`}
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenAttendanceTab}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <span>{isAr ? 'سجل الحضور والأعذار' : 'Attendance & Excuses'}</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Inline Flag Banner when courses approach 15% warning or 25% barring */}
      {summary.flaggedCount > 0 && (
        <div
          role="status"
          className={`border-b px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
            summary.barringZoneCount > 0
              ? 'border-red-200 bg-red-50/70 text-red-900'
              : 'border-amber-200 bg-amber-50/70 text-amber-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {summary.barringZoneCount > 0 ? (
              <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
            )}
            <span className="font-medium truncate">
              {isAr
                ? `${formatNumberEn(summary.flaggedCount)} ${
                    summary.flaggedCount === 1 ? 'مقرر يقترب' : 'مقررات تقترب'
                  } من حد الغياب (${summary.flaggedCourses
                    .map((c) => `${c.courseCode}: ${formatPct(c.absencePct)}`)
                    .join(' · ')})`
                : `${formatNumberEn(summary.flaggedCount)} ${
                    summary.flaggedCount === 1 ? 'course is' : 'courses are'
                  } approaching or past absence thresholds (${summary.flaggedCourses
                    .map((c) => `${c.courseCode}: ${formatPct(c.absencePct)}`)
                    .join(' · ')})`}
            </span>
          </div>

          {onSubmitExcuse && (
            <button
              type="button"
              onClick={onSubmitExcuse}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <FileText className="w-3 h-3 text-emerald-800 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'تقديم عذر غياب' : 'Submit Excuse'}</span>
            </button>
          )}
        </div>
      )}

      {/* Body Split */}
      {courses.length === 0 ? (
        <div className="px-6 py-8 text-center space-y-2.5">
          <p className="text-xs font-semibold text-slate-800">
            {isAr
              ? 'لا توجد مقررات مسجلة لعرض ملخص الحضور بعد'
              : 'No enrolled courses to track attendance yet'}
          </p>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {isAr
              ? 'ستظهر هنا نسب الحضور ومؤشرات التنبيه (15%) وسقف الحرمان (25%) تلقائياً بمجرد تسجيل المقررات.'
              : 'Per-course attendance rates and proximity meters for the 15% warning and 25% barring caps will appear once courses are enrolled.'}
          </p>
          {onOpenCoursesTab && (
            <div>
              <button
                type="button"
                onClick={onOpenCoursesTab}
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <span>{isAr ? 'الانتقال لتسجيل المقررات' : 'Go to Course Registration'}</span>
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
          {/* Left Column: Overall Attendance Gauge & Counters */}
          <div className="lg:col-span-4 p-5 flex flex-col justify-between gap-4">
            <div className="flex items-center gap-4">
              <div
                className="relative w-[100px] h-[100px] shrink-0"
                role="img"
                aria-label={
                  isAr
                    ? `نسبة الحضور الإجمالية ${formatPct(summary.overallAttendanceRate)}`
                    : `Overall attendance rate ${formatPct(summary.overallAttendanceRate)}`
                }
              >
                <svg viewBox="0 0 100 100" className="w-full h-full -rotate-90">
                  <circle
                    cx="50"
                    cy="50"
                    r={gaugeRadius}
                    fill="none"
                    stroke="#e2e8f0"
                    strokeWidth="8"
                  />
                  <circle
                    cx="50"
                    cy="50"
                    r={gaugeRadius}
                    fill="none"
                    stroke={gaugeStrokeColor}
                    strokeWidth="8"
                    strokeLinecap="round"
                    strokeDasharray={gaugeCircumference}
                    strokeDashoffset={gaugeStrokeDashoffset}
                  />
                </svg>
                <div
                  className="absolute inset-0 flex flex-col items-center justify-center text-center"
                  aria-hidden="true"
                >
                  <span className="text-lg font-semibold font-mono tabular-nums text-slate-900 leading-none">
                    {formatPct(summary.overallAttendanceRate)}
                  </span>
                  <span className="text-[10px] text-slate-500 mt-1">
                    {isAr ? 'حضور' : 'Present'}
                  </span>
                </div>
              </div>

              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-slate-900">
                  {isAr ? 'معدل الحضور العام' : 'Overall Attendance Rate'}
                </p>
                <p className="text-xs text-slate-500">
                  {summary.totalFinalizedSessions > 0
                    ? isAr
                      ? `محتسب من ${formatNumberEn(summary.totalFinalizedSessions)} جلسة محاضرة معتمدة`
                      : `Across ${formatNumberEn(summary.totalFinalizedSessions)} finalized sessions`
                    : isAr
                      ? 'لا توجد جلسات حضور معتمدة بعد (القيمة الافتراضية من السجل)'
                      : 'Based on recorded course absence standings'}
                </p>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  {isAr ? `قريب / متجاوز للتنبيه (${formatNumberEn(warningPct)}%)` : `Warning Threshold (${formatNumberEn(warningPct)}%)`}
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    summary.warningZoneCount > 0 ? 'text-amber-700' : 'text-slate-700'
                  }`}
                >
                  {formatNumberEn(summary.warningZoneCount)}
                </span>
              </div>

              <div className="py-2 flex items-center justify-between gap-2">
                <span className="text-slate-600">
                  {isAr ? `قريب / محروم (${formatNumberEn(barringPct)}%)` : `Barring Threshold (${formatNumberEn(barringPct)}%)`}
                </span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    summary.barringZoneCount > 0 ? 'text-red-700' : 'text-slate-700'
                  }`}
                >
                  {formatNumberEn(summary.barringZoneCount)}
                </span>
              </div>

              {summary.totalFinalizedSessions > 0 && (
                <div className="py-2 flex items-center justify-between gap-2 text-slate-600">
                  <span>{isAr ? 'توزيع الجلسات' : 'Session Breakdown'}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-800">
                    {formatNumberEn(summary.totalPresent)}P · {formatNumberEn(summary.totalLate)}L ·{' '}
                    {formatNumberEn(summary.totalExcused)}E
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Per-Course Attendance & Threshold Bars */}
          <div className="lg:col-span-8 p-5 space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="font-medium text-slate-700">
                {isAr
                  ? 'نسبة الحضور ومقياس الاقتراب من عتبتي الغياب لكل مقرر'
                  : 'Per-Course Attendance Rate & Absence Threshold Meter'}
              </span>
              <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-amber-800">
                  <span className="w-0.5 h-3 bg-amber-600" aria-hidden="true" />
                  <span>
                    {isAr ? `تنبيه ${formatNumberEn(warningPct)}%` : `${formatNumberEn(warningPct)}% Warn`}
                  </span>
                </span>
                <span className="inline-flex items-center gap-1.5 text-red-700">
                  <span className="w-0.5 h-3 bg-red-600" aria-hidden="true" />
                  <span>
                    {isAr ? `حرمان ${formatNumberEn(barringPct)}%` : `${formatNumberEn(barringPct)}% Bar`}
                  </span>
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100 border-t border-slate-100">
              {displayedCourses.map((item) => {
                const meta = statusMeta(item);
                const fillWidthPct = Math.min(100, (item.absencePct / scaleMaxPct) * 100);

                return (
                  <div key={item.key} className="py-3 space-y-1.5">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="min-w-0 flex flex-wrap items-baseline gap-x-1.5 text-xs">
                        <span className="font-mono font-semibold text-slate-900">
                          {item.courseCode}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-medium text-slate-800">
                          {isAr ? item.courseTitleAr : item.courseTitleEn}
                        </span>
                        <span className="text-slate-400" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {item.termCode}
                          {item.sectionCode ? ` · ${item.sectionCode}` : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-3 shrink-0 text-xs">
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {formatPct(item.attendanceRate)}{' '}
                          <span className="font-sans font-normal text-slate-500">
                            {isAr ? 'حضور' : 'att.'}
                          </span>
                        </span>
                        <AttendanceStandingBadge
                          tone={meta.tone}
                          label={meta.label}
                          compact
                        />
                      </div>
                    </div>

                    {/* Absence Threshold Meter (0% -> scaleMaxPct with 15% & 25% markers) */}
                    <div
                      dir="ltr"
                      className="relative h-2.5 w-full rounded-sm bg-slate-100 overflow-visible"
                      role="progressbar"
                      aria-label={
                        isAr
                          ? `${item.courseCode}: نسبة الغياب ${formatPct(item.absencePct)} من أصل ${formatNumberEn(barringPct)}%`
                          : `${item.courseCode}: ${formatPct(item.absencePct)} absence out of ${formatNumberEn(barringPct)}% barring cap`
                      }
                      aria-valuemin={0}
                      aria-valuemax={scaleMaxPct}
                      aria-valuenow={Number(item.absencePct.toFixed(1))}
                    >
                      <div
                        className={`h-full rounded-sm ${meta.barClass}`}
                        style={{ width: `${Math.max(item.absencePct > 0 ? 1.5 : 0, fillWidthPct)}%` }}
                      />
                      {/* 15% Warning Threshold Marker */}
                      <div
                        aria-hidden="true"
                        className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-amber-600/90"
                        style={{ left: `${warningTickLeftPct}%` }}
                      />
                      {/* 25% Barring Threshold Marker */}
                      <div
                        aria-hidden="true"
                        className="absolute -top-0.5 -bottom-0.5 w-0.5 bg-red-600"
                        style={{ left: `${barringTickLeftPct}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <span className={item.riskRank > 0 ? `${meta.textClass} font-medium` : 'text-slate-500'}>
                        {meta.detail}
                      </span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {isAr ? 'الغياب الفعلي:' : 'Absence:'}{' '}
                        <strong className={item.riskRank > 0 ? meta.textClass : 'text-slate-800'}>
                          {formatPct(item.absencePct)}
                        </strong>
                        {item.totalSessions !== null && item.totalSessions > 0 && (
                          <span className="text-slate-400">
                            {' '}
                            · {formatNumberEn(item.presentCount ?? 0)}/{formatNumberEn(item.totalSessions)}{' '}
                            {isAr ? 'جلسات' : 'sessions'}
                          </span>
                        )}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
