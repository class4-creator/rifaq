import React, { useMemo, useState } from 'react';
import { BarChart3, ChevronDown, ChevronUp, PieChart as PieChartIcon, RotateCcw } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { LIFECYCLE_LABELS } from '../../i18n/translations';
import { StudentLifecycleState, StudentRecord } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

interface StudentDemographicsSectionProps {
  students: StudentRecord[];
  filteredStudents: StudentRecord[];
  hasActiveFilters: boolean;
  isAr: boolean;
  activeDepartmentId: string;
  activeStateFilter: string;
  onSelectDepartment: (departmentId: string) => void;
  onSelectState: (state: string) => void;
  onResetFilters: () => void;
  embedded?: boolean;
  defaultExpanded?: boolean;
}

interface DepartmentSlice {
  departmentId: string;
  label: string;
  collegeLabel: string;
  count: number;
  pct: number;
  color: string;
}

interface StatusBarItem {
  state: StudentLifecycleState;
  label: string;
  count: number;
  pct: number;
  color: string;
}

const DEPARTMENT_PALETTE = [
  '#065f46', // emerald-800 (primary brand anchor)
  '#0369a1', // sky-700
  '#b45309', // amber-700
  '#0f766e', // teal-700
  '#475569', // slate-600
  '#4338ca', // indigo-700
  '#be123c', // rose-700
  '#65a30d', // lime-600
];

function getStatusBarColor(state: StudentLifecycleState): string {
  switch (state) {
    case StudentLifecycleState.ACTIVE_COURSEWORK:
    case StudentLifecycleState.ACTIVE_RESEARCH:
      return '#065f46';
    case StudentLifecycleState.GRADUATED:
      return '#059669';
    case StudentLifecycleState.ENROLLED_REMEDIAL:
    case StudentLifecycleState.DEFENSE_SCHEDULED:
      return '#0369a1';
    case StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING:
    case StudentLifecycleState.THESIS_PROPOSAL_PENDING:
    case StudentLifecycleState.DEFENSE_MINOR_REVISIONS:
    case StudentLifecycleState.DEFENSE_MAJOR_REVISIONS:
    case StudentLifecycleState.SUSPENDED:
    case StudentLifecycleState.INTERRUPTED:
      return '#d97706';
    case StudentLifecycleState.DISMISSED_ACADEMIC:
    case StudentLifecycleState.DISMISSED_PLAGIARISM:
    case StudentLifecycleState.WITHDRAWN:
      return '#dc2626';
    case StudentLifecycleState.APPLICANT:
    case StudentLifecycleState.ADMITTED_PROVISIONAL:
    default:
      return '#475569';
  }
}

interface CustomTooltipPayloadItem {
  name?: string;
  value?: number;
  payload?: {
    label?: string;
    collegeLabel?: string;
    count?: number;
    pct?: number;
    color?: string;
  };
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: CustomTooltipPayloadItem[];
  isAr: boolean;
}

const ChartTooltipCard: React.FC<CustomTooltipProps> = ({ active, payload, isAr }) => {
  if (!active || !payload || payload.length === 0) return null;
  const item = payload[0]?.payload;
  if (!item) return null;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm text-xs space-y-1 max-w-[240px]"
    >
      <div className="font-semibold text-slate-900 leading-snug">{item.label}</div>
      {item.collegeLabel && (
        <div className="text-[11px] text-slate-500">{item.collegeLabel}</div>
      )}
      <div className="flex items-center gap-2 font-mono tabular-nums text-slate-700 pt-0.5">
        <span className="font-semibold text-slate-900">
          {formatNumberEn(item.count ?? 0)} {isAr ? 'طالب' : 'students'}
        </span>
        <span aria-hidden="true" className="text-slate-300">
          ·
        </span>
        <span>{formatNumberEn(Number((item.pct ?? 0).toFixed(1)))}%</span>
      </div>
    </div>
  );
};

