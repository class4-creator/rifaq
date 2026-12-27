import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Clock,
  Globe,
  Printer,
  RefreshCw,
  Search,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  StudentThesisMilestonesResponse,
  ThesisMilestoneRecord,
  ThesisMilestoneReviewQueueResponse,
  ThesisMilestoneStageCode,
  ThesisMilestoneStatus,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { ThesisMilestonePrintSheet } from '../reports/ThesisMilestonePrintSheet';

interface ThesisMilestoneReviewQueueProps {
  departmentId?: string;
  onOpenStudentProfile: (studentId: string) => void;
  onDataChanged?: () => void;
}

type QueueStatusFilter =
  | 'ALL'
  | ThesisMilestoneStatus
  | 'OVERDUE'
  | 'DUE_SOON';

const STATUS_BADGE: Record<ThesisMilestoneStatus, { ar: string; en: string; cls: string }> = {
  NOT_STARTED: {
    ar: 'لم يُسلَّم',
    en: 'Not Started',
    cls: 'border-slate-300 bg-slate-50 text-slate-700',
  },
  SUBMITTED: {
    ar: 'قيد المراجعة',
    en: 'Pending Review',
    cls: 'border-sky-300 bg-sky-50 text-sky-900',
  },
  NEEDS_REVISION: {
    ar: 'مطلوب تعديل',
    en: 'Needs Revision',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  APPROVED: {
    ar: 'معتمد',
    en: 'Approved',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  REJECTED: {
    ar: 'مرفوض',
    en: 'Rejected',
    cls: 'border-red-300 bg-red-50 text-red-900',
  },
};

export const ThesisMilestoneReviewQueue: React.FC<ThesisMilestoneReviewQueueProps> = ({
  departmentId,
  onOpenStudentProfile,
  onDataChanged,
}) => {
  const { locale, apiFetch } = useAuth();
  const [localLang, setLocalLang] = useState<'ar-LY' | 'en-US'>(
    locale === 'en-US' ? 'en-US' : 'ar-LY'
  );
  const isAr = localLang === 'ar-LY';

  const [queue, setQueue] = useState<ThesisMilestoneReviewQueueResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [statusFilter, setStatusFilter] = useState<QueueStatusFilter>('ALL');
  const [stageFilter, setStageFilter] = useState<'ALL' | ThesisMilestoneStageCode>('ALL');
  const [search, setSearch] = useState('');

  const [sendingReminders, setSendingReminders] = useState(false);
  const [reviewTarget, setReviewTarget] = useState<ThesisMilestoneRecord | null>(null);
  const [reviewDecision, setReviewDecision] = useState<'APPROVED' | 'NEEDS_REVISION' | 'REJECTED'>('APPROVED');
  const [reviewerFeedback, setReviewerFeedback] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  const [dueTarget, setDueTarget] = useState<ThesisMilestoneRecord | null>(null);
  const [dueInput, setDueInput] = useState('');
  const [savingDue, setSavingDue] = useState(false);

  const [printData, setPrintData] = useState<StudentThesisMilestonesResponse | null>(null);
  const [loadingPrint, setLoadingPrint] = useState<string | null>(null);

  useEffect(() => {
    setLocalLang(locale === 'en-US' ? 'en-US' : 'ar-LY');
  }, [locale]);

  const loadQueue = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (departmentId) params.set('departmentId', departmentId);
      if (statusFilter !== 'ALL') params.set('status', statusFilter);
      if (stageFilter !== 'ALL') params.set('stage', stageFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await apiFetch<ThesisMilestoneReviewQueueResponse>(
        `/api/v1/grad-studies/thesis-milestones/review-queue?${params.toString()}`
      );
      if (res.ok) {
        setQueue(res.data);
      } else {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحميل قائمة مراحل الأطروحات.' : 'Failed to load milestone queue.'),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, departmentId, isAr, search, stageFilter, statusFilter]);

  useEffect(() => {
    loadQueue();
  }, [loadQueue]);

  const handleSendReminders = async () => {
    setFeedback(null);
    setSendingReminders(true);
    try {
      const res = await apiFetch<{
        remindedCount: number;
        overdueCount: number;
        dueSoonCount: number;
        skippedRecentCount: number;
      }>('/api/v1/grad-studies/thesis-milestones/send-reminders', {
        method: 'POST',
        body: JSON.stringify({ departmentId: departmentId || undefined }),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر إرسال التذكيرات.' : 'Failed to send reminders.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? res.data.remindedCount > 0
            ? `تم إرسال (${formatNumberEn(res.data.remindedCount)}) تذكير (متأخرة: ${formatNumberEn(res.data.overdueCount)} · قريبة: ${formatNumberEn(res.data.dueSoonCount)}) وتخطي ${formatNumberEn(res.data.skippedRecentCount)} تم تذكيرهم مؤخراً.`
            : 'لا توجد مراحل متأخرة أو قريبة الاستحقاق بحاجة إلى تذكير جديد حالياً.'
          : res.data.remindedCount > 0
            ? `Sent ${formatNumberEn(res.data.remindedCount)} reminder(s) (overdue: ${formatNumberEn(res.data.overdueCount)}, due soon: ${formatNumberEn(res.data.dueSoonCount)}; skipped ${formatNumberEn(res.data.skippedRecentCount)} recent).`
            : 'No overdue or due-soon milestones need a new reminder right now.',
      });
      await loadQueue();
      onDataChanged?.();
    } finally {
      setSendingReminders(false);
    }
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewTarget) return;
    setFeedback(null);
    setSubmittingReview(true);
    try {
      const res = await apiFetch<ThesisMilestoneRecord>(
        `/api/v1/grad-studies/thesis-milestones/${encodeURIComponent(reviewTarget.id)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({
            decision: reviewDecision,
            reviewerFeedback: reviewerFeedback.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر اعتماد قرار المراجعة.' : 'Failed to save review decision.'),
        });
        return;
      }
      setReviewTarget(null);
      setReviewerFeedback('');
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم تسجيل قرار المراجعة وإشعار الطالب فوراً عبر صندوق البوابة.'
          : 'Review decision saved and student notified immediately.',
      });
      await loadQueue();
      onDataChanged?.();
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleSaveDueDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueTarget || !dueInput) return;
    setFeedback(null);
    setSavingDue(true);
    try {
      const res = await apiFetch<ThesisMilestoneRecord>(
        `/api/v1/grad-studies/thesis-milestones/${encodeURIComponent(dueTarget.id)}/due-date`,
        {
          method: 'PATCH',
          body: JSON.stringify({ dueDate: dueInput }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحديث موعد الاستحقاق.' : 'Failed to update due date.'),
        });
        return;
      }
      setDueTarget(null);
      setFeedback({
        type: 'ok',
        text: isAr ? 'تم تحديث موعد الاستحقاق وإشعار الطالب.' : 'Due date updated and student notified.',
      });
      await loadQueue();
    } finally {
      setSavingDue(false);
    }
  };

  const handleOpenPrintForStudent = async (studentId: string) => {
    setLoadingPrint(studentId);
    try {
      const res = await apiFetch<StudentThesisMilestonesResponse>(
        `/api/v1/grad-studies/students/${encodeURIComponent(studentId)}/thesis-milestones`
      );
      if (res.ok && res.data.hasThesis) {
        setPrintData(res.data);
      } else {
        setFeedback({
          type: 'err',
          text: isAr ? 'تعذر تجهيز تقرير الطباعة.' : 'Failed to load printable report.',
        });
      }
    } finally {
      setLoadingPrint(null);
    }
  };

  const summary = queue?.summary;
  const stripCards: Array<{
    id: QueueStatusFilter;
    labelAr: string;
    labelEn: string;
    value: number;
    tone: string;
  }> = [
    {
      id: 'ALL',
      labelAr: 'إجمالي المراحل',
      labelEn: 'Total Stages',
      value: summary?.total ?? 0,
      tone: 'border-slate-200 bg-white text-slate-900',
    },
    {
      id: 'SUBMITTED',
      labelAr: 'قيد المراجعة',
      labelEn: 'Pending Review',
      value: summary?.submitted ?? 0,
      tone: 'border-sky-200 bg-sky-50/70 text-sky-900',
    },
    {
      id: 'NEEDS_REVISION',
      labelAr: 'مطلوب تعديل',
      labelEn: 'Needs Revision',
      value: summary?.needsRevision ?? 0,
      tone: 'border-amber-200 bg-amber-50/70 text-amber-900',
    },
    {
      id: 'APPROVED',
      labelAr: 'معتمدة',
      labelEn: 'Approved',
      value: summary?.approved ?? 0,
      tone: 'border-emerald-200 bg-emerald-50/70 text-emerald-900',
    },
    {
      id: 'OVERDUE',
      labelAr: 'متأخرة',
      labelEn: 'Overdue',
      value: summary?.overdue ?? 0,
      tone: (summary?.overdue ?? 0) > 0 ? 'border-red-300 bg-red-50/70 text-red-900' : 'border-slate-200 bg-white text-slate-700',
    },
    {
      id: 'DUE_SOON',
      labelAr: 'خلال 7 أيام',
      labelEn: 'Due ≤ 7d',
      value: summary?.dueSoon ?? 0,
      tone: 'border-slate-200 bg-white text-amber-800',
    },
  ];

  return (
    <div dir={isAr ? 'rtl' : 'ltr'} className="space-y-4">
      {/* Header Toolbar */}
      <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">
            {isAr
              ? 'قائمة مراجعة واعتماد مراحل الأطروحات البحثية'
              : 'Thesis Milestones Review & Approval Queue'}
          </h3>
          <p className="text-xs text-slate-600 mt-0.5">
            {isAr
              ? 'تابع تسليمات الطلبة، اعتمد المراحل أو اطلب تعديلات، وأرسل تذكيرات تلقائية قبل المواعيد النهائية.'
              : 'Review student submissions, approve or request revisions, and dispatch automated deadline reminders.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLocalLang(isAr ? 'en-US' : 'ar-LY')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isAr ? 'English' : 'العربية'}</span>
          </button>

          <button
            type="button"
            onClick={loadQueue}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>

          <button
            type="button"
            disabled={sendingReminders || ((summary?.overdue ?? 0) + (summary?.dueSoon ?? 0) === 0)}
            onClick={handleSendReminders}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap"
          >
            <BellRing className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              {sendingReminders
                ? isAr ? 'جاري الإرسال...' : 'Sending...'
                : isAr
                  ? `إرسال تذكيرات (${formatNumberEn((summary?.overdue ?? 0) + (summary?.dueSoon ?? 0))})`
                  : `Send Reminders (${formatNumberEn((summary?.overdue ?? 0) + (summary?.dueSoon ?? 0))})`}
            </span>
          </button>
        </div>
      </div>

      {/* Quick Filterable Summary Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {stripCards.map((card) => {
          const active = statusFilter === card.id;
          return (
            <button
              key={card.id}
              type="button"
              onClick={() => setStatusFilter(card.id)}
              className={`rounded-lg border p-3 text-start transition-all ${card.tone} ${
                active ? 'ring-2 ring-emerald-800 ring-offset-1' : 'hover:opacity-90'
              }`}
            >
              <div className="text-[11px] font-medium opacity-80">
                {isAr ? card.labelAr : card.labelEn}
              </div>
              <div className="mt-1 text-xl font-bold font-mono tabular-nums">
                {formatNumberEn(card.value)}
              </div>
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={isAr ? 'إغلاق' : 'Dismiss'}
            className="text-slate-600 hover:text-slate-900"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search & Stage Filters Table Card */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
            {isAr
              ? `السجلات المطابقة (${queue?.items.length ?? 0})`
              : `Matching Milestones (${queue?.items.length ?? 0})`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" aria-hidden="true" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'بحث بالطالب أو العنوان...' : 'Search student or title...'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs"
              />
            </div>

            <select
              value={stageFilter}
              onChange={(e) => setStageFilter(e.target.value as 'ALL' | ThesisMilestoneStageCode)}
              aria-label={isAr ? 'تصفية حسب المرحلة' : 'Filter by stage'}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
            >
              <option value="ALL">{isAr ? 'كل المراحل البحثية' : 'All Stages'}</option>
              <option value="PROPOSAL_DRAFT">{isAr ? '1. مسودة المقترح' : '1. Proposal Draft'}</option>
              <option value="LITERATURE_AND_CHAPTERS">{isAr ? '2. الإطار النظري والفصول' : '2. Literature & Chapters'}</option>
              <option value="MIDTERM_PACKAGE">{isAr ? '3. ملف منتصف المدة' : '3. Mid-Term Package'}</option>
              <option value="PRE_DEFENSE_CHECK">{isAr ? '4. المسودة الكاملة والاستلال' : '4. Pre-Defense Check'}</option>
              <option value="FINAL_BOUND_ARCHIVE">{isAr ? '5. النسخة النهائية' : '5. Final Archive Copy'}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب والأطروحة' : 'Student & Thesis'}</th>
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المرحلة البحثية' : 'Milestone Stage'}</th>
                <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                <th scope="col" className="py-2.5 px-4 text-center font-mono">{isAr ? 'الموعد المستهدف' : 'Due Date'}</th>
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!queue || queue.items.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-600">
                    {isAr
                      ? 'لا توجد مراحل بحثية مطابقة للتصفية الحالية.'
                      : 'No thesis milestones match the current filter.'}
                  </td>
                </tr>
              ) : (
                queue.items.map((item) => {
                  const badge = STATUS_BADGE[item.status];
                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-50/70 align-top ${item.isOverdue ? 'bg-red-50/30' : ''}`}
                    >
                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-semibold text-slate-900">
                          {isAr ? item.studentNameAr : item.studentNameEn}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {item.registrationNo} · {isAr ? item.departmentNameAr : item.departmentNameEn}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5 line-clamp-1">
                          {isAr ? item.thesisTitleAr : item.thesisTitleEn}
                        </div>
                      </td>

                      <td className="py-3 px-4 max-w-xs">
                        <div className="font-semibold text-slate-900">
                          {item.stageOrder}. {isAr ? item.titleAr : item.titleEn}
                        </div>
                        {item.summaryText && (
                          <p className="text-[11px] text-slate-600 mt-0.5 line-clamp-2">
                            {item.summaryText}
                          </p>
                        )}
                        {item.declaredSimilarityPct !== null && (
                          <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                            {isAr ? 'الاستلال المصرّح:' : 'Similarity:'} {item.declaredSimilarityPct}%
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center">
                        <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${badge.cls}`}>
                          {isAr ? badge.ar : badge.en}
                        </span>
                        {item.isOverdue && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-red-700">
                            <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                            <span>{isAr ? 'متأخرة' : 'Overdue'}</span>
                          </div>
                        )}
                        {!item.isOverdue && item.isDueSoon && (
                          <div className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                            <Clock className="w-3 h-3" aria-hidden="true" />
                            <span>{isAr ? 'قريبة' : 'Due Soon'}</span>
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-center font-mono text-[11px] tabular-nums">
                        <button
                          type="button"
                          onClick={() => {
                            setDueTarget(item);
                            setDueInput(item.dueDate || new Date().toISOString().slice(0, 10));
                          }}
                          className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-2 py-1 hover:bg-slate-100"
                          title={isAr ? 'تعديل موعد الاستحقاق' : 'Edit due date'}
                        >
                          <CalendarClock className="w-3 h-3 text-slate-500" aria-hidden="true" />
                          <span className={item.isOverdue ? 'font-bold text-red-700' : 'text-slate-800'}>
                            {item.dueDate || '—'}
                          </span>
                        </button>
                      </td>

                      <td className="py-3 px-4">
                        <div className="flex flex-col gap-1.5 items-start">
                          <button
                            type="button"
                            onClick={() => {
                              setReviewTarget(item);
                              setReviewDecision('APPROVED');
                              setReviewerFeedback(item.reviewerFeedback || '');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                          >
                            <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{isAr ? 'مراجعة / اعتماد' : 'Review'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={loadingPrint === item.studentId}
                            onClick={() => handleOpenPrintForStudent(item.studentId)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Printer className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{isAr ? 'تقرير A4' : 'A4 Report'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => onOpenStudentProfile(item.studentId)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <UserCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                            <span>{isAr ? 'ملف الطالب' : 'Profile'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Review Decision Modal */}
      {reviewTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="review-milestone-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleSubmitReview}
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 flex items-center justify-between">
              <h4 id="review-milestone-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'مراجعة المرحلة البحثية' : 'Review Thesis Milestone'}
              </h4>
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1">
                <div className="font-semibold text-slate-900">
                  {isAr ? reviewTarget.studentNameAr : reviewTarget.studentNameEn}
                </div>
                <div className="text-[11px] text-slate-600">
                  {reviewTarget.stageOrder}. {isAr ? reviewTarget.titleAr : reviewTarget.titleEn}
                </div>
                {reviewTarget.documentRef && (
                  <div className="font-mono text-[11px] text-emerald-800 break-all">
                    {reviewTarget.documentRef}
                  </div>
                )}
              </div>

              <div>
                <label htmlFor="review-decision-select" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'قرار المراجعة العلمية' : 'Review Decision'}
                </label>
                <select
                  id="review-decision-select"
                  value={reviewDecision}
                  onChange={(e) =>
                    setReviewDecision(e.target.value as 'APPROVED' | 'NEEDS_REVISION' | 'REJECTED')
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="APPROVED">{isAr ? 'اعتماد المرحلة (Approved)' : 'Approve Milestone'}</option>
                  <option value="NEEDS_REVISION">{isAr ? 'طلب تعديلات وإعادة التسليم (Needs Revision)' : 'Request Revisions'}</option>
                  <option value="REJECTED">{isAr ? 'رفض التسليم (Rejected)' : 'Reject Submission'}</option>
                </select>
              </div>

              <div>
                <label htmlFor="review-feedback-textarea" className="block font-medium text-slate-700 mb-1">
                  {isAr
                    ? reviewDecision === 'APPROVED'
                      ? 'ملاحظات الاعتماد (اختياري)'
                      : 'ملاحظات المراجعة المطلوبة (إلزامي)'
                    : reviewDecision === 'APPROVED'
                      ? 'Approval Notes (Optional)'
                      : 'Required Feedback for Student'}
                </label>
                <textarea
                  id="review-feedback-textarea"
                  rows={3}
                  required={reviewDecision !== 'APPROVED'}
                  minLength={reviewDecision !== 'APPROVED' ? 5 : 0}
                  value={reviewerFeedback}
                  onChange={(e) => setReviewerFeedback(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setReviewTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submittingReview}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                  reviewDecision === 'REJECTED'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-emerald-800 hover:bg-emerald-900'
                }`}
              >
                {submittingReview
                  ? isAr ? 'جاري الحفظ...' : 'Saving...'
                  : isAr ? 'حفظ القرار وإشعار الطالب' : 'Save & Notify Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Update Due Date Modal */}
      {dueTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="due-date-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleSaveDueDate}
            className="w-full max-w-sm rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 flex items-center justify-between">
              <h4 id="due-date-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'تحديث موعد الاستحقاق' : 'Update Milestone Due Date'}
              </h4>
              <button
                type="button"
                onClick={() => setDueTarget(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="font-semibold text-slate-900">
                {isAr ? dueTarget.studentNameAr : dueTarget.studentNameEn} — {isAr ? dueTarget.titleAr : dueTarget.titleEn}
              </div>
              <input
                type="date"
                required
                value={dueInput}
                onChange={(e) => setDueInput(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDueTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingDue}
                className="rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {savingDue ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ الموعد' : 'Save Date'}
              </button>
            </div>
          </form>
        </div>
      )}

      {printData && (
        <ThesisMilestonePrintSheet data={printData} onClose={() => setPrintData(null)} />
      )}
    </div>
  );
};
