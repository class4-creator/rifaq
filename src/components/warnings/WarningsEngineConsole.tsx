import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  BellRing,
  CalendarCheck2,
  CheckCircle2,
  Compass,
  MessageSquareText,
  Play,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AdvisingMeetingRequestRecord,
  AdvisingPlanRecord,
  ExecutiveKpiSummaryResponse,
  RoleCode,
  StudentRiskAssessment,
  WarningRiskSeverity,
  WarningsEngineWorkspaceResponse,
  WarningTriggerCode,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import { SearchableSelect } from '../ui/SearchableSelect';
import { AdvisingGuidanceModal } from './AdvisingGuidanceModal';
import { AdvisingPlanPrintSheet } from './AdvisingPlanPrintSheet';
import { ExecutiveSummaryPrintSheet } from './ExecutiveSummaryPrintSheet';

interface WarningsEngineConsoleProps {
  onOpenStudentProfile: (studentId: string) => void;
  onDataChanged: () => void;
}

export const WarningsEngineConsole: React.FC<WarningsEngineConsoleProps> = ({
  onOpenStudentProfile,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<WarningsEngineWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [search, setSearch] = useState('');
  const [severityFilter, setSeverityFilter] = useState<'ALL' | 'AT_RISK' | 'NEEDS_ADVICE' | WarningRiskSeverity>('AT_RISK');
  const [triggerFilter, setTriggerFilter] = useState<'ALL' | WarningTriggerCode>('ALL');

  const [scanning, setScanning] = useState(false);
  const [sendingBatchAdvice, setSendingBatchAdvice] = useState(false);
  const [advisingStudent, setAdvisingStudent] = useState<StudentRiskAssessment | null>(null);
  const [modalStudent, setModalStudent] = useState<StudentRiskAssessment | null>(null);
  const [modalMode, setModalMode] = useState<'ISSUE' | 'WAIVE'>('ISSUE');
  const [decreeRef, setDecreeRef] = useState('');
  const [reason, setReason] = useState('');
  const [autoDismissOnMax, setAutoDismissOnMax] = useState(false);
  const [submittingAction, setSubmittingAction] = useState(false);

  const [consoleTab, setConsoleTab] = useState<'risks' | 'followups'>('risks');
  const [printPlan, setPrintPlan] = useState<AdvisingPlanRecord | null>(null);
  const [execSummary, setExecSummary] = useState<ExecutiveKpiSummaryResponse | null>(null);
  const [loadingExecSummary, setLoadingExecSummary] = useState(false);
  const [escalatingOverdue, setEscalatingOverdue] = useState(false);
  const [resolveTarget, setResolveTarget] = useState<AdvisingPlanRecord | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolvingPlan, setResolvingPlan] = useState(false);
  const [respondReqTarget, setRespondReqTarget] = useState<AdvisingMeetingRequestRecord | null>(null);
  const [respondStatus, setRespondStatus] = useState<'SCHEDULED' | 'CLOSED'>('SCHEDULED');
  const [respondDate, setRespondDate] = useState('');
  const [respondNotes, setRespondNotes] = useState('');
  const [submittingRespond, setSubmittingRespond] = useState(false);

  const loadWorkspace = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    try {
      const params = new URLSearchParams();
      if (severityFilter && severityFilter !== 'ALL') params.set('severity', severityFilter);
      if (triggerFilter && triggerFilter !== 'ALL') params.set('trigger', triggerFilter);
      if (search.trim()) params.set('search', search.trim());

      const res = await apiFetch<WarningsEngineWorkspaceResponse>(
        `/api/v1/grad-studies/warnings-engine?${params.toString()}`
      );
      if (res.ok) {
        setWorkspace(res.data);
      } else {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحميل بيانات محرك الإنذارات.' : 'Failed to load warnings engine.'),
        });
      }
    } finally {
      setLoading(false);
    }
  }, [actor, apiFetch, isAr, search, severityFilter, triggerFilter]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const handleRunScanDispatch = async () => {
    setFeedback(null);
    setScanning(true);
    try {
      const res = await apiFetch<{
        scannedCount: number;
        atRiskDetected: number;
        alertsDispatched: number;
        skippedDuplicates: number;
      }>('/api/v1/grad-studies/warnings-engine/scan-dispatch', {
        method: 'POST',
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Scan failed' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? `اكتمل فحص (${formatNumberEn(res.data.scannedCount)}) طالب: رُصد (${formatNumberEn(res.data.atRiskDetected)}) حالة خطر، وأُرسل (${formatNumberEn(res.data.alertsDispatched)}) تنبيه جديد (تخطي ${formatNumberEn(res.data.skippedDuplicates)} مكرر).`
          : `Scanned ${formatNumberEn(res.data.scannedCount)} students: ${formatNumberEn(res.data.atRiskDetected)} at risk, ${formatNumberEn(res.data.alertsDispatched)} alerts dispatched (${formatNumberEn(res.data.skippedDuplicates)} duplicates skipped).`,
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setScanning(false);
    }
  };

  const handleBatchAdvise = async () => {
    setFeedback(null);
    setSendingBatchAdvice(true);
    try {
      const res = await apiFetch<{ sentCount: number; skippedCount: number }>(
        '/api/v1/grad-studies/warnings-engine/advise-batch',
        {
          method: 'POST',
          body: JSON.stringify({ onlyHighAndCritical: false }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || (isAr ? 'تعذر إرسال النصح الجماعي.' : 'Batch advising failed.') });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? res.data.sentCount > 0
            ? `تم إرسال خطط نصح وإرشاد مخصصة إلى (${formatNumberEn(res.data.sentCount)}) طالب متعثر (تم تخطي ${formatNumberEn(res.data.skippedCount)} تم إرشادهم مؤخراً).`
            : 'جميع الطلبة المتعثرين في نطاقك تلقوا إرشاداً أكاديمياً خلال آخر 14 يوماً.'
          : res.data.sentCount > 0
            ? `Tailored advising guidance sent to ${formatNumberEn(res.data.sentCount)} struggling student(s) (${formatNumberEn(res.data.skippedCount)} recently advised skipped).`
            : 'All at-risk students in your scope were advised within the last 14 days.',
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setSendingBatchAdvice(false);
    }
  };

  const handleOpenExecSummary = async () => {
    setFeedback(null);
    setLoadingExecSummary(true);
    try {
      const res = await apiFetch<ExecutiveKpiSummaryResponse>(
        '/api/v1/grad-studies/executive-kpi-summary'
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحميل الملخص التنفيذي.' : 'Failed to load executive summary.'),
        });
        return;
      }
      setExecSummary(res.data);
    } finally {
      setLoadingExecSummary(false);
    }
  };

  const handleEscalateOverdue = async () => {
    setFeedback(null);
    setEscalatingOverdue(true);
    try {
      const res = await apiFetch<{ escalatedCount: number }>(
        '/api/v1/grad-studies/warnings-engine/escalate-overdue',
        { method: 'POST' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تصعيد الخطط المتأخرة.' : 'Failed to escalate overdue plans.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تصعيد (${formatNumberEn(res.data.escalatedCount)}) خطة إرشاد متأخرة وإرسال إشعارات المتابعة.`
          : `Escalated ${formatNumberEn(res.data.escalatedCount)} overdue advising plan(s) and dispatched notices.`,
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setEscalatingOverdue(false);
    }
  };

  const handleConfirmResolve = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveTarget) return;
    setFeedback(null);
    setResolvingPlan(true);
    try {
      const res = await apiFetch<{ id: string; status: string }>(
        `/api/v1/grad-studies/advising-plans/${encodeURIComponent(resolveTarget.id)}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ resolutionNote: resolveNote.trim() || undefined }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر إغلاق خطة النصح.' : 'Failed to resolve advising plan.'),
        });
        return;
      }
      setResolveTarget(null);
      setResolveNote('');
      setFeedback({
        type: 'ok',
        text: isAr ? 'تم إغلاق خطة التحسين الأكاديمي بنجاح وتحديث سجل المتابعة.' : 'Advising plan marked as resolved.',
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setResolvingPlan(false);
    }
  };

  const handleSubmitRespondRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!respondReqTarget) return;
    setFeedback(null);
    setSubmittingRespond(true);
    try {
      const res = await apiFetch<{ id: string; status: string }>(
        `/api/v1/grad-studies/advising-meeting-requests/${encodeURIComponent(respondReqTarget.id)}/respond`,
        {
          method: 'POST',
          body: JSON.stringify({
            status: respondStatus,
            scheduledFor: respondStatus === 'SCHEDULED' && respondDate ? respondDate : undefined,
            advisorNotes: respondNotes.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحديث طلب الاجتماع.' : 'Failed to respond to meeting request.'),
        });
        return;
      }
      setRespondReqTarget(null);
      setRespondDate('');
      setRespondNotes('');
      setFeedback({
        type: 'ok',
        text:
          respondStatus === 'SCHEDULED'
            ? isAr ? 'تم تحديد موعد الاجتماع العاجل وإشعار الطالب.' : 'Urgent meeting scheduled and student notified.'
            : isAr ? 'تم إغلاق طلب الاجتماع وإشعار الطالب.' : 'Urgent meeting request closed and student notified.',
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setSubmittingRespond(false);
    }
  };

  const openManageModal = (item: StudentRiskAssessment, mode: 'ISSUE' | 'WAIVE') => {
    setFeedback(null);
    setModalStudent(item);
    setModalMode(mode);
    setDecreeRef('');
    setAutoDismissOnMax(false);
    setReason(
      mode === 'ISSUE'
        ? item.triggers.map((t) => (isAr ? t.titleAr : t.titleEn)).join(' · ') ||
            (isAr ? 'إنذار أكاديمي لتدني الأداء الفصلي' : 'Academic warning for low performance')
        : isAr
          ? 'رفع إنذار بقرار مجلس الدراسات العليا لتحسن الأداء'
          : 'Warning waived by Graduate Studies Council resolution'
    );
  };

  const handleSubmitModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!modalStudent) return;
    setFeedback(null);
    setSubmittingAction(true);
    try {
      const endpoint =
        modalMode === 'ISSUE'
          ? '/api/v1/grad-studies/warnings-engine/issue'
          : '/api/v1/grad-studies/warnings-engine/waive';
      const res = await apiFetch<{
        registrationNo: string;
        academicWarningsCount: number;
        dismissedAcademically?: boolean;
      }>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          studentId: modalStudent.studentId,
          decreeRef: decreeRef.trim(),
          reason: reason.trim(),
          ...(modalMode === 'ISSUE' ? { autoDismissOnMax } : {}),
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Operation failed' });
        return;
      }
      setModalStudent(null);
      setFeedback({
        type: 'ok',
        text:
          modalMode === 'ISSUE'
            ? res.data.dismissedAcademically
              ? isAr
                ? `تم تسجيل الإنذار النهائي وتنفيذ الفصل الأكاديمي للطالب (${res.data.registrationNo}) عند رصيد (${res.data.academicWarningsCount}).`
                : `Final warning issued & student (${res.data.registrationNo}) academically dismissed at ${res.data.academicWarningsCount} warnings.`
              : isAr
                ? `تم إصدار الإنذار الأكاديمي وإشعار الطالب (${res.data.registrationNo}) — الرصيد الآن (${res.data.academicWarningsCount}).`
                : `Academic warning issued & student (${res.data.registrationNo}) notified (count: ${res.data.academicWarningsCount}).`
            : isAr
              ? `تم رفع إنذار واحد عن الطالب (${res.data.registrationNo}) — الرصيد الحالي (${res.data.academicWarningsCount}).`
              : `Waived 1 warning for (${res.data.registrationNo}) — remaining count: ${res.data.academicWarningsCount}.`,
      });
      await loadWorkspace();
      onDataChanged();
    } finally {
      setSubmittingAction(false);
    }
  };

  const actionRoles: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
  ];

  const adviseRoles: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
    RoleCode.COURSE_INSTRUCTOR,
  ];

  const severityBadge = (sev: WarningRiskSeverity) => {
    if (sev === 'CRITICAL') return 'border-red-300 bg-red-50 text-red-900';
    if (sev === 'HIGH') return 'border-amber-300 bg-amber-50 text-amber-900';
    if (sev === 'MODERATE') return 'border-sky-300 bg-sky-50 text-sky-900';
    return 'border-emerald-300 bg-emerald-50 text-emerald-900';
  };

  const severityLabel = (sev: WarningRiskSeverity) => {
    if (sev === 'CRITICAL') return isAr ? 'حرج (Critical)' : 'Critical';
    if (sev === 'HIGH') return isAr ? 'مرتفع (High)' : 'High';
    if (sev === 'MODERATE') return isAr ? 'مبكر (Moderate)' : 'Moderate';
    return isAr ? 'منتظم (Clear)' : 'Clear';
  };

  const planStatusBadge = (status: AdvisingPlanRecord['status']) => {
    if (status === 'ESCALATED') return 'border-red-300 bg-red-50 text-red-900';
    if (status === 'ACKNOWLEDGED') return 'border-emerald-300 bg-emerald-50 text-emerald-900';
    if (status === 'RESOLVED') return 'border-slate-300 bg-slate-100 text-slate-700';
    return 'border-amber-300 bg-amber-50 text-amber-900';
  };

  const planStatusLabel = (status: AdvisingPlanRecord['status']) => {
    if (status === 'ESCALATED') return isAr ? 'مُصعّدة' : 'Escalated';
    if (status === 'ACKNOWLEDGED') return isAr ? 'أقرّها الطالب' : 'Acknowledged';
    if (status === 'RESOLVED') return isAr ? 'منجزة' : 'Resolved';
    return isAr ? 'بانتظار الرد' : 'Open';
  };

  const modeLabel = (mode: 'IN_PERSON' | 'ONLINE' | 'HYBRID') => {
    if (mode === 'ONLINE') return isAr ? 'عن بُعد' : 'Online';
    if (mode === 'HYBRID') return isAr ? 'مدمج' : 'Hybrid';
    return isAr ? 'حضوري' : 'In Person';
  };

  const followUpBadgeCount =
    (workspace?.summary.overdueFollowUpCount ?? 0) +
    (workspace?.summary.pendingMeetingRequestsCount ?? 0);

  return (
    <div className="space-y-6">
      {/* Header & Regulatory Triggers Strip */}
      <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-0.5">
            <h2 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
              <AlertTriangle aria-hidden="true" className="w-5 h-5 text-amber-700 shrink-0" />
              <span>
                {isAr
                  ? 'محرك الإنذارات والنصح والإرشاد للطلبة المتعثرين'
                  : 'Academic Warnings & Struggling-Student Advising'}
              </span>
            </h2>
            <p className="text-xs text-slate-600">
              {isAr
                ? 'رصد لحظي لمخاطر التعثر مع تقديم توصيات وخطط نصح وإرشاد أكاديمي داعم للطلاب قبل إصدار الإنذارات الرسمية.'
                : 'Real-time risk detection paired with supportive, regulation-grounded academic advising plans before formal warnings.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={loadWorkspace}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isAr ? 'تحديث الفحص' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={handleOpenExecSummary}
              disabled={loadingExecSummary}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Printer aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>
                {loadingExecSummary
                  ? isAr ? 'جاري التجهيز...' : 'Loading...'
                  : isAr ? 'ملخص تنفيذي PDF' : 'Executive KPI PDF'}
              </span>
            </button>

            {(workspace?.summary.overdueFollowUpCount ?? 0) > 0 && (
              <PermissionGate allowedRoles={actionRoles}>
                <button
                  type="button"
                  disabled={escalatingOverdue}
                  onClick={handleEscalateOverdue}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 hover:bg-red-100 px-3 py-2 text-xs font-semibold text-red-900 disabled:opacity-50 whitespace-nowrap"
                >
                  <ArrowUpRight aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {escalatingOverdue
                      ? isAr ? 'جاري التصعيد...' : 'Escalating...'
                      : isAr
                        ? `تصعيد المتأخرة (${formatNumberEn(workspace?.summary.overdueFollowUpCount ?? 0)})`
                        : `Escalate Overdue (${formatNumberEn(workspace?.summary.overdueFollowUpCount ?? 0)})`}
                  </span>
                </button>
              </PermissionGate>
            )}

            <PermissionGate allowedRoles={actionRoles}>
              <button
                type="button"
                disabled={sendingBatchAdvice || (workspace?.summary.unadvisedAtRiskCount ?? 0) === 0}
                onClick={handleBatchAdvise}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-800 hover:bg-emerald-900 px-3.5 py-2 text-xs font-semibold text-white disabled:opacity-50 whitespace-nowrap"
              >
                <Send aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {sendingBatchAdvice
                    ? isAr ? 'جاري الإرسال...' : 'Sending...'
                    : isAr
                      ? `نصح مخصص للمتعثرين (${formatNumberEn(workspace?.summary.unadvisedAtRiskCount ?? 0)})`
                      : `Advise Unadvised (${formatNumberEn(workspace?.summary.unadvisedAtRiskCount ?? 0)})`}
                </span>
              </button>
            </PermissionGate>

            <PermissionGate allowedRoles={actionRoles} requiredPermission="LIFECYCLE_TRANSITION">
              <button
                type="button"
                disabled={scanning}
                onClick={handleRunScanDispatch}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                <Play aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {scanning
                    ? isAr ? 'جاري الفحص...' : 'Scanning...'
                    : isAr ? 'تشغيل الفحص وإرسال التنبيهات' : 'Run Auto-Scan & Dispatch Alerts'}
                </span>
              </button>
            </PermissionGate>
          </div>
        </div>

        <div className="border-t border-slate-200 pt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-mono tabular-nums text-slate-700">
          <span>
            {isAr
              ? `حد المعدل التراكمي: ≥ ${workspace?.rules.minGraduationGpa ?? 70}%`
              : `Min GPA: ≥ ${workspace?.rules.minGraduationGpa ?? 70}%`}
          </span>
          <span className="text-slate-300">|</span>
          <span>
            {isAr
              ? `عتبة الغياب المبكر / الحرمان: ${workspace?.rules.absenceWarningPct ?? 15}% / ${workspace?.rules.maxAbsencePct ?? 25}%`
              : `Absence Alert / Bar: ${workspace?.rules.absenceWarningPct ?? 15}% / ${workspace?.rules.maxAbsencePct ?? 25}%`}
          </span>
          <span className="text-slate-300">|</span>
          <span>
            {isAr
              ? `سقف العبء الفصلي: ≤ ${workspace?.rules.maxTermCreditsLoad ?? 12} وحدة`
              : `Max Term Load: ≤ ${workspace?.rules.maxTermCreditsLoad ?? 12} cr`}
          </span>
          <span className="text-slate-300">|</span>
          <span className="text-red-800 font-semibold">
            {isAr
              ? `سقف الفصل الأكاديمي: ${workspace?.rules.maxAcademicWarnings ?? 3} إنذارات`
              : `Academic Dismissal Ceiling: ${workspace?.rules.maxAcademicWarnings ?? 3} warnings`}
          </span>
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-slate-600 hover:text-slate-900"
            aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss'}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 5 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-600">
            {isAr ? 'الطلبة في دائرة الخطر' : 'At-Risk Students'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {workspace?.summary.atRiskCount ?? 0} / {workspace?.summary.totalEvaluated ?? 0}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-600">
            {isAr
              ? `حرج: ${workspace?.summary.criticalCount ?? 0} · مرتفع: ${workspace?.summary.highCount ?? 0} · مبكر: ${workspace?.summary.moderateCount ?? 0}`
              : `Crit: ${workspace?.summary.criticalCount ?? 0} · High: ${workspace?.summary.highCount ?? 0} · Mod: ${workspace?.summary.moderateCount ?? 0}`}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSeverityFilter('NEEDS_ADVICE')}
          className={`text-start rounded-lg border p-4 transition-colors ${
            (workspace?.summary.unadvisedAtRiskCount ?? 0) > 0
              ? 'border-emerald-300 bg-emerald-50/70 hover:bg-emerald-50'
              : 'border-slate-200 bg-white hover:bg-slate-50'
          }`}
        >
          <div className="text-xs text-emerald-900 font-medium flex items-center gap-1.5">
            <Compass className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>{isAr ? 'متعثرون بانتظار نصح' : 'Need Advising'}</span>
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-900">
            {workspace?.summary.unadvisedAtRiskCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-emerald-800/80">
            {isAr
              ? `تم إرشادهم (14 يوم): ${workspace?.summary.advisedRecentlyCount ?? 0}`
              : `Advised (14d): ${workspace?.summary.advisedRecentlyCount ?? 0}`}
          </div>
        </button>

        <div
          className={`rounded-lg border p-4 ${
            (workspace?.summary.ceilingReachedCount ?? 0) > 0
              ? 'border-red-300 bg-red-50/70'
              : 'border-slate-200 bg-white'
          }`}
        >
          <div className="text-xs text-slate-700">
            {isAr ? 'استنفدوا سقف الفصل (3/3)' : 'At Dismissal Ceiling'}
          </div>
          <div
            className={`mt-1 text-2xl font-semibold font-mono tabular-nums ${
              (workspace?.summary.ceilingReachedCount ?? 0) > 0 ? 'text-red-800' : 'text-emerald-800'
            }`}
          >
            {workspace?.summary.ceilingReachedCount ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {isAr ? 'يستوجب قرار فصل أو استثناء' : 'Requires dismissal or council waiver'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-600">
            {isAr ? 'إجمالي الإنذارات النشطة' : 'Total Active Warnings'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-amber-800">
            {workspace?.summary.totalActiveWarnings ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {isAr ? 'إنذارات مسجلة بسجلات الطلبة النشطين' : 'Accumulated across active cohorts'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-600">
            {isAr ? 'الإرشادات والتنبيهات المرسلة' : 'Dispatched Advice & Alerts'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {workspace?.summary.dispatchedAlertsLast30d ?? 0}
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {isAr ? 'عبر البوابة والبريد الإلكتروني' : 'Via Portal Inbox & SMTP'}
          </div>
        </div>
      </div>

      {/* Tab Switcher: Risk Matrix vs Follow-Up Plans & Urgent Requests */}
      <div
        role="tablist"
        aria-label={isAr ? 'أقسام محرك الإنذارات والمتابعة' : 'Warnings and follow-up tabs'}
        className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2"
      >
        <button
          type="button"
          role="tab"
          aria-selected={consoleTab === 'risks'}
          onClick={() => setConsoleTab('risks')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            consoleTab === 'risks'
              ? 'bg-emerald-800 text-white'
              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <AlertTriangle aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          <span>{isAr ? 'مصفوفة المخاطر والنصح' : 'Risk Matrix & Advising'}</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={consoleTab === 'followups'}
          onClick={() => setConsoleTab('followups')}
          className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold transition-colors ${
            consoleTab === 'followups'
              ? 'bg-emerald-800 text-white'
              : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
          }`}
        >
          <MessageSquareText aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
          <span>{isAr ? 'خطط المتابعة والطلبات العاجلة' : 'Follow-Up Plans & Urgent Requests'}</span>
          {followUpBadgeCount > 0 && (
            <span
              className={`font-mono tabular-nums text-[11px] ${
                consoleTab === 'followups' ? 'text-emerald-100' : 'text-red-700'
              }`}
            >
              ({followUpBadgeCount})
            </span>
          )}
        </button>
      </div>

      {consoleTab === 'followups' && (
        <div className="space-y-6">
          {/* Closed-Loop Advising Plans Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <Compass aria-hidden="true" className="w-4 h-4 text-emerald-800" />
                <span>
                  {isAr
                    ? `خطط النصح والتحسين الأكاديمي (${workspace?.advisingPlans?.length ?? 0})`
                    : `Academic Recovery & Advising Plans (${workspace?.advisingPlans?.length ?? 0})`}
                </span>
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-600 flex flex-wrap items-center gap-3">
                <span>
                  {isAr ? `مفتوحة: ${workspace?.summary.openPlansCount ?? 0}` : `Open: ${workspace?.summary.openPlansCount ?? 0}`}
                </span>
                <span className="text-emerald-800">
                  {isAr ? `أقرّها الطالب: ${workspace?.summary.acknowledgedPlansCount ?? 0}` : `Ack: ${workspace?.summary.acknowledgedPlansCount ?? 0}`}
                </span>
                <span className={(workspace?.summary.escalatedPlansCount ?? 0) > 0 ? 'text-red-800 font-semibold' : ''}>
                  {isAr ? `مُصعّدة: ${workspace?.summary.escalatedPlansCount ?? 0}` : `Escalated: ${workspace?.summary.escalatedPlansCount ?? 0}`}
                </span>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب والمستشار' : 'Student & Advisor'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center font-mono">{isAr ? 'موعد المتابعة' : 'Follow-Up Due'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'إقرار ورد الطالب' : 'Student Reply'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {!workspace?.advisingPlans || workspace.advisingPlans.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-600">
                        {isAr ? 'لا توجد خطط نصح وإرشاد مسجلة حتى الآن.' : 'No advising plans recorded yet.'}
                      </td>
                    </tr>
                  ) : (
                    workspace.advisingPlans.map((plan) => (
                      <tr key={plan.id} className={`hover:bg-slate-50/70 align-top ${plan.isOverdue ? 'bg-red-50/30' : ''}`}>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {isAr ? plan.studentNameAr : plan.studentNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">
                            {plan.registrationNo} · {isAr ? plan.programNameAr : plan.programNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {isAr ? `المرشد: ${plan.advisorNameAr}` : `Advisor: ${plan.advisorNameEn}`} · {modeLabel(plan.deliveryMode)}
                          </div>
                        </td>

                        <td className="py-3 px-4 text-center">
                          <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${planStatusBadge(plan.status)}`}>
                            {planStatusLabel(plan.status)}
                          </span>
                          {plan.isOverdue && plan.status !== 'RESOLVED' && (
                            <div className="mt-1 text-[10px] font-semibold text-red-700">
                              {isAr ? 'تجاوزت الموعد' : 'Overdue'}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4 text-center font-mono text-[11px] tabular-nums">
                          <span className={plan.isOverdue ? 'font-bold text-red-700' : 'text-slate-700'}>
                            {plan.followUpDueDate}
                          </span>
                        </td>

                        <td className="py-3 px-4 max-w-xs">
                          {plan.studentAcknowledgedAt ? (
                            <div className="space-y-1">
                              <div className="text-[11px] font-medium text-emerald-800">
                                {isAr ? 'تم الإقرار:' : 'Acknowledged:'} {plan.studentAcknowledgedAt.slice(0, 10)}
                              </div>
                              {plan.studentReply && (
                                <p className="text-[11px] text-slate-700 rounded border border-slate-200 bg-slate-50 px-2 py-1 whitespace-pre-line">
                                  {plan.studentReply}
                                </p>
                              )}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-500">
                              {isAr ? 'بانتظار إقرار الطالب...' : 'Waiting for student...'}
                            </span>
                          )}
                          {plan.resolutionNote && (
                            <div className="mt-1 text-[11px] text-slate-600">
                              <span className="font-semibold">{isAr ? 'ملاحظة الإغلاق:' : 'Resolution:'}</span> {plan.resolutionNote}
                            </div>
                          )}
                        </td>

                        <td className="py-3 px-4">
                          <div className="flex flex-col gap-1.5 items-start">
                            <button
                              type="button"
                              onClick={() => setPrintPlan(plan)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <Printer aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'طباعة A4' : 'Print A4'}</span>
                            </button>

                            {plan.status !== 'RESOLVED' && (
                              <PermissionGate allowedRoles={adviseRoles}>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setResolveTarget(plan);
                                    setResolveNote('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                                >
                                  <CheckCircle2 aria-hidden="true" className="w-3 h-3 shrink-0" />
                                  <span>{isAr ? 'إغلاق / منجز' : 'Mark Resolved'}</span>
                                </button>
                              </PermissionGate>
                            )}

                            <button
                              type="button"
                              onClick={() => onOpenStudentProfile(plan.studentId)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              <UserCheck aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'ملف الطالب' : 'Profile'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Urgent Advising Meeting Requests Queue */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                <CalendarCheck2 aria-hidden="true" className="w-4 h-4 text-amber-700" />
                <span>
                  {isAr
                    ? `طلبات الاجتماعات الإرشادية العاجلة (${workspace?.urgentMeetingRequests?.length ?? 0})`
                    : `Urgent Advising Meeting Requests (${workspace?.urgentMeetingRequests?.length ?? 0})`}
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-amber-800">
                {isAr
                  ? `قيد الانتظار: ${workspace?.summary.pendingMeetingRequestsCount ?? 0}`
                  : `Pending: ${workspace?.summary.pendingMeetingRequestsCount ?? 0}`}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الوسيلة' : 'Mode'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'السبب / التفاصيل' : 'Reason'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الحالة والموعد' : 'Status & Schedule'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {!workspace?.urgentMeetingRequests || workspace.urgentMeetingRequests.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-600">
                        {isAr ? 'لا توجد طلبات اجتماعات عاجلة حالياً.' : 'No urgent meeting requests right now.'}
                      </td>
                    </tr>
                  ) : (
                    workspace.urgentMeetingRequests.map((reqItem) => (
                      <tr key={reqItem.id} className="hover:bg-slate-50/70 align-top">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {isAr ? reqItem.studentNameAr : reqItem.studentNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">
                            {reqItem.registrationNo} · {isAr ? reqItem.programNameAr : reqItem.programNameEn}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-center text-slate-700">
                          {modeLabel(reqItem.preferredMode)}
                        </td>
                        <td className="py-3 px-4 max-w-sm text-slate-700 whitespace-pre-line">
                          {reqItem.reasonText}
                          {reqItem.advisorNotes && (
                            <div className="mt-1 text-[11px] text-slate-500">
                              <span className="font-semibold">{isAr ? 'رد المرشد:' : 'Advisor note:'}</span> {reqItem.advisorNotes}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-center">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              reqItem.status === 'PENDING'
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : reqItem.status === 'SCHEDULED'
                                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                  : 'border-slate-300 bg-slate-100 text-slate-700'
                            }`}
                          >
                            {reqItem.status === 'PENDING'
                              ? isAr ? 'قيد الانتظار' : 'Pending'
                              : reqItem.status === 'SCHEDULED'
                                ? isAr ? 'مجدول' : 'Scheduled'
                                : isAr ? 'مغلق' : 'Closed'}
                          </span>
                          {reqItem.scheduledFor && (
                            <div className="mt-1 font-mono text-[11px] text-emerald-800">
                              {reqItem.scheduledFor}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <PermissionGate allowedRoles={adviseRoles}>
                            <button
                              type="button"
                              onClick={() => {
                                setRespondReqTarget(reqItem);
                                setRespondStatus(reqItem.status === 'CLOSED' ? 'CLOSED' : 'SCHEDULED');
                                setRespondDate(reqItem.scheduledFor || '');
                                setRespondNotes(reqItem.advisorNotes || '');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                            >
                              <CalendarCheck2 aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'تحديد موعد / رد' : 'Schedule / Respond'}</span>
                            </button>
                          </PermissionGate>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Risk Evaluation Registry Table */}
      <div className={consoleTab === 'risks' ? 'rounded-lg border border-slate-200 bg-white overflow-hidden' : 'hidden'}>
        <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
            {isAr
              ? `مصفوفة تقييم المخاطر والإنذارات (${workspace?.assessments.length ?? 0})`
              : `Student Risk & Warnings Matrix (${workspace?.assessments.length ?? 0})`}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-56">
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isAr ? 'بحث برقم القيد أو الاسم...' : 'Search reg no or name...'}
                aria-label={isAr ? 'بحث في محرك الإنذارات' : 'Search warnings engine'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3 h-3" />
                </button>
              )}
            </div>

            <SearchableSelect
              value={severityFilter}
              onChange={(v) => setSeverityFilter((v || 'AT_RISK') as 'ALL' | 'AT_RISK' | 'NEEDS_ADVICE' | WarningRiskSeverity)}
              clearable
              clearValue="AT_RISK"
              ariaLabel={isAr ? 'تصفية حسب الخطورة' : 'Filter by severity'}
              className="w-52"
              options={[
                { value: 'AT_RISK', label: isAr ? 'الطلبة المعرضون للخطر فقط' : 'At-Risk Only' },
                { value: 'NEEDS_ADVICE', label: isAr ? 'متعثرون بانتظار نصح (14 يوم)' : 'Need Advising (14d)' },
                { value: 'ALL', label: isAr ? 'جميع الطلبة النشطين' : 'All Active Students' },
                { value: 'CRITICAL', label: isAr ? 'حرج (Critical)' : 'Critical Only' },
                { value: 'HIGH', label: isAr ? 'مرتفع (High)' : 'High Only' },
                { value: 'MODERATE', label: isAr ? 'مبكر (Moderate)' : 'Moderate Only' },
                { value: 'CLEAR', label: isAr ? 'منتظم (Clear)' : 'Clear Only' },
              ]}
            />

            <SearchableSelect
              value={triggerFilter}
              onChange={(v) => setTriggerFilter((v || 'ALL') as 'ALL' | WarningTriggerCode)}
              clearable
              clearValue="ALL"
              ariaLabel={isAr ? 'تصفية حسب السبب اللائحي' : 'Filter by trigger'}
              className="w-52"
              options={[
                { value: 'ALL', label: isAr ? 'كل مسببات الإنذار' : 'All Warning Triggers' },
                { value: 'GPA_BELOW_THRESHOLD', label: isAr ? 'تدني المعدل التراكمي' : 'GPA Below Threshold' },
                { value: 'EXAM_BARRED_ABSENCE', label: isAr ? 'حرمان من الامتحان (غياب)' : 'Exam Barred (Absence)' },
                { value: 'ABSENCE_EARLY_WARNING', label: isAr ? 'تنبيه غياب مبكر' : 'Absence Early Alert' },
                { value: 'ACADEMIC_LOAD_OVERLOAD', label: isAr ? 'تجاوز العبء الفصلي' : 'Credit Load Overload' },
                { value: 'WARNING_COUNT_CRITICAL', label: isAr ? 'سقف الإنذارات / الفصل' : 'Warning Ceiling' },
                { value: 'SUSPENSION_OR_INTERRUPTION_LIMIT', label: isAr ? 'حد الإيقاف / الانقطاع' : 'Suspension / Interruption Limit' },
                { value: 'MASTERS_MIDTERM_EVAL_FAILED', label: isAr ? 'رسوب تقييم منتصف المدة (ماجستير)' : "Master's Mid-Term Eval Failed" },
                { value: 'MASTERS_MIDTERM_EVAL_PENDING', label: isAr ? 'تقييم منتصف المدة معلق (ماجستير)' : "Master's Mid-Term Eval Pending" },
                { value: 'RESEARCH_STAGNATION_RISK', label: isAr ? 'ركود بحثي / تأخر الإرشاد والتقارير' : 'Research Stagnation / Stale Progress' },
                { value: 'OVERDUE_FINANCIAL_BALANCE', label: isAr ? 'ذمم مالية متأخرة / حجز مالي' : 'Overdue Tuition / Financial Hold' },
              ]}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب والحالة' : 'Student & Lifecycle'}</th>
                <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الخطورة' : 'Severity'}</th>
                <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'المعدل / الإنذارات' : 'GPA / Warnings'}</th>
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المؤشرات والمسببات اللائحية' : 'Detected Decree 501 Triggers'}</th>
                <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراء والتنفيذ' : 'Enforcement'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!workspace || workspace.assessments.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-600">
                    {isAr
                      ? 'لا توجد حالات مطابقة للتصفية الحالية.'
                      : 'No student risk assessments match the active filter.'}
                  </td>
                </tr>
              ) : (
                workspace.assessments.map((item) => (
                  <tr key={item.studentId} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900">
                        {isAr ? item.fullNameAr : item.fullNameEn}
                      </div>
                      <div className="font-mono text-[11px] text-slate-600">
                        {item.registrationNo} · {isAr ? item.programNameAr : item.programNameEn}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {isAr ? LIFECYCLE_LABELS[item.currentState]?.ar : LIFECYCLE_LABELS[item.currentState]?.en}
                      </div>
                    </td>

                    <td className="py-3 px-4 text-center">
                      <span
                        className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${severityBadge(item.severity)}`}
                      >
                        {severityLabel(item.severity)}
                      </span>
                    </td>

                    <td className="py-3 px-4 text-center font-mono tabular-nums space-y-1">
                      <div
                        className={
                          item.earnedCredits > 0 && item.cumulativeGpa < item.minGraduationGpa
                            ? 'font-bold text-red-700'
                            : 'font-semibold text-slate-900'
                        }
                      >
                        {item.cumulativeGpa.toFixed(2)}%
                        <span className="text-[10px] text-slate-500 font-normal ms-1">
                          / {item.minGraduationGpa}%
                        </span>
                      </div>
                      <div
                        className={`text-[11px] font-semibold ${
                          item.academicWarningsCount >= item.maxAcademicWarnings
                            ? 'text-red-800'
                            : item.academicWarningsCount >= item.maxAcademicWarnings - 1
                              ? 'text-amber-800'
                              : 'text-slate-700'
                        }`}
                      >
                        {item.academicWarningsCount} / {item.maxAcademicWarnings}{' '}
                        {isAr ? 'إنذارات' : 'warn'}
                      </div>
                      {item.severity !== 'CLEAR' && (
                        <div className="text-[10px] font-sans">
                          {item.lastAdviceSentAt ? (
                            <span className="text-emerald-700 font-medium">
                              {isAr
                                ? `نُصح: ${item.lastAdviceSentAt.slice(0, 10)}`
                                : `Advised: ${item.lastAdviceSentAt.slice(0, 10)}`}
                            </span>
                          ) : item.lastAdvisingDate ? (
                            <span className="text-emerald-700 font-medium">
                              {isAr
                                ? `جلسة: ${item.lastAdvisingDate}`
                                : `Session: ${item.lastAdvisingDate}`}
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium">
                              {isAr ? 'بانتظار نصح' : 'No advice yet'}
                            </span>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      {item.triggers.length === 0 ? (
                        <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                          <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'لا توجد مؤشرات تعثر نشطة' : 'No active risk triggers'}</span>
                        </span>
                      ) : (
                        <ul className="space-y-1.5">
                          {item.triggers.map((tr) => (
                            <li
                              key={tr.code}
                              className="rounded border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-semibold text-slate-900">
                                  {isAr ? tr.titleAr : tr.titleEn}
                                </span>
                                <span className="font-mono text-[11px] text-slate-700">
                                  {tr.metricValue} ({tr.thresholdValue})
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 mt-0.5">
                                {isAr ? tr.detailAr : tr.detailEn}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>

                    <td className="py-3 px-4">
                      <div className="flex flex-col gap-1.5 items-start">
                        <PermissionGate allowedRoles={adviseRoles}>
                          <button
                            type="button"
                            onClick={() => setAdvisingStudent(item)}
                            className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                          >
                            <Compass aria-hidden="true" className="w-3 h-3 shrink-0" />
                            <span>{isAr ? 'تقديم نصح وإرشاد' : 'Send Advice'}</span>
                          </button>
                        </PermissionGate>

                        <PermissionGate
                          allowedRoles={actionRoles}
                          requiredPermission="LIFECYCLE_TRANSITION"
                        >
                          <button
                            type="button"
                            onClick={() => openManageModal(item, 'ISSUE')}
                            className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-800 hover:bg-red-100 whitespace-nowrap"
                          >
                            <ShieldAlert aria-hidden="true" className="w-3 h-3 shrink-0" />
                            <span>{isAr ? 'توجيه إنذار رسمي' : 'Issue Warning'}</span>
                          </button>

                          {item.academicWarningsCount > 0 && (
                            <button
                              type="button"
                              onClick={() => openManageModal(item, 'WAIVE')}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                            >
                              <RotateCcw aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'رفع إنذار بقرار' : 'Waive Warning'}</span>
                            </button>
                          )}
                        </PermissionGate>

                        <button
                          type="button"
                          onClick={() => onOpenStudentProfile(item.studentId)}
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <UserCheck aria-hidden="true" className="w-3 h-3 shrink-0" />
                          <span>{isAr ? 'ملف الطالب' : 'Profile'}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Recent Engine Alerts & Warnings Dispatch Log */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <BellRing aria-hidden="true" className="w-4 h-4 text-emerald-800" />
            <span>
              {isAr
                ? 'سجل الإشعارات والإنذارات الصادرة عبر المحرك'
                : 'Recent Warnings & Early Alerts Dispatch Log'}
            </span>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-slate-600">
            {workspace?.recentDispatches.length ?? 0} {isAr ? 'سجل' : 'events'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                <th scope="col" className="py-2 px-4 text-start">{isAr ? 'نوع التنبيه' : 'Event'}</th>
                <th scope="col" className="py-2 px-4 text-start">{isAr ? 'نص الإنذار / التنبيه' : 'Preview'}</th>
                <th scope="col" className="py-2 px-4 text-start font-mono">{isAr ? 'التاريخ' : 'Timestamp'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {!workspace || workspace.recentDispatches.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-slate-600">
                    {isAr ? 'لا توجد تنبيهات مسجلة حتى الآن.' : 'No warning dispatches recorded yet.'}
                  </td>
                </tr>
              ) : (
                workspace.recentDispatches.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4">
                      <div className="font-medium text-slate-900">
                        {isAr ? d.studentNameAr || '—' : d.studentNameEn || '—'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">{d.registrationNo || '—'}</div>
                    </td>
                    <td className="py-2 px-4 font-semibold">
                      {d.eventType === 'ACADEMIC_ADVISING' ? (
                        <span className="inline-flex items-center gap-1 text-emerald-800">
                          <Compass className="w-3 h-3 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'نصح وإرشاد أكاديمي' : 'Academic Advising'}</span>
                        </span>
                      ) : (
                        <span className="font-mono text-slate-800">{d.eventType}</span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-slate-700 max-w-lg whitespace-pre-line line-clamp-3">{d.messagePreview}</td>
                    <td className="py-2 px-4 font-mono text-[11px] tabular-nums text-slate-500">
                      {formatDateTimeEn(d.createdAt)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal: Issue or Waive Official Academic Warning */}
      {modalStudent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="warning-action-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleSubmitModal}
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <h3 id="warning-action-modal-title" className="text-sm font-semibold text-slate-900">
                {modalMode === 'ISSUE'
                  ? isAr
                    ? `توجيه إنذار أكاديمي رسمي (${modalStudent.academicWarningsCount + 1}/${modalStudent.maxAcademicWarnings})`
                    : `Issue Official Academic Warning (${modalStudent.academicWarningsCount + 1}/${modalStudent.maxAcademicWarnings})`
                  : isAr
                    ? `رفع إنذار أكاديمي (${modalStudent.academicWarningsCount} ← ${Math.max(0, modalStudent.academicWarningsCount - 1)})`
                    : `Waive Academic Warning (${modalStudent.academicWarningsCount} → ${Math.max(0, modalStudent.academicWarningsCount - 1)})`}
              </h3>
              <button
                type="button"
                onClick={() => setModalStudent(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="font-semibold text-slate-900">
                  {isAr ? modalStudent.fullNameAr : modalStudent.fullNameEn}
                </div>
                <div className="font-mono text-[11px] text-slate-600">
                  {modalStudent.registrationNo} · {isAr ? modalStudent.programNameAr : modalStudent.programNameEn}
                </div>
              </div>

              <div>
                <label htmlFor="warning-decree-ref-input" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم القرار / المحضر الإداري' : 'Official Decree / Minutes Reference'}
                </label>
                <input
                  id="warning-decree-ref-input"
                  type="text"
                  required
                  minLength={3}
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  placeholder="DEC-501-WARN-2026-01"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label htmlFor="warning-reason-textarea" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'السبب اللائحي التفصيلي' : 'Regulatory Justification'}
                </label>
                <textarea
                  id="warning-reason-textarea"
                  rows={3}
                  required
                  minLength={5}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              {modalMode === 'ISSUE' &&
                modalStudent.academicWarningsCount + 1 >= modalStudent.maxAcademicWarnings && (
                  <label className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 p-3 text-red-900 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoDismissOnMax}
                      onChange={(e) => setAutoDismissOnMax(e.target.checked)}
                      className="mt-0.5 rounded border-red-400"
                    />
                    <span>
                      {isAr
                        ? `بلغ الطالب سقف الإنذارات (${modalStudent.maxAcademicWarnings}): تنفيذ الانتقال التلقائي إلى حالة (فصل أكاديمي - DISMISSED_ACADEMIC) بموجب القرار أعلاه.`
                        : `Student reached max warnings (${modalStudent.maxAcademicWarnings}): automatically transition student state to DISMISSED_ACADEMIC under this decree.`}
                    </span>
                  </label>
                )}
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={submittingAction}
                onClick={() => setModalStudent(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submittingAction}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50 ${
                  modalMode === 'ISSUE'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-emerald-800 hover:bg-emerald-900'
                }`}
              >
                {submittingAction
                  ? isAr ? 'جاري التنفيذ...' : 'Processing...'
                  : modalMode === 'ISSUE'
                    ? isAr ? 'اعتماد وإرسال الإنذار' : 'Confirm & Issue Warning'
                    : isAr ? 'تأكيد رفع الإنذار' : 'Confirm Waiver'}
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Modal: Send Supportive Academic Advising Guidance */}
      {advisingStudent && (
        <AdvisingGuidanceModal
          student={advisingStudent}
          onClose={() => setAdvisingStudent(null)}
          onSent={async (summaryText) => {
            setAdvisingStudent(null);
            setFeedback({ type: 'ok', text: summaryText });
            await loadWorkspace();
            onDataChanged();
          }}
        />
      )}

      {/* Modal: Mark Advising Plan Resolved */}
      {resolveTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="resolve-plan-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleConfirmResolve}
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <h3 id="resolve-plan-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'إغلاق خطة التحسين الأكاديمي' : 'Resolve Advising Plan'}
              </h3>
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="font-semibold text-slate-900">
                  {isAr ? resolveTarget.studentNameAr : resolveTarget.studentNameEn}
                </div>
                <div className="font-mono text-[11px] text-slate-600">{resolveTarget.registrationNo}</div>
              </div>
              <div>
                <label htmlFor="resolve-plan-note" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظة الإغلاق والنتيجة (اختياري)' : 'Resolution Note (Optional)'}
                </label>
                <textarea
                  id="resolve-plan-note"
                  rows={3}
                  value={resolveNote}
                  onChange={(e) => setResolveNote(e.target.value)}
                  placeholder={isAr ? 'تحسن الأداء أو التزام الطالب بخطة المتابعة...' : 'Student performance improved or plan completed...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setResolveTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={resolvingPlan}
                className="rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {resolvingPlan ? (isAr ? 'جاري الحفظ...' : 'Saving...') : isAr ? 'تأكيد الإغلاق' : 'Confirm Resolved'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal: Respond to Urgent Advising Meeting Request */}
      {respondReqTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="respond-meeting-modal-title"
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
        >
          <form
            onSubmit={handleSubmitRespondRequest}
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden pb-safe"
          >
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <h3 id="respond-meeting-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'الرد على طلب الاجتماع العاجل' : 'Respond to Urgent Meeting Request'}
              </h3>
              <button
                type="button"
                onClick={() => setRespondReqTarget(null)}
                className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                aria-label={isAr ? 'إغلاق' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                <div className="font-semibold text-slate-900">
                  {isAr ? respondReqTarget.studentNameAr : respondReqTarget.studentNameEn}
                </div>
                <div className="font-mono text-[11px] text-slate-600">{respondReqTarget.registrationNo}</div>
              </div>
              <div>
                <label htmlFor="respond-meeting-status" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'القرار' : 'Decision'}
                </label>
                <select
                  id="respond-meeting-status"
                  value={respondStatus}
                  onChange={(e) => setRespondStatus(e.target.value as 'SCHEDULED' | 'CLOSED')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="SCHEDULED">{isAr ? 'تحديد موعد (مجدول)' : 'Schedule Meeting'}</option>
                  <option value="CLOSED">{isAr ? 'إغلاق الطلب' : 'Close Request'}</option>
                </select>
              </div>
              {respondStatus === 'SCHEDULED' && (
                <div>
                  <label htmlFor="respond-meeting-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ ووقت الاجتماع' : 'Meeting Date & Time'}
                  </label>
                  <input
                    id="respond-meeting-date"
                    type="datetime-local"
                    required
                    value={respondDate}
                    onChange={(e) => setRespondDate(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              )}
              <div>
                <label htmlFor="respond-meeting-notes" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات أو رابط الاجتماع للطالب' : 'Notes or Meeting Link'}
                </label>
                <textarea
                  id="respond-meeting-notes"
                  rows={3}
                  value={respondNotes}
                  onChange={(e) => setRespondNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRespondReqTarget(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={submittingRespond}
                className="rounded-lg bg-emerald-800 hover:bg-emerald-900 px-4 py-1.5 text-xs font-semibold text-white disabled:opacity-50"
              >
                {submittingRespond ? (isAr ? 'جاري الإرسال...' : 'Sending...') : isAr ? 'حفظ وإشعار الطالب' : 'Save & Notify Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable A4 Academic Recovery Plan */}
      {printPlan && (
        <AdvisingPlanPrintSheet plan={printPlan} onClose={() => setPrintPlan(null)} />
      )}

      {/* Printable A4 Executive KPI Summary */}
      {execSummary && (
        <ExecutiveSummaryPrintSheet data={execSummary} onClose={() => setExecSummary(null)} />
      )}
    </div>
  );
};
