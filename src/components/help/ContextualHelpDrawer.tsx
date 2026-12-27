import React, { useEffect } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Lightbulb,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  HELP_FAQS,
  HelpWorkspaceTarget,
  PAGE_CONTEXT_HELP,
} from '../../data/helpManualsData';
import { ROLE_LABELS } from '../../i18n/translations';
import { RoleCode } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { getEffectiveRoleCode } from '../../utils/rbac';

interface ContextualHelpDrawerProps {
  open: boolean;
  currentTab: HelpWorkspaceTarget;
  onClose: () => void;
  onOpenFullManual: (chapterId?: string) => void;
}

export const ContextualHelpDrawer: React.FC<ContextualHelpDrawerProps> = ({
  open,
  currentTab,
  onClose,
  onOpenFullManual,
}) => {
  const { actor, locale } = useAuth();
  const isAr = locale === 'ar-LY';

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const ctx = PAGE_CONTEXT_HELP[currentTab] ?? PAGE_CONTEXT_HELP.overview;
  const effectiveRole = getEffectiveRoleCode(actor) as RoleCode;
  const roleLabel = ROLE_LABELS[effectiveRole];

  const relatedFaqs = HELP_FAQS.filter((f) => f.relatedTab === currentTab).slice(0, 2);
  const ForwardArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'المساعدة السريعة للشاشة الحالية' : 'Quick page help and tips'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-50 bg-slate-900/40 flex justify-end"
    >
      <div className="w-full max-w-md h-full bg-white border-s border-slate-200 shadow-xl flex flex-col">
        {/* Drawer Header */}
        <div className="px-5 py-4 border-b border-slate-200 flex items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
              <span>{isAr ? 'دليل الشاشة الحالية' : 'Current Screen Guide'}</span>
              {roleLabel && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{isAr ? roleLabel.ar : roleLabel.en}</span>
                </>
              )}
            </div>
            <h2 className="text-base font-bold text-slate-900 leading-snug">
              {isAr ? ctx.titleAr : ctx.titleEn}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق المساعدة السريعة' : 'Close quick help'}
            className="rounded-md p-2 min-w-[40px] min-h-[40px] inline-flex items-center justify-center text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          <p className="text-xs text-slate-600 leading-relaxed">
            {isAr ? ctx.summaryAr : ctx.summaryEn}
          </p>

          {/* Quick Steps */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-slate-900">
              {isAr ? 'كيف تبدأ في هذه الشاشة' : 'Quick Steps on This Screen'}
            </h3>
            <ol className="space-y-2">
              {(isAr ? ctx.quickStepsAr : ctx.quickStepsEn).map((step, i) => (
                <li
                  key={i}
                  className="flex items-start gap-2.5 border border-slate-200 rounded-lg p-3 text-xs text-slate-700 leading-relaxed"
                >
                  <span className="font-mono tabular-nums text-[11px] font-semibold text-brand shrink-0 mt-0.5">
                    {formatNumberEn(i + 1).padStart(2, '0')}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {/* Page Tips */}
          <div className="space-y-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
              <Lightbulb className="w-3.5 h-3.5 text-amber-600 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'نصائح هامة' : 'Helpful Tips'}</span>
            </div>
            <ul className="space-y-2">
              {(isAr ? ctx.tipsAr : ctx.tipsEn).map((tip, i) => (
                <li
                  key={i}
                  className="border border-slate-200 bg-slate-50/70 rounded-lg p-3 text-xs text-slate-700 leading-relaxed"
                >
                  {tip}
                </li>
              ))}
            </ul>
          </div>

          {/* Related FAQs if any */}
          {relatedFaqs.length > 0 && (
            <div className="space-y-2.5 pt-2 border-t border-slate-200">
              <h3 className="text-xs font-semibold text-slate-900">
                {isAr ? 'أسئلة متعلقة بهذه الشاشة' : 'Related Troubleshooting'}
              </h3>
              <div className="space-y-2">
                {relatedFaqs.map((f) => (
                  <div
                    key={f.id}
                    className="border border-slate-200 rounded-lg p-3 space-y-1 text-xs"
                  >
                    <div className="font-semibold text-slate-900">
                      {isAr ? f.questionAr : f.questionEn}
                    </div>
                    <p className="text-slate-600 leading-relaxed">
                      {isAr ? f.answerAr : f.answerEn}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="p-4 border-t border-slate-200 bg-slate-50 space-y-2 pb-safe">
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFullManual(ctx.manualChapterId);
            }}
            className="btn-brand w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5" aria-hidden="true" />
            <span>
              {isAr ? 'فتح الفصل الكامل في مركز المساعدة' : 'Open Full Manual Chapter'}
            </span>
            <ForwardArrow className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenFullManual(undefined);
            }}
            className="w-full min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
          >
            {isAr ? 'تصفح جميع الأدلة والأسئلة الشائعة' : 'Browse All Role Manuals & FAQs'}
          </button>

          <div className="text-center text-[11px] text-slate-500">
            {isAr
              ? 'تلميح: يمكنك فتح هذه اللوحة في أي وقت بالضغط على (?)'
              : 'Tip: Press (?) anytime outside text fields to toggle this guide'}
          </div>
        </div>
      </div>
    </div>
  );
};
