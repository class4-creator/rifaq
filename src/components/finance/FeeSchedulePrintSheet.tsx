import React from 'react';
import { Printer, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS } from '../../i18n/translations';
import {
  FinancialFeeCategory,
  FinancialFeeTypeRecord,
  TuitionFeeSchedule,
} from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface FeeSchedulePrintSheetProps {
  schedules: TuitionFeeSchedule[];
  feeCatalog: FinancialFeeTypeRecord[];
  onClose: () => void;
}

const CATEGORY_ORDER: FinancialFeeCategory[] = [
  'TUITION',
  'DOCUMENT',
  'ADMINISTRATIVE',
  'EXAM_DEFENSE',
  'PENALTY',
];

const CATEGORY_LABELS: Record<FinancialFeeCategory, { ar: string; en: string }> = {
  TUITION: { ar: 'رسوم دراسية وقيد', en: 'Tuition & Registration Fees' },
  DOCUMENT: { ar: 'رسوم الوثائق والإفادات الرسمية', en: 'Official Documents & Certificates' },
  ADMINISTRATIVE: { ar: 'رسوم الخدمات الإدارية والأكاديمية', en: 'Administrative & Academic Services' },
  EXAM_DEFENSE: { ar: 'رسوم الامتحانات والمناقشات العلمية', en: 'Examinations & Viva Defense Fees' },
  PENALTY: { ar: 'غرامات التأخير والجزاءات الإدارية', en: 'Late Registration & Penalties' },
};

