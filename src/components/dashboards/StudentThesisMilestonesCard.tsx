import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  Globe,
  Printer,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  RoleCode,
  StudentRecord,
  StudentThesisMilestonesResponse,
  ThesisMilestoneRecord,
  ThesisMilestoneStatus,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { ThesisMilestonePrintSheet } from '../reports/ThesisMilestonePrintSheet';

interface StudentThesisMilestonesCardProps {
  student: StudentRecord;
  onDataChanged?: () => void;
}

const STATUS_META: Record<
  ThesisMilestoneStatus,
  { ar: string; en: string; badge: string }
> = {
  NOT_STARTED: {
    ar: 'لم يُسلَّم بعد',
    en: 'Not Started',
    badge: 'border-slate-300 bg-slate-50 text-slate-700',
  },
  SUBMITTED: {
    ar: 'قيد المراجعة',
    en: 'Pending Review',
    badge: 'border-sky-300 bg-sky-50 text-sky-900',
  },
  NEEDS_REVISION: {
    ar: 'مطلوب تعديل',
    en: 'Needs Revision',
    badge: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  APPROVED: {
    ar: 'معتمد',
    en: 'Approved',
    badge: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  REJECTED: {
    ar: 'مرفوض',
    en: 'Rejected',
    badge: 'border-red-300 bg-red-50 text-red-900',
  },
};

export const StudentThesisMilestonesCard: React.FC<StudentThesisMilestonesCardProps> = ({
  student,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const [localLang, setLocalLang] = useState<'ar-LY' | 'en-US'>(
    locale === 'en-US' ? 'en-US' : 'ar-LY'
  );
  const isAr = localLang === 'ar-LY';

  const isOwningStudent =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId === student.id;

  const [data, setData] = useState<StudentThesisMilestonesResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [printOpen, setPrintOpen] = useState(false);

  const [submitTarget, setSubmitTarget] = useState<ThesisMilestoneRecord | null>(null);
  const [summaryText, setSummaryText] = useState('');
  const [documentRef, setDocumentRef] = useState('');
  const [declaredSimilarityPct, setDeclaredSimilarityPct] = useState('');
  const [plagiarismDeclared, setPlagiarismDeclared] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setLocalLang(locale === 'en-US' ? 'en-US' : 'ar-LY');
  }, [locale]);

  const loadMilestones = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiFetch<StudentThesisMilestonesResponse>(
        `/api/v1/grad-studies/students/${encodeURIComponent(student.id)}/thesis-milestones`
      );
      if (res.ok) {
        setData(res.data);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, student.id]);

  useEffect(() => {
    loadMilestones();
  }, [loadMilestones]);

  const openSubmitModal = (m: ThesisMilestoneRecord) => {
    setFeedback(null);
    setSubmitTarget(m);
    setSummaryText(m.summaryText || '');
    setDocumentRef(m.documentRef || '');
    setDeclaredSimilarityPct(
      m.declaredSimilarityPct !== null ? String(m.declaredSimilarityPct) : ''
    );
    setPlagiarismDeclared(m.plagiarismDeclared);
  };

  const handleSubmitMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!submitTarget) return;
    setFeedback(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<ThesisMilestoneRecord>(
        `/api/v1/grad-studies/thesis-milestones/${encodeURIComponent(submitTarget.id)}/submit`,
        {
          method: 'POST',
          body: JSON.stringify({
            summaryText: summaryText.trim(),
            documentRef: documentRef.trim() || undefined,
            declaredSimilarityPct: declaredSimilarityPct.trim() === '' ? null : Number(declaredSimilarityPct),
            plagiarismDeclared,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تسليم المرحلة البحثية.' : 'Failed to submit milestone.'),
        });
        return;
      }
      setSubmitTarget(null);
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم تسليم المرحلة البحثية بنجاح وإشعارك بحالة المراجعة.'
          : 'Milestone submitted successfully and queued for review.',
      });
      await loadMilestones();
      onDataChanged?.();
    } finally {
      setSubmitting(false);
    }
  };

  if (!loading && (!data || !data.hasThesis)) {
    return null;
  }

  return (
    <section
      dir={isAr ? 'rtl' : 'ltr'}
      className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden"
    >
      <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <BookOpenCheck className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? 'مراحل الأطروحة والتسليم البحثي'
                : 'Thesis Milestones & Research Submissions'}
            </span>
          </h3>
          {data?.thesis && (
            <p className="text-xs text-slate-600 line-clamp-1">
              {isAr ? data.thesis.titleAr : data.thesis.titleEn}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setLocalLang(isAr ? 'en-US' : 'ar-LY')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
          >
            <Globe className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{isAr ? 'EN' : 'AR'}</span>
          </button>

          {data?.hasThesis && (
            <button
              type="button"
              onClick={() => setPrintOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'تقرير A4 (PDF)' : 'A4 Report (PDF)'}</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`mx-5 mt-4 rounded-lg border px-4 py-2.5 text-xs font-medium flex items-center justify-between gap-2 ${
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

      {data && (
        <div className="p-5 space-y-4">
          {/* Progress Bar + Summary Chips */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-slate-700">
                {isAr
                  ? `التقدم المعتمد: ${formatNumberEn(data.summary.approved)} من ${formatNumberEn(data.summary.total)} مراحل`
                  : `Approved Progress: ${formatNumberEn(data.summary.approved)} of ${formatNumberEn(data.summary.total)} milestones`}
              </span>
              <span className="font-mono font-bold text-emerald-900 tabular-nums">
                {formatNumberEn(data.summary.completionPct)}%
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-slate-100 border border-slate-200 overflow-hidden">
              <div
                className={`h-full bg-emerald-800 transition-all duration-300 ${
                  (['w-0', 'w-1/5', 'w-2/5', 'w-3/5', 'w-4/5', 'w-full'] as const)[
                    Math.min(5, Math.max(0, data.summary.approved))
                  ]
                }`}
              />
            </div>
          </div>

          {/* 5-Stage Milestone List */}
          <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
            {data.milestones.map((m) => {
              const meta = STATUS_META[m.status];
              const canSubmit = isOwningStudent && m.status !== 'APPROVED';
              return (
                <div
                  key={m.id}
                  className={`p-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 ${
                    m.isOverdue ? 'bg-red-50/40' : ''
                  }`}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-[11px] font-bold text-slate-500">
                        0{m.stageOrder}
                      </span>
                      <span className="text-xs font-semibold text-slate-900">
                        {isAr ? m.titleAr : m.titleEn}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${meta.badge}`}
                      >
                        {isAr ? meta.ar : meta.en}
                      </span>
                      {m.isOverdue && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-700">
                          <AlertTriangle className="w-3 h-3" aria-hidden="true" />
                          <span>{isAr ? 'متأخرة عن الموعد' : 'Overdue'}</span>
                        </span>
                      )}
                      {!m.isOverdue && m.isDueSoon && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-800">
                          <Clock className="w-3 h-3" aria-hidden="true" />
                          <span>{isAr ? 'قريبة الاستحقاق' : 'Due Soon'}</span>
                        </span>
                      )}
                    </div>

                    <p className="text-[11px] text-slate-600">
                      {isAr ? m.descriptionAr : m.descriptionEn}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-slate-500">
                      <span>
                        {isAr ? 'الموعد المستهدف:' : 'Due:'}{' '}
                        <strong className={m.isOverdue ? 'text-red-700' : 'text-slate-700'}>
                          {m.dueDate || '—'}
                        </strong>
                      </span>
                      {m.submittedAt && (
                        <span>
                          {isAr ? 'آخر تسليم:' : 'Submitted:'} {m.submittedAt.slice(0, 10)}
                        </span>
                      )}
                      {m.declaredSimilarityPct !== null && (
                        <span>
                          {isAr ? 'الاستلال المصرّح:' : 'Similarity:'} {m.declaredSimilarityPct}%
                        </span>
                      )}
                    </div>

                    {m.reviewerFeedback && (
                      <div
                        className={`rounded border px-3 py-2 text-[11px] ${
                          m.status === 'APPROVED'
                            ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900'
                            : m.status === 'NEEDS_REVISION' || m.status === 'REJECTED'
                              ? 'border-amber-200 bg-amber-50/70 text-amber-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                        }`}
                      >
                        <span className="font-semibold">
                          {isAr ? 'ملاحظات المراجع:' : 'Reviewer feedback:'}{' '}
                        </span>
                        {m.reviewerFeedback}
                      </div>
                    )}
                  </div>

                  <div className="shrink-0">
                    {m.status === 'APPROVED' ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800">
                        <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                        <span>{isAr ? 'معتمدة' : 'Approved'}</span>
                      </span>
                    ) : canSubmit ? (
                      <button
                        type="button"
                        onClick={() => openSubmitModal(m)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 px-3 py-1.5 text-xs font-semibold text-white whitespace-nowrap"
                      >
                        <Send className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>
                          {m.status === 'NOT_STARTED'
                            ? isAr ? 'تسليم المرحلة' : 'Submit Stage'
                            : isAr ? 'إعادة التسليم' : 'Resubmit'}
                        </span>
                      </button>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Submit / Resubmit Milestone Modal */}
      {submitTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="submit-milestone-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleSubmitMilestone}
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 flex items-center justify-between">
              <h4 id="submit-milestone-title" className="text-sm font-semibold text-slate-900">
                {isAr
                  ? `تسليم: ${submitTarget.titleAr}`
                  : `Submit: ${submitTarget.titleEn}`}
              </h4>
              <button
                type="button"
                onClick={() => setSubmitTarget(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div>
                <label htmlFor="milestone-summary-text" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملخص الإنجاز والتعديلات المنفذة' : 'Progress Summary & Notes'}
                </label>
                <textarea
                  id="milestone-summary-text"
                  rows={4}
                  required
                  minLength={10}
                  value={summaryText}
                  onChange={(e) => setSummaryText(e.target.value)}
                  placeholder={
                    isAr
                      ? 'اذكر ما تم إنجازه في هذه المرحلة وأي نقاط ترغب في مراجعتها مع المشرف...'
                      : 'Summarize completed work and any items for supervisor review...'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="milestone-doc-ref" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'مرجع الملف / رابط المسودة (اختياري)' : 'Document Ref / Link (Optional)'}
                  </label>
                  <input
                    id="milestone-doc-ref"
                    type="text"
                    value={documentRef}
                    onChange={(e) => setDocumentRef(e.target.value)}
                    placeholder="https://... / ARC-2026-CH1"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="milestone-sim-pct" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'نسبة الاستلال الذاتية % (اختياري)' : 'Self-Similarity % (Optional)'}
                  </label>
                  <input
                    id="milestone-sim-pct"
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={declaredSimilarityPct}
                    onChange={(e) => setDeclaredSimilarityPct(e.target.value)}
                    placeholder="12.5"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3 text-emerald-950 cursor-pointer">
                <input
                  type="checkbox"
                  required
                  checked={plagiarismDeclared}
                  onChange={(e) => setPlagiarismDeclared(e.target.checked)}
                  className="mt-0.5 rounded border-emerald-500"
                />
                <span>
                  {isAr
                    ? 'أُقرّ بأن العمل المقدم من إنجازي العلمي الشخصي ومستوفٍ لضوابط الأمانة العلمية والتوثيق الأكاديمي (قرار 501).'
                    : 'I declare this submission is my original scholarly work adhering to Decree 501 academic integrity standards.'}
                </span>
              </label>
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setSubmitTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submitting || !plagiarismDeclared}
                className="rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submitting
                  ? isAr ? 'جاري التسليم...' : 'Submitting...'
                  : isAr ? 'تأكيد التسليم للمراجعة' : 'Confirm Submission'}
              </button>
            </div>
          </form>
        </div>
      )}

      {printOpen && data && (
        <ThesisMilestonePrintSheet data={data} onClose={() => setPrintOpen(false)} />
      )}
    </section>
  );
};
