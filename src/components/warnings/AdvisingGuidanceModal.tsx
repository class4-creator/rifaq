import React, { useMemo, useState } from 'react';
import {
  CalendarCheck2,
  CheckCircle2,
  Compass,
  Plus,
  Send,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AdviceSuggestionItem,
  StudentRiskAssessment,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

interface AdvisingGuidanceModalProps {
  student: StudentRiskAssessment;
  onClose: () => void;
  onSent: (summaryText: string) => void;
}

function defaultFollowUpIso(severity: StudentRiskAssessment['severity']): string {
  const days = severity === 'CRITICAL' ? 14 : severity === 'HIGH' ? 21 : 30;
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export const AdvisingGuidanceModal: React.FC<AdvisingGuidanceModalProps> = ({
  student,
  onClose,
  onSent,
}) => {
  const { locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const suggestions: AdviceSuggestionItem[] = useMemo(
    () => student.adviceSuggestions ?? [],
    [student.adviceSuggestions]
  );

  const initialMessage = useMemo(() => {
    if (isAr) {
      const intro = `عزيزي/عزيزتي ${student.fullNameAr}، نهدف من هذه الرسالة إلى دعمك الأكاديمي وتقديم إرشادات عملية تساعدك على تجاوز التحديات الحالية بنجاح:`;
      if (suggestions.length === 0) {
        return `${intro}\n\nننصحك بالتنسيق مع المرشد الأكاديمي لمراجعة خطتك الدراسية وتحديد الأولويات للفصل الحالي.`;
      }
      return [
        intro,
        '',
        ...suggestions.map((s, idx) => `${idx + 1}. ${s.titleAr} (${s.articleRef}): ${s.messageAr}`),
      ].join('\n');
    }
    const intro = `Dear ${student.fullNameEn}, we are reaching out with supportive academic guidance to help you overcome your current challenges:`;
    if (suggestions.length === 0) {
      return `${intro}\n\nPlease meet with your academic advisor to review your study plan and priorities for the current term.`;
    }
    return [
      intro,
      '',
      ...suggestions.map((s, idx) => `${idx + 1}. ${s.titleEn} (${s.articleRef}): ${s.messageEn}`),
    ].join('\n');
  }, [isAr, student.fullNameAr, student.fullNameEn, suggestions]);

  const [subject, setSubject] = useState(
    isAr
      ? `توجيه وإرشاد أكاديمي داعم — ${student.registrationNo}`
      : `Supportive Academic Advising Plan — ${student.registrationNo}`
  );
  const [adviceMessage, setAdviceMessage] = useState(initialMessage);
  const [actionPlan, setActionPlan] = useState(
    isAr
      ? '• حجز موعد لمقابلة المرشد الأكاديمي خلال أسبوع.\n• مراجعة المقررات أو الالتزامات البحثية المتعثرة ووضع جدول أسبوعي.\n• تأكيد متابعة التقدم في موعد المراجعة المحدد أدناه.'
      : '• Schedule an advising check-in within 1 week.\n• Prioritize struggling courses or research milestones with a weekly plan.\n• Review progress by the follow-up date below.'
  );
  const [followUpDueDate, setFollowUpDueDate] = useState(() =>
    defaultFollowUpIso(student.severity)
  );
  const [deliveryMode, setDeliveryMode] = useState<'IN_PERSON' | 'ONLINE' | 'HYBRID'>(
    'IN_PERSON'
  );
  const [logAdvisingSession, setLogAdvisingSession] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleAppendSuggestion = (item: AdviceSuggestionItem) => {
    const line = isAr
      ? `• ${item.titleAr} (${item.articleRef}): ${item.messageAr}`
      : `• ${item.titleEn} (${item.articleRef}): ${item.messageEn}`;
    setAdviceMessage((prev) => (prev.includes(item.articleRef) && prev.includes(isAr ? item.titleAr : item.titleEn) ? prev : `${prev.trim()}\n${line}`));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{
        registrationNo: string;
        advisingMeetingId: string | null;
        followUpDueDate: string;
      }>('/api/v1/grad-studies/warnings-engine/advise', {
        method: 'POST',
        body: JSON.stringify({
          studentId: student.studentId,
          subject: subject.trim(),
          adviceMessage: adviceMessage.trim(),
          actionPlan: actionPlan.trim() || undefined,
          followUpDueDate,
          deliveryMode,
          logAdvisingSession,
        }),
      });
      if (!res.ok) {
        setErrorMsg(
          res.errorMessage ||
            (isAr ? 'تعذر إرسال رسالة النصح والإرشاد.' : 'Failed to send advising guidance.')
        );
        return;
      }
      onSent(
        isAr
          ? res.data.advisingMeetingId
            ? `تم إرسال النصح والإرشاد للطالب (${res.data.registrationNo}) وتوثيق جلسة متابعة إرشادية بموعد (${res.data.followUpDueDate}).`
            : `تم إرسال النصح والإرشاد للطالب (${res.data.registrationNo}) بنجاح (متابعة: ${res.data.followUpDueDate}).`
          : res.data.advisingMeetingId
            ? `Advising guidance sent to (${res.data.registrationNo}) and follow-up session logged (due ${res.data.followUpDueDate}).`
            : `Advising guidance sent to (${res.data.registrationNo}) (follow-up: ${res.data.followUpDueDate}).`
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="advising-guidance-modal-title"
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
    >
      <form
        onSubmit={handleSubmit}
        dir={isAr ? 'rtl' : 'ltr'}
        className="w-full max-w-2xl rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
      >
        <div className="border-b border-emerald-200 bg-emerald-50/70 px-5 py-3.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-5 h-5 text-emerald-800 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h3
                id="advising-guidance-modal-title"
                className="text-sm font-semibold text-emerald-950 truncate"
              >
                {isAr
                  ? 'تقديم النصح والإرشاد الأكاديمي للطالب المتعثر'
                  : 'Send Academic Advising & Recovery Guidance'}
              </h3>
              <p className="text-[11px] text-emerald-900/80 truncate">
                {isAr
                  ? 'رسالة داعمة ومخصصة تصل فوراً لبوابة الطالب والبريد مع خيار توثيق جلسة المتابعة.'
                  : 'Supportive guidance delivered to the student portal inbox (and email) with optional session logging.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="rounded border border-emerald-200 bg-white p-1 text-slate-600 hover:bg-slate-100 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto text-xs flex-1">
          {/* Student Context Banner */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-semibold text-slate-900">
                {isAr ? student.fullNameAr : student.fullNameEn}
              </div>
              <div className="font-mono text-[11px] text-slate-600">
                {student.registrationNo} · {isAr ? student.programNameAr : student.programNameEn}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {isAr
                  ? LIFECYCLE_LABELS[student.currentState]?.ar
                  : LIFECYCLE_LABELS[student.currentState]?.en}
              </div>
            </div>
            <div className="flex items-center gap-4 font-mono tabular-nums text-[11px]">
              <div className="text-center">
                <div className="text-slate-500">{isAr ? 'المعدل' : 'GPA'}</div>
                <div
                  className={`font-bold ${
                    student.earnedCredits > 0 && student.cumulativeGpa < student.minGraduationGpa
                      ? 'text-red-700'
                      : 'text-slate-900'
                  }`}
                >
                  {student.cumulativeGpa.toFixed(2)}%
                </div>
              </div>
              <div className="text-center">
                <div className="text-slate-500">{isAr ? 'الإنذارات' : 'Warn'}</div>
                <div className="font-bold text-amber-800">
                  {formatNumberEn(student.academicWarningsCount)} / {formatNumberEn(student.maxAcademicWarnings)}
                </div>
              </div>
              <div className="text-center">
                <div className="text-slate-500">{isAr ? 'جلسات سابقة' : 'Sessions'}</div>
                <div className="font-bold text-emerald-800">
                  {formatNumberEn(student.advisingMeetingsCount ?? 0)}
                </div>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900 font-medium"
            >
              {errorMsg}
            </div>
          )}

          {/* Quick Regulation-Grounded Templates */}
          {suggestions.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-700">
                {isAr
                  ? 'التوصيات اللائحية المقترحة بناءً على مؤشرات الطالب (اضغط للإضافة السريعة):'
                  : 'Regulation-grounded recommendations based on active triggers (click to append):'}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {suggestions.map((s) => (
                  <button
                    key={s.triggerCode}
                    type="button"
                    onClick={() => handleAppendSuggestion(s)}
                    className="inline-flex items-center gap-1 rounded-md border border-emerald-200 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 transition-colors"
                  >
                    <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                    <span>
                      {isAr ? s.titleAr : s.titleEn} ({s.articleRef})
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label htmlFor="advise-subject-input" className="block font-medium text-slate-700 mb-1">
              {isAr ? 'عنوان الرسالة الإرشادية' : 'Subject'}
            </label>
            <input
              id="advise-subject-input"
              type="text"
              required
              minLength={3}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
            />
          </div>

          <div>
            <label htmlFor="advise-message-textarea" className="block font-medium text-slate-700 mb-1">
              {isAr ? 'نص النصح والتوجيه الأكاديمي' : 'Personalized Advising Guidance'}
            </label>
            <textarea
              id="advise-message-textarea"
              rows={6}
              required
              minLength={10}
              value={adviceMessage}
              onChange={(e) => setAdviceMessage(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 leading-relaxed"
            />
          </div>

          <div>
            <label htmlFor="advise-plan-textarea" className="block font-medium text-slate-700 mb-1">
              {isAr ? 'خطوات خطة التحسين المطلوبة (اختياري)' : 'Recovery Action Plan Steps (Optional)'}
            </label>
            <textarea
              id="advise-plan-textarea"
              rows={3}
              value={actionPlan}
              onChange={(e) => setActionPlan(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 leading-relaxed"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="advise-followup-date" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'موعد المتابعة القادم' : 'Next Follow-Up Due Date'}
              </label>
              <input
                id="advise-followup-date"
                type="date"
                value={followUpDueDate}
                onChange={(e) => setFollowUpDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label htmlFor="advise-delivery-mode" className="block font-medium text-slate-700 mb-1">
                {isAr ? 'أسلوب المتابعة المقترح' : 'Follow-Up Mode'}
              </label>
              <select
                id="advise-delivery-mode"
                value={deliveryMode}
                onChange={(e) =>
                  setDeliveryMode(e.target.value as 'IN_PERSON' | 'ONLINE' | 'HYBRID')
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
              >
                <option value="IN_PERSON">{isAr ? 'حضوري بالمكتب' : 'In Person'}</option>
                <option value="ONLINE">{isAr ? 'عن بُعد (إلكتروني)' : 'Online'}</option>
                <option value="HYBRID">{isAr ? 'مدمج' : 'Hybrid'}</option>
              </select>
            </div>
          </div>

          <label className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 text-emerald-950 cursor-pointer">
            <input
              type="checkbox"
              checked={logAdvisingSession}
              onChange={(e) => setLogAdvisingSession(e.target.checked)}
              className="mt-0.5 rounded border-emerald-400"
            />
            <span className="flex items-start gap-1.5">
              <CalendarCheck2 className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                {isAr
                  ? 'توثيق هذه الرسالة أيضاً كجلسة متابعة إرشادية في سجل الطالب (Decree 501) لتحديث مؤشر الامتثال والإرشاد.'
                  : 'Also record this guidance as an advising follow-up log in the student dossier (Decree 501 compliance).'}
              </span>
            </span>
          </label>
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-500 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>
              {isAr ? 'يُحفظ في سجل الطالب وبوابته فوراً' : 'Delivered to portal inbox immediately'}
            </span>
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
            >
              <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {submitting
                  ? isAr
                    ? 'جاري الإرسال...'
                    : 'Sending...'
                  : isAr
                    ? 'إرسال النصح وخطة التحسين'
                    : 'Send Advising Guidance'}
              </span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
