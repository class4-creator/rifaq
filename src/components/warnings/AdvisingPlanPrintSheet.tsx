import React from 'react';
import { Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { AdvisingPlanRecord } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface AdvisingPlanPrintSheetProps {
  plan: AdvisingPlanRecord;
  onClose: () => void;
}

const STATUS_LABELS: Record<AdvisingPlanRecord['status'], { ar: string; en: string }> = {
  OPEN: { ar: 'مفتوحة — بانتظار إقرار الطالب', en: 'Open — Awaiting Student Acknowledgment' },
  ACKNOWLEDGED: { ar: 'تم إقرار الطالب — قيد المتابعة', en: 'Acknowledged — Under Follow-Up' },
  RESOLVED: { ar: 'منجزة ومغلقة', en: 'Resolved & Completed' },
  ESCALATED: { ar: 'مُصعّدة لتجاوز موعد المتابعة', en: 'Escalated — Overdue Follow-Up' },
};

const DELIVERY_LABELS: Record<AdvisingPlanRecord['deliveryMode'], { ar: string; en: string }> = {
  IN_PERSON: { ar: 'حضوري بالمكتب', en: 'In Person' },
  ONLINE: { ar: 'عن بُعد (إلكتروني)', en: 'Online' },
  HYBRID: { ar: 'مدمج', en: 'Hybrid' },
};

export const AdvisingPlanPrintSheet: React.FC<AdvisingPlanPrintSheetProps> = ({
  plan,
  onClose,
}) => {
  const { locale, publicData } = useAuth();
  const isAr = locale === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;
  const refCode = `ADV-${plan.id.slice(5, 13).toUpperCase()}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'معاينة طباعة خطة النصح والتحسين الأكاديمي' : 'Academic Recovery Plan Print Preview'}
      className="fixed inset-0 z-[60] bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-4xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        {/* Toolbar */}
        <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">
            {isAr ? 'خطة النصح والتحسين الأكاديمي الرسمية (A4)' : 'Official Academic Recovery Plan (A4)'}
          </div>
          <div className="flex items-center gap-2">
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

        {/* Printable Sheet */}
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="relative bg-white p-6 sm:p-10 text-slate-900 print:p-6"
        >
          <DynamicPrintWatermark
            identity={identity}
            status={plan.status === 'RESOLVED' ? 'OFFICIAL' : plan.status === 'ESCALATED' ? 'REVOKED' : 'OFFICIAL'}
            referenceNo={refCode}
            issuedAt={plan.createdAt}
            isAr={isAr}
            fixedInPrint
            forceVisible
          />

          <div className="relative z-10 space-y-6">
            <header className="flex items-start justify-between gap-4 border-b-2 border-emerald-900 pb-4">
              <div className="flex items-center gap-3">
                <BrandMark size={48} identity={identity} />
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {isAr ? identity.institutionNameAr : identity.institutionNameEn}
                  </div>
                  <div className="text-xs text-slate-600">
                    {isAr ? 'وحدة الإرشاد الأكاديمي وشؤون الدراسات العليا' : 'Academic Advising & Graduate Studies Unit'}
                  </div>
                </div>
              </div>
              <div className="text-end text-[11px] text-slate-600 space-y-0.5 font-mono">
                <div className="font-semibold text-slate-900">{refCode}</div>
                <div>{formatDateTimeEn(plan.createdAt)}</div>
                <div>{isAr ? 'وثيقة سرية موجهة للطالب' : 'Confidential Student Document'}</div>
              </div>
            </header>

            <div className="text-center space-y-1">
              <h1 className="text-lg font-bold text-slate-900">
                {isAr ? 'خطة النصح والإرشاد والتحسين الأكاديمي' : 'Academic Advising & Recovery Plan'}
              </h1>
              <p className="text-xs text-slate-600">{plan.subject}</p>
            </div>

            {/* Student Snapshot */}
            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-lg border border-slate-300 bg-slate-50/70 p-4 text-xs">
              <div>
                <div className="text-[10px] text-slate-500">{isAr ? 'اسم الطالب' : 'Student Name'}</div>
                <div className="font-semibold text-slate-900 mt-0.5">
                  {isAr ? plan.studentNameAr : plan.studentNameEn}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">{isAr ? 'رقم القيد' : 'Registration No.'}</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">{plan.registrationNo}</div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">{isAr ? 'البرنامج' : 'Program'}</div>
                <div className="font-medium text-slate-900 mt-0.5">
                  {isAr ? plan.programNameAr : plan.programNameEn}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-slate-500">{isAr ? 'المعدل / الإنذارات' : 'GPA / Warnings'}</div>
                <div className="font-mono font-semibold text-slate-900 mt-0.5">
                  {plan.cumulativeGpa.toFixed(2)}% · {formatNumberEn(plan.academicWarningsCount)}/{formatNumberEn(plan.maxAcademicWarnings)}
                </div>
              </div>
            </section>

            {/* Advising Meta Strip */}
            <section className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs border-y border-slate-200 py-3">
              <div>
                <span className="text-slate-500">{isAr ? 'المرشد / المسؤول:' : 'Advisor:'}</span>{' '}
                <strong className="text-slate-900">{isAr ? plan.advisorNameAr : plan.advisorNameEn}</strong>
              </div>
              <div>
                <span className="text-slate-500">{isAr ? 'موعد المتابعة:' : 'Follow-Up Due:'}</span>{' '}
                <strong className="font-mono text-slate-900">{plan.followUpDueDate}</strong>
                <span className="text-slate-500 ms-1">({isAr ? DELIVERY_LABELS[plan.deliveryMode].ar : DELIVERY_LABELS[plan.deliveryMode].en})</span>
              </div>
              <div>
                <span className="text-slate-500">{isAr ? 'الحالة:' : 'Status:'}</span>{' '}
                <strong className={plan.status === 'ESCALATED' ? 'text-red-800' : plan.status === 'RESOLVED' ? 'text-emerald-800' : 'text-slate-900'}>
                  {isAr ? STATUS_LABELS[plan.status].ar : STATUS_LABELS[plan.status].en}
                </strong>
              </div>
            </section>

            {/* Main Advice Content */}
            <section className="space-y-2">
              <h2 className="text-xs font-bold text-emerald-900 border-b border-emerald-200 pb-1">
                {isAr ? 'أولاً: التوجيه والنصح الأكاديمي' : '1. Academic Advising Guidance'}
              </h2>
              <p className="text-xs leading-7 text-slate-800 whitespace-pre-line">{plan.adviceMessage}</p>
            </section>

            {plan.actionPlan && (
              <section className="space-y-2">
                <h2 className="text-xs font-bold text-emerald-900 border-b border-emerald-200 pb-1">
                  {isAr ? 'ثانياً: خطوات خطة التحسين المطلوبة' : '2. Required Recovery Action Steps'}
                </h2>
                <p className="text-xs leading-7 text-slate-800 whitespace-pre-line">{plan.actionPlan}</p>
              </section>
            )}

            {/* Student Acknowledgment & Reply */}
            <section className="space-y-2 rounded-lg border border-slate-300 p-4 bg-white">
              <h2 className="text-xs font-bold text-slate-900">
                {isAr ? 'ثالثاً: إقرار الطالب وردّه على الخطة' : '3. Student Acknowledgment & Reply'}
              </h2>
              {plan.studentAcknowledgedAt ? (
                <div className="space-y-1.5 text-xs">
                  <div className="text-emerald-800 font-medium">
                    {isAr
                      ? `✓ أقرّ الطالب باستلام هذه الخطة والاطلاع عليها بتاريخ ${formatDateTimeEn(plan.studentAcknowledgedAt)}`
                      : `✓ Acknowledged by student on ${formatDateTimeEn(plan.studentAcknowledgedAt)}`}
                  </div>
                  {plan.studentReply && (
                    <p className="text-slate-700 whitespace-pre-line bg-slate-50 border border-slate-200 rounded p-2.5">
                      {plan.studentReply}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-xs text-amber-800">
                  {isAr ? 'لم يتم تسجيل إقرار الطالب إلكترونياً حتى تاريخ الطباعة.' : 'Student acknowledgment has not yet been recorded.'}
                </p>
              )}
            </section>

            {plan.resolutionNote && (
              <section className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-xs space-y-1">
                <div className="font-bold text-emerald-900">
                  {isAr ? 'ملاحظة إغلاق / إنجاز الخطة:' : 'Resolution Note:'}
                </div>
                <p className="text-slate-800">{plan.resolutionNote}</p>
              </section>
            )}

            {/* Signature Lines */}
            <footer className="grid grid-cols-3 gap-6 pt-8 text-center text-xs">
              <div className="space-y-8">
                <div className="font-semibold text-slate-800">{isAr ? 'المرشد الأكاديمي / المشرف' : 'Academic Advisor'}</div>
                <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                  {isAr ? plan.advisorNameAr : plan.advisorNameEn}
                </div>
              </div>
              <div className="space-y-8">
                <div className="font-semibold text-slate-800">{isAr ? 'توقيع الطالب' : 'Student Signature'}</div>
                <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                  {isAr ? plan.studentNameAr : plan.studentNameEn}
                </div>
              </div>
              <div className="space-y-8">
                <div className="font-semibold text-slate-800">{isAr ? 'اعتماد رئيس القسم العلمي' : 'Head of Department'}</div>
                <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                  {isAr ? 'التوقيع والختم' : 'Signature & Seal'}
                </div>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};
