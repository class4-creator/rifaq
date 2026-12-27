import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  CheckCircle2,
  Database,
  QrCode,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  REPORT_FORM_LABELS,
  UI_TEXT,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  DefenseVerdict,
  DegreeTrack,
  PublicVerifyResult,
  ReportFormType,
  StudentLifecycleState,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { extractVerificationToken } from '../../utils/reportQr';
import { ReportQrScannerOverlay } from './ReportQrScannerOverlay';

interface DocumentVerifierPanelProps {
  externalToken?: string;
  externalVerification?: { result: PublicVerifyResult; token: string } | null;
  onVerified?: (result: PublicVerifyResult) => void;
  onOpenScannerOverlay?: () => void;
  showHeader?: boolean;
}

export const DocumentVerifierPanel: React.FC<DocumentVerifierPanelProps> = ({
  externalToken,
  externalVerification,
  onVerified,
  onOpenScannerOverlay,
  showHeader = true,
}) => {
  const { locale } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [verifyInput, setVerifyInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<PublicVerifyResult | null>(null);
  const [localScannerOpen, setLocalScannerOpen] = useState(false);

  const runVerification = useCallback(
    async (rawToken: string) => {
      const token = extractVerificationToken(rawToken);
      if (!token) return;
      setVerifyInput(token);
      setBusy(true);
      try {
        const res = await fetch(`/api/v1/public/verify-doc/${encodeURIComponent(token)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as PublicVerifyResult;
        setResult(data);
        onVerified?.(data);
      } catch {
        setResult({
          valid: false,
          status: 'NOT_FOUND',
          messageAr: 'تعذر الاتصال بخدمة التحقق الرقمي حالياً.',
          messageEn: 'Unable to reach verification service.',
        });
      } finally {
        setBusy(false);
      }
    },
    [onVerified]
  );

  // Sync pre-verified overlay result without triggering duplicate DB verification increment
  useEffect(() => {
    if (externalVerification) {
      setVerifyInput(externalVerification.token);
      setResult(externalVerification.result);
    }
  }, [externalVerification]);

  // Sync external lookup trigger (e.g., clicking "Verify" from registry or ?verify= URL parameter)
  useEffect(() => {
    if (externalToken && externalToken.trim()) {
      runVerification(externalToken);
    }
  }, [externalToken, runVerification]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const urlVerify = params.get('verify');
    if (urlVerify && urlVerify.trim() && !externalToken) {
      runVerification(urlVerify);
    }
  }, [externalToken, runVerification]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runVerification(verifyInput);
  };

  const statusTone = !result
    ? ''
    : result.revoked || result.status === 'REVOKED'
      ? 'border-red-300 bg-red-50/70 text-red-950'
      : !result.valid
        ? 'border-red-300 bg-red-50/70 text-red-950'
        : result.isDraftWatermark
          ? 'border-amber-300 bg-amber-50/70 text-amber-950'
          : 'border-emerald-300 bg-emerald-50/60 text-emerald-950';

  return (
    <div className="space-y-4">
      {showHeader && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-emerald-800 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900">{t.reports.verifyTab}</h3>
          </div>
          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600">
            <Database className="w-3.5 h-3.5 text-emerald-700" />
            <span>{isAr ? 'اتصال حي بقاعدة البيانات' : 'Live DB Verification'}</span>
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-2.5 start-3 pointer-events-none" />
          <input
            type="text"
            dir="ltr"
            value={verifyInput}
            onChange={(e) => setVerifyInput(e.target.value)}
            placeholder={t.reports.verifyPlaceholder}
            aria-label={t.reports.verifyTab}
            className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-8 py-2 text-xs font-mono text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
          />
          {verifyInput && (
            <button
              type="button"
              onClick={() => {
                setVerifyInput('');
                setResult(null);
              }}
              aria-label={isAr ? 'مسح الرمز' : 'Clear code'}
              className="absolute top-2 end-2 text-slate-500 hover:text-slate-800"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            if (onOpenScannerOverlay) {
              onOpenScannerOverlay();
            } else {
              setLocalScannerOpen(true);
            }
          }}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
        >
          <Camera className="w-3.5 h-3.5 text-emerald-800" />
          <span>{isAr ? 'مسح QR (كاميرا / صورة)' : 'Scan QR (Camera / Image)'}</span>
        </button>
        <button
          type="submit"
          disabled={busy || !verifyInput.trim()}
          className="btn-brand inline-flex items-center justify-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Search aria-hidden="true" className="w-3.5 h-3.5" />
          <span>{busy ? (isAr ? 'جاري التحقق...' : 'Verifying...') : t.reports.verifyBtn}</span>
        </button>
      </form>

      {result && (
        <div
          role={!result.valid || result.revoked ? 'alert' : 'status'}
          aria-live="polite"
          className={`rounded-lg border p-4 text-xs space-y-3 ${statusTone}`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2 font-semibold">
                {result.revoked ? (
                  <Ban className="w-4 h-4 text-red-700 shrink-0" />
                ) : !result.valid ? (
                  <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
                ) : result.isDraftWatermark ? (
                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                )}
                <span>
                  {result.revoked
                    ? isAr
                      ? 'وثيقة ملغاة / مستبدلة — غير صالحة للاعتماد الرسمي'
                      : 'Document Revoked / Superseded — Not Valid for Official Use'
                    : !result.valid
                      ? isAr
                        ? result.messageAr || t.reports.invalidDocument
                        : result.messageEn || t.reports.invalidDocument
                      : result.isDraftWatermark
                        ? isAr
                          ? 'نسخة مسودة غير معتمدة (صادرة قبل اكتمال الاعتماد أو مع حجز مالي)'
                          : 'Unofficial Draft Record (issued prior to final lock or under hold)'
                        : result.formType === 'student_profile_credential'
                          ? isAr
                            ? 'بطاقة طالب موثقة بتوقيع تشفيري سليم — السجل مطابق'
                            : 'Verified Student Profile Credential — Authentic & Live-Matched'
                          : t.reports.validDocument}
                </span>
                {result.signatureVerified && result.signatureAlgorithm && (
                  <span className="inline-flex items-center gap-1 rounded border border-emerald-700/30 bg-white/80 px-2 py-0.5 text-[10px] font-mono text-emerald-900">
                    <ShieldCheck className="w-3 h-3 text-emerald-700" />
                    <span>{result.signatureAlgorithm}</span>
                  </span>
                )}
              </div>

            {result.serialNo && (
              <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-700">
                {result.serialNo}
              </span>
            )}
          </div>

          {result.revoked && (
            <div className="rounded border border-red-200 bg-white/80 p-2.5 text-red-900 space-y-1">
              <div>
                <span className="font-semibold">
                  {isAr ? 'تاريخ الإلغاء: ' : 'Revoked At: '}
                </span>
                <span className="font-mono tabular-nums">
                  {result.revokedAt ? formatDateTimeEn(result.revokedAt, isAr) : '—'}
                </span>
              </div>
              {result.revokedReason && (
                <div>
                  <span className="font-semibold">{isAr ? 'السبب: ' : 'Reason: '}</span>
                  <span>{result.revokedReason}</span>
                </div>
              )}
            </div>
          )}

          {(result.valid || result.revoked) && result.hash && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2 pt-2.5 border-t border-slate-900/10 text-slate-800">
              {result.formType && (
                <div>
                  <span className="text-slate-500">{isAr ? 'نوع الوثيقة: ' : 'Document Type: '}</span>
                  <span className="font-medium">
                    {isAr
                      ? REPORT_FORM_LABELS[result.formType as ReportFormType]?.ar ?? result.formType
                      : REPORT_FORM_LABELS[result.formType as ReportFormType]?.en ?? result.formType}
                  </span>
                </div>
              )}

              {result.registrationNo && (
                <div>
                  <span className="text-slate-500">{isAr ? 'رقم القيد: ' : 'Reg. No.: '}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {result.registrationNo}
                  </span>
                </div>
              )}

              {result.studentNameAr || result.studentNameEn ? (
                <div>
                  <span className="text-slate-500">{isAr ? 'اسم الطالب: ' : 'Student: '}</span>
                  <span className="font-semibold">
                    {isAr ? result.studentNameAr : result.studentNameEn}
                  </span>
                </div>
              ) : (result.batchTargetSummaryAr || result.batchTargetSummaryEn) && (
                <div>
                  <span className="text-slate-500">{isAr ? 'صاحب الوثيقة / النطاق: ' : 'Subject / Scope: '}</span>
                  <span className="font-semibold">
                    {isAr ? result.batchTargetSummaryAr : result.batchTargetSummaryEn}
                  </span>
                </div>
              )}

              {(result.collegeNameAr || result.collegeNameEn) && (
                <div>
                  <span className="text-slate-500">{isAr ? 'الكلية والقسم: ' : 'College & Dept: '}</span>
                  <span>
                    {isAr
                      ? `${result.collegeNameAr ?? ''} — ${result.departmentNameAr ?? ''}`
                      : `${result.collegeNameEn ?? ''} — ${result.departmentNameEn ?? ''}`}
                  </span>
                </div>
              )}

              {(result.programNameAr || result.programNameEn) && (
                <div>
                  <span className="text-slate-500">{isAr ? 'البرنامج العلمي: ' : 'Program: '}</span>
                  <span>
                    {isAr ? result.programNameAr : result.programNameEn}
                    {result.degreeTrack && DEGREE_TRACK_LABELS[result.degreeTrack as DegreeTrack]
                      ? ` (${
                          isAr
                            ? DEGREE_TRACK_LABELS[result.degreeTrack as DegreeTrack].ar
                            : DEGREE_TRACK_LABELS[result.degreeTrack as DegreeTrack].en
                        })`
                      : ''}
                  </span>
                </div>
              )}

              {result.courseCode && (
                <div>
                  <span className="text-slate-500">{isAr ? 'المقرر: ' : 'Course: '}</span>
                  <span className="font-mono font-semibold">{result.courseCode}</span>{' '}
                  <span>{isAr ? result.courseTitleAr : result.courseTitleEn}</span>
                </div>
              )}

              {result.formMeta?.termCode && (
                <div>
                  <span className="text-slate-500">{isAr ? 'الفصل الدراسي: ' : 'Term: '}</span>
                  <span className="font-mono tabular-nums font-medium">{result.formMeta.termCode}</span>
                </div>
              )}

              {typeof result.formMeta?.suspensionTerms === 'number' && (
                <div>
                  <span className="text-slate-500">{isAr ? 'مدة الإيقاف: ' : 'Suspension: '}</span>
                  <span className="font-mono tabular-nums font-medium">
                    {formatNumberEn(result.formMeta.suspensionTerms)}{' '}
                    {isAr ? 'فصل دراسي' : 'term(s)'}
                  </span>
                </div>
              )}

              {result.formMeta?.incompleteDeadline && (
                <div>
                  <span className="text-slate-500">{isAr ? 'مهلة الاستكمال: ' : 'Deadline: '}</span>
                  <span className="font-mono tabular-nums font-medium">
                    {result.formMeta.incompleteDeadline}
                  </span>
                </div>
              )}

              {result.formMeta?.reason && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <span className="text-slate-500">{isAr ? 'بيان السبب / الملاحظة: ' : 'Reason / Note: '}</span>
                  <span className="font-medium text-slate-800">{result.formMeta.reason}</span>
                </div>
              )}

              {result.studentState && LIFECYCLE_LABELS[result.studentState as StudentLifecycleState] && (
                <div>
                  <span className="text-slate-500">{isAr ? 'الحالة اللائحية: ' : 'Standing: '}</span>
                  <span className="font-medium">
                    {isAr
                      ? LIFECYCLE_LABELS[result.studentState as StudentLifecycleState].ar
                      : LIFECYCLE_LABELS[result.studentState as StudentLifecycleState].en}
                  </span>
                </div>
              )}

              {(typeof result.cumulativeGpa === 'number' || result.gpaMasked) && (
                <div>
                  <span className="text-slate-500">{isAr ? 'المعدل والتقدير: ' : 'GPA & Standing: '}</span>
                  {result.gpaMasked ? (
                    <span className="font-medium text-amber-800">
                      {isAr ? 'محجوب لوجود حجز مالي' : 'Masked (Financial Hold)'}
                    </span>
                  ) : (
                    <span className="font-mono tabular-nums font-semibold">
                      {result.cumulativeGpa?.toFixed(2)}%
                      {result.appreciationAr || result.appreciationEn
                        ? ` (${isAr ? result.appreciationAr : result.appreciationEn})`
                        : ''}
                    </span>
                  )}
                </div>
              )}

              {typeof result.earnedCredits === 'number' && typeof result.requiredCredits === 'number' && (
                <div>
                  <span className="text-slate-500">{isAr ? 'الوحدات المنجزة: ' : 'Credits: '}</span>
                  <span className="font-mono tabular-nums font-semibold">
                    {result.earnedCredits} / {result.requiredCredits}
                  </span>
                </div>
              )}

              {result.decreeRef && (
                <div>
                  <span className="text-slate-500">{isAr ? 'رقم القرار / المرجع: ' : 'Decree Ref: '}</span>
                  <span className="font-mono tabular-nums font-medium">{result.decreeRef}</span>
                </div>
              )}

              {(result.issuedByNameAr || result.issuedByNameEn) && (
                <div>
                  <span className="text-slate-500">{isAr ? 'جهة الإصدار: ' : 'Issued By: '}</span>
                  <span>{isAr ? result.issuedByNameAr : result.issuedByNameEn}</span>
                </div>
              )}

              {result.issuedAt && (
                <div>
                  <span className="text-slate-500">{isAr ? 'تاريخ الإصدار: ' : 'Issued At: '}</span>
                  <span className="font-mono tabular-nums">
                    {formatDateTimeEn(result.issuedAt, isAr)}
                  </span>
                </div>
              )}

              {result.expiresAt && (
                <div>
                  <span className="text-slate-500">{isAr ? 'صالح حتى: ' : 'Valid Until: '}</span>
                  <span className="font-mono tabular-nums">
                    {formatDateTimeEn(result.expiresAt, isAr)}
                  </span>
                </div>
              )}

              {(result.thesisTitleAr || result.thesisTitleEn) && (
                <div className="sm:col-span-2 lg:col-span-3">
                  <span className="text-slate-500">{isAr ? 'عنوان الرسالة: ' : 'Thesis Title: '}</span>
                  <span className="font-medium">
                    {isAr ? result.thesisTitleAr : result.thesisTitleEn}
                  </span>
                  {result.defenseVerdict &&
                    VERDICT_LABELS[result.defenseVerdict as DefenseVerdict] && (
                      <span className="text-slate-600">
                        {' '}
                        ·{' '}
                        {isAr
                          ? VERDICT_LABELS[result.defenseVerdict as DefenseVerdict].ar
                          : VERDICT_LABELS[result.defenseVerdict as DefenseVerdict].en}
                      </span>
                    )}
                </div>
              )}

              <div className="sm:col-span-2 lg:col-span-3 rounded border border-slate-200 bg-white/80 p-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex items-center gap-1.5 font-medium text-slate-800">
                  <Database className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>
                    {result.liveDbMatched
                      ? isAr
                        ? result.liveDbNoteAr || 'مطابقة حية مع قاعدة البيانات الحالية'
                        : result.liveDbNoteEn || 'Live database state matched'
                      : isAr
                        ? result.liveDbNoteAr || 'تحديث لاحق في السجل الحي عن لقطة الإصدار'
                        : result.liveDbNoteEn || 'Live DB reflects newer record state than snapshot'}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-slate-600">
                  {typeof result.verificationCount === 'number' && (
                    <span>
                      {isAr
                        ? `عدد التحققات: ${formatNumberEn(result.verificationCount)}`
                        : `Checks: ${formatNumberEn(result.verificationCount)}`}
                    </span>
                  )}
                  {result.verifiedAt && (
                    <span>
                      {isAr ? 'وقت التحقق: ' : 'Checked: '}
                      {formatDateTimeEn(result.verifiedAt, isAr)}
                    </span>
                  )}
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-3 text-[11px] font-mono text-slate-500 break-all pt-1">
                SHA-256: {result.hash}
              </div>
            </div>
          )}
        </div>
      )}
      {!onOpenScannerOverlay && (
        <ReportQrScannerOverlay
          isOpen={localScannerOpen}
          onClose={() => setLocalScannerOpen(false)}
          canInspectDocument={false}
          onVerified={(verifiedRes, token) => {
            setVerifyInput(token);
            setResult(verifiedRes);
            onVerified?.(verifiedRes);
          }}
        />
      )}
    </div>
  );
};
