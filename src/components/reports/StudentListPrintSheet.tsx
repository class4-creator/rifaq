import React, { useMemo } from 'react';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
} from '../../i18n/translations';
import {
  AcademicParameters,
  StudentLifecycleState,
  StudentRecord,
  VisualIdentityConfig,
} from '../../types/sis';
import { computeGpaLetterGrade } from '../../utils/grades';
import { formatDateTimeEn, formatNumberEn, toEnglishDigits } from '../../utils/numbers';
import { OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type StudentListSectionId =
  | 'letterhead'
  | 'kpis'
  | 'demographics'
  | 'studentTable'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_STUDENT_LIST_SECTIONS: Record<StudentListSectionId, boolean> = {
  letterhead: true,
  kpis: true,
  demographics: true,
  studentTable: true,
  signoff: true,
  pageNumbers: true,
};

interface StudentListPrintSheetProps {
  students: StudentRecord[];
  totalRegistryCount: number;
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  actorName: string;
  actorRoleLabel: string;
  generatedAtIso: string;
  filterSummaryLabels: string[];
  globalStats?: {
    totalStudents: number;
    activeResearch: number;
    lockedGrades: number;
    verifiedDocs: number;
  };
  includedSections?: Partial<Record<StudentListSectionId, boolean>>;
  previewMode?: boolean;
  academicParams?: AcademicParameters;
}

export const StudentListPrintSheet: React.FC<StudentListPrintSheetProps> = ({
  students,
  totalRegistryCount,
  isAr,
  visualIdentity,
  actorName,
  actorRoleLabel,
  generatedAtIso,
  filterSummaryLabels,
  globalStats,
  includedSections,
  previewMode = false,
  academicParams,
}) => {
  const show = (key: StudentListSectionId) => includedSections?.[key] !== false;

  const formattedGenerated = formatDateTimeEn(generatedAtIso, isAr, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const cohortMetrics = useMemo(() => {
    const clearStudents = students.filter((s) => !s.financialHold);
    const holdStudents = students.filter((s) => s.financialHold);
    const numericGpas = students
      .map((s) => s.cumulativeGpa)
      .filter((g): g is number => typeof g === 'number');
    const avgGpa =
      numericGpas.length > 0
        ? numericGpas.reduce((sum, g) => sum + g, 0) / numericGpas.length
        : null;
    const researchOrDefenseCount = students.filter((s) =>
      [
        StudentLifecycleState.ACTIVE_RESEARCH,
        StudentLifecycleState.DEFENSE_SCHEDULED,
        StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
        StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
      ].includes(s.currentState)
    ).length;

    const deptMap = new Map<
      string,
      { id: string; name: string; college: string; count: number }
    >();
    const stateMap = new Map<StudentLifecycleState, number>();

    for (const s of students) {
      const deptEntry = deptMap.get(s.departmentId);
      if (deptEntry) {
        deptEntry.count += 1;
      } else {
        deptMap.set(s.departmentId, {
          id: s.departmentId,
          name: isAr ? s.departmentNameAr : s.departmentNameEn,
          college: isAr ? s.collegeNameAr : s.collegeNameEn,
          count: 1,
        });
      }
      stateMap.set(s.currentState, (stateMap.get(s.currentState) ?? 0) + 1);
    }

    const byDepartment = Array.from(deptMap.values()).sort(
      (a, b) => b.count - a.count || a.name.localeCompare(b.name)
    );
    const byState = Array.from(stateMap.entries())
      .map(([state, count]) => ({
        state,
        label: isAr ? LIFECYCLE_LABELS[state]?.ar || state : LIFECYCLE_LABELS[state]?.en || state,
        count,
      }))
      .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    return {
      clearCount: clearStudents.length,
      holdCount: holdStudents.length,
      avgGpa,
      researchOrDefenseCount,
      byDepartment,
      byState,
    };
  }, [isAr, students]);

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={
        previewMode
          ? 'relative overflow-hidden space-y-5 text-slate-900'
          : 'batch-print-only print-only-sheet relative overflow-hidden space-y-5 text-slate-900'
      }
    >
      <DynamicPrintWatermark
        identity={visualIdentity}
        status="CONFIDENTIAL"
        serialNo="REGISTRY-EXTRACT"
        referenceNo={`${students.length} ${isAr ? 'طالب' : 'students'}`}
        isAr={isAr}
        fixedInPrint={!previewMode}
      />
      {/* 1. Institutional A4 Letterhead */}
      {show('letterhead') && (
        <header className="print-letterhead flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-3.5">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark identity={visualIdentity} size={46} doubleSealRing />
            <div className="space-y-0.5 text-xs min-w-0">
              <p className="text-[11px] font-medium text-slate-600">
                {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
              </p>
              <p className="font-bold text-sm text-slate-900">
                {isAr
                  ? `${visualIdentity.institutionNameAr} — ${visualIdentity.deanshipAr}`
                  : `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`}
              </p>
              <p className="text-[11px] text-slate-600">
                {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
              </p>
            </div>
          </div>

          <div className="text-end text-xs space-y-0.5 shrink-0">
            <p className="font-bold text-slate-900">
              {isAr
                ? 'كشف سجل طلبة الدراسات العليا'
                : 'Graduate Student Registry Report'}
            </p>
            <p className="font-mono tabular-nums text-[11px] text-slate-700">
              {isAr
                ? `السجلات: ${formatNumberEn(students.length)} من ${formatNumberEn(totalRegistryCount)}`
                : `Records: ${formatNumberEn(students.length)} of ${formatNumberEn(totalRegistryCount)}`}
            </p>
            <p className="font-mono tabular-nums text-[10px] text-slate-500">
              {formattedGenerated}
            </p>
          </div>
        </header>
      )}

      {/* Active Filter Criteria Line (shown when filters applied & letterhead included) */}
      {show('letterhead') && filterSummaryLabels.length > 0 && (
        <div className="print-avoid-break rounded border border-slate-300 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-900">
            {isAr ? 'معايير التصفية النشطة:' : 'Active Filter Scope:'}
          </span>
          <span>{filterSummaryLabels.join(' · ')}</span>
        </div>
      )}

      {/* 2. Executive KPIs & Cohort Summary */}
      {show('kpis') && (
        <section className="print-kpi-grid grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
            <div className="text-[10px] font-medium text-slate-500">
              {isAr ? 'الطلبة في الكشف' : 'Students Listed'}
            </div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(students.length)}
              <span className="text-xs font-normal text-slate-500 ms-1">
                / {formatNumberEn(globalStats?.totalStudents ?? totalRegistryCount)}
              </span>
            </div>
          </div>

          <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
            <div className="text-[10px] font-medium text-slate-500">
              {isAr ? 'مرحلة البحث والمناقشة' : 'Research & Defense'}
            </div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(cohortMetrics.researchOrDefenseCount)}
            </div>
          </div>

          <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
            <div className="text-[10px] font-medium text-slate-500">
              {isAr ? 'متوسط المعدل التراكمي' : 'Cohort Avg. GPA'}
            </div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              {cohortMetrics.avgGpa !== null
                ? `${formatNumberEn(cohortMetrics.avgGpa, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}%`
                : '—'}
            </div>
          </div>

          <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
            <div className="text-[10px] font-medium text-slate-500">
              {isAr ? 'الوضع المالي (مسدد / حجز)' : 'Finance (Clear / Hold)'}
            </div>
            <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
              <span className="text-emerald-800">{formatNumberEn(cohortMetrics.clearCount)}</span>
              <span aria-hidden="true" className="text-slate-600 mx-1">/</span>
              <span className="text-red-700">{formatNumberEn(cohortMetrics.holdCount)}</span>
            </div>
          </div>
        </section>
      )}

      {/* 3. Department & Lifecycle Breakdown Tables */}
      {show('demographics') && students.length > 0 && (
        <section className="print-avoid-break grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900">
              {isAr ? 'التوزيع حسب القسم العلمي' : 'Breakdown by Academic Department'}
            </h3>
            <table className="print-table w-full text-[11px] border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-400 text-slate-900">
                  <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                    {isAr ? 'القسم العلمي' : 'Department'}
                  </th>
                  <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                    {isAr ? 'العدد' : 'Count'}
                  </th>
                  <th scope="col" className="py-1.5 px-2 text-end">{isAr ? 'النسبة' : 'Share'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {cohortMetrics.byDepartment.map((dept) => (
                  <tr key={dept.id}>
                    <td className="border-e border-slate-300 py-1 px-2">
                      <div className="font-medium text-slate-900">{dept.name}</div>
                      <div className="text-[10px] text-slate-500">{dept.college}</div>
                    </td>
                    <td className="border-e border-slate-300 py-1 px-2 text-end font-mono tabular-nums font-semibold">
                      {formatNumberEn(dept.count)}
                    </td>
                    <td className="py-1 px-2 text-end font-mono tabular-nums text-slate-600">
                      {formatNumberEn(Number(((dept.count / students.length) * 100).toFixed(1)))}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900">
              {isAr ? 'التوزيع حسب الحالة اللائحية' : 'Breakdown by Lifecycle Status'}
            </h3>
            <table className="print-table w-full text-[11px] border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-400 text-slate-900">
                  <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                    {isAr ? 'الحالة اللائحية' : 'Lifecycle State'}
                  </th>
                  <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                    {isAr ? 'العدد' : 'Count'}
                  </th>
                  <th scope="col" className="py-1.5 px-2 text-end">{isAr ? 'النسبة' : 'Share'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-300">
                {cohortMetrics.byState.map((st) => (
                  <tr key={st.state}>
                    <td className="border-e border-slate-300 py-1 px-2 text-slate-900">
                      {st.label}
                    </td>
                    <td className="border-e border-slate-300 py-1 px-2 text-end font-mono tabular-nums font-semibold">
                      {formatNumberEn(st.count)}
                    </td>
                    <td className="py-1 px-2 text-end font-mono tabular-nums text-slate-600">
                      {formatNumberEn(Number(((st.count / students.length) * 100).toFixed(1)))}%
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* 4. Graduate Student Directory Table */}
      {show('studentTable') && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900">
              {isAr
                ? `دليل طلبة الدراسات العليا (${formatNumberEn(students.length)})`
                : `Graduate Student Registry Directory (${formatNumberEn(students.length)})`}
            </h3>
          </div>

          <table className="print-table w-full text-xs border border-slate-400 border-collapse">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-400 text-slate-900">
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                  {isAr ? 'رقم القيد' : 'Reg. No.'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                  {isAr ? 'اسم الطالب' : 'Student Name'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                  {isAr ? 'البرنامج والقسم' : 'Program & Dept'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                  {isAr ? 'الحالة اللائحية' : 'Lifecycle State'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                  {isAr ? 'المعدل' : 'GPA'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                  {isAr ? 'الوحدات' : 'Credits'}
                </th>
                <th scope="col" className="py-1.5 px-2 text-start">
                  {isAr ? 'المالية' : 'Finance'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {students.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-6 text-center text-xs text-slate-500">
                    {isAr
                      ? 'لا توجد ملفات طلابية مطابقة لمعايير البحث والتصفية الحالية.'
                      : 'No student records match the current search and filter criteria.'}
                  </td>
                </tr>
              ) : (
                students.map((s) => (
                  <tr key={s.id}>
                    <td className="border-e border-slate-300 py-1.5 px-2 font-mono tabular-nums font-medium text-slate-900 whitespace-nowrap">
                      {toEnglishDigits(s.registrationNo)}
                    </td>
                    <td className="border-e border-slate-300 py-1.5 px-2">
                      <div className="font-medium text-slate-900">
                        {isAr ? s.fullNameAr : s.fullNameEn}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {isAr
                          ? DEGREE_TRACK_LABELS[s.degreeTrack]?.ar
                          : DEGREE_TRACK_LABELS[s.degreeTrack]?.en}
                      </div>
                    </td>
                    <td className="border-e border-slate-300 py-1.5 px-2">
                      <div className="text-slate-900">
                        {isAr ? s.programNameAr : s.programNameEn}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? s.departmentNameAr : s.departmentNameEn}
                      </div>
                    </td>
                    <td className="border-e border-slate-300 py-1.5 px-2 text-slate-800">
                      {isAr
                        ? LIFECYCLE_LABELS[s.currentState]?.ar
                        : LIFECYCLE_LABELS[s.currentState]?.en}
                    </td>
                    <td className="border-e border-slate-300 py-1.5 px-2 text-end font-semibold whitespace-nowrap">
                      {s.cumulativeGpa === 'MASKED_FINANCIAL_HOLD' ? (
                        <span className="text-slate-500 font-medium">
                          {isAr ? 'محجوب' : 'MASKED'}
                        </span>
                      ) : (
                        <span
                          dir="ltr"
                          className="inline-flex items-baseline gap-1 font-mono tabular-nums"
                        >
                          <span>
                            {`${formatNumberEn(s.cumulativeGpa, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}%`}
                          </span>
                          <span className="text-[10px] font-bold text-slate-600">
                            {computeGpaLetterGrade(s.cumulativeGpa, academicParams).code}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums whitespace-nowrap">
                      {formatNumberEn(s.earnedCredits)} / {formatNumberEn(s.requiredCredits)}
                    </td>
                    <td className="py-1.5 px-2 font-medium whitespace-nowrap">
                      <span className={s.financialHold ? 'text-red-700' : 'text-emerald-800'}>
                        {s.financialHold
                          ? isAr
                            ? 'حجز مالي'
                            : 'Hold'
                          : isAr
                            ? 'مسدد'
                            : 'Cleared'}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 5. Archival Sign-off Footer */}
      {show('signoff') && (
        <footer className="print-avoid-break space-y-5 pt-3">
          <div className="print-signature-block grid grid-cols-3 gap-6 pt-6 text-[11px] text-center text-slate-800">
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'مسجل الدراسات العليا' : 'Graduate Studies Registrar'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.gradRegistrar.nameAr : OFFICIAL_SIGNATORIES.gradRegistrar.nameEn}
              </div>
            </div>
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'رئيس قسم الدراسة والامتحانات' : 'Head of Study & Examinations'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.studyAndExamsHead.nameAr : OFFICIAL_SIGNATORIES.studyAndExamsHead.nameEn}
              </div>
            </div>
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'مدير إدارة الدراسات العليا' : 'Director of Graduate Studies'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.gradDirector.nameAr : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
              </div>
            </div>
          </div>

          <div className="print-archival-footer flex flex-wrap items-center justify-between gap-4 border-t border-slate-300 pt-2.5 text-[10px] text-slate-600">
            <span>
              {isAr
                ? `صادر بواسطة: ${actorName} (${actorRoleLabel})`
                : `Exported by: ${actorName} (${actorRoleLabel})`}
            </span>
            <span className="font-mono tabular-nums">{formattedGenerated}</span>
            <span>
              {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
            </span>
          </div>
        </footer>
      )}

      {/* 6. Page Number Footer (preview; @page handles multi-page numbering in @media print) */}
      {show('pageNumbers') && (
        <div className="screen-only-in-print flex items-center justify-center border-t border-slate-200 pt-2.5 text-[11px] font-mono tabular-nums text-slate-500">
          {isAr
            ? `صفحة ${formatNumberEn(1)} من ${formatNumberEn(1)}`
            : `Page ${formatNumberEn(1)} of ${formatNumberEn(1)}`}
        </div>
      )}
    </div>
  );
};
