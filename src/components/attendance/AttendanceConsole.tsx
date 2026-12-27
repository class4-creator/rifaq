import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  Check,
  Copy,
  Expand,
  Eye,
  FileCheck2,
  Flag,
  Lock,
  Plus,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  AttendanceCheckInMethod,
  AttendanceCourseSummary,
  AttendanceExcuseRequest,
  AttendanceExcuseStatus,
  AttendanceLifecycleUpdate,
  AttendanceRecord,
  AttendanceRotatingToken,
  AttendanceScanResult,
  AttendanceSession,
  AttendanceSessionDetail,
  AttendanceSessionType,
  AttendanceStatus,
  AttendanceVerificationFlag,
  GradeStatus,
  StudentLifecycleState,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import {
  AnimatedTaskCheckmark,
  AttendanceVerificationBadge,
} from '../ui/MicroInteractions';
import { SearchableSelect } from '../ui/SearchableSelect';
import { ExcuseCertificatePreviewModal } from './ExcuseCertificatePreviewModal';
import { LiveQrScanner } from './LiveQrScanner';
import { QrRotationCountdown } from './QrRotationCountdown';

interface AttendanceConsoleProps {
  onDataChanged?: () => void;
  onSelectStudentProfile?: (studentId: string) => void;
  focusCourse?: {
    nonce: number;
    courseId?: string;
    subView?: 'sessions' | 'excuses';
  };
  embedded?: boolean;
}

type AttendanceSubView = 'sessions' | 'excuses';
type RosterFilter =
  | 'ALL'
  | AttendanceStatus
  | 'PENDING_REVIEW'
  | 'FLAGGED';

interface LiveFeedItem {
  id: string;
  registrationNo: string;
  name: string;
  sectionCode: string;
  status: AttendanceStatus;
  verificationFlag: AttendanceVerificationFlag;
  lifecycleState?: StudentLifecycleState;
  warningsCount?: number;
  time: string;
}

