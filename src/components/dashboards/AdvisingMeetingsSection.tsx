import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarCheck2,
  CheckCircle2,
  Clock,
  MessageSquareText,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AdvisingComplianceOutcome,
  AdvisingComplianceStatus,
  AdvisingDeliveryMode,
  AdvisingSessionType,
  RoleCode,
  StudentAdvisingWorkspaceResponse,
  StudentLifecycleState,
  StudentRecord,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

const TERMINAL_STATES = new Set<StudentLifecycleState>([
  StudentLifecycleState.GRADUATED,
  StudentLifecycleState.DISMISSED_ACADEMIC,
  StudentLifecycleState.DISMISSED_PLAGIARISM,
  StudentLifecycleState.WITHDRAWN,
]);

const SESSION_TYPE_LABELS: Record<AdvisingSessionType, { ar: string; en: string }> = {
  THESIS_SUPERVISION: { ar: 'إشراف بحثي / رسالة', en: 'Thesis Supervision' },
  COURSEWORK_ADVISING: { ar: 'إرشاد مقررات دراسية', en: 'Coursework Advising' },
  COMPREHENSIVE_PREP: { ar: 'تهيئة الامتحان الشامل', en: 'Comprehensive Exam Prep' },
  REVISION_REVIEW: { ar: 'مراجعة تعديلات ما بعد المناقشة', en: 'Post-Viva Revisions Review' },
};

const DELIVERY_MODE_LABELS: Record<AdvisingDeliveryMode, { ar: string; en: string }> = {
  IN_PERSON: { ar: 'حضوري بالمكتب', en: 'In Person' },
  ONLINE: { ar: 'عن بُعد (إلكتروني)', en: 'Online' },
  HYBRID: { ar: 'مدمج', en: 'Hybrid' },
};

const OUTCOME_LABELS: Record<
  AdvisingComplianceOutcome,
  { ar: string; en: string; textClass: string }
> = {
  ON_TRACK: { ar: 'منتظم وفق الخطة', en: 'On Track', textClass: 'text-emerald-800' },
  NEEDS_FOLLOWUP: { ar: 'يتطلب متابعة قريبة', en: 'Needs Follow-Up', textClass: 'text-amber-800' },
  AT_RISK: { ar: 'متعثر / مؤشر خطر', en: 'At Risk', textClass: 'text-red-800' },
};

const COMPLIANCE_STATUS_LABELS: Record<
  AdvisingComplianceStatus,
  { ar: string; en: string; textClass: string; borderClass: string }
> = {
  COMPLIANT: {
    ar: 'مستوفٍ لمواعيد القرار 501',
    en: 'Decree 501 Compliant',
    textClass: 'text-emerald-900',
    borderClass: 'border-emerald-200 bg-emerald-50/60',
  },
  DUE_SOON: {
    ar: 'موعد المتابعة قريب (≤ 7 أيام)',
    en: 'Compliance Check Due Soon',
    textClass: 'text-amber-900',
    borderClass: 'border-amber-200 bg-amber-50/70',
  },
  OVERDUE: {
    ar: 'تجاوز الموعد اللائحي للمتابعة',
    en: 'Compliance Deadline Overdue',
    textClass: 'text-red-900',
    borderClass: 'border-red-200 bg-red-50/70',
  },
  UNLOGGED: {
    ar: 'لم تُسجل جلسات إرشاد بعد',
    en: 'No Advising Sessions Logged',
    textClass: 'text-slate-700',
    borderClass: 'border-slate-200 bg-slate-50',
  },
};

