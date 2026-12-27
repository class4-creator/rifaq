import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  Camera,
  CameraOff,
  CheckCircle2,
  Database,
  Eye,
  Flashlight,
  ImageUp,
  KeyRound,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SwitchCamera,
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
import { decodeQrFromImageFile, useQrCameraScanner } from '../../hooks/useQrCameraScanner';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { parseReportQrPayload } from '../../utils/reportQr';

interface ReportQrScannerOverlayProps {
  isOpen: boolean;
  onClose: () => void;
  onVerified?: (result: PublicVerifyResult, token: string) => void;
  onInspectDocument?: (hash: string) => void;
  canInspectDocument?: boolean;
}

export const ReportQrScannerOverlay: React.FC<ReportQrScannerOverlayProps> = ({
  isOpen,
  onClose,
  onVerified,
  onInspectDocument,
  canInspectDocument = true,
}) => {
  const { locale } = useAuth();
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const verifyInFlightRef = useRef(false);
  const verifyPayloadRef = useRef<(raw: string, source: 'camera' | 'image' | 'manual') => Promise<void>>(
    async () => {}
  );

  const [verifying, setVerifying] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [verifiedResult, setVerifiedResult] = useState<PublicVerifyResult | null>(null);
  const [lastScannedToken, setLastScannedToken] = useState<string>('');
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [manualInput, setManualInput] = useState('');
  const [announcement, setAnnouncement] = useState('');

  const {
    videoRef,
    canvasRef,
    cameraState,
    cameraError,
    cameras,
    selectedDeviceId,
    setSelectedDeviceId,
    torchSupported,
    torchEnabled,
    startCamera,
    stopCamera,
    togglePause,
    toggleTorch,
    resetLastScan,
  } = useQrCameraScanner({
    isAr,
    scanningEnabled: isOpen && !verifiedResult && !verifying,
    maxFrameWidth: 720,
    dedupeWindowMs: 2500,
    onDecode: (cleaned) => verifyPayloadRef.current(cleaned, 'camera'),
    unsupportedError: {
      ar: 'المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة (يتطلب سياق HTTPS آمن). يمكنك رفع صورة لرمز QR أو إدخال الرقم المتسلسل أدناه.',
      en: 'Live camera access is unavailable in this browser context. Upload a QR photo or enter the serial/hash below.',
    },
    permissionDeniedError: {
      ar: 'تم رفض إذن الكاميرا. فعّل الإذن ثم اضغط «إعادة تشغيل الكاميرا»، أو استخدم رفع الصورة / الإدخال اليدوي أدناه.',
      en: 'Camera permission was denied. Enable camera access and retry, or upload a QR image below.',
    },
    onStarted: () => {
      setAnnouncement(
        isAr
          ? 'كاميرا التحقق من الوثائق نشطة الآن. وجّه العدسة نحو رمز QR المطبوع.'
          : 'Document QR scanner camera is active. Aim at a printed report QR code.'
      );
    },
  });

  // Lifecycle when overlay opens / closes
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      return;
    }

    previousFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    setScanError(null);
    setVerifiedResult(null);
    setLastScannedToken('');
    setManualInput('');
    setShowManualFallback(false);
    resetLastScan();

    void startCamera();

    const rafFocus = window.requestAnimationFrame(() => {
      closeBtnRef.current?.focus();
    });

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.cancelAnimationFrame(rafFocus);
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      stopCamera();
      previousFocusRef.current?.focus();
    };
  }, [isOpen, onClose, resetLastScan, startCamera, stopCamera]);

  const verifyScannedPayload = useCallback(
    async (raw: string, source: 'camera' | 'image' | 'manual') => {
      if (verifyInFlightRef.current || verifiedResult) return;

      const parsed = parseReportQrPayload(raw);

      if (parsed.kind === 'ATTENDANCE_QR') {
        setScanError(
          isAr
            ? 'هذا رمز حضور محاضرة (ATDQR1) وليس رمز تحقق لوثيقة رسمية. يرجى مسح رمز QR المطبوع في ترويسة التقرير أو بطاقة الطالب.'
            : 'This is a lecture attendance QR (ATDQR1), not an official report QR. Please scan the QR code printed on the student document.'
        );
        return;
      }

      if (parsed.kind === 'INVALID_LENGTH' || parsed.kind === 'UNRECOGNIZED') {
        if (source !== 'camera') {
          setScanError(
            isAr
              ? 'صيغة رمز QR غير معترف بها كوثيقة رسمية صادرة عن جامعة الرفاق.'
              : 'Unrecognized QR format. Expected a valid Al-Rifaq official report verification URL, serial number, or SHA-256 hash.'
          );
        }
        return;
      }

      verifyInFlightRef.current = true;
      setVerifying(true);
      setScanError(null);

      try {
        const res = await fetch(`/api/v1/public/verify-doc/${encodeURIComponent(parsed.token)}`, {
          cache: 'no-store',
        });
        const data = (await res.json()) as PublicVerifyResult;

        stopCamera();
        setLastScannedToken(parsed.token);
        setVerifiedResult(data);
        setAnnouncement(
          data.valid && !data.revoked
            ? isAr
              ? `وثيقة صالحة وموثقة: ${data.serialNo || parsed.token}`
              : `Authentic verified document: ${data.serialNo || parsed.token}`
            : isAr
              ? `تعذر اعتماد الوثيقة: ${data.messageAr || data.status}`
              : `Document failed authenticity check: ${data.messageEn || data.status}`
        );
        onVerified?.(data, parsed.token);
      } catch {
        setScanError(
          isAr
            ? 'تعذر الاتصال بخدمة التحقق الرقمي في قاعدة البيانات.'
            : 'Unable to reach live database verification service.'
        );
      } finally {
        verifyInFlightRef.current = false;
        setVerifying(false);
      }
    },
    [isAr, onVerified, stopCamera, verifiedResult]
  );

  verifyPayloadRef.current = verifyScannedPayload;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);
    try {
      const decoded = await decodeQrFromImageFile(file, {
        canvas: canvasRef.current,
        maxDim: 1280,
      });
      if (!decoded) {
        setScanError(
          isAr
            ? 'لم يُعثر على رمز QR واضح داخل الصورة المرفوعة.'
            : 'No readable QR code found in the uploaded image.'
        );
        return;
      }
      await verifyScannedPayload(decoded, 'image');
    } catch {
      setScanError(
        isAr ? 'تعذر قراءة ملف الصورة المحدد.' : 'Failed to decode the uploaded image.'
      );
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualInput.trim();
    if (!cleaned) return;
    await verifyScannedPayload(cleaned, 'manual');
  };

  const handleScanAnother = () => {
    setVerifiedResult(null);
    setLastScannedToken('');
    setScanError(null);
    setManualInput('');
    resetLastScan();
    void startCamera();
  };

  if (!isOpen) return null;

  const isInspectableStudentDoc =
    Boolean(onInspectDocument) &&
    canInspectDocument &&
    Boolean(verifiedResult?.hash) &&
    (verifiedResult?.valid || verifiedResult?.revoked) &&
    verifiedResult?.formType !== 'course_results_roster' &&
    verifiedResult?.formType !== 'student_profile_credential';

  const resultToneClass = !verifiedResult
    ? ''
    : verifiedResult.revoked || verifiedResult.status === 'REVOKED' || !verifiedResult.valid
      ? 'border-red-300 bg-red-50/75 text-red-950'
      : verifiedResult.isDraftWatermark
        ? 'border-amber-300 bg-amber-50/75 text-amber-950'
        : 'border-emerald-300 bg-emerald-50/70 text-emerald-950';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="report-qr-scanner-overlay-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="no-print fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col">
        {/* Accessible Live Announcements */}
        <div className="sr-only" role="status" aria-live="polite">
          {announcement}
        </div>

        {/* Overlay Header */}
        <div className="border-b border-slate-200 bg-white px-5 py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 flex items-center justify-center shrink-0">
              <QrCode className="w-5 h-5" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2
                id="report-qr-scanner-overlay-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                {isAr
                  ? 'الماسح الضوئي للتحقق من الوثائق الرسمية'
                  : 'Official Report QR Code Scanner'}
              </h2>
              <p className="text-xs text-slate-600 truncate">
                {isAr
                  ? 'وجّه الكاميرا نحو رمز QR المطبوع على شهادة الطالب أو كشف الدرجات للتحقق اللحظي'
                  : 'Scan the unique QR code on a printed student report for instant database verification'}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق الماسح الضوئي' : 'Close QR scanner overlay'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Context Metadata Strip (Unboxed typographic separators) */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-medium text-slate-800">
              <Database className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'تحقق حي من قاعدة البيانات' : 'Live Database Verification'}</span>
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono text-[11px] text-slate-600">HMAC-SHA256</span>
          </div>
          <span className="text-[11px] text-slate-500">
            {isAr
              ? 'يدعم: الإفادات، كشوف الدرجات، المحاضر، وبطاقة الطالب'
              : 'Supports certificates, transcripts, minutes & student credentials'}
          </span>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {verifiedResult ? (
            <div className="space-y-4">
              {/* Primary Authenticity Verdict Card */}
              <div
                role={!verifiedResult.valid || verifiedResult.revoked ? 'alert' : 'status'}
                aria-live="polite"
                className={`rounded-lg border p-5 space-y-4 text-xs ${resultToneClass}`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {verifiedResult.revoked ? (
                      <Ban className="w-5 h-5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : !verifiedResult.valid ? (
                      <ShieldAlert
                        className="w-5 h-5 text-red-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : verifiedResult.isDraftWatermark ? (
                      <AlertTriangle
                        className="w-5 h-5 text-amber-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    ) : (
                      <CheckCircle2
                        className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                    )}
                    <div className="space-y-1 min-w-0">
                      <div className="text-sm font-bold">
                        {verifiedResult.revoked
                          ? isAr
                            ? 'وثيقة ملغاة / مستبدلة — غير صالحة للاعتماد الرسمي'
                            : 'Document Revoked / Superseded — Not Valid for Official Use'
                          : !verifiedResult.valid
                            ? isAr
                              ? verifiedResult.messageAr || t.reports.invalidDocument
                              : verifiedResult.messageEn || t.reports.invalidDocument
                            : verifiedResult.isDraftWatermark
                              ? isAr
                                ? 'نسخة مسودة غير معتمدة نهائياً'
                                : 'Unofficial Draft Watermarked Record'
                              : verifiedResult.formType === 'student_profile_credential'
                                ? isAr
                                  ? 'بطاقة طالب موثقة — سجل سليم ومطابق'
                                  : 'Authentic Student Profile Credential'
                                : isAr
                                  ? 'وثيقة رسمية أصلية وموثقة — مطابقة للسجل'
                                  : 'Authentic & Certified Official Report'}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] opacity-85">
                        {verifiedResult.signatureVerified && verifiedResult.signatureAlgorithm && (
                          <>
                            <span className="inline-flex items-center gap-1 font-mono">
                              <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{verifiedResult.signatureAlgorithm}</span>
                            </span>
                            <span aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="font-mono tabular-nums">
                          {verifiedResult.serialNo || lastScannedToken.slice(0, 18)}
                        </span>
                      </div>
                    </div>
                  </div>
                </div>

                {verifiedResult.revoked && (
                  <div className="rounded border border-red-200 bg-white/85 p-3 text-red-950 space-y-1">
                    <div>
                      <span className="font-semibold">
                        {isAr ? 'تاريخ الإلغاء: ' : 'Revoked At: '}
                      </span>
                      <span className="font-mono tabular-nums">
                        {verifiedResult.revokedAt
                          ? formatDateTimeEn(verifiedResult.revokedAt, isAr)
                          : '—'}
                      </span>
                    </div>
                    {verifiedResult.revokedReason && (
                      <div>
                        <span className="font-semibold">{isAr ? 'السبب: ' : 'Reason: '}</span>
                        <span>{verifiedResult.revokedReason}</span>
                      </div>
                    )}
                  </div>
                )}

                {(verifiedResult.valid || verifiedResult.revoked) && verifiedResult.hash && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-2.5 pt-3 border-t border-slate-900/10 text-slate-800">
                    {verifiedResult.formType && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'نوع الوثيقة: ' : 'Document Type: '}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {isAr
                            ? REPORT_FORM_LABELS[verifiedResult.formType as ReportFormType]?.ar ??
                              verifiedResult.formType
                            : REPORT_FORM_LABELS[verifiedResult.formType as ReportFormType]?.en ??
                              verifiedResult.formType}
                        </span>
                      </div>
                    )}

                    {verifiedResult.registrationNo && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'رقم القيد: ' : 'Reg. No.: '}
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {verifiedResult.registrationNo}
                        </span>
                      </div>
                    )}

                    {(verifiedResult.studentNameAr || verifiedResult.studentNameEn) && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'اسم الطالب: ' : 'Student: '}
                        </span>
                        <span className="font-semibold text-slate-900">
                          {isAr ? verifiedResult.studentNameAr : verifiedResult.studentNameEn}
                        </span>
                      </div>
                    )}

                    {(verifiedResult.collegeNameAr || verifiedResult.collegeNameEn) && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'الكلية والقسم: ' : 'College & Dept: '}
                        </span>
                        <span>
                          {isAr
                            ? `${verifiedResult.collegeNameAr ?? ''} — ${verifiedResult.departmentNameAr ?? ''}`
                            : `${verifiedResult.collegeNameEn ?? ''} — ${verifiedResult.departmentNameEn ?? ''}`}
                        </span>
                      </div>
                    )}

                    {(verifiedResult.programNameAr || verifiedResult.programNameEn) && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'البرنامج العلمي: ' : 'Program: '}
                        </span>
                        <span>
                          {isAr ? verifiedResult.programNameAr : verifiedResult.programNameEn}
                          {verifiedResult.degreeTrack &&
                          DEGREE_TRACK_LABELS[verifiedResult.degreeTrack as DegreeTrack]
                            ? ` (${
                                isAr
                                  ? DEGREE_TRACK_LABELS[verifiedResult.degreeTrack as DegreeTrack].ar
                                  : DEGREE_TRACK_LABELS[verifiedResult.degreeTrack as DegreeTrack].en
                              })`
                            : ''}
                        </span>
                      </div>
                    )}

                    {verifiedResult.studentState &&
                      LIFECYCLE_LABELS[verifiedResult.studentState as StudentLifecycleState] && (
                        <div>
                          <span className="text-slate-500">
                            {isAr ? 'الوضع اللائحي: ' : 'Standing: '}
                          </span>
                          <span className="font-medium">
                            {isAr
                              ? LIFECYCLE_LABELS[
                                  verifiedResult.studentState as StudentLifecycleState
                                ].ar
                              : LIFECYCLE_LABELS[
                                  verifiedResult.studentState as StudentLifecycleState
                                ].en}
                          </span>
                        </div>
                      )}

                    {verifiedResult.courseCode && (
                      <div>
                        <span className="text-slate-500">{isAr ? 'المقرر: ' : 'Course: '}</span>
                        <span className="font-mono font-semibold">{verifiedResult.courseCode}</span>{' '}
                        <span>
                          {isAr ? verifiedResult.courseTitleAr : verifiedResult.courseTitleEn}
                        </span>
                      </div>
                    )}

                    {(typeof verifiedResult.cumulativeGpa === 'number' || verifiedResult.gpaMasked) && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'المعدل التراكمي: ' : 'GPA: '}
                        </span>
                        {verifiedResult.gpaMasked ? (
                          <span className="font-medium text-amber-800">
                            {isAr ? 'محجوب لوجود حجز مالي' : 'Masked (Financial Hold)'}
                          </span>
                        ) : (
                          <span className="font-mono tabular-nums font-semibold">
                            {verifiedResult.cumulativeGpa?.toFixed(2)}%
                            {verifiedResult.appreciationAr || verifiedResult.appreciationEn
                              ? ` (${
                                  isAr
                                    ? verifiedResult.appreciationAr
                                    : verifiedResult.appreciationEn
                                })`
                              : ''}
                          </span>
                        )}
                      </div>
                    )}

                    {typeof verifiedResult.earnedCredits === 'number' &&
                      typeof verifiedResult.requiredCredits === 'number' && (
                        <div>
                          <span className="text-slate-500">
                            {isAr ? 'الوحدات المنجزة: ' : 'Credits: '}
                          </span>
                          <span className="font-mono tabular-nums font-semibold">
                            {verifiedResult.earnedCredits} / {verifiedResult.requiredCredits}
                          </span>
                        </div>
                      )}

                    {verifiedResult.decreeRef && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'رقم القرار / المرجع: ' : 'Decree Ref: '}
                        </span>
                        <span className="font-mono tabular-nums font-medium">
                          {verifiedResult.decreeRef}
                        </span>
                      </div>
                    )}

                    {verifiedResult.issuedAt && (
                      <div>
                        <span className="text-slate-500">
                          {isAr ? 'تاريخ الإصدار: ' : 'Issued At: '}
                        </span>
                        <span className="font-mono tabular-nums">
                          {formatDateTimeEn(verifiedResult.issuedAt, isAr)}
                        </span>
                      </div>
                    )}

                    {(verifiedResult.thesisTitleAr || verifiedResult.thesisTitleEn) && (
                      <div className="sm:col-span-2">
                        <span className="text-slate-500">
                          {isAr ? 'عنوان الرسالة: ' : 'Thesis Title: '}
                        </span>
                        <span className="font-medium">
                          {isAr ? verifiedResult.thesisTitleAr : verifiedResult.thesisTitleEn}
                        </span>
                        {verifiedResult.defenseVerdict &&
                          VERDICT_LABELS[verifiedResult.defenseVerdict as DefenseVerdict] && (
                            <span className="text-slate-600">
                              {' · '}
                              {isAr
                                ? VERDICT_LABELS[verifiedResult.defenseVerdict as DefenseVerdict].ar
                                : VERDICT_LABELS[verifiedResult.defenseVerdict as DefenseVerdict].en}
                            </span>
                          )}
                      </div>
                    )}

                    <div className="sm:col-span-2 rounded border border-slate-200 bg-white/85 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex items-center gap-1.5 font-medium text-slate-800">
                        <Database
                          className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                          aria-hidden="true"
                        />
                        <span>
                          {verifiedResult.liveDbMatched
                            ? isAr
                              ? verifiedResult.liveDbNoteAr || 'مطابقة حية مع قاعدة البيانات الحالية'
                              : verifiedResult.liveDbNoteEn || 'Live database state matched'
                            : isAr
                              ? verifiedResult.liveDbNoteAr ||
                                'الوثيقة أصلية وقت الإصدار مع وجود تحديث لاحق في السجل الحي'
                              : verifiedResult.liveDbNoteEn ||
                                'Authentic snapshot; live DB updated since issuance'}
                        </span>
                      </div>
                      {typeof verifiedResult.verificationCount === 'number' && (
                        <span className="font-mono tabular-nums text-slate-600">
                          {isAr
                            ? `عمليات التحقق: ${formatNumberEn(verifiedResult.verificationCount)}`
                            : `Checks: ${formatNumberEn(verifiedResult.verificationCount)}`}
                        </span>
                      )}
                    </div>

                    <div className="sm:col-span-2 font-mono text-[10px] text-slate-500 break-all">
                      SHA-256: {verifiedResult.hash}
                    </div>
                  </div>
                )}
              </div>

              {/* Action Bar for Scanned Document */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={handleScanAnother}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RotateCcw className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                  <span>{isAr ? 'مسح وثيقة أخرى' : 'Scan Next Report'}</span>
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  {isInspectableStudentDoc && verifiedResult.hash && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetHash = verifiedResult.hash!;
                        onClose();
                        onInspectDocument?.(targetHash);
                      }}
                      className="min-h-[42px] inline-flex items-center gap-2 rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                    >
                      <Eye className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        {isAr ? 'فتح النسخة الأرشيفية والطباعة' : 'Open Archival Copy / Print'}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onClose}
                    className="btn-brand min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'إغلاق' : 'Done'}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Live Device Camera Viewfinder */}
              <div className="relative rounded-xl border border-slate-200 bg-slate-950 overflow-hidden aspect-[4/3] sm:aspect-video flex items-center justify-center">
                <video
                  ref={videoRef}
                  muted
                  playsInline
                  autoPlay
                  className={`w-full h-full object-cover block ${
                    cameraState === 'active' || cameraState === 'paused'
                      ? 'opacity-100'
                      : 'opacity-0'
                  }`}
                />

                {/* Viewfinder Target Reticle & Sweep Beam */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative w-52 h-52 sm:w-60 sm:h-60 rounded-lg border border-white/25 overflow-hidden">
                      <span className="absolute top-0 start-0 w-6 h-6 border-t-2 border-s-2 border-emerald-400" />
                      <span className="absolute top-0 end-0 w-6 h-6 border-t-2 border-e-2 border-emerald-400" />
                      <span className="absolute bottom-0 start-0 w-6 h-6 border-b-2 border-s-2 border-emerald-400" />
                      <span className="absolute bottom-0 end-0 w-6 h-6 border-b-2 border-e-2 border-emerald-400" />
                      {cameraState === 'active' && !verifying && (
                        <div className="qr-scan-beam absolute inset-x-2 top-1/2 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
                      )}
                    </div>
                  </div>
                )}

                {/* Top Camera Controls Overlay */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="absolute top-0 inset-x-0 bg-gradient-to-b from-slate-950/80 via-slate-950/35 to-transparent p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {cameras.length > 1 && (
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900/80 border border-white/20 px-2.5 py-1.5 text-xs text-white">
                          <SwitchCamera
                            className="w-3.5 h-3.5 text-emerald-300 shrink-0"
                            aria-hidden="true"
                          />
                          <select
                            aria-label={isAr ? 'تبديل الكاميرا' : 'Switch camera'}
                            value={selectedDeviceId}
                            onChange={(e) => {
                              setSelectedDeviceId(e.target.value);
                              void startCamera(e.target.value);
                            }}
                            className="bg-transparent text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 rounded max-w-[150px]"
                          >
                            {cameras.map((cam, idx) => (
                              <option
                                key={cam.deviceId || idx}
                                value={cam.deviceId}
                                className="text-slate-900 bg-white"
                              >
                                {cam.label || `${isAr ? 'كاميرا' : 'Camera'} ${idx + 1}`}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      {torchSupported && (
                        <button
                          type="button"
                          onClick={() => void toggleTorch()}
                          aria-pressed={torchEnabled}
                          className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                            torchEnabled
                              ? 'border-amber-400 bg-amber-500 text-slate-950'
                              : 'border-white/25 bg-slate-900/80 text-white hover:bg-slate-800'
                          }`}
                        >
                          <Flashlight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'الفلاش' : 'Torch'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={togglePause}
                        className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-slate-900/80 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                      >
                        {cameraState === 'paused' ? (
                          <>
                            <Play
                              className="w-3.5 h-3.5 text-emerald-300 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{isAr ? 'استئناف' : 'Resume'}</span>
                          </>
                        ) : (
                          <>
                            <Pause
                              className="w-3.5 h-3.5 text-amber-300 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{isAr ? 'إيقاف مؤقت' : 'Pause'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Live Scan Prompt */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="pointer-events-none absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent px-4 py-3 flex items-center justify-between gap-2 text-xs text-white">
                    <span className="font-medium">
                      {verifying
                        ? isAr
                          ? 'جاري مطابقة الوثيقة والتوقيع مع قاعدة البيانات...'
                          : 'Verifying document signature against live database...'
                        : cameraState === 'paused'
                          ? isAr
                            ? 'المسح متوقف مؤقتاً'
                            : 'Camera scanning paused'
                          : isAr
                            ? 'ضع رمز QR المطبوع على التقرير داخل الإطار للقراءة التلقائية'
                            : 'Align the printed report QR inside the frame for instant check'}
                    </span>
                    <span className="font-mono text-[11px] text-emerald-300 whitespace-nowrap shrink-0">
                      QR · SHA-256
                    </span>
                  </div>
                )}

                {cameraState === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white bg-slate-950/90">
                    <Camera className="w-8 h-8 text-emerald-400" aria-hidden="true" />
                    <p className="text-sm font-medium">
                      {isAr ? 'جاري تفعيل كاميرا الجهاز...' : 'Activating device camera...'}
                    </p>
                  </div>
                )}

                {cameraState === 'error' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center bg-slate-900 text-white">
                    <CameraOff className="w-8 h-8 text-amber-400" aria-hidden="true" />
                    <p className="text-xs text-slate-200 max-w-md leading-relaxed">
                      {cameraError}
                    </p>
                    <button
                      type="button"
                      onClick={() => void startCamera()}
                      className="btn-brand min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium"
                    >
                      <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{isAr ? 'إعادة تشغيل الكاميرا' : 'Retry Camera'}</span>
                    </button>
                  </div>
                )}
              </div>

              <canvas ref={canvasRef} className="hidden" />

              {scanError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle
                      className="w-4 h-4 text-red-700 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{scanError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setScanError(null);
                      resetLastScan();
                      if (cameraState !== 'active') void startCamera();
                    }}
                    className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap shrink-0"
                  >
                    {isAr ? 'محاولة مجدداً' : 'Try Again'}
                  </button>
                </div>
              )}

              {/* Accessible Fallbacks: Image Upload & Manual Serial / URL Entry */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={verifying}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <ImageUp className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                    <span>
                      {isAr ? 'قراءة QR من صورة ممسوحة' : 'Scan QR from Image File'}
                    </span>
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    capture="environment"
                    onChange={handleImageUpload}
                    aria-hidden="true"
                    tabIndex={-1}
                    aria-label={isAr ? 'تحميل صورة رمز QR' : 'Upload QR image'}
                    className="hidden"
                  />

                  <button
                    type="button"
                    aria-expanded={showManualFallback}
                    onClick={() => setShowManualFallback((v) => !v)}
                    className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <KeyRound className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                    <span>
                      {showManualFallback
                        ? isAr
                          ? 'إخفاء الإدخال اليدوي'
                          : 'Hide Manual Entry'
                        : isAr
                          ? 'إدخال الرقم المتسلسل / SHA-256 يدوياً'
                          : 'Enter Serial / Hash / URL'}
                    </span>
                  </button>
                </div>

                {showManualFallback && (
                  <form
                    onSubmit={handleManualSubmit}
                    className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="text"
                      dir="ltr"
                      value={manualInput}
                      onChange={(e) => setManualInput(e.target.value)}
                      aria-label={
                        isAr
                          ? 'الرقم المتسلسل أو بصمة SHA-256 أو رابط التحقق'
                          : 'Document serial, SHA-256 hash, or verification URL'
                      }
                      placeholder={
                        isAr
                          ? 'مثال: GRAD-2026-... أو رابط ?verify=...'
                          : 'e.g., GRAD-2026-... or ?verify=...'
                      }
                      className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={verifying || !manualInput.trim()}
                      className="btn-brand min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {verifying
                          ? isAr
                            ? 'جاري التحقق...'
                            : 'Verifying...'
                          : isAr
                            ? 'تحقق الآن'
                            : 'Verify Now'}
                      </span>
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
