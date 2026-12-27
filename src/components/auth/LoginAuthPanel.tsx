import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  MessageCircle,
  Search,
  ShieldCheck,
  Smartphone,
  UserCheck,
} from 'lucide-react';
import {
  type MfaChallengeDevice,
  type PublicAccountSummary,
  useAuth,
} from '../../context/AuthContext';
import { ROLE_LABELS, UI_TEXT } from '../../i18n/translations';
import { RoleCode } from '../../types/sis';

interface LoginAuthPanelProps {
  onSuccess?: () => void;
  compact?: boolean;
}

type RoleCategory = 'all' | 'leadership' | 'academic' | 'committees' | 'student_qa';

const LEADERSHIP_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

const ACADEMIC_ROLES = new Set<RoleCode>([
  RoleCode.GRAD_REGISTRAR,
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
]);

const COMMITTEE_ROLES = new Set<RoleCode>([
  RoleCode.GRADE_REVIEW_COMMITTEE,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.FINANCE_OFFICER,
]);

function getRoleCategory(role: RoleCode): RoleCategory {
  if (LEADERSHIP_ROLES.has(role)) return 'leadership';
  if (ACADEMIC_ROLES.has(role)) return 'academic';
  if (COMMITTEE_ROLES.has(role)) return 'committees';
  return 'student_qa';
}

function getScopeLabel(
  scopeLevel: string | null,
  targetId: string | null,
  isAr: boolean
): string {
  if (!scopeLevel) return isAr ? 'نطاق الجامعة' : 'University Scope';
  switch (scopeLevel) {
    case 'UNIVERSITY':
      return isAr ? 'نطاق الجامعة' : 'University';
    case 'COLLEGE':
      return isAr ? `الكلية (${targetId ?? ''})` : `College (${targetId ?? ''})`;
    case 'DEPARTMENT':
      return isAr ? `القسم (${targetId ?? ''})` : `Dept (${targetId ?? ''})`;
    case 'COURSE':
      return isAr ? `مقرر (${targetId ?? ''})` : `Course (${targetId ?? ''})`;
    case 'THESIS':
      return isAr ? `رسالة (${targetId ?? ''})` : `Thesis (${targetId ?? ''})`;
    default:
      return scopeLevel;
  }
}

