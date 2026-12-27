import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Clock,
  Flashlight,
  ImageUp,
  KeyRound,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AttendanceCheckInMethod,
  AttendanceStatus,
  AttendanceVerificationFlag,
  StudentAttendanceOverview,
} from '../../types/sis';
import { decodeQrFromImageFile, useQrCameraScanner } from '../../hooks/useQrCameraScanner';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { AnimatedTaskCheckmark } from '../ui/MicroInteractions';

export interface QrOverlayCheckInSuccess {
  sessionId: string;
  recordId: string;
  courseCode?: string;
  courseTitleAr?: string;
  courseTitleEn?: string;
  sessionNumber?: number;
  termCode?: string;
  sectionCode?: string;
  status: AttendanceStatus;
  checkInMethod?: AttendanceCheckInMethod;
  verificationFlag?: AttendanceVerificationFlag;
  checkedInAt: string;
}

interface StudentQrScannerOverlayProps {
  isOpen: boolean;
  studentId: string;
  openSessions?: StudentAttendanceOverview['openSessions'];
  onClose: () => void;
  onCheckedIn: (result: QrOverlayCheckInSuccess) => void | Promise<void>;
}

const ATD_QR_EXTRACT_RE = /ATDQR1\.[A-Za-z0-9_-]{3,80}\.\d{1,12}\.[A-Za-z0-9_-]{20,64}/;

function parseScannedPayload(raw: string):
  | { kind: 'ATDQR'; token: string }
  | { kind: 'STUQR' }
  | { kind: 'SIX_DIGIT'; code: string }
  | { kind: 'UNRECOGNIZED' } {
  const trimmed = raw.trim();
  if (!trimmed) return { kind: 'UNRECOGNIZED' };

  const atdMatch = ATD_QR_EXTRACT_RE.exec(trimmed);
  if (atdMatch) {
    return { kind: 'ATDQR', token: atdMatch[0] };
  }

  if (trimmed.includes('qrToken=')) {
    try {
      const url = new URL(
        trimmed.startsWith('http') ? trimmed : `https://local/${trimmed.replace(/^\/+/, '')}`
      );
      const q = url.searchParams.get('qrToken') || url.searchParams.get('token') || '';
      const qMatch = ATD_QR_EXTRACT_RE.exec(q);
      if (qMatch) {
        return { kind: 'ATDQR', token: qMatch[0] };
      }
    } catch {
      // Ignore malformed URL
    }
  }

  if (trimmed.startsWith('STUQR1.') || trimmed.includes('verify=STUQR1.')) {
    return { kind: 'STUQR' };
  }

  if (/^\d{6}$/.test(trimmed)) {
    return { kind: 'SIX_DIGIT', code: trimmed };
  }

  return { kind: 'UNRECOGNIZED' };
}

