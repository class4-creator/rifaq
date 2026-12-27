import React from 'react';
import {
  COMMITTEE_ROLE_LABELS,
  DEGREE_TRACK_LABELS,
  GRADE_STATUS_LABELS,
  LIFECYCLE_LABELS,
  MASTERS_MIDTERM_EVAL_LABELS,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  AcademicParameters,
  BatchStudentProfileBundle,
  DegreeTrack,
  VisualIdentityConfig,
} from '../../types/sis';
import { computeGpaLetterGrade, computeLetterGrade } from '../../utils/grades';
import { formatDateEn, formatNumberEn, toEnglishDigits } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type { BatchStudentProfileBundle };

export type BatchProfileSectionId =
  | 'letterhead'
  | 'identity'
  | 'kpis'
  | 'coursework'
  | 'thesis'
  | 'transitions'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_BATCH_PROFILE_SECTIONS: Record<BatchProfileSectionId, boolean> = {
  letterhead: true,
  identity: true,
  kpis: true,
  coursework: true,
  thesis: true,
  transitions: true,
  signoff: true,
  pageNumbers: true,
};

interface BatchStudentProfilesPrintSheetProps {
  profiles: BatchStudentProfileBundle[];
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  actorName: string;
  actorRoleLabel: string;
  generatedAtIso: string;
  includedSections?: Partial<Record<BatchProfileSectionId, boolean>>;
  previewMode?: boolean;
  academicParams?: AcademicParameters;
  batchDocumentId?: string;
  batchQrDataUrl?: string;
}

