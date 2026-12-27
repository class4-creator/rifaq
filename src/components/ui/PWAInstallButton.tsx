import React, { useState } from 'react';
import { Download, Share2, WifiOff, X } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useOnlineStatus, usePWAInstall } from '../../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { locale } = useAuth();
  const isAr = locale === 'ar-LY';
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700/30 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0"
      >
        <Download className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
        <span>{isAr ? 'تثبيت التطبيق' : 'Install App'}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
        >
          <Share2 className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
          <span>{isAr ? 'تثبيت على iOS' : 'Install on iOS'}</span>
        </button>

        {showIOSGuide && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="ios-pwa-title"
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
          >
            <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h3 id="ios-pwa-title" className="text-sm font-semibold text-slate-900">
                  {isAr ? 'تثبيت المنظومة على iPhone / iPad' : 'Install on iPhone / iPad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-1.5 text-xs text-slate-600 list-decimal ps-4 leading-relaxed">
                <li>
                  {isAr
                    ? 'اضغط على زر المشاركة (Share) في شريط متصفح Safari.'
                    : 'Tap the Share button in the Safari browser toolbar.'}
                </li>
                <li>
                  {isAr
                    ? 'مرر للأسفل واختر «إضافة إلى الشاشة الرئيسية» (Add to Home Screen).'
                    : 'Scroll down and tap "Add to Home Screen".'}
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="btn-brand w-full py-2 text-xs font-medium"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const { locale } = useAuth();
  const isAr = locale === 'ar-LY';
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      className="no-print fixed bottom-4 start-4 z-50 flex items-center gap-2 rounded-lg border border-amber-700/30 bg-amber-600 px-3 py-2 text-xs font-medium text-white shadow-lg"
    >
      <WifiOff className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>
        {isAr
          ? 'وضع عدم الاتصال — يتم استخدام الملفات المخزنة مؤقتاً'
          : 'Offline Mode — Cached interface active'}
      </span>
    </div>
  );
};
