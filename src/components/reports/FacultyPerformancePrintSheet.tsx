import React from 'react';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  ROLE_LABELS,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  FacultyPerformanceDossier,
  FacultyWorkloadComplianceStatus,
  VisualIdentityConfig,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type FacultyReportSectionId =
  | 'letterhead'
  | 'identity'
  | 'kpis'
  | 'courses'
  | 'theses'
  | 'adminDuties'
  | 'compliance'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_FACULTY_REPORT_SECTIONS: Record<FacultyReportSectionId, boolean> = {
  letterhead: true,
  identity: true,
  kpis: true,
  courses: true,
  theses: true,
  adminDuties: true,
  compliance: true,
  signoff: true,
  pageNumbers: true,
};

interface FacultyPerformancePrintSheetProps {
  dossier: FacultyPerformanceDossier;
  termCodeFilter: string;
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  actorName: string;
  actorRoleLabel: string;
  includedSections?: Partial<Record<FacultyReportSectionId, boolean>>;
  previewMode?: boolean;
}

function loadStatusLabel(status: FacultyWorkloadComplianceStatus, isAr: boolean): string {
  if (status === 'EXCEEDS_CAP') {
    return isAr ? 'يتجاوز السقف اللائحي' : 'Exceeds Statutory Cap';
  }
  if (status === 'AT_CAP') {
    return isAr ? 'مكتمل النصاب' : 'At Statutory Cap';
  }
  return isAr ? 'ضمن النصاب اللائحي' : 'Within Statutory Cap';
}

