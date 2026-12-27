import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  ChevronDown,
  ExternalLink,
  HelpCircle,
  Lightbulb,
  Printer,
  RotateCcw,
  Scale,
  Search,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DECREE_501_QUICK_REFS,
  HELP_FAQS,
  HELP_TIPS,
  HelpTipEntry,
  HelpWorkspaceTarget,
  MODULE_MANUALS,
  ROLE_MANUALS,
} from '../../data/helpManualsData';
import { ROLE_LABELS, UI_TEXT } from '../../i18n/translations';
import { RoleCode } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { getEffectiveRoleCode } from '../../utils/rbac';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { AnimatedTaskCheckmark } from '../ui/MicroInteractions';

type HelpSubTab = 'myRole' | 'manuals' | 'tipsFaq';
type TipCategoryFilter = 'ALL' | HelpTipEntry['category'];

interface HelpCenterConsoleProps {
  initialChapterId?: string;
  focusNonce?: number;
  canOpenWorkspace: (tab: HelpWorkspaceTarget) => boolean;
  onOpenWorkspace: (tab: HelpWorkspaceTarget) => void;
}

const CHECKLIST_STORAGE_KEY = 'alrifaq_help_role_checklist_v1';

export const HelpCenterConsole: React.FC<HelpCenterConsoleProps> = ({
  initialChapterId,
  focusNonce,
  canOpenWorkspace,
  onOpenWorkspace,
}) => {
  const { actor, locale, visualIdentity } = useAuth();
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];

  const effectiveRole = useMemo<RoleCode>(() => {
    const code = getEffectiveRoleCode(actor);
    if (ROLE_MANUALS.some((r) => r.role === code)) {
      return code as RoleCode;
    }
    return RoleCode.GRADUATE_STUDENT;
  }, [actor]);

  const [subTab, setSubTab] = useState<HelpSubTab>('myRole');
  const [selectedRole, setSelectedRole] = useState<RoleCode>(effectiveRole);
  const [selectedChapterId, setSelectedChapterId] = useState<string>(
    initialChapterId || MODULE_MANUALS[0].id
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [tipFilter, setTipFilter] = useState<TipCategoryFilter>('ALL');
  const [openFaqIds, setOpenFaqIds] = useState<Record<string, boolean>>({
    'faq-masked': true,
    'faq-self-approve': true,
  });

  const [completedSteps, setCompletedSteps] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem(CHECKLIST_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed as Record<string, boolean>;
      }
    } catch {
      // ignore storage failure
    }
    return {};
  });

  useEffect(() => {
    setSelectedRole(effectiveRole);
  }, [effectiveRole]);

  useEffect(() => {
    if (initialChapterId && MODULE_MANUALS.some((c) => c.id === initialChapterId)) {
      setSelectedChapterId(initialChapterId);
      setSubTab('manuals');
    }
  }, [initialChapterId, focusNonce]);

  const persistChecklist = (next: Record<string, boolean>) => {
    setCompletedSteps(next);
    try {
      localStorage.setItem(CHECKLIST_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore storage quota errors
    }
  };

  const toggleChecklistStep = (stepId: string) => {
    persistChecklist({
      ...completedSteps,
      [stepId]: !completedSteps[stepId],
    });
  };

  const roleManual = useMemo(
    () => ROLE_MANUALS.find((r) => r.role === selectedRole) ?? ROLE_MANUALS[0],
    [selectedRole]
  );

  const roleSelectOptions: SearchableOption[] = useMemo(
    () =>
      ROLE_MANUALS.map((r) => {
        const label = ROLE_LABELS[r.role];
        const isCurrent = r.role === effectiveRole;
        return {
          value: r.role,
          label: isAr ? label?.ar || r.role : label?.en || r.role,
          sublabel: `${isAr ? r.scopeAr : r.scopeEn}${
            isCurrent ? (isAr ? ' · دورك الحالي' : ' · Active Role') : ''
          }`,
          keywords: `${r.role} ${label?.ar || ''} ${label?.en || ''} ${r.scopeAr} ${r.scopeEn}`,
        };
      }),
    [effectiveRole, isAr]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredChapters = useMemo(() => {
    if (!normalizedQuery) return MODULE_MANUALS;
    return MODULE_MANUALS.filter((ch) => {
      const haystack = [
        ch.number,
        ch.categoryAr,
        ch.categoryEn,
        ch.titleAr,
        ch.titleEn,
        ch.summaryAr,
        ch.summaryEn,
        ch.audienceAr,
        ch.audienceEn,
        ...ch.steps.flatMap((s) => [s.titleAr, s.titleEn, s.detailAr, s.detailEn]),
        ...ch.proTipsAr,
        ...ch.proTipsEn,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [normalizedQuery]);

  const activeChapter = useMemo(() => {
    const exact = filteredChapters.find((c) => c.id === selectedChapterId);
    return exact ?? filteredChapters[0] ?? MODULE_MANUALS[0];
  }, [filteredChapters, selectedChapterId]);

  const filteredTips = useMemo(() => {
    return HELP_TIPS.filter((tip) => {
      if (tipFilter !== 'ALL' && tip.category !== tipFilter) return false;
      if (!normalizedQuery) return true;
      const hay = `${tip.titleAr} ${tip.titleEn} ${tip.bodyAr} ${tip.bodyEn}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [normalizedQuery, tipFilter]);

  const filteredRules = useMemo(() => {
    if (!normalizedQuery) return DECREE_501_QUICK_REFS;
    return DECREE_501_QUICK_REFS.filter((r) => {
      const hay = `${r.topicAr} ${r.topicEn} ${r.thresholdValue} ${r.ruleSummaryAr} ${r.ruleSummaryEn}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [normalizedQuery]);

  const filteredFaqs = useMemo(() => {
    if (!normalizedQuery) return HELP_FAQS;
    return HELP_FAQS.filter((f) => {
      const hay = `${f.questionAr} ${f.questionEn} ${f.answerAr} ${f.answerEn}`.toLowerCase();
      return hay.includes(normalizedQuery);
    });
  }, [normalizedQuery]);

  const roleStepCompletedCount = roleManual.firstStepsChecklist.filter(
    (s) => completedSteps[s.id]
  ).length;
  const roleStepTotal = roleManual.firstStepsChecklist.length;
  const roleCompletionPct =
    roleStepTotal > 0 ? Math.round((roleStepCompletedCount / roleStepTotal) * 100) : 0;

  const resetCurrentRoleChecklist = () => {
    const next = { ...completedSteps };
    for (const step of roleManual.firstStepsChecklist) {
      delete next[step.id];
    }
    persistChecklist(next);
  };

  const JumpArrow = isAr ? ArrowLeft : ArrowRight;

  const renderTipCategoryLabel = (cat: HelpTipEntry['category']) => {
    switch (cat) {
      case 'workflow':
        return isAr ? 'كفاءة العمل' : 'Workflow Tip';
      case 'decree501':
        return isAr ? 'ضوابط القرار 501' : 'Decree 501 Rule';
      case 'security':
        return isAr ? 'الأمان والصلاحيات' : 'Security & Access';
      case 'documents':
        return isAr ? 'الوثائق والنماذج' : 'Forms & QR Docs';
    }
  };

  return (
    <div className="space-y-6">
      {/* Print-Only Official Header */}
      <div className="hidden print:block border-b border-slate-300 pb-4 mb-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
            </h1>
            <p className="text-xs text-slate-600">
              {isAr ? visualIdentity.systemTitleAr : visualIdentity.systemTitleEn} ·{' '}
              {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
            </p>
          </div>
          <div className="text-end text-xs text-slate-600">
            <div className="font-semibold text-slate-900">
              {isAr ? 'دليل المستخدم والضوابط' : 'User Manual & Guidelines'}
            </div>
            <div>
              {isAr
                ? ROLE_LABELS[selectedRole]?.ar || selectedRole
                : ROLE_LABELS[selectedRole]?.en || selectedRole}
            </div>
          </div>
        </div>
      </div>

      {/* Main Header & Controls */}
      <section className="no-print bg-white border border-slate-200 rounded-xl p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1.5 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span>{t.nav.helpCenter}</span>
              <span aria-hidden="true">·</span>
              <span>
                {isAr
                  ? `الدور النشط: ${ROLE_LABELS[effectiveRole]?.ar || effectiveRole}`
                  : `Active Role: ${ROLE_LABELS[effectiveRole]?.en || effectiveRole}`}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {isAr
                  ? `${formatNumberEn(MODULE_MANUALS.length)} فصول · ${formatNumberEn(ROLE_MANUALS.length)} أدلة أدوار`
                  : `${formatNumberEn(MODULE_MANUALS.length)} chapters · ${formatNumberEn(ROLE_MANUALS.length)} role guides`}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 [text-wrap:balance]">
              {t.help.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">{t.help.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.help.printManual}</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs + Instant Search Toolbar */}
        <div className="pt-4 border-t border-slate-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div
            role="tablist"
            aria-label={isAr ? 'أقسام مركز المساعدة' : 'Help center sections'}
            className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar max-w-full w-full lg:w-auto self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'myRole'}
              onClick={() => setSubTab('myRole')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'myRole'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
              <span>{t.help.tabMyRole}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'manuals'}
              onClick={() => setSubTab('manuals')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'manuals'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
              <span>{t.help.tabManuals}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'tipsFaq'}
              onClick={() => setSubTab('tipsFaq')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'tipsFaq'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Lightbulb className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
              <span>{t.help.tabTipsFaq}</span>
            </button>
          </div>

          <div className="relative w-full lg:w-96">
            <Search
              className="w-4 h-4 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t.help.searchPlaceholder}
              aria-label={t.help.searchPlaceholder}
              className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-8 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-slate-500"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-400 hover:text-slate-700 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Search Quick-Jump Strip when user types a query */}
        {normalizedQuery && (
          <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              {isAr
                ? `نتائج البحث: ${formatNumberEn(filteredChapters.length)} فصول · ${formatNumberEn(filteredTips.length)} نصائح · ${formatNumberEn(filteredRules.length)} قواعد · ${formatNumberEn(filteredFaqs.length)} أسئلة`
                : `Search matches: ${formatNumberEn(filteredChapters.length)} chapters · ${formatNumberEn(filteredTips.length)} tips · ${formatNumberEn(filteredRules.length)} rules · ${formatNumberEn(filteredFaqs.length)} FAQs`}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {subTab !== 'manuals' && filteredChapters.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSubTab('manuals')}
                  className="text-brand font-medium hover:underline whitespace-nowrap"
                >
                  {isAr ? 'عرض الفصول المطابقة' : 'View matching chapters'}
                </button>
              )}
              {subTab !== 'tipsFaq' &&
                (filteredTips.length > 0 || filteredRules.length > 0 || filteredFaqs.length > 0) && (
                  <button
                    type="button"
                    onClick={() => setSubTab('tipsFaq')}
                    className="text-brand font-medium hover:underline whitespace-nowrap"
                  >
                    {isAr ? 'عرض النصائح والأسئلة' : 'View matching tips & FAQs'}
                  </button>
                )}
            </div>
          </div>
        )}
      </section>

      {/* TAB 1: Role-Tailored User Manual & Interactive Checklist */}
      {subTab === 'myRole' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Role Selector & Checklist Summary */}
          <div className="lg:col-span-4 space-y-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-slate-700">
                  {t.help.selectRoleLabel}
                </label>
                <SearchableSelect
                  value={selectedRole}
                  options={roleSelectOptions}
                  onChange={(val) => {
                    if (val) setSelectedRole(val as RoleCode);
                  }}
                  placeholder={isAr ? 'اختر الدور الجامعي...' : 'Select university role...'}
                />
                {selectedRole !== effectiveRole && (
                  <button
                    type="button"
                    onClick={() => setSelectedRole(effectiveRole)}
                    className="text-[11px] font-medium text-brand hover:underline"
                  >
                    {isAr ? 'العودة لدليل دوري النشط' : 'Back to my active role manual'}
                  </button>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-800 inline-flex items-center gap-1.5">
                    {roleCompletionPct === 100 && roleStepTotal > 0 && (
                      <AnimatedTaskCheckmark checked size="xs" animateOnMount />
                    )}
                    <span>{isAr ? 'تقدم قائمة البداية' : 'Onboarding Checklist'}</span>
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold transition-colors duration-200 ${
                      roleCompletionPct === 100 && roleStepTotal > 0
                        ? 'text-emerald-800'
                        : 'text-slate-700'
                    }`}
                  >
                    {formatNumberEn(roleStepCompletedCount)}/{formatNumberEn(roleStepTotal)} (
                    {formatNumberEn(roleCompletionPct)}%)
                  </span>
                </div>
                <div className="w-full h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full transition-[width] duration-300 ease-out"
                    style={{
                      width: `${roleCompletionPct}%`,
                      backgroundColor: 'var(--brand-primary)',
                    }}
                  />
                </div>
                {roleStepCompletedCount > 0 && (
                  <button
                    type="button"
                    onClick={resetCurrentRoleChecklist}
                    className="no-print inline-flex items-center gap-1 text-[11px] text-slate-500 hover:text-slate-900"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    <span>{isAr ? 'إعادة ضبط القائمة' : 'Reset checklist'}</span>
                  </button>
                )}
              </div>

              <div className="pt-3 border-t border-slate-200 space-y-2">
                <div className="text-xs font-semibold text-slate-800">
                  {isAr ? 'شاشات العمل المرتبطة' : 'Recommended Workspaces'}
                </div>
                <div className="space-y-1.5">
                  {roleManual.recommendedTabs.map((item) => {
                    const permitted = canOpenWorkspace(item.tab);
                    return (
                      <button
                        key={item.tab}
                        type="button"
                        disabled={!permitted}
                        onClick={() => onOpenWorkspace(item.tab)}
                        className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium text-start transition-colors ${
                          permitted
                            ? 'border-slate-200 bg-slate-50/70 text-slate-800 hover:border-slate-300 hover:bg-slate-100'
                            : 'border-slate-100 bg-slate-50 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <span className="truncate">
                          {isAr ? item.labelAr : item.labelEn}
                        </span>
                        {permitted ? (
                          <ExternalLink className="w-3.5 h-3.5 text-brand shrink-0" />
                        ) : (
                          <span className="text-[11px] text-slate-400 shrink-0">
                            {isAr ? 'يتطلب هذا الدور' : 'Role-restricted'}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>

          {/* Role Playbook Details */}
          <div className="lg:col-span-8 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div className="space-y-2 pb-4 border-b border-slate-200">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span>{isAr ? roleManual.scopeAr : roleManual.scopeEn}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {selectedRole === effectiveRole
                      ? isAr
                        ? 'دورك النشط حالياً'
                        : 'Your Active Session Role'
                      : isAr
                        ? 'وضع المعاينة المرجعية'
                        : 'Reference Preview'}
                  </span>
                </div>
                <h2 className="text-xl font-bold text-slate-900">
                  {isAr
                    ? ROLE_LABELS[roleManual.role]?.ar || roleManual.role
                    : ROLE_LABELS[roleManual.role]?.en || roleManual.role}
                </h2>
                <p className="text-sm text-slate-600 leading-relaxed">
                  {isAr ? roleManual.overviewAr : roleManual.overviewEn}
                </p>
              </div>

              {/* Ordered Interactive Workflow Steps */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr ? 'خطوات التشغيل الأساسية خطوة بخطوة' : 'Step-by-Step Operational Workflow'}
                </h3>
                <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                  {roleManual.firstStepsChecklist.map((step, idx) => {
                    const checked = Boolean(completedSteps[step.id]);
                    const canJump = step.targetTab ? canOpenWorkspace(step.targetTab) : false;
                    return (
                      <div
                        key={step.id}
                        className={`p-4 flex flex-col sm:flex-row sm:items-start gap-3 transition-colors duration-200 ${
                          checked ? 'bg-emerald-50/35' : 'bg-white'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleChecklistStep(step.id)}
                          aria-pressed={checked}
                          aria-label={isAr ? step.titleAr : step.titleEn}
                          className="group mt-0.5 text-slate-500 hover:text-brand shrink-0 self-start rounded-full p-0.5 active:scale-90 transition-transform duration-150"
                        >
                          <AnimatedTaskCheckmark checked={checked} size="md" />
                        </button>

                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex flex-wrap items-baseline justify-between gap-2">
                            <h4
                              className={`text-sm font-semibold transition-colors duration-200 ${
                                checked ? 'text-slate-500 line-through' : 'text-slate-900'
                              }`}
                            >
                              <span className="font-mono tabular-nums text-xs text-slate-400 me-2">
                                {formatNumberEn(idx + 1).padStart(2, '0')}.
                              </span>
                              {isAr ? step.titleAr : step.titleEn}
                            </h4>
                            {step.targetTab && canJump && (
                              <button
                                type="button"
                                onClick={() => onOpenWorkspace(step.targetTab!)}
                                className="no-print inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline whitespace-nowrap shrink-0"
                              >
                                <span>
                                  {isAr ? step.targetLabelAr : step.targetLabelEn}
                                </span>
                                <JumpArrow className="w-3.5 h-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                          <p className="text-xs text-slate-600 leading-relaxed">
                            {isAr ? step.detailAr : step.detailEn}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Practical Tips & Guardrails */}
              <div className="grid md:grid-cols-2 gap-5 pt-2">
                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <Lightbulb className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'نصائح عملية لدورك' : 'Practical Role Tips'}</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-700 leading-relaxed">
                    {(isAr ? roleManual.dailyTipsAr : roleManual.dailyTipsEn).map((tip, idx) => (
                      <li
                        key={idx}
                        className="border border-slate-200 rounded-lg px-3.5 py-2.5 bg-slate-50/50"
                      >
                        {tip}
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'حدود الصلاحية وفصل السلطات' : 'Scope & Separation Boundaries'}</span>
                  </div>
                  <ul className="space-y-2 text-xs text-slate-700 leading-relaxed">
                    {(isAr ? roleManual.guardrailsAr : roleManual.guardrailsEn).map((rule, idx) => (
                      <li
                        key={idx}
                        className="border border-red-200 rounded-lg px-3.5 py-2.5 bg-red-50/50 text-red-950"
                      >
                        {rule}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* TAB 2: Full Module-by-Module User Manuals */}
      {subTab === 'manuals' && (
        <section className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Chapter Directory Sidebar */}
          <aside className="no-print lg:col-span-4 bg-white border border-slate-200 rounded-xl p-3 space-y-1">
            <div className="px-2.5 py-2 text-xs font-semibold text-slate-500 border-b border-slate-100 mb-1">
              {isAr ? 'فصول دليل الاستخدام' : 'User Manual Chapters'}
            </div>
            {filteredChapters.length === 0 ? (
              <div className="p-4 text-xs text-slate-500 text-center">
                {isAr ? 'لا توجد فصول مطابقة للبحث.' : 'No manual chapters match your search.'}
              </div>
            ) : (
              filteredChapters.map((chapter) => {
                const isSelected = activeChapter.id === chapter.id;
                return (
                  <button
                    key={chapter.id}
                    type="button"
                    onClick={() => setSelectedChapterId(chapter.id)}
                    className={`w-full text-start rounded-lg px-3 py-2.5 transition-colors space-y-0.5 ${
                      isSelected
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <div
                      className={`text-[11px] flex items-center gap-1.5 ${
                        isSelected ? 'text-slate-300' : 'text-slate-500'
                      }`}
                    >
                      <span className="font-mono tabular-nums">{chapter.number}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {isAr ? chapter.categoryAr : chapter.categoryEn}
                      </span>
                    </div>
                    <div className="text-xs font-semibold leading-snug">
                      {isAr ? chapter.titleAr : chapter.titleEn}
                    </div>
                  </button>
                );
              })
            )}
          </aside>

          {/* Active Chapter Reader */}
          <article className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 space-y-6">
            <div className="space-y-2 pb-4 border-b border-slate-200">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-mono tabular-nums">
                  {isAr ? `الفصل ${activeChapter.number}` : `Chapter ${activeChapter.number}`}
                </span>
                <span aria-hidden="true">·</span>
                <span>{isAr ? activeChapter.categoryAr : activeChapter.categoryEn}</span>
                <span aria-hidden="true">·</span>
                <span>{isAr ? activeChapter.audienceAr : activeChapter.audienceEn}</span>
              </div>
              <h2 className="text-xl font-bold text-slate-900 [text-wrap:balance]">
                {isAr ? activeChapter.titleAr : activeChapter.titleEn}
              </h2>
              <p className="text-sm text-slate-600 leading-relaxed">
                {isAr ? activeChapter.summaryAr : activeChapter.summaryEn}
              </p>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'الإجراءات التشغيلية المعتمدة' : 'Standard Operating Procedures'}
              </h3>
              <div className="space-y-3">
                {activeChapter.steps.map((step, idx) => {
                  const canJump = step.targetTab ? canOpenWorkspace(step.targetTab) : false;
                  return (
                    <div
                      key={step.id}
                      className="border border-slate-200 rounded-lg p-4 space-y-1.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-slate-900">
                          <span className="font-mono tabular-nums text-xs text-brand me-2">
                            {formatNumberEn(idx + 1).padStart(2, '0')}.
                          </span>
                          {isAr ? step.titleAr : step.titleEn}
                        </h4>
                        {step.targetTab && canJump && (
                          <button
                            type="button"
                            onClick={() => onOpenWorkspace(step.targetTab!)}
                            className="no-print inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <span>{isAr ? step.targetLabelAr : step.targetLabelEn}</span>
                            <ExternalLink className="w-3 h-3 text-brand" aria-hidden="true" />
                          </button>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 leading-relaxed">
                        {isAr ? step.detailAr : step.detailEn}
                      </p>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Chapter Pro Tips */}
            <div className="pt-4 border-t border-slate-200 space-y-3">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                <Lightbulb className="w-4 h-4 text-amber-600" aria-hidden="true" />
                <span>{isAr ? 'إرشادات مهمة لهذا الفصل' : 'Key Operational Tips'}</span>
              </div>
              <ul className="grid sm:grid-cols-2 gap-3">
                {(isAr ? activeChapter.proTipsAr : activeChapter.proTipsEn).map((tip, i) => (
                  <li
                    key={i}
                    className="border border-slate-200 bg-slate-50/60 rounded-lg p-3.5 text-xs text-slate-700 leading-relaxed"
                  >
                    {tip}
                  </li>
                ))}
              </ul>
            </div>

            {/* Direct Related Workspaces */}
            <div className="no-print pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs font-medium text-slate-500">
                {isAr ? 'الوصول السريع للشاشات المرتبطة:' : 'Open related modules:'}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                {activeChapter.relatedTabs.map((rel) => {
                  const ok = canOpenWorkspace(rel.tab);
                  return (
                    <button
                      key={rel.tab}
                      type="button"
                      disabled={!ok}
                      onClick={() => onOpenWorkspace(rel.tab)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                        ok
                          ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                          : 'border-slate-200 bg-slate-50 text-slate-400 cursor-not-allowed'
                      }`}
                    >
                      <span>{isAr ? rel.labelAr : rel.labelEn}</span>
                      {ok && <JumpArrow className="w-3.5 h-3.5 text-brand" aria-hidden="true" />}
                    </button>
                  );
                })}
              </div>
            </div>
          </article>
        </section>
      )}

      {/* TAB 3: Tips, Decree 501 Quick Reference & Troubleshooting FAQ */}
      {subTab === 'tipsFaq' && (
        <div className="space-y-6">
          {/* Actionable Tips Section */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="space-y-1">
                <h2 className="text-base font-bold text-slate-900">
                  {isAr ? 'نصائح وإرشادات الاستخدام الاحترافي' : 'Practical Tips & Best Practices'}
                </h2>
                <p className="text-xs text-slate-600">
                  {isAr
                    ? 'إرشادات مختصرة لتسريع العمل اليومي وتفادي الأخطاء الإجرائية.'
                    : 'Concise guidance to speed up daily workflows and prevent common statutory blocks.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg self-start">
                {(
                  [
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                    { id: 'workflow', ar: 'سير العمل', en: 'Workflow' },
                    { id: 'decree501', ar: 'القرار 501', en: 'Decree 501' },
                    { id: 'documents', ar: 'الوثائق', en: 'Documents' },
                    { id: 'security', ar: 'الأمان', en: 'Security' },
                  ] as const
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTipFilter(item.id)}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      tipFilter === item.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? item.ar : item.en}
                  </button>
                ))}
              </div>
            </div>

            {filteredTips.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                {isAr ? 'لا توجد نصائح مطابقة للبحث الحالي.' : 'No tips match your current filter.'}
              </p>
            ) : (
              <div className="grid md:grid-cols-2 gap-4">
                {filteredTips.map((tip) => {
                  const canJump = tip.targetTab ? canOpenWorkspace(tip.targetTab) : false;
                  return (
                    <div
                      key={tip.id}
                      className="border border-slate-200 rounded-lg p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-slate-500">
                          {renderTipCategoryLabel(tip.category)}
                        </div>
                        <h3 className="text-sm font-semibold text-slate-900">
                          {isAr ? tip.titleAr : tip.titleEn}
                        </h3>
                        <p className="text-xs text-slate-600 leading-relaxed">
                          {isAr ? tip.bodyAr : tip.bodyEn}
                        </p>
                      </div>
                      {tip.targetTab && canJump && (
                        <div className="no-print pt-2 border-t border-slate-100">
                          <button
                            type="button"
                            onClick={() => onOpenWorkspace(tip.targetTab!)}
                            className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline"
                          >
                            <span>{isAr ? tip.targetLabelAr : tip.targetLabelEn}</span>
                            <JumpArrow className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Decree 501 Thresholds & HTTP Codes Table */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Scale className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {isAr
                    ? 'مرجع الحدود اللائحية للقرار (501) ورموز الحماية'
                    : 'Decree No. 501 Statutory Thresholds & Protection Codes'}
                </h2>
              </div>
            </div>

            <div className="overflow-x-auto border border-slate-200 rounded-lg">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th className="py-2.5 px-3.5 text-start font-semibold">
                      {isAr ? 'الضابط / الرمز' : 'Rule / Code'}
                    </th>
                    <th className="py-2.5 px-3.5 text-start font-semibold whitespace-nowrap">
                      {isAr ? 'العتبة المعتمدة' : 'Threshold / Status'}
                    </th>
                    <th className="py-2.5 px-3.5 text-start font-semibold">
                      {isAr ? 'الأثر التشغيلي في المنظومة' : 'Operational Behavior'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRules.map((rule) => (
                    <tr key={rule.id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 px-3.5 font-semibold text-slate-900">
                        {isAr ? rule.topicAr : rule.topicEn}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono tabular-nums text-brand font-semibold whitespace-nowrap">
                        {rule.thresholdValue}
                      </td>
                      <td className="py-2.5 px-3.5 text-slate-600 leading-relaxed">
                        {isAr ? rule.ruleSummaryAr : rule.ruleSummaryEn}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          {/* Troubleshooting & Frequently Asked Questions */}
          <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <HelpCircle className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-slate-900">
                {isAr
                  ? 'الأسئلة الشائعة وحل المشكلات'
                  : 'Frequently Asked Questions & Troubleshooting'}
              </h2>
            </div>

            {filteredFaqs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                {isAr ? 'لا توجد أسئلة مطابقة للبحث الحالي.' : 'No FAQs match your search query.'}
              </p>
            ) : (
              <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
                {filteredFaqs.map((faq) => {
                  const isOpen = Boolean(openFaqIds[faq.id]);
                  const canJump = faq.relatedTab ? canOpenWorkspace(faq.relatedTab) : false;
                  return (
                    <div key={faq.id} className="bg-white">
                      <button
                        type="button"
                        aria-expanded={isOpen}
                        onClick={() =>
                          setOpenFaqIds((prev) => ({
                            ...prev,
                            [faq.id]: !prev[faq.id],
                          }))
                        }
                        className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-start hover:bg-slate-50 transition-colors"
                      >
                        <span className="text-xs sm:text-sm font-semibold text-slate-900">
                          {isAr ? faq.questionAr : faq.questionEn}
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform duration-150 ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>

                      {isOpen && (
                        <div className="px-4 pb-4 pt-1 space-y-2.5 text-xs text-slate-600 leading-relaxed">
                          <p>{isAr ? faq.answerAr : faq.answerEn}</p>
                          {faq.relatedTab && canJump && (
                            <button
                              type="button"
                              onClick={() => onOpenWorkspace(faq.relatedTab!)}
                              className="no-print inline-flex items-center gap-1 font-medium text-brand hover:underline"
                            >
                              <span>{isAr ? faq.relatedLabelAr : faq.relatedLabelEn}</span>
                              <JumpArrow className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
