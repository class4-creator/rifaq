import React from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  KeyRound,
  LogOut,
  Shield,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS, UI_TEXT } from '../../i18n/translations';
import { RoleCode } from '../../types/sis';
import { LoginAuthPanel } from './LoginAuthPanel';

interface AccountSwitcherPageProps {
  onBack: () => void;
  onSuccess: () => void;
  onOpenMfa: () => void;
}

export const AccountSwitcherPage: React.FC<AccountSwitcherPageProps> = ({
  onBack,
  onSuccess,
  onOpenMfa,
}) => {
  const { locale, actor, publicData, logout, switchActiveRole } = useAuth();
  const [switchingRole, setSwitchingRole] = React.useState<string | null>(null);
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  return (
    <div className="space-y-6">
      {/* Page Header with Back Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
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
            <ShieldCheck className="w-5 h-5 text-brand shrink-0" />
            <h1 className="text-xl font-semibold text-slate-900">
              {!publicData?.passcodeInitialized ? t.auth.claimTitle : t.auth.switchRole}
            </h1>
          </div>
          <p className="text-xs text-slate-600">
            {isAr
              ? 'إدارة الجلسة النشطة والتبديل بين الحسابات والأدوار الجامعية وفق مصفوفة الصلاحيات والنطاقات'
              : 'Manage your active session and switch across university RBAC accounts, scopes, and governance roles.'}
          </p>
        </div>

        {actor && (
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenMfa}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Shield className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'إعدادات المصادقة الثنائية (MFA)' : 'MFA Security Settings'}</span>
            </button>
            <button
              type="button"
              onClick={logout}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3.5 py-2 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5 shrink-0" />
              <span>{t.auth.signOut}</span>
            </button>
          </div>
        )}
      </div>

      {/* Main Two-Column Rich Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Role & Account Switcher Workspace */}
        <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6">
          <div className="border-b border-slate-200 pb-3 mb-5">
            <h2 className="text-sm font-semibold text-slate-900">
              {isAr ? 'اختيار الحساب الجامعي أو تسجيل الدخول' : 'Select University Account or Sign In'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? 'اختر حساباً من الدليل أو أدخل البريد الجامعي ورمز الدخول.'
                : 'Select a university account from the directory or authenticate with your email and passcode.'}
            </p>
          </div>
          <LoginAuthPanel onSuccess={onSuccess} />
        </div>

        {/* Active Session Context & Capabilities Summary */}
        <div className="lg:col-span-5 space-y-6">
          {actor && (
            <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
              <div className="p-5 space-y-1">
                <div className="flex items-center gap-2 text-xs font-medium text-brand">
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span>{t.auth.activeAccount}</span>
                </div>
                <h3 className="text-base font-semibold text-slate-900">
                  {isAr ? actor.fullNameAr : actor.fullNameEn}
                </h3>
                <p className="text-xs text-slate-600">
                  {isAr ? actor.academicRankAr : actor.academicRankEn}
                  {' · '}
                  <span className="font-mono text-slate-500" dir="ltr">
                    {actor.email}
                  </span>
                </p>
              </div>

              <div className="p-5 grid grid-cols-3 gap-3 text-center">
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'الأدوار المسندة' : 'Assigned Roles'}
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                    {actor.roles.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'النطاقات' : 'Data Scopes'}
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                    {actor.scopes.length}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'الصلاحيات الفعالة' : 'Permissions'}
                  </div>
                  <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-brand">
                    {actor.effectivePermissions?.length ?? 0}
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-3">
                <div className="text-xs font-semibold text-slate-900">
                  {isAr ? 'الأدوار الوظيفية المفعلة' : 'Assigned Roles'}
                </div>
                <div className="space-y-2">
                  {actor.roles.map((r, idx) => {
                    const isActive = r.roleCode === actor.activeRole;
                    const isExpired = Boolean(
                      r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
                    );
                    return (
                      <div
                        key={`${r.roleCode}-${idx}`}
                        className="flex items-center justify-between gap-2 text-xs py-1.5 border-b border-slate-100 last:border-b-0"
                      >
                        <span
                          className={
                            isActive
                              ? 'font-semibold text-brand'
                              : 'font-medium text-slate-700'
                          }
                        >
                          {isAr
                            ? r.nameAr || ROLE_LABELS[r.roleCode as RoleCode]?.ar || r.roleCode
                            : r.nameEn || ROLE_LABELS[r.roleCode as RoleCode]?.en || r.roleCode}
                          {isActive && (
                            <span className="text-[11px] text-slate-500 font-normal">
                              {' '}
                              · {isAr ? 'الدور النشط' : 'Active'}
                            </span>
                          )}
                        </span>
                        <div className="flex items-center gap-2 shrink-0">
                          {r.expiresAt && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-mono tabular-nums text-slate-500">
                              <Clock className="w-3 h-3 shrink-0" />
                              <span>{r.expiresAt.slice(0, 10)}</span>
                            </span>
                          )}
                          {!isActive && !isExpired && (
                            <button
                              type="button"
                              disabled={switchingRole === r.roleCode}
                              onClick={async () => {
                                setSwitchingRole(r.roleCode);
                                await switchActiveRole(r.roleCode);
                                setSwitchingRole(null);
                              }}
                              className="rounded border border-emerald-700 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-800 hover:text-white disabled:opacity-50 whitespace-nowrap"
                            >
                              {isAr ? 'تفعيل هذا الدور' : 'Switch to Role'}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="p-5 space-y-2.5">
                <div className="text-xs font-semibold text-slate-900">
                  {isAr ? 'النطاق الإداري للبيانات' : 'Hierarchical Data Scopes'}
                </div>
                <div className="space-y-1.5">
                  {actor.scopes.map((s, idx) => (
                    <div
                      key={`${s.scopeLevel}-${s.targetId}-${idx}`}
                      className="flex items-center justify-between gap-2 text-xs text-slate-700"
                    >
                      <span className="font-mono text-[11px] text-slate-500">{s.scopeLevel}</span>
                      <span className="font-mono text-[11px] text-slate-900">{s.targetId}</span>
                    </div>
                  ))}
                </div>
              </div>

              {actor.effectivePermissions && actor.effectivePermissions.length > 0 && (
                <div className="p-5 space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <KeyRound className="w-3.5 h-3.5 text-brand shrink-0" />
                    <span>{isAr ? 'الصلاحيات الممنوحة للجلسة' : 'Effective Session Permissions'}</span>
                  </div>
                  <div className="text-[11px] font-mono text-slate-600 leading-relaxed break-words">
                    {actor.effectivePermissions.join(' · ')}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