export const StudentQrScannerOverlay: React.FC<StudentQrScannerOverlayProps> = ({
  isOpen,
  studentId,
  openSessions: propOpenSessions,
  onClose,
  onCheckedIn,
}) => {
  const { locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const submitInFlightRef = useRef(false);
  const submitTokenRef = useRef<(raw: string, source: 'camera' | 'image' | 'manual') => Promise<void>>(
    async () => {}
  );

  const [fetchedSessions, setFetchedSessions] = useState<StudentAttendanceOverview['openSessions']>(
    []
  );
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [successResult, setSuccessResult] = useState<QrOverlayCheckInSuccess | null>(null);
  const [showManualFallback, setShowManualFallback] = useState(false);
  const [sixDigitInput, setSixDigitInput] = useState('');
  const [announcement, setAnnouncement] = useState('');

  const openSessions = useMemo(
    () => (propOpenSessions && propOpenSessions.length > 0 ? propOpenSessions : fetchedSessions),
    [fetchedSessions, propOpenSessions]
  );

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
    scanningEnabled: isOpen && !successResult && !submitting,
    maxFrameWidth: 640,
    dedupeWindowMs: 3000,
    onDecode: (cleaned) => submitTokenRef.current(cleaned, 'camera'),
    unsupportedError: {
      ar: 'المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة (يتطلب سياق HTTPS آمن). يمكنك رفع صورة رمز QR أو إدخال الرمز السداسي أدناه.',
      en: 'Camera streaming is unavailable in this browser context. Upload a QR photo or enter the 6-digit code below.',
    },
    permissionDeniedError: {
      ar: 'تم رفض إذن الوصول إلى الكاميرا. اسمح بالوصول من إعدادات المتصفح ثم اضغط «إعادة تشغيل الكاميرا»، أو استخدم الخيارات البديلة أدناه.',
      en: 'Camera permission was denied. Allow camera access in your browser settings and retry, or use image upload / 6-digit code below.',
    },
    onStarted: () => {
      setAnnouncement(
        isAr
          ? 'كاميرا مسح رمز الحضور نشطة الآن. وجّه العدسة نحو رمز QR على شاشة الأستاذ.'
          : 'Attendance QR camera scanner is active. Aim at the projected QR code.'
      );
    },
  });

  const loadOpenSessions = useCallback(async () => {
    if (!studentId) return;
    setLoadingSessions(true);
    try {
      const res = await apiFetch<StudentAttendanceOverview>(
        `/api/v1/grad-studies/students/${encodeURIComponent(studentId)}/attendance`
      );
      if (res.ok) {
        setFetchedSessions(res.data.openSessions || []);
      }
    } finally {
      setLoadingSessions(false);
    }
  }, [apiFetch, studentId]);

  useEffect(() => {
    if (!openSessions.length) {
      setSelectedSessionId('');
      return;
    }
    setSelectedSessionId((prev) => {
      if (prev && openSessions.some((s) => s.sessionId === prev)) return prev;
      const unmarked = openSessions.find(
        (s) => s.myStatus === 'ABSENT' || s.myCheckInMethod === 'MANUAL'
      );
      return unmarked?.sessionId || openSessions[0].sessionId;
    });
  }, [openSessions]);

  const activeSession = useMemo(
    () => openSessions.find((s) => s.sessionId === selectedSessionId) || openSessions[0] || null,
    [openSessions, selectedSessionId]
  );

  useEffect(() => {
    if (!isOpen || !activeSession?.expiresAt) {
      setSecondsLeft(null);
      return;
    }
    const expMs = Date.parse(activeSession.expiresAt);
    if (!Number.isFinite(expMs)) {
      setSecondsLeft(null);
      return;
    }
    const tick = () => {
      setSecondsLeft(Math.max(0, Math.ceil((expMs - Date.now()) / 1000)));
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [activeSession?.expiresAt, isOpen]);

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
    setSuccessResult(null);
    setSixDigitInput('');
    setShowManualFallback(false);
    resetLastScan();

    void loadOpenSessions();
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
  }, [isOpen, loadOpenSessions, onClose, resetLastScan, startCamera, stopCamera]);

  const submitScannedToken = useCallback(
    async (raw: string, source: 'camera' | 'image' | 'manual') => {
      if (submitInFlightRef.current || successResult) return;

      const parsed = parseScannedPayload(raw);

      if (parsed.kind === 'STUQR') {
        setScanError(
          isAr
            ? 'هذا رمز بطاقة الطالب الشخصية (STUQR1). يرجى مسح رمز QR الدوّار الخاص بالمحاضرة (ATDQR1) المعروض على شاشة الأستاذ.'
            : 'That is a Student ID badge (STUQR1). Please scan the rotating Lecture Attendance QR (ATDQR1) projected by your instructor.'
        );
        return;
      }

      if (parsed.kind === 'UNRECOGNIZED') {
        if (source !== 'camera') {
          setScanError(
            isAr
              ? 'الرمز الممسوح غير معترف به كرمز جلسة حضور صالح (ATDQR1) أو رمز سداسي.'
              : 'Unrecognized QR payload. Please scan a valid ATDQR1 lecture QR code or enter the 6-digit code.'
          );
        }
        return;
      }

      submitInFlightRef.current = true;
      setSubmitting(true);
      setScanError(null);

      try {
        const res = await apiFetch<QrOverlayCheckInSuccess>(
          '/api/v1/grad-studies/attendance/checkin-qr',
          {
            method: 'POST',
            body: JSON.stringify(
              parsed.kind === 'ATDQR'
                ? { qrToken: parsed.token }
                : { sessionId: activeSession?.sessionId || undefined, sixDigitCode: parsed.code }
            ),
          }
        );

        if (!res.ok) {
          setScanError(
            res.errorMessage ||
              (isAr
                ? 'تعذر التحقق من رمز الحضور. تأكد من مسح الرمز الظاهر حالياً.'
                : 'Attendance verification failed. Scan the currently displayed rotating QR code.')
          );
          setAnnouncement(res.errorMessage || 'Check-in failed');
          return;
        }

        stopCamera();
        setSuccessResult(res.data);
        setAnnouncement(
          isAr
            ? `تم تسجيل حضورك بنجاح في ${res.data.courseCode || ''}`
            : `Checked in successfully for ${res.data.courseCode || ''}`
        );
        await onCheckedIn(res.data);
      } finally {
        submitInFlightRef.current = false;
        setSubmitting(false);
      }
    },
    [activeSession?.sessionId, apiFetch, isAr, onCheckedIn, stopCamera, successResult]
  );

  submitTokenRef.current = submitScannedToken;

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setScanError(null);
    try {
      const decoded = await decodeQrFromImageFile(file, {
        canvas: canvasRef.current,
        maxDim: 1024,
      });
      if (!decoded) {
        setScanError(
          isAr
            ? 'لم يتم العثور على رمز QR واضح في الصورة المرفوعة.'
            : 'No readable QR code found in the uploaded image.'
        );
        return;
      }
      await submitScannedToken(decoded, 'image');
    } catch {
      setScanError(
        isAr ? 'تعذر قراءة الصورة المحددة.' : 'Failed to decode the uploaded image.'
      );
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sixDigitInput.trim();
    if (!cleaned) return;
    await submitScannedToken(cleaned, 'manual');
  };

  const handleRetryScanning = () => {
    setScanError(null);
    resetLastScan();
    if (cameraState !== 'active') {
      void startCamera();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="student-qr-scanner-overlay-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
      className="no-print fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-0 sm:p-4"
    >
      <div className="w-full h-full sm:h-auto sm:max-h-[94vh] sm:max-w-xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col">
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
                id="student-qr-scanner-overlay-title"
                className="text-base font-bold text-slate-900 truncate"
              >
                {isAr
                  ? 'ماسح الحضور اللاتلامسي بالكاميرا'
                  : 'Contactless Lecture QR Scanner'}
              </h2>
              <p className="text-xs text-slate-600 truncate">
                {isAr
                  ? 'وجّه كاميرا الجهاز نحو رمز QR الدوّار على شاشة الأستاذ'
                  : 'Point your device camera at the rotating QR projected by your instructor'}
              </p>
            </div>
          </div>

          <button
            ref={closeBtnRef}
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق ماسح الحضور' : 'Close QR scanner overlay'}
            className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Active Lecture Context Strip */}
        <div className="border-b border-slate-200 bg-slate-50 px-5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          {loadingSessions && openSessions.length === 0 ? (
            <span className="text-slate-600">
              {isAr ? 'جاري التحقق من المحاضرات المفتوحة...' : 'Checking active lecture sessions...'}
            </span>
          ) : activeSession ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
              <span className="font-semibold text-emerald-800 whitespace-nowrap">
                {isAr ? 'محاضرة مفتوحة' : 'Open Lecture'}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              {openSessions.length > 1 ? (
                <select
                  aria-label={isAr ? 'اختر الجلسة المفتوحة' : 'Select open session'}
                  value={activeSession.sessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-800"
                >
                  {openSessions.map((os) => (
                    <option key={os.sessionId} value={os.sessionId}>
                      {os.courseCode} · {os.sectionCode} · #{formatNumberEn(os.sessionNumber)}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono font-semibold text-slate-900 truncate">
                  {activeSession.courseCode} · {activeSession.sectionCode} · #
                  {formatNumberEn(activeSession.sessionNumber)}
                </span>
              )}
              {secondsLeft !== null && (
                <>
                  <span aria-hidden="true" className="text-slate-400">·</span>
                  <span className="inline-flex items-center gap-1 font-mono tabular-nums text-slate-700">
                    <Clock className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                    {String(Math.floor(secondsLeft / 60)).padStart(2, '0')}:
                    {String(secondsLeft % 60).padStart(2, '0')}
                  </span>
                </>
              )}
            </div>
          ) : (
            <span className="text-slate-600">
              {isAr
                ? 'لا تظهر جلسات مفتوحة حالياً — يمكنك المسح مباشرة فور عرض الرمز'
                : 'No open session listed yet — you can scan as soon as the instructor projects the QR'}
            </span>
          )}

          <button
            type="button"
            onClick={() => void loadOpenSessions()}
            className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 hover:underline whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${loadingSessions ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {successResult ? (
            /* Verified Contactless Check-In Confirmation Screen */
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-6 space-y-5 text-center">
              <div className="mx-auto w-14 h-14 rounded-full bg-emerald-100/80 text-emerald-800 flex items-center justify-center">
                <AnimatedTaskCheckmark checked size="xl" animateOnMount />
              </div>

              <div className="space-y-1.5">
                <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
                  <span>
                    {successResult.status === 'LATE'
                      ? isAr
                        ? 'تم تسجيل الحضور (متأخر ضمن المهلة)'
                        : 'Checked In (Late Within Grace Window)'
                      : isAr
                        ? 'تم تسجيل الحضور بنجاح (بالـ QR الدوّار)'
                        : 'Checked In Successfully (Rotating QR)'}
                  </span>
                </div>
                <h3 className="text-lg font-bold text-slate-900">
                  {successResult.courseCode ? (
                    <>
                      <span className="font-mono">{successResult.courseCode}</span>
                      {(successResult.courseTitleAr || successResult.courseTitleEn) && (
                        <>
                          {' · '}
                          {isAr
                            ? successResult.courseTitleAr || successResult.courseTitleEn
                            : successResult.courseTitleEn || successResult.courseTitleAr}
                        </>
                      )}
                    </>
                  ) : isAr ? (
                    'تأكيد الحضور في المحاضرة'
                  ) : (
                    'Lecture Check-In Recorded'
                  )}
                </h3>
                <p className="text-xs text-slate-600 font-mono tabular-nums">
                  {successResult.sectionCode || 'SEC-A'}
                  {successResult.sessionNumber
                    ? ` · #${formatNumberEn(successResult.sessionNumber)}`
                    : ''}
                  {' · '}
                  {formatDateTimeEn(successResult.checkedInAt, isAr, {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 text-xs text-slate-700">
                {isAr
                  ? 'تم إرسال تسجيلك لحظياً إلى كشف التحضير الحي لدى أستاذ المقرر للاعتماد النهائي قبل احتساب نسب القرار (501).'
                  : 'Your check-in has been pushed to your instructor’s live verification roster prior to Decree 501 finalization.'}
              </div>

              <button
                type="button"
                onClick={onClose}
                className="btn-brand w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-semibold"
              >
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'تم والعودة لبوابة الطالب' : 'Done & Return to Portal'}</span>
              </button>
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
                    cameraState === 'active' || cameraState === 'paused' ? 'opacity-100' : 'opacity-0'
                  }`}
                />

                {/* Viewfinder Architectural Reticle & Sweep Beam */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div className="relative w-48 h-48 sm:w-56 sm:h-56 rounded-lg border border-white/25 overflow-hidden">
                      <span className="absolute top-0 start-0 w-6 h-6 border-t-2 border-s-2 border-emerald-400" />
                      <span className="absolute top-0 end-0 w-6 h-6 border-t-2 border-e-2 border-emerald-400" />
                      <span className="absolute bottom-0 start-0 w-6 h-6 border-b-2 border-s-2 border-emerald-400" />
                      <span className="absolute bottom-0 end-0 w-6 h-6 border-b-2 border-e-2 border-emerald-400" />
                      {cameraState === 'active' && !submitting && (
                        <div className="qr-scan-beam absolute inset-x-2 top-1/2 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent" />
                      )}
                    </div>
                  </div>
                )}

                {/* Top Camera Controls Overlay with Measured Contrast Scrim */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="absolute top-0 inset-x-0 bg-gradient-to-b from-slate-950/80 via-slate-950/35 to-transparent p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {cameras.length > 1 && (
                        <label className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900/80 border border-white/20 px-2.5 py-1.5 text-xs text-white">
                          <SwitchCamera className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                          <select
                            aria-label={isAr ? 'تبديل الكاميرا' : 'Switch camera'}
                            value={selectedDeviceId}
                            onChange={(e) => {
                              setSelectedDeviceId(e.target.value);
                              void startCamera(e.target.value);
                            }}
                            className="bg-transparent text-xs text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 rounded max-w-[140px]"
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
                            <Play className="w-3.5 h-3.5 text-emerald-300 shrink-0" aria-hidden="true" />
                            <span>{isAr ? 'استئناف' : 'Resume'}</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
                            <span>{isAr ? 'إيقاف مؤقت' : 'Pause'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {/* Bottom Live Scan Prompt with Measured Scrim */}
                {(cameraState === 'active' || cameraState === 'paused') && (
                  <div className="pointer-events-none absolute bottom-0 inset-x-0 bg-gradient-to-t from-slate-950/90 via-slate-950/50 to-transparent px-4 py-3 flex items-center justify-between gap-2 text-xs text-white">
                    <span className="font-medium">
                      {submitting
                        ? isAr
                          ? 'جاري التحقق من التوقيع التشفيري وتسجيل الحضور...'
                          : 'Verifying cryptographic token and recording attendance...'
                        : cameraState === 'paused'
                          ? isAr
                            ? 'المسح متوقف مؤقتاً'
                            : 'Camera scanning paused'
                          : isAr
                            ? 'ضع رمز QR داخل الإطار للمسح التلقائي الفوري'
                            : 'Align the lecture QR inside the frame for instant check-in'}
                    </span>
                    <span className="font-mono text-[11px] text-emerald-300 whitespace-nowrap shrink-0">
                      ATDQR1 · HMAC
                    </span>
                  </div>
                )}

                {/* Starting / Camera Permission Error State */}
                {cameraState === 'starting' && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-white bg-slate-950/90">
                    <Camera className="w-8 h-8 text-emerald-400" aria-hidden="true" />
                    <p className="text-sm font-medium">
                      {isAr
                        ? 'جاري تفعيل كاميرا الجهاز...'
                        : 'Activating device camera...'}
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

              {/* Server / Payload Verification Error Banner */}
              {scanError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                    <span>{scanError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={handleRetryScanning}
                    className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap shrink-0"
                  >
                    {isAr ? 'مسح الرمز الجديد' : 'Scan Again'}
                  </button>
                </div>
              )}

              {/* Accessible Fallback Controls: Image Upload + 6-Digit Numeric Entry */}
              <div className="border-t border-slate-200 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => fileInputRef.current?.click()}
                    className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                  >
                    <ImageUp className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'مسح من صورة أو لقطة QR' : 'Scan from QR Photo'}</span>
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
                          ? 'إخفاء الرمز السداسي'
                          : 'Hide 6-Digit Entry'
                        : isAr
                          ? 'إدخال الرمز السداسي يدوياً'
                          : 'Enter 6-Digit Code'}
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
                      inputMode="numeric"
                      value={sixDigitInput}
                      onChange={(e) => setSixDigitInput(e.target.value)}
                      aria-label={isAr ? 'الرمز السداسي أو نص ATDQR1' : '6-digit code or ATDQR1 token'}
                      placeholder={
                        isAr ? 'مثال: 482910 أو ATDQR1....' : 'e.g., 482910 or ATDQR1...'
                      }
                      className="flex-1 min-h-[40px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                    />
                    <button
                      type="submit"
                      disabled={submitting || !sixDigitInput.trim()}
                      className="btn-brand min-h-[40px] inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        {submitting
                          ? isAr
                            ? 'جاري التحقق...'
                            : 'Verifying...'
                          : isAr
                            ? 'تسجيل حضوري'
                            : 'Check In'}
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
