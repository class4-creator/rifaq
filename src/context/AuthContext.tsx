import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  AcademicParameters,
  AcademicTermSeason,
  AcademicTermStatus,
  AuthUser,
  Locale,
  PublicAdmissionsConfig,
  RoleCode,
  RoleDefinition,
  VisualIdentityConfig,
} from '../types/sis';
import {
  DEFAULT_VISUAL_IDENTITY,
  darkenHex,
  getRadiusPx,
  hexToSoftRgba,
  mergeVisualIdentity,
} from '../utils/branding';

export interface PublicAccountSummary {
  id: string;
  email: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  roleCode: RoleCode;
  roles?: RoleCode[];
  expiresAt: string | null;
  scopeLevel: string | null;
  targetId: string | null;
}

export interface PublicOverviewData {
  passcodeInitialized: boolean;
  passcodeSource?: 'env' | 'db' | 'unclaimed';
  publicDemoDirectoryEnabled?: boolean;
  secondaryModulesEnabled?: boolean;
  smtpConfigured?: boolean;
  academicParams?: AcademicParameters;
  visualIdentity?: VisualIdentityConfig;
  publicAdmissions?: PublicAdmissionsConfig;
  activeTerm?: {
    id: string;
    code: string;
    academicYear: string;
    season: AcademicTermSeason;
    labelAr: string;
    labelEn: string;
    status: AcademicTermStatus;
    startDate: string;
    endDate: string;
  } | null;
  admissionTerms?: Array<{
    id: string;
    code: string;
    labelAr: string;
    labelEn: string;
    admissionsStart: string;
    admissionsEnd: string;
    status: AcademicTermStatus;
  }>;
  stats: {
    totalStudents: number;
    activeResearch: number;
    lockedGrades: number;
    verifiedDocs: number;
  };
  colleges: { id: string; name_ar: string; name_en: string; code: string }[];
  rolesCatalog?: RoleDefinition[];
  accounts: PublicAccountSummary[];
}

export interface MfaChallengeDevice {
  id: string;
  deviceType: 'TOTP' | 'SMS' | 'WHATSAPP' | 'BACKUP_CODES';
  label: string;
  maskedPhone: string | null;
}

export interface LoginResult {
  ok: boolean;
  errorCode?: string;
  mfaRequired?: boolean;
  mfaChallengeToken?: string;
  twilioConfigured?: boolean;
  whatsappCloudConfigured?: boolean;
  devices?: MfaChallengeDevice[];
  message: string;
}

interface AuthContextValue {
  locale: Locale;
  setLocale: (loc: Locale) => void;
  token: string | null;
  actor: AuthUser | null;
  publicData: PublicOverviewData | null;
  visualIdentity: VisualIdentityConfig;
  loadingStatus: boolean;
  refreshPublicStatus: () => Promise<void>;
  refreshActor: () => Promise<void>;
  claimPasscode: (passcode: string) => Promise<{ ok: boolean; message: string }>;
  requestPasscodeReset: (email: string) => Promise<{ ok: boolean; smtpConfigured?: boolean; message: string }>;
  confirmPasscodeReset: (
    email: string,
    code: string,
    newPasscode: string
  ) => Promise<{ ok: boolean; message: string }>;
  login: (email: string, passcode: string) => Promise<LoginResult>;
  switchActiveRole: (roleCode: RoleCode | string) => Promise<{ ok: boolean; message?: string }>;
  sendMfaSms: (mfaChallengeToken: string, deviceId: string) => Promise<{ ok: boolean; message: string }>;
  sendMfaWhatsApp: (mfaChallengeToken: string, deviceId: string) => Promise<{ ok: boolean; message: string }>;
  verifyMfaLogin: (
    mfaChallengeToken: string,
    deviceId: string,
    code: string
  ) => Promise<{ ok: boolean; message: string }>;
  updateSessionToken: (nextToken: string) => void;
  logout: () => void;
  apiFetch: <T = unknown>(
    path: string,
    options?: RequestInit
  ) => Promise<{ ok: boolean; status: number; data: T; errorMessage?: string }>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [locale, setLocaleState] = useState<Locale>('ar-LY');
  // Token kept strictly in React memory (never localStorage/sessionStorage)
  const [token, setToken] = useState<string | null>(null);
  const [actor, setActor] = useState<AuthUser | null>(null);
  const [publicData, setPublicData] = useState<PublicOverviewData | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(true);

  const setLocale = useCallback((loc: Locale) => {
    setLocaleState(loc);
    document.documentElement.lang = loc === 'ar-LY' ? 'ar' : 'en';
    document.documentElement.dir = loc === 'ar-LY' ? 'rtl' : 'ltr';
  }, []);

