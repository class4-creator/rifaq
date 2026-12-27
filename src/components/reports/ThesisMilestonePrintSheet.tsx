import React, { useState } from 'react';
import { Globe, Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { StudentThesisMilestonesResponse, ThesisMilestoneStatus } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { getDepartmentHeadSignatory } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface ThesisMilestonePrintSheetProps {
  data: StudentThesisMilestonesResponse;
  onClose: () => void;
}

const STATUS_LABELS: Record<ThesisMilestoneStatus, { ar: string; en: string }> = {
  NOT_STARTED: { ar: 'لم يُسلَّم بعد', en: 'Not Started' },
  SUBMITTED: { ar: 'قيد المراجعة', en: 'Pending Review' },
  NEEDS_REVISION: { ar: 'مطلوب تعديل', en: 'Needs Revision' },
  APPROVED: { ar: 'معتمد', en: 'Approved' },
  REJECTED: { ar: 'مرفوض', en: 'Rejected' },
};

export const ThesisMilestonePrintSheet: React.FC<ThesisMilestonePrintSheetProps> = ({
  data,
  onClose,
}) => {
  const { locale, publicData } = useAuth();
  const [sheetLang, setSheetLang] = useState<'ar-LY' | 'en-US'>(
    locale === 'en-US' ? 'en-US' : 'ar-LY'
  );
  const isAr = sheetLang === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;
  const thesis = data.thesis;

  if (!thesis) return null;

  const issuedAt = new Date().toISOString();
  const refCode = `THM-${thesis.id.slice(4, 12).toUpperCase()}-${issuedAt.slice(0, 10).replace(/-/g, '')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'معاينة طباعة تقرير مراحل الأطروحة' : 'Thesis Milestone Report Print Preview'}
      className="fixed inset-0 z-[60] bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-4xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        {/* Toolbar */}
        <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">
            {isAr
              ? 'تقرير تقدم مراحل الأطروحة البحثية (A4)'
              : 'Official Thesis Milestone Progress Report (A4)'}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSheetLang(isAr ? 'en-US' : 'ar-LY')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <Globe className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'English' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'طباعة / حفظ PDF' : 'Print / Save PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'إغلاق' : 'Close'}</span>
            </button>
          </div>
        </div>

        {/* Printable A4 Body */}
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="relative bg-white p-8 sm:p-10 text-slate-900 space-y-6 overflow-hidden print:p-6"
        >
          <DynamicPrintWatermark
            identity={identity}
            status="OFFICIAL"
            referenceNo={refCode}
            issuedAt={issuedAt}
            isAr={isAr}
            fixedInPrint
            forceVisible
          />

          {/* Official Institutional Header */}
          <header className="relative z-10 flex items-start justify-between gap-4 border-b-2 border-emerald-900 pb-4">
            <div className="flex items-center gap-3">
              <BrandMark size={48} identity={identity} />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {isAr ? identity.institutionNameAr : identity.institutionNameEn}
                </div>
                <div className="text-xs text-slate-600">
                  {isAr
                    ? 'إدارة الدراسات العليا والبحث العلمي — سجل متابعة الأطروحات'
                    : 'Graduate Studies & Research Directorate — Thesis Milestone Ledger'}
                </div>
                <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                  {isAr ? `المرجع: ${refCode}` : `Ref: ${refCode}`}
                </div>
              </div>
            </div>
            <div className="text-end text-[11px] text-slate-600 space-y-0.5">
              <div className="font-semibold text-emerald-900">
                {isAr ? 'وثيقة رسمية موثقة بعلامة مائية' : 'Official Watermarked Document'}
              </div>
              <div className="font-mono tabular-nums">{formatDateTimeEn(issuedAt)}</div>
            </div>
          </header>

          {/* Student & Thesis Metadata */}
          <section className="relative z-10 rounded-lg border border-slate-300 bg-slate-50/70 p-4 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <div className="text-slate-500">{isAr ? 'اسم الطالب الباحث' : 'Researcher Name'}</div>
              <div className="font-bold text-slate-900">
                {isAr ? thesis.studentNameAr : thesis.studentNameEn}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{isAr ? 'رقم القيد' : 'Registration No.'}</div>
              <div className="font-mono font-bold text-slate-900">{thesis.registrationNo}</div>
            </div>
            <div>
              <div className="text-slate-500">{isAr ? 'القسم / البرنامج' : 'Department / Program'}</div>
              <div className="font-semibold text-slate-900">
                {isAr
                  ? `${thesis.departmentNameAr} — ${thesis.programNameAr}`
                  : `${thesis.departmentNameEn} — ${thesis.programNameEn}`}
              </div>
            </div>
            <div>
              <div className="text-slate-500">{isAr ? 'المشرف العلمي الرئيسي' : 'Primary Supervisor'}</div>
              <div className="font-semibold text-slate-900">
                {isAr
                  ? thesis.primarySupervisorNameAr || 'غير محدد بعد'
                  : thesis.primarySupervisorNameEn || 'Not assigned'}
              </div>
            </div>
            <div className="sm:col-span-2 border-t border-slate-200 pt-2">
              <div className="text-slate-500">{isAr ? 'عنوان الأطروحة / الرسالة' : 'Thesis Title'}</div>
              <div className="font-bold text-slate-900 text-sm">
                {isAr ? thesis.titleAr : thesis.titleEn}
              </div>
            </div>
          </section>

          {/* Completion Summary Strip */}
          <section className="relative z-10 grid grid-cols-4 gap-3 text-center">
            <div className="rounded border border-slate-300 bg-white p-3">
              <div className="text-[11px] text-slate-500">{isAr ? 'نسبة الإنجاز' : 'Completion'}</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-900">
                {formatNumberEn(data.summary.completionPct)}%
              </div>
            </div>
            <div className="rounded border border-emerald-200 bg-emerald-50/50 p-3">
              <div className="text-[11px] text-emerald-800">{isAr ? 'المراحل المعتمدة' : 'Approved'}</div>
              <div className="text-lg font-bold font-mono tabular-nums text-emerald-900">
                {formatNumberEn(data.summary.approved)} / {formatNumberEn(data.summary.total)}
              </div>
            </div>
            <div className="rounded border border-sky-200 bg-sky-50/50 p-3">
              <div className="text-[11px] text-sky-800">{isAr ? 'قيد المراجعة' : 'Pending Review'}</div>
              <div className="text-lg font-bold font-mono tabular-nums text-sky-900">
                {formatNumberEn(data.summary.submitted)}
              </div>
            </div>
            <div className="rounded border border-amber-200 bg-amber-50/50 p-3">
              <div className="text-[11px] text-amber-800">{isAr ? 'مطلوب تعديل / متأخرة' : 'Revision / Overdue'}</div>
              <div className="text-lg font-bold font-mono tabular-nums text-amber-900">
                {formatNumberEn(data.summary.needsRevision)} / {formatNumberEn(data.summary.overdue)}
              </div>
            </div>
          </section>

          {/* Milestones Table */}
          <section className="relative z-10">
            <h2 className="text-xs font-bold text-slate-900 mb-2">
              {isAr ? 'جدول تتبع مراحل الأطروحة والموافقات العلمية' : 'Thesis Milestones & Academic Approval Log'}
            </h2>
            <table className="w-full text-[11px] border-collapse border border-slate-300">
              <thead>
                <tr className="bg-slate-100 text-slate-800">
                  <th className="border border-slate-300 px-2 py-2 text-center w-8">#</th>
                  <th className="border border-slate-300 px-2.5 py-2 text-start">
                    {isAr ? 'المرحلة البحثية' : 'Milestone Stage'}
                  </th>
                  <th className="border border-slate-300 px-2 py-2 text-center">
                    {isAr ? 'الحالة' : 'Status'}
                  </th>
                  <th className="border border-slate-300 px-2 py-2 text-center font-mono">
                    {isAr ? 'الاستحقاق / التسليم' : 'Due / Submitted'}
                  </th>
                  <th className="border border-slate-300 px-2 py-2 text-center font-mono">
                    {isAr ? 'الاستلال' : 'Similarity'}
                  </th>
                  <th className="border border-slate-300 px-2.5 py-2 text-start">
                    {isAr ? 'ملاحظات المراجع / الاعتماد' : 'Reviewer Remarks'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.milestones.map((m) => (
                  <tr key={m.id} className="align-top">
                    <td className="border border-slate-300 px-2 py-2 text-center font-mono font-semibold">
                      {m.stageOrder}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2">
                      <div className="font-semibold text-slate-900">{isAr ? m.titleAr : m.titleEn}</div>
                      {m.documentRef && (
                        <div className="font-mono text-[10px] text-slate-500 mt-0.5 break-all">
                          {m.documentRef}
                        </div>
                      )}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-center font-semibold">
                      {isAr ? STATUS_LABELS[m.status].ar : STATUS_LABELS[m.status].en}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-center font-mono tabular-nums">
                      <div>{m.dueDate || '—'}</div>
                      {m.submittedAt && (
                        <div className="text-[10px] text-slate-500">{m.submittedAt.slice(0, 10)}</div>
                      )}
                    </td>
                    <td className="border border-slate-300 px-2 py-2 text-center font-mono tabular-nums">
                      {m.declaredSimilarityPct !== null ? `${m.declaredSimilarityPct}%` : '—'}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-2 text-slate-700">
                      <div>{m.reviewerFeedback || '—'}</div>
                      {m.reviewedByNameAr && (
                        <div className="text-[10px] text-slate-500 mt-0.5">
                          {isAr ? m.reviewedByNameAr : m.reviewedByNameEn || m.reviewedByNameAr}
                          {m.reviewedAt ? ` · ${m.reviewedAt.slice(0, 10)}` : ''}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {/* Integrity Statement */}
          <section className="relative z-10 rounded border border-slate-300 bg-slate-50 px-4 py-2.5 text-[11px] text-slate-700">
            {isAr
              ? 'إقرار الأمانة العلمية: تُوثّق هذه الوثيقة التزام الطالب الباحث باللوائح المنظمة للدراسات العليا (قرار رقم 501) وبمعايير الأمانة العلمية ونسب الاستلال المعتمدة.'
              : 'Academic Integrity Statement: This record documents researcher compliance with Graduate Studies Regulations (Decree 501) and institutional originality standards.'}
          </section>

          {/* 3 Official Signatures */}
          <footer className="relative z-10 grid grid-cols-3 gap-6 pt-6 text-center text-xs">
            <div className="space-y-8">
              <div className="font-semibold text-slate-800">
                {isAr ? 'الطالب الباحث' : 'Student Researcher'}
              </div>
              <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                {isAr ? thesis.studentNameAr : thesis.studentNameEn}
              </div>
            </div>
            <div className="space-y-8">
              <div className="font-semibold text-slate-800">
                {isAr ? 'المشرف العلمي الرئيسي' : 'Primary Supervisor'}
              </div>
              <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                {isAr
                  ? thesis.primarySupervisorNameAr || 'الاسم والتوقيع'
                  : thesis.primarySupervisorNameEn || 'Name & Signature'}
              </div>
            </div>
            <div className="space-y-8">
              <div className="font-semibold text-slate-800">
                {(() => {
                  const deptHead = getDepartmentHeadSignatory(thesis.departmentNameAr || thesis.programNameAr);
                  return deptHead ? (isAr ? deptHead.titleAr : deptHead.titleEn) : isAr ? 'رئيس القسم العلمي' : 'Head of Department';
                })()}
              </div>
              <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                {(() => {
                  const deptHead = getDepartmentHeadSignatory(thesis.departmentNameAr || thesis.programNameAr);
                  return deptHead ? (isAr ? deptHead.nameAr : deptHead.nameEn) : isAr ? 'الاسم والختم الرسمي' : 'Name & Official Seal';
                })()}
              </div>
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
};
