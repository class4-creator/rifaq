import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Download,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
} from '../../i18n/translations';
import {
  PublicVerifyResult,
  StudentProfileQrPayload,
  VisualIdentityConfig,
} from '../../types/sis';
import { formatDateEn, formatDateTimeEn } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';

interface StudentQrCredentialModalProps {
  isOpen: boolean;
  credential: StudentProfileQrPayload | null;
  visualIdentity: VisualIdentityConfig;
  isAr: boolean;
  regenerating: boolean;
  onClose: () => void;
  onRegenerate: () => void;
  onPrintCard: () => void;
}

export const StudentQrCredentialModal: React.FC<StudentQrCredentialModalProps> = ({
  isOpen,
  credential,
  visualIdentity,
  isAr,
  regenerating,
  onClose,
  onRegenerate,
  onPrintCard,
}) => {
  const [copied, setCopied] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verifyCheck, setVerifyCheck] = useState<PublicVerifyResult | null>(null);

  useEffect(() => {
    setVerifyCheck(null);
    setCopied(false);
  }, [credential?.hash]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !credential) return null;

  const { student } = credential;
  const safeQrDataUrl = credential.qrDataUrl.startsWith('data:image/png;base64,')
    ? credential.qrDataUrl
    : '';
  const stateLabel = isAr
    ? LIFECYCLE_LABELS[student.currentState]?.ar || student.currentState
    : LIFECYCLE_LABELS[student.currentState]?.en || student.currentState;
  const trackLabel = isAr
    ? DEGREE_TRACK_LABELS[student.degreeTrack]?.ar || student.degreeTrack
    : DEGREE_TRACK_LABELS[student.degreeTrack]?.en || student.degreeTrack;

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(credential.verifyUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback ignored if clipboard permissions are blocked
    }
  };

  const handleRunLiveVerification = async () => {
    setVerifying(true);
    try {
      const res = await fetch(
        `/api/v1/public/verify-doc/${encodeURIComponent(credential.signedToken)}`
      );
      const data = (await res.json()) as PublicVerifyResult;
      setVerifyCheck(data);
    } catch {
      setVerifyCheck({
        valid: false,
        status: 'NOT_FOUND',
        messageAr: 'تعذر الاتصال بخدمة التحقق الرقمي.',
        messageEn: 'Failed to reach public credential verification endpoint.',
      });
    } finally {
      setVerifying(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-qr-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
    >
      <div className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="border-b border-slate-200 bg-slate-50/85 px-5 py-4 flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="rounded-lg bg-emerald-100 p-2 text-emerald-800 shrink-0">
              <QrCode className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-0.5">
              <h3
                id="student-qr-modal-title"
                className="text-sm font-bold text-slate-900"
              >
                {isAr
                  ? 'بطاقة التعريف الأكاديمية الموقّعة برمز QR'
                  : 'Cryptographically Signed Student Credential QR'}
              </h3>
              <p className="text-xs text-slate-600">
                {isAr
                  ? 'رابط تحقق موقّع بخوارزمية HMAC-SHA256 للمصادقة الفورية على البطاقات والوثائق المطبوعة'
                  : 'HMAC-SHA256 signed verification link for instant physical credential authenticity checks'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
            className="rounded-md p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 shrink-0"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>

        {/* Modal Body */}
        <div className="overflow-y-auto px-5 py-4 space-y-4 text-xs">
          {/* Physical Credential Card Preview */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-3 min-w-0">
                <BrandMark identity={visualIdentity} size={40} doubleSealRing />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-900 truncate">
                    {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                  </div>
                  <div className="text-[11px] text-slate-600 truncate">
                    {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                  </div>
                </div>
              </div>

              <div className="flex flex-col items-end gap-0.5 shrink-0">
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-700" aria-hidden="true" />
                  <span className="font-mono">{credential.algorithm}</span>
                </span>
                <span className="font-mono text-[11px] font-semibold text-slate-700">
                  {credential.serialNo}
                </span>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-center sm:items-stretch justify-between gap-5">
              {/* Student Profile Details */}
              <div className="flex-1 min-w-0 w-full space-y-2.5">
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'اسم طالب الدراسات العليا' : 'Graduate Student Name'}
                  </div>
                  <div className="text-base font-bold text-slate-900">
                    {isAr ? student.fullNameAr : student.fullNameEn}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? student.fullNameEn : student.fullNameAr}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-2 pt-1 text-[11px]">
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'رقم القيد الجامعي' : 'Registration No.'}
                    </span>
                    <span className="font-mono font-semibold text-slate-900">
                      {student.registrationNo}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'الحالة اللائحية' : 'Academic Standing'}
                    </span>
                    <span className="font-semibold text-emerald-800">{stateLabel}</span>
                  </div>
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'البرنامج والدرجة' : 'Program & Track'}
                    </span>
                    <span className="font-medium text-slate-800">
                      {isAr ? student.programNameAr : student.programNameEn} ({trackLabel})
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'الكلية والقسم' : 'College & Dept'}
                    </span>
                    <span className="font-medium text-slate-800">
                      {isAr
                        ? `${student.collegeNameAr} — ${student.departmentNameAr}`
                        : `${student.collegeNameEn} — ${student.departmentNameEn}`}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'تاريخ الإصدار' : 'Issued At'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-800">
                      {formatDateEn(credential.issuedAt, isAr)}
                    </span>
                  </div>
                  <div>
                    <span className="block text-slate-500">
                      {isAr ? 'صالح حتى' : 'Valid Until'}
                    </span>
                    <span className="font-mono tabular-nums text-slate-800">
                      {formatDateEn(credential.expiresAt, isAr)}
                    </span>
                  </div>
                </div>

                {credential.isDraftWatermark && (
                  <div className="rounded border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                    {isAr
                      ? 'تنبيه: القيد الحالي للطالب غير نشط؛ سيظهر ذلك عند مسح رمز التحقق.'
                      : 'Notice: This student record is currently inactive/excluded; live status will display on scan.'}
                  </div>
                )}
              </div>

              {/* QR Image Block */}
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white p-3 shrink-0 shadow-xs">
                {safeQrDataUrl ? (
                  <img
                    src={safeQrDataUrl}
                    alt={
                      isAr
                        ? `رمز QR الموقّع للطالب ${student.registrationNo}`
                        : `Signed QR Credential for ${student.registrationNo}`
                    }
                    className="w-40 h-40 object-contain"
                  />
                ) : null}
                <span className="mt-1.5 font-mono text-[10px] text-slate-500">
                  {isAr ? 'امسح للتحقق التشفيري' : 'Scan for Live Verification'}
                </span>
              </div>
            </div>
          </div>

          {/* Signed Verification URL & Cryptographic Digest */}
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-800">
                {isAr ? 'رابط التحقق الموقّع رقمياً' : 'Cryptographically Signed Verification URL'}
              </span>
              <button
                type="button"
                onClick={handleCopyUrl}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="text-emerald-800">
                      {isAr ? 'تم النسخ' : 'Copied'}
                    </span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{isAr ? 'نسخ الرابط الموقّع' : 'Copy Signed Link'}</span>
                  </>
                )}
              </button>
            </div>

            <input
              type="text"
              readOnly
              dir="ltr"
              value={credential.verifyUrl}
              onFocus={(e) => e.currentTarget.select()}
              aria-label={isAr ? 'رابط التحقق الموقّع' : 'Signed verification URL'}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-[11px] text-slate-700"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
              <span className="truncate">
                SHA-256: {credential.hash.slice(0, 24)}…
              </span>
              <span>
                {isAr ? 'جهة الإصدار: ' : 'Issued by: '}
                {isAr ? credential.issuedByNameAr : credential.issuedByNameEn}
              </span>
            </div>
          </div>

          {/* Live Cryptographic Verification Result */}
          {verifyCheck && (
            <div
              className={`rounded-lg border p-3.5 space-y-1.5 ${
                verifyCheck.valid
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
                  : 'border-red-300 bg-red-50 text-red-950'
              }`}
            >
              <div className="flex items-center gap-2 font-semibold">
                {verifyCheck.valid ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                ) : (
                  <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
                )}
                <span>
                  {verifyCheck.valid
                    ? isAr
                      ? 'نجح التحقق التشفيري (HMAC-SHA256): البطاقة صالحة ومطابقة للسجل الحي.'
                      : 'Cryptographic Verification Passed (HMAC-SHA256): Credential authentic & live-matched.'
                    : isAr
                      ? verifyCheck.messageAr || 'فشل التحقق التشفيري.'
                      : verifyCheck.messageEn || 'Verification failed.'}
                </span>
              </div>
              {verifyCheck.valid && (
                <div className="text-[11px] text-emerald-900 flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    {isAr ? 'الرقم المتسلسل: ' : 'Serial: '}
                    <span className="font-mono font-semibold">{verifyCheck.serialNo}</span>
                  </span>
                  <span>
                    {isAr ? 'صادرة في: ' : 'Issued: '}
                    <span className="font-mono">
                      {verifyCheck.issuedAt ? formatDateTimeEn(verifyCheck.issuedAt, isAr) : '—'}
                    </span>
                  </span>
                  {verifyCheck.gpaMasked && (
                    <span>
                      {isAr ? 'المعدل: محجوب مالياً' : 'GPA: Masked (Financial Hold)'}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Modal Footer Actions */}
        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={verifying}
              onClick={handleRunLiveVerification}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-700/40 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
            >
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>
                {verifying
                  ? isAr
                    ? 'جاري التحقق...'
                    : 'Verifying...'
                  : isAr
                    ? 'اختبار التحقق التشفيري'
                    : 'Verify Credential'}
              </span>
            </button>

            <button
              type="button"
              disabled={regenerating}
              onClick={onRegenerate}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${regenerating ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'توليد رمز جديد' : 'Regenerate'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {safeQrDataUrl && (
              <a
                href={safeQrDataUrl}
                download={`${credential.serialNo}-qr.png`}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAr ? 'تحميل PNG' : 'Download PNG'}</span>
              </a>
            )}

            <button
              type="button"
              onClick={onPrintCard}
              className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isAr ? 'طباعة البطاقة' : 'Print Credential'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
            >
              {isAr ? 'إغلاق' : 'Close'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
