import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Compass,
  MessageSquareText,
  Printer,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AdvisingMeetingRequestRecord,
  AdvisingPlanRecord,
  RoleCode,
  StudentRecord,
} from '../../types/sis';
import { formatDateTimeEn } from '../../utils/numbers';
import { AdvisingPlanPrintSheet } from '../warnings/AdvisingPlanPrintSheet';

interface StudentAdvisingPlansCardProps {
  student: StudentRecord;
  onDataChanged?: () => void;
}

const PLAN_STATUS_META: Record<
  AdvisingPlanRecord['status'],
  { ar: string; en: string; cls: string }
> = {
  OPEN: {
    ar: 'بانتظار إقرارك',
    en: 'Awaiting Reply',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  ACKNOWLEDGED: {
    ar: 'تم الإقرار والرد',
    en: 'Acknowledged',
    cls: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  RESOLVED: {
    ar: 'مكتملة',
    en: 'Resolved',
    cls: 'border-slate-300 bg-slate-100 text-slate-700',
  },
  ESCALATED: {
    ar: 'مُصعّدة لرئيس القسم',
    en: 'Escalated',
    cls: 'border-red-300 bg-red-50 text-red-900',
  },
};

export const StudentAdvisingPlansCard: React.FC<StudentAdvisingPlansCardProps> = ({
  student,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const isOwningStudent =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId === student.id;

  const [plans, setPlans] = useState<AdvisingPlanRecord[]>([]);
  const [requests, setRequests] = useState<AdvisingMeetingRequestRecord[]>([]);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [submittingPlanId, setSubmittingPlanId] = useState<string | null>(null);
  const [printPlan, setPrintPlan] = useState<AdvisingPlanRecord | null>(null);

  const [requestModalOpen, setRequestModalOpen] = useState(false);
  const [preferredMode, setPreferredMode] = useState<'IN_PERSON' | 'ONLINE' | 'HYBRID'>('IN_PERSON');
  const [reasonText, setReasonText] = useState('');
  const [submittingReq, setSubmittingReq] = useState(false);

  const loadData = useCallback(async () => {
    if (!student?.id) return;
    setLoading(true);
    try {
      const res = await apiFetch<{
        plans: AdvisingPlanRecord[];
        requests: AdvisingMeetingRequestRecord[];
      }>(`/api/v1/grad-studies/students/${student.id}/advising-plans`);
      if (res.ok) {
        setPlans(res.data.plans ?? []);
        setRequests(res.data.requests ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [apiFetch, student?.id]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleAcknowledge = async (planId: string) => {
    setFeedback(null);
    setSubmittingPlanId(planId);
    try {
      const res = await apiFetch<{ ok: boolean }>(
        `/api/v1/grad-studies/advising-plans/${encodeURIComponent(planId)}/acknowledge`,
        {
          method: 'POST',
          body: JSON.stringify({
            studentReply: (replyDrafts[planId] ?? '').trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تسجيل الإقرار.' : 'Failed to acknowledge plan.'),
        });
        return;
      }
      setReplyDrafts((prev) => ({ ...prev, [planId]: '' }));
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم تسجيل إقرارك وإرسال ردك إلى المرشد الأكاديمي بنجاح.'
          : 'Acknowledgment and reply sent to your advisor.',
      });
      await loadData();
      onDataChanged?.();
    } finally {
      setSubmittingPlanId(null);
    }
  };

  const handleCreateRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSubmittingReq(true);
    try {
      const res = await apiFetch<{ ok: boolean }>(
        `/api/v1/grad-studies/students/${student.id}/advising-meeting-requests`,
        {
          method: 'POST',
          body: JSON.stringify({
            preferredMode,
            reasonText: reasonText.trim(),
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر إرسال طلب الاجتماع.' : 'Failed to submit request.'),
        });
        return;
      }
      setReasonText('');
      setRequestModalOpen(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم إرسال طلب الاجتماع الإرشادي العاجل إلى القسم العلمي بنجاح.'
          : 'Urgent advising meeting request submitted successfully.',
      });
      await loadData();
      onDataChanged?.();
    } finally {
      setSubmittingReq(false);
    }
  };

  if (!loading && plans.length === 0 && requests.length === 0 && !isOwningStudent) {
    return null;
  }

  return (
    <div className="rounded-lg border border-emerald-200 bg-white overflow-hidden">
      <div className="border-b border-emerald-200 bg-emerald-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-emerald-950 flex items-center gap-2">
            <Compass className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? 'خطط النصح والتحسين الأكاديمي وطلبات الإرشاد'
                : 'Academic Recovery Plans & Advising Requests'}
            </span>
          </h3>
          <p className="text-[11px] text-emerald-900/80 mt-0.5">
            {isAr
              ? 'اطّلع على التوجيهات المرسلة إليك، وأقرّ باستلامها مع إرسال ردك أو اطلب اجتماعاً إرشادياً عاجلاً.'
              : 'Review advisor guidance, acknowledge and reply, or request an urgent advising meeting.'}
          </p>
        </div>

        {isOwningStudent && (
          <button
            type="button"
            onClick={() => setRequestModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
          >
            <CalendarPlus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{isAr ? 'طلب اجتماع إرشادي عاجل' : 'Request Urgent Meeting'}</span>
          </button>
        )}
      </div>

      <div className="p-5 space-y-4 text-xs">
        {feedback && (
          <div
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`rounded-lg border px-3.5 py-2.5 font-medium flex items-center justify-between gap-2 ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)} aria-label={isAr ? 'إغلاق' : 'Close'}>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {plans.length === 0 ? (
          <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-4 py-5 text-center text-slate-600">
            {isAr
              ? 'لا توجد خطط نصح أو تحسين أكاديمي مفتوحة على ملفك حالياً.'
              : 'No active academic recovery plans on your record.'}
          </div>
        ) : (
          <div className="space-y-3">
            {plans.map((plan) => {
              const meta = PLAN_STATUS_META[plan.status];
              return (
                <div
                  key={plan.id}
                  className={`rounded-lg border p-4 space-y-3 ${
                    plan.status === 'ESCALATED'
                      ? 'border-red-300 bg-red-50/35'
                      : plan.isOverdue
                        ? 'border-amber-300 bg-amber-50/35'
                        : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-slate-900 flex items-center gap-x-2 gap-y-0.5 flex-wrap">
                        <span>{plan.subject}</span>
                        <span aria-hidden="true" className="text-slate-300 font-normal">·</span>
                        <span className="text-[11px] font-medium text-slate-600">
                          {isAr ? meta.ar : meta.en}
                        </span>
                        {plan.isOverdue && (
                          <>
                            <span aria-hidden="true" className="text-slate-300 font-normal">·</span>
                            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-red-700">
                              <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                              <span>{isAr ? 'متأخرة' : 'Overdue'}</span>
                            </span>
                          </>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {isAr ? plan.advisorNameAr : plan.advisorNameEn} ·{' '}
                        <span className="font-mono">
                          {isAr ? `موعد المتابعة: ${plan.followUpDueDate}` : `Due: ${plan.followUpDueDate}`}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => setPrintPlan(plan)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                    >
                      <Printer className="w-3 h-3" aria-hidden="true" />
                      <span>{isAr ? 'طباعة الخطة (A4)' : 'Print Plan (A4)'}</span>
                    </button>
                  </div>

                  <p className="text-slate-700 whitespace-pre-line leading-relaxed">
                    {plan.adviceMessage}
                  </p>

                  {plan.actionPlan && (
                    <div className="rounded-md border border-emerald-200 bg-emerald-50/40 p-3 space-y-1">
                      <div className="text-[11px] font-semibold text-emerald-900">
                        {isAr ? 'خطوات خطة التحسين:' : 'Action Steps:'}
                      </div>
                      <p className="text-slate-700 whitespace-pre-line leading-relaxed">
                        {plan.actionPlan}
                      </p>
                    </div>
                  )}

                  {plan.studentAcknowledgedAt && (
                    <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-1">
                      <div className="text-[11px] font-medium text-emerald-800 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {isAr
                            ? `تم تأكيد الاستلام بتاريخ ${formatDateTimeEn(plan.studentAcknowledgedAt)}`
                            : `Acknowledged on ${formatDateTimeEn(plan.studentAcknowledgedAt)}`}
                        </span>
                      </div>
                      {plan.studentReply && (
                        <p className="text-slate-700 whitespace-pre-line">{plan.studentReply}</p>
                      )}
                    </div>
                  )}

                  {isOwningStudent && plan.status !== 'RESOLVED' && !plan.studentAcknowledgedAt && (
                    <div className="border-t border-slate-200 pt-3 space-y-2">
                      <label className="block text-[11px] font-medium text-slate-700">
                        {isAr
                          ? 'ردك أو ملاحظاتك للمرشد الأكاديمي (اختياري):'
                          : 'Your reply or update for the advisor (optional):'}
                      </label>
                      <textarea
                        rows={2}
                        value={replyDrafts[plan.id] ?? ''}
                        onChange={(e) =>
                          setReplyDrafts((prev) => ({ ...prev, [plan.id]: e.target.value }))
                        }
                        placeholder={
                          isAr
                            ? 'اكتب التزامك بالخطة أو أي صعوبات ترغب بمناقشتها...'
                            : 'Share your commitment or questions for the advisor...'
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                      <button
                        type="button"
                        disabled={submittingPlanId === plan.id}
                        onClick={() => handleAcknowledge(plan.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 px-3.5 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          {submittingPlanId === plan.id
                            ? isAr
                              ? 'جاري الحفظ...'
                              : 'Saving...'
                            : isAr
                              ? 'تأكيد الاستلام وإرسال الرد'
                              : 'Acknowledge & Send Reply'}
                        </span>
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Submitted Urgent Requests */}
        {requests.length > 0 && (
          <div className="border-t border-slate-200 pt-4 space-y-2">
            <h4 className="text-xs font-semibold text-slate-800 flex items-center gap-1.5">
              <MessageSquareText className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
              <span>{isAr ? 'طلبات الاجتماعات الإرشادية العاجلة' : 'Urgent Advising Meeting Requests'}</span>
            </h4>
            <div className="space-y-2">
              {requests.map((req) => (
                <div
                  key={req.id}
                  className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-2"
                >
                  <div className="space-y-0.5 max-w-2xl">
                    <div className="text-slate-900 font-medium">{req.reasonText}</div>
                    <div className="text-[11px] text-slate-500">
                      {isAr
                        ? req.preferredMode === 'ONLINE'
                          ? 'عن بُعد'
                          : req.preferredMode === 'HYBRID'
                            ? 'مدمج'
                            : 'حضوري بالمكتب'
                        : req.preferredMode}
                      {req.scheduledFor ? ` · ${isAr ? 'الموعد المحدد:' : 'Scheduled:'} ${req.scheduledFor}` : ''}
                    </div>
                    {req.advisorNotes && (
                      <div className="text-[11px] text-emerald-800 font-medium">{req.advisorNotes}</div>
                    )}
                  </div>
                  <span
                    className={`rounded border px-2 py-0.5 text-[10px] font-semibold shrink-0 ${
                      req.status === 'SCHEDULED'
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                        : req.status === 'CLOSED'
                          ? 'border-slate-300 bg-white text-slate-600'
                          : 'border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {req.status === 'SCHEDULED'
                      ? isAr
                        ? 'تم تحديد موعد'
                        : 'Scheduled'
                      : req.status === 'CLOSED'
                        ? isAr
                          ? 'مغلق'
                          : 'Closed'
                        : isAr
                          ? 'قيد المراجعة'
                          : 'Pending'}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Request Urgent Advising Meeting Modal */}
      {requestModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleCreateRequest}
            dir={isAr ? 'rtl' : 'ltr'}
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'طلب اجتماع إرشادي عاجل' : 'Request Urgent Advising Meeting'}
              </h3>
              <button
                type="button"
                onClick={() => setRequestModalOpen(false)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'الأسلوب المفضل للاجتماع' : 'Preferred Mode'}
                </label>
                <select
                  value={preferredMode}
                  onChange={(e) => setPreferredMode(e.target.value as 'IN_PERSON' | 'ONLINE' | 'HYBRID')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="IN_PERSON">{isAr ? 'حضوري بالمكتب' : 'In Person'}</option>
                  <option value="ONLINE">{isAr ? 'عن بُعد (إلكتروني)' : 'Online'}</option>
                  <option value="HYBRID">{isAr ? 'مدمج' : 'Hybrid'}</option>
                </select>
              </div>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'موضوع الاجتماع أو التحدي الدراسي' : 'Reason for Urgent Meeting'}
                </label>
                <textarea
                  rows={4}
                  required
                  minLength={8}
                  value={reasonText}
                  onChange={(e) => setReasonText(e.target.value)}
                  placeholder={
                    isAr
                      ? 'اذكر باختصار المقرر أو التحدي الذي ترغب بمناقشته مع المرشد الأكاديمي...'
                      : 'Briefly explain the academic challenge you need help with...'
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRequestModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submittingReq}
                className="rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submittingReq
                  ? isAr
                    ? 'جاري الإرسال...'
                    : 'Sending...'
                  : isAr
                    ? 'إرسال الطلب'
                    : 'Submit Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {printPlan && (
        <AdvisingPlanPrintSheet plan={printPlan} onClose={() => setPrintPlan(null)} />
      )}
    </div>
  );
};
