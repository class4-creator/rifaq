import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageCircle,
  QrCode,
  Shield,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS } from '../../i18n/translations';

interface MfaDevice {
  id: string;
  deviceType: 'TOTP' | 'SMS' | 'WHATSAPP';
  label: string;
  phoneNumber: string | null;
  isVerified: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

interface MfaSecurityPanelProps {
  onBack: () => void;
}

export const MfaSecurityPanel: React.FC<MfaSecurityPanelProps> = ({ onBack }) => {
  const { locale, actor, apiFetch, updateSessionToken } = useAuth();
  const isAr = locale === 'ar-LY';
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const [devices, setDevices] = useState<MfaDevice[]>([]);
  const [backupCodesRemaining, setBackupCodesRemaining] = useState(0);
  const [generatedBackupCodes, setGeneratedBackupCodes] = useState<string[]>([]);
  const [copiedBackupCodes, setCopiedBackupCodes] = useState(false);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // TOTP enrollment state
  const [totpLabel, setTotpLabel] = useState('Authenticator App');
  const [totpSetup, setTotpSetup] = useState<{
    deviceId: string;
    secret: string;
    qrDataUrl: string;
  } | null>(null);
  const [totpCode, setTotpCode] = useState('');

  // Optional Free WhatsApp CallMeBot enrollment state (user-entered personal key)
  const [waLabel, setWaLabel] = useState('WhatsApp Personal');
  const [waPhone, setWaPhone] = useState('');
  const [waApiKey, setWaApiKey] = useState('');
  const [pendingWaDeviceId, setPendingWaDeviceId] = useState<string | null>(null);
  const [waCode, setWaCode] = useState('');

  // Free SMS enrollment state (Textbelt default zero-signup free API)
  const [smsLabel, setSmsLabel] = useState('Personal Mobile');
  const [smsPhone, setSmsPhone] = useState('');
  const [pendingSmsDeviceId, setPendingSmsDeviceId] = useState<string | null>(null);
  const [smsCode, setSmsCode] = useState('');

  // Self-service Passcode Change state
  const [currentPasscode, setCurrentPasscode] = useState('');
  const [newPasscode, setNewPasscode] = useState('');
  const [confirmNewPasscode, setConfirmNewPasscode] = useState('');
  const [changingPasscode, setChangingPasscode] = useState(false);

  const loadDevices = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    const res = await apiFetch<{
      backupCodesRemaining?: number;
      devices: MfaDevice[];
    }>('/api/v1/grad-studies/mfa/devices');
    setLoading(false);
    if (res.ok) {
      setDevices(res.data.devices);
      setBackupCodesRemaining(res.data.backupCodesRemaining ?? 0);
    }
  }, [actor, apiFetch]);

  useEffect(() => {
    if (actor) {
      loadDevices();
    }
  }, [actor, loadDevices]);

  if (!actor) return null;

  const verifiedCount = devices.filter((d) => d.isVerified).length;
  const activeFactorsCount = verifiedCount + (backupCodesRemaining > 0 ? 1 : 0);

  const generateRecoveryCodes = async () => {
    setError('');
    setFeedback('');
    setCopiedBackupCodes(false);
    const res = await apiFetch<{ codes: string[]; count: number }>(
      '/api/v1/grad-studies/mfa/backup-codes/generate',
      { method: 'POST' }
    );
    if (res.ok) {
      setGeneratedBackupCodes(res.data.codes);
      setFeedback(
        isAr
          ? 'تم توليد 8 رموز استرداد أحادية الاستخدام وحفظها بشكل مشفّر. احتفظ بها في مكان آمن.'
          : '8 single-use built-in recovery codes generated and securely hashed. Save them before leaving this page.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'Failed to generate recovery codes');
    }
  };

  const revokeRecoveryCodes = async () => {
    setError('');
    setFeedback('');
    const res = await apiFetch<{ deleted?: boolean; token?: string }>(
      '/api/v1/grad-studies/mfa/backup-codes',
      {
        method: 'DELETE',
      }
    );
    if (res.ok) {
      if (res.data?.token) updateSessionToken(res.data.token);
      setGeneratedBackupCodes([]);
      setFeedback(
        isAr ? 'تم إلغاء رموز الاسترداد الاحتياطية.' : 'Built-in recovery codes revoked.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'Failed to revoke recovery codes');
    }
  };

  const copyRecoveryCodes = async () => {
    if (!generatedBackupCodes.length) return;
    try {
      await navigator.clipboard.writeText(generatedBackupCodes.join('\n'));
      setCopiedBackupCodes(true);
    } catch {
      // Clipboard API unavailable in non-secure context; user can copy manually
    }
  };

  const handleChangeOwnPasscode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    if (newPasscode.trim().length < 8) {
      setError(
        isAr
          ? 'يجب أن يتكون رمز الدخول الجديد من 8 أحرف أو أرقام على الأقل.'
          : 'New passcode must be at least 8 characters long.'
      );
      return;
    }
    if (newPasscode !== confirmNewPasscode) {
      setError(
        isAr
          ? 'رمز الدخول الجديد وتأكيده غير متطابقين.'
          : 'New passcode and confirmation do not match.'
      );
      return;
    }
    setChangingPasscode(true);
    try {
      const res = await apiFetch<{ updated?: boolean; token?: string }>('/api/v1/auth/change-passcode', {
        method: 'POST',
        body: JSON.stringify({
          currentPasscode,
          newPasscode,
        }),
      });
      if (!res.ok) {
        setError(res.errorMessage || (isAr ? 'تعذر تغيير رمز الدخول.' : 'Passcode change failed.'));
        return;
      }
      if (res.data?.token) updateSessionToken(res.data.token);
      setCurrentPasscode('');
      setNewPasscode('');
      setConfirmNewPasscode('');
      setFeedback(
        isAr
          ? 'تم تغيير رمز الدخول الشخصي بنجاح وحفظه مشفّراً، ويمكنك استخدامه في الجلسات القادمة.'
          : 'Personal passcode updated and hashed securely for future logins.'
      );
    } finally {
      setChangingPasscode(false);
    }
  };

  const startTotpEnroll = async () => {
    setError('');
    setFeedback('');
    const res = await apiFetch<{
      deviceId: string;
      secret: string;
      qrDataUrl: string;
    }>('/api/v1/grad-studies/mfa/totp/enroll', {
      method: 'POST',
      body: JSON.stringify({ label: totpLabel }),
    });
    if (res.ok) {
      setTotpSetup(res.data);
      setTotpCode('');
    } else {
      setError(res.errorMessage || 'Error starting TOTP enrollment');
    }
  };

  const confirmTotpEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!totpSetup) return;
    setError('');
    const res = await apiFetch('/api/v1/grad-studies/mfa/totp/verify', {
      method: 'POST',
      body: JSON.stringify({ deviceId: totpSetup.deviceId, code: totpCode }),
    });
    if (res.ok) {
      setTotpSetup(null);
      setTotpCode('');
      setFeedback(
        isAr ? 'تم تفعيل جهاز المصادقة TOTP بنجاح.' : 'TOTP authenticator device verified and enabled.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'Invalid TOTP code');
    }
  };

  const startWaEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    const res = await apiFetch<{ deviceId?: string; provider?: string }>(
      '/api/v1/grad-studies/mfa/whatsapp/enroll',
      {
        method: 'POST',
        body: JSON.stringify({
          label: waLabel,
          phoneNumber: waPhone,
          apiKey: waApiKey.trim() || undefined,
        }),
      }
    );
    if (res.ok && res.data.deviceId) {
      setPendingWaDeviceId(res.data.deviceId);
      setFeedback(
        isAr
          ? 'تم إرسال رمز التحقق مجاناً إلى واتساب الخاص بك. أدخل الرمز أدناه لتفعيل الجهاز.'
          : 'Verification OTP sent free to your WhatsApp. Enter the 6-digit code below to activate.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'WhatsApp OTP enrollment failed');
      loadDevices();
    }
  };

  const confirmWaEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingWaDeviceId) return;
    setError('');
    const res = await apiFetch('/api/v1/grad-studies/mfa/whatsapp/verify', {
      method: 'POST',
      body: JSON.stringify({ deviceId: pendingWaDeviceId, code: waCode }),
    });
    if (res.ok) {
      setPendingWaDeviceId(null);
      setWaCode('');
      setFeedback(
        isAr ? 'تم تفعيل التحقق عبر واتساب المجاني بنجاح.' : 'Free WhatsApp MFA device verified and enabled.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'Invalid WhatsApp OTP code');
    }
  };

  const startSmsEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setFeedback('');
    const res = await apiFetch<{ deviceId?: string }>('/api/v1/grad-studies/mfa/sms/enroll', {
      method: 'POST',
      body: JSON.stringify({ label: smsLabel, phoneNumber: smsPhone }),
    });
    if (res.ok && res.data.deviceId) {
      setPendingSmsDeviceId(res.data.deviceId);
      setFeedback(
        isAr
          ? 'تم إرسال رمز التحقق إلى هاتفك عبر بوابة SMS المجانية.'
          : 'Verification SMS dispatched via Free SMS API.'
      );
      loadDevices();
    } else {
      setError(res.errorMessage || 'SMS enrollment failed');
      loadDevices();
    }
  };

  const confirmSmsEnroll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingSmsDeviceId) return;
    setError('');
    const res = await apiFetch('/api/v1/grad-studies/mfa/sms/verify', {
      method: 'POST',
      body: JSON.stringify({ deviceId: pendingSmsDeviceId, code: smsCode }),
    });
    if (res.ok) {
      setPendingSmsDeviceId(null);
      setSmsCode('');
      setFeedback(isAr ? 'تم تفعيل التحقق عبر SMS بنجاح.' : 'SMS MFA device verified and enabled.');
      loadDevices();
    } else {
      setError(res.errorMessage || 'Invalid SMS OTP');
    }
  };

  const removeDevice = async (deviceId: string) => {
    setError('');
    const res = await apiFetch<{ deleted?: boolean; token?: string }>(
      `/api/v1/grad-studies/mfa/devices/${deviceId}`,
      {
        method: 'DELETE',
      }
    );
    if (res.ok) {
      if (res.data?.token) updateSessionToken(res.data.token);
      setFeedback(isAr ? 'تم حذف الجهاز.' : 'MFA device removed.');
      loadDevices();
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header with Back Navigation */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <BackArrow className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'العودة إلى مساحة العمل' : 'Back to Workspace'}</span>
          </button>
          <div className="flex items-center gap-2.5 pt-1">
            <Shield className="w-5 h-5 text-brand shrink-0" />
            <h1 className="text-xl font-semibold text-slate-900">
              {isAr
                ? 'إدارة المصادقة الثنائية وأمن الحساب (MFA)'
                : 'Multi-Factor Authentication & Account Security'}
            </h1>
          </div>
          <p className="text-xs text-slate-600">
            {isAr ? actor.fullNameAr : actor.fullNameEn}
            {' · '}
            {isAr ? ROLE_LABELS[actor.activeRole]?.ar : ROLE_LABELS[actor.activeRole]?.en}
            {' · '}
            <span className="font-mono text-slate-500" dir="ltr">
              {actor.email}
            </span>
          </p>
        </div>
      </div>

      {/* Security Posture Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'وسائل التحقق المفعلة' : 'Active MFA Factors'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {activeFactorsCount}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {activeFactorsCount > 0
              ? isAr
                ? 'الحساب محمي بالتحقق الثنائي عند الدخول'
                : 'Two-factor challenge active on sign-in'
              : isAr
                ? 'الحماية الثنائية غير مفعلة بعد'
                : 'No active MFA factor enrolled yet'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'المصادقة المدمجة بدون مفاتيح خارجية' : 'Built-in Zero-Key MFA'}
          </p>
          <p className="mt-1.5 text-sm font-semibold text-emerald-800">
            {isAr ? 'TOTP + رموز الاسترداد جاهزة' : 'Offline TOTP + Recovery Codes Ready'}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {isAr
              ? 'تعمل محلياً 100% مجاناً بدون اشتراكات أو متغيرات بيئة'
              : '100% free & self-contained with zero API keys or env vars'}
          </p>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'رموز الاسترداد المتبقية' : 'Remaining Recovery Codes'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {backupCodesRemaining}
          </p>
          <p className="mt-1 text-[11px] text-slate-500">
            {isAr
              ? 'رموز أحادية الاستخدام مشفرة داخل قاعدة البيانات'
              : 'Single-use scrypt-hashed backup keys'}
          </p>
        </div>
      </div>

      {feedback && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs font-medium text-emerald-800">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{feedback}</span>
        </div>
      )}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {error}
        </div>
      )}

      {/* Enrolled Devices Ledger */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/70 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            {isAr ? 'الأجهزة المسجلة في الحساب' : 'Enrolled MFA Devices'}
          </h2>
          <span className="text-xs font-mono tabular-nums text-slate-500">
            {devices.length} {isAr ? 'جهاز' : 'total'}
          </span>
        </div>

        {loading ? (
          <div className="p-6 text-xs text-slate-500">
            {isAr ? 'جاري تحميل الأجهزة المسجلة...' : 'Loading enrolled devices...'}
          </div>
        ) : devices.length === 0 ? (
          <div className="p-6 text-xs text-slate-600">
            {isAr
              ? 'لا توجد أجهزة خارجية مسجلة حالياً. يمكنك تفعيل المصادق المدمج (TOTP) أو توليد رموز استرداد فورية مجاناً بدون أي مفاتيح خارجية.'
              : 'No hardware/phone MFA devices registered yet. Activate Offline TOTP or generate Built-in Recovery Codes below with zero external keys.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'النوع' : 'Factor'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'التسمية' : 'Label'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الرقم / المعرف' : 'Target'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'تاريخ التسجيل' : 'Enrolled'}</th>
                  <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {devices.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono font-semibold text-slate-900">
                      {d.deviceType}
                    </td>
                    <td className="py-3 px-4 font-medium text-slate-900">{d.label}</td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-600" dir="ltr">
                      {d.phoneNumber || '—'}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={
                          d.isVerified
                            ? 'font-medium text-emerald-800'
                            : 'font-medium text-amber-800'
                        }
                      >
                        {d.isVerified
                          ? isAr
                            ? 'مفعل وموثق'
                            : 'Verified'
                          : isAr
                            ? 'بانتظار التأكيد'
                            : 'Pending verification'}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-slate-500">
                      {d.createdAt.slice(0, 10)}
                    </td>
                    <td className="py-3 px-4 text-end">
                      <button
                        type="button"
                        onClick={() => removeDevice(d.id)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{isAr ? 'إزالة' : 'Remove'}</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Primary Built-in Zero-Key Channels: Offline TOTP & Single-Use Recovery Codes */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* 1. Offline Authenticator App (TOTP - Zero Keys) */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <QrCode className="w-4 h-4 text-brand shrink-0" />
              <span>
                {isAr
                  ? 'تطبيق المصادقة المدمج (TOTP بدون إنترنت)'
                  : 'Built-in Offline Authenticator (TOTP)'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'خيار مجاني ومدمج بالكامل يعمل دون إنترنت أو مفاتيح عبر Google Authenticator أو Microsoft Authenticator (RFC 6238).'
                : '100% free & built-in (zero API keys). Works offline with Google, Microsoft, or any RFC 6238 authenticator app.'}
            </p>
          </div>

          {!totpSetup ? (
            <div className="space-y-3">
              <div>
                <label htmlFor="mfa-totp-label" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'اسم تطبيق المصادقة' : 'Device Label'}
                </label>
                <input
                  id="mfa-totp-label"
                  type="text"
                  value={totpLabel}
                  onChange={(e) => setTotpLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  placeholder={isAr ? 'اسم الجهاز' : 'Device label'}
                />
              </div>
              <button
                type="button"
                onClick={startTotpEnroll}
                className="btn-brand w-full px-4 py-2 text-xs font-medium whitespace-nowrap"
              >
                {isAr ? 'توليد رمز QR للربط الفوري' : 'Generate TOTP QR Secret'}
              </button>
            </div>
          ) : (
            <form onSubmit={confirmTotpEnroll} className="space-y-3">
              <div className="flex justify-center bg-slate-50 p-3 rounded-lg border border-slate-200">
                <img
                  src={totpSetup.qrDataUrl}
                  alt="TOTP QR Code"
                  className="w-40 h-40 bg-white p-1 border border-slate-200 rounded"
                  referrerPolicy="no-referrer"
                />
              </div>
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="text-[11px] text-slate-500 mb-0.5">
                  {isAr ? 'المفتاح السري للإدخال اليدوي:' : 'Manual setup key:'}
                </div>
                <p className="text-xs text-slate-800 font-mono break-all" dir="ltr">
                  {totpSetup.secret}
                </p>
              </div>
              <input
                type="text"
                dir="ltr"
                required
                maxLength={6}
                pattern="\d{6}"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                aria-label={isAr ? 'رمز المصادقة السداسي (TOTP)' : '6-digit TOTP verification code'}
                placeholder="000000"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono text-center bg-white tabular-nums"
              />
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setTotpSetup(null);
                    setTotpCode('');
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="btn-brand flex-1 px-3 py-2 text-xs font-medium whitespace-nowrap"
                >
                  {isAr ? 'تأكيد وتفعيل TOTP' : 'Verify & Activate TOTP'}
                </button>
              </div>
            </form>
          )}
        </div>

        {/* 2. Built-in Single-Use MFA Recovery Codes (Zero External Apps Needed) */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <KeyRound className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                {isAr
                  ? 'رموز الاسترداد المدمجة (أحادية الاستخدام)'
                  : 'Built-in Single-Use Recovery Codes'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'رموز ثنائية مدمجة بالكامل داخل المنظومة لا تتطلب هاتفاً أو تطبيقات خارجية. يُستهلك كل رمز لمرة واحدة فقط.'
                : 'Self-contained MFA codes built directly into the portal — no phone or external service required. Each code works once.'}
            </p>
          </div>

          {generatedBackupCodes.length > 0 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50/70 p-3.5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-amber-900">
                  {isAr
                    ? 'احفظ هذه الرموز الآن — لن يتم عرضها مرة أخرى:'
                    : 'Save these codes now — shown once only:'}
                </span>
                <button
                  type="button"
                  onClick={copyRecoveryCodes}
                  className="inline-flex items-center gap-1 rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  {copiedBackupCodes ? (
                    <Check className="w-3 h-3 text-emerald-700" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>
                    {copiedBackupCodes
                      ? isAr
                        ? 'تم النسخ'
                        : 'Copied'
                      : isAr
                        ? 'نسخ الكل'
                        : 'Copy All'}
                  </span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2" dir="ltr">
                {generatedBackupCodes.map((code) => (
                  <div
                    key={code}
                    className="rounded border border-amber-200 bg-white px-2 py-1.5 text-center font-mono text-xs font-semibold text-slate-900 tabular-nums"
                  >
                    {code}
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-slate-600">
              {isAr ? 'الرموز النشطة المتبقية:' : 'Active codes remaining:'}{' '}
              <span className="font-mono font-semibold text-slate-900 tabular-nums">
                {backupCodesRemaining}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {backupCodesRemaining > 0 && (
                <button
                  type="button"
                  onClick={revokeRecoveryCodes}
                  className="rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                >
                  {isAr ? 'إلغاء الرموز' : 'Revoke'}
                </button>
              )}
              <button
                type="button"
                onClick={generateRecoveryCodes}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                {backupCodesRemaining > 0
                  ? isAr
                    ? 'إعادة توليد 8 رموز جديدة'
                    : 'Regenerate 8 Codes'
                  : isAr
                    ? 'توليد 8 رموز استرداد مجانية'
                    : 'Generate 8 Recovery Codes'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Optional External Free Delivery Channels (Personal Key / Free Tier) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        {/* 3. Optional Free WhatsApp OTP via CallMeBot */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>
                {isAr
                  ? 'اختياري: رمز واتساب المجاني (CallMeBot)'
                  : 'Optional: Free WhatsApp OTP (CallMeBot)'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'أرسل "I allow callmebot to send me messages" إلى +34 644 59 71 67 في واتساب للحصول على مفتاحك الشخصي المجاني وأدخله أدناه.'
                : 'Send "I allow callmebot to send me messages" to +34 644 59 71 67 on WhatsApp for your personal free key and enter it here.'}
            </p>
          </div>

          <form onSubmit={startWaEnroll} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mfa-wa-label" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'تسمية الجهاز' : 'Device Label'}
                </label>
                <input
                  id="mfa-wa-label"
                  type="text"
                  value={waLabel}
                  onChange={(e) => setWaLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  placeholder={isAr ? 'مثال: واتساب الشخصي' : 'e.g. Personal WhatsApp'}
                />
              </div>
              <div>
                <label htmlFor="mfa-wa-phone" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم الواتساب (صيغة دولية)' : 'WhatsApp Number (E.164)'}
                </label>
                <input
                  id="mfa-wa-phone"
                  type="tel"
                  dir="ltr"
                  required
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                  placeholder="+218912345678"
                />
              </div>
            </div>
            <div>
              <label htmlFor="mfa-wa-apikey" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'مفتاح CallMeBot الشخصي' : 'Personal CallMeBot API Key'}
              </label>
              <input
                id="mfa-wa-apikey"
                type="text"
                dir="ltr"
                required
                value={waApiKey}
                onChange={(e) => setWaApiKey(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                placeholder={isAr ? 'أدخل المفتاح المرسل في واتساب' : 'Enter key from WhatsApp bot'}
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg border border-emerald-700 bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
            >
              {isAr ? 'إرسال رمز التحقق عبر واتساب' : 'Send Free WhatsApp OTP'}
            </button>
          </form>

          {pendingWaDeviceId && (
            <form onSubmit={confirmWaEnroll} className="space-y-2.5 pt-3 border-t border-slate-200">
              <input
                type="text"
                dir="ltr"
                required
                maxLength={6}
                pattern="\d{6}"
                value={waCode}
                onChange={(e) => setWaCode(e.target.value)}
                aria-label={isAr ? 'رمز التحقق عبر واتساب (6 أرقام)' : '6-digit WhatsApp OTP code'}
                placeholder={isAr ? 'رمز واتساب (6 أرقام)' : '6-digit WhatsApp code'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-center tabular-nums"
              />
              <button
                type="submit"
                className="w-full rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap"
              >
                {isAr ? 'تأكيد وتفعيل واتساب' : 'Confirm WhatsApp OTP'}
              </button>
            </form>
          )}
        </div>

        {/* 4. Optional Free SMS API (Textbelt zero-key tier) */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="border-b border-slate-200 pb-3 space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Smartphone className="w-4 h-4 text-slate-700 shrink-0" />
              <span>
                {isAr ? 'اختياري: رسائل SMS المجانية (Textbelt)' : 'Optional: Free SMS OTP (Textbelt)'}
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'يعمل مباشرة عبر البوابة العامة المجانية لـ Textbelt (رسالة واحدة مجانية يومياً بدون تسجيل أو متغيرات بيئة).'
                : 'Uses Textbelt public free tier automatically (1 free SMS/day with zero signup or API keys).'}
            </p>
          </div>

          <form onSubmit={startSmsEnroll} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="mfa-sms-label" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'تسمية الهاتف' : 'Phone Label'}
                </label>
                <input
                  id="mfa-sms-label"
                  type="text"
                  value={smsLabel}
                  onChange={(e) => setSmsLabel(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  placeholder={isAr ? 'هاتف العمل / الشخصي' : 'Phone label'}
                />
              </div>
              <div>
                <label htmlFor="mfa-sms-phone" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم الهاتف (صيغة دولية)' : 'Mobile Number (E.164)'}
                </label>
                <input
                  id="mfa-sms-phone"
                  type="tel"
                  dir="ltr"
                  required
                  value={smsPhone}
                  onChange={(e) => setSmsPhone(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                  placeholder="+218912345678"
                />
              </div>
            </div>
            <button
              type="submit"
              className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              {isAr ? 'إرسال رمز SMS مجاني' : 'Send Free SMS Code'}
            </button>
          </form>

          {pendingSmsDeviceId && (
            <form onSubmit={confirmSmsEnroll} className="space-y-2.5 pt-3 border-t border-slate-200">
              <input
                type="text"
                dir="ltr"
                required
                maxLength={6}
                value={smsCode}
                onChange={(e) => setSmsCode(e.target.value)}
                aria-label={isAr ? 'رمز التحقق عبر SMS (6 أرقام)' : '6-digit SMS verification code'}
                placeholder="6-digit SMS code"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-center tabular-nums"
              />
              <button
                type="submit"
                className="btn-brand w-full px-4 py-2 text-xs font-medium whitespace-nowrap"
              >
                {isAr ? 'تأكيد رمز SMS' : 'Confirm SMS OTP'}
              </button>
            </form>
          )}
        </div>
      </div>

      {/* Self-Service Personal Passcode Change */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="border-b border-slate-200 pb-3 space-y-1">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <KeyRound className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>{isAr ? 'تغيير رمز الدخول الشخصي' : 'Change Personal Passcode'}</span>
          </div>
          <p className="text-xs text-slate-600">
            {isAr
              ? 'حدّث رمز الدخول الخاص بحسابك (8 أحرف/أرقام على الأقل) دون الحاجة لتدخل مدير النظام.'
              : 'Update your own login passcode independently (minimum 8 characters, stored via scrypt hash).'}
          </p>
        </div>

        <form onSubmit={handleChangeOwnPasscode} className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
          <div>
            <label htmlFor="self-cur-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'رمز الدخول الحالي' : 'Current Passcode'}
            </label>
            <input
              id="self-cur-passcode"
              type="password"
              required
              autoComplete="current-password"
              value={currentPasscode}
              onChange={(e) => setCurrentPasscode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label htmlFor="self-new-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'رمز الدخول الجديد' : 'New Passcode'}
            </label>
            <input
              id="self-new-passcode"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={newPasscode}
              onChange={(e) => setNewPasscode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
            />
          </div>
          <div>
            <label htmlFor="self-conf-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'تأكيد الرمز الجديد' : 'Confirm New Passcode'}
            </label>
            <input
              id="self-conf-passcode"
              type="password"
              required
              minLength={8}
              autoComplete="new-password"
              value={confirmNewPasscode}
              onChange={(e) => setConfirmNewPasscode(e.target.value)}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={changingPasscode}
            className="btn-brand px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
          >
            {changingPasscode
              ? isAr
                ? 'جاري الحفظ...'
                : 'Updating...'
              : isAr
                ? 'حفظ رمز الدخول الجديد'
                : 'Update Passcode'}
          </button>
        </form>
      </div>
    </div>
  );
};
