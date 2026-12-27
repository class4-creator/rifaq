import React, { useCallback, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  ImageUp,
  Pause,
  Play,
  ScanLine,
  SwitchCamera,
} from 'lucide-react';
import { decodeQrFromImageFile, useQrCameraScanner } from '../../hooks/useQrCameraScanner';

interface LiveQrScannerProps {
  mode: 'student_badge' | 'session_qr';
  isAr: boolean;
  disabled?: boolean;
  busy?: boolean;
  onDetected: (rawValue: string) => void | Promise<void>;
  placeholderAr?: string;
  placeholderEn?: string;
}

export const LiveQrScanner: React.FC<LiveQrScannerProps> = ({
  mode,
  isAr,
  disabled = false,
  busy = false,
  onDetected,
  placeholderAr,
  placeholderEn,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const lastScanRef = useRef<{ value: string; ts: number }>({ value: '', ts: 0 });

  const [manualInput, setManualInput] = useState('');
  const [autoSubmitQr, setAutoSubmitQr] = useState(true);
  const [lastDetectedPreview, setLastDetectedPreview] = useState<string | null>(null);

  const emitDetection = useCallback(
    async (raw: string) => {
      const cleaned = raw.trim();
      if (!cleaned || disabled) return;
      const now = Date.now();
      if (
        lastScanRef.current.value === cleaned &&
        now - lastScanRef.current.ts < 2500
      ) {
        return;
      }
      lastScanRef.current = { value: cleaned, ts: now };
      setLastDetectedPreview(
        cleaned.length > 36 ? `${cleaned.slice(0, 18)}…${cleaned.slice(-10)}` : cleaned
      );
      await onDetected(cleaned);
    },
    [disabled, onDetected]
  );

  const {
    videoRef,
    canvasRef,
    cameraState,
    cameraError,
    setCameraError,
    cameras,
    selectedDeviceId,
    setSelectedDeviceId,
    startCamera,
    stopCamera,
    togglePause,
  } = useQrCameraScanner({
    isAr,
    scanningEnabled: !disabled,
    scanIntervalMs: 160,
    maxFrameWidth: 640,
    invertEveryNFrames: 0,
    dedupeWindowMs: 0,
    onDecode: emitDetection,
    unsupportedError: {
      ar: 'المتصفح الحالي لا يدعم الوصول إلى الكاميرا. استخدم رفع صورة QR أو الماسح الضوئي اليدوي.',
      en: 'Camera access is not supported in this browser context. Use QR image upload or manual/USB input.',
    },
    permissionDeniedError: {
      ar: 'تم رفض إذن الكاميرا. يمكنك رفع صورة QR أو استخدام الماسح اليدوي.',
      en: 'Camera permission was denied. You can upload a QR image or use USB/manual entry.',
    },
  });

  const cameraActive = cameraState === 'active' || cameraState === 'paused';
  const cameraPaused = cameraState === 'paused';

  const handleImageFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCameraError(null);

    try {
      const decoded = await decodeQrFromImageFile(file, {
        canvas: canvasRef.current,
        maxDim: 1024,
      });
      if (!decoded) {
        setCameraError(
          isAr
            ? 'لم يتم العثور على رمز QR واضح في الصورة المرفوعة.'
            : 'No readable QR code found in the uploaded image.'
        );
        return;
      }
      await emitDetection(decoded);
    } catch {
      setCameraError(
        isAr
          ? 'تعذر قراءة ملف الصورة المرفق.'
          : 'Failed to decode uploaded QR image.'
      );
    }
  };

  const handleManualInputChange = (val: string) => {
    setManualInput(val);
    if (!autoSubmitQr || disabled || busy) return;
    const trimmed = val.trim();
    const looksCompleteQr =
      mode === 'student_badge'
        ? (trimmed.startsWith('STUQR1.') || trimmed.includes('verify=STUQR1.')) &&
          trimmed.split('.').length >= 3 &&
          trimmed.length >= 42
        : /^ATDQR1\.[A-Za-z0-9_-]{3,80}\.\d{1,12}\.[A-Za-z0-9_-]{20,64}$/.test(trimmed);

    if (looksCompleteQr) {
      setManualInput('');
      void emitDetection(trimmed);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualInput.trim();
    if (!trimmed || disabled || busy) return;
    setManualInput('');
    await emitDetection(trimmed);
  };

  const defaultPlaceholder =
    mode === 'student_badge'
      ? isAr
        ? 'امسح بطاقة الطالب (STUQR1) أو أدخل رقم القيد مثل 2024-CS-M001'
        : 'Scan STUQR1 badge, paste verify URL, or enter Reg No (e.g., 2024-CS-M001)'
      : isAr
        ? 'امسح رمز الجلسة (ATDQR1) أو أدخل الرمز السداسي'
        : 'Scan ATDQR1 token or enter 6-digit session code';

  return (
    <div className="space-y-3">
      {/* Camera & Image Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {!cameraActive ? (
            <button
              type="button"
              disabled={disabled}
              onClick={() => void startCamera()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Camera className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'تشغيل كاميرا المسح' : 'Start Live Camera'}</span>
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={togglePause}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                {cameraPaused ? (
                  <Play className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                ) : (
                  <Pause className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                )}
                <span>
                  {cameraPaused
                    ? isAr
                      ? 'استئناف المسح'
                      : 'Resume'
                    : isAr
                      ? 'إيقاف مؤقت'
                      : 'Pause'}
                </span>
              </button>

              <button
                type="button"
                onClick={stopCamera}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
              >
                <CameraOff className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'إغلاق الكاميرا' : 'Stop Camera'}</span>
              </button>
            </>
          )}

          <button
            type="button"
            disabled={disabled || busy}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <ImageUp className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>{isAr ? 'مسح من صورة QR' : 'Decode QR Image'}</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            onChange={handleImageFileUpload}
            aria-hidden="true"
            tabIndex={-1}
            aria-label={isAr ? 'تحميل صورة رمز QR' : 'Upload QR image'}
            className="hidden"
          />
        </div>

        <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={autoSubmitQr}
            onChange={(e) => setAutoSubmitQr(e.target.checked)}
            className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
          />
          <span>
            {isAr ? 'تحقق تلقائي فور قراءة QR' : 'Auto-verify on QR read'}
          </span>
        </label>
      </div>

      {/* Camera Selection if >1 camera */}
      {cameraActive && cameras.length > 1 && (
        <div className="flex items-center gap-2">
          <SwitchCamera className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
          <select
            aria-label={isAr ? 'تبديل الكاميرا' : 'Switch camera'}
            value={selectedDeviceId}
            onChange={(e) => {
              setSelectedDeviceId(e.target.value);
              void startCamera(e.target.value);
            }}
            className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-700"
          >
            {cameras.map((cam, idx) => (
              <option key={cam.deviceId || idx} value={cam.deviceId}>
                {cam.label || `${isAr ? 'كاميرا' : 'Camera'} ${idx + 1}`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Live Video Viewfinder */}
      {cameraActive && (
        <div className="relative rounded-lg border border-slate-300 bg-slate-950 overflow-hidden">
          <video
            ref={videoRef}
            muted
            playsInline
            className="w-full max-h-60 object-cover block"
          />
          {/* Clean Architectural Corner Reticle */}
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="relative w-40 h-40 border border-white/30 rounded-md">
              <span className="absolute -top-0.5 -start-0.5 w-4 h-4 border-t-2 border-s-2 border-emerald-400" />
              <span className="absolute -top-0.5 -end-0.5 w-4 h-4 border-t-2 border-e-2 border-emerald-400" />
              <span className="absolute -bottom-0.5 -start-0.5 w-4 h-4 border-b-2 border-s-2 border-emerald-400" />
              <span className="absolute -bottom-0.5 -end-0.5 w-4 h-4 border-b-2 border-e-2 border-emerald-400" />
            </div>
          </div>
          <div className="absolute bottom-2 inset-x-3 flex items-center justify-between text-[11px] text-white/90 bg-slate-950/70 px-2.5 py-1 rounded">
            <span className="font-medium">
              {cameraPaused
                ? isAr
                  ? 'المسح متوقف مؤقتاً'
                  : 'Scanner Paused'
                : isAr
                  ? 'وجّه الكاميرا نحو رمز QR...'
                  : 'Aim camera at QR code...'}
            </span>
            {lastDetectedPreview && (
              <span className="font-mono text-emerald-300 truncate max-w-[160px]">
                {lastDetectedPreview}
              </span>
            )}
          </div>
        </div>
      )}

      <canvas ref={canvasRef} className="hidden" />

      {cameraError && (
        <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
          {cameraError}
        </div>
      )}

      {/* Rapid Hardware Scanner / Paste / Manual Fallback Input */}
      <form onSubmit={handleManualSubmit} className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <ScanLine aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-2.5 start-3 pointer-events-none" />
          <input
            type="text"
            disabled={disabled}
            value={manualInput}
            onChange={(e) => handleManualInputChange(e.target.value)}
            aria-label={
              isAr
                ? placeholderAr || defaultPlaceholder
                : placeholderEn || defaultPlaceholder
            }
            placeholder={
              isAr
                ? placeholderAr || defaultPlaceholder
                : placeholderEn || defaultPlaceholder
            }
            className="w-full rounded-lg border border-slate-300 ps-9 pe-3 py-2 text-xs font-mono placeholder:text-slate-500 disabled:bg-slate-50"
          />
        </div>
        <button
          type="submit"
          disabled={disabled || busy || !manualInput.trim()}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>
            {busy
              ? isAr
                ? 'جاري التحقق...'
                : 'Verifying...'
              : mode === 'student_badge'
                ? isAr
                  ? 'تحقق ورصد فوري'
                  : 'Verify & Mark'
                : isAr
                  ? 'تسجيل الحضور'
                  : 'Check In'}
          </span>
        </button>
      </form>
    </div>
  );
};
