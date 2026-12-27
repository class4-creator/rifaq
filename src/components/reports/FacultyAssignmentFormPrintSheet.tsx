import React from 'react';
import { DEGREE_TRACK_LABELS, LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  FacultyAdminDutyItem,
  FacultyAssignmentCourseLine,
  FacultyAssignmentFormCode,
  FacultyAssignmentSignatories,
  FacultyCapacityType,
  FacultyPerformanceSummary,
  FacultyThesisSupervisionItem,
  VisualIdentityConfig,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type AssignmentPrintSectionId =
  | 'letterhead'
  | 'basicData'
  | 'coursesTable'
  | 'bankingIdentity'
  | 'adminSupervision'
  | 'approvals'
  | 'verificationFooter'
  | 'pageNumbers';

export const DEFAULT_ASSIGNMENT_PRINT_SECTIONS: Record<AssignmentPrintSectionId, boolean> = {
  letterhead: true,
  basicData: true,
  coursesTable: true,
  bankingIdentity: true,
  adminSupervision: true,
  approvals: true,
  verificationFooter: true,
  pageNumbers: true,
};

export interface FacultyAssignmentSheetData {
  formCode: FacultyAssignmentFormCode;
  serialNo: string;
  status: 'DRAFT' | 'ISSUED';
  termCode: string;
  capacity: FacultyCapacityType;
  collegeNameAr: string;
  collegeNameEn: string;
  departmentNameAr: string;
  departmentNameEn: string;
  facultyNameAr: string;
  facultyNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  originalWorkplaceAr: string;
  originalWorkplaceEn: string;
  nationalId: string;
  academicCode: string;
  bankName: string;
  bankBranch: string;
  bankAccountNo: string;
  courses: FacultyAssignmentCourseLine[];
  totalSemesterHours: number;
  adminDuties: FacultyAdminDutyItem[];
  supervisedTheses: FacultyThesisSupervisionItem[];
  signatories: FacultyAssignmentSignatories;
  decreeRef?: string | null;
  notes?: string | null;
  verificationHash?: string | null;
  verifyUrl?: string | null;
  qrDataUrl?: string | null;
  issuedAt?: string | null;
}

interface FacultyAssignmentFormPrintSheetProps {
  data: FacultyAssignmentSheetData;
  performanceSummary?: FacultyPerformanceSummary | null;
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  includedSections?: Partial<Record<AssignmentPrintSectionId, boolean>>;
  previewMode?: boolean;
}

export function getCapacityLabel(capacity: FacultyCapacityType, isAr: boolean): string {
  switch (capacity) {
    case 'COLLABORATING':
      return isAr ? 'عضو هيئة تدريس متعاون' : 'Collaborating Faculty Member';
    case 'VISITING':
      return isAr ? 'عضو هيئة تدريس زائر' : 'Visiting Faculty Member';
    case 'PERMANENT':
    default:
      return isAr ? 'عضو هيئة تدريس قار' : 'Permanent Faculty Member';
  }
}

export const FacultyAssignmentFormPrintSheet: React.FC<FacultyAssignmentFormPrintSheetProps> = ({
  data,
  performanceSummary,
  isAr,
  visualIdentity,
  includedSections,
  previewMode = false,
}) => {
  const show = (key: AssignmentPrintSectionId) => includedSections?.[key] !== false;
  const totalHours = data.courses.reduce(
    (sum, line) => sum + Number(line.creditHours || 0) * Number(line.lecturesCount || 0),
    0
  );

  const wrapperClass = previewMode
    ? 'relative overflow-hidden text-slate-900 space-y-3 bg-white'
    : 'batch-print-only print-only-sheet relative overflow-hidden text-slate-900 space-y-3 bg-white';

  const formattedIssuedAt = data.issuedAt
    ? formatDateTimeEn(data.issuedAt, isAr, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const isShm303 = data.formCode === 'SH_M_303';

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className={wrapperClass}>
      <DynamicPrintWatermark
        identity={visualIdentity}
        status={data.status === 'DRAFT' ? 'DRAFT' : 'OFFICIAL'}
        serialNo={data.serialNo}
        referenceNo={data.academicCode || data.termCode}
        verificationHash={data.verificationHash}
        issuedAt={data.issuedAt}
        isAr={isAr}
        fixedInPrint={!previewMode}
      />
      {/* Top 3-column Header matching Official Template ش.م (303) معدل */}
      {show('letterhead') && (
        <div className="print-avoid-break space-y-2.5">
          <div className="grid grid-cols-12 items-stretch gap-2">
            {/* Institution Crest */}
            <div className="col-span-3 flex flex-col items-center justify-center p-1">
              <BrandMark identity={visualIdentity} size={58} doubleSealRing />
              <span className="mt-1 text-[10px] font-semibold text-slate-700 text-center leading-tight">
                {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
              </span>
            </div>

            {/* Central Institutional Banner */}
            <div className="col-span-6 flex items-center justify-center border-2 border-slate-900 bg-white px-3 py-2 text-center">
              <div>
                <div className="text-[11px] font-medium text-slate-600">
                  {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
                </div>
                <div
                  className="text-base font-bold leading-snug mt-0.5"
                  style={{ color: '#0f172a' }}
                >
                  {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                </div>
                <div className="text-[11px] font-semibold text-slate-700">
                  {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                </div>
              </div>
            </div>

            {/* Corner Rose-Tinted Form Box */}
            <div className="col-span-3 flex flex-col items-center justify-center border-2 border-slate-900 bg-rose-100/80 px-2 py-2 text-center">
              {isShm303 ? (
                <>
                  <div className="text-xs font-bold text-slate-900 leading-snug">
                    {isAr ? 'نموذج' : 'Form'}
                  </div>
                  <div className="text-sm font-extrabold text-slate-900 leading-snug">
                    {isAr ? 'ش.م (303)' : 'SH.M (303)'}
                  </div>
                  <div className="text-xs font-bold text-slate-900 leading-snug">
                    {isAr ? 'معدل' : 'Revised'}
                  </div>
                </>
              ) : (
                <>
                  <div className="text-xs font-bold text-slate-900 leading-snug">
                    {isAr ? 'نموذج التكليف' : 'Assignment'}
                  </div>
                  <div className="text-sm font-extrabold text-slate-900 leading-snug">
                    {isAr ? 'الفصلي الشامل' : 'Comprehensive'}
                  </div>
                  <div className="text-[10px] font-mono tabular-nums text-slate-700 mt-0.5">
                    {isAr ? 'القرار 501' : 'Decree 501'}
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Double-bordered Document Title Banner */}
          <div className="mx-auto max-w-[92%] border-2 border-slate-900 p-0.5 bg-white">
            <div className="border border-slate-900 bg-orange-50/70 px-4 py-1.5 text-center">
              <h2 className="text-sm font-bold text-slate-900">
                {isShm303
                  ? isAr
                    ? 'نموذج إحالة مقابل ساعات تدريس التعاون لأعضاء هيئة التدريس'
                    : 'Referral Form for Collaborating Faculty Teaching Hours Remuneration'
                  : isAr
                    ? 'نموذج التكليف الفصلي الشامل للأعباء التدريسية والإشرافية والإدارية'
                    : 'Comprehensive Semester Teaching, Supervision & Administrative Assignment Form'}
              </h2>
            </div>
          </div>
        </div>
      )}

      {/* Basic Profile Grid matching image_e038d78f.png */}
      {show('basicData') && (
        <div className="print-avoid-break">
          <table className="w-full border-collapse border-2 border-slate-900 text-xs">
            <thead>
              <tr>
                <th
                  colSpan={4}
                  className="border border-slate-900 bg-white py-1.5 px-3 text-center text-sm font-bold text-slate-900"
                >
                  {isAr ? 'البيانات الأساسية' : 'Basic Information'}
                </th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="w-[18%] border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الفصل الدراسي' : 'Academic Term'}
                </td>
                <td className="w-[36%] border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center tabular-nums">
                  {data.termCode || '—'}
                </td>
                <td className="w-[16%] border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الصفة' : 'Capacity'}
                </td>
                <td className="w-[30%] border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {getCapacityLabel(data.capacity, isAr)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الكلية / المدرسة' : 'College / School'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {isAr ? data.collegeNameAr : data.collegeNameEn}
                </td>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'القسم العلمي' : 'Department'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {isAr ? data.departmentNameAr : data.departmentNameEn}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الاسم' : 'Full Name'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? data.facultyNameAr : data.facultyNameEn}
                </td>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الدرجة العلمية' : 'Academic Rank'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {isAr ? data.academicRankAr : data.academicRankEn}
                </td>
              </tr>
              <tr>
                <td
                  colSpan={2}
                  className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center"
                >
                  {isAr
                    ? 'جهة العمل الأصلية لعضو هيئة التدريس'
                    : 'Original Workplace / Affiliation'}
                </td>
                <td
                  colSpan={2}
                  className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center"
                >
                  {(isAr ? data.originalWorkplaceAr : data.originalWorkplaceEn) || '—'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Assigned Graduate Courses Table */}
      {show('coursesTable') && (
        <div className="print-avoid-break">
          <table className="print-table w-full border-collapse border-2 border-slate-900 text-xs">
            <thead>
              <tr>
                <th
                  colSpan={7}
                  className="border border-slate-900 bg-orange-100/70 py-1.5 px-3 text-center text-xs font-bold text-slate-900"
                >
                  {isAr
                    ? 'المقررات المكلف بتدريسها ببرنامج الماجستير والدكتوراه'
                    : "Assigned Courses (Master's & PhD Graduate Programs)"}
                </th>
              </tr>
              <tr className="bg-slate-200/80 text-slate-900">
                <th className="w-[6%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'ت' : '#'}
                </th>
                <th className="w-[34%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'اسم المقرر الدراسي' : 'Course Title'}
                </th>
                <th className="w-[14%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'رمز المقرر' : 'Course Code'}
                </th>
                <th className="w-[14%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'مستوى المقرر' : 'Degree Level'}
                </th>
                <th className="w-[10%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'عدد الساعات' : 'Credit Hours'}
                </th>
                <th className="w-[11%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'عدد المحاضرات' : 'Lectures'}
                </th>
                <th className="w-[11%] border border-slate-900 px-2 py-1.5 text-center font-bold">
                  {isAr ? 'مجموع الساعات' : 'Total Hours'}
                </th>
              </tr>
            </thead>
            <tbody>
              {data.courses.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="border border-slate-900 px-3 py-3 text-center text-slate-500"
                  >
                    {isAr ? 'لا توجد مقررات مدرجة حالياً.' : 'No assigned courses listed.'}
                  </td>
                </tr>
              ) : (
                data.courses.map((line, idx) => {
                  const lineTotal =
                    Number(line.creditHours || 0) * Number(line.lecturesCount || 0);
                  return (
                    <tr key={`${line.code}-${idx}`} className="bg-white">
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-mono tabular-nums font-bold">
                        {formatNumberEn(idx + 1)}
                      </td>
                      <td className="border border-slate-900 px-2.5 py-1.5 text-center font-semibold">
                        {isAr ? line.titleAr : line.titleEn}
                      </td>
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-mono font-bold tabular-nums">
                        {line.code}
                      </td>
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-medium">
                        {isAr ? line.levelAr : line.levelEn}
                      </td>
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-mono tabular-nums font-bold">
                        {formatNumberEn(line.creditHours)}
                      </td>
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-mono tabular-nums font-bold">
                        {formatNumberEn(line.lecturesCount)}
                      </td>
                      <td className="border border-slate-900 px-2 py-1.5 text-center font-mono tabular-nums font-bold">
                        {formatNumberEn(lineTotal)}
                      </td>
                    </tr>
                  );
                })
              )}
              <tr className="bg-slate-50 font-bold">
                <td
                  colSpan={6}
                  className="border border-slate-900 px-3 py-2 text-center text-sm font-bold text-slate-900"
                >
                  {isAr ? 'مجموع ساعات المحاضرات بالفصل' : 'Total Semester Lecture Hours'}
                </td>
                <td className="border border-slate-900 px-2 py-2 text-center font-mono tabular-nums text-sm font-extrabold text-slate-900">
                  {formatNumberEn(totalHours)}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Identity & Banking Grid */}
      {show('bankingIdentity') && (
        <div className="print-avoid-break">
          <table className="w-full border-collapse border-2 border-slate-900 text-xs">
            <tbody>
              <tr>
                <td className="w-[18%] border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الرقم الوطني' : 'National ID'}
                </td>
                <td className="w-[32%] border border-slate-900 bg-white px-2.5 py-1.5 font-mono font-bold tabular-nums text-slate-900 text-center">
                  {data.nationalId || '—'}
                </td>
                <td className="w-[18%] border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الرقم الأكاديمي' : 'Academic Code'}
                </td>
                <td className="w-[32%] border border-slate-900 bg-white px-2.5 py-1.5 font-mono font-bold tabular-nums text-slate-900 text-center">
                  {data.academicCode || '—'}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'اسم المصرف' : 'Bank Name'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {data.bankName || '—'}
                </td>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'الفرع' : 'Bank Branch'}
                </td>
                <td className="border border-slate-900 bg-white px-2.5 py-1.5 font-semibold text-slate-900 text-center">
                  {data.bankBranch || '—'}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-900 bg-slate-200/80 px-2.5 py-1.5 font-bold text-slate-900 text-center">
                  {isAr ? 'رقم الحساب ( 15 رقم )' : 'Account Number (15 Digits)'}
                </td>
                <td
                  colSpan={3}
                  className="border border-slate-900 bg-white px-2.5 py-1.5 font-mono font-bold tabular-nums text-sm text-slate-900 text-center tracking-wide"
                >
                  {data.bankAccountNo || '—'}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      {/* Comprehensive Assignment Extra Section (Administrative Duties + Supervision + Rate) */}
      {!isShm303 && show('adminSupervision') && (
        <div className="print-avoid-break space-y-2.5">
          {performanceSummary && (
            <div className="border-2 border-slate-900 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                <span className="font-bold text-slate-700">
                  {isAr ? 'معدل الأداء الأكاديمي الفصلي:' : 'Composite Performance Rate:'}{' '}
                </span>
                <strong className="font-mono tabular-nums text-slate-900">
                  {formatNumberEn(performanceSummary.performanceRate.overallScorePct, {
                    minimumFractionDigits: 1,
                    maximumFractionDigits: 1,
                  })}
                  % (
                  {isAr
                    ? performanceSummary.performanceRate.ratingLabelAr
                    : performanceSummary.performanceRate.ratingLabelEn}
                  )
                </strong>
              </div>
              <div className="font-mono tabular-nums text-slate-700">
                {isAr
                  ? `النصاب التدريسي الفعلي: ${formatNumberEn(performanceSummary.administrative.effectiveTeachingLoad)} / ${formatNumberEn(performanceSummary.teaching.maxCoursesPerLecturer)} · الإشراف النشط: ${formatNumberEn(performanceSummary.supervision.activeSupervisedCount)} / ${formatNumberEn(performanceSummary.supervision.maxConcurrentSupervisedStudents)}`
                  : `Effective Teaching Load: ${formatNumberEn(performanceSummary.administrative.effectiveTeachingLoad)} / ${formatNumberEn(performanceSummary.teaching.maxCoursesPerLecturer)} · Active Supervision: ${formatNumberEn(performanceSummary.supervision.activeSupervisedCount)} / ${formatNumberEn(performanceSummary.supervision.maxConcurrentSupervisedStudents)}`}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="border-2 border-slate-900">
              <div className="bg-orange-100/70 border-b border-slate-900 px-2.5 py-1 text-xs font-bold text-slate-900 text-center">
                {isAr
                  ? `التكليفات الإدارية والأكاديمية (${formatNumberEn(data.adminDuties.length)})`
                  : `Administrative Duties (${formatNumberEn(data.adminDuties.length)})`}
              </div>
              {data.adminDuties.length === 0 ? (
                <p className="p-2.5 text-[11px] text-slate-500 text-center">
                  {isAr ? 'لا توجد تكليفات إدارية مسجلة.' : 'No active administrative duties.'}
                </p>
              ) : (
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border-b border-slate-300 px-2 py-1 text-start">
                        {isAr ? 'التكليف' : 'Duty'}
                      </th>
                      <th className="border-b border-slate-300 px-2 py-1 text-center">
                        {isAr ? 'المعادل' : 'Equiv.'}
                      </th>
                      <th className="border-b border-slate-300 px-2 py-1 text-center">
                        {isAr ? 'القرار' : 'Decree'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.adminDuties.map((d) => (
                      <tr key={d.id} className="border-b border-slate-200 last:border-b-0">
                        <td className="px-2 py-1 font-medium">
                          {isAr ? d.titleAr : d.titleEn}
                        </td>
                        <td className="px-2 py-1 text-center font-mono tabular-nums">
                          {formatNumberEn(d.courseEquivalentLoad)}
                        </td>
                        <td className="px-2 py-1 text-center font-mono">{d.decreeRef}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div className="border-2 border-slate-900">
              <div className="bg-orange-100/70 border-b border-slate-900 px-2.5 py-1 text-xs font-bold text-slate-900 text-center">
                {isAr
                  ? `الرسائل العلمية قيد الإشراف (${formatNumberEn(data.supervisedTheses.length)})`
                  : `Supervised Theses (${formatNumberEn(data.supervisedTheses.length)})`}
              </div>
              {data.supervisedTheses.length === 0 ? (
                <p className="p-2.5 text-[11px] text-slate-500 text-center">
                  {isAr ? 'لا توجد رسائل مسندة.' : 'No supervised theses.'}
                </p>
              ) : (
                <table className="w-full border-collapse text-[11px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border-b border-slate-300 px-2 py-1 text-start">
                        {isAr ? 'الباحث' : 'Candidate'}
                      </th>
                      <th className="border-b border-slate-300 px-2 py-1 text-center">
                        {isAr ? 'الدرجة' : 'Track'}
                      </th>
                      <th className="border-b border-slate-300 px-2 py-1 text-center">
                        {isAr ? 'المرحلة' : 'Stage'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.supervisedTheses.slice(0, 6).map((th) => (
                      <tr key={th.thesisId} className="border-b border-slate-200 last:border-b-0">
                        <td className="px-2 py-1 font-medium">
                          {isAr ? th.studentNameAr : th.studentNameEn}
                        </td>
                        <td className="px-2 py-1 text-center">
                          {isAr
                            ? DEGREE_TRACK_LABELS[th.degreeTrack]?.ar
                            : DEGREE_TRACK_LABELS[th.degreeTrack]?.en}
                        </td>
                        <td className="px-2 py-1 text-center">
                          {isAr
                            ? LIFECYCLE_LABELS[th.currentState]?.ar
                            : LIFECYCLE_LABELS[th.currentState]?.en}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Notes / Decree reference when provided */}
      {(data.decreeRef || data.notes) && (
        <div className="print-avoid-break border border-slate-400 bg-slate-50 px-3 py-1.5 text-[11px] text-slate-700 flex flex-wrap justify-between gap-2">
          {data.decreeRef && (
            <span>
              <strong>{isAr ? 'رقم القرار / الإحالة:' : 'Decree / Ref:'}</strong>{' '}
              <span className="font-mono">{data.decreeRef}</span>
            </span>
          )}
          {data.notes && (
            <span>
              <strong>{isAr ? 'ملاحظات:' : 'Notes:'}</strong> {data.notes}
            </span>
          )}
        </div>
      )}

      {/* 2x2 Official Approvals Signature Grid matching image_e038d78f.png */}
      {show('approvals') && (
        <div className="print-signature-block print-avoid-break border-2 border-slate-900">
          <div className="border-b-2 border-slate-900 bg-orange-100/70 py-1.5 text-center text-sm font-bold text-slate-900">
            {isAr ? 'اعــــتــــمــــــــــــاد' : 'Official Approvals & Endorsements'}
          </div>
          <div className="grid grid-cols-2 border-b-2 border-slate-900">
            {/* Cell 1: Department Head */}
            <div className="border-e border-slate-900 p-3 space-y-2 text-xs">
              <div className="text-center font-bold text-slate-900 text-sm">
                {isAr ? 'رئيس القسم' : 'Head of Department'}
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'الاسم /' : 'Name:'}</span>
                <span className="font-semibold text-slate-900 border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]">
                  {data.signatories.deptHeadName || ''}
                </span>
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">
                  {isAr ? 'التوقيع /' : 'Signature:'}
                </span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'التاريخ /' : 'Date:'}</span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
            </div>

            {/* Cell 2: College Dean */}
            <div className="p-3 space-y-2 text-xs">
              <div className="text-center font-bold text-slate-900 text-sm">
                {isAr ? 'عميد الكلية / المدرسة' : 'College / School Dean'}
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'الاسم /' : 'Name:'}</span>
                <span className="font-semibold text-slate-900 border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]">
                  {data.signatories.deanName || ''}
                </span>
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">
                  {isAr ? 'التوقيع /' : 'Signature:'}
                </span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'التاريخ /' : 'Date:'}</span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2">
            {/* Cell 3: Faculty Affairs Director */}
            <div className="border-e border-slate-900 p-3 space-y-2 text-xs">
              <div className="text-center font-bold text-slate-900 text-sm">
                {isAr
                  ? 'مدير إدارة شؤون أعضاء هيئة التدريس'
                  : 'Director of Faculty Affairs'}
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'الاسم /' : 'Name:'}</span>
                <span className="font-semibold text-slate-900 border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]">
                  {data.signatories.facultyAffairsDirName || ''}
                </span>
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">
                  {isAr ? 'التوقيع /' : 'Signature:'}
                </span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'التاريخ /' : 'Date:'}</span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
            </div>

            {/* Cell 4: VP Academic Affairs */}
            <div className="p-3 space-y-2 text-xs">
              <div className="text-center font-bold text-slate-900 text-sm">
                {isAr
                  ? 'وكيل الجامعة للشؤون العلمية'
                  : 'Vice President for Academic Affairs'}
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'الاسم /' : 'Name:'}</span>
                <span className="font-semibold text-slate-900 border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]">
                  {data.signatories.vpAcademicName || ''}
                </span>
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">
                  {isAr ? 'التوقيع /' : 'Signature:'}
                </span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
              <div className="grid grid-cols-[72px_1fr] items-center gap-2">
                <span className="font-bold text-slate-800">{isAr ? 'التاريخ /' : 'Date:'}</span>
                <span className="border-b border-dotted border-slate-500 pb-0.5 min-h-[18px]" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Official QR & Registry Strip */}
      {show('verificationFooter') && (
        <div className="print-archival-footer print-avoid-break flex items-center justify-between gap-3 border border-slate-300 bg-slate-50/70 px-3 py-2 text-[10px] text-slate-600">
          <div className="space-y-0.5">
            <div className="font-semibold text-slate-800">
              {isAr
                ? `${visualIdentity.institutionNameAr} — ${visualIdentity.decreeBadgeAr}`
                : `${visualIdentity.institutionNameEn} — ${visualIdentity.decreeBadgeEn}`}
            </div>
            <div className="font-mono tabular-nums">
              {isAr ? 'الرقم المتسلسل:' : 'Serial No:'}{' '}
              <strong className="text-slate-900">{data.serialNo || 'DRAFT'}</strong> ·{' '}
              {isAr ? 'الحالة:' : 'Status:'}{' '}
              <strong className="text-slate-900">
                {data.status === 'ISSUED'
                  ? isAr
                    ? 'معتمد رسمياً (QR + HMAC-SHA256)'
                    : 'Officially Issued (QR + HMAC-SHA256)'
                  : isAr
                    ? 'مسودة عمل غير مصدرة'
                    : 'Working Draft (Unissued)'}
              </strong>
              {formattedIssuedAt ? ` · ${formattedIssuedAt}` : ''}
            </div>
            {data.verificationHash && (
              <div className="font-mono text-[9px] text-slate-500 break-all">
                SHA-256: {data.verificationHash}
              </div>
            )}
          </div>
          {data.qrDataUrl && (
            <div className="shrink-0 flex flex-col items-center">
              <img
                src={data.qrDataUrl}
                alt={data.serialNo}
                className="w-16 h-16 border border-slate-300 bg-white p-0.5"
              />
              <span className="text-[8px] font-mono text-slate-500 mt-0.5">
                {isAr ? 'تحقق فوري' : 'Verify QR'}
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
