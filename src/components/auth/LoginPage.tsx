import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  HelpCircle,
  Languages,
  QrCode,
  Search,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UI_TEXT } from '../../i18n/translations';
import { hexToSoftRgba } from '../../utils/branding';
import { PublicAdmissionsPortal } from '../admissions/PublicAdmissionsPortal';
import { DocumentVerifierPanel } from '../reports/DocumentVerifierPanel';
import { BrandMark } from '../ui/BrandMark';
import { PWAInstallButton } from '../ui/PWAInstallButton';
import { LoginAuthPanel } from './LoginAuthPanel';

export const LoginPage: React.FC = () => {
  const { locale, setLocale, publicData, visualIdentity, loadingStatus } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [imgFailed, setImgFailed] = useState(false);
  const [admissionsSection, setAdmissionsSection] = useState<'programs' | 'apply' | 'track'>(() => {
    if (typeof window === 'undefined') return 'programs';
    const params = new URLSearchParams(window.location.search);
    if (params.has('track')) return 'track';
    if (params.has('apply')) return 'apply';
    return 'programs';
  });
  const [admissionsOpen, setAdmissionsOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return params.has('apply') || params.has('admissions') || params.has('track');
  });
  const [verifierOpen, setVerifierOpen] = useState(() => {
    if (typeof window === 'undefined') return false;
    return new URLSearchParams(window.location.search).has('verify');
  });
  const [loginHelpOpen, setLoginHelpOpen] = useState(false);

  const publicAdmissionsEnabled = Boolean(publicData?.publicAdmissions?.enabled);

  const openPublicAdmissions = (target: 'programs' | 'apply' | 'track') => {
    setAdmissionsSection(target);
    setAdmissionsOpen(true);
  };

  if (admissionsOpen && (!loadingStatus || publicAdmissionsEnabled)) {
    return (
      <PublicAdmissionsPortal
        initialSection={admissionsSection}
        onBackToLogin={() => setAdmissionsOpen(false)}
      />
    );
  }

  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  return (
    <div className="min-h-screen grid lg:grid-cols-12 items-stretch bg-slate-50 text-slate-900">
      <a href="#login-main-content" className="skip-to-content">
        {isAr ? 'تخطي إلى نموذج تسجيل الدخول' : 'Skip to sign in form'}
      </a>
      {/* Institutional Left / Start Column (below auth on mobile for immediate sign-in access) */}
      <aside
        aria-label={isAr ? 'نظرة عامة على المؤسسة والمنظومة' : 'Institutional overview'}
        className="order-2 lg:order-1 relative lg:col-span-5 flex flex-col justify-between text-white overflow-hidden"
        style={{ backgroundColor: visualIdentity.accentColor }}
      >
        {!imgFailed && (
          <img
            src="/src/assets/images/alrifaq_courtyard_1795338930552.jpg"
            alt={
              isAr
                ? `${visualIdentity.institutionNameAr} — ${visualIdentity.deanshipAr}`
                : `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`
            }
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        {/* Measured scrim guaranteeing >= 4.5:1 text contrast */}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(to top, ${hexToSoftRgba(visualIdentity.accentColor, 0.96)}, ${hexToSoftRgba(visualIdentity.accentColor, 0.82)}, rgba(2, 6, 23, 0.65))`,
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 flex flex-col justify-between h-full p-7 sm:p-10 gap-10">
          {/* University Emblem & Name */}
          <div className="flex items-center gap-3.5">
            <BrandMark identity={visualIdentity} size={44} inverted />
            <div className="min-w-0">
              <div className="text-sm font-bold text-white tracking-wide truncate">
                {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
              </div>
              <div className="text-xs text-emerald-100/90 truncate">
                {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
              </div>
            </div>
          </div>

          {/* Core Headline & Statutory Mandate */}
          <div className="space-y-4 my-auto py-4">
            <p className="text-xs font-medium text-emerald-100/90 tracking-wide">
              {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
            </p>
            <h1 className="text-2xl sm:text-3xl font-bold text-white leading-snug [text-wrap:balance]">
              {isAr ? visualIdentity.systemTitleAr : visualIdentity.systemTitleEn}
            </h1>
            <p className="text-sm text-slate-200 leading-relaxed max-w-md">
              {isAr
                ? 'منصة أكاديمية موحدة لإدارة القيد، المقررات الاستدراكية والتخصصية، لجان المراجعة والمناقشة، واعتماد النتائج والنماذج الرسمية الموثقة برمز التحقق SHA-256.'
                : 'Unified graduate governance platform for student lifecycle state control, three-tier course grade certification, thesis supervision, and SHA-256 verified Libyan statutory forms.'}
            </p>
            {!publicAdmissionsEnabled && (
              <p className="text-xs text-emerald-100/90 leading-relaxed border-t border-white/20 pt-3 max-w-md">
                {isAr
                  ? publicData?.publicAdmissions?.closedNoticeAr ||
                    'التقديم الإلكتروني للطلبة الجدد مغلق حالياً؛ يُتاح للجمهور فور تفعيله من قبل مدير النظام أو المسجل العام.'
                  : publicData?.publicAdmissions?.closedNoticeEn ||
                    'Online admission applications are currently closed — publicly available once enabled by the System Administrator or General Registrar.'}
              </p>
            )}
          </div>

          {/* Live Registry Stats Strip */}
          <div className="border-t border-white/20 pt-6">
            <div className="text-xs font-medium text-emerald-200 mb-4">
              {isAr ? 'مؤشرات السجل الأكاديمي الحالي' : 'Live Graduate Registry Summary'}
            </div>
            {loadingStatus && !publicData ? (
              <div className="grid grid-cols-2 gap-4 animate-pulse">
                <div className="h-12 rounded bg-white/10" />
                <div className="h-12 rounded bg-white/10" />
                <div className="h-12 rounded bg-white/10" />
                <div className="h-12 rounded bg-white/10" />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-x-6 gap-y-4">
                <div>
                  <div className="text-xs text-slate-100">{t.overview.totalStudents}</div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-white">
                    {publicData?.stats.totalStudents ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-100">{t.overview.activeResearch}</div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-white">
                    {publicData?.stats.activeResearch ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-100">{t.overview.lockedGrades}</div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-200">
                    {publicData?.stats.lockedGrades ?? 0}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-slate-100">{t.overview.verifiedDocs}</div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-white">
                    {publicData?.stats.verifiedDocs ?? 0}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </aside>

      {/* Authentication Workspace Column */}
      <main
        id="login-main-content"
        tabIndex={-1}
        className="order-1 lg:order-2 lg:col-span-7 flex flex-col justify-between bg-white px-4 py-4 sm:px-10 sm:py-6 lg:px-14"
      >
        {/* Top Utility Controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 pb-3.5 sm:pb-4">
          <div className="flex flex-wrap items-center gap-2">
            {publicAdmissionsEnabled ? (
              <button
                type="button"
                onClick={() => openPublicAdmissions('programs')}
                className="btn-brand min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 px-3.5 py-2 sm:py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-3.5 h-3.5" />
                <span>
                  {isAr ? 'بوابة القبول للطلبة الجدد' : 'New Student Admissions Portal'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openPublicAdmissions('track')}
                className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-3.5 h-3.5 text-emerald-800" />
                <span>{isAr ? 'متابعة طلب التحاق' : 'Track Application'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setVerifierOpen((v) => !v)}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              {verifierOpen ? (
                <>
                  <BackArrow className="w-3.5 h-3.5" />
                  <span>{isAr ? 'العودة لتسجيل الدخول' : 'Back to Sign In'}</span>
                </>
              ) : (
                <>
                  <QrCode className="w-3.5 h-3.5 text-emerald-800" />
                  <span>{isAr ? 'التحقق العام من وثيقة QR' : 'Verify Official Document'}</span>
                </>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => setLocale(isAr ? 'en-US' : 'ar-LY')}
              className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5" />
              <span className="sm:hidden">{isAr ? 'EN' : 'عربي'}</span>
              <span className="hidden sm:inline">{isAr ? 'English (US)' : 'العربية (ليبيا)'}</span>
            </button>
          </div>
        </div>

        {/* Center Auth or QR Verification Cardless Container */}
        <div className="w-full max-w-xl mx-auto py-8 my-auto">
          {verifierOpen ? (
            <div className="space-y-5">
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-slate-900">
                  {t.reports.verifyTab}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {isAr
                    ? 'أدخل الرقم المتسلسل للوثيقة أو رمز التحقق SHA-256 أو رابط QR للتحقق الفوري من الشهائد وكشوف الدرجات.'
                    : 'Enter a document serial number, SHA-256 hash, or QR verification URL to validate certificates and transcripts.'}
                </p>
              </div>

              <DocumentVerifierPanel showHeader />
            </div>
          ) : (
            <div className="space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-xl font-semibold text-slate-900">
                  {!publicData?.passcodeInitialized && !loadingStatus
                    ? t.auth.claimTitle
                    : isAr
                      ? 'تسجيل الدخول إلى بوابة الدراسات العليا'
                      : 'Sign in to Graduate Studies Portal'}
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {t.auth.notSignedInPrompt}
                </p>
              </div>

              <LoginAuthPanel />
            </div>
          )}
        </div>

        {/* Quiet Institutional Footer */}
        <footer className="border-t border-slate-200 pt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span>{isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}</span>
            <button
              type="button"
              onClick={() => setLoginHelpOpen(true)}
              className="inline-flex items-center gap-1 font-medium text-slate-700 hover:text-brand underline underline-offset-2"
            >
              <HelpCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'دليل الدخول والتحقق' : 'Sign-In & Help Guide'}</span>
            </button>
          </div>
        </footer>

        {loginHelpOpen && (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={isAr ? 'دليل الدخول والتحقق العام' : 'Sign-In and Public Verification Guide'}
            onClick={(e) => {
              if (e.target === e.currentTarget) setLoginHelpOpen(false);
            }}
            className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          >
            <div className="w-full max-w-lg bg-white border border-slate-200 rounded-t-2xl sm:rounded-xl shadow-xl p-5 sm:p-6 space-y-4 max-h-[90dvh] overflow-y-auto pb-safe">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    {isAr ? 'دليل الدخول، القبول والتحقق العام' : 'Portal Sign-In, Admissions & Verification Guide'}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isAr
                      ? 'إرشادات سريعة قبل تسجيل الدخول إلى المنظومة'
                      : 'Quick orientation before signing into the Graduate Studies portal'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLoginHelpOpen(false)}
                  aria-label={isAr ? 'إغلاق الدليل' : 'Close guide'}
                  className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs text-slate-700 leading-relaxed">
                <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                  <div className="font-semibold text-slate-900">
                    {isAr ? '01. تسجيل الدخول وتعدد الأدوار' : '01. Account Sign-In & Multi-Role Sessions'}
                  </div>
                  <p>
                    {isAr
                      ? 'استخدم بريدك الجامعي وكلمة المرور أو اختر الحساب المفعّل. بعد الدخول ستظهر لك شاشات العمل المطابقة لدورك فقط، مع إمكانية التبديل الفوري بين الأدوار المسندة لك.'
                      : 'Sign in with your university email and password or select an activated role account. After signing in, open Help & Manuals in the sidebar for your complete role playbook.'}
                  </p>
                </div>

                <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                  <div className="font-semibold text-slate-900">
                    {isAr ? '02. التحقق العام من الشهائد ونماذج ش.م (303)' : '02. Public Document & QR Verification'}
                  </div>
                  <p>
                    {isAr
                      ? 'يمكن لأي جهة خارجية التحقق من صحة الشهائد وكشوف الدرجات ونماذج ش.م (303) عبر زر "التحقق العام من وثيقة QR" بإدخال الرقم التسلسلي أو رمز SHA-256.'
                      : 'External institutions can verify graduation certificates, transcripts, and Form SH.M (303) without signing in via the Verify Official Document button above.'}
                  </p>
                </div>

                <div className="border border-slate-200 rounded-lg p-3 space-y-1">
                  <div className="font-semibold text-slate-900">
                    {isAr ? '03. استعادة الرمز أو القبول الإلكتروني' : '03. Passcode Recovery & Admissions'}
                  </div>
                  <p>
                    {isAr
                      ? 'عند نسيان كلمة المرور استخدم خيار استعادة الرمز عبر رمز تحقق أحادي الاستخدام (OTP)؛ وللطلبة الجدد تتيح بوابة القبول التقديم ومتابعة الطلب فور فتح النافذة.'
                      : 'Forgot your passcode? Trigger a single-use OTP reset directly in the sign-in panel, or use Track Application to check graduate admission status.'}
                  </p>
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="button"
                  onClick={() => setLoginHelpOpen(false)}
                  className="btn-brand px-4 py-2 text-xs font-medium"
                >
                  {isAr ? 'إغلاق' : 'Got it'}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
