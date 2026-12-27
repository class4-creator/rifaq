import { useCallback, useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';

export type QrCameraState = 'stopped' | 'starting' | 'active' | 'paused' | 'error';

interface DetectedQrBarcode {
  rawValue?: string;
}

interface BarcodeDetectorInstance {
  detect(source: ImageBitmapSource): Promise<DetectedQrBarcode[]>;
}

type BarcodeDetectorCtor = new (opts?: { formats?: string[] }) => BarcodeDetectorInstance;

export async function decodeQrFromImageFile(
  file: File,
  options?: { canvas?: HTMLCanvasElement | null; maxDim?: number }
): Promise<string | null> {
  const bitmap = await createImageBitmap(file);
  try {
    const maxDim = options?.maxDim ?? 1280;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = options?.canvas ?? document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const hit = jsQR(imgData.data, w, h, { inversionAttempts: 'attemptBoth' });
    return hit?.data ?? null;
  } finally {
    bitmap.close();
  }
}

export interface UseQrCameraScannerOptions {
  isAr: boolean;
  scanningEnabled?: boolean;
  onDecode: (cleanedValue: string) => void | Promise<void>;
  dedupeWindowMs?: number;
  scanIntervalMs?: number;
  maxFrameWidth?: number;
  invertEveryNFrames?: number;
  unsupportedError?: { ar: string; en: string };
  permissionDeniedError?: { ar: string; en: string };
  onStarted?: () => void;
}

export function useQrCameraScanner({
  isAr,
  scanningEnabled = true,
  onDecode,
  dedupeWindowMs = 2500,
  scanIntervalMs = 150,
  maxFrameWidth = 640,
  invertEveryNFrames = 3,
  unsupportedError,
  permissionDeniedError,
  onStarted,
}: UseQrCameraScannerOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const detectorRef = useRef<BarcodeDetectorInstance | null>(null);
  const detectInFlightRef = useRef(false);
  const frameCountRef = useRef(0);
  const lastScanRef = useRef<{ value: string; ts: number }>({ value: '', ts: 0 });
  const selectedDeviceIdRef = useRef<string>('');
  const onDecodeRef = useRef(onDecode);
  onDecodeRef.current = onDecode;
  const onStartedRef = useRef(onStarted);
  onStartedRef.current = onStarted;

  const [cameraState, setCameraState] = useState<QrCameraState>('stopped');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);

  selectedDeviceIdRef.current = selectedDeviceId;

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup errors
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setTorchSupported(false);
    setTorchEnabled(false);
    setCameraState('stopped');
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const startCamera = useCallback(
    async (deviceIdOverride?: string) => {
      setCameraError(null);
      setCameraState('starting');

      if (
        typeof navigator === 'undefined' ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        setCameraState('error');
        setCameraError(
          isAr
            ? unsupportedError?.ar ||
                'المتصفح الحالي لا يدعم تشغيل الكاميرا مباشرة (يتطلب سياق HTTPS آمن). يمكنك رفع صورة لرمز QR أو استخدام الإدخال اليدوي.'
            : unsupportedError?.en ||
                'Live camera access is unavailable in this browser context. Upload a QR photo or use manual entry.'
        );
        return;
      }

      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          try {
            track.stop();
          } catch {
            // Ignore track cleanup errors
          }
        }
        streamRef.current = null;
      }

      try {
        const targetDevice = deviceIdOverride ?? selectedDeviceIdRef.current;
        const primaryConstraints: MediaStreamConstraints = {
          audio: false,
          video: targetDevice
            ? { deviceId: { exact: targetDevice }, width: { ideal: 1280 }, height: { ideal: 720 } }
            : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
        };

        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia(primaryConstraints);
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }

        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const activeTrack = stream.getVideoTracks()[0];
        if (activeTrack && typeof activeTrack.getCapabilities === 'function') {
          const caps = activeTrack.getCapabilities() as MediaTrackCapabilities & {
            torch?: boolean;
          };
          setTorchSupported(Boolean(caps?.torch));
        } else {
          setTorchSupported(false);
        }
        setTorchEnabled(false);

        if (navigator.mediaDevices.enumerateDevices) {
          const all = await navigator.mediaDevices.enumerateDevices();
          const videoDevices = all.filter((d) => d.kind === 'videoinput');
          setCameras(videoDevices);
          if (!targetDevice && videoDevices.length > 0) {
            const activeId = activeTrack?.getSettings()?.deviceId;
            setSelectedDeviceId(activeId || videoDevices[0].deviceId);
          }
        }

        const winWithDetector = window as unknown as {
          BarcodeDetector?: BarcodeDetectorCtor;
        };
        if (!detectorRef.current && winWithDetector.BarcodeDetector) {
          try {
            detectorRef.current = new winWithDetector.BarcodeDetector({ formats: ['qr_code'] });
          } catch {
            detectorRef.current = null;
          }
        }

        setCameraState('active');
        onStartedRef.current?.();
      } catch (err) {
        stopCamera();
        setCameraState('error');
        const msg = err instanceof Error ? err.message : '';
        const isPermissionDenied =
          err instanceof DOMException &&
          (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError');
        setCameraError(
          isPermissionDenied
            ? isAr
              ? permissionDeniedError?.ar ||
                  'تم رفض إذن الكاميرا. فعّل الإذن ثم اضغط «إعادة تشغيل الكاميرا»، أو استخدم رفع الصورة / الإدخال اليدوي.'
              : permissionDeniedError?.en ||
                  'Camera permission was denied. Enable camera access and retry, or upload a QR image.'
            : isAr
              ? `تعذر تشغيل الكاميرا (${msg || 'لا توجد كاميرا متصلة'}). يمكنك رفع صورة رمز QR أو استخدام الإدخال اليدوي.`
              : `Unable to start camera (${msg || 'no camera detected'}). Upload a QR photo or use manual entry.`
        );
      }
    },
    [isAr, permissionDeniedError?.ar, permissionDeniedError?.en, stopCamera, unsupportedError?.ar, unsupportedError?.en]
  );

  const togglePause = useCallback(() => {
    setCameraState((prev) => (prev === 'paused' ? 'active' : prev === 'active' ? 'paused' : prev));
  }, []);

  const toggleTorch = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || !torchSupported) return;
    const next = !torchEnabled;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as unknown as MediaTrackConstraintSet],
      });
      setTorchEnabled(next);
    } catch {
      // Ignore if device refuses torch constraint
    }
  }, [torchEnabled, torchSupported]);

  const resetLastScan = useCallback(() => {
    lastScanRef.current = { value: '', ts: 0 };
  }, []);

  useEffect(() => {
    if (cameraState !== 'active' || !scanningEnabled) {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      return;
    }

    let cancelled = false;
    let lastTick = 0;

    const scanLoop = async (ts: number) => {
      if (cancelled) return;
      if (ts - lastTick >= scanIntervalMs && !detectInFlightRef.current) {
        lastTick = ts;
        const video = videoRef.current;
        const canvas = canvasRef.current;
        if (video && canvas && video.readyState >= 2 && video.videoWidth > 0) {
          detectInFlightRef.current = true;
          try {
            let decoded: string | null = null;
            if (detectorRef.current) {
              try {
                const hits = await detectorRef.current.detect(video);
                if (hits.length > 0 && hits[0].rawValue) {
                  decoded = hits[0].rawValue;
                }
              } catch {
                // Fall back to jsQR
              }
            }

            if (!decoded) {
              const targetW = Math.min(maxFrameWidth, video.videoWidth);
              const scale = targetW / video.videoWidth;
              const targetH = Math.max(1, Math.round(video.videoHeight * scale));
              if (canvas.width !== targetW || canvas.height !== targetH) {
                canvas.width = targetW;
                canvas.height = targetH;
              }
              const ctx = canvas.getContext('2d', { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, targetW, targetH);
                const imgData = ctx.getImageData(0, 0, targetW, targetH);
                frameCountRef.current += 1;
                const shouldInvert =
                  invertEveryNFrames > 0 && frameCountRef.current % invertEveryNFrames === 0;
                const hit = jsQR(imgData.data, targetW, targetH, {
                  inversionAttempts: shouldInvert ? 'attemptBoth' : 'dontInvert',
                });
                if (hit?.data) {
                  decoded = hit.data;
                }
              }
            }

            if (decoded && !cancelled) {
              const cleaned = decoded.trim();
              if (cleaned) {
                const now = Date.now();
                if (
                  lastScanRef.current.value !== cleaned ||
                  now - lastScanRef.current.ts >= dedupeWindowMs
                ) {
                  lastScanRef.current = { value: cleaned, ts: now };
                  await onDecodeRef.current(cleaned);
                }
              }
            }
          } finally {
            detectInFlightRef.current = false;
          }
        }
      }
      if (!cancelled) {
        rafRef.current = window.requestAnimationFrame(scanLoop);
      }
    };

    rafRef.current = window.requestAnimationFrame(scanLoop);
    return () => {
      cancelled = true;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [
    cameraState,
    dedupeWindowMs,
    invertEveryNFrames,
    maxFrameWidth,
    scanIntervalMs,
    scanningEnabled,
  ]);

  return {
    videoRef,
    canvasRef,
    cameraState,
    cameraError,
    setCameraError,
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
  };
}