export const FacultyPerformancePrintSheet: React.FC<FacultyPerformancePrintSheetProps> = ({
  dossier,
  termCodeFilter,
  isAr,
  visualIdentity,
  actorName,
  actorRoleLabel,
  includedSections,
  previewMode = false,
}) => {
  const show = (key: FacultyReportSectionId) => includedSections?.[key] !== false;
  const { summary, limits, courses, theses, adminDuties = [], gradeDistribution, letterDistribution } =
    dossier;

  const formattedGenerated = formatDateTimeEn(dossier.generatedAt, isAr, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const roleLabels = summary.roles
    .map((r) => (isAr ? ROLE_LABELS[r]?.ar || r : ROLE_LABELS[r]?.en || r))
    .join(' · ');

  const deptLabels =
    summary.departments.length > 0
      ? summary.departments
          .map((d) =>
            isAr ? `${d.nameAr} (${d.collegeNameAr})` : `${d.nameEn} (${d.collegeNameEn})`
          )
          .join(' · ')
      : '—';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={
        previewMode
          ? 'relative overflow-hidden text-slate-900 space-y-5'
          : 'batch-print-only print-only-sheet relative overflow-hidden text-slate-900 space-y-5'
      }
    >
      <DynamicPrintWatermark
        identity={visualIdentity}
        status="CONFIDENTIAL"
        serialNo="FAC-PERF-REPORT"
        referenceNo={termCodeFilter || (isAr ? 'كافة الفصول' : 'ALL TERMS')}
        issuedAt={dossier.generatedAt}
        isAr={isAr}
        fixedInPrint={!previewMode}
      />
      {show('letterhead') && (
        <div className="print-letterhead flex items-start justify-between border-b-2 border-slate-900 pb-4">
          <div className="space-y-1">
            <p className="text-[11px] font-semibold text-slate-600">
              {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
            </p>
            <h1 className="text-base font-bold" style={{ color: visualIdentity.primaryColor }}>
              {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn} —{' '}
              {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
            </h1>
            <p className="text-xs font-bold text-slate-900">
              {isAr
                ? 'تقرير الأداء الأكاديمي والإشرافي لأعضاء هيئة التدريس'
                : 'Official Faculty Teaching & Research Supervision Performance Report'}
            </p>
            <p className="text-[11px] text-slate-600">
              {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn} ·{' '}
              {isAr ? 'الفصل:' : 'Term:'}{' '}
              <span className="font-semibold text-slate-800">
                {termCodeFilter || (isAr ? 'كافة الفصول الدراسية' : 'All Academic Terms')}
              </span>
            </p>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <div className={isAr ? 'text-end' : 'text-start'}>
              <div className="text-[10px] text-slate-500">
                {isAr ? 'تاريخ الإصدار' : 'Generated At'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-800">
                {formattedGenerated}
              </div>
              <div className="text-[10px] text-slate-500 mt-0.5">
                {isAr ? 'بواسطة:' : 'Issued by:'} {actorName}
              </div>
            </div>
            <BrandMark identity={visualIdentity} size={50} doubleSealRing />
          </div>
        </div>
      )}

      {show('identity') && (
        <div className="print-profile-strip grid grid-cols-2 sm:grid-cols-3 gap-2.5 border border-slate-400 bg-slate-50 p-3 text-xs">
          <div>
            <span className="text-slate-600">{isAr ? 'عضو هيئة التدريس:' : 'Faculty Member:'} </span>
            <strong>{isAr ? summary.fullNameAr : summary.fullNameEn}</strong>
          </div>
          <div>
            <span className="text-slate-600">{isAr ? 'الدرجة العلمية:' : 'Academic Rank:'} </span>
            <strong>{isAr ? summary.academicRankAr : summary.academicRankEn}</strong>
          </div>
          <div>
            <span className="text-slate-600">{isAr ? 'البريد الجامعي:' : 'Email:'} </span>
            <strong className="font-mono">{summary.email}</strong>
          </div>
          <div className="sm:col-span-2">
            <span className="text-slate-600">{isAr ? 'الأقسام والكليات:' : 'Departments:'} </span>
            <span>{deptLabels}</span>
          </div>
          <div>
            <span className="text-slate-600">{isAr ? 'الأدوار الأكاديمية:' : 'Roles:'} </span>
            <span>{roleLabels || '—'}</span>
          </div>
        </div>
      )}

      {show('kpis') && (
        <div className="print-kpi-grid grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="print-kpi-card border border-slate-300 bg-white p-3">
            <div className="text-[10px] text-slate-500">
              {isAr ? 'العبء التدريسي / النجاح' : 'Teaching Load & Pass Rate'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summary.teaching.passRatePct !== null
                ? `${formatNumberEn(summary.teaching.passRatePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}%`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-600 mt-0.5 font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(summary.teaching.coursesCount)} مقررات + ${formatNumberEn(summary.administrative?.courseEquivalentLoad ?? 0)} إداري = ${formatNumberEn(summary.administrative?.effectiveTeachingLoad ?? summary.teaching.coursesCount)} / ${formatNumberEn(summary.teaching.maxCoursesPerLecturer)}`
                : `${formatNumberEn(summary.teaching.coursesCount)} courses + ${formatNumberEn(summary.administrative?.courseEquivalentLoad ?? 0)} admin = ${formatNumberEn(summary.administrative?.effectiveTeachingLoad ?? summary.teaching.coursesCount)} / ${formatNumberEn(summary.teaching.maxCoursesPerLecturer)}`}
            </div>
          </div>

          <div className="print-kpi-card border border-slate-300 bg-white p-3">
            <div className="text-[10px] text-slate-500">
              {isAr ? 'اكتمال رصد الدرجات' : 'Grade Submission Progress'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summary.teaching.totalEnrollments > 0
                ? `${formatNumberEn(summary.teaching.gradeCompletionRatePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}%`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-600 mt-0.5 font-mono tabular-nums">
              {isAr
                ? `متوسط الدرجة: ${
                    summary.teaching.averageScore !== null
                      ? `${formatNumberEn(summary.teaching.averageScore, { maximumFractionDigits: 1 })}% (${summary.teaching.averageLetterGrade || '—'})`
                      : '—'
                  }`
                : `Avg Score: ${
                    summary.teaching.averageScore !== null
                      ? `${formatNumberEn(summary.teaching.averageScore, { maximumFractionDigits: 1 })}% (${summary.teaching.averageLetterGrade || '—'})`
                      : '—'
                  }`}
            </div>
          </div>

          <div className="print-kpi-card border border-slate-300 bg-white p-3">
            <div className="text-[10px] text-slate-500">
              {isAr ? 'الحضور الذكي بالمحاضرات' : 'Lecture Attendance Rate'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summary.attendance.averageAttendanceRatePct !== null
                ? `${formatNumberEn(summary.attendance.averageAttendanceRatePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}%`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-600 mt-0.5 font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(summary.attendance.finalizedSessions)} معتمدة · ${formatNumberEn(summary.attendance.openSessions)} مفتوحة`
                : `${formatNumberEn(summary.attendance.finalizedSessions)} finalized · ${formatNumberEn(summary.attendance.openSessions)} open`}
            </div>
          </div>

          <div className="print-kpi-card border border-slate-300 bg-white p-3">
            <div className="text-[10px] text-slate-500">
              {isAr ? 'الإشراف العلمي والتقارير' : 'Thesis Supervision'}
            </div>
            <div className="text-sm font-bold font-mono tabular-nums text-slate-900 mt-1">
              {summary.supervision.satisfactoryRatePct !== null
                ? `${formatNumberEn(summary.supervision.satisfactoryRatePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}%`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-600 mt-0.5 font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(summary.supervision.activeSupervisedCount)} / ${formatNumberEn(summary.supervision.maxConcurrentSupervisedStudents)} نشط · ${formatNumberEn(summary.supervision.totalSupervisedCount)} إجمالي`
                : `${formatNumberEn(summary.supervision.activeSupervisedCount)} / ${formatNumberEn(summary.supervision.maxConcurrentSupervisedStudents)} active · ${formatNumberEn(summary.supervision.totalSupervisedCount)} total`}
            </div>
          </div>

          {summary.performanceRate && (
            <div className="col-span-2 sm:col-span-4 border border-slate-400 bg-slate-50 p-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[10px] font-semibold text-slate-600">
                  {isAr
                    ? 'معدل الأداء المركب لعضو هيئة التدريس (Decree 501 Composite Index)'
                    : 'Composite Faculty Performance Rate (Decree 501 Index)'}
                </div>
                <div className="text-base font-bold font-mono tabular-nums text-slate-900 mt-0.5">
                  {formatNumberEn(summary.performanceRate.overallScorePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                  %{' '}
                  <span className="text-xs font-sans font-bold text-emerald-900 ms-2">
                    ({isAr ? summary.performanceRate.ratingLabelAr : summary.performanceRate.ratingLabelEn})
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[10px] font-mono tabular-nums">
                <div>
                  <div className="text-slate-500">{isAr ? 'التدريس (35%)' : 'Teaching (35%)'}</div>
                  <div className="font-semibold text-slate-900">
                    {summary.performanceRate.teachingScorePct !== null
                      ? `${formatNumberEn(summary.performanceRate.teachingScorePct)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الحضور (25%)' : 'Attendance (25%)'}</div>
                  <div className="font-semibold text-slate-900">
                    {summary.performanceRate.attendanceScorePct !== null
                      ? `${formatNumberEn(summary.performanceRate.attendanceScorePct)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الإشراف (25%)' : 'Supervision (25%)'}</div>
                  <div className="font-semibold text-slate-900">
                    {summary.performanceRate.supervisionScorePct !== null
                      ? `${formatNumberEn(summary.performanceRate.supervisionScorePct)}%`
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الالتزام (15%)' : 'Compliance (15%)'}</div>
                  <div className="font-semibold text-slate-900">
                    {`${formatNumberEn(summary.performanceRate.complianceScorePct)}%`}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {show('courses') && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-slate-900">
              {isAr
                ? 'أولاً: أداء المقررات الدراسية ونتائج الطلبة والحضور'
                : '1. Course Teaching Outcomes, Grading & Attendance'}
            </h2>
            <span className="text-[10px] font-mono text-slate-600">
              {isAr
                ? `ممتاز: ${formatNumberEn(gradeDistribution.excellent)} · جيد جداً: ${formatNumberEn(gradeDistribution.veryGood)} · جيد: ${formatNumberEn(gradeDistribution.good)} · راسب: ${formatNumberEn(gradeDistribution.fail)}`
                : `Exc: ${formatNumberEn(gradeDistribution.excellent)} · V.Good: ${formatNumberEn(gradeDistribution.veryGood)} · Good: ${formatNumberEn(gradeDistribution.good)} · Fail: ${formatNumberEn(gradeDistribution.fail)}`}
            </span>
          </div>
          {letterDistribution && (
            <div className="text-[10px] font-mono tabular-nums text-slate-600 border border-slate-300 bg-slate-50 px-2.5 py-1.5">
              {isAr ? 'توزيع الحروف: ' : 'Letter Grades: '}
              A+: {formatNumberEn(letterDistribution.aPlus)} · A: {formatNumberEn(letterDistribution.a)} · A-: {formatNumberEn(letterDistribution.aMinus)} · B+: {formatNumberEn(letterDistribution.bPlus)} · B: {formatNumberEn(letterDistribution.b)} · C+: {formatNumberEn(letterDistribution.cPlus)} · C: {formatNumberEn(letterDistribution.c)} · F: {formatNumberEn(letterDistribution.f)}
              {letterDistribution.remedialPass + letterDistribution.remedialFail > 0
                ? ` · P: ${formatNumberEn(letterDistribution.remedialPass)} · NP: ${formatNumberEn(letterDistribution.remedialFail)}`
                : ''}
              {letterDistribution.barred > 0 ? ` · DN: ${formatNumberEn(letterDistribution.barred)}` : ''}
            </div>
          )}

          {courses.length === 0 ? (
            <div className="border border-slate-300 p-3 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد مقررات مسندة لعضو هيئة التدريس ضمن النطاق المحدد.'
                : 'No courses assigned to this faculty member in the selected scope.'}
            </div>
          ) : (
            <table className="print-table w-full border border-slate-400 text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-1.5 text-start">
                    {isAr ? 'الرمز' : 'Code'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-start">
                    {isAr ? 'المقرر والقسم' : 'Course & Dept'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'المقيدين' : 'Enrolled'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'نسبة النجاح' : 'Pass %'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'متوسط الدرجة' : 'Avg Score'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'اكتمال الرصد' : 'Graded %'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'الجلسات / الحضور' : 'Sessions / Att %'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {courses.map((c) => (
                  <tr key={c.courseId}>
                    <td className="border border-slate-400 p-1.5 font-mono font-semibold">
                      {c.code}
                    </td>
                    <td className="border border-slate-400 p-1.5">
                      <div className="font-medium">{isAr ? c.titleAr : c.titleEn}</div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? c.departmentNameAr : c.departmentNameEn} ·{' '}
                        {formatNumberEn(c.credits)} {isAr ? 'وحدات' : 'cr'}
                        {c.isRemedial ? (isAr ? ' · استدراكي' : ' · Remedial') : ''}
                      </div>
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(c.enrolledCount)}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {c.passRatePct !== null ? `${formatNumberEn(c.passRatePct)}%` : '—'}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {c.averageScore !== null
                        ? `${formatNumberEn(c.averageScore)}% (${c.averageLetterGrade || '—'})`
                        : '—'}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {c.enrolledCount > 0 ? `${formatNumberEn(c.gradeCompletionRatePct)}%` : '—'}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(c.finalizedSessions)}/{formatNumberEn(c.totalSessions)} (
                      {c.averageAttendanceRatePct !== null
                        ? `${formatNumberEn(c.averageAttendanceRatePct)}%`
                        : '—'}
                      )
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {show('theses') && (
        <div className="space-y-2">
          <h2 className="text-xs font-bold text-slate-900">
            {isAr
              ? 'ثانياً: سجل الإشراف على الرسائل والأطروحات العلمية'
              : '2. Graduate Thesis & Dissertation Supervision'}
          </h2>
          {theses.length === 0 ? (
            <div className="border border-slate-300 p-3 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد رسائل علمية مسندة للإشراف حالياً.'
                : 'No supervised theses or dissertations recorded.'}
            </div>
          ) : (
            <table className="print-table w-full border border-slate-400 text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-1.5 text-start">
                    {isAr ? 'الباحث / القيد' : 'Candidate / Reg.'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-start">
                    {isAr ? 'عنوان الرسالة والدرجة' : 'Thesis Title & Track'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'الصفة' : 'Role'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'الاستلال %' : 'Plagiarism'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'التقارير الدورية' : 'Reports'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'الوضع / الحكم' : 'Status / Verdict'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {theses.map((th) => (
                  <tr key={th.thesisId}>
                    <td className="border border-slate-400 p-1.5">
                      <div className="font-medium">
                        {isAr ? th.studentNameAr : th.studentNameEn}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">
                        {th.registrationNo}
                      </div>
                    </td>
                    <td className="border border-slate-400 p-1.5">
                      <div>{isAr ? th.titleAr : th.titleEn}</div>
                      <div className="text-[10px] text-slate-500">
                        {isAr
                          ? DEGREE_TRACK_LABELS[th.degreeTrack]?.ar
                          : DEGREE_TRACK_LABELS[th.degreeTrack]?.en}
                      </div>
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center">
                      {th.roleType === 'PRIMARY'
                        ? isAr
                          ? 'مشرف رئيسي'
                          : 'Primary'
                        : isAr
                          ? 'مشرف مساعد'
                          : 'Co-Sup.'}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {th.plagiarismPct !== null ? `${formatNumberEn(th.plagiarismPct)}%` : '—'}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(th.periodicReportsCount)}
                      {th.latestCompletionPct !== null
                        ? ` (${formatNumberEn(th.latestCompletionPct)}%)`
                        : ''}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center">
                      {th.verdict
                        ? isAr
                          ? VERDICT_LABELS[th.verdict]?.ar
                          : VERDICT_LABELS[th.verdict]?.en
                        : isAr
                          ? LIFECYCLE_LABELS[th.currentState]?.ar
                          : LIFECYCLE_LABELS[th.currentState]?.en}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {show('adminDuties') && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xs font-bold text-slate-900">
              {isAr
                ? 'ثالثاً: المهام والأعباء الإدارية المحتسبة ضمن النصاب'
                : '3. Administrative Duties & Equivalent Workload'}
            </h2>
            <span className="text-[10px] font-mono tabular-nums text-slate-600">
              {isAr
                ? `المكافئ التدريسي: ${formatNumberEn(summary.administrative?.courseEquivalentLoad ?? 0)} مقرر · ${formatNumberEn(summary.administrative?.weeklyHours ?? 0)} ساعة/أسبوع`
                : `Equivalent: ${formatNumberEn(summary.administrative?.courseEquivalentLoad ?? 0)} courses · ${formatNumberEn(summary.administrative?.weeklyHours ?? 0)} hrs/wk`}
            </span>
          </div>
          {adminDuties.length === 0 ? (
            <div className="border border-slate-300 p-3 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد مهام أو تكليفات إدارية مسندة ضمن السجل.'
                : 'No administrative duties recorded in this faculty profile.'}
            </div>
          ) : (
            <table className="print-table w-full border border-slate-400 text-[11px] border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-1.5 text-start">
                    {isAr ? 'المهمة الإدارية والقرار' : 'Duty Title & Decree'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'المعادل التدريسي' : 'Course Equiv.'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'ساعات / أسبوع' : 'Hrs / Wk'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'تاريخ التكليف' : 'Period'}
                  </th>
                  <th scope="col" className="border border-slate-400 p-1.5 text-center">
                    {isAr ? 'الحالة' : 'Status'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {adminDuties.map((d) => (
                  <tr key={d.id}>
                    <td className="border border-slate-400 p-1.5">
                      <div className="font-medium">{isAr ? d.titleAr : d.titleEn}</div>
                      <div className="text-[10px] font-mono text-slate-500">{d.decreeRef}</div>
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(d.courseEquivalentLoad)}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(d.weeklyHours)}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center font-mono tabular-nums">
                      {d.startDate}
                      {d.endDate ? ` → ${d.endDate}` : ''}
                    </td>
                    <td className="border border-slate-400 p-1.5 text-center">
                      {d.isActive
                        ? isAr
                          ? 'نشطة ومحتسبة'
                          : 'Active'
                        : isAr
                          ? 'منتهية'
                          : 'Inactive'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {show('compliance') && (
        <div className="print-avoid-break border border-slate-400 bg-slate-50 p-3 text-xs space-y-1.5">
          <div className="font-bold text-slate-900">
            {isAr
              ? 'رابعاً: مؤشرات الالتزام التنظيمي وفق القرار رقم (501)'
              : '4. Decree No. 501 Regulatory Compliance Summary'}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
            <div>
              <span className="text-slate-600">
                {isAr
                  ? 'العبء التدريسي الفعلي (مقررات + مهام إدارية):'
                  : 'Effective Teaching Load (Courses + Admin):'}{' '}
              </span>
              <strong>
                {loadStatusLabel(
                  summary.administrative?.effectiveTeachingLoadStatus ?? summary.teaching.loadStatus,
                  isAr
                )}{' '}
                (
                {formatNumberEn(
                  summary.administrative?.effectiveTeachingLoad ?? summary.teaching.coursesCount
                )}{' '}
                / {formatNumberEn(limits.maxCoursesPerLecturer)})
              </strong>
            </div>
            <div>
              <span className="text-slate-600">
                {isAr ? 'نصاب الإشراف العلمي النشط:' : 'Active Supervision Cap:'}{' '}
              </span>
              <strong>
                {loadStatusLabel(summary.supervision.loadStatus, isAr)} (
                {formatNumberEn(summary.supervision.activeSupervisedCount)} /{' '}
                {formatNumberEn(limits.maxConcurrentSupervisedStudents)})
              </strong>
            </div>
            <div>
              <span className="text-slate-600">
                {isAr ? 'مسودات درجات بانتظار الإحالة:' : 'Pending Draft Grades:'}{' '}
              </span>
              <strong className="font-mono tabular-nums">
                {formatNumberEn(summary.teaching.pendingDraftGrades)}
              </strong>
            </div>
            <div>
              <span className="text-slate-600">
                {isAr ? 'جلسات حضور مفتوحة / أعذار معلقة:' : 'Open Sessions / Pending Excuses:'}{' '}
              </span>
              <strong className="font-mono tabular-nums">
                {formatNumberEn(summary.attendance.openSessions)} /{' '}
                {formatNumberEn(summary.attendance.pendingExcusesCount)}
              </strong>
            </div>
          </div>
        </div>
      )}

      {show('signoff') && (
        <div className="space-y-4">
          <div className="print-signature-block grid grid-cols-3 gap-6 pt-8 text-xs text-center">
            <div className="border-t border-slate-400 pt-2">
              {isAr ? 'منسق الدراسات العليا بالقسم' : 'Dept. Graduate Coordinator'}
            </div>
            <div className="border-t border-slate-400 pt-2">
              {isAr ? 'عميد الكلية' : 'College Dean'}
            </div>
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'مدير إدارة الدراسات العليا' : 'Director of Graduate Studies'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.gradDirector.nameAr : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
              </div>
            </div>
          </div>

          <div className="print-archival-footer pt-3 border-t border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
            <span>
              {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn} ·{' '}
              {actorName} ({actorRoleLabel})
            </span>
            <span>{formattedGenerated}</span>
          </div>
        </div>
      )}

      {show('pageNumbers') && (
        <div className="screen-only-in-print mt-4 flex items-center justify-center border-t border-slate-200 pt-2.5 text-[11px] font-mono tabular-nums text-slate-500">
          {isAr
            ? `صفحة ${formatNumberEn(1)} من ${formatNumberEn(1)}`
            : `Page ${formatNumberEn(1)} of ${formatNumberEn(1)}`}
        </div>
      )}
    </div>
  );
};