export const AttendanceConsole: React.FC<AttendanceConsoleProps> = ({
  onDataChanged,
  onSelectStudentProfile,
  focusCourse,
}) => {
  const { locale, actor, publicData, token, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const canManageSessions = Boolean(
    actor?.effectivePermissions?.includes('ATTENDANCE_SESSION_MANAGE')
  );
  const canResolveExcuses = Boolean(
    actor?.effectivePermissions?.includes('ATTENDANCE_EXCUSE_RESOLVE')
  );

  const [subView, setSubView] = useState<AttendanceSubView>(() => focusCourse?.subView || 'sessions');
  const [courses, setCourses] = useState<AttendanceCourseSummary[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>(() => focusCourse?.courseId || '');
  const [selectedTerm, setSelectedTerm] = useState<string>(publicData?.activeTerm?.labelAr || '');
  const [selectedSectionFilter, setSelectedSectionFilter] = useState<string>('ALL');
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [sessionDetail, setSessionDetail] = useState<AttendanceSessionDetail | null>(null);
  const [rotatingToken, setRotatingToken] = useState<AttendanceRotatingToken | null>(null);
  const [secondsLeft, setSecondsLeft] = useState<number>(0);

  const [excuses, setExcuses] = useState<AttendanceExcuseRequest[]>([]);
  const [excuseStatusFilter, setExcuseStatusFilter] = useState<'ALL' | AttendanceExcuseStatus>(
    'PENDING'
  );
  const [excuseSearch, setExcuseSearch] = useState('');
  const [reviewerNotesMap, setReviewerNotesMap] = useState<Record<string, string>>({});
  const [resolvingExcuseId, setResolvingExcuseId] = useState<string | null>(null);
  const [recalculatingExcuseId, setRecalculatingExcuseId] = useState<string | null>(null);
  const [previewCertExcuse, setPreviewCertExcuse] = useState<AttendanceExcuseRequest | null>(null);

  const [loadingCourses, setLoadingCourses] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Open new session form
  const [showNewSessionForm, setShowNewSessionForm] = useState(false);
  const [newSessionSection, setNewSessionSection] = useState<string>('ALL');
  const [newSessionType, setNewSessionType] = useState<AttendanceSessionType>('LECTURE');
  const [newTopicAr, setNewTopicAr] = useState('');
  const [newTopicEn, setNewTopicEn] = useState('');
  const [newGraceMinutes, setNewGraceMinutes] = useState<number>(
    publicData?.academicParams?.lateGraceMinutes ?? 15
  );
  const [newQrDurationMinutes, setNewQrDurationMinutes] = useState<number>(30);
  const [openingSession, setOpeningSession] = useState(false);
  const [sessionSecondsLeft, setSessionSecondsLeft] = useState<number | null>(null);
  const expiredSyncTriggeredRef = useRef<string | null>(null);

  // Projector modal & Real-Time Instructor Scanner
  const [projectorOpen, setProjectorOpen] = useState(false);
  const [copiedToken, setCopiedToken] = useState(false);
  const [scanningBadge, setScanningBadge] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<AttendanceScanResult | null>(null);
  const [recentScans, setRecentScans] = useState<LiveFeedItem[]>([]);

  // Roster filtering & editing
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterFilter, setRosterFilter] = useState<RosterFilter>('ALL');
  const [editingNoteRecordId, setEditingNoteRecordId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [editingSectionEnrollmentId, setEditingSectionEnrollmentId] = useState<string | null>(null);
  const [savingRecordId, setSavingRecordId] = useState<string | null>(null);
  const [confirmingAll, setConfirmingAll] = useState(false);

  // Finalize preview & lifecycle sync results
  const [finalizeModalOpen, setFinalizeModalOpen] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [lastLifecycleUpdates, setLastLifecycleUpdates] = useState<AttendanceLifecycleUpdate[]>([]);
  const [confirmCancelSessionId, setConfirmCancelSessionId] = useState<string | null>(null);
  const [cancellingSession, setCancellingSession] = useState(false);

  // Live SSE & Rotating QR state
  const [streamState, setStreamState] = useState<'idle' | 'live' | 'reconnecting'>('idle');
  const [autoRefreshQr, setAutoRefreshQr] = useState(true);
  const [rotatingNow, setRotatingNow] = useState(false);
  const tokenFetchInFlightRef = useRef(false);
  const tokenExpireAtMsRef = useRef<number>(0);

  const selectedCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId]
  );

  const loadCourses = useCallback(async () => {
    setLoadingCourses(true);
    try {
      const [res, termsRes] = await Promise.all([
        apiFetch<{
          courses: AttendanceCourseSummary[];
          policy: { lateGraceMinutes: number };
        }>('/api/v1/grad-studies/attendance/courses'),
        apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
      ]);
      if (termsRes.ok) {
        setGovernedTerms(termsRes.data.terms ?? []);
      }
      if (res.ok) {
        const list = res.data.courses ?? [];
        setCourses(list);
        if (typeof res.data.policy?.lateGraceMinutes === 'number') {
          setNewGraceMinutes(res.data.policy.lateGraceMinutes);
        }
        const chosenCourseId =
          selectedCourseId && list.some((c) => c.id === selectedCourseId)
            ? selectedCourseId
            : list.find((c) => Boolean(c.openSessionId))?.id || list[0]?.id || '';
        setSelectedCourseId(chosenCourseId);
        const chosenCourse = list.find((c) => c.id === chosenCourseId);
        const activeTermFallback =
          chosenCourse?.defaultTerm ||
          (termsRes.ok ? termsRes.data.currentTerm?.labelAr : '') ||
          publicData?.activeTerm?.labelAr ||
          '';
        if (activeTermFallback) {
          setSelectedTerm((prev) =>
            prev && chosenCourse?.terms.includes(prev) ? prev : activeTermFallback
          );
        }
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to load courses' });
      }
    } finally {
      setLoadingCourses(false);
    }
  }, [apiFetch, publicData?.activeTerm?.labelAr, selectedCourseId]);

  const loadSessions = useCallback(
    async (courseId: string, termCode?: string, sectionCode?: string) => {
      if (!courseId) {
        setSessions([]);
        setSelectedSessionId('');
        setSessionDetail(null);
        return;
      }
      const qp = new URLSearchParams();
      if (termCode) qp.set('termCode', termCode);
      if (sectionCode && sectionCode !== 'ALL') qp.set('sectionCode', sectionCode);
      const qs = qp.toString();
      const query = qs ? `?${qs}` : '';
      const res = await apiFetch<{ sessions: AttendanceSession[] }>(
        `/api/v1/grad-studies/attendance/courses/${courseId}/sessions${query}`
      );
      if (res.ok) {
        const list = res.data.sessions ?? [];
        setSessions(list);
        setSelectedSessionId((prev) => {
          if (prev && list.some((s) => s.id === prev)) return prev;
          const openSess = list.find((s) => s.status === 'OPEN');
          return openSess?.id || list[0]?.id || '';
        });
      }
    },
    [apiFetch]
  );

  const loadSessionDetail = useCallback(
    async (sessionId: string) => {
      if (!sessionId) {
        setSessionDetail(null);
        return;
      }
      setLoadingDetail(true);
      try {
        const res = await apiFetch<AttendanceSessionDetail>(
          `/api/v1/grad-studies/attendance/sessions/${sessionId}`
        );
        if (res.ok) {
          setSessionDetail(res.data);
        }
      } finally {
        setLoadingDetail(false);
      }
    },
    [apiFetch]
  );

  const fetchRotatingToken = useCallback(
    async (sessionId: string) => {
      if (!sessionId || !canManageSessions || tokenFetchInFlightRef.current) return;
      tokenFetchInFlightRef.current = true;
      setRotatingNow(true);
      try {
        const res = await apiFetch<AttendanceRotatingToken>(
          `/api/v1/grad-studies/attendance/sessions/${sessionId}/token`
        );
        if (res.ok) {
          setRotatingToken(res.data);
          tokenExpireAtMsRef.current = Date.now() + res.data.remainingSeconds * 1000;
          setSecondsLeft(res.data.remainingSeconds);
        }
      } finally {
        tokenFetchInFlightRef.current = false;
        setRotatingNow(false);
      }
    },
    [apiFetch, canManageSessions]
  );

  const loadExcuses = useCallback(async () => {
    const query = selectedCourseId ? `?courseId=${encodeURIComponent(selectedCourseId)}` : '';
    const res = await apiFetch<{ excuses: AttendanceExcuseRequest[] }>(
      `/api/v1/grad-studies/attendance/excuses${query}`
    );
    if (res.ok) {
      setExcuses(res.data.excuses ?? []);
    }
  }, [apiFetch, selectedCourseId]);

  useEffect(() => {
    loadCourses();
  }, [loadCourses]);

  useEffect(() => {
    if (!focusCourse) return;
    if (focusCourse.courseId) {
      setSelectedCourseId(focusCourse.courseId);
      setSelectedSessionId('');
      setSelectedSectionFilter('ALL');
    }
    if (focusCourse.subView) {
      setSubView(focusCourse.subView);
    }
  }, [focusCourse]);

  useEffect(() => {
    if (!selectedCourse) return;
    if (!selectedCourse.terms.includes(selectedTerm)) {
      setSelectedTerm(selectedCourse.defaultTerm);
    }
    const available = ['ALL', ...(selectedCourse.sections ?? [])];
    if (!available.includes(selectedSectionFilter)) {
      setSelectedSectionFilter('ALL');
    }
    if (
      newSessionSection !== 'ALL' &&
      !(selectedCourse.sections ?? []).includes(newSessionSection)
    ) {
      setNewSessionSection(selectedCourse.sections?.[0] ?? 'ALL');
    }
  }, [newSessionSection, selectedCourse, selectedSectionFilter, selectedTerm]);

  useEffect(() => {
    if (selectedCourseId) {
      loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter);
      loadExcuses();
    }
  }, [loadExcuses, loadSessions, selectedCourseId, selectedSectionFilter, selectedTerm]);

  useEffect(() => {
    setLastScanResult(null);
    setRecentScans([]);
    setLastLifecycleUpdates([]);
    if (selectedSessionId) {
      loadSessionDetail(selectedSessionId);
    } else {
      setSessionDetail(null);
      setRotatingToken(null);
    }
  }, [loadSessionDetail, selectedSessionId]);

  // Rotating QR & 6-digit code lifecycle for OPEN sessions
  const isSelectedSessionOpen = sessionDetail?.session.status === 'OPEN';
  const sessionExpiresAt = sessionDetail?.session.expiresAt ?? null;

  const handleToggleAutoRefreshQr = useCallback(() => {
    const next = !autoRefreshQr;
    setAutoRefreshQr(next);
    if (
      next &&
      selectedSessionId &&
      isSelectedSessionOpen &&
      canManageSessions &&
      Date.now() >= tokenExpireAtMsRef.current
    ) {
      void fetchRotatingToken(selectedSessionId);
    }
  }, [
    autoRefreshQr,
    canManageSessions,
    fetchRotatingToken,
    isSelectedSessionOpen,
    selectedSessionId,
  ]);

  useEffect(() => {
    if (!selectedSessionId || !isSelectedSessionOpen || !canManageSessions) {
      tokenExpireAtMsRef.current = 0;
      setRotatingToken(null);
      setSecondsLeft(0);
      return;
    }
    void fetchRotatingToken(selectedSessionId);
  }, [canManageSessions, fetchRotatingToken, isSelectedSessionOpen, selectedSessionId]);

  useEffect(() => {
    if (!selectedSessionId || !isSelectedSessionOpen || !canManageSessions) {
      return;
    }

    const tick = () => {
      const targetMs = tokenExpireAtMsRef.current;
      if (!targetMs) return;
      const rem = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem <= 0 && autoRefreshQr && !tokenFetchInFlightRef.current) {
        void fetchRotatingToken(selectedSessionId);
      }
    };

    tick();
    const ticker = window.setInterval(tick, 250);
    return () => window.clearInterval(ticker);
  }, [
    autoRefreshQr,
    canManageSessions,
    fetchRotatingToken,
    isSelectedSessionOpen,
    selectedSessionId,
  ]);

  // Timed QR check-in window countdown & auto-sync on expiry
  useEffect(() => {
    if (!selectedSessionId || !isSelectedSessionOpen || !sessionExpiresAt) {
      setSessionSecondsLeft(null);
      expiredSyncTriggeredRef.current = null;
      return;
    }

    const expMs = Date.parse(sessionExpiresAt);
    if (!Number.isFinite(expMs)) {
      setSessionSecondsLeft(null);
      return;
    }

    const updateRemaining = () => {
      const remSec = Math.max(0, Math.ceil((expMs - Date.now()) / 1000));
      setSessionSecondsLeft(remSec);
      if (remSec <= 0 && expiredSyncTriggeredRef.current !== selectedSessionId) {
        expiredSyncTriggeredRef.current = selectedSessionId;
        void (async () => {
          await Promise.all([
            loadSessionDetail(selectedSessionId),
            selectedCourseId ? loadSessions(selectedCourseId, selectedTerm) : Promise.resolve(),
            loadCourses(),
          ]);
          onDataChanged?.();
          setProjectorOpen(false);
          setFeedback({
            type: 'ok',
            text: isAr
              ? 'انتهت مدة نافذة الـ QR المحددة — تم اعتماد الجلسة ومزامنة سجل الغياب وفق القرار 501 تلقائياً.'
              : 'Timed QR session window ended — session finalized and synced to the Decree 501 register.',
          });
        })();
      }
    };

    updateRemaining();
    const timer = window.setInterval(updateRemaining, 1000);
    return () => window.clearInterval(timer);
  }, [
    isAr,
    isSelectedSessionOpen,
    loadCourses,
    loadSessionDetail,
    loadSessions,
    onDataChanged,
    selectedCourseId,
    selectedSessionId,
    selectedTerm,
    sessionExpiresAt,
  ]);

  // Live SSE roster stream using fetch + ReadableStream with Authorization header
  useEffect(() => {
    if (!selectedSessionId || !isSelectedSessionOpen || !token) {
      setStreamState('idle');
      return;
    }

    const abortController = new AbortController();
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connectStream = async () => {
      if (disposed) return;
      try {
        const res = await fetch(
          `/api/v1/grad-studies/attendance/sessions/${selectedSessionId}/stream`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${token}` },
            signal: abortController.signal,
          }
        );

        if (!res.ok || !res.body) {
          if (!disposed) {
            setStreamState('reconnecting');
            reconnectTimer = window.setTimeout(connectStream, 3000);
          }
          return;
        }

        setStreamState('live');
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (!disposed) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';

          for (const frame of frames) {
            if (!frame.trim() || frame.trim().startsWith(':')) continue;
            let eventName = 'message';
            const dataLines: string[] = [];
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) {
                eventName = line.slice(6).trim();
              } else if (line.startsWith('data:')) {
                dataLines.push(line.slice(5).trim());
              }
            }
            if (dataLines.length === 0) continue;
            try {
              const payload = JSON.parse(dataLines.join('\n')) as {
                detail?: AttendanceSessionDetail;
                scanned?: AttendanceScanResult;
                lifecycleUpdates?: AttendanceLifecycleUpdate[];
              };
              if (
                (eventName === 'record_updated' ||
                  eventName === 'roster_bulk_confirmed' ||
                  eventName === 'session_finalized') &&
                payload.detail
              ) {
                setSessionDetail(payload.detail);
                if (payload.scanned) {
                  const sc = payload.scanned;
                  setLastScanResult(sc);
                  setRecentScans((prev) => [
                    {
                      id: `${sc.recordId}-${Date.now()}`,
                      registrationNo: sc.registrationNo,
                      name: isAr ? sc.fullNameAr : sc.fullNameEn,
                      sectionCode: sc.sectionCode,
                      status: sc.status,
                      verificationFlag: sc.verificationFlag,
                      lifecycleState: sc.studentLifecycleState,
                      warningsCount: sc.academicWarningsCount,
                      time: sc.checkedInAt,
                    },
                    ...prev.slice(0, 5),
                  ]);
                }
                if (eventName === 'session_finalized') {
                  if (Array.isArray(payload.lifecycleUpdates)) {
                    setLastLifecycleUpdates(payload.lifecycleUpdates);
                  }
                  loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter);
                  loadCourses();
                  onDataChanged?.();
                }
              }
            } catch {
              // Ignore malformed SSE frame
            }
          }
        }

        if (!disposed) {
          setStreamState('reconnecting');
          reconnectTimer = window.setTimeout(connectStream, 3000);
        }
      } catch {
        if (!disposed && !abortController.signal.aborted) {
          setStreamState('reconnecting');
          reconnectTimer = window.setTimeout(connectStream, 3000);
        }
      }
    };

    connectStream();

    return () => {
      disposed = true;
      abortController.abort();
      if (reconnectTimer !== null) {
        window.clearTimeout(reconnectTimer);
      }
    };
  }, [
    isAr,
    isSelectedSessionOpen,
    loadCourses,
    loadSessions,
    onDataChanged,
    selectedCourseId,
    selectedSectionFilter,
    selectedSessionId,
    selectedTerm,
    token,
  ]);

  const handleOpenNewSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId) return;
    setOpeningSession(true);
    setFeedback(null);
    try {
      const targetSection = newSessionSection.trim().toUpperCase() || 'ALL';
      const res = await apiFetch<AttendanceSessionDetail>(
        '/api/v1/grad-studies/attendance/sessions',
        {
          method: 'POST',
          body: JSON.stringify({
            courseId: selectedCourseId,
            termCode: selectedTerm,
            sectionCode: targetSection,
            sessionType: newSessionType,
            topicAr: newTopicAr.trim() || undefined,
            topicEn: newTopicEn.trim() || undefined,
            lateGraceMinutes: newGraceMinutes,
            qrDurationMinutes: newQrDurationMinutes,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to open session' });
        return;
      }
      setSessionDetail(res.data);
      setSelectedSessionId(res.data.session.id);
      if (selectedSectionFilter !== 'ALL' && selectedSectionFilter !== res.data.session.sectionCode) {
        setSelectedSectionFilter('ALL');
      }
      setShowNewSessionForm(false);
      setNewTopicAr('');
      setNewTopicEn('');
      await Promise.all([
        loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter),
        loadCourses(),
      ]);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم فتح الجلسة رقم ${formatNumberEn(res.data.session.sessionNumber)} للشعبة (${res.data.session.sectionCode}) بنافذة QR مدتها ${formatNumberEn(newQrDurationMinutes)} دقيقة`
          : `Opened session #${formatNumberEn(res.data.session.sessionNumber)} (${res.data.session.sectionCode}) with a ${formatNumberEn(newQrDurationMinutes)}-minute rotating QR window`,
      });
    } finally {
      setOpeningSession(false);
    }
  };

  const handleScanValue = async (
    rawValue: string,
    overrideStatus?: 'PRESENT' | 'LATE' | 'FLAGGED'
  ) => {
    if (!selectedSessionId || !rawValue.trim()) return;
    setScanningBadge(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        scanned: AttendanceScanResult;
        detail: AttendanceSessionDetail;
      }>(`/api/v1/grad-studies/attendance/sessions/${selectedSessionId}/scan-badge`, {
        method: 'POST',
        body: JSON.stringify({
          badgeTokenOrRegNo: rawValue.trim(),
          overrideStatus,
        }),
      });

      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Scan failed' });
        return;
      }

      const sc = res.data.scanned;
      setSessionDetail(res.data.detail);
      setLastScanResult(sc);
      setRecentScans((prev) => [
        {
          id: `${sc.recordId}-${Date.now()}`,
          registrationNo: sc.registrationNo,
          name: isAr ? sc.fullNameAr : sc.fullNameEn,
          sectionCode: sc.sectionCode,
          status: sc.status,
          verificationFlag: sc.verificationFlag,
          lifecycleState: sc.studentLifecycleState,
          warningsCount: sc.academicWarningsCount,
          time: sc.checkedInAt,
        },
        ...prev.slice(0, 5),
      ]);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم التحقق وتسجيل ${sc.fullNameAr} (${sc.registrationNo} · ${sc.sectionCode}) — ${statusLabel(sc.status)}`
          : `Verified & marked ${sc.fullNameEn} (${sc.registrationNo} · ${sc.sectionCode}) as ${statusLabel(sc.status)}`,
      });
    } finally {
      setScanningBadge(false);
    }
  };

  const handleUpdateEnrollmentSection = async (
    rec: AttendanceRecord,
    nextSectionCode: string
  ) => {
    if (!selectedCourseId || !nextSectionCode || nextSectionCode === rec.sectionCode) {
      setEditingSectionEnrollmentId(null);
      return;
    }
    setSavingRecordId(rec.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{ sectionCode: string }>(
        `/api/v1/grad-studies/attendance/courses/${selectedCourseId}/enrollments/${rec.enrollmentId}/section`,
        {
          method: 'PATCH',
          body: JSON.stringify({ sectionCode: nextSectionCode }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Section update failed' });
        return;
      }
      setEditingSectionEnrollmentId(null);
      await Promise.all([loadSessionDetail(selectedSessionId), loadCourses()]);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم نقل الطالب ${rec.registrationNo} إلى الشعبة ${res.data.sectionCode}`
          : `Reassigned ${rec.registrationNo} to section ${res.data.sectionCode}`,
      });
    } finally {
      setSavingRecordId(null);
    }
  };

  const handleOverrideRecord = async (
    record: AttendanceRecord,
    patch: {
      status?: AttendanceStatus;
      verificationFlag?: AttendanceVerificationFlag;
      notes?: string | null;
    }
  ) => {
    if (!selectedSessionId) return;
    setSavingRecordId(record.id);
    setFeedback(null);
    try {
      const res = await apiFetch<AttendanceSessionDetail>(
        `/api/v1/grad-studies/attendance/sessions/${selectedSessionId}/records/${record.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Override failed' });
        return;
      }
      setSessionDetail(res.data);
      if (patch.notes !== undefined) {
        setEditingNoteRecordId(null);
      }
      if (res.data.session.status === 'FINALIZED') {
        onDataChanged?.();
      }
    } finally {
      setSavingRecordId(null);
    }
  };

  const handleConfirmAllPending = async () => {
    if (!selectedSessionId) return;
    setConfirmingAll(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ confirmedCount: number; detail: AttendanceSessionDetail }>(
        `/api/v1/grad-studies/attendance/sessions/${selectedSessionId}/confirm-all`,
        { method: 'POST' }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to confirm pending' });
        return;
      }
      setSessionDetail(res.data.detail);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تأكيد ${formatNumberEn(res.data.confirmedCount)} سجل حضور قيد المراجعة`
          : `Confirmed ${formatNumberEn(res.data.confirmedCount)} pending check-in(s)`,
      });
    } finally {
      setConfirmingAll(false);
    }
  };

  const handleFinalizeSession = async () => {
    if (!selectedSessionId) return;
    setFinalizing(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        detail: AttendanceSessionDetail;
        newlyWarnedStudents: Array<{ registrationNo: string; absencePercentage: number }>;
        newlyBarredStudents: Array<{ registrationNo: string; absencePercentage: number }>;
        skippedLockedCount: number;
        lifecycleUpdates?: AttendanceLifecycleUpdate[];
      }>(`/api/v1/grad-studies/attendance/sessions/${selectedSessionId}/finalize`, {
        method: 'POST',
      });

      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Finalization failed' });
        return;
      }

      setSessionDetail(res.data.detail);
      setLastLifecycleUpdates(res.data.lifecycleUpdates ?? []);
      setFinalizeModalOpen(false);
      await Promise.all([
        loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter),
        loadCourses(),
      ]);
      onDataChanged?.();

      const barredCount = res.data.newlyBarredStudents.length;
      const warnedCount = res.data.newlyWarnedStudents.length;
      const lifecycleCount = res.data.lifecycleUpdates?.length ?? 0;
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم اعتماد الجلسة ومزامنة نسب الغياب والحالة الأكاديمية للطلبة (إنذارات جديدة: ${formatNumberEn(warnedCount)} · حالات حرمان جديدة: ${formatNumberEn(barredCount)} · تحديثات المسار: ${formatNumberEn(lifecycleCount)})`
          : `Session finalized & Student Lifecycle synced (Warnings: ${formatNumberEn(warnedCount)} · Barred: ${formatNumberEn(barredCount)} · Lifecycle updates: ${formatNumberEn(lifecycleCount)})`,
      });
    } finally {
      setFinalizing(false);
    }
  };

  const handleCancelOpenSession = async (sessionId: string) => {
    if (cancellingSession) return;
    setCancellingSession(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ cancelled: boolean; deletedRecords: number }>(
        `/api/v1/grad-studies/attendance/sessions/${encodeURIComponent(sessionId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر إلغاء الجلسة المفتوحة.' : 'Failed to cancel open session.'),
        });
        setConfirmCancelSessionId(null);
        return;
      }
      setConfirmCancelSessionId(null);
      setSelectedSessionId('');
      setSessionDetail(null);
      setRotatingToken(null);
      await Promise.all([
        loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter),
        loadCourses(),
      ]);
      onDataChanged?.();
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم إلغاء جلسة الحضور المفتوحة وحذف مسوداتها دون التأثير على نسب الغياب المعتمدة.'
          : 'Open attendance session cancelled without impacting finalized Decree 501 absence records.',
      });
    } finally {
      setCancellingSession(false);
    }
  };

  const handleResolveExcuse = async (
    excuse: AttendanceExcuseRequest,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    setResolvingExcuseId(excuse.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        status: 'APPROVED' | 'REJECTED';
        recalculatedAbsencePct?: number;
        isBarredFromExam?: boolean;
        recalculatedCourses?: Array<{
          courseCode: string;
          termCode: string;
          absencePercentage: number;
          isBarredFromExam: boolean;
        }>;
      }>(`/api/v1/grad-studies/attendance/excuses/${excuse.id}/resolve`, {
        method: 'POST',
        body: JSON.stringify({
          decision,
          reviewerNotes: reviewerNotesMap[excuse.id]?.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to resolve excuse' });
        return;
      }
      await Promise.all([
        loadExcuses(),
        loadCourses(),
        selectedSessionId ? loadSessionDetail(selectedSessionId) : Promise.resolve(),
      ]);
      onDataChanged?.();
      const pctSummary =
        res.data.recalculatedCourses && res.data.recalculatedCourses.length > 0
          ? res.data.recalculatedCourses
              .map((c) => `${c.courseCode}: ${formatNumberEn(c.absencePercentage)}%`)
              .join(' · ')
          : res.data.recalculatedAbsencePct !== undefined
            ? `${formatNumberEn(res.data.recalculatedAbsencePct)}%`
            : '';
      setFeedback({
        type: 'ok',
        text:
          decision === 'APPROVED'
            ? isAr
              ? `تم قبول عذر الطالب ${excuse.registrationNo} وإعادة احتساب الغياب وفق القرار 501${
                  pctSummary ? ` (${pctSummary})` : ''
                }`
              : `Approved excuse for ${excuse.registrationNo} and recalculated absence status${
                  pctSummary ? ` (${pctSummary})` : ''
                }`
            : isAr
              ? `تم رفض طلب العذر المقدم من ${excuse.registrationNo}`
              : `Rejected excuse petition from ${excuse.registrationNo}`,
      });
    } finally {
      setResolvingExcuseId(null);
    }
  };

  const handleRecalculateExcuse = async (excuse: AttendanceExcuseRequest) => {
    setRecalculatingExcuseId(excuse.id);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        status: 'APPROVED' | 'REJECTED';
        recalculatedAbsencePct?: number;
        isBarredFromExam?: boolean;
        recalculatedCourses?: Array<{
          courseCode: string;
          termCode: string;
          absencePercentage: number;
          isBarredFromExam: boolean;
        }>;
      }>(`/api/v1/grad-studies/attendance/excuses/${excuse.id}/recalculate`, {
        method: 'POST',
        body: JSON.stringify({
          reviewerNotes: reviewerNotesMap[excuse.id]?.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || 'Failed to recalculate absence status',
        });
        return;
      }
      await Promise.all([
        loadExcuses(),
        loadCourses(),
        selectedSessionId ? loadSessionDetail(selectedSessionId) : Promise.resolve(),
      ]);
      onDataChanged?.();
      const pctSummary =
        res.data.recalculatedCourses && res.data.recalculatedCourses.length > 0
          ? res.data.recalculatedCourses
              .map((c) => `${c.courseCode}: ${formatNumberEn(c.absencePercentage)}%`)
              .join(' · ')
          : res.data.recalculatedAbsencePct !== undefined
            ? `${formatNumberEn(res.data.recalculatedAbsencePct)}%`
            : '';
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تمت مراجعة الشهادة الرقمية وإعادة احتساب حالة الغياب للطالب ${excuse.registrationNo} وفق القرار 501${
              pctSummary ? ` (${pctSummary})` : ''
            }`
          : `Verified certificate and recalculated Decree 501 absence status for ${excuse.registrationNo}${
              pctSummary ? ` (${pctSummary})` : ''
            }`,
      });
    } finally {
      setRecalculatingExcuseId(null);
    }
  };

  const copyQrToken = async () => {
    if (!rotatingToken?.qrToken || typeof navigator === 'undefined' || !navigator.clipboard) return;
    await navigator.clipboard.writeText(rotatingToken.qrToken);
    setCopiedToken(true);
    window.setTimeout(() => setCopiedToken(false), 1800);
  };

  const statusLabel = (s: AttendanceStatus) => {
    if (s === 'PRESENT') return isAr ? 'حاضر' : 'Present';
    if (s === 'LATE') return isAr ? 'متأخر' : 'Late';
    if (s === 'EXCUSED') return isAr ? 'بعذر' : 'Excused';
    return isAr ? 'غائب' : 'Absent';
  };

  const methodLabel = (m: AttendanceCheckInMethod) => {
    switch (m) {
      case 'SESSION_QR':
        return isAr ? 'QR الجلسة' : 'Session QR';
      case 'SIX_DIGIT_CODE':
        return isAr ? 'رمز 6 أرقام' : '6-Digit Code';
      case 'STUDENT_BADGE_QR':
        return isAr ? 'بطاقة الطالب QR' : 'Badge QR';
      case 'EXCUSE_APPROVED':
        return isAr ? 'عذر معتمد' : 'Excuse Approved';
      default:
        return isAr ? 'رصد يدوي' : 'Manual';
    }
  };

  const sessionTypeLabel = (st: AttendanceSessionType) => {
    if (st === 'SEMINAR') return isAr ? 'حلقة نقاش' : 'Seminar';
    if (st === 'LAB') return isAr ? 'مختبر عملي' : 'Lab';
    return isAr ? 'محاضرة' : 'Lecture';
  };

  const filteredRecords = useMemo(() => {
    if (!sessionDetail) return [];
    const q = rosterSearch.trim().toLowerCase();
    return sessionDetail.records.filter((r) => {
      if (rosterFilter === 'PENDING_REVIEW' || rosterFilter === 'FLAGGED') {
        if (r.verificationFlag !== rosterFilter) return false;
      } else if (rosterFilter !== 'ALL' && r.status !== rosterFilter) {
        return false;
      }
      if (!q) return true;
      return (
        r.registrationNo.toLowerCase().includes(q) ||
        r.fullNameAr.toLowerCase().includes(q) ||
        r.fullNameEn.toLowerCase().includes(q)
      );
    });
  }, [rosterFilter, rosterSearch, sessionDetail]);

  const filteredExcuses = useMemo(() => {
    const q = excuseSearch.trim().toLowerCase();
    return excuses.filter((ex) => {
      if (excuseStatusFilter !== 'ALL' && ex.status !== excuseStatusFilter) return false;
      if (!q) return true;
      return (
        ex.registrationNo.toLowerCase().includes(q) ||
        ex.studentNameAr.toLowerCase().includes(q) ||
        ex.studentNameEn.toLowerCase().includes(q) ||
        ex.courseCode.toLowerCase().includes(q) ||
        ex.details.toLowerCase().includes(q)
      );
    });
  }, [excuseSearch, excuseStatusFilter, excuses]);

  const pendingExcusesCount = useMemo(
    () => excuses.filter((e) => e.status === 'PENDING').length,
    [excuses]
  );

  const flaggedRecalcExcuses = useMemo(
    () => excuses.filter((e) => e.status === 'PENDING' && e.recalculationFlagged),
    [excuses]
  );

  // Projection of Decree 501 changes on finalize
  const finalizePreview = useMemo(() => {
    if (!sessionDetail) {
      return { newlyBarred: [], newlyWarned: [], lockedSkipped: 0, pendingAutoConfirm: 0 };
    }
    const finalizedBefore = sessions.filter((s) => s.status === 'FINALIZED').length;
    const projectedTotal = finalizedBefore + (sessionDetail.session.status === 'OPEN' ? 1 : 0);
    const maxPct = sessionDetail.policy.maxAbsencePct;
    const warnPct = sessionDetail.policy.absenceWarningPct;

    const lockedSkipped = sessionDetail.records.filter(
      (r) => r.gradeStatus === GradeStatus.LOCKED_BY_COLLEGE
    ).length;
    const pendingAutoConfirm = sessionDetail.records.filter(
      (r) => r.verificationFlag === 'PENDING_REVIEW'
    ).length;

    const newlyBarred: Array<{ regNo: string; name: string; pct: number }> = [];
    const newlyWarned: Array<{ regNo: string; name: string; pct: number }> = [];

    if (projectedTotal > 0) {
      for (const r of sessionDetail.records) {
        if (r.gradeStatus === GradeStatus.LOCKED_BY_COLLEGE) continue;
        const prevEff = Math.round((r.currentAbsencePercentage / 100) * finalizedBefore);
        const added = r.status === 'ABSENT' ? 1 : 0;
        const nextPct = Number(Math.min(100, ((prevEff + added) / projectedTotal) * 100).toFixed(1));
        if (nextPct > maxPct && !r.hasApprovedExcuse && !r.isBarredFromExam) {
          newlyBarred.push({
            regNo: r.registrationNo,
            name: isAr ? r.fullNameAr : r.fullNameEn,
            pct: nextPct,
          });
        } else if (nextPct > warnPct && r.currentAbsencePercentage <= warnPct && nextPct <= maxPct) {
          newlyWarned.push({
            regNo: r.registrationNo,
            name: isAr ? r.fullNameAr : r.fullNameEn,
            pct: nextPct,
          });
        }
      }
    }

    return { newlyBarred, newlyWarned, lockedSkipped, pendingAutoConfirm };
  }, [isAr, sessionDetail, sessions]);

  const formatCountdown = (totalSeconds: number): string => {
    const safe = Math.max(0, Math.floor(totalSeconds));
    const hrs = Math.floor(safe / 3600);
    const mins = Math.floor((safe % 3600) / 60);
    const secs = safe % 60;
    const pad = (n: number) => String(n).padStart(2, '0');
    return hrs > 0 ? `${pad(hrs)}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  };

  return (
    <div className="space-y-6">
      {/* Course, Term & View Switcher */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              {isAr
                ? 'منظومة الحضور الذكي ومزامنة القرار 501'
                : 'Smart Attendance & Decree 501 Roster Sync'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {isAr
                ? 'رمز QR دوّار مشفر، مسح بطاقة الطالب الرقمية، قائمة التحقق اليدوي، ومراجعة أعذار الغياب'
                : 'Rotating cryptographic QR check-in, student badge scan, manual verification roster, and excuse petitions'}
            </p>
          </div>

          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setSubView('sessions')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subView === 'sessions'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'الجلسات والرصد المباشر' : 'Live Sessions & Roster'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubView('excuses')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subView === 'excuses'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileCheck2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr ? 'طلبات الأعذار' : 'Excuse Petitions'}
                {pendingExcusesCount > 0
                  ? ` (${formatNumberEn(pendingExcusesCount)})`
                  : ''}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end pt-1">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-700 mb-1">
              {isAr ? 'المقرر الدراسي' : 'Graduate Course'}
            </label>
            {loadingCourses ? (
              <div className="h-10 rounded-lg border border-slate-200 bg-slate-50" />
            ) : courses.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-500">
                {isAr ? 'لا توجد مقررات ضمن نطاقك الإداري.' : 'No courses assigned within your scope.'}
              </div>
            ) : (
              <SearchableSelect
                size="md"
                value={selectedCourseId}
                ariaLabel={isAr ? 'اختيار المقرر الدراسي' : 'Select graduate course'}
                onChange={(val) => {
                  setSelectedCourseId(val);
                  setSelectedSessionId('');
                  setSelectedSectionFilter('ALL');
                }}
                options={courses.map((c) => ({
                  value: c.id,
                  code: c.code,
                  label: isAr ? c.titleAr : c.titleEn,
                  sublabel: `${formatNumberEn(c.enrolledCount)} ${isAr ? 'طلبة' : 'students'} · ${
                    c.openSessionsCount > 1
                      ? isAr
                        ? `${formatNumberEn(c.openSessionsCount)} جلسات شعب مفتوحة`
                        : `${formatNumberEn(c.openSessionsCount)} live section sessions`
                      : c.openSessionId
                        ? isAr
                          ? 'جلسة مفتوحة الآن'
                          : 'Live session open'
                        : `${formatNumberEn(c.finalizedSessionsCount)} ${isAr ? 'جلسات معتمدة' : 'finalized'}`
                  }${
                    c.flaggedRecalcCount && c.flaggedRecalcCount > 0
                      ? ` · ${formatNumberEn(c.flaggedRecalcCount)} ${
                          isAr ? 'مرصود لإعادة الاحتساب' : 'flagged recalc'
                        }`
                      : ''
                  }`,
                }))}
                searchPlaceholder={isAr ? 'ابحث برمز أو اسم المقرر...' : 'Search course code or title...'}
              />
            )}
          </div>

          <div className="md:col-span-2">
            <label htmlFor="att-selected-term" className="block text-xs font-medium text-slate-700 mb-1">
              {isAr ? 'الفصل الدراسي' : 'Academic Term'}
            </label>
            <select
              id="att-selected-term"
              value={selectedTerm}
              onChange={(e) => {
                setSelectedTerm(e.target.value);
                setSelectedSessionId('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
            >
              {(selectedCourse?.terms ?? (selectedTerm ? [selectedTerm] : [])).map((term) => (
                <option key={term} value={term}>
                  {term}
                </option>
              ))}
            </select>
            {(() => {
              const termObj = governedTerms.find(
                (tm) => tm.labelAr === selectedTerm || tm.labelEn === selectedTerm || tm.code === selectedTerm
              );
              const attWin = termObj?.windows.find((w) => w.windowType === 'ATTENDANCE_MANAGE');
              if (!attWin) return null;
              return (
                <p
                  className={`mt-1 text-[10px] font-mono tabular-nums ${
                    attWin.isOpen ? 'text-emerald-700' : 'text-red-700'
                  }`}
                >
                  {attWin.isOpen
                    ? isAr
                      ? `نافذة الحضور مفتوحة حتى ${attWin.endDate}`
                      : `Open until ${attWin.endDate}`
                    : isAr
                      ? `نافذة الحضور مغلقة (${termObj?.status})`
                      : `Attendance closed (${termObj?.status})`}
                </p>
              );
            })()}
          </div>

          <div className="md:col-span-2">
            <label htmlFor="att-section-filter" className="block text-xs font-medium text-slate-700 mb-1">
              {isAr ? 'الشعبة / المجموعة' : 'Course Section'}
            </label>
            <select
              id="att-section-filter"
              value={selectedSectionFilter}
              onChange={(e) => {
                setSelectedSectionFilter(e.target.value);
                setSelectedSessionId('');
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-800"
            >
              <option value="ALL">
                {isAr ? 'كل الشعب (ALL)' : 'All Sections'}
              </option>
              {(selectedCourse?.sections ?? []).map((sec) => (
                <option key={sec} value={sec}>
                  {sec}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3 flex items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                loadCourses();
                if (selectedCourseId)
                  loadSessions(selectedCourseId, selectedTerm, selectedSectionFilter);
                if (selectedSessionId) loadSessionDetail(selectedSessionId);
                loadExcuses();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>
            <PermissionGate
              allowedRoles={[
                'COURSE_INSTRUCTOR',
                'HEAD_OF_DEPARTMENT',
              ] as never}
              requiredPermission="ATTENDANCE_SESSION_MANAGE"
            >
              <button
                type="button"
                disabled={!selectedCourseId}
                onClick={() => {
                  setShowNewSessionForm((prev) => !prev);
                  if (selectedSectionFilter !== 'ALL') {
                    setNewSessionSection(selectedSectionFilter);
                  }
                }}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'فتح جلسة حضور' : 'Open Session'}</span>
              </button>
            </PermissionGate>
          </div>
        </div>

        {/* Clean Unboxed Policy Metadata Bar */}
        {sessionDetail && (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-slate-100 pt-3 text-xs text-slate-500">
            <span>
              {isAr ? 'تدوير الرمز:' : 'QR Rotation:'}{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                {formatNumberEn(sessionDetail.policy.qrRotationSeconds)}s
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr ? 'مهلة التأخير:' : 'Late Grace:'}{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                {formatNumberEn(sessionDetail.policy.lateGraceMinutes)}m
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr ? 'تحويل التأخير:' : 'Conversion:'}{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                {formatNumberEn(sessionDetail.policy.lateToAbsentRatio)} {isAr ? 'تأخير = 1 غياب' : 'Late = 1 Absent'}
              </strong>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              {isAr ? 'الإنذار / الحرمان:' : 'Warning / Barring Cap:'}{' '}
              <strong className="font-mono tabular-nums text-slate-700">
                &gt;{formatNumberEn(sessionDetail.policy.absenceWarningPct)}% / &gt;{formatNumberEn(sessionDetail.policy.maxAbsencePct)}%
              </strong>
            </span>
          </div>
        )}
      </div>

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss notification'}
            className="text-slate-500 hover:text-slate-800 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Automatic Flagged Absence Recalculations Banner */}
      {flaggedRecalcExcuses.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50/75 overflow-hidden">
          <div className="border-b border-amber-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <Flag className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" />
              <div>
                <h4 className="text-sm font-semibold text-amber-950">
                  {isAr
                    ? `تنبيه إعادة احتساب الغياب (${formatNumberEn(flaggedRecalcExcuses.length)} شهادات أعذار مرفوعة)`
                    : `Flagged Absence Recalculations (${formatNumberEn(flaggedRecalcExcuses.length)} Digital Certificate(s))`}
                </h4>
                <p className="text-xs text-amber-900/80 mt-0.5">
                  {isAr
                    ? 'تم وضع علامة تلقائياً في الحضور الذكي عند رفع الشهادات الرقمية من بوابة الطالب لإعادة احتساب حالة الغياب وفق القرار 501.'
                    : 'Students uploaded digital certificates via the Student Portal, automatically flagging affected lecture days for Decree 501 recalculation.'}
                </p>
              </div>
            </div>
            {subView !== 'excuses' && (
              <button
                type="button"
                onClick={() => setSubView('excuses')}
                className="rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-50 whitespace-nowrap shrink-0"
              >
                {isAr ? 'فتح طابور الأعذار' : 'Open Excuses Queue'}
              </button>
            )}
          </div>

          <div className="divide-y divide-amber-200/80 bg-white">
            {flaggedRecalcExcuses.map((ex) => {
              const busy =
                recalculatingExcuseId === ex.id || resolvingExcuseId === ex.id;
              return (
                <div
                  key={ex.id}
                  className="px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                        {ex.registrationNo}
                      </span>
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="font-medium text-slate-900">
                        {isAr ? ex.studentNameAr : ex.studentNameEn}
                      </span>
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="font-mono text-slate-700">{ex.courseCode}</span>
                      {(ex.startDate || ex.endDate) && (
                        <>
                          <span className="text-slate-500" aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-amber-900 font-medium">
                            {ex.startDate === ex.endDate
                              ? ex.startDate
                              : `${ex.startDate ?? ''} – ${ex.endDate ?? ''}`}
                          </span>
                        </>
                      )}
                      <span className="text-slate-500" aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {formatNumberEn(ex.affectedCount || 1)}{' '}
                        {isAr ? 'جلسات متأثرة' : 'affected session(s)'}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 truncate">{ex.details}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {ex.hasCertificate && (
                      <button
                        type="button"
                        onClick={() => setPreviewCertExcuse(ex)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <Eye className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                        <span>{isAr ? 'عرض الشهادة' : 'View Certificate'}</span>
                      </button>
                    )}
                    {canResolveExcuses && (
                      <>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRecalculateExcuse(ex)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {recalculatingExcuseId === ex.id
                              ? isAr
                                ? 'جاري إعادة الاحتساب...'
                                : 'Recalculating...'
                              : isAr
                                ? 'إعادة احتساب الغياب'
                                : 'Recalculate Absence Status'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleResolveExcuse(ex, 'REJECTED')}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'رفض' : 'Reject'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Direct Student Lifecycle Sync Results Banner (After Session Finalization) */}
      {lastLifecycleUpdates.length > 0 && subView === 'sessions' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 p-4 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-emerald-950">
              {isAr
                ? `تحديثات الحالة الأكاديمية والإنذارات المرتبطة بالحضور (${formatNumberEn(lastLifecycleUpdates.length)})`
                : `Synced Student Lifecycle & Warning Updates (${formatNumberEn(lastLifecycleUpdates.length)})`}
            </div>
            <button
              type="button"
              onClick={() => setLastLifecycleUpdates([])}
              aria-label={isAr ? 'إغلاق إشعار المزامنة' : 'Dismiss lifecycle sync notice'}
              className="text-slate-600 hover:text-slate-900"
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="divide-y divide-emerald-200/70 bg-white rounded-md border border-emerald-200/80">
            {lastLifecycleUpdates.map((lu, i) => {
              const nextLabel = LIFECYCLE_LABELS[lu.nextState];
              return (
                <div
                  key={`${lu.studentId}-${i}`}
                  className="px-3.5 py-2 text-xs flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-slate-900">
                      {lu.registrationNo}
                    </span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span className="font-mono text-slate-700">{lu.courseCode}</span>
                    <span className="text-slate-500" aria-hidden="true">·</span>
                    <span
                      className={
                        lu.nextState === StudentLifecycleState.DISMISSED_ACADEMIC
                          ? 'font-semibold text-red-700'
                          : lu.isBarredFromExam
                            ? 'font-semibold text-amber-800'
                            : 'font-medium text-emerald-800'
                      }
                    >
                      {isAr ? nextLabel.ar : nextLabel.en}
                    </span>
                  </div>
                  <div className="font-mono tabular-nums text-[11px] text-slate-600">
                    {isAr ? 'الإنذارات:' : 'Warnings:'} {formatNumberEn(lu.prevWarningsCount)} →{' '}
                    <strong className="text-slate-900">{formatNumberEn(lu.nextWarningsCount)}</strong>
                    <span className="mx-1.5">·</span>
                    {formatNumberEn(lu.absencePercentage, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    })}%
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Open New Session Form */}
      {showNewSessionForm && subView === 'sessions' && (
        <form
          onSubmit={handleOpenNewSession}
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h4 className="text-sm font-semibold text-slate-900">
              {isAr ? 'فتح جلسة حضور جديدة وتوليد رمز QR دوّار للشعبة' : 'Open New Section Attendance Session & Rotating QR'}
            </h4>
            <button
              type="button"
              onClick={() => setShowNewSessionForm(false)}
              aria-label={isAr ? 'إغلاق نموذج فتح الجلسة' : 'Close new session form'}
              className="text-slate-600 hover:text-slate-900"
            >
              <X aria-hidden="true" className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-6 gap-3">
            <div>
              <label htmlFor="att-new-section" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'الشعبة المستهدفة' : 'Target Section'}
              </label>
              <select
                id="att-new-section"
                value={newSessionSection}
                onChange={(e) => setNewSessionSection(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              >
                <option value="ALL">{isAr ? 'كل الشعب (ALL)' : 'All Sections (ALL)'}</option>
                {(selectedCourse?.sections ?? [])
                  .slice()
                  .sort()
                  .map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}
                    </option>
                  ))}
              </select>
            </div>
            <div>
              <label htmlFor="att-new-type" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'نوع الجلسة' : 'Session Type'}
              </label>
              <select
                id="att-new-type"
                value={newSessionType}
                onChange={(e) => setNewSessionType(e.target.value as AttendanceSessionType)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              >
                <option value="LECTURE">{isAr ? 'محاضرة علمية' : 'Lecture'}</option>
                <option value="SEMINAR">{isAr ? 'حلقة نقاش / سيمنار' : 'Seminar'}</option>
                <option value="LAB">{isAr ? 'مختبر / تطبيق عملي' : 'Lab'}</option>
              </select>
            </div>
            <div>
              <label htmlFor="att-new-qr-duration" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'مدة نافذة الـ QR (دقيقة)' : 'QR Duration (min)'}
              </label>
              <div className="space-y-1.5">
                <input
                  id="att-new-qr-duration"
                  type="number"
                  min={5}
                  max={240}
                  value={newQrDurationMinutes}
                  onChange={(e) => setNewQrDurationMinutes(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                />
                <div className="flex items-center gap-1">
                  {[15, 30, 45, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => setNewQrDurationMinutes(mins)}
                      className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded border transition-colors whitespace-nowrap ${
                        newQrDurationMinutes === mins
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-900 font-semibold'
                          : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      {formatNumberEn(mins)}m
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div>
              <label htmlFor="att-new-grace" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'مهلة التأخير (دقيقة)' : 'Late Grace (min)'}
              </label>
              <input
                id="att-new-grace"
                type="number"
                min={1}
                max={60}
                value={newGraceMinutes}
                onChange={(e) => setNewGraceMinutes(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="att-new-topic-ar" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'موضوع المحاضرة (عربي)' : 'Topic (Arabic)'}
              </label>
              <input
                id="att-new-topic-ar"
                type="text"
                value={newTopicAr}
                onChange={(e) => setNewTopicAr(e.target.value)}
                placeholder={isAr ? 'مثال: بروتوكولات التزامن' : 'Arabic topic'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
            <div>
              <label htmlFor="att-new-topic-en" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'موضوع المحاضرة (إنجليزي)' : 'Topic (English)'}
              </label>
              <input
                id="att-new-topic-en"
                type="text"
                value={newTopicEn}
                onChange={(e) => setNewTopicEn(e.target.value)}
                placeholder="e.g., Consensus Protocols"
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
              />
            </div>
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowNewSessionForm(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={openingSession}
              className="btn-brand px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              {openingSession
                ? isAr
                  ? 'جاري الفتح...'
                  : 'Opening...'
                : isAr
                  ? 'بدء الجلسة وتوليد QR للشعبة'
                  : 'Start Section Session & QR'}
            </button>
          </div>
        </form>
      )}

      {/* SUBVIEW 1: SESSIONS & LIVE ROSTER */}
      {subView === 'sessions' && (
        <div className="space-y-6">
          {/* Session Picker Strip */}
          {sessions.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center space-y-3">
              <QrCode className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-medium text-slate-800">
                {isAr
                  ? 'لا توجد جلسات حضور مسجلة لهذا المقرر في هذا الفصل'
                  : 'No attendance sessions recorded for this course and term'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isAr
                  ? 'افتح جلسة حضور جديدة لتوليد رمز QR دوّار للشعبة وإدارة سجل الحضور والغياب.'
                  : 'Open a new attendance session to project a section rotating QR code and manage the roster.'}
              </p>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="text-xs font-medium text-slate-600 shrink-0">
                  {isAr ? 'اختر الجلسة:' : 'Session:'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {sessions.map((s) => {
                    const active = s.id === selectedSessionId;
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSessionId(s.id)}
                        className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="font-mono tabular-nums">
                          #{formatNumberEn(s.sessionNumber)}
                        </span>
                        <span>·</span>
                        <span className="font-mono text-slate-700">{s.sectionCode}</span>
                        <span>·</span>
                        <span>{sessionTypeLabel(s.sessionType)}</span>
                        <span>·</span>
                        <span
                          className={
                            s.status === 'OPEN' ? 'text-emerald-700 font-semibold' : 'text-slate-500'
                          }
                        >
                          {s.status === 'OPEN'
                            ? isAr
                              ? 'مفتوحة'
                              : 'LIVE'
                            : isAr
                              ? 'معتمدة'
                              : 'Finalized'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {isSelectedSessionOpen && (
                <div className="flex items-center gap-2 text-xs text-slate-600 shrink-0">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      streamState === 'live' ? 'bg-emerald-600' : 'bg-amber-500'
                    }`}
                  />
                  <span>
                    {streamState === 'live'
                      ? isAr
                        ? 'بث مباشر للحضور'
                        : 'Live SSE Connected'
                      : isAr
                        ? 'مزامنة الجلسة'
                        : 'Syncing Stream'}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Selected Session Details */}
          {loadingDetail && !sessionDetail ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 space-y-3">
              <div className="h-5 w-48 bg-slate-100 rounded" />
              <div className="h-24 w-full bg-slate-50 rounded" />
            </div>
          ) : (
            sessionDetail && (
              <>
                {/* 4-Column Session KPI Strip */}
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">
                      {isAr ? 'قائمة الشعبة' : 'Section Roster'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {formatNumberEn(sessionDetail.session.totalRoster)}
                    </p>
                    <p className="mt-1 text-xs font-mono text-slate-500 truncate">
                      {sessionDetail.session.courseCode} · {sessionDetail.session.sectionCode} · #{formatNumberEn(sessionDetail.session.sessionNumber)}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">
                      {isAr ? 'الحضور والتأخير' : 'Present / Late'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-emerald-800">
                      {formatNumberEn(sessionDetail.session.presentCount)}{' '}
                      <span className="text-sm font-normal text-amber-700">
                        / {formatNumberEn(sessionDetail.session.lateCount)}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {isAr ? 'حاضر بالموعد / متأخر' : 'On-time / Late check-ins'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">
                      {isAr ? 'الغياب والأعذار' : 'Absent / Excused'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-red-700">
                      {formatNumberEn(sessionDetail.session.absentCount)}{' '}
                      <span className="text-sm font-normal text-sky-700">
                        / {formatNumberEn(sessionDetail.session.excusedCount)}
                      </span>
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {isAr ? 'بدون عذر / بعذر معتمد' : 'Unexcused / Approved excuse'}
                    </p>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <p className="text-xs font-medium text-slate-500">
                      {isAr ? 'طابور التحقق' : 'Verification Queue'}
                    </p>
                    <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                      {formatNumberEn(sessionDetail.session.pendingReviewCount)}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      {isAr
                        ? `مرصود للمراجعة: ${formatNumberEn(sessionDetail.session.flaggedCount)}`
                        : `Flagged: ${formatNumberEn(sessionDetail.session.flaggedCount)}`}
                    </p>
                  </div>
                </div>

                {/* Live QR Projection + Real-Time Instructor Scanner Console (Only when session is OPEN and user can manage) */}
                {sessionDetail.session.status === 'OPEN' && canManageSessions && (
                  <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
                    {/* Left: Rotating QR & 6-Digit Display for Course Section */}
                    <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <h4 className="text-sm font-semibold text-slate-900">
                              {isAr ? 'رمز الحضور الدوّار المباشر' : 'Live Section Rotating QR'}
                            </h4>
                            <span className="text-slate-500" aria-hidden="true">·</span>
                            <span className="font-mono text-xs font-semibold text-emerald-800">
                              {sessionDetail.session.sectionCode}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {isAr
                              ? `مشفّر ومقيد بالشعبة (${sessionDetail.session.sectionCode}) · يتجدد كل ${formatNumberEn(sessionDetail.session.rotationSeconds)} ثانية`
                              : `Section-bound (${sessionDetail.session.sectionCode}) · Rotates every ${formatNumberEn(sessionDetail.session.rotationSeconds)}s`}
                          </p>
                          {sessionSecondsLeft !== null && (
                            <p
                              className={`text-xs mt-1 font-medium ${
                                sessionSecondsLeft <= 120 ? 'text-amber-700' : 'text-emerald-800'
                              }`}
                            >
                              {isAr ? 'المتبقي لإغلاق نافذة الجلسة:' : 'Session Window Remaining:'}{' '}
                              <span className="font-mono tabular-nums font-bold">
                                {formatCountdown(sessionSecondsLeft)}
                              </span>
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => setProjectorOpen(true)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Expand className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'عرض مكبر' : 'Project'}</span>
                        </button>
                      </div>

                      {rotatingToken ? (
                        <div className="space-y-4 py-1">
                          <div className="flex flex-col sm:flex-row items-center gap-5">
                            <div className="p-2.5 rounded-lg border border-slate-200 bg-white shrink-0">
                              <img
                                src={rotatingToken.qrDataUrl}
                                alt={`Rotating attendance QR for ${rotatingToken.courseCode} ${rotatingToken.sectionCode}`}
                                className="w-36 h-36 object-contain"
                              />
                            </div>
                            <div className="flex-1 w-full space-y-3 text-center sm:text-start">
                              <div>
                                <span className="text-xs text-slate-500 block">
                                  {isAr ? 'رمز التحقق السريع (6 أرقام)' : '6-Digit Verification Code'}
                                </span>
                                <div className="mt-1 text-3xl font-bold font-mono tabular-nums tracking-[0.18em] text-slate-900">
                                  {rotatingToken.sixDigitCode}
                                </div>
                              </div>

                              <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                                <button
                                  type="button"
                                  onClick={copyQrToken}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                                >
                                  <Copy className="w-3.5 h-3.5 shrink-0" />
                                  <span>
                                    {copiedToken
                                      ? isAr
                                        ? 'تم النسخ'
                                        : 'Copied'
                                      : isAr
                                        ? 'نسخ رمز QR'
                                        : 'Copy QR Token'}
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>

                          <QrRotationCountdown
                            secondsLeft={secondsLeft}
                            rotationSeconds={rotatingToken.rotationSeconds}
                            autoRefresh={autoRefreshQr}
                            onToggleAutoRefresh={handleToggleAutoRefreshQr}
                            onRotateNow={() => fetchRotatingToken(selectedSessionId)}
                            rotating={rotatingNow}
                            isAr={isAr}
                            size="compact"
                          />
                        </div>
                      ) : (
                        <div className="py-10 text-center text-xs text-slate-500">
                          {isAr ? 'جاري توليد رمز QR المشفر...' : 'Generating rotating QR token...'}
                        </div>
                      )}
                    </div>

                    {/* Right: Real-Time Instructor Scanner Interface + Live Lifecycle Card + Finalize Controls */}
                    <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
                      <div className="space-y-3">
                        <div>
                          <h4 className="text-sm font-semibold text-slate-900">
                            {isAr
                              ? 'ماسح التحقق المباشر للأستاذ (كاميرا / صورة / QR / قيد)'
                              : 'Real-Time Instructor QR Scanner & Lifecycle Verifier'}
                          </h4>
                          <p className="text-xs text-slate-500 mt-0.5">
                            {isAr
                              ? 'امسح بطاقة الطالب عبر الكاميرا أو ارفع صورة QR أو أدخل رقم القيد للتحقق الفوري من الشعبة وحالة القيد'
                              : 'Verify student QR badges via webcam, image decode, or rapid Reg No entry with instant section & lifecycle checks'}
                          </p>
                        </div>

                        <LiveQrScanner
                          mode="student_badge"
                          isAr={isAr}
                          busy={scanningBadge}
                          onDetected={(val) => handleScanValue(val)}
                        />

                        {/* Latest Verified Student Inspection Card */}
                        {lastScanResult && (
                          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                            <div className="flex flex-wrap items-start justify-between gap-2">
                              <div>
                                <div className="flex flex-wrap items-center gap-2 text-xs">
                                  <span className="font-mono tabular-nums font-bold text-slate-900">
                                    {lastScanResult.registrationNo}
                                  </span>
                                  <span className="text-slate-500" aria-hidden="true">·</span>
                                  <span className="font-semibold text-slate-900">
                                    {isAr ? lastScanResult.fullNameAr : lastScanResult.fullNameEn}
                                  </span>
                                  <span className="text-slate-500" aria-hidden="true">·</span>
                                  <span className="font-mono text-emerald-800 font-medium">
                                    {lastScanResult.sectionCode}
                                  </span>
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {isAr ? lastScanResult.programNameAr : lastScanResult.programNameEn}
                                </div>
                              </div>

                              <div className="flex flex-col items-end gap-1 text-xs">
                                <div className="flex flex-wrap items-center justify-end gap-1.5">
                                  <span
                                    className={`font-semibold ${
                                      lastScanResult.verificationFlag === 'FLAGGED'
                                        ? 'text-red-700'
                                        : lastScanResult.status === 'LATE'
                                          ? 'text-amber-700'
                                          : 'text-emerald-800'
                                    }`}
                                  >
                                    {statusLabel(lastScanResult.status)}
                                  </span>
                                  <AttendanceVerificationBadge
                                    key={`${lastScanResult.recordId}-${lastScanResult.verificationFlag}-${lastScanResult.checkedInAt}`}
                                    flag={lastScanResult.verificationFlag}
                                    isAr={isAr}
                                    animateOnMount
                                  />
                                </div>
                                <div className="text-[11px] font-mono tabular-nums text-slate-600">
                                  {formatDateTimeEn(lastScanResult.checkedInAt, isAr, {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                    second: '2-digit',
                                  })}
                                </div>
                              </div>
                            </div>

                            <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200/80 text-[11px]">
                              <div>
                                <span className="text-slate-500 block">
                                  {isAr ? 'حالة المسار الأكاديمي' : 'Lifecycle State'}
                                </span>
                                <span className="font-semibold text-slate-900">
                                  {isAr
                                    ? LIFECYCLE_LABELS[lastScanResult.studentLifecycleState]?.ar ??
                                      lastScanResult.studentLifecycleState
                                    : LIFECYCLE_LABELS[lastScanResult.studentLifecycleState]?.en ??
                                      lastScanResult.studentLifecycleState}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500 block">
                                  {isAr ? 'الإنذارات الأكاديمية' : 'Academic Warnings'}
                                </span>
                                <span className="font-mono tabular-nums font-semibold text-slate-900">
                                  {formatNumberEn(lastScanResult.academicWarningsCount)} /{' '}
                                  {formatNumberEn(lastScanResult.maxAcademicWarnings)}
                                </span>
                              </div>
                              <div>
                                <span className="text-slate-500 block">
                                  {isAr ? 'الغياب في المقرر' : 'Course Absence %'}
                                </span>
                                <span
                                  className={`font-mono tabular-nums font-semibold ${
                                    lastScanResult.isBarredFromExam ? 'text-red-700' : 'text-slate-900'
                                  }`}
                                >
                                  {formatNumberEn(lastScanResult.currentAbsencePercentage, {
                                    minimumFractionDigits: 1,
                                    maximumFractionDigits: 1,
                                  })}%
                                  {lastScanResult.isBarredFromExam
                                    ? ` (${isAr ? 'محروم' : 'Barred'})`
                                    : ''}
                                </span>
                              </div>
                            </div>

                            {(lastScanResult.lifecycleNoticeAr || lastScanResult.lifecycleNoticeEn) && (
                              <div className="rounded border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900">
                                {isAr
                                  ? lastScanResult.lifecycleNoticeAr
                                  : lastScanResult.lifecycleNoticeEn}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={scanningBadge}
                                  onClick={() =>
                                    void handleScanValue(lastScanResult.registrationNo, 'PRESENT')
                                  }
                                  className="rounded border border-emerald-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50"
                                >
                                  {isAr ? 'تثبيت حاضر' : 'Mark Present'}
                                </button>
                                <button
                                  type="button"
                                  disabled={scanningBadge}
                                  onClick={() =>
                                    void handleScanValue(lastScanResult.registrationNo, 'LATE')
                                  }
                                  className="rounded border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-800 hover:bg-amber-50"
                                >
                                  {isAr ? 'تثبيت متأخر' : 'Mark Late'}
                                </button>
                                <button
                                  type="button"
                                  disabled={scanningBadge}
                                  onClick={() =>
                                    void handleScanValue(lastScanResult.registrationNo, 'FLAGGED')
                                  }
                                  className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                                >
                                  {isAr ? 'إشارة للمراجعة' : 'Flag Mismatch'}
                                </button>
                              </div>
                              {onSelectStudentProfile && (
                                <button
                                  type="button"
                                  onClick={() => onSelectStudentProfile(lastScanResult.studentId)}
                                  className="text-[11px] font-medium text-emerald-800 hover:underline whitespace-nowrap"
                                >
                                  {isAr ? 'فتح ملف الطالب' : 'Open Student Profile'}
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Compact Live Verification Stream Feed */}
                        {recentScans.length > 0 && (
                          <div className="space-y-1">
                            <div className="text-[11px] font-medium text-slate-500">
                              {isAr ? 'آخر عمليات التحقق المباشرة:' : 'Recent Live Verifications:'}
                            </div>
                            <div className="divide-y divide-slate-100 rounded border border-slate-200 bg-white">
                              {recentScans.slice(0, 4).map((item) => (
                                <div
                                  key={item.id}
                                  className="px-3 py-1.5 text-[11px] flex items-center justify-between gap-2"
                                >
                                  <div className="truncate">
                                    <span className="font-mono font-semibold text-slate-900">
                                      {item.registrationNo}
                                    </span>{' '}
                                    <span className="text-slate-600">{item.name}</span>{' '}
                                    <span className="font-mono text-slate-600">· {item.sectionCode}</span>
                                  </div>
                                  <div className="flex items-center gap-2 shrink-0">
                                    <span
                                      className={`font-medium ${
                                        item.verificationFlag === 'FLAGGED'
                                          ? 'text-red-700'
                                          : item.status === 'LATE'
                                            ? 'text-amber-700'
                                            : 'text-emerald-800'
                                      }`}
                                    >
                                      {statusLabel(item.status)}
                                    </span>
                                    <AttendanceVerificationBadge
                                      flag={item.verificationFlag}
                                      isAr={isAr}
                                      compact
                                      animateOnMount
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="border-t border-slate-100 pt-4 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-xs text-slate-600 space-y-0.5">
                          <div className="font-medium text-slate-800">
                            {isAr
                              ? 'اعتماد الجلسة ومزامنة القرار 501 ومسار الطالب'
                              : 'Finalize Session & Sync Decree 501 + Lifecycle'}
                          </div>
                          <div className="text-slate-500">
                            {isAr
                              ? 'تُحدث نسب الغياب، الحرمان (>25%)، والإنذارات الأكاديمية تلقائياً فور الاعتماد.'
                              : 'Absence %, >25% exam barring, and academic warnings sync to Student Lifecycle on finalize.'}
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {confirmCancelSessionId === sessionDetail.session.id ? (
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-2.5 py-1.5 text-xs">
                              <span className="font-medium text-red-900">
                                {isAr ? 'تأكيد إلغاء الجلسة؟' : 'Cancel session?'}
                              </span>
                              <button
                                type="button"
                                disabled={cancellingSession}
                                onClick={() => handleCancelOpenSession(sessionDetail.session.id)}
                                className="rounded border border-red-700 bg-red-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-800 disabled:opacity-50"
                              >
                                {cancellingSession ? '...' : isAr ? 'نعم' : 'Yes'}
                              </button>
                              <button
                                type="button"
                                disabled={cancellingSession}
                                onClick={() => setConfirmCancelSessionId(null)}
                                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                              >
                                {isAr ? 'تراجع' : 'No'}
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmCancelSessionId(sessionDetail.session.id)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{isAr ? 'إلغاء الجلسة المفتوحة' : 'Cancel Session'}</span>
                            </button>
                          )}

                          {sessionDetail.session.pendingReviewCount > 0 && (
                            <button
                              type="button"
                              disabled={confirmingAll}
                              onClick={handleConfirmAllPending}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3.5 py-2 text-xs font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                {confirmingAll
                                  ? isAr
                                    ? 'جاري التأكيد...'
                                    : 'Confirming...'
                                  : isAr
                                    ? `تأكيد المعلّقين (${formatNumberEn(sessionDetail.session.pendingReviewCount)})`
                                    : `Confirm Pending (${formatNumberEn(sessionDetail.session.pendingReviewCount)})`}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => setFinalizeModalOpen(true)}
                            className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                          >
                            <CalendarCheck2 className="w-3.5 h-3.5 shrink-0" />
                            <span>
                              {isAr ? 'اعتماد الجلسة ومزامنة 501' : 'Finalize & Sync Decree 501'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* Manual Override & Verification Roster Table */}
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        {isAr
                          ? 'كشف الحضور والرصد اليدوي للطلبة بدون أجهزة (مزامنة القرار 501)'
                          : 'Manual Roster Fallback (Absent Devices) & Verification'}
                      </h4>
                      <p className="text-xs text-slate-500 mt-0.5">
                        {sessionDetail.session.topicAr || sessionDetail.session.topicEn
                          ? isAr
                            ? `${sessionDetail.session.topicAr || sessionDetail.session.topicEn} · يتزامن أي تعديل يدوي مباشرة مع سجل القرار 501`
                            : `${sessionDetail.session.topicEn || sessionDetail.session.topicAr} · Manual P/L/A/E overrides sync directly to Decree 501`
                          : isAr
                            ? `جلسة رقم ${formatNumberEn(sessionDetail.session.sessionNumber)} · ${formatDateTimeEn(sessionDetail.session.openedAt, isAr)} · يتزامن التعديل اليدوي تلقائياً مع القرار 501`
                            : `Session #${formatNumberEn(sessionDetail.session.sessionNumber)} · ${formatDateTimeEn(sessionDetail.session.openedAt, isAr)} · Manual P/L/A/E overrides sync directly to Decree 501`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-2.5 pointer-events-none" />
                        <input
                          type="text"
                          value={rosterSearch}
                          onChange={(e) => setRosterSearch(e.target.value)}
                          aria-label={isAr ? 'بحث في كشف الحضور برقم القيد أو الاسم' : 'Search roster by registration number or name'}
                          placeholder={isAr ? 'بحث برقم القيد أو الاسم...' : 'Search Reg No or name...'}
                          className="rounded-lg border border-slate-300 ps-8 pe-3 py-1.5 text-xs w-52 placeholder:text-slate-500"
                        />
                      </div>

                      <div role="group" aria-label={isAr ? 'تصفية كشف الحضور حسب الحالة' : 'Filter roster by status'} className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
                        {(
                          [
                            { id: 'ALL', ar: 'الكل', en: 'All' },
                            { id: 'PRESENT', ar: 'حاضر', en: 'Present' },
                            { id: 'LATE', ar: 'متأخر', en: 'Late' },
                            { id: 'ABSENT', ar: 'غائب', en: 'Absent' },
                            { id: 'EXCUSED', ar: 'بعذر', en: 'Excused' },
                            { id: 'PENDING_REVIEW', ar: 'قيد التأكيد', en: 'Pending' },
                            { id: 'FLAGGED', ar: 'مرصود', en: 'Flagged' },
                          ] as const
                        ).map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            aria-pressed={rosterFilter === f.id}
                            onClick={() => setRosterFilter(f.id)}
                            className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                              rosterFilter === f.id
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            {isAr ? f.ar : f.en}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {filteredRecords.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      {isAr
                        ? 'لا توجد سجلات مطابقة لمعايير التصفية الحالية.'
                        : 'No roster records match the current filter.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                            <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب والشعبة' : 'Student & Section'}</th>
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الوسيلة والتوقيت' : 'Method & Time'}</th>
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'التحقق' : 'Verification'}</th>
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'المسار والإنذارات' : 'Lifecycle & Warnings'}</th>
                            <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'نسبة الغياب الكلية' : 'Course Absence %'}</th>
                            <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'تعديل يدوي وتأكيد' : 'Manual Override'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {filteredRecords.map((rec) => {
                            const isLocked = rec.gradeStatus === GradeStatus.LOCKED_BY_COLLEGE;
                            const isSaving = savingRecordId === rec.id;
                            const statusTone =
                              rec.status === 'PRESENT'
                                ? 'text-emerald-800'
                                : rec.status === 'LATE'
                                  ? 'text-amber-800'
                                  : rec.status === 'EXCUSED'
                                    ? 'text-sky-800'
                                    : 'text-red-700';

                            return (
                              <tr key={rec.id} className="hover:bg-slate-50/70">
                                <td className="py-3 px-4">
                                  <div className="flex flex-col">
                                    <div className="flex flex-wrap items-center gap-2">
                                      <span className="font-mono tabular-nums font-semibold text-slate-900">
                                        {rec.registrationNo}
                                      </span>
                                      <span className="text-slate-500" aria-hidden="true">·</span>
                                      {editingSectionEnrollmentId === rec.enrollmentId ? (
                                        <select
                                          autoFocus
                                          disabled={isSaving}
                                          value={rec.sectionCode}
                                          aria-label={isAr ? `تغيير شعبة ${rec.fullNameAr}` : `Change section for ${rec.fullNameEn}`}
                                          onChange={(e) =>
                                            void handleUpdateEnrollmentSection(rec, e.target.value)
                                          }
                                          onBlur={() => setEditingSectionEnrollmentId(null)}
                                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] font-mono"
                                        >
                                          {Array.from(
                                            new Set([
                                              ...(selectedCourse?.sections ?? ['SEC-A']),
                                              'SEC-A',
                                              'SEC-B',
                                              'SEC-C',
                                              'LAB-1',
                                            ])
                                          )
                                            .sort()
                                            .map((sec) => (
                                              <option key={sec} value={sec}>
                                                {sec}
                                              </option>
                                            ))}
                                        </select>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={!canManageSessions || isLocked}
                                          onClick={() =>
                                            setEditingSectionEnrollmentId(rec.enrollmentId)
                                          }
                                          title={
                                            canManageSessions && !isLocked
                                              ? isAr
                                                ? 'تغيير الشعبة'
                                                : 'Change section'
                                              : undefined
                                          }
                                          className="font-mono text-[11px] text-slate-600 hover:text-emerald-800 disabled:hover:text-slate-600"
                                        >
                                          {rec.sectionCode}
                                        </button>
                                      )}
                                      {isLocked && (
                                        <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                                          <Lock className="w-3 h-3" />
                                          {isAr ? 'درجة مقفلة' : 'Locked'}
                                        </span>
                                      )}
                                    </div>
                                    {onSelectStudentProfile ? (
                                      <button
                                        type="button"
                                        onClick={() => onSelectStudentProfile(rec.studentId)}
                                        className="text-start text-slate-800 hover:text-emerald-800 hover:underline font-medium mt-0.5"
                                      >
                                        {isAr ? rec.fullNameAr : rec.fullNameEn}
                                      </button>
                                    ) : (
                                      <span className="text-slate-800 font-medium mt-0.5">
                                        {isAr ? rec.fullNameAr : rec.fullNameEn}
                                      </span>
                                    )}
                                    {editingNoteRecordId === rec.id ? (
                                      <div className="mt-1.5 flex items-center gap-1.5">
                                        <input
                                          type="text"
                                          value={noteDraft}
                                          onChange={(e) => setNoteDraft(e.target.value)}
                                          aria-label={isAr ? `ملاحظة للطالب ${rec.fullNameAr}` : `Note for ${rec.fullNameEn}`}
                                          placeholder={isAr ? 'ملاحظة...' : 'Note...'}
                                          className="rounded border border-slate-300 px-2 py-1 text-[11px] w-48"
                                        />
                                        <button
                                          type="button"
                                          disabled={isSaving}
                                          onClick={() =>
                                            handleOverrideRecord(rec, { notes: noteDraft })
                                          }
                                          className="rounded bg-slate-900 px-2 py-1 text-[11px] text-white"
                                        >
                                          {isAr ? 'حفظ' : 'Save'}
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingNoteRecordId(null)}
                                          aria-label={isAr ? 'إلغاء تحرير الملاحظة' : 'Cancel note edit'}
                                          className="text-slate-500 hover:text-slate-800"
                                        >
                                          <X aria-hidden="true" className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    ) : (
                                      rec.notes && (
                                        <span className="text-[11px] text-slate-500 mt-0.5">
                                          {rec.notes}
                                        </span>
                                      )
                                    )}
                                  </div>
                                </td>

                                <td className="py-3 px-3">
                                  <span className={`font-semibold ${statusTone}`}>
                                    {statusLabel(rec.status)}
                                  </span>
                                </td>

                                <td className="py-3 px-3 text-slate-600">
                                  <div>{methodLabel(rec.checkInMethod)}</div>
                                  {rec.checkedInAt && (
                                    <div className="font-mono tabular-nums text-[11px] text-slate-600">
                                      {formatDateTimeEn(rec.checkedInAt, isAr, {
                                        hour: '2-digit',
                                        minute: '2-digit',
                                      })}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-3">
                                  <AttendanceVerificationBadge
                                    flag={rec.verificationFlag}
                                    isAr={isAr}
                                  />
                                  {rec.verificationFlag === 'FLAGGED' && rec.recalcFlaggedExcuseId && (
                                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                                      <span className="text-[11px] font-medium text-amber-800">
                                        {isAr ? 'عذر رقمي · إعادة احتساب' : 'Excuse · Recalc Flagged'}
                                      </span>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const matched = excuses.find(
                                            (e) => e.id === rec.recalcFlaggedExcuseId
                                          );
                                          if (matched?.hasCertificate) {
                                            setPreviewCertExcuse(matched);
                                          } else {
                                            setSubView('excuses');
                                          }
                                        }}
                                        className="text-[11px] font-medium text-emerald-800 hover:underline whitespace-nowrap"
                                      >
                                        {isAr ? 'مراجعة الشهادة' : 'Review Cert'}
                                      </button>
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-3">
                                  <div
                                    className={`text-[11px] font-medium ${
                                      rec.studentLifecycleState === StudentLifecycleState.DISMISSED_ACADEMIC ||
                                      rec.studentLifecycleState === StudentLifecycleState.DISMISSED_PLAGIARISM
                                        ? 'text-red-700 font-semibold'
                                        : rec.studentLifecycleState === StudentLifecycleState.SUSPENDED ||
                                            rec.studentLifecycleState === StudentLifecycleState.INTERRUPTED
                                          ? 'text-amber-700'
                                          : 'text-slate-800'
                                    }`}
                                  >
                                    {isAr
                                      ? LIFECYCLE_LABELS[rec.studentLifecycleState]?.ar ??
                                        rec.studentLifecycleState
                                      : LIFECYCLE_LABELS[rec.studentLifecycleState]?.en ??
                                        rec.studentLifecycleState}
                                  </div>
                                  <div className="text-[11px] font-mono tabular-nums text-slate-500 mt-0.5">
                                    {isAr ? 'إنذارات:' : 'Warnings:'}{' '}
                                    <span
                                      className={
                                        rec.academicWarningsCount >=
                                        (sessionDetail.policy.maxAcademicWarnings || 3)
                                          ? 'text-red-700 font-semibold'
                                          : rec.academicWarningsCount > 0
                                            ? 'text-amber-700 font-semibold'
                                            : 'text-slate-700'
                                      }
                                    >
                                      {formatNumberEn(rec.academicWarningsCount)}/
                                      {formatNumberEn(sessionDetail.policy.maxAcademicWarnings || 3)}
                                    </span>
                                  </div>
                                </td>

                                <td className="py-3 px-3 text-end font-mono tabular-nums">
                                  <div
                                    className={
                                      rec.isBarredFromExam
                                        ? 'font-bold text-red-700'
                                        : rec.currentAbsencePercentage >
                                            sessionDetail.policy.absenceWarningPct
                                          ? 'font-semibold text-amber-700'
                                          : 'text-slate-800'
                                    }
                                  >
                                    {formatNumberEn(rec.currentAbsencePercentage, {
                                      minimumFractionDigits: 1,
                                      maximumFractionDigits: 1,
                                    })}%
                                  </div>
                                  {rec.isBarredFromExam && (
                                    <div className="text-[11px] font-sans text-red-700">
                                      {isAr ? 'محروم (>25%)' : 'Barred (>25%)'}
                                    </div>
                                  )}
                                </td>

                                <td className="py-3 px-4 text-end">
                                  {canManageSessions && !isLocked ? (
                                    <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                      <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5">
                                        {(
                                          [
                                            { code: 'PRESENT', short: 'P', titleAr: 'حاضر', titleEn: 'Present' },
                                            { code: 'LATE', short: 'L', titleAr: 'متأخر', titleEn: 'Late' },
                                            { code: 'ABSENT', short: 'A', titleAr: 'غائب', titleEn: 'Absent' },
                                            { code: 'EXCUSED', short: 'E', titleAr: 'بعذر', titleEn: 'Excused' },
                                          ] as const
                                        ).map((opt) => (
                                          <button
                                            key={opt.code}
                                            type="button"
                                            disabled={isSaving}
                                            title={isAr ? opt.titleAr : opt.titleEn}
                                            onClick={() =>
                                              handleOverrideRecord(rec, { status: opt.code })
                                            }
                                            className={`px-2 py-1 text-[11px] font-mono font-semibold rounded transition-colors ${
                                              rec.status === opt.code
                                                ? opt.code === 'PRESENT'
                                                  ? 'bg-emerald-700 text-white'
                                                  : opt.code === 'LATE'
                                                    ? 'bg-amber-600 text-white'
                                                    : opt.code === 'EXCUSED'
                                                      ? 'bg-sky-700 text-white'
                                                      : 'bg-red-700 text-white'
                                                : 'text-slate-600 hover:bg-white'
                                            }`}
                                          >
                                            {opt.short}
                                          </button>
                                        ))}
                                      </div>

                                      <button
                                        type="button"
                                        disabled={isSaving}
                                        title={isAr ? 'تأكيد التحقق' : 'Verify attendance'}
                                        onClick={() =>
                                          handleOverrideRecord(rec, { verificationFlag: 'VERIFIED' })
                                        }
                                        className={`inline-flex items-center justify-center rounded border px-2 py-1 text-[11px] transition-all duration-150 active:scale-90 ${
                                          rec.verificationFlag === 'VERIFIED'
                                            ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                            : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                        }`}
                                      >
                                        {rec.verificationFlag === 'VERIFIED' ? (
                                          <AnimatedTaskCheckmark
                                            checked
                                            size="xs"
                                            className="!w-3.5 !h-3.5"
                                          />
                                        ) : (
                                          <Check className="w-3 h-3" />
                                        )}
                                      </button>

                                      <button
                                        type="button"
                                        disabled={isSaving}
                                        title={isAr ? 'وضع علامة للمراجعة' : 'Flag mismatch'}
                                        onClick={() =>
                                          handleOverrideRecord(rec, {
                                            verificationFlag:
                                              rec.verificationFlag === 'FLAGGED'
                                                ? 'VERIFIED'
                                                : 'FLAGGED',
                                          })
                                        }
                                        className={`inline-flex items-center justify-center rounded border px-2 py-1 text-[11px] transition-all duration-150 active:scale-90 ${
                                          rec.verificationFlag === 'FLAGGED'
                                            ? 'border-red-300 bg-red-50 text-red-700'
                                            : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                                        }`}
                                      >
                                        <Flag
                                          className={`w-3 h-3 ${
                                            rec.verificationFlag === 'FLAGGED'
                                              ? 'animate-flag-nudge'
                                              : ''
                                          }`}
                                        />
                                      </button>

                                      <button
                                        type="button"
                                        disabled={isSaving}
                                        onClick={() => {
                                          setEditingNoteRecordId(rec.id);
                                          setNoteDraft(rec.notes ?? '');
                                        }}
                                        className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-600 hover:bg-slate-50"
                                      >
                                        {isAr ? 'ملاحظة' : 'Note'}
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-[11px] text-slate-600">
                                      {isLocked
                                        ? isAr
                                          ? 'مقفل من الكلية'
                                          : 'College Locked'
                                        : isAr
                                          ? 'قراءة فقط'
                                          : 'Read-only'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              </>
            )
          )}
        </div>
      )}

      {/* SUBVIEW 2: EXCUSE PETITIONS QUEUE */}
      {subView === 'excuses' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'مراجعة طلبات أعذار الغياب (طبي / مهمة رسمية / طارئ)'
                  : 'Digital Absence Excuse Petitions'}
              </h4>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'قبول العذر يحول حالة الطالب في الجلسة إلى «بعذر» ويعيد احتساب نسبة الغياب وحالة الحرمان تلقائياً.'
                  : 'Approving an excuse converts the record to EXCUSED and recalculates Decree 501 barring status.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={excuseSearch}
                  onChange={(e) => setExcuseSearch(e.target.value)}
                  aria-label={isAr ? 'بحث في طلبات الأعذار بالطالب أو المقرر' : 'Search excuse petitions by student or course'}
                  placeholder={isAr ? 'بحث بالطالب أو المقرر...' : 'Search student or course...'}
                  className="rounded-lg border border-slate-300 ps-8 pe-3 py-1.5 text-xs w-52 placeholder:text-slate-500"
                />
              </div>
              <div role="group" aria-label={isAr ? 'تصفية طلبات الأعذار حسب الحالة' : 'Filter excuse petitions by status'} className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'PENDING', ar: 'قيد المراجعة', en: 'Pending' },
                    { id: 'APPROVED', ar: 'مقبولة', en: 'Approved' },
                    { id: 'REJECTED', ar: 'مرفوضة', en: 'Rejected' },
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={excuseStatusFilter === tab.id}
                    onClick={() => setExcuseStatusFilter(tab.id)}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      excuseStatusFilter === tab.id
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? tab.ar : tab.en}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {filteredExcuses.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد طلبات أعذار مطابقة في هذه القائمة.'
                : 'No excuse petitions found for this filter.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-200">
              {filteredExcuses.map((ex) => {
                const isResolving =
                  resolvingExcuseId === ex.id || recalculatingExcuseId === ex.id;
                return (
                  <div key={ex.id} className="p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {ex.registrationNo}
                        </span>
                        <span className="text-slate-500" aria-hidden="true">·</span>
                        <span className="font-medium text-slate-900">
                          {isAr ? ex.studentNameAr : ex.studentNameEn}
                        </span>
                        <span className="text-slate-500" aria-hidden="true">·</span>
                        <span className="font-mono text-slate-700">
                          {ex.courseCode} ({isAr ? `جلسة #${formatNumberEn(ex.sessionNumber)}` : `Session #${formatNumberEn(ex.sessionNumber)}`})
                        </span>
                        <span className="text-slate-500" aria-hidden="true">·</span>
                        <span className="text-slate-600">
                          {ex.category === 'MEDICAL'
                            ? isAr
                              ? 'عذر طبي'
                              : 'Medical'
                            : ex.category === 'OFFICIAL_MISSION'
                              ? isAr
                                ? 'مهمة رسمية'
                                : 'Official Mission'
                              : isAr
                                ? 'ظرف طارئ'
                                : 'Emergency'}
                        </span>
                        <span className="text-slate-500" aria-hidden="true">·</span>
                        <span
                          className={`font-semibold ${
                            ex.status === 'APPROVED'
                              ? 'text-emerald-800'
                              : ex.status === 'REJECTED'
                                ? 'text-red-700'
                                : 'text-amber-700'
                          }`}
                        >
                          {ex.status === 'APPROVED'
                            ? isAr
                              ? 'مقبول'
                              : 'Approved'
                            : ex.status === 'REJECTED'
                              ? isAr
                                ? 'مرفوض'
                                : 'Rejected'
                              : isAr
                                ? 'قيد المراجعة'
                                : 'Pending'}
                        </span>
                        {ex.recalculationFlagged && ex.status === 'PENDING' && (
                          <>
                            <span className="text-slate-500" aria-hidden="true">·</span>
                            <span className="font-semibold text-red-700">
                              {isAr ? 'مرصود لإعادة الاحتساب' : 'Recalculation Flagged'}
                            </span>
                          </>
                        )}
                      </div>

                      <p className="text-xs text-slate-700 leading-relaxed">{ex.details}</p>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
                        {(ex.startDate || ex.endDate) && (
                          <span className="font-mono tabular-nums text-slate-700">
                            {isAr ? 'الأيام المتأثرة:' : 'Affected days:'}{' '}
                            {ex.startDate === ex.endDate
                              ? ex.startDate
                              : `${ex.startDate ?? ''} – ${ex.endDate ?? ''}`}{' '}
                            ({formatNumberEn(ex.affectedCount || 1)}{' '}
                            {isAr ? 'جلسات' : 'sessions'})
                          </span>
                        )}
                        {ex.attachmentRef && (
                          <span>
                            {isAr ? 'المرجع/المستند:' : 'Reference:'}{' '}
                            <span className="font-mono text-slate-700">{ex.attachmentRef}</span>
                          </span>
                        )}
                        {ex.hasCertificate && (
                          <button
                            type="button"
                            onClick={() => setPreviewCertExcuse(ex)}
                            className="inline-flex items-center gap-1 font-medium text-emerald-800 hover:underline whitespace-nowrap"
                          >
                            <Eye className="w-3 h-3 shrink-0" />
                            <span>
                              {isAr ? 'معاينة الشهادة:' : 'View Certificate:'}{' '}
                              {ex.certificateFileName || (isAr ? 'مرفق رقمي' : 'Certificate')}
                            </span>
                            {ex.certificateSha256 && (
                              <span className="font-mono text-[10px] text-slate-500">
                                ({ex.certificateSha256.slice(0, 8)}…)
                              </span>
                            )}
                          </button>
                        )}
                        <span className="font-mono tabular-nums">
                          {formatDateTimeEn(ex.createdAt, isAr)}
                        </span>
                        {ex.recalculatedAt && (
                          <span className="font-mono tabular-nums text-emerald-800">
                            {isAr ? 'أعيد الاحتساب:' : 'Recalculated:'}{' '}
                            {formatDateTimeEn(ex.recalculatedAt, isAr)}
                          </span>
                        )}
                        {ex.reviewerNotes && (
                          <span>
                            {isAr ? 'ملاحظة المراجع:' : 'Reviewer note:'} {ex.reviewerNotes}
                          </span>
                        )}
                      </div>
                    </div>

                    {ex.status === 'PENDING' && canResolveExcuses && (
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shrink-0">
                        <input
                          type="text"
                          value={reviewerNotesMap[ex.id] ?? ''}
                          onChange={(e) =>
                            setReviewerNotesMap((prev) => ({ ...prev, [ex.id]: e.target.value }))
                          }
                          aria-label={isAr ? `ملاحظة المراجع لعذر ${ex.studentNameAr}` : `Reviewer note for ${ex.studentNameEn}`}
                          placeholder={isAr ? 'ملاحظة القرار (اختياري)...' : 'Reviewer note (optional)...'}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs w-52"
                        />
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => handleRecalculateExcuse(ex)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {recalculatingExcuseId === ex.id
                              ? isAr
                                ? 'جاري إعادة الاحتساب...'
                                : 'Recalculating...'
                              : isAr
                                ? 'قبول وإعادة احتساب الغياب'
                                : 'Recalculate Absence Status'}
                          </span>
                        </button>
                        <button
                          type="button"
                          disabled={isResolving}
                          onClick={() => handleResolveExcuse(ex, 'REJECTED')}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-red-300 bg-white px-3.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <XCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'رفض' : 'Reject'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Full-Screen Classroom QR Projector Modal */}
      {projectorOpen && rotatingToken && sessionDetail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-projector-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setProjectorOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-8 space-y-6 text-center shadow-2xl">
            <div className="flex items-start justify-between gap-4 text-start">
              <div>
                <div className="text-xs font-mono text-emerald-800 font-semibold">
                  {sessionDetail.session.courseCode} · {sessionDetail.session.sectionCode} · #{formatNumberEn(sessionDetail.session.sessionNumber)}
                </div>
                <h3 id="attendance-projector-modal-title" className="text-lg font-bold text-slate-900 mt-0.5">
                  {isAr ? sessionDetail.session.courseTitleAr : sessionDetail.session.courseTitleEn}
                </h3>
                <p className="text-xs text-slate-600 mt-0.5">
                  {isAr
                    ? 'امسح رمز QR أو أدخل الرمز السداسي من بوابة الطالب لتسجيل الحضور'
                    : 'Scan QR or enter the 6-digit code in the Student Portal to check in'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProjectorOpen(false)}
                aria-label={isAr ? 'إغلاق شاشة العرض' : 'Close projector modal'}
                className="rounded-lg border border-slate-300 p-2 text-slate-600 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mx-auto w-fit p-4 rounded-xl border border-slate-200 bg-white">
              <img
                src={rotatingToken.qrDataUrl}
                alt="Classroom Attendance QR Code"
                className="w-64 h-64 object-contain"
              />
            </div>

            <div>
              <div className="text-xs text-slate-500">
                {isAr ? 'رمز الجلسة الدوّار' : 'Rotating 6-Digit Code'}
              </div>
              <div className="mt-1 text-5xl font-bold font-mono tabular-nums tracking-[0.22em] text-slate-900">
                {rotatingToken.sixDigitCode}
              </div>
            </div>

            <div className="space-y-3">
              {sessionSecondsLeft !== null && (
                <div className="flex items-center justify-between text-xs text-slate-600 border-b border-slate-100 pb-2">
                  <span>{isAr ? 'الوقت المتبقي لإغلاق نافذة التحضير بالـ QR' : 'Session QR Window Remaining'}</span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      sessionSecondsLeft <= 120 ? 'text-amber-700' : 'text-emerald-800'
                    }`}
                  >
                    {formatCountdown(sessionSecondsLeft)}
                  </span>
                </div>
              )}
              <QrRotationCountdown
                secondsLeft={secondsLeft}
                rotationSeconds={rotatingToken.rotationSeconds}
                autoRefresh={autoRefreshQr}
                onToggleAutoRefresh={handleToggleAutoRefreshQr}
                onRotateNow={() => fetchRotatingToken(selectedSessionId)}
                rotating={rotatingNow}
                isAr={isAr}
                size="projector"
              />
            </div>
          </div>
        </div>
      )}

      {/* Finalize Session & Decree 501 Sync Confirmation Modal */}
      {finalizeModalOpen && sessionDetail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="attendance-finalize-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !finalizing) setFinalizeModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xl">
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <ShieldAlert className="w-5 h-5 text-emerald-800 shrink-0" aria-hidden="true" />
                <h4 id="attendance-finalize-modal-title" className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'تأكيد اعتماد الجلسة ومزامنة القرار 501'
                    : 'Confirm Session Finalization & Decree 501 Sync'}
                </h4>
              </div>
              <button
                type="button"
                disabled={finalizing}
                onClick={() => setFinalizeModalOpen(false)}
                aria-label={isAr ? 'إغلاق نافذة التأكيد' : 'Close confirmation dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs text-slate-700">
              <p>
                {isAr
                  ? `سيتم إغلاق الجلسة رقم #${formatNumberEn(sessionDetail.session.sessionNumber)} للمقرر (${sessionDetail.session.courseCode}) وإعادة احتساب نسب الغياب لجميع الطلبة غير المقفلة درجاتهم.`
                  : `Session #${formatNumberEn(sessionDetail.session.sessionNumber)} for ${sessionDetail.session.courseCode} will be finalized and absence percentages recalculated for all non-locked enrollments.`}
              </p>

              <div className="grid grid-cols-2 gap-3 bg-slate-50 rounded-lg border border-slate-200 p-3">
                <div>
                  <span className="text-slate-500 block">
                    {isAr ? 'تأكيد تلقائي للمعلقين' : 'Pending Auto-Verified'}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatNumberEn(finalizePreview.pendingAutoConfirm)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">
                    {isAr ? 'سجلات مقفلة (مستثناة)' : 'College-Locked (Skipped)'}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {formatNumberEn(finalizePreview.lockedSkipped)}
                  </span>
                </div>
              </div>

              {finalizePreview.newlyWarned.length > 0 && (
                <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1">
                  <div className="font-semibold text-amber-900 flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>
                      {isAr
                        ? `طلبة سيتجاوزون عتبة التنبيه المبكر (>${formatNumberEn(sessionDetail.policy.absenceWarningPct)}%):`
                        : `Students exceeding early warning threshold (>${formatNumberEn(sessionDetail.policy.absenceWarningPct)}%):`}
                    </span>
                  </div>
                  <ul className="space-y-0.5 text-amber-900">
                    {finalizePreview.newlyWarned.map((s) => (
                      <li key={s.regNo} className="font-mono tabular-nums">
                        {s.regNo} · {s.name} ({formatNumberEn(s.pct)}%)
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {finalizePreview.newlyBarred.length > 0 && (
                <div className="rounded-lg border border-red-200 bg-red-50 p-3 space-y-1">
                  <div className="font-semibold text-red-900 flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 shrink-0" />
                    <span>
                      {isAr
                        ? `طلبة سيتجاوزون حد الحرمان (>${formatNumberEn(sessionDetail.policy.maxAbsencePct)}%):`
                        : `Students exceeding barring limit (>${formatNumberEn(sessionDetail.policy.maxAbsencePct)}%):`}
                    </span>
                  </div>
                  <ul className="space-y-0.5 text-red-900">
                    {finalizePreview.newlyBarred.map((s) => (
                      <li key={s.regNo} className="font-mono tabular-nums">
                        {s.regNo} · {s.name} ({formatNumberEn(s.pct)}%)
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={finalizing}
                onClick={() => setFinalizeModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={finalizing}
                onClick={handleFinalizeSession}
                className="btn-brand px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
              >
                {finalizing
                  ? isAr
                    ? 'جاري الاعتماد والمزامنة...'
                    : 'Finalizing & Syncing...'
                  : isAr
                    ? 'تأكيد الاعتماد والمزامنة'
                    : 'Confirm Finalize & Sync'}
              </button>
            </div>
          </div>
        </div>
      )}
      {previewCertExcuse && (
        <ExcuseCertificatePreviewModal
          excuseId={previewCertExcuse.id}
          fileName={previewCertExcuse.certificateFileName ?? null}
          mimeType={previewCertExcuse.certificateMimeType ?? null}
          sizeBytes={previewCertExcuse.certificateSizeBytes ?? null}
          sha256Digest={previewCertExcuse.certificateSha256 ?? null}
          onClose={() => setPreviewCertExcuse(null)}
        />
      )}
    </div>
  );
};
