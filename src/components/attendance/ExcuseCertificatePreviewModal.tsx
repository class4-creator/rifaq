import React, { useEffect, useState } from 'react';
import { Download, FileText, Loader2, ShieldCheck, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatNumberEn } from '../../utils/numbers';

interface ExcuseCertificatePreviewModalProps {
  excuseId: string;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  sha256Digest: string | null;
  onClose: () => void;
}

export const ExcuseCertificatePreviewModal: React.FC<ExcuseCertificatePreviewModalProps> = ({
  excuseId,
  fileName,
  mimeType,
  sizeBytes,
  sha256Digest,
  onClose,
}) => {
  const { locale, token } = useAuth();
  const isAr = locale === 'ar-LY';

  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>(mimeType || '');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    let createdUrl: string | null = null;

    const loadCertificate = async () => {
      if (!token) {
        setError(isAr ? 'جلسة المصادقة غير متوفرة.' : 'Authentication token unavailable.');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(
          `/api/v1/grad-studies/attendance/excuses/${encodeURIComponent(excuseId)}/certificate`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
          }
        );
        if (!res.ok) {
          let errMsg = isAr ? 'تعذر تحميل الشهادة الرقمية.' : 'Failed to load digital certificate.';
          try {
            const payload = await res.json();
            errMsg = isAr ? payload.messageAr || errMsg : payload.messageEn || errMsg;
          } catch {
            // Keep default message
          }
          if (!cancelled) setError(errMsg);
          return;
        }
        const blob = await res.blob();
        createdUrl = URL.createObjectURL(blob);
        if (!cancelled) {
          setResolvedMime(blob.type || mimeType || '');
          setBlobUrl(createdUrl);
        } else {
          URL.revokeObjectURL(createdUrl);
        }
      } catch {
        if (!cancelled) {
          setError(isAr ? 'تعذر الاتصال بالخادم لعرض المرفق.' : 'Network error loading certificate.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    loadCertificate();

    return () => {
      cancelled = true;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [excuseId, isAr, mimeType, token]);

  const sizeLabel =
    sizeBytes !== null && sizeBytes !== undefined
      ? sizeBytes >= 1024 * 1024
        ? `${formatNumberEn(sizeBytes / (1024 * 1024), {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })} MB`
        : `${formatNumberEn(Math.max(1, Math.round(sizeBytes / 1024)))} KB`
      : null;

  const isPdf = resolvedMime === 'application/pdf';
  const isImage = resolvedMime.startsWith('image/');

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="excuse-cert-preview-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <div className="w-full max-w-3xl rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xl flex flex-col max-h-[90vh]">
        <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h4 id="excuse-cert-preview-title" className="text-sm font-semibold text-slate-900 truncate flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
              <span>{fileName || (isAr ? 'الشهادة الرقمية المرفقة' : 'Digital Excuse Certificate')}</span>
            </h4>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600 mt-0.5">
              {resolvedMime && <span className="font-mono">{resolvedMime}</span>}
              {sizeLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{sizeLabel}</span>
                </>
              )}
              {sha256Digest && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-mono text-emerald-800">
                    <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                    SHA-256: {sha256Digest.slice(0, 14)}…
                  </span>
                </>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {blobUrl && (
              <a
                href={blobUrl}
                download={fileName || 'excuse-certificate'}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'تنزيل الملف' : 'Download'}</span>
              </a>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label={isAr ? 'إغلاق معاينة الشهادة' : 'Close certificate preview'}
              className="rounded-lg border border-slate-300 p-1.5 text-slate-600 hover:text-slate-900"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto bg-slate-100 p-4 flex items-center justify-center min-h-[340px]">
          {loading ? (
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <Loader2 className="w-4 h-4 animate-spin text-emerald-800" />
              <span>{isAr ? 'جاري تحميل الوثيقة الموثقة...' : 'Loading verified certificate...'}</span>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {error}
            </div>
          ) : blobUrl && isImage ? (
            <img
              src={blobUrl}
              alt={fileName || 'Digital Excuse Certificate'}
              className="max-w-full max-h-[68vh] rounded-lg border border-slate-200 bg-white object-contain shadow-sm"
            />
          ) : blobUrl && isPdf ? (
            <iframe
              src={blobUrl}
              title={fileName || 'Digital Excuse Certificate PDF'}
              className="w-full h-[68vh] rounded-lg border border-slate-200 bg-white"
            />
          ) : (
            <div className="text-xs text-slate-600">
              {isAr ? 'الملف جاهز للتنزيل عبر الزر أعلاه.' : 'File is ready for download above.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
