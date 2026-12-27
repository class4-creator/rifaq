import React, { useEffect, useState } from 'react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../context/AuthContext';
import { StudentTuitionSummary, TuitionLedgerEntry } from '../../types/sis';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface PaymentReceiptPrintSheetProps {
  entry: TuitionLedgerEntry;
  summary?: StudentTuitionSummary | null;
  onClose: () => void;
}

function fmtLyd(value: number): string {
  return formatNumberEn(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const PaymentReceiptPrintSheet: React.FC<PaymentReceiptPrintSheetProps> = ({
  entry,
  summary,
  onClose,
}) => {
  const { locale, publicData, actor } = useAuth();
  const isAr = locale === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;
  const refCode = entry.receiptNo || entry.decreeRef || entry.id;
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    const payload = JSON.stringify({
      type: 'PAYMENT_RECEIPT',
      ref: refCode,
      regNo: entry.registrationNo,
      term: entry.termCode,
      amountLyd: entry.amount,
      issuedAt: entry.createdAt,
    });
    QRCode.toDataURL(payload, { width: 120, margin: 1 })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [entry.amount, entry.createdAt, entry.registrationNo, entry.termCode, refCode]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isPayment = entry.entryType === 'PAYMENT';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'معاينة طباعة إيصال السداد الرسمي' : 'Official Payment Receipt Preview'}
      className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-3xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        {/* Toolbar */}
        <div className="no-print sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="text-sm font-semibold text-slate-900">
            {isPayment
              ? isAr
                ? 'إيصال سداد رسمي (A4)'
                : 'Official Payment Receipt (A4)'
              : isAr
                ? 'إشعار قيد دائن / إعفاء مالي (A4)'
                : 'Official Credit / Waiver Notice (A4)'}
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

        {/* Printable A4 Receipt */}
        <div dir={isAr ? 'rtl' : 'ltr'} className="relative bg-white p-6 sm:p-10 text-slate-900 print:p-6">
          <DynamicPrintWatermark
            identity={identity}
            status="OFFICIAL"
            referenceNo={refCode}
            issuedAt={entry.createdAt}
            isAr={isAr}
            fixedInPrint
            forceVisible
          />

          <div className="relative z-10 space-y-6">
            <header className="flex items-start justify-between gap-4 border-b-2 border-emerald-900 pb-4">
              <div className="flex items-center gap-3">
                <BrandMark size={52} identity={identity} />
                <div>
                  <div className="text-sm font-bold text-slate-900">
                    {isAr ? identity.institutionNameAr : identity.institutionNameEn}
                  </div>
                  <div className="text-xs text-slate-600">
                    {isAr
                      ? 'الإدارة المالية وخزينة الدراسات العليا'
                      : 'Finance Department & Graduate Studies Treasury'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'إدارة الدراسات العليا' : 'Graduate Studies Administration'}
                  </div>
                </div>
              </div>
              <div className="text-end text-xs space-y-1 font-mono">
                <div className="font-semibold text-emerald-900">
                  {isAr ? 'رقم الإيصال:' : 'Receipt No:'} {refCode}
                </div>
                <div className="text-[11px] text-slate-600">
                  {formatDateTimeEn(entry.createdAt)}
                </div>
              </div>
            </header>

            <div className="text-center py-2">
              <h1 className="text-lg font-bold text-slate-900">
                {isPayment
                  ? isAr
                    ? 'إيصال استلام رسوم دراسية'
                    : 'OFFICIAL TUITION PAYMENT RECEIPT'
                  : isAr
                    ? 'إشعار إعفاء / تسوية مالية دائنة'
                    : 'OFFICIAL WAIVER / CREDIT NOTICE'}
              </h1>
              <p className="text-xs text-slate-600 mt-1">
                {isAr
                  ? `الفصل الدراسي: ${entry.termCode}`
                  : `Academic Term: ${entry.termCode}`}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-lg border border-slate-300 bg-slate-50/70 p-4 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">{isAr ? 'اسم الطالب' : 'Student Name'}</div>
                <div className="text-sm font-semibold text-slate-900 mt-0.5">
                  {isAr ? entry.studentNameAr : entry.studentNameEn}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{isAr ? 'رقم القيد' : 'Registration No.'}</div>
                <div className="text-sm font-mono font-semibold text-slate-900 mt-0.5">
                  {entry.registrationNo}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{isAr ? 'البرنامج العلمي' : 'Academic Program'}</div>
                <div className="font-medium text-slate-800 mt-0.5">
                  {isAr ? entry.programNameAr : entry.programNameEn}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{isAr ? 'البيان' : 'Description'}</div>
                <div className="font-medium text-slate-800 mt-0.5">
                  {isAr ? entry.descriptionAr : entry.descriptionEn}
                </div>
              </div>
            </div>

            {/* Amount Box */}
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border-2 border-emerald-800 bg-emerald-50/60 p-4">
              <div>
                <div className="text-xs font-medium text-emerald-900">
                  {isPayment
                    ? isAr
                      ? 'المبلغ المدفوع والمستلم'
                      : 'Amount Paid & Received'
                    : isAr
                      ? 'قيمة الإعفاء / التسوية'
                      : 'Credit / Waiver Amount'}
                </div>
                <div className="text-2xl font-bold font-mono tabular-nums text-emerald-900 mt-1">
                  {fmtLyd(entry.amount)} LYD
                </div>
              </div>
              {qrDataUrl && (
                <div className="flex flex-col items-center gap-1">
                  <img
                    src={qrDataUrl}
                    alt={isAr ? 'رمز التحقق من الإيصال' : 'Receipt verification QR code'}
                    className="w-20 h-20 border border-slate-200 bg-white p-1 rounded"
                  />
                  <span className="text-[10px] font-mono text-slate-600">{refCode}</span>
                </div>
              )}
            </div>

            {/* Account Summary */}
            {summary && (
              <div className="grid grid-cols-3 gap-3 text-center text-xs">
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">{isAr ? 'إجمالي المستحقات' : 'Total Debits'}</div>
                  <div className="font-mono font-semibold text-slate-900 mt-1">
                    {fmtLyd(summary.totalDebits)} LYD
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">{isAr ? 'إجمالي المسدد' : 'Total Credits'}</div>
                  <div className="font-mono font-semibold text-emerald-800 mt-1">
                    {fmtLyd(summary.totalCredits)} LYD
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-3">
                  <div className="text-[11px] text-slate-500">{isAr ? 'الرصيد المتبقي' : 'Balance Due'}</div>
                  <div
                    className={`font-mono font-semibold mt-1 ${
                      summary.balanceDue > 0 ? 'text-red-700' : 'text-emerald-800'
                    }`}
                  >
                    {fmtLyd(summary.balanceDue)} LYD
                  </div>
                </div>
              </div>
            )}

            {/* Signatures */}
            <footer className="grid grid-cols-2 gap-6 pt-6 border-t border-slate-300 text-xs text-center">
              <div className="space-y-6">
                <div className="font-semibold text-slate-900">
                  {isAr ? 'المراقب المالي / المحاسب' : 'Finance Officer'}
                </div>
                <div className="text-slate-700">
                  {isAr
                    ? entry.createdByNameAr || actor?.fullNameAr || 'الإدارة المالية'
                    : entry.createdByNameEn || actor?.fullNameEn || 'Finance Office'}
                </div>
                <div className="text-[11px] text-slate-400">........................................</div>
              </div>
              <div className="space-y-6">
                <div className="font-semibold text-slate-900">
                  {isAr ? OFFICIAL_SIGNATORIES.gradDirector.titleAr : OFFICIAL_SIGNATORIES.gradDirector.titleEn}
                </div>
                <div className="text-slate-700">
                  {isAr ? OFFICIAL_SIGNATORIES.gradDirector.nameAr : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
                </div>
                <div className="text-[11px] text-slate-400">........................................</div>
              </div>
            </footer>
          </div>
        </div>
      </div>
    </div>
  );
};