function fmtLyd(value: number): string {
  return formatNumberEn(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const FeeSchedulePrintSheet: React.FC<FeeSchedulePrintSheetProps> = ({
  schedules,
  feeCatalog,
  onClose,
}) => {
  const { locale, publicData, actor } = useAuth();
  const isAr = locale === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;
  const activeCatalog = feeCatalog.filter((f) => f.isActive);
  const generatedAt = new Date().toISOString();
  const refCode = `FIN-TARIFF-${generatedAt.slice(0, 10).replace(/-/g, '')}`;

  const handlePrint = () => {
    window.print();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'معاينة طباعة لائحة الرسوم المعتمدة' : 'Official Fee Tariff Print Preview'}
      className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-4xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        {/* Toolbar (hidden in print) */}
        <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">
            {isAr
              ? 'لائحة الرسوم الدراسية ورسوم الخدمات المعتمدة (A4)'
              : 'Approved Tuition & Service Fee Tariff Sheet (A4)'}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrint}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-900"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'طباعة / حفظ PDF' : 'Print / Save PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'إغلاق' : 'Close'}</span>
            </button>
          </div>
        </div>

        {/* Printable A4 Sheet */}
        <div
          dir={isAr ? 'rtl' : 'ltr'}
          className="relative bg-white p-6 sm:p-10 text-slate-900 print:p-6"
        >
          <DynamicPrintWatermark
            identity={identity}
            status="OFFICIAL"
            referenceNo={refCode}
            issuedAt={generatedAt}
            isAr={isAr}
            fixedInPrint
            forceVisible
          />

          <div className="relative z-10 space-y-6">
            {/* Official Header */}
            <header className="flex items-start justify-between gap-4 border-b-2 border-emerald-900 pb-4">
              <div className="flex items-center gap-3">
                <BrandMark size={48} identity={identity} />
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {isAr ? identity.institutionNameAr : identity.institutionNameEn}
                  </div>
                  <div className="text-xs text-slate-600">
                    {isAr
                      ? 'الإدارة المالية ومكتب شؤون الدراسات العليا'
                      : 'Finance Department & Graduate Studies Office'}
                  </div>
                </div>
              </div>
              <div className="text-end text-[11px] text-slate-600 space-y-0.5 font-mono">
                <div className="font-semibold text-slate-900">{refCode}</div>
                <div>{formatDateTimeEn(generatedAt)}</div>
                <div>{isAr ? 'العملة: دينار ليبي (LYD)' : 'Currency: LYD'}</div>
              </div>
            </header>

            <div className="text-center space-y-1">
              <h1 className="text-lg font-bold text-slate-900">
                {isAr
                  ? 'لائحة الرسوم الدراسية ورسوم الخدمات الأخرى المعتمدة'
                  : 'Official Schedule of Tuition & Other Service Fees'}
              </h1>
              <p className="text-xs text-slate-600">
                {isAr
                  ? 'استناداً إلى الفصل الثامن (المواد 69–71) والمادة (22) من لائحة الدراسة والامتحانات للدراسات العليا لسنة 2022م'
                  : 'Issued pursuant to Chapter 8 (Articles 69–71) & Article 22 of the 2022 Graduate Studies Regulations'}
              </p>
            </div>

            {/* Section 1: Program Tuition Schedules */}
            <section className="space-y-2 break-inside-avoid">
              <h2 className="text-sm font-bold text-emerald-900 border-b border-emerald-200 pb-1">
                {isAr
                  ? 'أولاً: الرسوم الدراسية حسب البرنامج الأكاديمي (د.ل)'
                  : 'I. Program Tuition Fee Schedules (LYD)'}
              </h2>
              <table className="w-full text-xs border border-slate-300 border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-800 font-semibold">
                    <th className="border border-slate-300 py-2 px-3 text-start">
                      {isAr ? 'الرمز والبرنامج' : 'Program'}
                    </th>
                    <th className="border border-slate-300 py-2 px-2 text-center">
                      {isAr ? 'الوحدات' : 'Credits'}
                    </th>
                    <th className="border border-slate-300 py-2 px-2 text-end">
                      {isAr ? 'القيد / الفصل' : 'Reg. / Term'}
                    </th>
                    <th className="border border-slate-300 py-2 px-2 text-end">
                      {isAr ? 'رسم الوحدة' : 'Per Credit'}
                    </th>
                    <th className="border border-slate-300 py-2 px-2 text-end">
                      {isAr ? 'رسم الإشراف' : 'Supervision'}
                    </th>
                    <th className="border border-slate-300 py-2 px-2 text-end">
                      {isAr ? 'التكلفة التقديرية*' : 'Est. Total*'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {schedules.map((sc) => {
                    const credits = sc.requiredCredits ?? 30;
                    const estTotal = sc.registrationFee * 4 + credits * sc.perCreditFee + sc.supervisionFee;
                    return (
                      <tr key={sc.programId}>
                        <td className="border border-slate-300 py-2 px-3">
                          <div className="font-semibold text-slate-900">
                            {isAr ? sc.programNameAr : sc.programNameEn}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {sc.programCode} ·{' '}
                            {isAr
                              ? DEGREE_TRACK_LABELS[sc.degreeTrack]?.ar
                              : DEGREE_TRACK_LABELS[sc.degreeTrack]?.en}
                          </div>
                        </td>
                        <td className="border border-slate-300 py-2 px-2 text-center font-mono">
                          {formatNumberEn(credits)}
                        </td>
                        <td className="border border-slate-300 py-2 px-2 text-end font-mono">
                          {fmtLyd(sc.registrationFee)}
                        </td>
                        <td className="border border-slate-300 py-2 px-2 text-end font-mono">
                          {fmtLyd(sc.perCreditFee)}
                        </td>
                        <td className="border border-slate-300 py-2 px-2 text-end font-mono">
                          {fmtLyd(sc.supervisionFee)}
                        </td>
                        <td className="border border-slate-300 py-2 px-2 text-end font-mono font-bold text-emerald-900">
                          {fmtLyd(estTotal)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="text-[10px] text-slate-500">
                {isAr
                  ? '* التكلفة التقديرية للبرنامج محسوبة على أساس 4 فصول دراسية (القيد الفصلي × 4) + (عدد الوحدات المطلوبة × رسم الوحدة) + رسم الإشراف العلمي، ولا تشمل رسوم المناقشة أو الخدمات الأخرى.'
                  : '* Estimated program cost assumes 4 semesters of registration + (required credits × per-credit fee) + supervision fee, excluding defense & other service fees.'}
              </p>
            </section>

            {/* Section 2: Active Service, Document, Exam & Penalty Fees by Category */}
            <section className="space-y-4">
              <h2 className="text-sm font-bold text-emerald-900 border-b border-emerald-200 pb-1">
                {isAr
                  ? 'ثانياً: رسوم الخدمات الأخرى والوثائق والامتحانات المعتمدة (د.ل)'
                  : 'II. Approved Other Services, Documents & Examination Fees (LYD)'}
              </h2>
              {CATEGORY_ORDER.map((cat) => {
                const items = activeCatalog.filter((f) => f.category === cat);
                if (items.length === 0) return null;
                return (
                  <div key={cat} className="space-y-1.5 break-inside-avoid">
                    <h3 className="text-xs font-bold text-slate-800 bg-slate-50 border border-slate-200 px-3 py-1">
                      {isAr ? CATEGORY_LABELS[cat].ar : CATEGORY_LABELS[cat].en} ({formatNumberEn(items.length)})
                    </h3>
                    <table className="w-full text-xs border border-slate-300 border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-slate-700 font-semibold">
                          <th className="border border-slate-300 py-1.5 px-2.5 text-start w-36">
                            {isAr ? 'الرمز' : 'Code'}
                          </th>
                          <th className="border border-slate-300 py-1.5 px-2.5 text-start">
                            {isAr ? 'بيان الرسم / الخدمة' : 'Fee / Service Description'}
                          </th>
                          <th className="border border-slate-300 py-1.5 px-2.5 text-start w-28">
                            {isAr ? 'المسار' : 'Track'}
                          </th>
                          <th className="border border-slate-300 py-1.5 px-2.5 text-start w-32">
                            {isAr ? 'القرار المالي' : 'Decree Ref'}
                          </th>
                          <th className="border border-slate-300 py-1.5 px-2.5 text-end w-28">
                            {isAr ? 'القيمة (د.ل)' : 'Fee (LYD)'}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {items.map((item) => (
                          <tr key={item.id}>
                            <td className="border border-slate-300 py-1.5 px-2.5 font-mono text-[11px] font-semibold">
                              {item.code}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2.5">
                              <div className="font-medium text-slate-900">
                                {isAr ? item.nameAr : item.nameEn}
                              </div>
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2.5 text-[11px] text-slate-600">
                              {item.appliesToTrack === 'ALL'
                                ? isAr
                                  ? 'جميع الدرجات'
                                  : 'All Tracks'
                                : isAr
                                  ? DEGREE_TRACK_LABELS[item.appliesToTrack]?.ar
                                  : DEGREE_TRACK_LABELS[item.appliesToTrack]?.en}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2.5 font-mono text-[11px] text-slate-600">
                              {item.decreeRef || '—'}
                            </td>
                            <td className="border border-slate-300 py-1.5 px-2.5 text-end font-mono font-bold text-slate-900">
                              {fmtLyd(item.defaultAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                );
              })}
            </section>

            {/* Regulatory Notice & Signatures */}
            <footer className="pt-4 border-t border-slate-300 space-y-5 break-inside-avoid">
              <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 leading-relaxed">
                <strong>{isAr ? 'ضوابط السداد والترحيل:' : 'Statutory Payment Rules:'}</strong>{' '}
                {isAr
                  ? 'تدفع الرسوم الدراسية إلى خزينة الأكاديمية مقابل إيصال مالي ولا يتم تسجيل الطالب أو قبوله إلا بعد إتمام السداد (مادة 69)، ولا ترحل الرسوم إلا إذا كان عدم الالتحاق لأسباب تتعلق بالأكاديمية (مادة 71).'
                  : 'All tuition fees are payable to the Academy Treasury against an official receipt prior to enrollment (Art. 69). Fee deferral applies strictly to Academy-attributed causes (Art. 71).'}
              </div>
              <div className="grid grid-cols-2 gap-8 text-xs text-center pt-4">
                <div className="space-y-8">
                  <div className="font-semibold text-slate-900">
                    {isAr ? 'إعداد ومراجعة: المراقب المالي' : 'Prepared by: Finance Officer'}
                  </div>
                  <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                    {isAr ? actor?.fullNameAr || 'المراقب المالي' : actor?.fullNameEn || 'Finance Officer'}
                  </div>
                </div>
                <div className="space-y-8">
                  <div className="font-semibold text-slate-900">
                    {isAr ? 'اعتماد: الإدارة العليا / الشؤون المالية' : 'Approved by: Executive Finance'}
                  </div>
                  <div className="border-t border-slate-400 pt-1 text-[11px] text-slate-600">
                    {isAr ? 'التوقيع والختم الرسمي' : 'Signature & Official Seal'}
                  </div>
                </div>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};