export const StudentDemographicsSection: React.FC<StudentDemographicsSectionProps> = ({
  students,
  filteredStudents,
  hasActiveFilters,
  isAr,
  activeDepartmentId,
  activeStateFilter,
  onSelectDepartment,
  onSelectState,
  onResetFilters,
  embedded = false,
  defaultExpanded = false,
}) => {
  const [scopeMode, setScopeMode] = useState<'ALL' | 'FILTERED'>('ALL');
  const [expanded, setExpanded] = useState(embedded || defaultExpanded);

  const effectiveScope = hasActiveFilters && scopeMode === 'FILTERED' ? 'FILTERED' : 'ALL';
  const dataset = effectiveScope === 'FILTERED' ? filteredStudents : students;
  const totalCount = dataset.length;

  const departmentData: DepartmentSlice[] = useMemo(() => {
    const map = new Map<
      string,
      { departmentId: string; label: string; collegeLabel: string; count: number }
    >();
    for (const st of dataset) {
      const existing = map.get(st.departmentId);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(st.departmentId, {
          departmentId: st.departmentId,
          label: isAr ? st.departmentNameAr : st.departmentNameEn,
          collegeLabel: isAr ? st.collegeNameAr : st.collegeNameEn,
          count: 1,
        });
      }
    }
    return Array.from(map.values())
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
      .map((item, idx) => ({
        ...item,
        pct: totalCount > 0 ? (item.count / totalCount) * 100 : 0,
        color: DEPARTMENT_PALETTE[idx % DEPARTMENT_PALETTE.length],
      }));
  }, [dataset, isAr, totalCount]);

  const statusData: StatusBarItem[] = useMemo(() => {
    const map = new Map<StudentLifecycleState, number>();
    for (const st of dataset) {
      map.set(st.currentState, (map.get(st.currentState) ?? 0) + 1);
    }
    return Array.from(map.entries())
      .map(([state, count]) => ({
        state,
        label: isAr ? LIFECYCLE_LABELS[state]?.ar || state : LIFECYCLE_LABELS[state]?.en || state,
        count,
        pct: totalCount > 0 ? (count / totalCount) * 100 : 0,
        color: getStatusBarColor(state),
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  }, [dataset, isAr, totalCount]);

  const barChartHeight = Math.max(240, statusData.length * 36 + 34);
  const isBodyVisible = embedded || expanded;

  return (
    <section
      aria-labelledby={embedded ? undefined : 'student-demographics-heading'}
      className={embedded ? 'no-print' : 'no-print rounded-lg border border-slate-200 bg-white'}
    >
      {/* Header Bar */}
      {(!embedded || hasActiveFilters || activeDepartmentId || activeStateFilter) && (
        <div
          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${
            isBodyVisible ? 'border-b border-slate-200' : ''
          }`}
        >
          <div className="min-w-0 flex flex-wrap items-center gap-2">
            {!embedded && (
              <>
                <PieChartIcon className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
                <h2 id="student-demographics-heading" className="text-sm font-semibold text-slate-900">
                  {isAr ? 'التركيبة الطلابية' : 'Student Demographics'}
                </h2>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
              </>
            )}
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {isAr
                ? `${formatNumberEn(totalCount)} طالب · ${formatNumberEn(departmentData.length)} أقسام · ${formatNumberEn(statusData.length)} حالات`
                : `${formatNumberEn(totalCount)} students · ${formatNumberEn(departmentData.length)} depts · ${formatNumberEn(statusData.length)} statuses`}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isBodyVisible && hasActiveFilters && (
              <div
                role="group"
                aria-label={isAr ? 'نطاق الرسم البياني' : 'Chart dataset scope'}
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  aria-pressed={effectiveScope === 'ALL'}
                  onClick={() => setScopeMode('ALL')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                    effectiveScope === 'ALL'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr
                    ? `الكل (${formatNumberEn(students.length)})`
                    : `All (${formatNumberEn(students.length)})`}
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveScope === 'FILTERED'}
                  onClick={() => setScopeMode('FILTERED')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 font-mono tabular-nums ${
                    effectiveScope === 'FILTERED'
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr
                    ? `المصفى (${formatNumberEn(filteredStudents.length)})`
                    : `Filtered (${formatNumberEn(filteredStudents.length)})`}
                </button>
              </div>
            )}

            {(activeDepartmentId || activeStateFilter) && (
              <button
                type="button"
                onClick={onResetFilters}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{isAr ? 'إلغاء التصفية' : 'Clear Selection'}</span>
              </button>
            )}

            {!embedded && (
              <button
                type="button"
                aria-expanded={expanded}
                onClick={() => setExpanded((v) => !v)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {expanded ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isAr ? 'إخفاء الرسوم' : 'Hide Charts'}</span>
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{isAr ? 'عرض الرسوم البيانية' : 'Show Charts'}</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Empty State / Body */}
      {!isBodyVisible ? null : totalCount === 0 ? (
        <div className="px-6 py-10 text-center space-y-2.5">
          <p className="text-xs font-medium text-slate-700">
            {isAr
              ? 'لا توجد بيانات طلابية مطابقة لعرض الرسوم البيانية.'
              : 'No student records match the active filter view to chart.'}
          </p>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={onResetFilters}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة ضبط كافة الفلاتر' : 'Reset All Filters'}</span>
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
          {/* 1. Pie Chart: Student Distribution by Academic Department */}
          <div className="lg:col-span-6 p-5 flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <PieChartIcon className="w-4 h-4 text-brand shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 truncate">
                  {isAr ? 'التوزيع حسب القسم العلمي' : 'Distribution by Academic Department'}
                </h3>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                {isAr
                  ? `${formatNumberEn(departmentData.length)} أقسام`
                  : `${formatNumberEn(departmentData.length)} departments`}
              </span>
            </div>

            <div
              className="relative h-[240px] w-full min-w-0"
              dir="ltr"
              role="img"
              aria-label={
                isAr
                  ? `رسم بياني دائري لتوزيع ${formatNumberEn(totalCount)} طالب عبر ${formatNumberEn(departmentData.length)} أقسام علمية`
                  : `Pie chart showing ${formatNumberEn(totalCount)} students across ${formatNumberEn(departmentData.length)} academic departments`
              }
            >
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={departmentData}
                    dataKey="count"
                    nameKey="label"
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={92}
                    paddingAngle={2}
                    stroke="#ffffff"
                    strokeWidth={2}
                    onClick={(_, index) => {
                      const slice = departmentData[index];
                      if (slice) {
                        onSelectDepartment(
                          activeDepartmentId === slice.departmentId ? '' : slice.departmentId
                        );
                      }
                    }}
                  >
                    {departmentData.map((entry) => {
                      const dimmed =
                        Boolean(activeDepartmentId) && activeDepartmentId !== entry.departmentId;
                      return (
                        <Cell
                          key={entry.departmentId}
                          fill={entry.color}
                          fillOpacity={dimmed ? 0.35 : 1}
                          className="cursor-pointer"
                        />
                      );
                    })}
                  </Pie>
                  <Tooltip content={<ChartTooltipCard isAr={isAr} />} />
                </PieChart>
              </ResponsiveContainer>

              {/* Center Metric Summary */}
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center" aria-hidden="true">
                <span className="text-xl font-semibold font-mono tabular-nums text-slate-900 leading-none">
                  {formatNumberEn(totalCount)}
                </span>
                <span className="text-[11px] text-slate-600 mt-1">
                  {isAr ? 'إجمالي الطلبة' : 'Total'}
                </span>
              </div>
            </div>

            {/* Interactive Department Legend Breakdown */}
            <div
              role="group"
              aria-label={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by academic department'}
              className="divide-y divide-slate-100 border-t border-slate-100"
            >
              {departmentData.map((dept) => {
                const isSelected = activeDepartmentId === dept.departmentId;
                return (
                  <button
                    key={dept.departmentId}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() =>
                      onSelectDepartment(isSelected ? '' : dept.departmentId)
                    }
                    className={`w-full py-2 px-2 flex items-center justify-between gap-3 text-start text-xs transition-colors rounded ${
                      isSelected
                        ? 'bg-emerald-50/70 text-slate-900 font-semibold'
                        : 'hover:bg-slate-50 text-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: dept.color }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{dept.label}</span>
                    </div>
                    <div className="flex items-center gap-2 font-mono tabular-nums shrink-0 text-[11px]">
                      <span className="font-semibold text-slate-900">
                        {formatNumberEn(dept.count)}
                      </span>
                      <span aria-hidden="true" className="text-slate-300">
                        ·
                      </span>
                      <span className="text-slate-500 w-11 text-end">
                        {formatNumberEn(Number(dept.pct.toFixed(1)))}%
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. Bar Chart: Student Status Counts */}
          <div className="lg:col-span-6 p-5 flex flex-col gap-4 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <BarChart3 className="w-4 h-4 text-brand shrink-0" />
                <h3 className="text-xs font-semibold text-slate-900 truncate">
                  {isAr ? 'أعداد الطلبة حسب الحالة الأكاديمية' : 'Student Status Counts'}
                </h3>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-500 whitespace-nowrap shrink-0">
                {isAr
                  ? `${formatNumberEn(statusData.length)} حالات قيد`
                  : `${formatNumberEn(statusData.length)} lifecycle states`}
              </span>
            </div>

            <div
              className="w-full min-w-0"
              style={{ height: `${barChartHeight}px` }}
              dir="ltr"
              role="img"
              aria-label={
                isAr
                  ? `رسم بياني شريطي لأعداد الطلبة حسب الحالة الأكاديمية عبر ${formatNumberEn(statusData.length)} حالات`
                  : `Bar chart showing student counts across ${formatNumberEn(statusData.length)} academic lifecycle states`
              }
            >
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  layout="vertical"
                  data={statusData}
                  margin={{ top: 6, right: 34, left: 6, bottom: 6 }}
                >
                  <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="#e2e8f0" />
                  <XAxis
                    type="number"
                    allowDecimals={false}
                    tick={{ fontSize: 11, fill: '#475569' }}
                    tickFormatter={(v) => formatNumberEn(Number(v))}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={{ stroke: '#cbd5e1' }}
                  />
                  <YAxis
                    type="category"
                    dataKey="label"
                    width={160}
                    tick={{ fontSize: 11, fill: '#1e293b' }}
                    axisLine={{ stroke: '#cbd5e1' }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: '#f8fafc' }}
                    content={<ChartTooltipCard isAr={isAr} />}
                  />
                  <Bar
                    dataKey="count"
                    radius={[0, 4, 4, 0]}
                    maxBarSize={24}
                    onClick={(_, index) => {
                      const item = statusData[index];
                      if (item) {
                        onSelectState(activeStateFilter === item.state ? '' : item.state);
                      }
                    }}
                  >
                    {statusData.map((entry) => {
                      const dimmed =
                        Boolean(activeStateFilter) && activeStateFilter !== entry.state;
                      return (
                        <Cell
                          key={entry.state}
                          fill={entry.color}
                          fillOpacity={dimmed ? 0.35 : 1}
                          className="cursor-pointer"
                        />
                      );
                    })}
                    <LabelList
                      dataKey="count"
                      position="right"
                      formatter={(val) => formatNumberEn(Number(val ?? 0))}
                      style={{
                        fontSize: 11,
                        fontWeight: 600,
                        fill: '#0f172a',
                        fontFamily: 'var(--font-mono)',
                      }}
                    />
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>

            {activeStateFilter && (
              <div className="border-t border-slate-100 pt-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-600">
                <span>
                  {isAr ? 'مصفى على الحالة:' : 'Filtered by status:'}{' '}
                  <strong className="text-slate-900">
                    {isAr
                      ? LIFECYCLE_LABELS[activeStateFilter as StudentLifecycleState]?.ar ||
                        activeStateFilter
                      : LIFECYCLE_LABELS[activeStateFilter as StudentLifecycleState]?.en ||
                        activeStateFilter}
                  </strong>
                </span>
                <button
                  type="button"
                  onClick={() => onSelectState('')}
                  className="text-brand font-medium hover:underline whitespace-nowrap shrink-0"
                >
                  {isAr ? 'عرض كافة الحالات' : 'Show all'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
