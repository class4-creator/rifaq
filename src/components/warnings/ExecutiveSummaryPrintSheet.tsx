import React from 'react';
import { Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ExecutiveKpiSummaryResponse } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface ExecutiveSummaryPrintSheetProps {
  data: ExecutiveKpiSummaryResponse;
  onClose: () => void;
}

function fmtLyd(value: number): string {
  return formatNumberEn(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const ExecutiveSummaryPrintSheet: React.FC<ExecutiveSummaryPrintSheetProps> = ({
  data,
  onClose,
}) => {
  const { locale, publicData } = useAuth();
  const isAr = locale === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;
  const refCode = `EXEC-KPI-${data.generatedAt.slice(0, 10).replace(/-/g, '')}`;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'معاينة طباعة الملخص التنفيذي للمؤشرات' : 'Executive KPI Summary Print Preview'}
      className="fixed inset-0 z-[60] bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-4xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">
            {isAr ? 'الملخص التنفيذي للمؤشرات الأكاديمية والمالية (A4)' : 'Executive Academic & Finance KPI Summary (A4)'}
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

        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="relative bg-white p-6 sm:p-10 text-slate-900 print:p-6"
        >
          <DynamicPrintWatermark
            identity={identity}
            status="OFFICIAL"
            referenceNo={refCode}
            issuedAt={data.generatedAt}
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
                    {isAr ? 'تقرير المؤشرات التنفيذية للدراسات العليا' : 'Graduate Studies Executive KPI Report'}
                  </div>
                </div>
              </div>
              <div className="text-end text-[11px] font-mono text-slate-600 space-y-0.5">
                <div className="font-semibold text-slate-900">{refCode}</div>
                <div>{formatDateTimeEn(data.generatedAt)}</div>
              </div>
            </header>

            <section className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
              <div className="rounded-lg border border-slate-300 bg-slate-50/70 p-3">
                <div className="text-[11px] text-slate-600">{isAr ? 'الطلبة النشطون' : 'Active Students'}</div>
                <div className="text-xl font-bold font-mono tabular-nums mt-1">
                  {formatNumberEn(data.totals.activeStudentsCount)}
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  {isAr ? `المعدل العام: ${data.totals.averageGpa.toFixed(2)}%` : `Avg GPA: ${data.totals.averageGpa.toFixed(2)}%`}
                </div>
              </div>
              <div className="rounded-lg border border-amber-300 bg-amber-50/60 p-3">
                <div className="text-[11px] text-amber-900">{isAr ? 'المتعثرون / المُصعّدون' : 'At-Risk / Escalated'}</div>
                <div className="text-xl font-bold font-mono tabular-nums text-amber-900 mt-1">
                  {formatNumberEn(data.totals.atRiskCount)} / {formatNumberEn(data.totals.escalatedPlansCount)}
                </div>
                <div className="text-[10px] font-mono text-amber-800">
                  {isAr ? `متأخرة: ${data.totals.overdueFollowUpCount}` : `Overdue: ${data.totals.overdueFollowUpCount}`}
                </div>
              </div>
              <div className="rounded-lg border border-emerald-300 bg-emerald-50/60 p-3">
                <div className="text-[11px] text-emerald-900">{isAr ? 'خطط الإرشاد (مُقرّ / منجز)' : 'Advising (Ack / Done)'}</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-900 mt-1">
                  {formatNumberEn(data.totals.acknowledgedPlansCount)} / {formatNumberEn(data.totals.resolvedPlansCount)}
                </div>
                <div className="text-[10px] font-mono text-emerald-800">
                  {isAr ? `مفتوحة: ${data.totals.openPlansCount} · طلبات: ${data.totals.pendingMeetingRequestsCount}` : `Open: ${data.totals.openPlansCount} · Req: ${data.totals.pendingMeetingRequestsCount}`}
                </div>
              </div>
              <div className="rounded-lg border border-slate-300 bg-slate-50/70 p-3">
                <div className="text-[11px] text-slate-600">{isAr ? 'نسبة التحصيل المالي' : 'Tuition Collection'}</div>
                <div className="text-xl font-bold font-mono tabular-nums mt-1">
                  {formatNumberEn(data.totals.collectionRatePct)}%
                </div>
                <div className="text-[10px] font-mono text-slate-500">
                  {isAr ? `المتبقي: ${fmtLyd(data.totals.tuitionOutstanding)} د.ل` : `Due: ${fmtLyd(data.totals.tuitionOutstanding)} LYD`}
                </div>
              </div>
            </section>

            <section className="space-y-2">
              <h2 className="text-xs font-bold text-slate-900">
                {isAr ? 'مقارنة الأداء حسب البرنامج العلمي' : 'Performance Breakdown by Program'}
              </h2>
              <table className="w-full text-xs border-collapse border border-slate-300">
                <thead className="bg-slate-100">
                  <tr>
                    <th className="border border-slate-300 py-2 px-3 text-start">{isAr ? 'البرنامج' : 'Program'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">{isAr ? 'الطلبة' : 'Students'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">{isAr ? 'المعدل' : 'Avg GPA'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">{isAr ? 'المتعثرون' : 'At-Risk'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">{isAr ? 'المُصعّدة' : 'Escalated'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-end">{isAr ? 'المحصّل (LYD)' : 'Collected (LYD)'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-end">{isAr ? 'المتبقي (LYD)' : 'Outstanding (LYD)'}</th>
                    <th className="border border-slate-300 py-2 px-2 text-center">{isAr ? 'التحصيل' : 'Rate'}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.programs.map((p) => (
                    <tr key={p.programId}>
                      <td className="border border-slate-300 py-2 px-3 font-medium">
                        <div>{isAr ? p.programNameAr : p.programNameEn}</div>
                        <div className="font-mono text-[10px] text-slate-500">{p.programCode}</div>
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-center font-mono tabular-nums">
                        {formatNumberEn(p.activeStudentsCount)}
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-center font-mono tabular-nums">
                        {p.averageGpa.toFixed(2)}%
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-center font-mono tabular-nums">
                        {formatNumberEn(p.atRiskCount)}
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-center font-mono tabular-nums text-red-800 font-semibold">
                        {formatNumberEn(p.escalatedPlansCount)}
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-end font-mono tabular-nums">
                        {fmtLyd(p.tuitionCollected)}
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-end font-mono tabular-nums">
                        {fmtLyd(p.tuitionOutstanding)}
                      </td>
                      <td className="border border-slate-300 py-2 px-2 text-center font-mono tabular-nums font-semibold">
                        {formatNumberEn(p.collectionRatePct)}%
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <footer className="flex items-center justify-between border-t border-slate-200 pt-4 text-[11px] text-slate-600">
              <span>
                {isAr
                  ? `طلبات الوثائق المعلقة لدى المالية/المسجل: ${formatNumberEn(data.totals.pendingReissuesCount)}`
                  : `Pending document reissue requests: ${formatNumberEn(data.totals.pendingReissuesCount)}`}
              </span>
              <span className="font-mono">{refCode}</span>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};