  const visualIdentity = useMemo(
    () =>
      publicData?.visualIdentity
        ? mergeVisualIdentity(publicData.visualIdentity)
        : DEFAULT_VISUAL_IDENTITY,
    [publicData?.visualIdentity]
  );

  useEffect(() => {
    document.documentElement.lang = locale === 'ar-LY' ? 'ar' : 'en';
    document.documentElement.dir = locale === 'ar-LY' ? 'rtl' : 'ltr';
  }, [locale]);

  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty('--brand-primary', visualIdentity.primaryColor);
    root.style.setProperty('--brand-primary-hover', darkenHex(visualIdentity.primaryColor, 0.18));
    root.style.setProperty('--brand-primary-soft', hexToSoftRgba(visualIdentity.primaryColor, 0.09));
    root.style.setProperty('--brand-accent', visualIdentity.accentColor);
    root.style.setProperty('--brand-radius', getRadiusPx(visualIdentity.borderRadius));
    root.dataset.fontPreset = visualIdentity.fontPreset;
    document.title =
      locale === 'ar-LY'
        ? `${visualIdentity.systemTitleAr} — ${visualIdentity.institutionNameAr}`
        : `${visualIdentity.systemTitleEn} | ${visualIdentity.institutionNameEn}`;
  }, [locale, visualIdentity]);

  const refreshPublicStatus = useCallback(async () => {
    setLoadingStatus(true);
    try {
      let res: Response | null = null;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          res = await fetch('/api/v1/public/status');
          break;
        } catch {
          if (attempt === 0) {
            await new Promise((r) => setTimeout(r, 400));
          }
        }
      }
      if (res && res.ok) {
        const data = (await res.json()) as PublicOverviewData;
        setPublicData(data);
      }
    } catch {
      // Transient disconnect or server restart; UI keeps last known state.
    } finally {
      setLoadingStatus(false);
    }
  }, []);

  useEffect(() => {
    refreshPublicStatus();
  }, [refreshPublicStatus]);

  const claimPasscode = useCallback(
    async (passcode: string) => {
      const res = await fetch('/api/v1/auth/claim-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ passcode }),
      });
      const json = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          message: locale === 'ar-LY' ? json.messageAr || json.error : json.messageEn || json.error,
        };
      }
      await refreshPublicStatus();
      return {
        ok: true,
        message: locale === 'ar-LY' ? json.messageAr : json.messageEn,
      };
    },
    [locale, refreshPublicStatus]
  );

  const requestPasscodeReset = useCallback(
    async (email: string) => {
      const res = await fetch('/api/v1/auth/forgot-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const json = await res.json().catch(() => ({}));
      const message =
        locale === 'ar-LY'
          ? json.messageAr || json.messageEn || json.error || 'Request failed'
          : json.messageEn || json.messageAr || json.error || 'Request failed';
      return {
        ok: res.ok,
        smtpConfigured: typeof json.smtpConfigured === 'boolean' ? json.smtpConfigured : undefined,
        message,
      };
    },
    [locale]
  );

  const confirmPasscodeReset = useCallback(
    async (email: string, code: string, newPasscode: string) => {
      const res = await fetch('/api/v1/auth/reset-passcode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code, newPasscode }),
      });
      const json = await res.json().catch(() => ({}));
      const message =
        locale === 'ar-LY'
          ? json.messageAr || json.messageEn || json.error || 'Reset failed'
          : json.messageEn || json.messageAr || json.error || 'Reset failed';
      return { ok: res.ok, message };
    },
    [locale]
  );

  const login = useCallback(
    async (email: string, passcode: string): Promise<LoginResult> => {
      let res: Response;
      try {
        res = await fetch('/api/v1/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email, passcode }),
        });
      } catch {
        return {
          ok: false,
          errorCode: 'NETWORK_ERROR',
          message:
            locale === 'ar-LY'
              ? 'تعذر الاتصال بالخادم حالياً. يرجى المحاولة بعد لحظات.'
              : 'Unable to reach the server right now. Please try again in a moment.',
        };
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (json.error === 'PORTAL_UNINITIALIZED') {
          await refreshPublicStatus();
        }
        return {
          ok: false,
          errorCode: typeof json.error === 'string' ? json.error : undefined,
          message: locale === 'ar-LY' ? json.messageAr || json.error : json.messageEn || json.error,
        };
      }
      if (json.mfaRequired) {
        return {
          ok: true,
          mfaRequired: true,
          mfaChallengeToken: json.mfaChallengeToken,
          twilioConfigured: json.twilioConfigured,
          whatsappCloudConfigured: json.whatsappCloudConfigured,
          devices: json.devices,
          message: '',
        };
      }
      setToken(json.token);
      setActor(json.actor);
      return { ok: true, mfaRequired: false, message: '' };
    },
    [locale, refreshPublicStatus]
  );

  const switchActiveRole = useCallback(
    async (roleCode: RoleCode | string): Promise<{ ok: boolean; message?: string }> => {
      if (!token) return { ok: false, message: 'Not authenticated' };
      let res: Response;
      try {
        res = await fetch('/api/v1/auth/switch-role', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ roleCode }),
        });
      } catch {
        return {
          ok: false,
          message:
            locale === 'ar-LY'
              ? 'تعذر الاتصال بالخادم حالياً. يرجى المحاولة بعد لحظات.'
              : 'Unable to reach the server right now. Please try again in a moment.',
        };
      }
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        return {
          ok: false,
          message:
            locale === 'ar-LY'
              ? json.messageAr || json.error || 'Failed to switch role'
              : json.messageEn || json.error || 'Failed to switch role',
        };
      }
      setToken(json.token);
      setActor(json.actor);
      return { ok: true };
    },
    [locale, token]
  );

  const sendMfaSms = useCallback(
    async (mfaChallengeToken: string, deviceId: string) => {
      const res = await fetch('/api/v1/auth/mfa/send-sms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaChallengeToken, deviceId }),
      });
      const json = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          message: locale === 'ar-LY' ? json.messageAr || json.error : json.messageEn || json.error,
        };
      }
      return { ok: true, message: '' };
    },
    [locale]
  );

  const sendMfaWhatsApp = useCallback(
    async (mfaChallengeToken: string, deviceId: string) => {
      const res = await fetch('/api/v1/auth/mfa/send-whatsapp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaChallengeToken, deviceId }),
      });
      const json = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          message: locale === 'ar-LY' ? json.messageAr || json.error : json.messageEn || json.error,
        };
      }
      return { ok: true, message: '' };
    },
    [locale]
  );

  const verifyMfaLogin = useCallback(
    async (mfaChallengeToken: string, deviceId: string, code: string) => {
      const res = await fetch('/api/v1/auth/mfa/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mfaChallengeToken, deviceId, code }),
      });
      const json = await res.json();
      if (!res.ok) {
        return {
          ok: false,
          message: locale === 'ar-LY' ? json.messageAr || json.error : json.messageEn || json.error,
        };
      }
      setToken(json.token);
      setActor(json.actor);
      return { ok: true, message: '' };
    },
    [locale]
  );

  const updateSessionToken = useCallback((nextToken: string) => {
    if (nextToken && typeof nextToken === 'string') {
      setToken(nextToken);
    }
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setActor(null);
  }, []);

  const refreshActor = useCallback(async () => {
    if (!token) return;
    try {
      const res = await fetch('/api/v1/grad-studies/me', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (res.ok) {
        const json = (await res.json()) as { actor?: AuthUser };
        if (json.actor) setActor(json.actor);
      }
    } catch {
      // Transient disconnect or server restart; keep current actor state.
    }
  }, [token]);

  const apiFetch = useCallback(
    async <T = unknown>(path: string, options: RequestInit = {}) => {
      const headers = new Headers(options.headers);
      if (!headers.has('Content-Type') && options.body) {
        headers.set('Content-Type', 'application/json');
      }
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const method = (options.method || 'GET').toUpperCase();
      const maxAttempts = method === 'GET' || method === 'HEAD' ? 2 : 1;
      let res: Response | null = null;

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          res = await fetch(path, { ...options, headers });
          break;
        } catch {
          if (attempt + 1 < maxAttempts) {
            await new Promise((r) => setTimeout(r, 400));
          }
        }
      }

      if (!res) {
        return {
          ok: false,
          status: 0,
          data: {} as T,
          errorMessage:
            locale === 'ar-LY'
              ? 'تعذر الاتصال بالخادم حالياً. يرجى المحاولة بعد لحظات.'
              : 'Unable to reach the server right now. Please try again in a moment.',
        };
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg =
          locale === 'ar-LY'
            ? data.messageAr || data.messageEn || data.error || `HTTP ${res.status}`
            : data.messageEn || data.messageAr || data.error || `HTTP ${res.status}`;
        return { ok: false, status: res.status, data: data as T, errorMessage: msg };
      }
      return { ok: true, status: res.status, data: data as T };
    },
    [locale, token]
  );

  return (
    <AuthContext.Provider
      value={{
        locale,
        setLocale,
        token,
        actor,
        publicData,
        visualIdentity,
        loadingStatus,
        refreshPublicStatus,
        refreshActor,
        claimPasscode,
        requestPasscodeReset,
        confirmPasscodeReset,
        login,
        switchActiveRole,
        sendMfaSms,
        sendMfaWhatsApp,
        verifyMfaLogin,
        updateSessionToken,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