export const BatchStudentProfilesPrintSheet: React.FC<BatchStudentProfilesPrintSheetProps> = ({
  profiles,
  isAr,
  visualIdentity,
  actorName,
  actorRoleLabel,
  generatedAtIso,
  includedSections,
  previewMode = false,
  academicParams,
  batchDocumentId,
  batchQrDataUrl,
}) => {
  if (profiles.length === 0) return null;

  const show = (key: BatchProfileSectionId) => includedSections?.[key] !== false;

  const formattedGeneratedDate = formatDateEn(generatedAtIso, isAr, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={previewMode ? 'space-y-6' : 'batch-print-only space-y-6'}
      aria-label={
        isAr ? 'ملفات الطلبة المحددين للطباعة' : 'Selected Student Profiles Print Document'
      }
    >
      {profiles.map((bundle, idx) => {
        const { student, enrollments, thesis, transitions } = bundle;
        const trackLabel = isAr
          ? DEGREE_TRACK_LABELS[student.degreeTrack]?.ar || student.degreeTrack
          : DEGREE_TRACK_LABELS[student.degreeTrack]?.en || student.degreeTrack;
        const stateLabel = isAr
          ? LIFECYCLE_LABELS[student.currentState]?.ar || student.currentState
          : LIFECYCLE_LABELS[student.currentState]?.en || student.currentState;
        const gpaDisplay =
          student.cumulativeGpa === 'MASKED_FINANCIAL_HOLD'
            ? isAr
              ? 'محجوب مالياً'
              : 'MASKED'
            : `${formatNumberEn(student.cumulativeGpa, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}%`;
        const retakeRemaining = Math.max(
          0,
          student.maxRetakeCreditsCap - student.retakenCreditsUsed
        );

        const coreRows = enrollments.filter((e) => !e.isRemedial);
        const remedialRows = enrollments.filter((e) => e.isRemedial);
        const orderedEnrollments = [...coreRows, ...remedialRows];
        const recentTransitions = transitions.slice(0, 5);

        return (
          <React.Fragment key={student.id}>
            {previewMode && idx > 0 && (
              <div className="flex items-center gap-3 py-1 text-[11px] font-mono text-slate-500">
                <div className="flex-1 border-t border-dashed border-slate-400" />
                <span>
                  {isAr
                    ? `فاصل صفحة A4 — ملف ${formatNumberEn(idx + 1)} من ${formatNumberEn(profiles.length)}`
                    : `A4 Page Break — Profile ${formatNumberEn(idx + 1)} of ${formatNumberEn(profiles.length)}`}
                </span>
                <div className="flex-1 border-t border-dashed border-slate-400" />
              </div>
            )}
            <article
              className={
                previewMode
                  ? 'relative overflow-hidden rounded border border-slate-300 bg-white p-6 sm:p-8 shadow-sm space-y-4 text-slate-900'
                  : idx > 0
                    ? 'print-page-break-before print-only-sheet relative overflow-hidden space-y-4'
                    : 'print-only-sheet relative overflow-hidden space-y-4'
              }
            >
              <DynamicPrintWatermark
                identity={visualIdentity}
                status="CONFIDENTIAL"
                referenceNo={student.registrationNo}
                isAr={isAr}
                fixedInPrint={false}
              />
              {/* Institutional A4 Letterhead */}
              {show('letterhead') && (
                <header className="print-letterhead flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-3">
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
                        ? 'ملف الطالب الأكاديمي والبحثي'
                        : 'Graduate Student Academic & Research Profile'}
                    </p>
                    <p className="font-mono tabular-nums text-[11px] text-slate-700">
                      {isAr
                        ? `ملف ${formatNumberEn(idx + 1)} من ${formatNumberEn(profiles.length)}`
                        : `Profile ${formatNumberEn(idx + 1)} of ${formatNumberEn(profiles.length)}`}
                      {' · '}
                      {formattedGeneratedDate}
                    </p>
                    <p className="font-mono text-[10px] text-slate-500">
                      {visualIdentity.sealMonogram} · {toEnglishDigits(student.registrationNo)}
                      {batchDocumentId ? ` · ${batchDocumentId}` : ''}
                    </p>
                  </div>

                  {batchQrDataUrl && (
                    <div className="flex flex-col items-center shrink-0">
                      <img
                        src={batchQrDataUrl}
                        alt={isAr ? 'رمز التحقق للدفعة' : 'Batch Document Verification QR'}
                        className="w-12 h-12 rounded border border-slate-300 bg-white p-0.5"
                        referrerPolicy="no-referrer"
                      />
                    </div>
                  )}
                </header>
              )}

              {/* Student Identification Strip */}
              {show('identity') && (
                <section className="print-profile-strip grid grid-cols-3 gap-x-4 gap-y-2 rounded-md border border-slate-400 bg-slate-50 p-3 text-xs">
              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الاسم الكامل' : 'Full Name'}
                </div>
                <div className="font-semibold text-slate-900">
                  {isAr ? student.fullNameAr : student.fullNameEn}
                </div>
                <div className="text-[10px] text-slate-600">
                  {isAr ? student.fullNameEn : student.fullNameAr}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'رقم القيد / الرقم الوطني' : 'Registration No / National ID'}
                </div>
                <div className="font-mono tabular-nums font-semibold text-slate-900">
                  {toEnglishDigits(student.registrationNo)}
                </div>
                <div className="font-mono tabular-nums text-[10px] text-slate-600">
                  {toEnglishDigits(student.nationalId)}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الحالة اللائحية وفصل القيد' : 'Lifecycle State & Enrolled Term'}
                </div>
                <div className="font-semibold text-slate-900">{stateLabel}</div>
                <div className="font-mono tabular-nums text-[10px] text-slate-600">
                  {toEnglishDigits(student.enrolledTerm)}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الكلية والقسم العلمي' : 'College & Department'}
                </div>
                <div className="font-medium text-slate-900">
                  {isAr ? student.collegeNameAr : student.collegeNameEn}
                </div>
                <div className="text-[10px] text-slate-600">
                  {isAr ? student.departmentNameAr : student.departmentNameEn}
                </div>
              </div>

              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'البرنامج والمسار العلمي' : 'Program & Degree Track'}
                </div>
                <div className="font-medium text-slate-900">
                  {isAr ? student.programNameAr : student.programNameEn}
                </div>
                <div className="text-[10px] text-slate-600">{trackLabel}</div>
              </div>

              <div>
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الوضع المالي والامتحان الشامل' : 'Financial Standing & Comp. Exam'}
                </div>
                <div
                  className={`font-semibold ${
                    student.financialHold ? 'text-red-700' : 'text-emerald-800'
                  }`}
                >
                  {student.financialHold
                    ? isAr
                      ? 'حجز مالي (الدرجات محجوبة)'
                      : 'Financial Hold (Grades Masked)'
                    : isAr
                      ? 'خالص مالي'
                      : 'Financially Clear'}
                </div>
                <div className="text-[10px] text-slate-600">
                  {isAr ? 'الشامل: ' : 'Comp. Exam: '}
                  {student.comprehensiveExamPassed
                    ? isAr
                      ? 'مجتاز'
                      : 'Passed'
                    : isAr
                      ? 'قيد الاستكمال / غير منطبق'
                      : 'Pending / N/A'}
                </div>
                </div>
              </section>
              )}

              {/* 4-Card Academic KPI Strip */}
              {show('kpis') && (
                <section className="print-kpi-grid grid grid-cols-4 gap-2.5">
              <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'المعدل التراكمي' : 'Cumulative GPA'}
                </div>
                <div className="mt-1">
                  <span
                    dir="ltr"
                    className="inline-flex items-baseline gap-1.5 text-base font-bold font-mono tabular-nums text-slate-900 whitespace-nowrap"
                  >
                    <span>{gpaDisplay}</span>
                    {typeof student.cumulativeGpa === 'number' && (
                      <span className="text-sm font-bold text-slate-700">
                        {computeGpaLetterGrade(student.cumulativeGpa, academicParams).code}
                      </span>
                    )}
                  </span>
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                  {isAr
                    ? `الحد الأدنى للتخرج ${formatNumberEn(student.minGraduationGpa)}%`
                    : `Grad min ${formatNumberEn(student.minGraduationGpa)}%`}
                </div>
              </div>

              <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الوحدات المنجزة' : 'Earned Credits'}
                </div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatNumberEn(student.earnedCredits)} / {formatNumberEn(student.requiredCredits)}
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                  {isAr
                    ? `نجاح المقرر ${formatNumberEn(student.minCoursePassGrade)}%`
                    : `Course pass ${formatNumberEn(student.minCoursePassGrade)}%`}
                </div>
              </div>

              <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'رصيد الإعادة المتبقي' : 'Retake Credits'}
                </div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatNumberEn(retakeRemaining)} / {formatNumberEn(student.maxRetakeCreditsCap)}
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                  {isAr
                    ? `مستخدم ${formatNumberEn(student.retakenCreditsUsed)} وحدة`
                    : `${formatNumberEn(student.retakenCreditsUsed)} used`}
                </div>
              </div>

              <div className="print-kpi-card rounded-md border border-slate-300 bg-white p-2.5">
                <div className="text-[10px] font-medium text-slate-500">
                  {isAr ? 'الإنذارات وإيقاف القيد' : 'Warnings & Suspensions'}
                </div>
                <div className="mt-1 text-base font-bold font-mono tabular-nums text-slate-900">
                  {formatNumberEn(student.academicWarningsCount)} / 3
                </div>
                <div className="text-[10px] font-mono tabular-nums text-slate-500">
                  {isAr
                    ? `إيقاف ${formatNumberEn(student.usedSuspensionTerms)}/${formatNumberEn(
                        student.maxSuspensionTerms
                      )}`
                    : `Susp. ${formatNumberEn(student.usedSuspensionTerms)}/${formatNumberEn(
                        student.maxSuspensionTerms
                      )}`}
                </div>
                </div>
              </section>
              )}

              {/* Coursework & Grades Table */}
              {show('coursework') && (
                <section className="space-y-1.5">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-slate-900">
                  {isAr
                    ? `سجل المقررات الدراسية والنتائج (${formatNumberEn(orderedEnrollments.length)})`
                    : `Academic Coursework & Grades (${formatNumberEn(orderedEnrollments.length)})`}
                </h3>
                {remedialRows.length > 0 && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-500">
                    {isAr
                      ? `تخصص: ${formatNumberEn(coreRows.length)} · استدراكي: ${formatNumberEn(
                          remedialRows.length
                        )}`
                      : `Core: ${formatNumberEn(coreRows.length)} · Remedial: ${formatNumberEn(
                          remedialRows.length
                        )}`}
                  </span>
                )}
              </div>

              <table className="print-table w-full text-xs border border-slate-400 border-collapse">
                <thead>
                  <tr className="border-b border-slate-400 bg-slate-100 text-slate-900">
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                      {isAr ? 'المقرر' : 'Course'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                      {isAr ? 'الفصل / المحاولة' : 'Term / Att.'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                      {isAr ? 'الغياب' : 'Abs.'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                      {isAr ? 'أعمال' : 'Mid'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                      {isAr ? 'نشاط' : 'Act'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                      {isAr ? 'نهائي' : 'Final'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-end">
                      {isAr ? 'المجموع' : 'Total'}
                    </th>
                    <th scope="col" className="border-e border-slate-300 py-1.5 px-2 text-start">
                      {isAr ? 'التقدير' : 'Grade'}
                    </th>
                    <th scope="col" className="py-1.5 px-2 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-300">
                  {orderedEnrollments.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-3 px-3 text-center text-[11px] text-slate-500">
                        {isAr
                          ? 'لا توجد مقررات دراسية مسجلة لهذا الطالب.'
                          : 'No course enrollments recorded for this student.'}
                      </td>
                    </tr>
                  ) : (
                    orderedEnrollments.map((row) => (
                      <tr key={row.gradeId}>
                        <td className="border-e border-slate-300 py-1.5 px-2">
                          <div className="font-medium text-slate-900">
                            <span className="font-mono text-slate-600 me-1.5">
                              {toEnglishDigits(row.courseCode)}
                            </span>
                            {isAr ? row.courseTitleAr : row.courseTitleEn}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                            {formatNumberEn(row.credits)} {isAr ? 'وحدات' : 'cr.'}
                            {row.isRemedial ? (isAr ? ' · استدراكي' : ' · Remedial') : ''}
                            {row.isRetakeForImprovement ? (isAr ? ' · إعادة' : ' · Retake') : ''}
                          </div>
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 font-mono tabular-nums text-[10px]">
                          {toEnglishDigits(row.termCode)} · #{formatNumberEn(row.attemptNumber)}
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums">
                          {formatNumberEn(row.absencePercentage, {
                            minimumFractionDigits: 1,
                            maximumFractionDigits: 1,
                          })}
                          %
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums">
                          {row.midtermScore === 'MASKED_FINANCIAL_HOLD'
                            ? '***'
                            : formatNumberEn(row.midtermScore)}
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums">
                          {row.researchActivity === 'MASKED_FINANCIAL_HOLD'
                            ? '***'
                            : formatNumberEn(row.researchActivity)}
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums">
                          {row.finalExamScore === 'MASKED_FINANCIAL_HOLD'
                            ? '***'
                            : formatNumberEn(row.finalExamScore)}
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2 text-end font-mono tabular-nums font-semibold">
                          {row.totalScore === 'MASKED_FINANCIAL_HOLD'
                            ? isAr
                              ? 'محجوب'
                              : 'MASKED'
                            : formatNumberEn(row.totalScore)}
                        </td>
                        <td className="border-e border-slate-300 py-1.5 px-2">
                          <span className="font-mono font-bold text-slate-900 me-1.5">
                            {row.letterGrade ||
                              computeLetterGrade({
                                totalScore: row.totalScore,
                                isPassed: row.isPassed,
                                isRemedial: row.isRemedial,
                                isBarredFromExam: row.isBarredFromExam,
                                status: row.status,
                                thresholds: academicParams,
                              }).code}
                          </span>
                          <span>· {isAr ? row.gradeLabelAr : row.gradeLabelEn}</span>
                          {row.isBarredFromExam && (
                            <span className="block text-[10px] font-semibold text-red-700">
                              {isAr ? 'محروم (غياب)' : 'Barred'}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 text-[10px]">
                          {isAr
                            ? GRADE_STATUS_LABELS[row.status]?.ar || row.status
                            : GRADE_STATUS_LABELS[row.status]?.en || row.status}
                        </td>
                      </tr>
                    ))
                  )}
                  </tbody>
                </table>
              </section>
              )}

              {/* Thesis, Supervision & Viva Defense Summary */}
              {show('thesis') && (
                <section className="print-avoid-break rounded-md border border-slate-400 p-3 space-y-2 text-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                <h3 className="font-bold text-slate-900">
                  {isAr
                    ? 'بيانات الأطروحة والإشراف العلمي والمناقشة (الفايفا)'
                    : 'Thesis, Academic Supervision & Viva Defense'}
                </h3>
                {thesis?.decreeRef && (
                  <span className="font-mono tabular-nums text-[10px] text-slate-600">
                    {toEnglishDigits(thesis.decreeRef)}
                  </span>
                )}
              </div>

              {!thesis ? (
                <p className="text-[11px] text-slate-600">
                  {isAr
                    ? 'لا توجد أطروحة علمية أو خطة بحثية مسجلة لهذا الطالب حتى تاريخه.'
                    : 'No thesis proposal or research supervision record registered for this student to date.'}
                </p>
              ) : (
                <div className="space-y-2">
                  <div>
                    <span className="text-[10px] font-medium text-slate-500">
                      {isAr ? 'عنوان الأطروحة: ' : 'Thesis Title: '}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {isAr ? thesis.titleAr : thesis.titleEn}
                    </span>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-[11px] border-t border-slate-200 pt-2">
                    <div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? 'اعتماد المقترح' : 'Proposal Approved'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-slate-900">
                        {formatDateEn(thesis.proposalApprovedAt, isAr)}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? 'نسبة الاستلال العلمي' : 'Plagiarism Check'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-slate-900">
                        {thesis.plagiarismPct !== null
                          ? `${formatNumberEn(thesis.plagiarismPct)}%`
                          : '—'}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? 'موعد ومقر المناقشة' : 'Viva Date & Venue'}
                      </div>
                      <div className="font-mono tabular-nums font-medium text-slate-900">
                        {formatDateEn(thesis.defenseDate, isAr)}
                        {thesis.defenseVenue ? ` · ${toEnglishDigits(thesis.defenseVenue)}` : ''}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] text-slate-500">
                        {isAr ? 'حكم المناقشة' : 'Defense Verdict'}
                      </div>
                      <div className="font-medium text-slate-900">
                        {thesis.verdict
                          ? isAr
                            ? VERDICT_LABELS[thesis.verdict]?.ar || thesis.verdict
                            : VERDICT_LABELS[thesis.verdict]?.en || thesis.verdict
                          : thesis.isReadyForDefense
                            ? isAr
                              ? 'جاهز للمناقشة'
                              : 'Ready for Viva'
                            : isAr
                              ? 'قيد الإعداد'
                              : 'In Progress'}
                      </div>
                    </div>
                  </div>

                  {student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                    <div className="border-t border-slate-200 pt-2 text-[11px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <span className="text-[10px] font-medium text-slate-500">
                          {isAr ? 'تقييم منتصف المدة للماجستير: ' : "Master's Mid-Term Eval: "}
                        </span>
                        <span className="font-semibold">
                          {isAr
                            ? MASTERS_MIDTERM_EVAL_LABELS[thesis.midtermEvalStatus ?? 'PENDING']?.ar
                            : MASTERS_MIDTERM_EVAL_LABELS[thesis.midtermEvalStatus ?? 'PENDING']?.en}
                          {typeof thesis.midtermEvalScore === 'number'
                            ? ` (${formatNumberEn(thesis.midtermEvalScore)}%)`
                            : ''}
                        </span>
                      </span>
                      {(thesis.midtermEvalDate || thesis.midtermEvalDecreeRef) && (
                        <span className="font-mono text-[10px] text-slate-500">
                          {thesis.midtermEvalDate ? formatDateEn(thesis.midtermEvalDate, isAr) : ''}
                          {thesis.midtermEvalDecreeRef ? ` · ${thesis.midtermEvalDecreeRef}` : ''}
                        </span>
                      )}
                    </div>
                  )}

                  {thesis.supervisors.length > 0 && (
                    <div className="border-t border-slate-200 pt-2">
                      <span className="text-[10px] font-medium text-slate-500">
                        {isAr ? 'هيئة الإشراف: ' : 'Supervisors: '}
                      </span>
                      <span className="text-[11px] text-slate-800">
                        {thesis.supervisors
                          .map((sp) => {
                            const rank = isAr ? sp.academicRankAr : sp.academicRankEn;
                            const name = isAr ? sp.nameAr : sp.nameEn;
                            const role =
                              sp.roleType === 'PRIMARY'
                                ? isAr
                                  ? 'مشرف رئيس'
                                  : 'Primary'
                                : isAr
                                  ? 'مشرف مساعد'
                                  : 'Co-Supervisor';
                            return `${rank ? `${rank} ` : ''}${name} (${role})`;
                          })
                          .join(' · ')}
                      </span>
                    </div>
                  )}

                  {thesis.defenseCommittee.length > 0 && (
                    <div>
                      <span className="text-[10px] font-medium text-slate-500">
                        {isAr ? 'لجنة المناقشة والحكم: ' : 'Defense Committee: '}
                      </span>
                      <span className="text-[11px] text-slate-800">
                        {thesis.defenseCommittee
                          .map((m) => {
                            const roleTxt = isAr
                              ? COMMITTEE_ROLE_LABELS[m.roleLabel]?.ar || m.roleLabel
                              : COMMITTEE_ROLE_LABELS[m.roleLabel]?.en || m.roleLabel;
                            return `${isAr ? m.memberNameAr : m.memberNameEn} (${roleTxt})`;
                          })
                          .join(' · ')}
                      </span>
                    </div>
                  )}

                  {(thesis.periodicReports.length > 0 || thesis.revisionsCompletedAt) && (
                    <div className="flex flex-wrap items-center gap-4 text-[10px] font-mono tabular-nums text-slate-600">
                      {thesis.periodicReports.length > 0 && (
                        <span>
                          {isAr
                            ? `التقارير الدورية: ${formatNumberEn(
                                thesis.periodicReports.length
                              )} (أحدث نسبة إنجاز ${formatNumberEn(
                                thesis.periodicReports[0].completionPct
                              )}%)`
                            : `Periodic Reports: ${formatNumberEn(
                                thesis.periodicReports.length
                              )} (Latest completion ${formatNumberEn(
                                thesis.periodicReports[0].completionPct
                              )}%)`}
                        </span>
                      )}
                      {thesis.revisionsCompletedAt && (
                        <span>
                          {isAr
                            ? `اعتماد التعديلات: ${formatDateEn(thesis.revisionsCompletedAt, true)}`
                            : `Revisions Certified: ${formatDateEn(
                                thesis.revisionsCompletedAt,
                                false
                              )}`}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                )}
              </section>
              )}

              {/* Recent Lifecycle Transitions */}
              {show('transitions') && recentTransitions.length > 0 && (
                <section className="print-avoid-break space-y-1.5">
                <h3 className="text-xs font-bold text-slate-900">
                  {isAr
                    ? `أحدث التحولات اللائحية (${formatNumberEn(recentTransitions.length)})`
                    : `Recent Lifecycle Transitions (${formatNumberEn(recentTransitions.length)})`}
                </h3>
                <table className="print-table w-full text-[11px] border border-slate-400 border-collapse">
                  <thead>
                    <tr className="border-b border-slate-400 bg-slate-100 text-slate-900">
                      <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                        {isAr ? 'من حالة' : 'From'}
                      </th>
                      <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                        {isAr ? 'إلى حالة' : 'To'}
                      </th>
                      <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                        {isAr ? 'القرار / المرجع' : 'Decree Ref'}
                      </th>
                      <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                        {isAr ? 'المسؤول' : 'Actor'}
                      </th>
                      <th scope="col" className="py-1 px-2 text-end">{isAr ? 'التاريخ' : 'Date'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300">
                    {recentTransitions.map((tr) => (
                      <tr key={tr.id}>
                        <td className="border-e border-slate-300 py-1 px-2">
                          {isAr
                            ? LIFECYCLE_LABELS[tr.fromState]?.ar || tr.fromState
                            : LIFECYCLE_LABELS[tr.fromState]?.en || tr.fromState}
                        </td>
                        <td className="border-e border-slate-300 py-1 px-2 font-medium text-slate-900">
                          {isAr
                            ? LIFECYCLE_LABELS[tr.toState]?.ar || tr.toState
                            : LIFECYCLE_LABELS[tr.toState]?.en || tr.toState}
                        </td>
                        <td className="border-e border-slate-300 py-1 px-2 font-mono tabular-nums">
                          {tr.decreeRef ? toEnglishDigits(tr.decreeRef) : '—'}
                        </td>
                        <td className="border-e border-slate-300 py-1 px-2">
                          {isAr ? tr.actorNameAr : tr.actorNameEn}
                        </td>
                        <td className="py-1 px-2 text-end font-mono tabular-nums">
                          {formatDateEn(tr.createdAt, isAr)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  </table>
                </section>
              )}

              {/* Archival Sign-off Footer */}
              {show('signoff') && (
                <footer className="print-archival-footer flex items-center justify-between gap-4 border-t border-slate-300 pt-2.5 text-[10px] text-slate-600">
                  <span>
                    {isAr
                      ? `صادر بواسطة: ${actorName} (${actorRoleLabel})`
                      : `Exported by: ${actorName} (${actorRoleLabel})`}
                  </span>
                  <span className="font-mono tabular-nums">
                    {batchDocumentId ? `${batchDocumentId} · ` : ''}
                    {formattedGeneratedDate}
                  </span>
                  <span>
                    {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                  </span>
                </footer>
              )}

              {/* Page Number Footer (preview; @page handles multi-page numbering in @media print) */}
              {show('pageNumbers') && (
                <div className="screen-only-in-print flex items-center justify-center border-t border-slate-200 pt-2.5 text-[11px] font-mono tabular-nums text-slate-600">
                  {isAr
                    ? `صفحة ${formatNumberEn(idx + 1)} من ${formatNumberEn(profiles.length)}`
                    : `Page ${formatNumberEn(idx + 1)} of ${formatNumberEn(profiles.length)}`}
                </div>
              )}
            </article>
          </React.Fragment>
        );
      })}
    </div>
  );
};