function computeNextComplianceDate(meetingDate: string, sessionType: AdvisingSessionType): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(meetingDate)) return '';
  const base = new Date(`${meetingDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return '';
  const intervalDays =
    sessionType === 'THESIS_SUPERVISION' || sessionType === 'REVISION_REVIEW' ? 30 : 45;
  return new Date(base.getTime() + intervalDays * 86400000).toISOString().slice(0, 10);
}

export interface AdvisorDirectoryEntry {
  id: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
}

interface AdvisingMeetingsSectionProps {
  student: StudentRecord;
  advisors?: AdvisorDirectoryEntry[];
  readOnlyPortalMode?: boolean;
  onDataChanged?: () => void;
}

export const AdvisingMeetingsSection: React.FC<AdvisingMeetingsSectionProps> = ({
  student,
  advisors = [],
  readOnlyPortalMode = false,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const isTerminal = TERMINAL_STATES.has(student.currentState);

  const [workspace, setWorkspace] = useState<StudentAdvisingWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const defaultSessionType: AdvisingSessionType = [
    StudentLifecycleState.THESIS_PROPOSAL_PENDING,
    StudentLifecycleState.ACTIVE_RESEARCH,
    StudentLifecycleState.DEFENSE_SCHEDULED,
    StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
    StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
  ].includes(student.currentState)
    ? 'THESIS_SUPERVISION'
    : 'COURSEWORK_ADVISING';

  const [sessionType, setSessionType] = useState<AdvisingSessionType>(defaultSessionType);
  const [deliveryMode, setDeliveryMode] = useState<AdvisingDeliveryMode>('IN_PERSON');
  const [advisorUserId, setAdvisorUserId] = useState<string>(actor?.userId || '');
  const [meetingDate, setMeetingDate] = useState<string>(todayIso);
  const [nextDueDate, setNextDueDate] = useState<string>(() =>
    computeNextComplianceDate(todayIso, defaultSessionType)
  );
  const [durationMinutes, setDurationMinutes] = useState<number>(45);
  const [complianceOutcome, setComplianceOutcome] =
    useState<AdvisingComplianceOutcome>('ON_TRACK');
  const [topicsAr, setTopicsAr] = useState('');
  const [topicsEn, setTopicsEn] = useState('');
  const [actionItemsAr, setActionItemsAr] = useState('');
  const [decreeRef, setDecreeRef] = useState('Decree-501-Advising-Log');

  const loadWorkspace = useCallback(async () => {
    if (!student?.id) return;
    setLoading(true);
    const res = await apiFetch<StudentAdvisingWorkspaceResponse>(
      `/api/v1/grad-studies/students/${student.id}/advising-meetings`
    );
    setLoading(false);
    if (res.ok) {
      setWorkspace(res.data);
    }
  }, [apiFetch, student?.id]);

  useEffect(() => {
    setFeedback(null);
    setFormOpen(false);
    setSessionType(defaultSessionType);
    setNextDueDate(computeNextComplianceDate(todayIso, defaultSessionType));
    loadWorkspace();
  }, [defaultSessionType, loadWorkspace, todayIso]);

  const advisorOptions: SearchableOption[] = useMemo(() => {
    const baseList: AdvisorDirectoryEntry[] =
      advisors.length > 0
        ? advisors
        : actor && (actor.userId || actor.id)
          ? [
              {
                id: actor.userId || actor.id || '',
                fullNameAr: actor.fullNameAr,
                fullNameEn: actor.fullNameEn,
                academicRankAr: actor.academicRankAr || '',
                academicRankEn: actor.academicRankEn || '',
              },
            ]
          : [];
    return baseList.map((a) => ({
      value: a.id,
      label: isAr ? a.fullNameAr : a.fullNameEn,
      sublabel: isAr ? a.academicRankAr : a.academicRankEn,
      keywords: `${a.fullNameAr} ${a.fullNameEn}`,
    }));
  }, [actor, advisors, isAr]);

  const handleMeetingDateOrTypeChange = (
    nextDateVal: string,
    nextTypeVal: AdvisingSessionType
  ) => {
    setMeetingDate(nextDateVal);
    setSessionType(nextTypeVal);
    const suggested = computeNextComplianceDate(nextDateVal, nextTypeVal);
    if (suggested) setNextDueDate(suggested);
  };

  const handleSubmitMeeting = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<{
      meetingId: string;
      workspace: StudentAdvisingWorkspaceResponse;
    }>(`/api/v1/grad-studies/students/${student.id}/advising-meetings`, {
      method: 'POST',
      body: JSON.stringify({
        advisorUserId: advisorUserId || actor?.userId,
        sessionType,
        deliveryMode,
        meetingDate,
        durationMinutes,
        nextComplianceDueDate: nextDueDate || undefined,
        complianceOutcome,
        topicsAr,
        topicsEn: topicsEn.trim() || undefined,
        actionItemsAr: actionItemsAr.trim() || undefined,
        decreeRef: decreeRef.trim() || undefined,
      }),
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر حفظ محضر الجلسة الإرشادية.' : 'Failed to record advising session.'),
      });
      return;
    }

    setWorkspace(res.data.workspace);
    setTopicsAr('');
    setTopicsEn('');
    setActionItemsAr('');
    setFormOpen(false);
    setFeedback({
      type: 'ok',
      text: isAr
        ? 'تم توثيق محضر الجلسة وتحديث موعد الامتثال اللائحي القادم.'
        : 'Advising session logged and next Decree 501 compliance date updated.',
    });
    onDataChanged?.();
  };

  const handleAcknowledge = async (meetingId: string) => {
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<{ workspace: StudentAdvisingWorkspaceResponse }>(
      `/api/v1/grad-studies/students/${student.id}/advising-meetings/${meetingId}/acknowledge`,
      { method: 'POST' }
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر تأكيد الاستلام.' : 'Failed to acknowledge minutes.'),
      });
      return;
    }
    setWorkspace(res.data.workspace);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم توثيق إقرارك باستلام محضر الجلسة.' : 'Session minutes acknowledged.',
    });
    onDataChanged?.();
  };

  const handleDeleteMeeting = async (meetingId: string) => {
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<{ workspace: StudentAdvisingWorkspaceResponse }>(
      `/api/v1/grad-studies/advising-meetings/${meetingId}`,
      { method: 'DELETE' }
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حذف السجل.' : 'Failed to delete session log.'),
      });
      return;
    }
    setWorkspace(res.data.workspace);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم حذف سجل الجلسة.' : 'Advising session log deleted.',
    });
    onDataChanged?.();
  };

  const summary = workspace?.summary;
  const statusMeta = summary
    ? COMPLIANCE_STATUS_LABELS[summary.complianceStatus]
    : COMPLIANCE_STATUS_LABELS.UNLOGGED;

  const isOwningStudent =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId === student.id;

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <MessageSquareText className="w-4 h-4 text-emerald-800" aria-hidden="true" />
            <span>
              {isAr
                ? 'سجل جلسات الإشراف والإرشاد الأكاديمي ومواعيد القرار 501'
                : 'Academic Advisor & Supervisor Meeting Logs (Decree 501 Compliance)'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isAr
              ? 'توثيق لقاءات متابعة الرسالة والإرشاد الفصلي مع احتساب موعد الامتثال الدوري القادم تلقائياً.'
              : 'Track thesis supervision and coursework advising meetings with automated Decree 501 compliance deadlines.'}
          </p>
        </div>

        {!readOnlyPortalMode && !isTerminal && (
          <PermissionGate
            allowedRoles={[
              RoleCode.HEAD_OF_DEPARTMENT,
              RoleCode.ACADEMIC_SUPERVISOR,
              RoleCode.COURSE_INSTRUCTOR,
            ]}
            requiredPermission="ADVISING_MEETING_LOG"
          >
            <button
              type="button"
              onClick={() => setFormOpen((prev) => !prev)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
            >
              {formOpen ? (
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              ) : (
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              )}
              <span>
                {formOpen
                  ? isAr
                    ? 'إغلاق النموذج'
                    : 'Close Form'
                  : isAr
                    ? 'تسجيل جلسة إرشاد / إشراف'
                    : 'Log Advising Session'}
              </span>
            </button>
          </PermissionGate>
        )}
      </div>

      {/* Statutory Compliance Strip */}
      {summary && (
        <div
          className={`rounded-lg border px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${statusMeta.borderClass}`}
        >
          <div className="space-y-0.5">
            <p className={`font-semibold ${statusMeta.textClass}`}>
              {isAr ? statusMeta.ar : statusMeta.en}
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600 font-mono tabular-nums">
              <span>
                {isAr
                  ? `إجمالي الجلسات: ${formatNumberEn(summary.totalMeetings)}`
                  : `Sessions: ${formatNumberEn(summary.totalMeetings)}`}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {isAr
                  ? `المعتمدة من الطالب: ${formatNumberEn(summary.acknowledgedCount)}`
                  : `Student Acknowledged: ${formatNumberEn(summary.acknowledgedCount)}`}
              </span>
              {summary.lastMeetingDate && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    {isAr
                      ? `آخر جلسة: ${summary.lastMeetingDate}`
                      : `Last Session: ${summary.lastMeetingDate}`}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 font-mono tabular-nums text-xs">
            <CalendarCheck2 className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            {summary.nextDueDate ? (
              <span className={`font-semibold ${statusMeta.textClass}`}>
                {isAr ? 'الاستحقاق القادم:' : 'Next Due:'} {summary.nextDueDate}
                {summary.daysUntilDue !== null && (
                  <span className="ms-1.5 font-normal text-slate-600">
                    (
                    {summary.daysUntilDue >= 0
                      ? isAr
                        ? `متبقي ${formatNumberEn(summary.daysUntilDue)} يوم`
                        : `${formatNumberEn(summary.daysUntilDue)}d remaining`
                      : isAr
                        ? `متأخر بـ ${formatNumberEn(Math.abs(summary.daysUntilDue))} يوم`
                        : `${formatNumberEn(Math.abs(summary.daysUntilDue))}d overdue`}
                    )
                  </span>
                )}
              </span>
            ) : (
              <span className="text-slate-600">
                {isAr
                  ? `المعدل اللائحي: كل ${formatNumberEn(summary.statutoryIntervalDays)} يوماً`
                  : `Cycle: Every ${formatNumberEn(summary.statutoryIntervalDays)} days`}
              </span>
            )}
          </div>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Inline Session Logging Form */}
      {formOpen && (
        <form
          onSubmit={handleSubmitMeeting}
          className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-xs"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="advising-session-type" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'نوع الجلسة' : 'Session Type'}
              </label>
              <select
                id="advising-session-type"
                value={sessionType}
                onChange={(e) =>
                  handleMeetingDateOrTypeChange(
                    meetingDate,
                    e.target.value as AdvisingSessionType
                  )
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {(Object.keys(SESSION_TYPE_LABELS) as AdvisingSessionType[]).map((k) => (
                  <option key={k} value={k}>
                    {isAr ? SESSION_TYPE_LABELS[k].ar : SESSION_TYPE_LABELS[k].en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="advising-delivery-mode" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'نمط الانعقاد' : 'Delivery Mode'}
              </label>
              <select
                id="advising-delivery-mode"
                value={deliveryMode}
                onChange={(e) => setDeliveryMode(e.target.value as AdvisingDeliveryMode)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                {(Object.keys(DELIVERY_MODE_LABELS) as AdvisingDeliveryMode[]).map((m) => (
                  <option key={m} value={m}>
                    {isAr ? DELIVERY_MODE_LABELS[m].ar : DELIVERY_MODE_LABELS[m].en}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-slate-700 font-medium mb-1">
                {isAr ? 'المشرف / المرشد الأكاديمي' : 'Advisor / Supervisor'}
              </label>
              <SearchableSelect
                value={advisorUserId}
                onChange={setAdvisorUserId}
                options={advisorOptions}
                searchPlaceholder={isAr ? 'ابحث باسم العضو...' : 'Search advisor...'}
                ariaLabel={isAr ? 'المشرف / المرشد الأكاديمي' : 'Advisor / Supervisor'}
              />
            </div>

            <div>
              <label htmlFor="advising-meeting-date" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'تاريخ الجلسة' : 'Meeting Date'}
              </label>
              <input
                id="advising-meeting-date"
                type="date"
                required
                value={meetingDate}
                onChange={(e) => handleMeetingDateOrTypeChange(e.target.value, sessionType)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums"
              />
            </div>

            <div>
              <label htmlFor="advising-next-due-date" className="block text-slate-700 font-medium mb-1">
                {isAr
                  ? 'الاستحقاق اللائحي القادم (قرار 501)'
                  : 'Next Decree 501 Due Date'}
              </label>
              <input
                id="advising-next-due-date"
                type="date"
                required
                value={nextDueDate}
                min={meetingDate}
                onChange={(e) => setNextDueDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums"
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label htmlFor="advising-duration-min" className="block text-slate-700 font-medium mb-1">
                  {isAr ? 'المدة (دقيقة)' : 'Duration (min)'}
                </label>
                <input
                  id="advising-duration-min"
                  type="number"
                  min={10}
                  max={360}
                  required
                  value={durationMinutes}
                  onChange={(e) => setDurationMinutes(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="advising-outcome" className="block text-slate-700 font-medium mb-1">
                  {isAr ? 'التقييم' : 'Outcome'}
                </label>
                <select
                  id="advising-outcome"
                  value={complianceOutcome}
                  onChange={(e) =>
                    setComplianceOutcome(e.target.value as AdvisingComplianceOutcome)
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  {(Object.keys(OUTCOME_LABELS) as AdvisingComplianceOutcome[]).map((o) => (
                    <option key={o} value={o}>
                      {isAr ? OUTCOME_LABELS[o].ar : OUTCOME_LABELS[o].en}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label htmlFor="advising-topics-ar" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'ملخص محاور الجلسة (عربي)' : 'Session Topics Summary (Arabic)'}
              </label>
              <textarea
                id="advising-topics-ar"
                rows={2}
                required
                minLength={4}
                value={topicsAr}
                onChange={(e) => setTopicsAr(e.target.value)}
                placeholder={
                  isAr
                    ? 'مثال: مراجعة خطة البحث وتوزيع ساعات المقررات...'
                    : 'Arabic summary of advising/supervision discussion...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="advising-topics-en" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'ملخص بالإنجليزية (اختياري)' : 'Session Topics Summary (English)'}
              </label>
              <textarea
                id="advising-topics-en"
                rows={2}
                value={topicsEn}
                onChange={(e) => setTopicsEn(e.target.value)}
                placeholder={
                  isAr
                    ? 'English summary (optional)...'
                    : 'Summary of milestones reviewed and coursework guidance...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
            <div className="md:col-span-2">
              <label htmlFor="advising-action-items" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'التكليفات والمهام المطلوبة (اختياري)' : 'Action Items / Deliverables'}
              </label>
              <input
                id="advising-action-items"
                type="text"
                value={actionItemsAr}
                onChange={(e) => setActionItemsAr(e.target.value)}
                placeholder={
                  isAr
                    ? 'مثال: تسليم المسودة المنقحة قبل موعد الامتثال القادم...'
                    : 'Next deliverable before Decree 501 compliance date...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
            <div>
              <label htmlFor="advising-decree-ref" className="block text-slate-700 font-medium mb-1">
                {isAr ? 'مرجع المحضر' : 'Minutes / Decree Ref'}
              </label>
              <input
                id="advising-decree-ref"
                type="text"
                value={decreeRef}
                onChange={(e) => setDecreeRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={() => setFormOpen(false)}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium text-slate-700 hover:bg-slate-50"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
            >
              {busy ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'حفظ المحضر' : 'Save Session Log'}
            </button>
          </div>
        </form>
      )}

      {/* Meetings List */}
      {loading && !workspace ? (
        <p className="text-xs text-slate-500 py-4 text-center">
          {isAr ? 'جاري تحميل سجل الجلسات...' : 'Loading advising meeting logs...'}
        </p>
      ) : !workspace || workspace.meetings.length === 0 ? (
        <p className="text-xs text-slate-500 py-2">
          {isAr
            ? 'لا توجد جلسات إرشاد أو إشراف موثقة لهذا الملف بعد.'
            : 'No advising or supervision sessions recorded for this student yet.'}
        </p>
      ) : (
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-lg">
          {workspace.meetings.map((m) => {
            const typeLabel = SESSION_TYPE_LABELS[m.sessionType];
            const modeLabel = DELIVERY_MODE_LABELS[m.deliveryMode];
            const outLabel = OUTCOME_LABELS[m.complianceOutcome];
            return (
              <div key={m.id} className="p-3.5 space-y-2 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                      <span>{isAr ? typeLabel.ar : typeLabel.en}</span>
                      <span className="text-slate-400" aria-hidden="true">
                        ·
                      </span>
                      <span className={outLabel.textClass}>
                        {isAr ? outLabel.ar : outLabel.en}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                      <span>{isAr ? m.advisorNameAr : m.advisorNameEn}</span>
                      <span aria-hidden="true">·</span>
                      <span>{isAr ? modeLabel.ar : modeLabel.en}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        {formatNumberEn(m.durationMinutes)} {isAr ? 'د' : 'min'}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="text-end font-mono tabular-nums text-[11px]">
                      <div className="font-semibold text-slate-900">{m.meetingDate}</div>
                      <div className="text-slate-500">
                        {isAr ? 'الاستحقاق:' : 'Due:'} {m.nextComplianceDueDate}
                      </div>
                    </div>

                    {!readOnlyPortalMode && !isTerminal && (
                      <PermissionGate
                        allowedRoles={[
                          RoleCode.HEAD_OF_DEPARTMENT,
                          RoleCode.ACADEMIC_SUPERVISOR,
                          RoleCode.COURSE_INSTRUCTOR,
                        ]}
                        requiredPermission="ADVISING_MEETING_LOG"
                      >
                        {(m.createdByUserId === actor?.userId ||
                          actor?.activeRole === RoleCode.HEAD_OF_DEPARTMENT) && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleDeleteMeeting(m.id)}
                            title={isAr ? 'حذف السجل' : 'Delete log'}
                            aria-label={isAr ? 'حذف السجل' : 'Delete log'}
                            className="text-slate-500 hover:text-red-700 p-1 rounded"
                          >
                            <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </PermissionGate>
                    )}
                  </div>
                </div>

                <p className="text-slate-800 leading-relaxed">
                  {isAr ? m.topicsAr : m.topicsEn}
                </p>

                {(m.actionItemsAr || m.actionItemsEn) && (
                  <p className="text-[11px] text-slate-600">
                    <span className="font-semibold text-slate-700">
                      {isAr ? 'التكليفات: ' : 'Action Items: '}
                    </span>
                    {isAr ? m.actionItemsAr || m.actionItemsEn : m.actionItemsEn || m.actionItemsAr}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-500">
                  <span className="font-mono">{m.decreeRef || 'Decree-501-Advising'}</span>
                  {m.studentAcknowledgedAt ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-800">
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isAr ? 'تم تأكيد استلام الطالب' : 'Acknowledged by Student'} ·{' '}
                        <span className="font-mono tabular-nums">
                          {m.studentAcknowledgedAt.slice(0, 10)}
                        </span>
                      </span>
                    </span>
                  ) : isOwningStudent ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleAcknowledge(m.id)}
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {isAr ? 'تأكيد استلام محضر الجلسة' : 'Acknowledge Session Minutes'}
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-slate-500">
                      <Clock className="w-3 h-3" aria-hidden="true" />
                      <span>{isAr ? 'بانتظار إقرار الطالب' : 'Pending student acknowledgement'}</span>
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
