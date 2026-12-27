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
  DegreeTrack,
  GradeRow,
  LifecycleTransitionLog,
  StudentRecord,
  StudentRequestItem,
  ThesisRecord,
  VisualIdentityConfig,
} from '../../types/sis';
import { computeGpaLetterGrade, computeLetterGrade } from '../../utils/grades';
import { formatDateEn, formatDateTimeEn, formatNumberEn, toEnglishDigits } from '../../utils/numbers';
import { getDepartmentHeadSignatory, OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type StudentProfileSectionId =
  | 'letterhead'
  | 'identity'
  | 'kpis'
  | 'coreCourses'
  | 'remedialCourses'
  | 'thesis'
  | 'transitions'
  | 'requests'
  | 'notifications'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_STUDENT_PROFILE_SECTIONS: Record<StudentProfileSectionId, boolean> = {
  letterhead: true,
  identity: true,
  kpis: true,
  coreCourses: true,
  remedialCourses: true,
  thesis: true,
  transitions: true,
  requests: true,
  notifications: false,
  signoff: true,
  pageNumbers: true,
};

export interface StudentPortalNotificationItem {
  id: string;
  eventType: string;
  messagePreview: string;
  provider: string;
  status: string;
  createdAt: string;
}

interface StudentProfilePrintSheetProps {
  student: StudentRecord;
  enrollments: GradeRow[];
  thesis: ThesisRecord | null;
  transitions: LifecycleTransitionLog[];
  requests: StudentRequestItem[];
  notifications: StudentPortalNotificationItem[];
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  actorName: string;
  actorRoleLabel: string;
  generatedAtIso: string;
  includedSections?: Partial<Record<StudentProfileSectionId, boolean>>;
  previewMode?: boolean;
  academicParams?: AcademicParameters;
}

export const StudentProfilePrintSheet: React.FC<StudentProfilePrintSheetProps> = ({
  student,
  enrollments,
  thesis,
  transitions,
  requests,
  notifications,
  isAr,
  visualIdentity,
  actorName,
  actorRoleLabel,
  generatedAtIso,
  includedSections,
  previewMode = false,
  academicParams,
}) => {
  const show = (key: StudentProfileSectionId) => includedSections?.[key] !== false;

  const coreRows = enrollments.filter((e) => !e.isRemedial);
  const remedialRows = enrollments.filter((e) => e.isRemedial);
  const studentRequests = requests.filter((r) => r.studentId === student.id);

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
  const retakeRemaining = Math.max(0, student.maxRetakeCreditsCap - student.retakenCreditsUsed);
  const formattedGenerated = formatDateTimeEn(generatedAtIso, isAr, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const renderCourseTable = (rows: GradeRow[], emptyMsgAr: string, emptyMsgEn: string) => (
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
        {rows.length === 0 ? (
          <tr>
            <td colSpan={9} className="py-3 px-3 text-center text-[11px] text-slate-500">
              {isAr ? emptyMsgAr : emptyMsgEn}
            </td>
          </tr>
        ) : (
          rows.map((row) => (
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
  );

  return (
    <article
      dir={isAr ? 'rtl' : 'ltr'}
      className={
        previewMode
          ? 'relative overflow-hidden space-y-4 text-slate-900'
          : 'batch-print-only print-only-sheet relative overflow-hidden space-y-4 text-slate-900'
      }
    >
      <DynamicPrintWatermark
        identity={visualIdentity}
        status="CONFIDENTIAL"
        referenceNo={student.registrationNo}
        isAr={isAr}
        fixedInPrint={!previewMode}
      />
      {/* 1. Institutional A4 Letterhead */}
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
                : 'Graduate Student Academic Profile Report'}
            </p>
            <p className="font-mono tabular-nums text-[11px] text-slate-700">
              {toEnglishDigits(student.registrationNo)}
            </p>
            <p className="font-mono tabular-nums text-[10px] text-slate-500">
              {formattedGenerated}
            </p>
          </div>
        </header>
      )}

      {/* 2. Student Identification Strip */}
      {show('identity') && (
        <section className="print-profile-strip grid grid-cols-1 sm:grid-cols-3 gap-x-4 gap-y-2 rounded-md border border-slate-400 bg-slate-50 p-3 text-xs">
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

      {/* 3. Academic KPI Strip */}
      {show('kpis') && (
        <section className="print-kpi-grid grid grid-cols-2 sm:grid-cols-4 gap-2.5">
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
          <p className="col-span-full text-[10px] font-medium text-slate-700 border border-slate-300 bg-slate-50 rounded px-2.5 py-1.5 leading-relaxed">
            {isAr
              ? 'المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، ولا يمكن التلاعب به أو تعديله يدوياً.'
              : 'The Grade Point Average (GPA) is automatically calculated solely from the most recent official grades recorded for each course and is strictly protected against unauthorized manual adjustments or tampering.'}
          </p>
        </section>
      )}

      {/* 4. Core Courses */}
      {show('coreCourses') && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900">
              {isAr
                ? `مقررات التخصص الأساسية (${formatNumberEn(coreRows.length)})`
                : `Core Graduate Courses (${formatNumberEn(coreRows.length)})`}
            </h3>
            <span className="text-[10px] text-slate-500">
              {isAr ? 'محتسبة في المعدل التراكمي' : 'Included in GPA'}
            </span>
          </div>
          {renderCourseTable(
            coreRows,
            'لا توجد مقررات تخصص مسجلة لهذا الطالب.',
            'No core graduate courses recorded.'
          )}
        </section>
      )}

      {/* 5. Remedial Courses */}
      {show('remedialCourses') && (
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900">
              {isAr
                ? `المقررات الاستدراكية المؤهلة (${formatNumberEn(remedialRows.length)})`
                : `Qualifying Remedial Courses (${formatNumberEn(remedialRows.length)})`}
            </h3>
            <span className="text-[10px] text-slate-500">
              {isAr ? 'مستبعدة من المعدل (نجاح ≥ 65%)' : 'Excluded from GPA (Pass ≥ 65%)'}
            </span>
          </div>
          {renderCourseTable(
            remedialRows,
            'لا توجد مقررات استدراكية مسجلة.',
            'No remedial courses recorded.'
          )}
        </section>
      )}

      {/* 6. Thesis & Viva Defense */}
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
                : 'No thesis proposal or research supervision record registered to date.'}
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

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] border-t border-slate-200 pt-2">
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
                    {thesis.plagiarismPct !== null ? `${formatNumberEn(thesis.plagiarismPct)}%` : '—'}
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
                <div className="border-t border-slate-200 pt-2 text-[11px] text-slate-800">
                  <span className="text-[10px] font-medium text-slate-500">
                    {isAr ? 'هيئة الإشراف: ' : 'Supervisors: '}
                  </span>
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
                </div>
              )}

              {thesis.defenseCommittee.length > 0 && (
                <div className="text-[11px] text-slate-800">
                  <span className="text-[10px] font-medium text-slate-500">
                    {isAr ? 'لجنة المناقشة والحكم: ' : 'Defense Committee: '}
                  </span>
                  {thesis.defenseCommittee
                    .map((m) => {
                      const roleTxt = isAr
                        ? COMMITTEE_ROLE_LABELS[m.roleLabel]?.ar || m.roleLabel
                        : COMMITTEE_ROLE_LABELS[m.roleLabel]?.en || m.roleLabel;
                      return `${isAr ? m.memberNameAr : m.memberNameEn} (${roleTxt})`;
                    })
                    .join(' · ')}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 7. Lifecycle Transitions */}
      {show('transitions') && (
        <section className="print-avoid-break space-y-1.5">
          <h3 className="text-xs font-bold text-slate-900">
            {isAr
              ? `سجل التحولات اللائحية (${formatNumberEn(transitions.length)})`
              : `Lifecycle Transition History (${formatNumberEn(transitions.length)})`}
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
              {transitions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-2.5 px-3 text-center text-slate-500">
                    {isAr ? 'لا توجد تحولات لائحية مسجلة.' : 'No lifecycle transitions recorded.'}
                  </td>
                </tr>
              ) : (
                transitions.slice(0, 8).map((tr) => (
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
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 8. Electronic Requests History */}
      {show('requests') && (
        <section className="print-avoid-break space-y-1.5">
          <h3 className="text-xs font-bold text-slate-900">
            {isAr
              ? `سجل الطلبات الإلكترونية (${formatNumberEn(studentRequests.length)})`
              : `Electronic Requests History (${formatNumberEn(studentRequests.length)})`}
          </h3>
          <table className="print-table w-full text-[11px] border border-slate-400 border-collapse">
            <thead>
              <tr className="border-b border-slate-400 bg-slate-100 text-slate-900">
                <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                  {isAr ? 'نوع الطلب' : 'Request Type'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                  {isAr ? 'التفاصيل' : 'Details'}
                </th>
                <th scope="col" className="border-e border-slate-300 py-1 px-2 text-start">
                  {isAr ? 'الحالة' : 'Status'}
                </th>
                <th scope="col" className="py-1 px-2 text-end">{isAr ? 'التاريخ' : 'Submitted'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-300">
              {studentRequests.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-2.5 px-3 text-center text-slate-500">
                    {isAr ? 'لا توجد طلبات إلكترونية مسجلة.' : 'No electronic requests submitted.'}
                  </td>
                </tr>
              ) : (
                studentRequests.map((req) => (
                  <tr key={req.id}>
                    <td className="border-e border-slate-300 py-1 px-2 font-medium">
                      {req.requestType === 'COURSE_RETAKE'
                        ? isAr
                          ? 'إعادة مقرر'
                          : 'Course Retake'
                        : req.requestType === 'OBJECTIVE_REVIEW' || req.requestType === 'OBJECTIVE_GRADE_REVIEW'
                          ? isAr
                            ? 'مراجعة موضوعية'
                            : 'Objective Review'
                          : req.requestType === 'COURSE_WITHDRAWAL'
                            ? isAr
                              ? 'سحب مقرر'
                              : 'Course Withdrawal'
                            : isAr
                              ? 'إيقاف قيد'
                              : 'Semester Suspension'}
                    </td>
                    <td className="border-e border-slate-300 py-1 px-2">{req.details}</td>
                    <td className="border-e border-slate-300 py-1 px-2 font-medium">
                      {req.status === 'APPROVED'
                        ? isAr
                          ? 'معتمد'
                          : 'Approved'
                        : req.status === 'REJECTED'
                          ? isAr
                            ? 'مرفوض'
                            : 'Rejected'
                          : isAr
                            ? 'قيد المراجعة'
                            : 'Pending'}
                    </td>
                    <td className="py-1 px-2 text-end font-mono tabular-nums">
                      {formatDateEn(req.createdAt, isAr)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </section>
      )}

      {/* 9. Official Academic Notifications */}
      {show('notifications') && (
        <section className="print-avoid-break rounded-md border border-slate-400 p-3 space-y-2 text-xs">
          <h3 className="font-bold text-slate-900 border-b border-slate-200 pb-1.5">
            {isAr
              ? `الإشعارات والإنذارات الأكاديمية (${formatNumberEn(notifications.length)})`
              : `Academic Notifications & Notices (${formatNumberEn(notifications.length)})`}
          </h3>
          {notifications.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              {isAr ? 'لا توجد إشعارات مسجلة لهذا الطالب.' : 'No notifications issued for this student.'}
            </p>
          ) : (
            <div className="divide-y divide-slate-200">
              {notifications.slice(0, 6).map((n) => (
                <div key={n.id} className="print-notice-item py-1.5 space-y-0.5 text-[11px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono font-semibold text-slate-900">{n.eventType}</span>
                    <span className="font-mono tabular-nums text-[10px] text-slate-500">
                      {formatDateEn(n.createdAt, isAr)}
                    </span>
                  </div>
                  <p className="text-slate-700 leading-snug">{n.messagePreview}</p>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {/* 10. Archival Sign-off Footer */}
      {show('signoff') && (
        <footer className="print-avoid-break space-y-4 pt-2">
          <div className="print-signature-block grid grid-cols-3 gap-6 pt-5 text-[11px] text-center text-slate-800">
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'مسجل الدراسات العليا' : 'Graduate Registrar'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.gradRegistrar.nameAr : OFFICIAL_SIGNATORIES.gradRegistrar.nameEn}
              </div>
            </div>
            <div className="border-t border-slate-400 pt-2">
              {(() => {
                const deptHead = getDepartmentHeadSignatory(student.programNameAr || student.programNameEn || student.departmentNameAr);
                return (
                  <>
                    <div className="font-semibold">
                      {deptHead ? (isAr ? deptHead.titleAr : deptHead.titleEn) : isAr ? 'رئيس القسم العلمي' : 'Head of Department'}
                    </div>
                    <div className="text-[10px] text-slate-600 mt-0.5">
                      {deptHead ? (isAr ? deptHead.nameAr : deptHead.nameEn) : '—'}
                    </div>
                  </>
                );
              })()}
            </div>
            <div className="border-t border-slate-400 pt-2">
              <div className="font-semibold">{isAr ? 'مدير إدارة الدراسات العليا' : 'Director of Graduate Studies'}</div>
              <div className="text-[10px] text-slate-600 mt-0.5">
                {isAr ? OFFICIAL_SIGNATORIES.gradDirector.nameAr : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
              </div>
            </div>
          </div>

          <div className="print-archival-footer flex items-center justify-between gap-4 border-t border-slate-300 pt-2.5 text-[10px] text-slate-600">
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

      {/* 11. Page Number Footer (preview; @page handles multi-page numbering in @media print) */}
      {show('pageNumbers') && (
        <div className="screen-only-in-print flex items-center justify-center border-t border-slate-200 pt-2.5 text-[11px] font-mono tabular-nums text-slate-500">
          {isAr
            ? `صفحة ${formatNumberEn(1)} من ${formatNumberEn(1)}`
            : `Page ${formatNumberEn(1)} of ${formatNumberEn(1)}`}
        </div>
      )}
    </article>
  );
};