export const LoginAuthPanel: React.FC<LoginAuthPanelProps> = ({
  onSuccess,
  compact = false,
}) => {
  const {
    locale,
    actor,
    publicData,
    loadingStatus,
    claimPasscode,
    requestPasscodeReset,
    confirmPasscodeReset,
    login,
    sendMfaSms,
    sendMfaWhatsApp,
    verifyMfaLogin,
  } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  // Credentials state
  const [emailInput, setEmailInput] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPasscode, setShowPasscode] = useState(false);
  const [capsLockOn, setCapsLockOn] = useState(false);

  // First-run passcode initialization state
  const [claimInput, setClaimInput] = useState('');
  const [claimConfirmInput, setClaimConfirmInput] = useState('');
  const [showClaimPasscode, setShowClaimPasscode] = useState(false);

  // Role directory search & filter
  const [roleSearch, setRoleSearch] = useState('');
  const [roleCategory, setRoleCategory] = useState<RoleCategory>('all');
  const [directoryExpanded, setDirectoryExpanded] = useState(false);

  // Status & feedback
  const [error, setError] = useState('');
  const [successNotice, setSuccessNotice] = useState('');
  const [busy, setBusy] = useState(false);

  // Self-service passcode reset state
  const [resetMode, setResetMode] = useState<'none' | 'request' | 'confirm'>('none');
  const [resetCode, setResetCode] = useState('');
  const [resetNewPasscode, setResetNewPasscode] = useState('');
  const [resetConfirmPasscode, setResetConfirmPasscode] = useState('');
  const [resetInfo, setResetInfo] = useState('');

  // MFA step-up state
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [mfaDevices, setMfaDevices] = useState<MfaChallengeDevice[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [mfaDigits, setMfaDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [backupCodeInput, setBackupCodeInput] = useState('');
  const [otpSentInfo, setOtpSentInfo] = useState('');
  const otpInputRefs = useRef<Array<HTMLInputElement | null>>([]);

  useEffect(() => {
    if (actor && !emailInput) {
      setEmailInput(actor.email);
    }
  }, [actor, emailInput]);

  const filteredAccounts = useMemo(() => {
    const accounts = publicData?.accounts ?? [];
    const q = roleSearch.trim().toLowerCase();
    return accounts.filter((acc) => {
      const accountRoles = acc.roles?.length ? acc.roles : [acc.roleCode];
      if (roleCategory !== 'all' && !accountRoles.some((rc) => getRoleCategory(rc) === roleCategory)) {
        return false;
      }
      if (!q) return true;
      return (
        acc.fullNameAr.toLowerCase().includes(q) ||
        acc.fullNameEn.toLowerCase().includes(q) ||
        acc.email.toLowerCase().includes(q) ||
        acc.academicRankAr.toLowerCase().includes(q) ||
        acc.academicRankEn.toLowerCase().includes(q) ||
        accountRoles.some((rc) => {
          const roleMeta = publicData?.rolesCatalog?.find((r) => r.code === rc);
          const roleLbl = ROLE_LABELS[rc];
          return (
            rc.toLowerCase().includes(q) ||
            (roleMeta?.nameAr ?? roleLbl?.ar ?? '').toLowerCase().includes(q) ||
            (roleMeta?.nameEn ?? roleLbl?.en ?? '').toLowerCase().includes(q)
          );
        })
      );
    });
  }, [publicData?.accounts, roleCategory, roleSearch]);

  const selectedAccountSummary: PublicAccountSummary | undefined = useMemo(() => {
    return publicData?.accounts.find(
      (a) => a.email.toLowerCase() === emailInput.trim().toLowerCase()
    );
  }, [emailInput, publicData?.accounts]);

  const resetMfa = () => {
    setMfaChallengeToken(null);
    setMfaDevices([]);
    setSelectedDeviceId('');
    setMfaDigits(['', '', '', '', '', '']);
    setBackupCodeInput('');
    setOtpSentInfo('');
    setError('');
  };

  const handleKeyEvents = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (typeof e.getModifierState === 'function') {
      setCapsLockOn(e.getModifierState('CapsLock'));
    }
  };

  const handleClaim = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (claimInput.trim().length < 6) {
      setError(
        isAr
          ? 'يجب أن لا يقل رمز الدخول عن 6 أحرف.'
          : 'Passcode must be at least 6 characters.'
      );
      return;
    }
    if (claimInput !== claimConfirmInput) {
      setError(
        isAr
          ? 'رمز الدخول وتأكيده غير متطابقين.'
          : 'Passcode and confirmation do not match.'
      );
      return;
    }
    setBusy(true);
    const res = await claimPasscode(claimInput);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setPasscode(claimInput);
    setClaimInput('');
    setClaimConfirmInput('');
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!emailInput.trim() || !passcode) {
      setError(
        isAr
          ? 'يرجى إدخال البريد الجامعي ورمز الدخول.'
          : 'Please enter your university email and passcode.'
      );
      return;
    }
    setBusy(true);
    const res = await login(emailInput.trim(), passcode);
    setBusy(false);
    if (!res.ok) {
      if (res.errorCode === 'PORTAL_UNINITIALIZED') {
        setPasscode('');
        setError('');
        return;
      }
      setError(res.message);
      return;
    }
    if (res.mfaRequired && res.mfaChallengeToken && res.devices?.length) {
      setMfaChallengeToken(res.mfaChallengeToken);
      setMfaDevices(res.devices);
      setSelectedDeviceId(res.devices[0].id);
      setMfaDigits(['', '', '', '', '', '']);
      setTimeout(() => otpInputRefs.current[0]?.focus(), 50);
      return;
    }
    setPasscode('');
    setSuccessNotice('');
    resetMfa();
    onSuccess?.();
  };

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setResetInfo('');
    if (!emailInput.trim()) {
      setError(
        isAr
          ? 'يرجى إدخال البريد الجامعي الرسمي أولاً.'
          : 'Please enter your official university email first.'
      );
      return;
    }
    setBusy(true);
    const res = await requestPasscodeReset(emailInput.trim());
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setResetInfo(res.message);
    if (res.smtpConfigured !== false) {
      setResetMode('confirm');
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (!emailInput.trim() || resetCode.trim().length !== 6) {
      setError(
        isAr
          ? 'يرجى إدخال البريد الجامعي ورمز التحقق المكون من 6 أرقام.'
          : 'Please provide your email and the 6-digit verification code.'
      );
      return;
    }
    if (resetNewPasscode.trim().length < 6) {
      setError(
        isAr
          ? 'يجب ألا يقل رمز الدخول الجديد عن 6 أحرف.'
          : 'New passcode must be at least 6 characters.'
      );
      return;
    }
    if (resetNewPasscode !== resetConfirmPasscode) {
      setError(
        isAr
          ? 'رمز الدخول الجديد وتأكيده غير متطابقين.'
          : 'New passcode and confirmation do not match.'
      );
      return;
    }
    setBusy(true);
    const res = await confirmPasscodeReset(
      emailInput.trim(),
      resetCode.trim(),
      resetNewPasscode.trim()
    );
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setResetMode('none');
    setResetCode('');
    setResetNewPasscode('');
    setResetConfirmPasscode('');
    setResetInfo('');
    setPasscode('');
    setSuccessNotice(res.message);
  };

  const handleSendSms = async () => {
    if (!mfaChallengeToken || !selectedDeviceId) return;
    setError('');
    setOtpSentInfo('');
    setBusy(true);
    const res = await sendMfaSms(mfaChallengeToken, selectedDeviceId);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setOtpSentInfo(
      isAr
        ? 'تم إرسال رمز التحقق عبر بوابة SMS المجانية.'
        : 'Verification code sent via Free SMS API.'
    );
  };

  const handleSendWhatsApp = async () => {
    if (!mfaChallengeToken || !selectedDeviceId) return;
    setError('');
    setOtpSentInfo('');
    setBusy(true);
    const res = await sendMfaWhatsApp(mfaChallengeToken, selectedDeviceId);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setOtpSentInfo(
      isAr
        ? 'تم إرسال رمز التحقق مجاناً إلى حساب واتساب الخاص بك.'
        : 'Verification code dispatched free to your WhatsApp account.'
    );
  };

  const mfaCode = mfaDigits.join('');

  const handleOtpDigitChange = (index: number, rawValue: string) => {
    const cleaned = rawValue.replace(/\D/g, '');
    if (!cleaned) {
      const next = [...mfaDigits];
      next[index] = '';
      setMfaDigits(next);
      return;
    }
    if (cleaned.length > 1) {
      const chars = cleaned.slice(0, 6).split('');
      const next = ['', '', '', '', '', ''];
      chars.forEach((c, i) => {
        next[i] = c;
      });
      setMfaDigits(next);
      const focusIdx = Math.min(chars.length, 5);
      otpInputRefs.current[focusIdx]?.focus();
      return;
    }
    const next = [...mfaDigits];
    next[index] = cleaned;
    setMfaDigits(next);
    if (index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpKeyDown = (index: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !mfaDigits[index] && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowLeft' && index > 0) {
      otpInputRefs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < 5) {
      otpInputRefs.current[index + 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    e.preventDefault();
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    const next = ['', '', '', '', '', ''];
    pasted.split('').forEach((c, i) => {
      next[i] = c;
    });
    setMfaDigits(next);
    const focusIdx = Math.min(pasted.length, 5);
    otpInputRefs.current[focusIdx]?.focus();
  };

  const handleVerifyMfa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mfaChallengeToken || !selectedDeviceId) return;
    const activeDevice = mfaDevices.find((d) => d.id === selectedDeviceId);
    const isBackup = activeDevice?.deviceType === 'BACKUP_CODES';
    const submittedCode = isBackup ? backupCodeInput.trim() : mfaCode;

    if (!isBackup && submittedCode.length !== 6) {
      setError(
        isAr
          ? 'يرجى إدخال رمز التحقق كاملاً (6 أرقام).'
          : 'Please enter the full 6-digit verification code.'
      );
      return;
    }
    if (isBackup && submittedCode.replace(/[^A-Za-z0-9]/g, '').length < 6) {
      setError(
        isAr ? 'يرجى إدخال رمز الاسترداد المكون من 8 أحرف.' : 'Please enter a valid recovery code.'
      );
      return;
    }

    setError('');
    setBusy(true);
    const res = await verifyMfaLogin(mfaChallengeToken, selectedDeviceId, submittedCode);
    setBusy(false);
    if (!res.ok) {
      setError(res.message);
      return;
    }
    setPasscode('');
    resetMfa();
    onSuccess?.();
  };

  if (loadingStatus && !publicData) {
    return (
      <div className="space-y-4 animate-pulse" aria-busy="true">
        <div className="h-9 w-full rounded-lg bg-slate-100" />
        <div className="grid grid-cols-2 gap-2.5">
          <div className="h-20 rounded-lg bg-slate-100" />
          <div className="h-20 rounded-lg bg-slate-100" />
          <div className="h-20 rounded-lg bg-slate-100" />
          <div className="h-20 rounded-lg bg-slate-100" />
        </div>
        <div className="h-36 w-full rounded-lg bg-slate-100" />
      </div>
    );
  }

  // Two-Factor Verification (MFA) Step-Up State
  if (mfaChallengeToken) {
    const activeMfaDevice = mfaDevices.find((d) => d.id === selectedDeviceId);
    const BackArrow = isAr ? ArrowRight : ArrowLeft;

    return (
      <form onSubmit={handleVerifyMfa} className="space-y-5">
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
            <span className="font-medium text-emerald-800">
              {isAr ? 'الخطوة 2 من 2 · التحقق الثنائي (MFA)' : 'Step 2 of 2 · Two-Factor Verification'}
            </span>
            <span className="font-mono truncate max-w-[200px]">{emailInput}</span>
          </div>
          <h2 className="text-lg font-semibold text-slate-900">
            {isAr ? 'تأكيد الهوية الموثقة' : 'Verify Your Identity'}
          </h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            {isAr
              ? 'هذا الحساب محمي بالمصادقة الثنائية. اختر جهاز التحقق وأدخل الرمز المكون من 6 أرقام.'
              : 'This account has MFA enabled. Select a registered device and enter the 6-digit verification code.'}
          </p>
        </div>

        {/* Registered Devices Selector */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-slate-700">
            {isAr ? 'جهاز التحقق المسجل' : 'Registered MFA Device'}
          </span>
          <div className="space-y-2">
            {mfaDevices.map((d) => {
              const selected = d.id === selectedDeviceId;
              const DeviceIcon =
                d.deviceType === 'WHATSAPP'
                  ? MessageCircle
                  : d.deviceType === 'SMS'
                    ? Smartphone
                    : ShieldCheck;
              return (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => {
                    setSelectedDeviceId(d.id);
                    setOtpSentInfo('');
                    setError('');
                  }}
                  className={`w-full flex items-center justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-start transition-colors ${
                    selected
                      ? 'border-emerald-700 bg-emerald-50/70 text-slate-900'
                      : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <DeviceIcon
                      className={`w-4 h-4 shrink-0 ${
                        selected ? 'text-emerald-800' : 'text-slate-500'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{d.label}</div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                        <span>{d.deviceType}</span>
                        {d.maskedPhone && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono" dir="ltr">
                              {d.maskedPhone}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <div
                    className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                      selected
                        ? 'border-emerald-800 bg-emerald-800 text-white'
                        : 'border-slate-300 bg-white'
                    }`}
                  >
                    {selected && <Check className="w-2.5 h-2.5" />}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Free WhatsApp / SMS OTP Dispatch Bar */}
        {activeMfaDevice?.deviceType === 'WHATSAPP' && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2.5">
            <span className="text-xs text-emerald-950 flex items-center gap-2">
              <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
              <span className="font-mono" dir="ltr">
                {activeMfaDevice.maskedPhone}
              </span>
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleSendWhatsApp}
              className="btn-brand px-3 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isAr ? 'إرسال رمز واتساب (مجاني)' : 'Send WhatsApp OTP (Free)'}
            </button>
          </div>
        )}

        {activeMfaDevice?.deviceType === 'SMS' && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
            <span className="text-xs text-slate-700 flex items-center gap-2">
              <Smartphone className="w-4 h-4 text-slate-500 shrink-0" />
              <span className="font-mono" dir="ltr">
                {activeMfaDevice.maskedPhone}
              </span>
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={handleSendSms}
              className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {isAr ? 'إرسال رمز SMS مجاني' : 'Send Free SMS Code'}
            </button>
          </div>
        )}

        {/* OTP Input or Built-in Recovery Code Input */}
        {activeMfaDevice?.deviceType === 'BACKUP_CODES' ? (
          <div className="space-y-2">
            <label htmlFor="mfa-backup-code" className="block text-xs font-medium text-slate-700">
              {isAr ? 'رمز الاسترداد أحادي الاستخدام' : 'Single-Use Recovery Code'}
            </label>
            <input
              id="mfa-backup-code"
              type="text"
              dir="ltr"
              required
              value={backupCodeInput}
              onChange={(e) => setBackupCodeInput(e.target.value.toUpperCase())}
              placeholder="ABCD-EF12"
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center text-base font-mono font-semibold text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
            />
          </div>
        ) : (
          <div className="space-y-2">
            <label className="block text-xs font-medium text-slate-700">
              {isAr ? 'رمز التحقق (6 أرقام)' : '6-Digit Verification Code'}
            </label>
            <div className="grid grid-cols-6 gap-2" dir="ltr">
              {mfaDigits.map((digit, idx) => (
                <input
                  key={idx}
                  ref={(el) => {
                    otpInputRefs.current[idx] = el;
                  }}
                  type="text"
                  inputMode="numeric"
                  autoComplete={idx === 0 ? 'one-time-code' : 'off'}
                  maxLength={6}
                  value={digit}
                  onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                  onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                  onPaste={handleOtpPaste}
                  aria-label={`${isAr ? 'الرقم' : 'Digit'} ${idx + 1}`}
                  className="h-12 w-full rounded-lg border border-slate-300 bg-white text-center text-lg font-mono font-semibold text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  placeholder="·"
                />
              ))}
            </div>
          </div>
        )}

        {otpSentInfo && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>{otpSentInfo}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center gap-3 pt-1">
          <button
            type="button"
            onClick={resetMfa}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <BackArrow className="w-4 h-4" />
            <span>{isAr ? 'رجوع' : 'Back'}</span>
          </button>
          <button
            type="submit"
            disabled={
              busy ||
              (activeMfaDevice?.deviceType === 'BACKUP_CODES'
                ? backupCodeInput.replace(/[^A-Za-z0-9]/g, '').length < 6
                : mfaCode.length !== 6)
            }
            className="btn-brand flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>{isAr ? 'تأكيد الدخول' : 'Verify & Sign In'}</span>
          </button>
        </div>
      </form>
    );
  }

  const categoryTabs: Array<{ id: RoleCategory; label: string }> = [
    {
      id: 'all',
      label: isAr
        ? `الكل (${publicData?.accounts.length ?? 0})`
        : `All (${publicData?.accounts.length ?? 0})`,
    },
    { id: 'leadership', label: isAr ? 'القيادة' : 'Leadership' },
    { id: 'academic', label: isAr ? 'الأكاديمي' : 'Academic' },
    { id: 'committees', label: isAr ? 'اللجان والمالية' : 'Committees' },
    { id: 'student_qa', label: isAr ? 'الطالب والجودة' : 'Student & QA' },
  ];

  const renderRoleDirectory = () => (
    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5 space-y-2.5">
      <div className="relative">
        <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-3 pointer-events-none" />
        <input
          type="text"
          value={roleSearch}
          onChange={(e) => setRoleSearch(e.target.value)}
          placeholder={
            isAr
              ? 'ابحث بالاسم، البريد، أو الصلاحية...'
              : 'Search name, email, or role...'
          }
          aria-label={
            isAr
              ? 'ابحث بالاسم، البريد، أو الصلاحية'
              : 'Search name, email, or role'
          }
          className="w-full rounded-md border border-slate-200 bg-white ps-8 pe-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
        />
      </div>

      <div role="group" aria-label={isAr ? 'تصنيف الأدوار' : 'Role categories'} className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-200/70">
        {categoryTabs.map((tab) => {
          const active = roleCategory === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setRoleCategory(tab.id)}
              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      <div
        className={`overflow-y-auto divide-y divide-slate-200/80 rounded-md border border-slate-200 bg-white ${
          compact ? 'max-h-44' : 'max-h-56'
        }`}
        role="listbox"
        aria-label={t.auth.selectAccount}
      >
        {filteredAccounts.length === 0 ? (
          <div className="py-6 px-4 text-center text-xs text-slate-500">
            {isAr
              ? 'لا توجد حسابات مطابقة لبحثك.'
              : 'No matching accounts found.'}
          </div>
        ) : (
          filteredAccounts.map((acc) => {
            const accountRoles = acc.roles?.length ? acc.roles : [acc.roleCode];
            const rolesDisplay = accountRoles
              .map((rc) => {
                const roleMeta = publicData?.rolesCatalog?.find((r) => r.code === rc);
                return (
                  (isAr
                    ? roleMeta?.nameAr || ROLE_LABELS[rc]?.ar
                    : roleMeta?.nameEn || ROLE_LABELS[rc]?.en) || rc
                );
              })
              .join(' + ');
            const isSelected =
              emailInput.trim().toLowerCase() === acc.email.toLowerCase();
            const isExpired =
              Boolean(acc.expiresAt) &&
              new Date(acc.expiresAt!).getTime() < Date.now();
            const isCurrentActor =
              actor?.email.toLowerCase() === acc.email.toLowerCase();

            return (
              <button
                key={acc.id}
                type="button"
                role="option"
                aria-selected={isSelected}
                onClick={() => {
                  setEmailInput(acc.email);
                  setError('');
                }}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-start transition-colors ${
                  isSelected
                    ? 'bg-emerald-50/90 text-slate-900'
                    : 'hover:bg-slate-50 text-slate-800'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {isAr ? acc.fullNameAr : acc.fullNameEn}
                    </span>
                    {isCurrentActor && (
                      <span className="text-[11px] font-medium text-emerald-800 whitespace-nowrap shrink-0">
                        · {isAr ? 'نشط حالياً' : 'Active'}
                      </span>
                    )}
                    {isExpired && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 whitespace-nowrap shrink-0">
                        <AlertCircle className="w-3 h-3" />
                        <span>{isAr ? 'منتهي الصلاحية' : 'Expired'}</span>
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-slate-500">
                    <span className="font-medium text-emerald-800">
                      {rolesDisplay}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{getScopeLabel(acc.scopeLevel, acc.targetId, isAr)}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono text-slate-500" dir="ltr">
                      {acc.email}
                    </span>
                  </div>
                </div>

                <div
                  className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                    isSelected
                      ? 'border-emerald-800 bg-emerald-800 text-white'
                      : 'border-slate-300 bg-white'
                  }`}
                >
                  {isSelected && <Check className="w-2.5 h-2.5" />}
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );

  // First-Run Passcode Initialization View (inside credentials tab, or standalone if demo disabled)
  const renderPasscodeClaimForm = () => {
    const strengthScore =
      claimInput.length >= 12 ? 3 : claimInput.length >= 8 ? 2 : claimInput.length >= 6 ? 1 : 0;
    const strengthText =
      strengthScore === 3
        ? isAr
          ? 'قوي'
          : 'Strong'
        : strengthScore === 2
          ? isAr
            ? 'جيد'
            : 'Good'
          : strengthScore === 1
            ? isAr
              ? 'مقبول'
              : 'Fair'
            : isAr
              ? 'الحد الأدنى 6 أحرف'
              : 'Minimum 6 characters';

    return (
      <form onSubmit={handleClaim} className="space-y-5">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-800">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              {isAr ? 'الإعداد الأولي لتشفير المنظومة' : 'First-Run Cryptographic Setup'}
            </span>
          </div>
          <h3 className="text-base font-semibold text-slate-900">{t.auth.claimTitle}</h3>
          <p className="text-xs text-slate-600 leading-relaxed">{t.auth.claimSubtitle}</p>
        </div>

        <div className="space-y-4">
          <div>
            <label
              htmlFor="claim-passcode"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              {t.auth.passcodeLabel}
            </label>
            <div className="relative">
              <KeyRound aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-3 start-3 pointer-events-none" />
              <input
                id="claim-passcode"
                type={showClaimPasscode ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={6}
                value={claimInput}
                onChange={(e) => setClaimInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-10 py-2.5 text-sm font-mono placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                placeholder="••••••••••••"
                autoComplete="new-password"
              />
              <button
                type="button"
                onClick={() => setShowClaimPasscode((v) => !v)}
                className="absolute top-2 end-2 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                aria-label={
                  showClaimPasscode
                    ? isAr
                      ? 'إخفاء الرمز'
                      : 'Hide passcode'
                    : isAr
                      ? 'إظهار الرمز'
                      : 'Show passcode'
                }
              >
                {showClaimPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between gap-3">
              <div className="flex-1 grid grid-cols-3 gap-1.5">
                <div
                  className={`h-1 rounded-full transition-colors ${
                    strengthScore >= 1 ? 'bg-emerald-700' : 'bg-slate-200'
                  }`}
                />
                <div
                  className={`h-1 rounded-full transition-colors ${
                    strengthScore >= 2 ? 'bg-emerald-700' : 'bg-slate-200'
                  }`}
                />
                <div
                  className={`h-1 rounded-full transition-colors ${
                    strengthScore >= 3 ? 'bg-emerald-800' : 'bg-slate-200'
                  }`}
                />
              </div>
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                {strengthText}
              </span>
            </div>
          </div>

          <div>
            <label
              htmlFor="claim-passcode-confirm"
              className="block text-xs font-medium text-slate-700 mb-1.5"
            >
              {isAr ? 'تأكيد رمز الدخول' : 'Confirm Portal Passcode'}
            </label>
            <div className="relative">
              <KeyRound aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-3 start-3 pointer-events-none" />
              <input
                id="claim-passcode-confirm"
                type={showClaimPasscode ? 'text' : 'password'}
                dir="ltr"
                required
                minLength={6}
                value={claimConfirmInput}
                onChange={(e) => setClaimConfirmInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-3 py-2.5 text-sm font-mono placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                placeholder="••••••••••••"
                autoComplete="new-password"
              />
            </div>
          </div>
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy}
          className="btn-brand w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
        >
          {busy && <Loader2 className="w-4 h-4 animate-spin" />}
          <span>{t.auth.claimButton}</span>
        </button>
      </form>
    );
  };

  const renderResetPasscodeForm = () => {
    const BackArrow = isAr ? ArrowRight : ArrowLeft;
    const smtpActive = Boolean(publicData?.smtpConfigured);

    return (
      <form
        onSubmit={resetMode === 'request' ? handleRequestReset : handleConfirmReset}
        className="space-y-4"
      >
        <div className="space-y-1">
          <div className="flex items-center justify-between gap-2 text-xs text-emerald-800 font-medium">
            <span>
              {resetMode === 'request'
                ? isAr
                  ? 'استعادة الدخول · الخطوة 1 من 2'
                  : 'Passcode Recovery · Step 1 of 2'
                : isAr
                  ? 'تأكيد الرمز · الخطوة 2 من 2'
                  : 'Verify Code · Step 2 of 2'}
            </span>
          </div>
          <h3 className="text-base font-semibold text-slate-900">
            {isAr ? 'إعادة تعيين رمز الدخول عبر البريد الجامعي' : 'Reset Passcode via University Email'}
          </h3>
          <p className="text-xs text-slate-600 leading-relaxed">
            {resetMode === 'request'
              ? isAr
                ? 'أدخل بريدك الجامعي لإرسال رمز تحقق أحادي الاستخدام صالح لمدة 15 دقيقة.'
                : 'Enter your university email to receive a single-use 15-minute verification code.'
              : isAr
                ? 'أدخل الرمز المرسل إلى بريدك الإلكتروني واختر رمز دخول شخصي جديد.'
                : 'Enter the 6-digit code sent to your email and choose a new personal passcode.'}
          </p>
        </div>

        {!smtpActive && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900 leading-relaxed">
            {isAr
              ? 'ملاحظة: خادم البريد الإلكتروني (SMTP) غير مضبوط حالياً على الخادم. إذا لم تستلم رمزاً، يُرجى التواصل مع مدير النظام لإعادة تعيين كلمة المرور.'
              : 'Note: Outgoing SMTP mail is not currently configured on this server. Contact the System Administrator for an administrative password reset if needed.'}
          </div>
        )}

        <div>
          <label htmlFor="reset-email" className="block text-xs font-medium text-slate-700 mb-1.5">
            {isAr ? 'البريد الجامعي الرسمي' : 'Official University Email'}
          </label>
          <input
            id="reset-email"
            type="email"
            required
            dir="ltr"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="name@alrifaq.edu.ly"
            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
          />
        </div>

        {resetMode === 'confirm' && (
          <>
            <div>
              <label htmlFor="reset-code" className="block text-xs font-medium text-slate-700 mb-1.5">
                {isAr ? 'رمز التحقق (6 أرقام)' : 'Verification Code (6 digits)'}
              </label>
              <input
                id="reset-code"
                type="text"
                inputMode="numeric"
                dir="ltr"
                required
                maxLength={6}
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="123456"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-center text-base font-mono font-semibold text-slate-900 placeholder:text-slate-400 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
            </div>

            <div>
              <label htmlFor="reset-new-passcode" className="block text-xs font-medium text-slate-700 mb-1.5">
                {isAr ? 'رمز الدخول الجديد' : 'New Passcode'}
              </label>
              <input
                id="reset-new-passcode"
                type="password"
                dir="ltr"
                required
                minLength={6}
                maxLength={128}
                value={resetNewPasscode}
                onChange={(e) => setResetNewPasscode(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-mono text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
            </div>

            <div>
              <label htmlFor="reset-confirm-passcode" className="block text-xs font-medium text-slate-700 mb-1.5">
                {isAr ? 'تأكيد رمز الدخول الجديد' : 'Confirm New Passcode'}
              </label>
              <input
                id="reset-confirm-passcode"
                type="password"
                dir="ltr"
                required
                minLength={6}
                maxLength={128}
                value={resetConfirmPasscode}
                onChange={(e) => setResetConfirmPasscode(e.target.value)}
                placeholder="••••••••"
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-mono text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
            </div>
          </>
        )}

        {resetInfo && (
          <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
            <span>{resetInfo}</span>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
          >
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-1">
          <button
            type="button"
            onClick={() => {
              setResetMode('none');
              setError('');
              setResetInfo('');
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <BackArrow className="w-4 h-4" />
            <span>{isAr ? 'رجوع' : 'Back'}</span>
          </button>

          <button
            type="submit"
            disabled={busy}
            className="btn-brand flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
          >
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {resetMode === 'request'
                ? isAr
                  ? 'إرسال رمز التحقق'
                  : 'Send Reset Code'
                : isAr
                  ? 'حفظ رمز الدخول الجديد'
                  : 'Set New Passcode'}
            </span>
          </button>
        </div>

        {resetMode === 'request' && (
          <button
            type="button"
            onClick={() => {
              setError('');
              setResetMode('confirm');
            }}
            className="text-xs font-medium text-emerald-800 hover:underline"
          >
            {isAr ? 'لديّ رمز تحقق بالفعل' : 'I already have a 6-digit reset code'}
          </button>
        )}
      </form>
    );
  };

  return (
    <div className="space-y-5">
      {!publicData?.passcodeInitialized ? (
        renderPasscodeClaimForm()
      ) : resetMode !== 'none' ? (
        renderResetPasscodeForm()
      ) : (
        <form onSubmit={handleLogin} className="space-y-5">
          {publicData?.publicDemoDirectoryEnabled !== false &&
            (publicData?.accounts?.length ?? 0) > 0 && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700">
                    {t.auth.selectAccount}
                  </span>
                  <button
                    type="button"
                    onClick={() => setDirectoryExpanded((v) => !v)}
                    className="text-xs font-medium text-emerald-800 hover:text-emerald-900 hover:underline whitespace-nowrap shrink-0"
                  >
                    {directoryExpanded
                      ? isAr
                        ? 'إخفاء الدليل'
                        : 'Collapse Directory'
                      : isAr
                        ? 'عرض دليل الأدوار'
                        : 'Browse Role Directory'}
                  </button>
                </div>
                {directoryExpanded && renderRoleDirectory()}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="login-email"
                  className="block text-xs font-medium text-slate-700"
                >
                  {isAr ? 'البريد الجامعي الرسمي' : 'Official University Email'}
                </label>
                {selectedAccountSummary && (
                  <span className="text-[11px] text-slate-500 truncate max-w-[220px]">
                    {isAr
                      ? selectedAccountSummary.academicRankAr
                      : selectedAccountSummary.academicRankEn}
                  </span>
                )}
              </div>
              <div className="relative">
                <UserCheck aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-3 start-3 pointer-events-none" />
                <input
                  id="login-email"
                  type="email"
                  required
                  dir="ltr"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-3 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  placeholder="name@alrifaq.edu.ly"
                  autoComplete="username"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="login-passcode"
                  className="block text-xs font-medium text-slate-700"
                >
                  {t.auth.passcodeLabel}
                </label>
                {capsLockOn && (
                  <span className="text-[11px] font-medium text-amber-700">
                    {isAr ? 'مفتاح الأحرف الكبيرة مفعّل' : 'Caps Lock is on'}
                  </span>
                )}
              </div>
              <div className="relative">
                <KeyRound aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-3 start-3 pointer-events-none" />
                <input
                  id="login-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  dir="ltr"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  onKeyUp={handleKeyEvents}
                  onKeyDown={handleKeyEvents}
                  className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-10 py-2.5 text-sm font-mono text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  placeholder="••••••••"
                  autoComplete="current-password"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((v) => !v)}
                  className="absolute top-2 end-2 rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                  aria-label={
                    showPasscode
                      ? isAr
                        ? 'إخفاء رمز الدخول'
                        : 'Hide passcode'
                      : isAr
                        ? 'إظهار رمز الدخول'
                        : 'Show passcode'
                  }
                >
                  {showPasscode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="mt-1.5 flex justify-end">
                <button
                  type="button"
                  onClick={() => {
                    setError('');
                    setSuccessNotice('');
                    setResetInfo('');
                    setResetMode('request');
                  }}
                  className="text-xs font-medium text-emerald-800 hover:text-emerald-900 hover:underline"
                >
                  {isAr ? 'نسيت رمز الدخول؟' : 'Forgot passcode?'}
                </button>
              </div>
            </div>

            {successNotice && (
              <div
                role="status"
                className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-xs font-medium text-emerald-900"
              >
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                <span>{successNotice}</span>
              </div>
            )}

            {error && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2.5 text-xs font-medium text-red-800"
              >
                <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <button
              type="submit"
              disabled={busy}
              className="btn-brand w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              <span>{t.auth.loginButton}</span>
            </button>
          </form>
        )}
    </div>
  );
};
