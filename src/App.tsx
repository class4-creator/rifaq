import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Award,
  BellRing,
  BookCheck,
  BookOpen,
  Bookmark,
  BookmarkPlus,
  CalendarRange,
  CheckCircle2,
  ChevronDown,
  ClipboardCheck,
  Download,
  FileCheck2,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  HelpCircle,
  Landmark,
  Languages,
  LayoutDashboard,
  Layers,
  LogOut,
  Megaphone,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PieChart as PieChartIcon,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import { AccountSwitcherPage } from './components/auth/AccountSwitcherPage';
import { LoginPage } from './components/auth/LoginPage';
import { MfaSecurityPanel } from './components/auth/MfaSecurityPanel';
import { SystemAdminDashboard } from './components/admin/SystemAdminDashboard';
import { GraduatedArchiveConsole } from './components/archive/GraduatedArchiveConsole';
import { AcademicCalendarConsole } from './components/terms/AcademicCalendarConsole';
import { NoticeBoardConsole } from './components/announcements/NoticeBoardConsole';
import { AdmissionsCoursesFinanceConsole } from './components/dashboards/AdmissionsCoursesFinanceConsole';
import { DepartmentGovernanceDashboard } from './components/dashboards/DepartmentGovernanceDashboard';
import {
  FacultyPortalDashboard,
  FacultyPortalSubTab,
} from './components/dashboards/FacultyPortalDashboard';
import { GradeApprovalConsole } from './components/dashboards/GradeApprovalConsole';
import { LifecycleActionPanel } from './components/dashboards/LifecycleActionPanel';
import { RecentActivityWidget } from './components/dashboards/RecentActivityWidget';
import { RoleDirectorCommandCenter } from './components/dashboards/RoleDirectorCommandCenter';
import { StudentDemographicsSection } from './components/dashboards/StudentDemographicsSection';
import { StudentPortalDashboard } from './components/dashboards/StudentPortalDashboard';
import { GovernanceAuditView } from './components/governance/GovernanceAuditView';
import { ContextualHelpDrawer } from './components/help/ContextualHelpDrawer';
import { HelpCenterConsole } from './components/help/HelpCenterConsole';
import type { HelpWorkspaceTarget } from './data/helpManualsData';
import {
  BatchProfileSectionId,
  BatchStudentProfileBundle,
  BatchStudentProfilesPrintSheet,
  DEFAULT_BATCH_PROFILE_SECTIONS,
} from './components/reports/BatchStudentProfilesPrintSheet';
import { FacultyManagementConsole } from './components/faculty/FacultyManagementConsole';
import { FacultyPerformanceConsole } from './components/reports/FacultyPerformanceConsole';
import { FallRetakeReadinessCard } from './components/dashboards/FallRetakeReadinessCard';
import { CourseResultsPrintSheet } from './components/reports/CourseResultsPrintSheet';
import { OfficialReportsConsole } from './components/reports/OfficialReportsConsole';
import { ActiveSurveysSection } from './components/qa/ActiveSurveysSection';
import { QualityAssuranceConsole } from './components/qa/QualityAssuranceConsole';
import { WarningsEngineConsole } from './components/warnings/WarningsEngineConsole';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from './components/reports/PrintPreviewModal';
import {
  DEFAULT_STUDENT_LIST_SECTIONS,
  StudentListPrintSheet,
  StudentListSectionId,
} from './components/reports/StudentListPrintSheet';
import { BrandMark } from './components/ui/BrandMark';
import { OfflineIndicator } from './components/ui/PWAInstallButton';
import { SearchableSelect } from './components/ui/SearchableSelect';
import { WorkflowCommandPalette } from './components/ui/WorkflowCommandPalette';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  LIFECYCLE_TRANSITION_CATALOG,
  LifecycleTransitionRuleMeta,
  ROLE_LABELS,
  UI_TEXT,
} from './i18n/translations';
import {
  AnnouncementItem,
  AnnouncementsBoardResponse,
  AuditLogEntry,
  BatchStudentProfilesIssuedPayload,
  CommandCenterSummaryResponse,
  DegreeTrack,
  GradeRow,
  LifecycleTransitionLog,
  NotificationLogItem,
  ReportFormType,
  RoleCode,
  StudentLifecycleState,
  StudentRecord,
  StudentRegistrySavedView,
  ThesisRecord,
} from './types/sis';
import { computeGpaLetterGrade } from './utils/grades';
import { downloadCsv } from './utils/export';
import { formatNumberEn } from './utils/numbers';
import {
  canPerformAction,
  canViewNavigationTab,
  getEffectiveRoleCode,
  hasRoleOrBase,
  isActiveRoleExpired,
  isReadOnlyActor,
} from './utils/rbac';

type PrimaryNavTab =
  | 'overview'
  | 'noticeBoard'
  | 'departmentGovernance'
  | 'admissionsCoursesFinance'
  | 'academicCalendar'
  | 'studentPortal'
  | 'facultyPortal'
  | 'gradeConsole'
  | 'lifecycleResearch'
  | 'warningsEngine'
  | 'officialReports'
  | 'graduateArchive'
  | 'facultyManagement'
  | 'facultyReports'
  | 'qaCenter'
  | 'governanceAudit'
  | 'systemAdmin'
  | 'helpCenter';

type NavTab = PrimaryNavTab | 'accountSwitcher' | 'mfaSecurity';
type DeskSubTab = 'admissions' | 'programs' | 'courses' | 'equivalency' | 'attendance' | 'finance';

const SisWorkspace: React.FC = () => {
  const {
    locale,
    setLocale,
    actor,
    token,
    publicData,
    visualIdentity,
    logout,
    apiFetch,
    refreshPublicStatus,
    switchActiveRole,
  } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [activeTab, setActiveTab] = useState<NavTab>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('verify')) {
      return 'officialReports';
    }
    return 'overview';
  });
  const [returnTab, setReturnTab] = useState<PrimaryNavTab>('overview');
  const [preferredReportForm, setPreferredReportForm] = useState<ReportFormType | undefined>(
    undefined
  );
  const [admissionsInitialSubTab, setAdmissionsInitialSubTab] = useState<DeskSubTab | undefined>(
    undefined
  );
  const [admissionsInitialMode, setAdmissionsInitialMode] = useState<
    'portalQueue' | 'directAdmit' | undefined
  >(undefined);
  const [admissionsFinanceSectionTab, setAdmissionsFinanceSectionTab] = useState<
    { nonce: number; tab: 'catalog' | 'impose' | 'journal' } | undefined
  >(undefined);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandSummary, setCommandSummary] = useState<CommandCenterSummaryResponse | null>(null);
  const [commandSummaryLoading, setCommandSummaryLoading] = useState(false);
  const [studentPortalFocus, setStudentPortalFocus] = useState<
    | {
        nonce: number;
        tab?: 'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox';
        section?: 'courseRegistration';
      }
    | undefined
  >(undefined);
  const [gradeConsoleFocus, setGradeConsoleFocus] = useState<
    { nonce: number; status?: string } | undefined
  >(undefined);
  const [facultyPortalFocus, setFacultyPortalFocus] = useState<
    | {
        nonce: number;
        subTab?: FacultyPortalSubTab;
        courseId?: string;
        attendanceSubView?: 'sessions' | 'excuses';
      }
    | undefined
  >(undefined);
  const [facultyReportsFocus, setFacultyReportsFocus] = useState<
    { nonce: number; tab?: 'performance' | 'assignments'; professorId?: string } | undefined
  >(undefined);
  const [facultyRefreshKey, setFacultyRefreshKey] = useState(0);
  const [helpFocus, setHelpFocus] = useState<{ nonce: number; chapterId?: string } | undefined>(
    undefined
  );
  const [quickHelpOpen, setQuickHelpOpen] = useState(false);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({
    more: true,
  });
  const [showOverviewCommandCenter, setShowOverviewCommandCenter] = useState(false);
  const [showOverviewInsights, setShowOverviewInsights] = useState(false);
  const [overviewInsightsTab, setOverviewInsightsTab] = useState<'activity' | 'demographics'>(
    'activity'
  );
  const secondaryModulesEnabled = Boolean(publicData?.secondaryModulesEnabled);
  const lastLandingRoleKeyRef = useRef<string | null>(null);

  const navigateToPrimary = (
    tab: PrimaryNavTab,
    options?: {
      admissionsSubTab?: DeskSubTab;
      admissionsMode?: 'portalQueue' | 'directAdmit';
      financeSectionTab?: 'catalog' | 'impose' | 'journal';
      studentPortalTab?: 'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox';
      studentPortalSection?: 'courseRegistration';
      facultySubTab?: FacultyPortalSubTab;
      facultyCourseId?: string;
      facultyAttendanceSubView?: 'sessions' | 'excuses';
      gradeStatusFilter?: string;
      studentId?: string;
      facultyTab?: 'performance' | 'assignments';
      professorId?: string;
    }
  ) => {
    setAdmissionsInitialSubTab(options?.admissionsSubTab);
    setAdmissionsInitialMode(options?.admissionsMode);
    if (options?.financeSectionTab) {
      setAdmissionsFinanceSectionTab({
        nonce: Date.now(),
        tab: options.financeSectionTab,
      });
    }
    if (options?.studentId) {
      setSelectedStudentId(options.studentId);
    }
    if (tab === 'studentPortal' && (options?.studentPortalTab || options?.studentPortalSection)) {
      setStudentPortalFocus({
        nonce: Date.now(),
        tab: options.studentPortalTab,
        section: options.studentPortalSection,
      });
    }
    if (
      tab === 'facultyPortal' &&
      (options?.facultySubTab || options?.facultyCourseId || options?.facultyAttendanceSubView)
    ) {
      setFacultyPortalFocus({
        nonce: Date.now(),
        subTab: options.facultySubTab,
        courseId: options.facultyCourseId,
        attendanceSubView: options.facultyAttendanceSubView,
      });
    }
    if (tab === 'gradeConsole' && options?.gradeStatusFilter) {
      setGradeConsoleFocus({
        nonce: Date.now(),
        status: options.gradeStatusFilter,
      });
    }
    if (tab === 'facultyReports' && (options?.facultyTab || options?.professorId)) {
      setFacultyReportsFocus({
        nonce: Date.now(),
        tab: options.facultyTab,
        professorId: options.professorId,
      });
    }
    setReturnTab(tab);
    setActiveTab(tab);
    setMobileNavOpen(false);
  };

  const openUtilityPage = (page: 'accountSwitcher' | 'mfaSecurity') => {
    if (activeTab !== 'accountSwitcher' && activeTab !== 'mfaSecurity') {
      setReturnTab(activeTab);
    }
    setActiveTab(page);
    setMobileNavOpen(false);
  };

  useEffect(() => {
    if (!mobileNavOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileNavOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileNavOpen]);

  useEffect(() => {
    if (!actor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '?' || e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      e.preventDefault();
      setQuickHelpOpen((prev) => !prev);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [actor]);

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [collegeFilter, setCollegeFilter] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('');
  const [stateFilter, setStateFilter] = useState('');
  const [trackFilter, setTrackFilter] = useState('');
  const [financialFilter, setFinancialFilter] = useState('');
  const [showAdvancedOverviewFilters, setShowAdvancedOverviewFilters] = useState(false);
  const [showOverviewCourseSheets, setShowOverviewCourseSheets] = useState(false);
  const [savedViews, setSavedViews] = useState<StudentRegistrySavedView[]>([]);
  const [saveViewOpen, setSaveViewOpen] = useState(false);
  const [saveViewName, setSaveViewName] = useState('');
  const [saveViewBusy, setSaveViewBusy] = useState(false);
  const [saveViewError, setSaveViewError] = useState('');
  const [deletingViewId, setDeletingViewId] = useState<string | null>(null);
  const [recentActivity, setRecentActivity] = useState<AuditLogEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [activityCategoryFilter, setActivityCategoryFilter] = useState<string>('');
  const [activitySearch, setActivitySearch] = useState<string>('');
  const [debouncedActivitySearch, setDebouncedActivitySearch] = useState<string>('');
  const [studentUnreadAlerts, setStudentUnreadAlerts] = useState<NotificationLogItem[]>([]);
  const [dismissingAlertId, setDismissingAlertId] = useState<string | null>(null);
  const [unreadNoticeCount, setUnreadNoticeCount] = useState<number>(0);
  const [topNoticeItem, setTopNoticeItem] = useState<AnnouncementItem | null>(null);

  // Batch student selection & bulk lifecycle update state
  const [selectedStudentIds, setSelectedStudentIds] = useState<string[]>([]);
  const [batchMenuOpen, setBatchMenuOpen] = useState(false);
  const [pendingBatchRule, setPendingBatchRule] = useState<LifecycleTransitionRuleMeta | null>(
    null
  );
  const [batchDecreeRef, setBatchDecreeRef] = useState('');
  const [batchNotes, setBatchNotes] = useState('');
  const [batchSubmitting, setBatchSubmitting] = useState(false);
  const [batchFeedback, setBatchFeedback] = useState<{
    error?: string;
    batchAuditLogId?: string | null;
    eventName?: string;
    eventLabelAr?: string;
    eventLabelEn?: string;
    decreeRef?: string;
    summary?: { total: number; succeededCount: number; failedCount: number };
    results?: Array<{
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      ok: boolean;
      fromState?: string;
      toState?: string;
      auditLogId?: string;
      messageAr?: string;
      messageEn?: string;
    }>;
    reverting?: boolean;
    revertingStudentId?: string | null;
    revertError?: string;
    revertedItems?: Array<{
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      restoredFromState: string;
      restoredToState: string;
      revertAuditLogId: string;
      sourceAuditLogId: string;
    }>;
    remainingRevertableCount?: number;
    reverted?: {
      revertBatchAuditLogId: string | null;
      revertedBatchAuditLogId: string;
      revertedCount: number;
      items: Array<{
        studentId: string;
        registrationNo: string;
        fullNameAr: string;
        fullNameEn: string;
        restoredFromState: string;
        restoredToState: string;
        revertAuditLogId: string;
        sourceAuditLogId: string;
      }>;
    };
  } | null>(null);
  const [batchFeedbackModalOpen, setBatchFeedbackModalOpen] = useState(false);
  const [batchPrintProfiles, setBatchPrintProfiles] = useState<
    BatchStudentProfileBundle[] | null
  >(null);
  const [batchPrintDocMeta, setBatchPrintDocMeta] = useState<{
    serialNo: string;
    hash: string;
    qrDataUrl: string;
  } | null>(null);
  const [batchPrintLoading, setBatchPrintLoading] = useState(false);
  const [batchPrintGeneratedAt, setBatchPrintGeneratedAt] = useState<string>('');
  const [printMode, setPrintMode] = useState<'registry' | 'registryPreview' | 'batchProfiles'>(
    'registry'
  );
  const [listPreviewOpen, setListPreviewOpen] = useState(false);
  const [listPrintGeneratedAt, setListPrintGeneratedAt] = useState<string>('');
  const [listPrintSections, setListPrintSections] = useState<
    Record<StudentListSectionId, boolean>
  >(DEFAULT_STUDENT_LIST_SECTIONS);
  const [batchPreviewOpen, setBatchPreviewOpen] = useState(false);
  const [batchPrintSections, setBatchPrintSections] = useState<
    Record<BatchProfileSectionId, boolean>
  >(DEFAULT_BATCH_PROFILE_SECTIONS);
  const [studentSort, setStudentSort] = useState<{
    field: 'registrationNo' | 'name' | 'gpa' | 'credits';
    direction: 'asc' | 'desc';
  } | null>(null);
  const selectAllRef = useRef<HTMLInputElement | null>(null);
  const batchMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedActivitySearch(activitySearch.trim());
    }, 200);
    return () => window.clearTimeout(timer);
  }, [activitySearch]);

  useEffect(() => {
    setStudents([]);
    setSelectedStudentId('');
  }, [actor?.userId, actor?.activeRole]);

  const loadStudents = useCallback(async () => {
    if (!actor) {
      setStudents([]);
      setSelectedStudentId('');
      return;
    }
    const res = await apiFetch<{ students: StudentRecord[] }>('/api/v1/grad-studies/students');
    if (res.ok) {
      setStudents(res.data.students);
      if (res.data.students.length === 0) {
        setSelectedStudentId('');
      } else if (!res.data.students.some((s) => s.id === selectedStudentId)) {
        setSelectedStudentId(res.data.students[0].id);
      }
    }
  }, [actor, apiFetch, selectedStudentId]);

  const loadRecentActivity = useCallback(async () => {
    if (!actor) {
      setRecentActivity([]);
      setActivityError(null);
      return;
    }
    setActivityLoading(true);
    setActivityError(null);
    try {
      const params = new URLSearchParams({
        limit: '5',
        excludeAuth: 'true',
      });
      if (activityCategoryFilter) {
        params.set('category', activityCategoryFilter);
      }
      if (debouncedActivitySearch) {
        params.set('q', debouncedActivitySearch);
      }
      const res = await apiFetch<{ logs: AuditLogEntry[] }>(
        `/api/v1/grad-studies/audit-logs?${params.toString()}`
      );
      if (res.ok) {
        setRecentActivity(res.data.logs.slice(0, 5));
      } else {
        setActivityError(
          res.errorMessage ||
            (isAr ? 'تعذر تحميل أحدث الإجراءات.' : 'Failed to load recent system actions.')
        );
      }
    } catch {
      setActivityError(
        isAr ? 'تعذر الاتصال بالخادم لتحميل النشاط.' : 'Network error loading recent activity.'
      );
    } finally {
      setActivityLoading(false);
    }
  }, [actor, activityCategoryFilter, apiFetch, debouncedActivitySearch, isAr]);

  const loadStudentAlerts = useCallback(async () => {
    if (!actor || actor.activeRole !== RoleCode.GRADUATE_STUDENT || !actor.linkedStudentId) {
      setStudentUnreadAlerts([]);
      return;
    }
    const res = await apiFetch<{ alerts: NotificationLogItem[] }>(
      '/api/v1/grad-studies/notifications/my-alerts?unreadOnly=true'
    );
    if (res.ok) {
      setStudentUnreadAlerts(
        res.data.alerts.filter(
          (a) =>
            a.eventType === 'ATTENDANCE_WARNING' ||
            a.eventType === 'ATTENDANCE_BARRED' ||
            a.eventType === 'ACADEMIC_WARNING' ||
            a.eventType === 'ACADEMIC_LOAD_OVERLOAD' ||
            a.eventType === 'ACADEMIC_ADVISING'
        )
      );
    }
  }, [actor, apiFetch]);

  const loadSavedViews = useCallback(async () => {
    if (!actor) {
      setSavedViews([]);
      return;
    }
    const res = await apiFetch<{ views: StudentRegistrySavedView[] }>(
      '/api/v1/grad-studies/student-registry/saved-views'
    );
    if (res.ok) {
      setSavedViews(res.data.views);
    }
  }, [actor, apiFetch]);

  const loadNoticeSummary = useCallback(async () => {
    if (!actor || isActiveRoleExpired(actor)) {
      setUnreadNoticeCount(0);
      setTopNoticeItem(null);
      return;
    }
    const res = await apiFetch<AnnouncementsBoardResponse>('/api/v1/grad-studies/announcements');
    if (res.ok) {
      setUnreadNoticeCount(res.data.kpis?.unreadCount ?? 0);
      const activeItems = (res.data.announcements ?? []).filter((a) => !a.isArchived && !a.isExpired);
      setTopNoticeItem(activeItems[0] ?? null);
    }
  }, [actor, apiFetch]);

  const loadCommandSummary = useCallback(async () => {
    if (!actor || isActiveRoleExpired(actor)) {
      setCommandSummary(null);
      return;
    }
    setCommandSummaryLoading(true);
    try {
      const res = await apiFetch<CommandCenterSummaryResponse>(
        '/api/v1/grad-studies/command-center/summary'
      );
      if (res.ok && res.data) {
        setCommandSummary(res.data);
      }
    } finally {
      setCommandSummaryLoading(false);
    }
  }, [actor, apiFetch]);

  useEffect(() => {
    loadStudents();
  }, [loadStudents]);

  useEffect(() => {
    loadSavedViews();
  }, [loadSavedViews]);

  useEffect(() => {
    loadStudentAlerts();
  }, [loadStudentAlerts]);

  useEffect(() => {
    loadNoticeSummary();
  }, [loadNoticeSummary]);

  useEffect(() => {
    void loadCommandSummary();
  }, [loadCommandSummary]);

  useEffect(() => {
    if (!actor || !token || isActiveRoleExpired(actor)) return;
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void loadCommandSummary();
      }, 300);
    };

    const connectStream = async () => {
      try {
        const res = await fetch('/api/v1/grad-studies/events/stream', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.includes('event: workflow_update')) {
              scheduleRefresh();
            }
          }
        }
      } catch {
        // Silent fallback: manual & handleDataChanged refreshes remain active
      }
    };

    void connectStream();
    return () => {
      controller.abort();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [actor, loadCommandSummary, token]);

  useEffect(() => {
    const onGlobalKeyDown = (e: KeyboardEvent) => {
      if (!actor) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKeyDown);
    return () => window.removeEventListener('keydown', onGlobalKeyDown);
  }, [actor]);

  useEffect(() => {
    if (activeTab === 'overview') {
      loadRecentActivity();
    }
  }, [activeTab, loadRecentActivity]);

  const handleDataChanged = useCallback(() => {
    loadStudents();
    loadRecentActivity();
    loadStudentAlerts();
    loadNoticeSummary();
    void loadCommandSummary();
    refreshPublicStatus();
    setFacultyRefreshKey((prev) => prev + 1);
  }, [
    loadCommandSummary,
    loadNoticeSummary,
    loadRecentActivity,
    loadStudentAlerts,
    loadStudents,
    refreshPublicStatus,
  ]);

  const handleDismissStudentAlert = async (notificationId: string) => {
    if (dismissingAlertId) return;
    setDismissingAlertId(notificationId);
    try {
      const res = await apiFetch<{ ok: boolean }>(
        `/api/v1/grad-studies/notifications/${encodeURIComponent(notificationId)}/read`,
        { method: 'POST' }
      );
      if (res.ok) {
        setStudentUnreadAlerts((prev) => prev.filter((a) => a.id !== notificationId));
      }
    } finally {
      setDismissingAlertId(null);
    }
  };

  const buildSavedViewSummary = useCallback(
    (cId: string, dId: string, st: string): string => {
      const parts: string[] = [];
      if (cId) {
        const col = publicData?.colleges.find((c) => c.id === cId);
        parts.push(col ? (isAr ? col.name_ar : col.name_en) : cId);
      }
      if (dId) {
        const stuMatch = students.find((s) => s.departmentId === dId);
        parts.push(
          stuMatch ? (isAr ? stuMatch.departmentNameAr : stuMatch.departmentNameEn) : dId
        );
      }
      if (st) {
        const lbl = LIFECYCLE_LABELS[st as StudentLifecycleState];
        parts.push(lbl ? (isAr ? lbl.ar : lbl.en) : st);
      }
      return parts.join(' · ');
    },
    [isAr, publicData?.colleges, students]
  );

  const handleOpenSaveView = () => {
    setSaveViewError('');
    const suggested = buildSavedViewSummary(collegeFilter, departmentFilter, stateFilter);
    setSaveViewName(suggested.slice(0, 60));
    setSaveViewOpen(true);
  };

  const handleCreateSavedView = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = saveViewName.trim();
    if (cleaned.length < 2) {
      setSaveViewError(
        isAr
          ? 'يرجى إدخال اسم للعرض المحفوظ (حرفان على الأقل).'
          : 'Please enter a saved view name (at least 2 characters).'
      );
      return;
    }
    setSaveViewBusy(true);
    setSaveViewError('');
    const res = await apiFetch<{ view: StudentRegistrySavedView }>(
      '/api/v1/grad-studies/student-registry/saved-views',
      {
        method: 'POST',
        body: JSON.stringify({
          name: cleaned,
          collegeId: collegeFilter,
          departmentId: departmentFilter,
          stateFilter,
        }),
      }
    );
    setSaveViewBusy(false);
    if (!res.ok) {
      setSaveViewError(
        res.errorMessage ||
          (isAr ? 'تعذر حفظ العرض.' : 'Unable to save view.')
      );
      return;
    }
    setSavedViews((prev) => [...prev, res.data.view]);
    setSaveViewOpen(false);
    setSaveViewName('');
  };

  const handleApplySavedView = (view: StudentRegistrySavedView) => {
    const isAlreadyActive =
      collegeFilter === view.collegeId &&
      departmentFilter === view.departmentId &&
      stateFilter === view.stateFilter;
    if (isAlreadyActive) {
      setCollegeFilter('');
      setDepartmentFilter('');
      setStateFilter('');
      return;
    }
    setCollegeFilter(view.collegeId);
    setDepartmentFilter(view.departmentId);
    setStateFilter(view.stateFilter);
    if (view.departmentId) {
      setShowAdvancedOverviewFilters(true);
    }
  };

  const handleDeleteSavedView = async (viewId: string) => {
    if (deletingViewId) return;
    setDeletingViewId(viewId);
    try {
      const res = await apiFetch<{ deleted: boolean }>(
        `/api/v1/grad-studies/student-registry/saved-views/${encodeURIComponent(viewId)}`,
        { method: 'DELETE' }
      );
      if (res.ok) {
        setSavedViews((prev) => prev.filter((v) => v.id !== viewId));
      }
    } finally {
      setDeletingViewId(null);
    }
  };

  const departmentOptions = useMemo(() => {
    const map = new Map<string, { id: string; nameAr: string; nameEn: string; collegeAr: string; collegeEn: string }>();
    for (const s of students) {
      if (collegeFilter && s.collegeId !== collegeFilter) continue;
      if (!map.has(s.departmentId)) {
        map.set(s.departmentId, {
          id: s.departmentId,
          nameAr: s.departmentNameAr,
          nameEn: s.departmentNameEn,
          collegeAr: s.collegeNameAr,
          collegeEn: s.collegeNameEn,
        });
      }
    }
    return Array.from(map.values());
  }, [collegeFilter, students]);

  const filteredStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = students.filter((s) => {
      const matchesQ =
        !q ||
        s.registrationNo.toLowerCase().includes(q) ||
        s.nationalId.toLowerCase().includes(q) ||
        s.fullNameAr.toLowerCase().includes(q) ||
        s.fullNameEn.toLowerCase().includes(q) ||
        s.programNameAr.toLowerCase().includes(q) ||
        s.programNameEn.toLowerCase().includes(q) ||
        s.departmentNameAr.toLowerCase().includes(q) ||
        s.departmentNameEn.toLowerCase().includes(q);
      const matchesCollege = !collegeFilter || s.collegeId === collegeFilter;
      const matchesDept = !departmentFilter || s.departmentId === departmentFilter;
      const matchesState = !stateFilter || s.currentState === stateFilter;
      const matchesTrack = !trackFilter || s.degreeTrack === trackFilter;
      const matchesFinancial =
        !financialFilter ||
        (financialFilter === 'HOLD' ? s.financialHold : !s.financialHold);
      return (
        matchesQ &&
        matchesCollege &&
        matchesDept &&
        matchesState &&
        matchesTrack &&
        matchesFinancial
      );
    });

    if (!studentSort) return list;

    const dir = studentSort.direction === 'asc' ? 1 : -1;
    const compareReg = (a: StudentRecord, b: StudentRecord) =>
      a.registrationNo.localeCompare(b.registrationNo, undefined, {
        numeric: true,
        sensitivity: 'base',
      });

    return [...list].sort((a, b) => {
      let cmp = 0;
      switch (studentSort.field) {
        case 'registrationNo':
          cmp = compareReg(a, b) * dir;
          break;
        case 'name': {
          const nameA = isAr ? a.fullNameAr : a.fullNameEn;
          const nameB = isAr ? b.fullNameAr : b.fullNameEn;
          cmp =
            nameA.localeCompare(nameB, isAr ? 'ar' : 'en', {
              sensitivity: 'base',
            }) * dir;
          break;
        }
        case 'gpa': {
          const aMasked = typeof a.cumulativeGpa !== 'number';
          const bMasked = typeof b.cumulativeGpa !== 'number';
          if (aMasked && bMasked) {
            cmp = 0;
          } else if (aMasked) {
            cmp = 1;
          } else if (bMasked) {
            cmp = -1;
          } else {
            cmp = ((a.cumulativeGpa as number) - (b.cumulativeGpa as number)) * dir;
          }
          break;
        }
        case 'credits':
          cmp =
            (a.earnedCredits - b.earnedCredits ||
              a.requiredCredits - b.requiredCredits) * dir;
          break;
      }
      return cmp !== 0 ? cmp : compareReg(a, b);
    });
  }, [
    collegeFilter,
    departmentFilter,
    financialFilter,
    isAr,
    searchQuery,
    stateFilter,
    studentSort,
    students,
    trackFilter,
  ]);

  const hasActiveOverviewFilters = Boolean(
    searchQuery.trim() ||
      collegeFilter ||
      departmentFilter ||
      stateFilter ||
      trackFilter ||
      financialFilter
  );

  const selectedIdSet = useMemo(() => new Set(selectedStudentIds), [selectedStudentIds]);

  const selectedStudents = useMemo(
    () => students.filter((s) => selectedIdSet.has(s.id)),
    [selectedIdSet, students]
  );

  const allFilteredSelected =
    filteredStudents.length > 0 && filteredStudents.every((s) => selectedIdSet.has(s.id));
  const someFilteredSelected =
    filteredStudents.some((s) => selectedIdSet.has(s.id)) && !allFilteredSelected;

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = someFilteredSelected;
    }
  }, [someFilteredSelected]);

  // Prune any selected student IDs that no longer exist or upon actor switch
  useEffect(() => {
    const validIds = new Set(students.map((s) => s.id));
    setSelectedStudentIds((prev) => prev.filter((id) => validIds.has(id)));
  }, [students]);

  useEffect(() => {
    setSelectedStudentIds([]);
    setBatchMenuOpen(false);
    setPendingBatchRule(null);
    setBatchFeedback(null);
    setBatchPrintProfiles(null);
    setBatchPreviewOpen(false);
    setListPreviewOpen(false);
    setPrintMode('registry');
    setStudentSort(null);
  }, [actor?.userId, actor?.activeRole]);

  const handleToggleStudentSort = (
    field: 'registrationNo' | 'name' | 'gpa' | 'credits'
  ) => {
    setStudentSort((prev) => {
      if (prev?.field === field) {
        return { field, direction: prev.direction === 'asc' ? 'desc' : 'asc' };
      }
      return { field, direction: 'asc' };
    });
  };

  useEffect(() => {
    const handleAfterPrint = () => {
      setPrintMode('registry');
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  // Close Batch Update menu on outside click or Escape
  useEffect(() => {
    if (!batchMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (batchMenuRef.current && !batchMenuRef.current.contains(e.target as Node)) {
        setBatchMenuOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setBatchMenuOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [batchMenuOpen]);

  const canBatchLifecycle = canPerformAction(
    actor,
    [
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
      RoleCode.DEFENSE_COMMITTEE,
    ],
    'LIFECYCLE_TRANSITION'
  );

  const batchRuleOptions = useMemo(() => {
    if (!actor) return [];
    return LIFECYCLE_TRANSITION_CATALOG.filter((rule) =>
      hasRoleOrBase(actor, rule.allowedRoles)
    ).map((rule) => {
      const eligibleCount = selectedStudents.filter((s) =>
        rule.fromStates.includes(s.currentState)
      ).length;
      return { rule, eligibleCount };
    });
  }, [actor, selectedStudents]);

  const toggleSelectAllFiltered = () => {
    const filteredIds = filteredStudents.map((s) => s.id);
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredIds);
      setSelectedStudentIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      setSelectedStudentIds((prev) => Array.from(new Set([...prev, ...filteredIds])));
    }
  };

  const toggleSelectStudent = (studentId: string) => {
    setSelectedStudentIds((prev) =>
      prev.includes(studentId) ? prev.filter((id) => id !== studentId) : [...prev, studentId]
    );
  };

  const handleExportRegistryCsv = () => {
    if (filteredStudents.length === 0) return;

    const headers = isAr
      ? [
          'رقم القيد',
          'الرقم الوطني',
          'اسم الطالب',
          'المسار العلمي',
          'البرنامج',
          'القسم العلمي',
          'الكلية',
          'الحالة اللائحية',
          'المعدل التراكمي',
          'الوحدات المنجزة',
          'الوحدات المطلوبة',
          'فصل القيد',
          'الوضع المالي',
        ]
      : [
          'Registration No',
          'National ID',
          'Student Name',
          'Degree Track',
          'Program',
          'Department',
          'College',
          'Lifecycle State',
          'Cumulative GPA',
          'Earned Credits',
          'Required Credits',
          'Enrolled Term',
          'Financial Status',
        ];

    const rows = filteredStudents.map((s) => {
      const trackLabel = isAr
        ? DEGREE_TRACK_LABELS[s.degreeTrack]?.ar || s.degreeTrack
        : DEGREE_TRACK_LABELS[s.degreeTrack]?.en || s.degreeTrack;
      const stateLabel = isAr
        ? LIFECYCLE_LABELS[s.currentState]?.ar || s.currentState
        : LIFECYCLE_LABELS[s.currentState]?.en || s.currentState;
      const gpaVal =
        s.cumulativeGpa === 'MASKED_FINANCIAL_HOLD'
          ? isAr
            ? 'محجوب مالياً'
            : 'MASKED_FINANCIAL_HOLD'
          : `${s.cumulativeGpa.toFixed(2)}% (${computeGpaLetterGrade(s.cumulativeGpa, publicData?.academicParams).code})`;

      return [
        s.registrationNo,
        s.nationalId,
        isAr ? s.fullNameAr : s.fullNameEn,
        trackLabel,
        isAr ? s.programNameAr : s.programNameEn,
        isAr ? s.departmentNameAr : s.departmentNameEn,
        isAr ? s.collegeNameAr : s.collegeNameEn,
        stateLabel,
        gpaVal,
        s.earnedCredits,
        s.requiredCredits,
        s.enrolledTerm,
        s.financialHold ? t.overview.hold : t.overview.clear,
      ];
    });

    downloadCsv(headers, rows, `student-registry-${new Date().toISOString().slice(0, 10)}.csv`, {
      englishDigits: true,
    });
  };

  const handleBatchPrintProfiles = async () => {
    if (selectedStudentIds.length === 0 || batchPrintLoading) return;

    const filteredMatch = filteredStudents.filter((s) => selectedIdSet.has(s.id));
    const filteredMatchSet = new Set(filteredMatch.map((s) => s.id));
    const remainingMatch = students.filter(
      (s) => selectedIdSet.has(s.id) && !filteredMatchSet.has(s.id)
    );
    const orderedSelection = [...filteredMatch, ...remainingMatch];
    if (orderedSelection.length === 0) return;

    setBatchPrintLoading(true);
    setBatchFeedback(null);
    setBatchMenuOpen(false);

    try {
      const canIssueBatchRecord =
        Boolean(actor) &&
        !isReadOnlyActor(actor) &&
        getEffectiveRoleCode(actor!) !== RoleCode.GRADUATE_STUDENT &&
        canPerformAction(
          actor,
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.COURSE_INSTRUCTOR,
            RoleCode.ACADEMIC_SUPERVISOR,
          ],
          'OFFICIAL_REPORT_ISSUE'
        );

      let bundles: BatchStudentProfileBundle[] | null = null;
      let issuedMeta: { serialNo: string; hash: string; qrDataUrl: string } | null = null;
      let issuedAtIso = new Date().toISOString();

      if (canIssueBatchRecord) {
        const batchRes = await apiFetch<BatchStudentProfilesIssuedPayload>(
          '/api/v1/grad-studies/reports/batch-profiles',
          {
            method: 'POST',
            body: JSON.stringify({
              studentIds: orderedSelection.map((s) => s.id),
              includeBundles: true,
            }),
          }
        );
        if (!batchRes.ok) {
          throw new Error(
            batchRes.errorMessage ||
              (isAr
                ? 'تعذر إصدار حزمة تقارير ملفات الطلبة المحددين.'
                : 'Failed to issue batch student profiles report.')
          );
        }
        issuedMeta = {
          serialNo: batchRes.data.serialNo,
          hash: batchRes.data.hash,
          qrDataUrl: batchRes.data.qrDataUrl,
        };
        issuedAtIso = batchRes.data.issuedAt || issuedAtIso;
        if (Array.isArray(batchRes.data.profiles) && batchRes.data.profiles.length > 0) {
          bundles = batchRes.data.profiles;
        }
      }

      if (!bundles) {
        bundles = await Promise.all(
          orderedSelection.map(async (student): Promise<BatchStudentProfileBundle> => {
            const [summaryRes, lifecycleRes] = await Promise.all([
              apiFetch<{ student: StudentRecord; enrollments: GradeRow[] }>(
                `/api/v1/grad-studies/students/${encodeURIComponent(student.id)}/transcript-summary`
              ),
              apiFetch<{ transitions: LifecycleTransitionLog[]; thesis: ThesisRecord | null }>(
                `/api/v1/grad-studies/students/${encodeURIComponent(student.id)}/lifecycle`
              ),
            ]);

            if (!summaryRes.ok) {
              throw new Error(
                summaryRes.errorMessage ||
                  (isAr
                    ? `تعذر تحميل السجل الأكاديمي للطالب ${student.registrationNo}.`
                    : `Failed to load academic record for ${student.registrationNo}.`)
              );
            }

            return {
              student: summaryRes.data.student,
              enrollments: summaryRes.data.enrollments,
              thesis: lifecycleRes.ok ? lifecycleRes.data.thesis : null,
              transitions: lifecycleRes.ok ? lifecycleRes.data.transitions : [],
            };
          })
        );
      }

      setBatchPrintDocMeta(issuedMeta);
      setBatchPrintGeneratedAt(issuedAtIso);
      setBatchPrintProfiles(bundles);
      setPrintMode('batchProfiles');
      setBatchPreviewOpen(true);
    } catch (err) {
      setPrintMode('registry');
      setBatchFeedback({
        error:
          err instanceof Error
            ? err.message
            : isAr
              ? 'تعذر تجهيز ملفات الطلبة المحددين للطباعة.'
              : 'Failed to prepare selected student profiles for print preview.',
      });
    } finally {
      setBatchPrintLoading(false);
    }
  };

  const activeFilterSummaryLabels = useMemo(() => {
    const parts: string[] = [];
    if (searchQuery.trim()) {
      parts.push(isAr ? `بحث: "${searchQuery.trim()}"` : `Search: "${searchQuery.trim()}"`);
    }
    if (collegeFilter) {
      const col = (publicData?.colleges ?? []).find((c) => c.id === collegeFilter);
      if (col) parts.push(isAr ? col.name_ar : col.name_en);
    }
    if (departmentFilter) {
      const dept = departmentOptions.find((d) => d.id === departmentFilter);
      if (dept) parts.push(isAr ? dept.nameAr : dept.nameEn);
    }
    if (stateFilter) {
      const st = stateFilter as StudentLifecycleState;
      parts.push(isAr ? LIFECYCLE_LABELS[st]?.ar || st : LIFECYCLE_LABELS[st]?.en || st);
    }
    if (trackFilter) {
      const tr = trackFilter as DegreeTrack;
      parts.push(isAr ? DEGREE_TRACK_LABELS[tr]?.ar || tr : DEGREE_TRACK_LABELS[tr]?.en || tr);
    }
    if (financialFilter) {
      parts.push(financialFilter === 'HOLD' ? t.overview.hold : t.overview.clear);
    }
    return parts;
  }, [
    collegeFilter,
    departmentFilter,
    departmentOptions,
    financialFilter,
    isAr,
    publicData?.colleges,
    searchQuery,
    stateFilter,
    t.overview.clear,
    t.overview.hold,
    trackFilter,
  ]);

  const studentListSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة الرسمية وبيانات الكشف',
        labelEn: 'Institutional Letterhead & Scope',
        descriptionAr: 'شعار الجامعة، المرجع القانوني (القرار 501)، ومعايير التصفية النشطة',
        descriptionEn: 'University crest, Decree 501 citation, and active filter criteria',
      },
      {
        id: 'kpis',
        labelAr: 'مؤشرات الأداء والملخص الإحصائي',
        labelEn: 'Executive KPIs & Cohort Summary',
        descriptionAr: 'عدد الطلبة، مرحلة البحث، متوسط المعدل، ونسب الوضع المالي',
        descriptionEn: 'Student count, research cohort, avg GPA, and financial standing split',
      },
      {
        id: 'demographics',
        labelAr: 'ملخص التوزيع حسب القسم والحالة',
        labelEn: 'Department & Lifecycle Breakdown',
        descriptionAr: 'جداول إحصائية لتوزيع الطلبة عبر الأقسام العلمية والحالات اللائحية',
        descriptionEn: 'Summary distribution tables by academic department and lifecycle status',
      },
      {
        id: 'studentTable',
        labelAr: 'جدول سجل طلبة الدراسات العليا',
        labelEn: 'Student Registry Table',
        descriptionAr: 'القائمة التفصيلية للطلبة متضمنة رقم القيد والمعدل والوحدات والمالية',
        descriptionEn: 'Detailed student directory with reg. no, program, GPA, credits & finance',
        countBadge: `${formatNumberEn(filteredStudents.length)}`,
      },
      {
        id: 'signoff',
        labelAr: 'تذييل التوثيق والتوقيعات الرسمية',
        labelEn: 'Archival Sign-off & Signatures',
        descriptionAr: 'خانات اعتماد المسجل ومنسق المراجعة ومدير الدراسات العليا',
        descriptionEn: 'Signature lines for Registrar, Coordinator, and Grad Studies Director',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    [filteredStudents.length]
  );

  const batchProfileSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة الرسمية والختم الجامعي',
        labelEn: 'Institutional A4 Letterhead',
        descriptionAr: 'ترويسة الجامعة وعمادة الدراسات العليا ورقم القيد',
        descriptionEn: 'University header, Deanship seal, and profile page index',
      },
      {
        id: 'identity',
        labelAr: 'بطاقة التعريف والقيد الأكاديمي',
        labelEn: 'Student Identification Strip',
        descriptionAr: 'الاسم الكامل، الرقم الوطني، القسم، البرنامج، والامتحان الشامل',
        descriptionEn: 'Full name, national ID, college/dept, degree track, and financial status',
      },
      {
        id: 'kpis',
        labelAr: 'المؤشرات الأكاديمية (4 بطاقات)',
        labelEn: 'Academic KPI Strip',
        descriptionAr: 'المعدل التراكمي، الوحدات المنجزة، رصيد الإعادة، والإنذارات',
        descriptionEn: 'Cumulative GPA, earned credits, retake quota, and warnings',
      },
      {
        id: 'coursework',
        labelAr: 'سجل المقررات الدراسية والنتائج',
        labelEn: 'Coursework & Grades Table',
        descriptionAr: 'المقررات التخصصية والاستدراكية، الحضور، والدرجات التفصيلية',
        descriptionEn: 'Core & remedial courses, absence %, component scores, and status',
      },
      {
        id: 'thesis',
        labelAr: 'بيانات الأطروحة والإشراف والمناقشة',
        labelEn: 'Thesis, Supervision & Viva Defense',
        descriptionAr: 'عنوان الرسالة، المشرفون، نسبة الاستلال، لجنة المناقشة والحكم',
        descriptionEn: 'Thesis title, supervisors, plagiarism %, defense committee & verdict',
      },
      {
        id: 'transitions',
        labelAr: 'سجل التحولات اللائحية',
        labelEn: 'Recent Lifecycle Transitions',
        descriptionAr: 'أحدث قرارات انتقال الحالة اللائحية والمرجع الإداري',
        descriptionEn: 'Recent state transitions with decree references and timestamps',
      },
      {
        id: 'signoff',
        labelAr: 'تذييل التوثيق والإصدار',
        labelEn: 'Archival Sign-off Footer',
        descriptionAr: 'بيانات مُصدر الملف وتاريخ التصدير واسم المؤسسة',
        descriptionEn: 'Exporter identity, role, institution, and timestamp',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    []
  );

  useEffect(() => {
    if (!batchFeedbackModalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (
        event.key === 'Escape' &&
        !batchFeedback?.reverting &&
        !batchFeedback?.revertingStudentId
      ) {
        setBatchFeedbackModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [batchFeedbackModalOpen, batchFeedback?.reverting, batchFeedback?.revertingStudentId]);

  const startBatchTransition = (rule: LifecycleTransitionRuleMeta) => {
    setBatchMenuOpen(false);
    setBatchFeedback(null);
    setBatchFeedbackModalOpen(false);
    setPendingBatchRule(rule);
    setBatchDecreeRef('');
    setBatchNotes('');
  };

  const handleSubmitBatchTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingBatchRule || selectedStudentIds.length === 0) return;
    const appliedRule = pendingBatchRule;
    const appliedDecreeRef = batchDecreeRef.trim() || undefined;
    setBatchSubmitting(true);
    setBatchFeedback(null);
    setBatchFeedbackModalOpen(false);
    try {
      const res = await apiFetch<{
        batchAuditLogId?: string | null;
        summary: { total: number; succeededCount: number; failedCount: number };
        results: Array<{
          studentId: string;
          registrationNo: string;
          fullNameAr: string;
          fullNameEn: string;
          ok: boolean;
          fromState?: string;
          toState?: string;
          auditLogId?: string;
          messageAr?: string;
          messageEn?: string;
        }>;
      }>('/api/v1/grad-studies/students/batch-transition', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: selectedStudentIds,
          eventName: appliedRule.eventName,
          decreeRef: appliedDecreeRef,
          notes: batchNotes.trim() || undefined,
        }),
      });

      if (!res.ok) {
        setBatchFeedback({
          error:
            res.errorMessage ||
            (isAr ? 'تعذر تنفيذ التحديث الجماعي.' : 'Batch lifecycle update failed.'),
          eventName: appliedRule.eventName,
          eventLabelAr: appliedRule.labelAr,
          eventLabelEn: appliedRule.labelEn,
          decreeRef: appliedDecreeRef,
        });
        setBatchFeedbackModalOpen(true);
        return;
      }

      setBatchFeedback({
        batchAuditLogId: res.data.batchAuditLogId ?? null,
        eventName: appliedRule.eventName,
        eventLabelAr: appliedRule.labelAr,
        eventLabelEn: appliedRule.labelEn,
        decreeRef: appliedDecreeRef,
        summary: res.data.summary,
        results: res.data.results,
        revertedItems: [],
        remainingRevertableCount: res.data.summary.succeededCount,
      });
      setBatchFeedbackModalOpen(true);
      const failedIds = res.data.results.filter((r) => !r.ok).map((r) => r.studentId);
      setSelectedStudentIds(failedIds);
      setPendingBatchRule(null);
      handleDataChanged();
    } finally {
      setBatchSubmitting(false);
    }
  };

  const executeBatchRevert = async (studentId?: string) => {
    const batchAuditLogId = batchFeedback?.batchAuditLogId;
    if (
      !batchAuditLogId ||
      batchFeedback?.reverting ||
      batchFeedback?.revertingStudentId ||
      batchFeedback?.reverted
    ) {
      return;
    }

    const isSingle = Boolean(studentId);

    setBatchFeedback((prev) =>
      prev
        ? {
            ...prev,
            ...(isSingle ? { revertingStudentId: studentId } : { reverting: true }),
            revertError: undefined,
          }
        : prev
    );

    try {
      const res = await apiFetch<{
        revertBatchAuditLogId: string | null;
        revertedBatchAuditLogId: string;
        revertedCount: number;
        remainingRevertableCount: number;
        isPartialRevert: boolean;
        items: Array<{
          studentId: string;
          registrationNo: string;
          fullNameAr: string;
          fullNameEn: string;
          restoredFromState: string;
          restoredToState: string;
          revertAuditLogId: string;
          sourceAuditLogId: string;
        }>;
      }>('/api/v1/grad-studies/students/batch-transition/revert', {
        method: 'POST',
        body: JSON.stringify(
          isSingle ? { batchAuditLogId, studentIds: [studentId] } : { batchAuditLogId }
        ),
      });

      if (!res.ok) {
        setBatchFeedback((prev) =>
          prev
            ? {
                ...prev,
                ...(isSingle ? { revertingStudentId: null } : { reverting: false }),
                revertError:
                  res.errorMessage ||
                  (isSingle
                    ? isAr
                      ? 'تعذر التراجع عن انتقال هذا الطالب.'
                      : 'Failed to reverse this student transition.'
                    : isAr
                      ? 'تعذر التراجع عن التحديث الجماعي.'
                      : 'Failed to revert the batch lifecycle update.'),
              }
            : prev
        );
        return;
      }

      setBatchFeedback((prev) => {
        if (!prev) return prev;
        const existingItems = prev.revertedItems ?? [];
        const existingIds = new Set(existingItems.map((item) => item.studentId));
        const mergedItems = [
          ...existingItems,
          ...res.data.items.filter((item) => !existingIds.has(item.studentId)),
        ];
        const isFullyReverted =
          !isSingle || !res.data.isPartialRevert || res.data.remainingRevertableCount === 0;
        return {
          ...prev,
          ...(isSingle ? { revertingStudentId: null } : { reverting: false }),
          revertError: undefined,
          revertedItems: mergedItems,
          remainingRevertableCount: res.data.remainingRevertableCount,
          reverted: isFullyReverted
            ? {
                revertBatchAuditLogId: res.data.revertBatchAuditLogId,
                revertedBatchAuditLogId: res.data.revertedBatchAuditLogId,
                revertedCount: mergedItems.length,
                items: mergedItems,
              }
            : undefined,
        };
      });
      handleDataChanged();
    } catch {
      setBatchFeedback((prev) =>
        prev
          ? {
              ...prev,
              ...(isSingle ? { revertingStudentId: null } : { reverting: false }),
              revertError: isSingle
                ? isAr
                  ? 'تعذر الاتصال بالخادم لتنفيذ التراجع الفردي.'
                  : 'Network error while reversing individual student transition.'
                : isAr
                  ? 'تعذر الاتصال بالخادم لتنفيذ التراجع.'
                  : 'Network error while reverting batch lifecycle update.',
            }
          : prev
      );
    }
  };

  const handleRevertStudentFromBatch = (studentId: string) => executeBatchRevert(studentId);

  const handleRevertLastBatch = () => executeBatchRevert();

  const resetOverviewFilters = () => {
    setSearchQuery('');
    setCollegeFilter('');
    setDepartmentFilter('');
    setStateFilter('');
    setTrackFilter('');
    setFinancialFilter('');
  };

  const hasActiveActivityFilters = Boolean(activityCategoryFilter || activitySearch.trim());

  const resetActivityFilters = () => {
    setActivityCategoryFilter('');
    setActivitySearch('');
    setDebouncedActivitySearch('');
  };

  const activityCategoryOptions = useMemo(
    () => [
      { value: '', label: t.overview.allActivityCategories },
      {
        value: 'ADMISSIONS',
        label: isAr ? 'القبول' : 'Admissions',
        keywords: 'admissions enrollment portal القبول',
      },
      {
        value: 'GRADES',
        label: isAr ? 'الدرجات' : 'Grades',
        keywords: 'grades approval review الدرجات',
      },
      {
        value: 'LIFECYCLE',
        label: isAr ? 'مسار الطالب' : 'Lifecycle',
        keywords: 'lifecycle comprehensive exam مسار الطالب الشامل',
      },
      {
        value: 'FINANCE',
        label: isAr ? 'المالية' : 'Finance',
        keywords: 'finance financial hold المالية حجز',
      },
      {
        value: 'THESIS',
        label: isAr ? 'الرسائل العلمية' : 'Thesis',
        keywords: 'thesis defense plagiarism الرسائل العلمية مناقشة استلال',
      },
      {
        value: 'CATALOG',
        label: isAr ? 'المقررات والتسجيل' : 'Catalog & Enrollment',
        keywords: 'courses catalog enrollment المقررات التسجيل',
      },
      {
        value: 'REQUESTS',
        label: isAr ? 'الطلبات الإلكترونية' : 'Requests',
        keywords: 'requests student الطلبات',
      },
      {
        value: 'OFFICIAL_FORMS',
        label: isAr ? 'النماذج الرسمية' : 'Official Forms',
        keywords: 'forms qr transcript النماذج الرسمية',
      },
      {
        value: 'ARCHIVE',
        label: isAr ? 'الأرشيف الدائم' : 'Graduate Archive',
        keywords: 'archive graduated dossier الأرشيف المتخرجين',
      },
      {
        value: 'ACADEMIC_TERMS',
        label: isAr ? 'الفصول والتقويم الأكاديمي' : 'Academic Terms & Calendar',
        keywords: 'academic term calendar override الفصول التقويم',
      },
      {
        value: 'GOVERNANCE',
        label: isAr ? 'الحوكمة والإدارة' : 'Governance & Admin',
        keywords: 'governance admin config users mfa الحوكمة الإدارة إعدادات',
      },
    ],
    [isAr, t.overview.allActivityCategories]
  );

  const effectiveSelectedStudentId = useMemo(
    () =>
      students.some((s) => s.id === selectedStudentId)
        ? selectedStudentId
        : (students[0]?.id ?? ''),
    [selectedStudentId, students]
  );

  const canViewGraduateArchive =
    Boolean(actor) &&
    getEffectiveRoleCode(actor) !== RoleCode.GRADUATE_STUDENT &&
    canViewNavigationTab(
      actor,
      [
        RoleCode.GRAD_REGISTRAR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.SYSTEM_ADMIN,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ],
      'GRADUATE_ARCHIVE_VIEW'
    );

  const canViewOnlineAdmissions = canViewNavigationTab(
    actor,
    [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ],
    'STUDENT_ADMIT'
  );

  const canViewAdmissionsCoursesFinance =
    canViewOnlineAdmissions ||
    canViewNavigationTab(actor, [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
      RoleCode.COURSE_INSTRUCTOR,
      RoleCode.FINANCE_OFFICER,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);

  const canViewFacultyPortal = canViewNavigationTab(actor, [
    RoleCode.COURSE_INSTRUCTOR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.SYSTEM_ADMIN,
  ]);

  const canViewGradeConsole = canViewNavigationTab(actor, [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.COURSE_INSTRUCTOR,
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ]);

  const canViewLifecycleResearch = canViewNavigationTab(actor, [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ]);

  const canViewFacultyManagement = canViewNavigationTab(actor, [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ]);

  const effRoleCode = getEffectiveRoleCode(actor);
  const canViewFacultyReports =
    Boolean(actor) &&
    !isActiveRoleExpired(actor) &&
    effRoleCode !== RoleCode.GRADUATE_STUDENT &&
    effRoleCode !== RoleCode.FINANCE_OFFICER;

  const canViewWarningsEngine = canViewNavigationTab(actor, [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ]);

  const canViewQaCenter = canViewNavigationTab(actor, [
    RoleCode.QUALITY_ASSURANCE_OFFICER,
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
  ]);

  const canViewGovernanceAudit = canViewNavigationTab(
    actor,
    [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ],
    'AUDIT_COMPLIANCE_VIEW'
  );

  const canViewNoticeBoard = Boolean(actor) && !isActiveRoleExpired(actor);

  const canViewDepartmentGovernance = canViewNavigationTab(actor, [
    RoleCode.HEAD_OF_DEPARTMENT,
  ]);

  const canViewSystemAdmin = canViewNavigationTab(
    actor,
    [RoleCode.SYSTEM_ADMIN],
    'SYSTEM_ADMIN_MANAGE'
  );

  type NavItemEntry = {
    id: PrimaryNavTab;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    group: 'core' | 'records' | 'governance' | 'support';
    badgeCount?: number;
  };

  const navItems: NavItemEntry[] = useMemo(() => {
    const effectiveRole = actor ? (getEffectiveRoleCode(actor) as RoleCode) : null;
    const deptBadge =
      (commandSummary?.pendingRequestsCount ?? 0) +
      (commandSummary?.pendingExcusesCount ?? 0) +
      (commandSummary?.pendingGradeOverridesCount ?? 0);
    const deskBadge =
      effectiveRole === RoleCode.FINANCE_OFFICER
        ? (commandSummary?.reissues?.needFinanceCount ?? 0) +
          (commandSummary?.tuitionStats?.pendingStudentsCount ?? 0)
        : (commandSummary?.pendingApplicationsCount ?? 0) +
          (commandSummary?.pendingTransfersCount ?? 0);
    const gradeBadge =
      effectiveRole === RoleCode.HEAD_OF_DEPARTMENT
        ? (commandSummary?.gradeCounts?.submitted ?? 0) +
          (commandSummary?.pendingGradeOverridesCount ?? 0)
        : effectiveRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR
          ? commandSummary?.gradeCounts?.deptApproved ?? 0
          : effectiveRole === RoleCode.GRADE_REVIEW_COMMITTEE
            ? commandSummary?.gradeCounts?.underReview ?? 0
            : effectiveRole === RoleCode.COURSE_INSTRUCTOR
              ? commandSummary?.gradeCounts?.draft ?? 0
              : 0;
    const reportsBadge =
      effectiveRole === RoleCode.GRAD_REGISTRAR
        ? commandSummary?.reissues?.paidReadyCount ?? 0
        : 0;
    const studentPortalBadge =
      effectiveRole === RoleCode.GRADUATE_STUDENT
        ? commandSummary?.pendingRequestsCount ?? 0
        : 0;

    return [
      { id: 'overview', label: t.nav.overview, icon: LayoutDashboard, group: 'core' },
      ...(canViewNoticeBoard
        ? [
            {
              id: 'noticeBoard' as PrimaryNavTab,
              label: t.nav.noticeBoard,
              icon: Megaphone,
              group: 'core' as const,
              badgeCount: unreadNoticeCount,
            },
          ]
        : []),
      ...(canViewDepartmentGovernance
        ? [
            {
              id: 'departmentGovernance' as PrimaryNavTab,
              label: t.nav.departmentGovernance,
              icon: Layers,
              group: 'core' as const,
              badgeCount: deptBadge,
            },
          ]
        : []),
      ...(canViewAdmissionsCoursesFinance
        ? [
            {
              id: 'admissionsCoursesFinance' as PrimaryNavTab,
              label: t.nav.admissionsCoursesFinance,
              icon: Landmark,
              group: 'core' as const,
              badgeCount: deskBadge,
            },
          ]
        : []),
      {
        id: 'studentPortal',
        label: t.nav.studentPortal,
        icon: GraduationCap,
        group: 'core',
        badgeCount: studentPortalBadge,
      },
      ...(canViewFacultyPortal
        ? [{ id: 'facultyPortal' as PrimaryNavTab, label: t.nav.facultyPortal, icon: BookOpen, group: 'core' as const }]
        : []),
      ...(canViewGradeConsole
        ? [
            {
              id: 'gradeConsole' as PrimaryNavTab,
              label: t.nav.gradeConsole,
              icon: BookCheck,
              group: 'core' as const,
              badgeCount: gradeBadge,
            },
          ]
        : []),
      ...(canViewLifecycleResearch
        ? [{ id: 'lifecycleResearch' as PrimaryNavTab, label: t.nav.lifecycleResearch, icon: GitBranch, group: 'core' as const }]
        : []),
      ...(canViewWarningsEngine
        ? [
            {
              id: 'warningsEngine' as PrimaryNavTab,
              label: isAr ? 'الإنذارات والنصح الأكاديمي' : 'Warnings & Advising',
              icon: AlertTriangle,
              group: 'core' as const,
            },
          ]
        : []),
      { id: 'academicCalendar', label: t.nav.academicCalendar, icon: CalendarRange, group: 'records' },
      {
        id: 'officialReports',
        label: t.nav.officialReports,
        icon: FileSpreadsheet,
        group: 'records',
        badgeCount: reportsBadge,
      },
      ...(canViewFacultyManagement
        ? [{ id: 'facultyManagement' as PrimaryNavTab, label: t.nav.facultyManagement, icon: UserPlus, group: 'records' as const }]
        : []),
      ...(canViewFacultyReports
        ? [{ id: 'facultyReports' as PrimaryNavTab, label: t.nav.facultyReports, icon: Award, group: 'records' as const }]
        : []),
      ...(canViewGraduateArchive
        ? [{ id: 'graduateArchive' as PrimaryNavTab, label: t.nav.graduateArchive, icon: Archive, group: 'records' as const }]
        : []),
      ...(canViewQaCenter
        ? [{ id: 'qaCenter' as PrimaryNavTab, label: t.nav.qaCenter, icon: ClipboardCheck, group: 'records' as const }]
        : []),
      ...(canViewGovernanceAudit
        ? [{ id: 'governanceAudit' as PrimaryNavTab, label: t.nav.governanceAudit, icon: ShieldCheck, group: 'governance' as const }]
        : []),
      ...(canViewSystemAdmin
        ? [
            {
              id: 'systemAdmin' as PrimaryNavTab,
              label: isAr ? 'إدارة النظام' : 'System Admin',
              icon: Settings,
              group: 'governance' as const,
            },
          ]
        : []),
      { id: 'helpCenter', label: t.nav.helpCenter, icon: HelpCircle, group: 'support' },
    ];
  }, [
    actor,
    canViewAdmissionsCoursesFinance,
    canViewDepartmentGovernance,
    canViewFacultyManagement,
    canViewFacultyPortal,
    canViewFacultyReports,
    canViewGovernanceAudit,
    canViewGradeConsole,
    canViewGraduateArchive,
    canViewLifecycleResearch,
    canViewNoticeBoard,
    canViewQaCenter,
    canViewSystemAdmin,
    canViewWarningsEngine,
    commandSummary,
    isAr,
    t.nav.academicCalendar,
    t.nav.admissionsCoursesFinance,
    t.nav.departmentGovernance,
    t.nav.facultyManagement,
    t.nav.facultyPortal,
    t.nav.facultyReports,
    t.nav.governanceAudit,
    t.nav.gradeConsole,
    t.nav.graduateArchive,
    t.nav.helpCenter,
    t.nav.lifecycleResearch,
    t.nav.noticeBoard,
    t.nav.officialReports,
    t.nav.overview,
    t.nav.qaCenter,
    t.nav.studentPortal,
    unreadNoticeCount,
  ]);

  const navGroups = useMemo(() => {
    const coreIds = new Set<PrimaryNavTab>([
      'overview',
      'departmentGovernance',
      'admissionsCoursesFinance',
      'gradeConsole',
      'officialReports',
      'studentPortal',
      'facultyPortal',
    ]);
    const hiddenWhenMinimal = new Set<PrimaryNavTab>([
      'noticeBoard',
      'lifecycleResearch',
      'warningsEngine',
      'facultyReports',
      'graduateArchive',
      ...(actor?.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ? [] : (['qaCenter'] as PrimaryNavTab[])),
    ]);
    const visibleItems = secondaryModulesEnabled
      ? navItems
      : navItems.filter((i) => !hiddenWhenMinimal.has(i.id));
    return [
      {
        id: 'core' as const,
        title: isAr ? 'العمل اليومي' : 'Daily Work',
        items: visibleItems.filter((i) => coreIds.has(i.id)),
      },
      {
        id: 'more' as const,
        title: isAr ? 'المزيد' : 'More',
        items: visibleItems.filter((i) => !coreIds.has(i.id)),
      },
    ].filter((g) => g.items.length > 0);
  }, [actor?.activeRole, isAr, navItems, secondaryModulesEnabled]);

  useEffect(() => {
    if (!actor) {
      lastLandingRoleKeyRef.current = null;
      return;
    }
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('verify')) {
      return;
    }
    const landingKey = `${actor.userId}:${actor.activeRole}`;
    if (lastLandingRoleKeyRef.current === landingKey) return;
    lastLandingRoleKeyRef.current = landingKey;

    if (actor.activeRole === RoleCode.FINANCE_OFFICER) {
      setAdmissionsInitialSubTab('finance');
      setAdmissionsFinanceSectionTab({ nonce: Date.now(), tab: 'impose' });
      setActiveTab('admissionsCoursesFinance');
    } else if (actor.activeRole === RoleCode.HEAD_OF_DEPARTMENT) {
      setActiveTab('departmentGovernance');
    } else if (actor.activeRole === RoleCode.COURSE_INSTRUCTOR) {
      setActiveTab('facultyPortal');
    } else if (actor.activeRole === RoleCode.GRADUATE_STUDENT) {
      setActiveTab('studentPortal');
    } else {
      setActiveTab('overview');
    }
  }, [actor]);

  useEffect(() => {
    if (!actor) return;
    if (
      activeTab !== 'accountSwitcher' &&
      activeTab !== 'mfaSecurity' &&
      !navItems.some((item) => item.id === activeTab)
    ) {
      setActiveTab('overview');
    }
    if (!navItems.some((item) => item.id === returnTab)) {
      setReturnTab('overview');
    }
  }, [actor, activeTab, navItems, returnTab]);

  const activeNavLabel =
    activeTab === 'accountSwitcher'
      ? t.auth.switchRole
      : activeTab === 'mfaSecurity'
        ? isAr
          ? 'المصادقة الثنائية (MFA)'
          : 'MFA Security'
        : navItems.find((n) => n.id === activeTab)?.label || '';

  if (!actor) {
    return <LoginPage />;
  }

  const renderNavItemButton = (item: NavItemEntry, variant: 'desktop' | 'mobile') => {
    const Icon = item.icon;
    const active = activeTab === item.id;
    const isCollapsed = variant === 'desktop' && sidebarCollapsed;

    return (
      <button
        key={item.id}
        type="button"
        title={isCollapsed ? item.label : undefined}
        aria-label={isCollapsed ? item.label : undefined}
        aria-current={active ? 'page' : undefined}
        onClick={() => navigateToPrimary(item.id)}
        style={
          active
            ? {
                backgroundColor: 'var(--brand-primary)',
                borderRadius: 'var(--brand-radius)',
              }
            : { borderRadius: 'var(--brand-radius)' }
        }
        className={`w-full flex items-center ${
          isCollapsed
            ? 'justify-center px-2 py-2.5'
            : variant === 'mobile'
              ? 'gap-2.5 px-3 py-3 min-h-[44px]'
              : 'gap-2.5 px-2.5 py-2'
        } text-xs font-medium transition-colors text-start ${
          active ? 'text-white' : 'text-slate-700 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
        {!isCollapsed && (
          <>
            <span className={`truncate whitespace-nowrap ${variant === 'desktop' ? 'flex-1' : 'flex-1'}`}>
              {item.label}
            </span>
            {typeof item.badgeCount === 'number' &&
              item.badgeCount > 0 && (
                <span
                  className={`font-mono tabular-nums text-[11px] shrink-0 ${
                    active ? 'text-white/90' : 'text-emerald-700 font-semibold'
                  }`}
                >
                  {formatNumberEn(item.badgeCount)}
                </span>
              )}
          </>
        )}
      </button>
    );
  };

  const renderSortableStudentHeader = (
    field: 'registrationNo' | 'name' | 'gpa' | 'credits',
    label: string,
    align: 'start' | 'end' = 'start'
  ) => {
    const isActive = studentSort?.field === field;
    const ariaSort = isActive
      ? studentSort.direction === 'asc'
        ? 'ascending'
        : 'descending'
      : 'none';
    const nextDirLabel = isAr
      ? isActive && studentSort.direction === 'asc'
        ? 'تنازلي'
        : 'تصاعدي'
      : isActive && studentSort.direction === 'asc'
        ? 'descending'
        : 'ascending';

    return (
      <th
        key={field}
        scope="col"
        aria-sort={ariaSort}
        className={`py-2.5 px-3 ${align === 'end' ? 'text-end' : 'text-start'}`}
      >
        <button
          type="button"
          onClick={() => handleToggleStudentSort(field)}
          title={isAr ? `ترتيب حسب ${label} (${nextDirLabel})` : `Sort by ${label} (${nextDirLabel})`}
          className={`inline-flex items-center ${align === 'end' ? 'justify-end ' : ''}gap-1 font-medium transition-colors hover:text-slate-900 ${
            isActive ? 'text-emerald-800 font-semibold' : 'text-slate-600'
          }`}
        >
          <span>{label}</span>
          {isActive ? (
            studentSort.direction === 'asc' ? (
              <ArrowUp className="no-print w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <ArrowDown className="no-print w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
            )
          ) : (
            <ArrowUpDown className="no-print w-3 h-3 text-slate-600 shrink-0" aria-hidden="true" />
          )}
        </button>
      </th>
    );
  };

  return (
    <div className="min-h-screen flex bg-slate-50 text-slate-900">
      <a href="#main-content" className="skip-to-content no-print">
        {isAr ? 'تخطي إلى المحتوى الرئيسي' : 'Skip to main content'}
      </a>

      {/* Desktop Sidebar Navigation */}
      <aside
        aria-label={isAr ? 'القائمة الجانبية والتنقل' : 'Primary sidebar navigation'}
        className={`no-print hidden md:flex flex-col border-e border-slate-200 bg-white shrink-0 transition-[width] duration-200 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-64'
        }`}
      >
        <div
          className={`border-b border-slate-200 flex items-center justify-between gap-2 ${
            sidebarCollapsed ? 'px-3 py-3.5 justify-center' : 'px-4 py-3.5'
          }`}
        >
          {!sidebarCollapsed ? (
            <div className="flex items-center gap-2.5 min-w-0">
              <BrandMark identity={visualIdentity} size={34} />
              <div className="min-w-0">
                <div className="text-sm font-bold text-slate-900 truncate">
                  {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                </div>
                <div className="text-[11px] text-slate-500 truncate">
                  {isAr ? visualIdentity.systemTitleAr : visualIdentity.systemTitleEn}
                </div>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title={isAr ? 'توسيع القائمة' : 'Expand sidebar'}
              aria-label={isAr ? 'توسيع القائمة الجانبية' : 'Expand sidebar'}
              className="rounded-lg p-1 hover:bg-slate-100"
            >
              <BrandMark identity={visualIdentity} size={32} />
            </button>
          )}
          {!sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(true)}
              title={isAr ? 'طي القائمة الجانبية' : 'Collapse sidebar'}
              aria-label={isAr ? 'طي القائمة الجانبية' : 'Collapse sidebar'}
              className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>

        <nav
          aria-label={isAr ? 'أقسام المنظومة' : 'System modules'}
          className="flex-1 overflow-y-auto p-2.5 space-y-3"
        >
          {sidebarCollapsed && (
            <button
              type="button"
              onClick={() => setSidebarCollapsed(false)}
              title={isAr ? 'توسيع القائمة' : 'Expand sidebar'}
              aria-label={isAr ? 'توسيع القائمة الجانبية' : 'Expand sidebar'}
              className="w-full flex items-center justify-center rounded-md py-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
            >
              <PanelLeftOpen className="w-4 h-4" aria-hidden="true" />
            </button>
          )}

          {navGroups.map((group) => {
            const hasActiveItem = group.items.some((i) => i.id === activeTab);
            const isGroupCollapsed =
              !sidebarCollapsed && Boolean(collapsedGroups[group.id]) && !hasActiveItem;

            return (
              <div key={group.id} className="space-y-0.5">
                {!sidebarCollapsed && (
                  <button
                    type="button"
                    aria-expanded={!isGroupCollapsed}
                    onClick={() =>
                      setCollapsedGroups((prev) => ({
                        ...prev,
                        [group.id]: !prev[group.id],
                      }))
                    }
                    className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                  >
                    <span className="truncate">{group.title}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                        isGroupCollapsed ? '-rotate-90 rtl:rotate-90' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                )}
                {!isGroupCollapsed &&
                  group.items.map((item) => renderNavItemButton(item, 'desktop'))}
              </div>
            );
          })}
        </nav>

        <div className="p-3 border-t border-slate-200 text-xs">
          {sidebarCollapsed ? (
            <div className="flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => openUtilityPage('mfaSecurity')}
                title="MFA"
                aria-label={isAr ? 'المصادقة الثنائية (MFA)' : 'MFA Security'}
                className={`w-10 h-9 inline-flex items-center justify-center rounded-md border ${
                  activeTab === 'mfaSecurity'
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Shield className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={logout}
                title={t.auth.signOut}
                aria-label={t.auth.signOut}
                className="w-10 h-9 inline-flex items-center justify-center rounded-md border border-slate-300 text-red-700 hover:bg-red-50"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          ) : actor ? (
            <div className="space-y-2">
              <div className="font-semibold text-slate-900 truncate">
                {isAr ? actor.fullNameAr : actor.fullNameEn}
              </div>
              {actor.roles.length > 1 ? (
                <select
                  aria-label={t.auth.switchRole}
                  value={actor.activeRole}
                  onChange={(e) => {
                    if (e.target.value && e.target.value !== actor.activeRole) {
                      switchActiveRole(e.target.value);
                    }
                  }}
                  className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-brand"
                >
                  {actor.roles.map((r) => {
                    const isExpired = Boolean(
                      r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
                    );
                    const roleDisplay = isAr
                      ? r.nameAr || ROLE_LABELS[r.roleCode as RoleCode]?.ar || r.roleCode
                      : r.nameEn || ROLE_LABELS[r.roleCode as RoleCode]?.en || r.roleCode;
                    return (
                      <option key={r.id} value={r.roleCode} disabled={isExpired}>
                        {roleDisplay}
                        {isExpired ? (isAr ? ' (منتهي)' : ' (Expired)') : ''}
                      </option>
                    );
                  })}
                </select>
              ) : (
                <div className="text-[11px] text-slate-600 truncate">
                  {isAr
                    ? actor.activeRoleMeta?.nameAr || ROLE_LABELS[actor.activeRole as RoleCode]?.ar || actor.activeRole
                    : actor.activeRoleMeta?.nameEn || ROLE_LABELS[actor.activeRole as RoleCode]?.en || actor.activeRole}
                </div>
              )}
              <div className="flex items-center gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() => openUtilityPage('mfaSecurity')}
                  className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md border px-2 py-1.5 text-[11px] font-medium whitespace-nowrap ${
                    activeTab === 'mfaSecurity'
                      ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                      : 'border-slate-300 text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Shield className="w-3 h-3" />
                  <span>MFA</span>
                </button>
                <button
                  type="button"
                  onClick={logout}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 px-2.5 py-1.5 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                >
                  <LogOut className="w-3 h-3" />
                  <span>{t.auth.signOut}</span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Mobile Navigation Drawer */}
      {mobileNavOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'قائمة التنقل' : 'Navigation menu'}
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileNavOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-900/50 md:hidden flex"
        >
          <div className="w-72 max-w-[85vw] h-full bg-white border-e border-slate-200 flex flex-col shadow-xl">
            <div className="p-4 border-b border-slate-200 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <BrandMark identity={visualIdentity} size={32} />
                <div className="min-w-0">
                  <div className="text-sm font-bold text-slate-900 truncate">
                    {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">
                    {isAr ? visualIdentity.systemTitleAr : visualIdentity.systemTitleEn}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label={isAr ? 'إغلاق القائمة' : 'Close menu'}
                className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto p-3 space-y-3">
              {navGroups.map((group) => {
                const hasActiveItem = group.items.some((i) => i.id === activeTab);
                const isGroupCollapsed = Boolean(collapsedGroups[group.id]) && !hasActiveItem;
                return (
                  <div key={group.id} className="space-y-1">
                    <button
                      type="button"
                      aria-expanded={!isGroupCollapsed}
                      onClick={() =>
                        setCollapsedGroups((prev) => ({
                          ...prev,
                          [group.id]: !prev[group.id],
                        }))
                      }
                      className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold text-slate-500 hover:text-slate-800"
                    >
                      <span>{group.title}</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                          isGroupCollapsed ? '-rotate-90 rtl:rotate-90' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                    {!isGroupCollapsed &&
                      group.items.map((item) => renderNavItemButton(item, 'mobile'))}
                  </div>
                );
              })}
            </nav>

            {actor && (
              <div className="p-3 border-t border-slate-200 text-xs space-y-2.5 pb-safe">
                <div className="font-semibold text-slate-900 truncate">
                  {isAr ? actor.fullNameAr : actor.fullNameEn}
                </div>
                {actor.roles.length > 1 ? (
                  <select
                    aria-label={t.auth.switchRole}
                    value={actor.activeRole}
                    onChange={(e) => {
                      if (e.target.value && e.target.value !== actor.activeRole) {
                        switchActiveRole(e.target.value);
                        setMobileNavOpen(false);
                      }
                    }}
                    className="w-full min-h-[42px] rounded-md border border-slate-300 bg-white px-2.5 py-2 text-xs font-medium text-brand"
                  >
                    {actor.roles.map((r) => {
                      const isExpired = Boolean(
                        r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
                      );
                      const roleDisplay = isAr
                        ? r.nameAr || ROLE_LABELS[r.roleCode as RoleCode]?.ar || r.roleCode
                        : r.nameEn || ROLE_LABELS[r.roleCode as RoleCode]?.en || r.roleCode;
                      return (
                        <option key={r.id} value={r.roleCode} disabled={isExpired}>
                          {roleDisplay}
                          {isExpired ? (isAr ? ' (منتهي)' : ' (Expired)') : ''}
                        </option>
                      );
                    })}
                  </select>
                ) : (
                  <div className="text-[11px] text-slate-600 truncate">
                    {isAr
                      ? actor.activeRoleMeta?.nameAr || ROLE_LABELS[actor.activeRole as RoleCode]?.ar || actor.activeRole
                      : actor.activeRoleMeta?.nameEn || ROLE_LABELS[actor.activeRole as RoleCode]?.en || actor.activeRole}
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => openUtilityPage('mfaSecurity')}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 px-2.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Shield className="w-3.5 h-3.5" />
                    <span>MFA</span>
                  </button>
                  <button
                    type="button"
                    onClick={logout}
                    className="min-h-[42px] inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>{t.auth.signOut}</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Main Content Shell */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Clean 3-Zone Top Bar (sticky compact 52px bar on mobile) */}
        <header className="no-print sticky top-0 z-30 h-[52px] md:h-auto flex items-center justify-between gap-2 sm:gap-4 border-b border-slate-200 bg-white/95 backdrop-blur-md px-3 sm:px-6 py-2 sm:py-3">
          <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label={isAr ? 'فتح قائمة التنقل' : 'Open navigation menu'}
              className="md:hidden inline-flex items-center justify-center rounded-md border border-slate-300 min-w-[40px] min-h-[40px] p-2 text-slate-700 hover:bg-slate-50 shrink-0"
            >
              <Menu className="w-4 h-4" aria-hidden="true" />
            </button>

            <span className="text-sm font-semibold text-slate-900 truncate">
              {activeNavLabel}
            </span>

            {publicData?.activeTerm && (
              <button
                type="button"
                onClick={() => navigateToPrimary('academicCalendar')}
                className="hidden sm:inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-brand transition-colors whitespace-nowrap shrink-0"
              >
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <span>
                  {isAr ? publicData.activeTerm.labelAr : publicData.activeTerm.labelEn}
                </span>
                <span className="font-mono tabular-nums text-[11px]">
                  ({publicData.activeTerm.code})
                </span>
              </button>
            )}

          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLocale(isAr ? 'en-US' : 'ar-LY')}
              aria-label={isAr ? 'Switch to English' : 'التبديل إلى العربية'}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white min-h-[38px] sm:min-h-0 px-2.5 sm:px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="sm:hidden">{isAr ? 'EN' : 'عربي'}</span>
              <span className="hidden sm:inline">{isAr ? 'English' : 'العربية'}</span>
            </button>

            <button
              type="button"
              onClick={() => openUtilityPage('accountSwitcher')}
              aria-label={actor ? t.auth.switchRole : t.auth.signIn}
              className="btn-brand inline-flex items-center justify-center gap-1.5 min-h-[38px] sm:min-h-0 px-2.5 sm:px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <UserCheck className="w-3.5 h-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">{actor ? t.auth.switchRole : t.auth.signIn}</span>
            </button>
          </div>
        </header>

        {/* Viewport Body */}
        <main
          id="main-content"
          tabIndex={-1}
          className="flex-1 p-3.5 sm:p-6 pb-20 md:pb-6 max-w-7xl w-full mx-auto space-y-4 sm:space-y-5"
        >
          {/* Role Advisories */}
          {isReadOnlyActor(actor) && (
            <div
              role="status"
              className="no-print rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900 flex flex-wrap items-center justify-between gap-2"
            >
              <span>{t.auth.readOnlyNotice}</span>
              {canViewQaCenter && activeTab !== 'qaCenter' && (
                <button
                  type="button"
                  onClick={() => navigateToPrimary('qaCenter')}
                  className="rounded-md border border-amber-700 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                >
                  {isAr ? 'فتح مركز ضمان الجودة' : 'Open QA Center'}
                </button>
              )}
            </div>
          )}

          {actor && isActiveRoleExpired(actor) ? (
            <div
              role="alert"
              className="no-print rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900"
            >
              {t.auth.expiredNotice}
            </div>
          ) : (
            actor &&
            actor.roles.some(
              (r) => r.expiresAt && new Date(r.expiresAt).getTime() <= Date.now()
            ) && (
              <div
                role="status"
                className="no-print rounded-lg border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-900"
              >
                {isAr
                  ? 'تنبيه: لديك عضوية/دور ثانوي منتهي الصلاحية في حسابك؛ تقتصر جلستك الآن على الدور النشط الساري.'
                  : 'Advisory: A secondary role in your account has expired; your active session remains restricted to your current valid role.'}
              </div>
            )
          )}

          {actor?.activeRole === RoleCode.GRADUATE_STUDENT && studentUnreadAlerts.length > 0 && (() => {
            const topAlert = studentUnreadAlerts[0];
            const isBarredAlert = topAlert.eventType === 'ATTENDANCE_BARRED';
            return (
              <div
                role={isBarredAlert ? 'alert' : 'status'}
                className={`no-print rounded-lg border px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-3 ${
                  isBarredAlert
                    ? 'border-red-300 bg-red-50 text-red-900'
                    : 'border-amber-300 bg-amber-50 text-amber-950'
                }`}
              >
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  {isBarredAlert ? (
                    <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                  ) : (
                    <BellRing className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                  )}
                  <div className="min-w-0 space-y-0.5">
                    <div className="font-semibold">
                      {topAlert.subject ||
                        (isAr
                          ? 'تنبيه غياب مبكر (أكثر من 15%) — القرار 501'
                          : 'Early Absence Alert (>15%) — Decree 501')}
                      {studentUnreadAlerts.length > 1 && (
                        <span className="font-mono tabular-nums text-[11px] font-medium ms-2">
                          (+{formatNumberEn(studentUnreadAlerts.length - 1)}{' '}
                          {isAr ? 'أخرى' : 'more'})
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] opacity-90 line-clamp-2 whitespace-pre-line">
                      {topAlert.messagePreview}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {activeTab !== 'studentPortal' && (
                    <button
                      type="button"
                      onClick={() => navigateToPrimary('studentPortal')}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-semibold bg-white whitespace-nowrap shrink-0 ${
                        isBarredAlert
                          ? 'border-red-700 text-red-900 hover:bg-red-100'
                          : 'border-amber-700 text-amber-900 hover:bg-amber-100'
                      }`}
                    >
                      {isAr ? 'مراجعة الحضور والأعذار' : 'Review Attendance & Excuses'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={dismissingAlertId === topAlert.id}
                    onClick={() => handleDismissStudentAlert(topAlert.id)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {isAr ? 'تم الاطلاع' : 'Dismiss'}
                  </button>
                </div>
              </div>
            );
          })()}

          {/* Active Tab Content */}
          {activeTab === 'overview' && (
            <div className="space-y-5">
              {/* Streamlined Overview Header + Inline Quick Actions */}
              {(() => {
                const canAddStudent =
                  Boolean(actor) &&
                  canPerformAction(
                    actor,
                    [
                      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                      RoleCode.HEAD_OF_DEPARTMENT,
                      RoleCode.GRAD_REGISTRAR,
                    ],
                    'STUDENT_ADMIT'
                  );
                const canIssueReport =
                  Boolean(actor) &&
                  (getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
                    ? canPerformAction(
                        actor,
                        [RoleCode.GRADUATE_STUDENT],
                        'STUDENT_DRAFT_REPORT_VIEW'
                      )
                    : canPerformAction(
                        actor,
                        [
                          RoleCode.UNIVERSITY_VP_ACADEMIC,
                          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                          RoleCode.HEAD_OF_DEPARTMENT,
                          RoleCode.GRAD_REGISTRAR,
                          RoleCode.COURSE_INSTRUCTOR,
                          RoleCode.ACADEMIC_SUPERVISOR,
                          RoleCode.DEFENSE_COMMITTEE,
                        ],
                        'OFFICIAL_REPORT_ISSUE'
                      ));

                return (
                  <div className="no-print flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
                    <div className="min-w-0">
                      <h1 className="text-xl font-semibold text-slate-900">{t.overview.title}</h1>
                      <p className="text-xs text-slate-600 mt-1">{t.overview.subtitle}</p>
                    </div>
                    {(canAddStudent || canIssueReport) && (
                      <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                        {actor &&
                          [
                            RoleCode.SYSTEM_ADMIN,
                            RoleCode.UNIVERSITY_VP_ACADEMIC,
                            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                            RoleCode.HEAD_OF_DEPARTMENT,
                            RoleCode.GRAD_REGISTRAR,
                            RoleCode.COURSE_INSTRUCTOR,
                            RoleCode.QUALITY_ASSURANCE_OFFICER,
                          ].includes(getEffectiveRoleCode(actor) as RoleCode) && (
                            <button
                              type="button"
                              onClick={() => setShowOverviewCourseSheets(true)}
                              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <Printer className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
                              <span>{isAr ? 'كشوف النتائج (A4)' : 'Result Sheets (A4)'}</span>
                            </button>
                          )}
                        {canIssueReport && (
                          <button
                            type="button"
                            onClick={() => navigateToPrimary('officialReports')}
                            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <FileCheck2 className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                            <span>{isAr ? 'إصدار تقرير' : 'Issue Report'}</span>
                          </button>
                        )}
                        {canAddStudent && (
                          <button
                            type="button"
                            onClick={() =>
                              navigateToPrimary('admissionsCoursesFinance', {
                                admissionsSubTab: 'admissions',
                                admissionsMode: 'directAdmit',
                              })
                            }
                            className="btn-brand inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium whitespace-nowrap shrink-0"
                          >
                            <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'إضافة طالب' : 'Add Student'}</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })()}

              {secondaryModulesEnabled &&
                actor &&
                !isReadOnlyActor(actor) &&
                !isActiveRoleExpired(actor) && (
                  <ActiveSurveysSection compactOnEmpty onSubmitted={handleDataChanged} />
                )}

              {secondaryModulesEnabled && topNoticeItem && unreadNoticeCount > 0 && (
                <div className="no-print rounded-lg border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0 flex-1">
                    <Megaphone className="w-4 h-4 text-brand shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                        <span
                          className={
                            topNoticeItem.priority === 'URGENT'
                              ? 'text-red-700 font-semibold'
                              : topNoticeItem.priority === 'IMPORTANT'
                                ? 'text-amber-700 font-semibold'
                                : 'text-slate-600 font-medium'
                          }
                        >
                          {isAr ? 'لوحة الإعلانات' : 'Notice Board'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {topNoticeItem.scopeLevel === 'UNIVERSITY'
                            ? isAr
                              ? 'على مستوى الجامعة'
                              : 'University-Wide'
                            : topNoticeItem.scopeLevel === 'COLLEGE'
                              ? isAr
                                ? topNoticeItem.targetCollegeNameAr
                                : topNoticeItem.targetCollegeNameEn
                              : isAr
                                ? topNoticeItem.targetDepartmentNameAr
                                : topNoticeItem.targetDepartmentNameEn}
                        </span>
                        {unreadNoticeCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums text-emerald-700 font-medium">
                              {formatNumberEn(unreadNoticeCount)}{' '}
                              {isAr ? 'إعلان غير مقروء' : 'unread'}
                            </span>
                          </>
                        )}
                      </div>
                      <p className="text-xs font-semibold text-slate-900 truncate">
                        {isAr ? topNoticeItem.titleAr : topNoticeItem.titleEn}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateToPrimary('noticeBoard')}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    {isAr ? 'فتح لوحة الإعلانات' : 'Open Notice Board'}
                  </button>
                </div>
              )}

              {/* Unified Hairline KPI Strip — shown immediately above the fold */}
              <div
                className={`print-kpi-grid grid grid-cols-2 lg:grid-cols-4 rounded-lg border border-slate-200 bg-white overflow-hidden ${
                  printMode !== 'registry' ? 'no-print' : ''
                }`}
              >
                <div className="print-kpi-card px-4 py-3.5 border-b border-e border-slate-200 lg:border-b-0">
                  <p className="text-xs font-medium text-slate-500">{t.overview.totalStudents}</p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                    {formatNumberEn(publicData?.stats.totalStudents ?? 0)}
                  </p>
                </div>
                <div className="print-kpi-card px-4 py-3.5 border-b border-slate-200 lg:border-b-0 lg:border-e">
                  <p className="text-xs font-medium text-slate-500">{t.overview.activeResearch}</p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                    {formatNumberEn(publicData?.stats.activeResearch ?? 0)}
                  </p>
                </div>
                <div className="print-kpi-card px-4 py-3.5 border-e border-slate-200">
                  <p className="text-xs font-medium text-slate-500">{t.overview.lockedGrades}</p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-brand">
                    {formatNumberEn(publicData?.stats.lockedGrades ?? 0)}
                  </p>
                </div>
                <div className="print-kpi-card px-4 py-3.5">
                  <p className="text-xs font-medium text-slate-500">{t.overview.verifiedDocs}</p>
                  <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                    {formatNumberEn(publicData?.stats.verifiedDocs ?? 0)}
                  </p>
                </div>
              </div>

              {/* Fall 2026 Operational Action Queue (Resumption & Retakes) */}
              {actor &&
                [
                  RoleCode.SYSTEM_ADMIN,
                  RoleCode.UNIVERSITY_VP_ACADEMIC,
                  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                  RoleCode.HEAD_OF_DEPARTMENT,
                  RoleCode.GRAD_REGISTRAR,
                  RoleCode.FINANCE_OFFICER,
                  RoleCode.QUALITY_ASSURANCE_OFFICER,
                ].includes(getEffectiveRoleCode(actor) as RoleCode) && (
                  <FallRetakeReadinessCard
                    onSelectStudentProfile={(studentId) => {
                      setSelectedStudentId(studentId);
                      navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
                    }}
                  />
                )}

              {/* Student Registry Table */}
              {actor && (
                <div
                  className={`print-card rounded-lg border border-slate-200 bg-white ${
                    printMode !== 'registry' ? 'no-print' : ''
                  }`}
                >
                  {/* A4 Archival Header (revealed only during browser Print / Export to PDF) */}
                  <div className="print-only-header print-letterhead items-center justify-between gap-4 border-b-2 border-slate-900 p-4 mb-2">
                    <div className="flex items-center gap-3">
                      <BrandMark identity={visualIdentity} size={42} />
                      <div className="space-y-0.5 text-xs">
                        <div className="font-bold text-sm text-slate-900">
                          {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                        </div>
                        <div className="text-slate-700">
                          {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
                        </div>
                      </div>
                    </div>
                    <div className="text-end text-xs space-y-0.5">
                      <div className="font-bold text-slate-900">
                        {isAr ? 'كشف سجل طلبة الدراسات العليا' : 'Graduate Student Registry Archival Extract'}
                      </div>
                      <div className="font-mono tabular-nums text-[11px] text-slate-600">
                        {isAr
                          ? `إجمالي السجلات: ${filteredStudents.length} من ${students.length}`
                          : `Records: ${filteredStudents.length} of ${students.length}`}
                        {' · '}
                        {new Date().toISOString().slice(0, 10)}
                      </div>
                      {hasActiveOverviewFilters && (
                        <div className="text-[10px] text-slate-500">
                          {isAr ? 'مصفى حسب معايير البحث الحالية' : 'Filtered table view'}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="border-b border-slate-200 p-4 space-y-3">
                    {(() => {
                      const secondaryFilterCount =
                        (departmentFilter ? 1 : 0) +
                        (trackFilter ? 1 : 0) +
                        (financialFilter ? 1 : 0);
                      const isAdvancedOpen = showAdvancedOverviewFilters || secondaryFilterCount > 0;
                      const hasSavableCombination = Boolean(
                        collegeFilter || departmentFilter || stateFilter
                      );

                      return (
                        <>
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5">
                              <h2 className="text-sm font-semibold text-slate-900">
                                {t.overview.directoryTitle}
                              </h2>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="text-xs font-mono tabular-nums text-slate-500">
                                {isAr
                                  ? `${formatNumberEn(filteredStudents.length)} من ${formatNumberEn(students.length)}`
                                  : `${formatNumberEn(filteredStudents.length)} / ${formatNumberEn(students.length)}`}
                              </span>
                            </div>

                            <div className="no-print flex flex-wrap items-center gap-2 w-full sm:w-auto">
                              {hasSavableCombination && !saveViewOpen && (
                                <button
                                  type="button"
                                  onClick={handleOpenSaveView}
                                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                                >
                                  <BookmarkPlus className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                                  <span>{isAr ? 'حفظ العرض' : 'Save View'}</span>
                                </button>
                              )}
                              {hasActiveOverviewFilters && (
                                <button
                                  type="button"
                                  onClick={resetOverviewFilters}
                                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                                >
                                  <RotateCcw className="w-3 h-3" />
                                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={handleExportRegistryCsv}
                                disabled={filteredStudents.length === 0}
                                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0"
                              >
                                <Download className="w-3.5 h-3.5 text-brand" />
                                <span>{isAr ? 'تنزيل CSV' : 'CSV'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setListPrintGeneratedAt(new Date().toISOString());
                                  setPrintMode('registryPreview');
                                  setListPreviewOpen(true);
                                }}
                                className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <Printer className="w-3.5 h-3.5 text-brand" />
                                <span>{isAr ? 'طباعة / PDF' : 'Print'}</span>
                              </button>
                            </div>
                          </div>

                          {(savedViews.length > 0 || saveViewOpen) && (
                            <div className="no-print space-y-2">
                              {savedViews.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 shrink-0">
                                    <Bookmark className="w-3 h-3 text-brand" aria-hidden="true" />
                                    <span>{isAr ? 'العروض المحفوظة:' : 'Saved Views:'}</span>
                                  </span>
                                  {savedViews.map((view) => {
                                    const isActiveView =
                                      collegeFilter === view.collegeId &&
                                      departmentFilter === view.departmentId &&
                                      stateFilter === view.stateFilter;
                                    const matchingCount = students.filter(
                                      (s) =>
                                        (!view.collegeId || s.collegeId === view.collegeId) &&
                                        (!view.departmentId || s.departmentId === view.departmentId) &&
                                        (!view.stateFilter || s.currentState === view.stateFilter)
                                    ).length;
                                    const filterTitle = buildSavedViewSummary(
                                      view.collegeId,
                                      view.departmentId,
                                      view.stateFilter
                                    );
                                    return (
                                      <div
                                        key={view.id}
                                        className={`inline-flex items-stretch rounded-md border overflow-hidden transition-colors ${
                                          isActiveView
                                            ? 'border-emerald-800 bg-emerald-800 text-white'
                                            : 'border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
                                        }`}
                                      >
                                        <button
                                          type="button"
                                          title={filterTitle || view.name}
                                          aria-pressed={isActiveView}
                                          onClick={() => handleApplySavedView(view)}
                                          className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium whitespace-nowrap"
                                        >
                                          <span>{view.name}</span>
                                          <span
                                            className={`font-mono tabular-nums text-[11px] ${
                                              isActiveView ? 'text-emerald-100' : 'text-slate-500'
                                            }`}
                                          >
                                            ({formatNumberEn(matchingCount)})
                                          </span>
                                        </button>
                                        <button
                                          type="button"
                                          disabled={deletingViewId === view.id}
                                          onClick={() => void handleDeleteSavedView(view.id)}
                                          aria-label={
                                            isAr
                                              ? `حذف العرض ${view.name}`
                                              : `Remove saved view ${view.name}`
                                          }
                                          title={isAr ? 'حذف العرض المحفوظ' : 'Remove saved view'}
                                          className={`px-1.5 py-1 inline-flex items-center justify-center border-s transition-colors disabled:opacity-45 ${
                                            isActiveView
                                              ? 'border-emerald-700 text-emerald-100 hover:bg-emerald-900 hover:text-white'
                                              : 'border-slate-200 text-slate-500 hover:bg-slate-200 hover:text-slate-900'
                                          }`}
                                        >
                                          <X className="w-3 h-3" aria-hidden="true" />
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}

                              {saveViewOpen && (
                                <form
                                  onSubmit={handleCreateSavedView}
                                  className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-2 text-xs"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                                    <span>
                                      {isAr ? 'المعايير المحددة: ' : 'Filters: '}
                                      <strong className="text-slate-900 font-medium">
                                        {buildSavedViewSummary(
                                          collegeFilter,
                                          departmentFilter,
                                          stateFilter
                                        )}
                                      </strong>
                                    </span>
                                  </div>
                                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                    <input
                                      type="text"
                                      autoFocus
                                      maxLength={60}
                                      value={saveViewName}
                                      onChange={(e) => setSaveViewName(e.target.value)}
                                      aria-label={isAr ? 'اسم العرض المحفوظ' : 'Saved view name'}
                                      placeholder={
                                        isAr
                                          ? 'أدخل اسماً مختصراً للعرض المحفوظ...'
                                          : 'Enter a short name for this saved view...'
                                      }
                                      className="flex-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500"
                                    />
                                    <div className="flex items-center gap-2 shrink-0">
                                      <button
                                        type="submit"
                                        disabled={saveViewBusy || saveViewName.trim().length < 2}
                                        className="btn-brand px-3.5 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                                      >
                                        {saveViewBusy
                                          ? isAr
                                            ? 'جاري الحفظ...'
                                            : 'Saving...'
                                          : isAr
                                            ? 'حفظ العرض'
                                            : 'Save View'}
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setSaveViewOpen(false);
                                          setSaveViewError('');
                                        }}
                                        className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                                      >
                                        {isAr ? 'إلغاء' : 'Cancel'}
                                      </button>
                                    </div>
                                  </div>
                                  {saveViewError && (
                                    <p className="text-[11px] font-medium text-red-700">
                                      {saveViewError}
                                    </p>
                                  )}
                                </form>
                              )}
                            </div>
                          )}

                          <div className="no-print space-y-2.5">

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5">
                            <div className="relative lg:col-span-5">
                              <Search
                                className="w-3.5 h-3.5 text-slate-600 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
                                aria-hidden="true"
                              />
                              <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                aria-label={
                                  isAr
                                    ? 'ابحث بالاسم، رقم القيد، الرقم الوطني، البرنامج'
                                    : 'Search student registry by name, registration number, national ID, or program'
                                }
                                placeholder={
                                  isAr
                                    ? 'ابحث بالاسم، رقم القيد، الرقم الوطني، البرنامج...'
                                    : 'Search name, reg no, national ID, program...'
                                }
                                className="w-full min-h-[42px] sm:min-h-0 rounded-lg border border-slate-300 ps-8 pe-8 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-900 placeholder:text-slate-500"
                              />
                              {searchQuery && (
                                <button
                                  type="button"
                                  onClick={() => setSearchQuery('')}
                                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                                  className="absolute top-1/2 -translate-y-1/2 end-1.5 inline-flex items-center justify-center w-7 h-7 sm:w-5 sm:h-5 rounded text-slate-600 hover:text-slate-900"
                                >
                                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                                </button>
                              )}
                            </div>

                            <div className="lg:col-span-3">
                              <SearchableSelect
                                value={collegeFilter}
                                onChange={(val) => {
                                  setCollegeFilter(val);
                                  setDepartmentFilter('');
                                }}
                                clearable
                                ariaLabel={t.overview.allColleges}
                                placeholder={t.overview.allColleges}
                                searchPlaceholder={isAr ? 'بحث في الكليات...' : 'Search colleges...'}
                                options={[
                                  { value: '', label: t.overview.allColleges },
                                  ...(publicData?.colleges ?? []).map((c) => ({
                                    value: c.id,
                                    code: c.code,
                                    label: isAr ? c.name_ar : c.name_en,
                                    keywords: `${c.name_ar} ${c.name_en}`,
                                  })),
                                ]}
                              />
                            </div>

                            <div className="lg:col-span-2">
                              <SearchableSelect
                                value={stateFilter}
                                onChange={setStateFilter}
                                clearable
                                ariaLabel={t.overview.allStates}
                                placeholder={t.overview.allStates}
                                searchPlaceholder={isAr ? 'بحث في حالات القيد...' : 'Search states...'}
                                options={[
                                  { value: '', label: t.overview.allStates },
                                  ...Object.values(StudentLifecycleState).map((st) => ({
                                    value: st,
                                    code: st,
                                    label: isAr ? LIFECYCLE_LABELS[st].ar : LIFECYCLE_LABELS[st].en,
                                    keywords: `${LIFECYCLE_LABELS[st].ar} ${LIFECYCLE_LABELS[st].en}`,
                                  })),
                                ]}
                              />
                            </div>

                            <div className="lg:col-span-2 flex">
                              <button
                                type="button"
                                onClick={() => setShowAdvancedOverviewFilters((prev) => !prev)}
                                aria-expanded={isAdvancedOpen}
                                className={`w-full min-h-[42px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 sm:py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                                  isAdvancedOpen
                                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                }`}
                              >
                                <span>{isAr ? 'فلاتر إضافية' : 'More Filters'}</span>
                                {secondaryFilterCount > 0 && (
                                  <span className="font-mono tabular-nums text-[11px] font-semibold">
                                    ({secondaryFilterCount})
                                  </span>
                                )}
                                <ChevronDown
                                  className={`w-3.5 h-3.5 transition-transform ${
                                    isAdvancedOpen ? 'rotate-180' : ''
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          {isAdvancedOpen && (
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 border-t border-slate-100">
                              <SearchableSelect
                                value={departmentFilter}
                                onChange={setDepartmentFilter}
                                clearable
                                ariaLabel={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by department'}
                                placeholder={isAr ? 'كل الأقسام العلمية' : 'All Departments'}
                                searchPlaceholder={isAr ? 'بحث في الأقسام...' : 'Search departments...'}
                                options={[
                                  { value: '', label: isAr ? 'كل الأقسام العلمية' : 'All Departments' },
                                  ...departmentOptions.map((d) => ({
                                    value: d.id,
                                    label: isAr ? d.nameAr : d.nameEn,
                                    sublabel: isAr ? d.collegeAr : d.collegeEn,
                                    keywords: `${d.nameAr} ${d.nameEn}`,
                                  })),
                                ]}
                              />

                              <SearchableSelect
                                value={trackFilter}
                                onChange={setTrackFilter}
                                clearable
                                minWidth={190}
                                ariaLabel={isAr ? 'تصفية حسب الدرجة العلمية' : 'Filter by degree track'}
                                placeholder={isAr ? 'كل الدرجات' : 'All Tracks'}
                                options={[
                                  { value: '', label: isAr ? 'كل الدرجات' : 'All Tracks' },
                                  {
                                    value: DegreeTrack.HIGH_DIPLOMA_MASTERS,
                                    label: isAr
                                      ? DEGREE_TRACK_LABELS.HIGH_DIPLOMA_MASTERS.ar
                                      : DEGREE_TRACK_LABELS.HIGH_DIPLOMA_MASTERS.en,
                                  },
                                  {
                                    value: DegreeTrack.DOCTORATE,
                                    label: isAr
                                      ? DEGREE_TRACK_LABELS.DOCTORATE.ar
                                      : DEGREE_TRACK_LABELS.DOCTORATE.en,
                                  },
                                ]}
                              />

                              <SearchableSelect
                                value={financialFilter}
                                onChange={setFinancialFilter}
                                clearable
                                minWidth={180}
                                ariaLabel={isAr ? 'تصفية حسب الوضع المالي' : 'Filter by financial status'}
                                placeholder={isAr ? 'الوضع المالي' : 'Finance'}
                                options={[
                                  { value: '', label: isAr ? 'الوضع المالي: الكل' : 'Finance: All' },
                                  { value: 'CLEAR', label: t.overview.clear },
                                  { value: 'HOLD', label: t.overview.hold },
                                ]}
                              />
                            </div>
                          )}
                        </div>
                      </>
                    );
                  })()}
                    {/* Contextual Batch Update Toolbar & Inline Confirmation */}
                    {(selectedStudentIds.length > 0 || batchFeedback) && (
                      <div className="no-print space-y-3 border-t border-slate-200 pt-3">
                        {selectedStudentIds.length > 0 && (
                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <Layers className="w-4 h-4 text-brand shrink-0" />
                              <span className="font-semibold text-slate-900 font-mono tabular-nums">
                                {isAr
                                  ? `${selectedStudentIds.length} ملف محدد`
                                  : `${selectedStudentIds.length} selected`}
                              </span>
                              <span aria-hidden="true" className="text-slate-300">
                                ·
                              </span>
                              <span className="text-slate-600">
                                {isAr
                                  ? 'اختر إجراء تحديث جماعي للحالة اللائحية'
                                  : 'Choose a bulk lifecycle status transition'}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={handleBatchPrintProfiles}
                                disabled={batchPrintLoading}
                                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0 tabular-nums"
                              >
                                {batchPrintLoading ? (
                                  <RefreshCw className="w-3.5 h-3.5 text-brand animate-spin shrink-0" />
                                ) : (
                                  <Printer className="w-3.5 h-3.5 text-brand shrink-0" />
                                )}
                                <span>
                                  {batchPrintLoading
                                    ? isAr
                                      ? 'جاري تجهيز الملفات...'
                                      : 'Preparing Preview...'
                                    : isAr
                                      ? `معاينة طباعة الملفات (${formatNumberEn(
                                          selectedStudentIds.length
                                        )})`
                                      : `Print Preview (${formatNumberEn(
                                          selectedStudentIds.length
                                        )})`}
                                </span>
                              </button>

                              <div className="relative" ref={batchMenuRef}>
                                <button
                                  type="button"
                                  onClick={() => setBatchMenuOpen((open) => !open)}
                                  aria-expanded={batchMenuOpen}
                                  className="btn-brand inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
                                >
                                  <span>{isAr ? 'تحديث جماعي' : 'Batch Update'}</span>
                                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                                </button>

                                {batchMenuOpen && (
                                  <div
                                    role="menu"
                                    className="absolute end-0 mt-1.5 w-80 max-w-[calc(100vw-3rem)] rounded-lg border border-slate-200 bg-white shadow-lg z-30 py-1.5"
                                  >
                                    <div className="px-3 py-1.5 border-b border-slate-100 text-[11px] font-medium text-slate-500">
                                      {isAr
                                        ? 'التحديث الجماعي لحالة القيد (القرار 501)'
                                        : 'Bulk Lifecycle Transition (Decree 501)'}
                                    </div>
                                    {!canBatchLifecycle || batchRuleOptions.length === 0 ? (
                                      <div className="px-3 py-3 text-xs text-amber-900 bg-amber-50/70 flex items-start gap-2">
                                        <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                        <span>
                                          {isAr
                                            ? 'لا يملك الدور النشط حالياً صلاحية تنفيذ انتقالات جماعية لحالة الطلبة.'
                                            : 'Your active role does not have bulk lifecycle transition authority.'}
                                        </span>
                                      </div>
                                    ) : (
                                      <div className="max-h-72 overflow-y-auto divide-y divide-slate-100">
                                        {batchRuleOptions.map(({ rule, eligibleCount }) => (
                                          <button
                                            key={rule.eventName}
                                            type="button"
                                            role="menuitem"
                                            disabled={eligibleCount === 0}
                                            onClick={() => startBatchTransition(rule)}
                                            className="w-full px-3 py-2 text-start hover:bg-slate-50 disabled:opacity-45 disabled:hover:bg-white flex items-center justify-between gap-2 transition-colors"
                                          >
                                            <div className="min-w-0">
                                              <div className="text-xs font-medium text-slate-900 truncate">
                                                {isAr ? rule.labelAr : rule.labelEn}
                                              </div>
                                              <div className="text-[11px] text-slate-500 truncate">
                                                {'→ '}
                                                {isAr
                                                  ? LIFECYCLE_LABELS[rule.nextState]?.ar
                                                  : LIFECYCLE_LABELS[rule.nextState]?.en}
                                              </div>
                                            </div>
                                            <span
                                              className={`font-mono tabular-nums text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                                                eligibleCount > 0
                                                  ? 'text-emerald-800'
                                                  : 'text-slate-500'
                                              }`}
                                            >
                                              {eligibleCount}/{selectedStudentIds.length}
                                            </span>
                                          </button>
                                        ))}
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedStudentIds([]);
                                  setPendingBatchRule(null);
                                  setBatchMenuOpen(false);
                                  setBatchPrintProfiles(null);
                                  setPrintMode('registry');
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                              >
                                <X className="w-3.5 h-3.5" aria-hidden="true" />
                                <span>{isAr ? 'إلغاء التحديد' : 'Clear'}</span>
                              </button>
                            </div>
                          </div>
                        )}

                        {pendingBatchRule && selectedStudentIds.length > 0 && (
                          <form
                            onSubmit={handleSubmitBatchTransition}
                            className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="text-xs font-semibold text-slate-900">
                                {isAr ? pendingBatchRule.labelAr : pendingBatchRule.labelEn}
                                {' · '}
                                <span className="text-emerald-800">
                                  {'→ '}
                                  {isAr
                                    ? LIFECYCLE_LABELS[pendingBatchRule.nextState]?.ar
                                    : LIFECYCLE_LABELS[pendingBatchRule.nextState]?.en}
                                </span>
                              </div>
                              <span className="text-[11px] font-mono tabular-nums text-slate-600">
                                {isAr
                                  ? `سيُطبق على ${selectedStudentIds.length} ملف محدد مع التحقق اللائحي`
                                  : `Applying to ${selectedStudentIds.length} selected record(s) with Decree 501 guards`}
                              </span>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                              <input
                                type="text"
                                required
                                value={batchDecreeRef}
                                onChange={(e) => setBatchDecreeRef(e.target.value)}
                                aria-label={
                                  isAr ? 'رقم القرار أو الإحالة' : 'Decree or Reference Number'
                                }
                                placeholder={
                                  isAr ? 'رقم القرار / الإحالة...' : 'Decree / Reference No...'
                                }
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono text-slate-900 placeholder:text-slate-500"
                              />
                              <input
                                type="text"
                                value={batchNotes}
                                onChange={(e) => setBatchNotes(e.target.value)}
                                aria-label={
                                  isAr ? 'ملاحظات القرار الجماعي' : 'Batch resolution notes'
                                }
                                placeholder={
                                  isAr ? 'ملاحظات القرار الجماعي (اختياري)...' : 'Resolution notes (optional)...'
                                }
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500"
                              />
                              <div className="flex items-center justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setPendingBatchRule(null)}
                                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  {isAr ? 'إلغاء' : 'Cancel'}
                                </button>
                                <button
                                  type="submit"
                                  disabled={batchSubmitting}
                                  className="btn-brand px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                                >
                                  {batchSubmitting
                                    ? isAr
                                      ? 'جاري التنفيذ...'
                                      : 'Applying...'
                                    : isAr
                                      ? 'تأكيد التحديث الجماعي'
                                      : 'Confirm Batch Update'}
                                </button>
                              </div>
                            </div>
                          </form>
                        )}

                        {batchFeedback && (() => {
                          const revertedItemCount =
                            batchFeedback.reverted?.revertedCount ??
                            batchFeedback.revertedItems?.length ??
                            0;
                          const remainingCount =
                            batchFeedback.remainingRevertableCount ??
                            Math.max(
                              0,
                              (batchFeedback.summary?.succeededCount ?? 0) - revertedItemCount
                            );
                          return (
                            <div
                              role={batchFeedback.error || batchFeedback.revertError ? 'alert' : 'status'}
                              className={`rounded-lg border px-4 py-3 text-xs space-y-2 ${
                                batchFeedback.reverted
                                  ? 'border-slate-300 bg-slate-50 text-slate-900'
                                  : batchFeedback.error ||
                                      batchFeedback.revertError ||
                                      (batchFeedback.summary?.failedCount ?? 0) > 0
                                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                                    : 'border-emerald-200 bg-emerald-50 text-emerald-950'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2 font-semibold">
                                  {batchFeedback.reverted ? (
                                    <RotateCcw className="w-4 h-4 shrink-0 text-amber-700" />
                                  ) : batchFeedback.error || batchFeedback.revertError ? (
                                    <ShieldAlert className="w-4 h-4 shrink-0 text-amber-800" />
                                  ) : (
                                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-800" />
                                  )}
                                  <span>
                                    {batchFeedback.reverted
                                      ? isAr
                                        ? `تم التراجع عن التحديث الجماعي واستعادة ${formatNumberEn(batchFeedback.reverted.revertedCount)} ملف طالب`
                                        : `Reverted batch update: restored ${formatNumberEn(batchFeedback.reverted.revertedCount)} student record(s)`
                                      : batchFeedback.error
                                        ? batchFeedback.error
                                        : isAr
                                          ? `اكتمل التحديث الجماعي: نجح ${formatNumberEn(batchFeedback.summary?.succeededCount ?? 0)} من أصل ${formatNumberEn(batchFeedback.summary?.total ?? 0)}${
                                              (batchFeedback.summary?.failedCount ?? 0) > 0
                                                ? ` · تعذر ${formatNumberEn(batchFeedback.summary?.failedCount ?? 0)} لمخالفة الضوابط`
                                                : ''
                                            }${
                                              revertedItemCount > 0
                                                ? ` · تم التراجع الفردي عن ${formatNumberEn(revertedItemCount)}`
                                                : ''
                                            }`
                                          : `Batch update finished: ${formatNumberEn(batchFeedback.summary?.succeededCount ?? 0)} of ${formatNumberEn(batchFeedback.summary?.total ?? 0)} succeeded${
                                              (batchFeedback.summary?.failedCount ?? 0) > 0
                                                ? ` · ${formatNumberEn(batchFeedback.summary?.failedCount ?? 0)} skipped by Decree 501 / scope guards`
                                                : ''
                                            }${
                                              revertedItemCount > 0
                                                ? ` · ${formatNumberEn(revertedItemCount)} individually reversed`
                                                : ''
                                            }`}
                                  </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => setBatchFeedbackModalOpen(true)}
                                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                                  >
                                    {isAr ? 'عرض نافذة النتائج' : 'Open Feedback Modal'}
                                  </button>

                                  {batchFeedback.batchAuditLogId &&
                                    remainingCount > 0 &&
                                    !batchFeedback.reverted && (
                                      <button
                                        type="button"
                                        onClick={handleRevertLastBatch}
                                        disabled={Boolean(
                                          batchFeedback.reverting || batchFeedback.revertingStudentId
                                        )}
                                        className="inline-flex items-center gap-1 rounded-md border border-amber-600 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                                      >
                                        {batchFeedback.reverting ? (
                                          <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                                        ) : (
                                          <RotateCcw className="w-3 h-3 shrink-0" />
                                        )}
                                        <span>
                                          {batchFeedback.reverting
                                            ? isAr
                                              ? 'جاري التراجع...'
                                              : 'Reverting...'
                                            : revertedItemCount > 0
                                              ? isAr
                                                ? `تراجع عن المتبقي (${formatNumberEn(remainingCount)})`
                                                : `Revert Remaining (${formatNumberEn(remainingCount)})`
                                              : isAr
                                                ? 'تراجع (استعادة)'
                                                : 'Revert'}
                                        </span>
                                      </button>
                                    )}

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setBatchFeedback(null);
                                      setBatchFeedbackModalOpen(false);
                                    }}
                                    aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss'}
                                    className="text-slate-500 hover:text-slate-800 shrink-0"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>

                  {/* Mobile Card List View for Student Registry */}
                  <div className="md:hidden no-print divide-y divide-slate-200">
                    {filteredStudents.length === 0 ? (
                      <div className="py-8 px-4 text-center text-xs text-slate-500">
                        {isAr
                          ? 'لا توجد ملفات طلابية مطابقة لمعايير البحث والتصفية الحالية.'
                          : 'No student records match the current search and filter criteria.'}
                      </div>
                    ) : (
                      filteredStudents.map((s) => {
                        const isChecked = selectedIdSet.has(s.id);
                        return (
                          <div
                            key={s.id}
                            className={`p-3.5 space-y-2.5 ${isChecked ? 'bg-emerald-50/40' : 'bg-white'}`}
                          >
                            <div className="flex items-start justify-between gap-2.5">
                              <div className="flex items-start gap-2.5 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleSelectStudent(s.id)}
                                  aria-label={
                                    isAr
                                      ? `تحديد الطالب ${s.fullNameAr}`
                                      : `Select student ${s.fullNameEn}`
                                  }
                                  className="mt-1 h-4 w-4 rounded border-slate-300 accent-emerald-800 shrink-0"
                                />
                                <div className="min-w-0">
                                  <div className="text-sm font-semibold text-slate-900 truncate">
                                    {isAr ? s.fullNameAr : s.fullNameEn}
                                  </div>
                                  <div className="text-[11px] text-slate-500 font-mono truncate">
                                    {s.registrationNo} ·{' '}
                                    <span className="font-sans">
                                      {isAr ? s.programNameAr : s.programNameEn}
                                    </span>
                                  </div>
                                </div>
                              </div>
                              <span
                                className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                                  s.financialHold ? 'text-red-700' : 'text-emerald-800'
                                }`}
                              >
                                {s.financialHold ? t.overview.hold : t.overview.clear}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pt-0.5">
                              <div className="text-slate-700">
                                <span>
                                  {isAr
                                    ? LIFECYCLE_LABELS[s.currentState]?.ar
                                    : LIFECYCLE_LABELS[s.currentState]?.en}
                                </span>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300">
                                  ·
                                </span>
                                <span className="inline-flex items-center gap-1 font-semibold text-slate-900 whitespace-nowrap">
                                  <span dir="ltr" className="inline-flex items-baseline gap-1 font-mono tabular-nums">
                                    <span>
                                      {s.cumulativeGpa === 'MASKED_FINANCIAL_HOLD'
                                        ? isAr
                                          ? 'محجوب'
                                          : 'MASKED'
                                        : `${s.cumulativeGpa.toFixed(2)}%`}
                                    </span>
                                    {s.cumulativeGpa !== 'MASKED_FINANCIAL_HOLD' && (
                                      <span className="text-[11px] font-bold text-slate-600">
                                        {computeGpaLetterGrade(s.cumulativeGpa, publicData?.academicParams).code}
                                      </span>
                                    )}
                                  </span>
                                  {s.cumulativeGpa !== 'MASKED_FINANCIAL_HOLD' &&
                                    s.gpaIntegrityVerified !== false && (
                                      <ShieldCheck
                                        className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                                        aria-label={isAr ? 'معدل موثق' : 'Verified GPA'}
                                      />
                                    )}
                                </span>
                                <span aria-hidden="true" className="mx-1.5 text-slate-300">
                                  ·
                                </span>
                                <span className="font-mono tabular-nums text-slate-600">
                                  {s.earnedCredits}/{s.requiredCredits}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedStudentId(s.id);
                                  navigateToPrimary('studentPortal', {
                                    studentPortalTab: 'lifecycle',
                                  });
                                }}
                                className="min-h-[38px] rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                              >
                                {t.overview.openProfile}
                              </button>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  <div className="hidden md:block print:block overflow-x-auto">
                    <table className="print-table w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                          <th scope="col" className="no-print py-2.5 px-3 w-10 text-center">
                            <span className="sr-only">
                              {isAr ? 'تحديد' : 'Select'}
                            </span>
                            <input
                              ref={selectAllRef}
                              type="checkbox"
                              checked={allFilteredSelected}
                              disabled={filteredStudents.length === 0}
                              onChange={toggleSelectAllFiltered}
                              aria-label={
                                isAr
                                  ? 'تحديد كافة الطلبة المعروضين'
                                  : 'Select all visible students'
                              }
                              className="h-4 w-4 rounded border-slate-300 accent-emerald-800 cursor-pointer"
                            />
                          </th>
                          {renderSortableStudentHeader('registrationNo', t.overview.regNo, 'start')}
                          {renderSortableStudentHeader('name', t.overview.studentName, 'start')}
                          <th scope="col" className="py-2.5 px-3 text-start">
                            {t.overview.program}
                          </th>
                          <th scope="col" className="py-2.5 px-3 text-start">
                            {t.overview.state}
                          </th>
                          {renderSortableStudentHeader('gpa', t.overview.gpa, 'end')}
                          {renderSortableStudentHeader('credits', t.overview.credits, 'end')}
                          <th scope="col" className="py-2.5 px-3 text-start">
                            {t.overview.financialStatus}
                          </th>
                          <th scope="col" className="no-print py-2.5 px-3 text-start">
                            <span className="sr-only">
                              {isAr ? 'الإجراءات' : 'Actions'}
                            </span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {filteredStudents.length === 0 ? (
                          <tr>
                            <td colSpan={9} className="py-8 text-center text-xs text-slate-500">
                              {isAr
                                ? 'لا توجد ملفات طلابية مطابقة لمعايير البحث والتصفية الحالية.'
                                : 'No student records match the current search and filter criteria.'}
                            </td>
                          </tr>
                        ) : (
                          filteredStudents.map((s) => {
                            const isChecked = selectedIdSet.has(s.id);
                            return (
                              <tr
                                key={s.id}
                                onClick={() => {
                                  setSelectedStudentId(s.id);
                                  navigateToPrimary('studentPortal', {
                                    studentPortalTab: 'lifecycle',
                                  });
                                }}
                                className={`cursor-pointer ${
                                  isChecked
                                    ? 'bg-emerald-50/40 hover:bg-emerald-50/60'
                                    : 'hover:bg-slate-50/70'
                                }`}
                              >
                                <td
                                  className="no-print py-3 px-3 text-center"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <input
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => toggleSelectStudent(s.id)}
                                    aria-label={
                                      isAr
                                        ? `تحديد الطالب ${s.fullNameAr}`
                                        : `Select student ${s.fullNameEn}`
                                    }
                                    className="h-3.5 w-3.5 rounded border-slate-300 accent-emerald-800 cursor-pointer"
                                  />
                                </td>
                                <td className="py-3 px-3 font-mono font-medium text-slate-900">
                                  {s.registrationNo}
                                </td>
                                <td className="py-3 px-3 font-medium text-slate-900">
                                  {isAr ? s.fullNameAr : s.fullNameEn}
                                </td>
                                <td className="py-3 px-3">
                                  <div className="text-slate-900">
                                    {isAr ? s.programNameAr : s.programNameEn}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {isAr ? s.departmentNameAr : s.departmentNameEn}
                                  </div>
                                </td>
                                <td className="py-3 px-3 text-slate-800">
                                  {isAr
                                    ? LIFECYCLE_LABELS[s.currentState]?.ar
                                    : LIFECYCLE_LABELS[s.currentState]?.en}
                                </td>
                                <td className="py-3 px-3 text-end font-semibold whitespace-nowrap">
                                  {s.cumulativeGpa === 'MASKED_FINANCIAL_HOLD' ? (
                                    <span className="text-slate-500 font-medium">
                                      {isAr ? 'محجوب' : 'MASKED'}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center justify-end gap-1.5">
                                      {s.gpaIntegrityVerified !== false && (
                                        <span
                                          title={t.studentPortal.gpaIntegrityNotice}
                                          className="inline-flex items-center gap-0.5 font-sans text-[11px] font-medium text-emerald-800 whitespace-nowrap"
                                        >
                                          <ShieldCheck
                                            className="w-3 h-3 text-emerald-700 shrink-0"
                                            aria-hidden="true"
                                          />
                                          <span>{isAr ? 'موثق' : 'Verified'}</span>
                                        </span>
                                      )}
                                      <span
                                        dir="ltr"
                                        className="inline-flex items-baseline gap-1 font-mono tabular-nums"
                                      >
                                        <span className="text-slate-900">
                                          {`${s.cumulativeGpa.toFixed(2)}%`}
                                        </span>
                                        <span className="text-[11px] font-bold text-slate-600">
                                          {computeGpaLetterGrade(s.cumulativeGpa, publicData?.academicParams).code}
                                        </span>
                                      </span>
                                    </span>
                                  )}
                                </td>
                                <td className="py-3 px-3 text-end font-mono tabular-nums">
                                  {s.earnedCredits} / {s.requiredCredits}
                                </td>
                                <td className="py-3 px-3">
                                  <span
                                    className={
                                      s.financialHold
                                        ? 'font-medium text-red-700'
                                        : 'font-medium text-emerald-800'
                                    }
                                  >
                                    {s.financialHold ? t.overview.hold : t.overview.clear}
                                  </span>
                                </td>
                                <td className="no-print py-3 px-3">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedStudentId(s.id);
                                      navigateToPrimary('studentPortal', {
                                        studentPortalTab: 'lifecycle',
                                      });
                                    }}
                                    className="rounded-md border border-slate-300 px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                                  >
                                    {t.overview.openProfile}
                                  </button>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="no-print flex items-start gap-2.5 border-t border-emerald-900/15 bg-emerald-950/[0.03] px-4 py-2.5 text-xs text-slate-800">
                    <ShieldCheck
                      className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <p className="font-medium leading-relaxed">
                      {t.studentPortal.gpaIntegrityNotice}
                    </p>
                  </div>

                  {/* A4 Archival Footer Sign-off */}
                  <div className="print-only-header print-archival-footer items-center justify-between gap-4 border-t border-slate-300 px-4 py-3 text-[11px] text-slate-600">
                    <span>
                      {isAr
                        ? `طُبع بواسطة: ${actor.fullNameAr}`
                        : `Exported by: ${actor.fullNameEn}`}
                    </span>
                    <span className="font-mono tabular-nums">
                      {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                    </span>
                  </div>
                </div>
              )}

              {/* Dedicated Printable Student List Sheet (when printing from Print Preview) */}
              {actor && printMode === 'registryPreview' && (
                <StudentListPrintSheet
                  students={filteredStudents}
                  totalRegistryCount={students.length}
                  isAr={isAr}
                  visualIdentity={visualIdentity}
                  actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
                  actorRoleLabel={
                    isAr
                      ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                      : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
                  }
                  generatedAtIso={listPrintGeneratedAt || new Date().toISOString()}
                  filterSummaryLabels={activeFilterSummaryLabels}
                  globalStats={publicData?.stats}
                  includedSections={listPrintSections}
                  previewMode={false}
                  academicParams={publicData?.academicParams}
                />
              )}

              {/* Dedicated Paginated Batch Student Profiles A4 Print Sheet */}
              {actor &&
                printMode === 'batchProfiles' &&
                batchPrintProfiles &&
                batchPrintProfiles.length > 0 && (
                  <BatchStudentProfilesPrintSheet
                    profiles={batchPrintProfiles}
                    isAr={isAr}
                    visualIdentity={visualIdentity}
                    actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
                    actorRoleLabel={
                      isAr
                        ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                        : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
                    }
                    generatedAtIso={batchPrintGeneratedAt}
                    includedSections={batchPrintSections}
                    previewMode={false}
                    academicParams={publicData?.academicParams}
                    batchDocumentId={batchPrintDocMeta?.serialNo}
                    batchQrDataUrl={batchPrintDocMeta?.qrDataUrl}
                  />
                )}

              {/* Print Preview Modal: Student Registry List */}
              {actor && (
                <PrintPreviewModal
                  isOpen={listPreviewOpen}
                  onClose={() => {
                    setListPreviewOpen(false);
                    setPrintMode('registry');
                  }}
                  onPrint={() => {
                    setPrintMode('registryPreview');
                    window.requestAnimationFrame(() => {
                      window.requestAnimationFrame(() => {
                        window.print();
                      });
                    });
                  }}
                  title={
                    isAr
                      ? 'معاينة طباعة كشف سجل طلبة الدراسات العليا'
                      : 'Print Preview — Graduate Student Registry List'
                  }
                  subtitle={
                    isAr
                      ? `عدد السجلات: ${formatNumberEn(filteredStudents.length)} من أصل ${formatNumberEn(students.length)}`
                      : `Showing ${formatNumberEn(filteredStudents.length)} of ${formatNumberEn(students.length)} student records`
                  }
                  isAr={isAr}
                  sections={studentListSectionOptions}
                  includedSections={listPrintSections}
                  onToggleSection={(id) =>
                    setListPrintSections((prev) => ({
                      ...prev,
                      [id as StudentListSectionId]: prev[id as StudentListSectionId] === false,
                    }))
                  }
                  onSelectAll={() =>
                    setListPrintSections({
                      letterhead: true,
                      kpis: true,
                      demographics: true,
                      studentTable: true,
                      signoff: true,
                      pageNumbers: true,
                    })
                  }
                  onResetDefault={() => setListPrintSections(DEFAULT_STUDENT_LIST_SECTIONS)}
                  pageSummaryText={
                    isAr
                      ? `${formatNumberEn(filteredStudents.length)} سجل · A4`
                      : `${formatNumberEn(filteredStudents.length)} records · A4`
                  }
                >
                  <StudentListPrintSheet
                    students={filteredStudents}
                    totalRegistryCount={students.length}
                    isAr={isAr}
                    visualIdentity={visualIdentity}
                    actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
                    actorRoleLabel={
                      isAr
                        ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                        : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
                    }
                    generatedAtIso={listPrintGeneratedAt || new Date().toISOString()}
                    filterSummaryLabels={activeFilterSummaryLabels}
                    globalStats={publicData?.stats}
                    includedSections={listPrintSections}
                    previewMode={true}
                    academicParams={publicData?.academicParams}
                  />
                </PrintPreviewModal>
              )}

              {/* Print Preview Modal: Selected Student Profiles (Batch) */}
              {actor && batchPrintProfiles && (
                <PrintPreviewModal
                  isOpen={batchPreviewOpen}
                  onClose={() => {
                    setBatchPreviewOpen(false);
                    setPrintMode('registry');
                  }}
                  onPrint={() => {
                    setPrintMode('batchProfiles');
                    window.requestAnimationFrame(() => {
                      window.requestAnimationFrame(() => {
                        window.print();
                      });
                    });
                  }}
                  title={
                    isAr
                      ? 'معاينة طباعة ملفات الطلبة المحددين'
                      : 'Print Preview — Selected Student Profile Reports'
                  }
                  subtitle={
                    isAr
                      ? `يشمل ${formatNumberEn(batchPrintProfiles.length)} ملف طالب مع المقررات والأطروحة والتحولات`
                      : `Includes ${formatNumberEn(batchPrintProfiles.length)} complete student academic profile(s)`
                  }
                  isAr={isAr}
                  sections={batchProfileSectionOptions}
                  includedSections={batchPrintSections}
                  onToggleSection={(id) =>
                    setBatchPrintSections((prev) => ({
                      ...prev,
                      [id as BatchProfileSectionId]: prev[id as BatchProfileSectionId] === false,
                    }))
                  }
                  onSelectAll={() =>
                    setBatchPrintSections({
                      letterhead: true,
                      identity: true,
                      kpis: true,
                      coursework: true,
                      thesis: true,
                      transitions: true,
                      signoff: true,
                      pageNumbers: true,
                    })
                  }
                  onResetDefault={() => setBatchPrintSections(DEFAULT_BATCH_PROFILE_SECTIONS)}
                  pageSummaryText={
                    isAr
                      ? `${formatNumberEn(batchPrintProfiles.length)} ملف · A4`
                      : `${formatNumberEn(batchPrintProfiles.length)} profile(s) · A4`
                  }
                  multiSheetCanvas={true}
                >
                  <BatchStudentProfilesPrintSheet
                    profiles={batchPrintProfiles}
                    isAr={isAr}
                    visualIdentity={visualIdentity}
                    actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
                    actorRoleLabel={
                      isAr
                        ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                        : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
                    }
                    generatedAtIso={batchPrintGeneratedAt}
                    includedSections={batchPrintSections}
                    previewMode={true}
                    academicParams={publicData?.academicParams}
                    batchDocumentId={batchPrintDocMeta?.serialNo}
                    batchQrDataUrl={batchPrintDocMeta?.qrDataUrl}
                  />
                </PrintPreviewModal>
              )}

              {/* Batch Lifecycle Update Feedback Modal (with Individual & Atomic Audit-Log Revert) */}
              {batchFeedbackModalOpen && batchFeedback && (() => {
                const displayedRevertedItems =
                  batchFeedback.reverted?.items ?? batchFeedback.revertedItems ?? [];
                const revertedByStudentId = new Map(
                  displayedRevertedItems.map((item) => [item.studentId, item])
                );
                const isFullyReverted = Boolean(batchFeedback.reverted);
                const remainingCount =
                  batchFeedback.remainingRevertableCount ??
                  Math.max(
                    0,
                    (batchFeedback.summary?.succeededCount ?? 0) - displayedRevertedItems.length
                  );
                const isBusy = Boolean(
                  batchFeedback.reverting || batchFeedback.revertingStudentId
                );

                return (
                  <div
                    role="dialog"
                    aria-modal="true"
                    aria-labelledby="batch-feedback-modal-title"
                    onClick={(e) => {
                      if (e.target === e.currentTarget && !isBusy) {
                        setBatchFeedbackModalOpen(false);
                      }
                    }}
                    className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
                  >
                    <div className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88vh] pb-safe">
                      <div className="border-b border-slate-200 px-5 py-4 flex items-start justify-between gap-3 bg-slate-50/80">
                        <div className="flex items-start gap-3 min-w-0">
                          <div
                            className={`mt-0.5 rounded-lg p-2 shrink-0 ${
                              isFullyReverted || displayedRevertedItems.length > 0
                                ? 'bg-amber-100 text-amber-800'
                                : batchFeedback.error
                                  ? 'bg-red-100 text-red-800'
                                  : (batchFeedback.summary?.failedCount ?? 0) > 0
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {isFullyReverted || displayedRevertedItems.length > 0 ? (
                              <RotateCcw className="w-5 h-5" />
                            ) : batchFeedback.error ? (
                              <ShieldAlert className="w-5 h-5" />
                            ) : (
                              <CheckCircle2 className="w-5 h-5" />
                            )}
                          </div>
                          <div className="min-w-0 space-y-0.5">
                            <h3
                              id="batch-feedback-modal-title"
                              className="text-sm font-bold text-slate-900"
                            >
                              {isFullyReverted
                                ? isAr
                                  ? 'تم التراجع عن التحديث الجماعي بنجاح'
                                  : 'Batch Lifecycle Update Reverted'
                                : batchFeedback.error
                                  ? isAr
                                    ? 'تعذر تنفيذ التحديث الجماعي'
                                    : 'Batch Lifecycle Update Failed'
                                  : isAr
                                    ? 'نتيجة التحديث الجماعي لحالة القيد'
                                    : 'Batch Lifecycle Update Feedback'}
                            </h3>
                            <p className="text-xs text-slate-600">
                              {isAr
                                ? batchFeedback.eventLabelAr || batchFeedback.eventName
                                : batchFeedback.eventLabelEn || batchFeedback.eventName}
                              {batchFeedback.decreeRef ? (
                                <>
                                  {' · '}
                                  <span className="font-mono">{batchFeedback.decreeRef}</span>
                                </>
                              ) : null}
                            </p>
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setBatchFeedbackModalOpen(false)}
                          aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                          className="rounded-md p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 disabled:opacity-40"
                        >
                          <X className="w-4 h-4" aria-hidden="true" />
                        </button>
                      </div>

                      <div className="overflow-y-auto px-5 py-4 space-y-4 text-xs">
                        {batchFeedback.error && (
                          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-3 text-red-900">
                            {batchFeedback.error}
                          </div>
                        )}

                        {batchFeedback.summary && (() => {
                          const totalSelected = batchFeedback.summary.total;
                          const guardedCount = batchFeedback.summary.failedCount;
                          const manuallyRevertedCount = Math.min(
                            batchFeedback.summary.succeededCount,
                            displayedRevertedItems.length
                          );
                          const activeTransitionedCount = Math.max(
                            0,
                            batchFeedback.summary.succeededCount - manuallyRevertedCount
                          );
                          const denom = Math.max(
                            1,
                            activeTransitionedCount + guardedCount + manuallyRevertedCount
                          );
                          const activePct = (activeTransitionedCount / denom) * 100;
                          const guardedPct = (guardedCount / denom) * 100;
                          const revertedPct = (manuallyRevertedCount / denom) * 100;
                          const activeRoundedPct = Math.round(activePct);
                          const guardedRoundedPct = Math.round(guardedPct);
                          const revertedRoundedPct = Math.round(revertedPct);
                          const barSummaryAria = isAr
                            ? `توزيع النتائج من أصل ${formatNumberEn(totalSelected)}: ${formatNumberEn(activeTransitionedCount)} محدثة بنجاح (${formatNumberEn(activeRoundedPct)}%)، ${formatNumberEn(guardedCount)} متجاوزة (${formatNumberEn(guardedRoundedPct)}%)، ${formatNumberEn(manuallyRevertedCount)} مستعادة بالتراجع (${formatNumberEn(revertedRoundedPct)}%)`
                            : `Batch outcome distribution of ${formatNumberEn(totalSelected)}: ${formatNumberEn(activeTransitionedCount)} successfully transitioned (${formatNumberEn(activeRoundedPct)}%), ${formatNumberEn(guardedCount)} guarded or skipped (${formatNumberEn(guardedRoundedPct)}%), ${formatNumberEn(manuallyRevertedCount)} manually reverted (${formatNumberEn(revertedRoundedPct)}%)`;

                          return (
                            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2 text-[11px] text-slate-700">
                                  <span className="font-semibold text-slate-900">
                                    {isAr
                                      ? 'توزيع نتائج العملية الجماعية'
                                      : 'Batch Outcome Distribution'}
                                  </span>
                                  <span aria-hidden="true" className="text-slate-400">
                                    ·
                                  </span>
                                  <span className="font-mono tabular-nums text-slate-600">
                                    {isAr
                                      ? `الإجمالي ${formatNumberEn(totalSelected)}`
                                      : `Total ${formatNumberEn(totalSelected)}`}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1.5 text-[11px] text-slate-600">
                                  <span>
                                    {isAr ? 'معدل النجاح الفعلي:' : 'Effective Success Rate:'}
                                  </span>
                                  <span className="font-mono font-bold tabular-nums text-emerald-800">
                                    {formatNumberEn(activeRoundedPct)}%
                                  </span>
                                </div>
                              </div>

                              <svg
                                viewBox="0 0 100 8"
                                preserveAspectRatio="none"
                                role="img"
                                aria-label={barSummaryAria}
                                className="w-full h-2.5 rounded-md overflow-hidden bg-slate-200/80 border border-slate-200 block"
                              >
                                <title>{barSummaryAria}</title>
                                {activePct > 0 && (
                                  <rect
                                    x={0}
                                    y={0}
                                    width={activePct}
                                    height={8}
                                    className="fill-emerald-600"
                                  />
                                )}
                                {guardedPct > 0 && (
                                  <rect
                                    x={activePct}
                                    y={0}
                                    width={guardedPct}
                                    height={8}
                                    className="fill-amber-500"
                                  />
                                )}
                                {revertedPct > 0 && (
                                  <rect
                                    x={activePct + guardedPct}
                                    y={0}
                                    width={revertedPct}
                                    height={8}
                                    className="fill-sky-600"
                                  />
                                )}
                                {activePct > 0 && (guardedPct > 0 || revertedPct > 0) && (
                                  <line
                                    x1={activePct}
                                    y1={0}
                                    x2={activePct}
                                    y2={8}
                                    stroke="#ffffff"
                                    strokeWidth={1}
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                                {guardedPct > 0 && revertedPct > 0 && (
                                  <line
                                    x1={activePct + guardedPct}
                                    y1={0}
                                    x2={activePct + guardedPct}
                                    y2={8}
                                    stroke="#ffffff"
                                    strokeWidth={1}
                                    vectorEffect="non-scaling-stroke"
                                  />
                                )}
                              </svg>

                              <div className="rounded-md border border-slate-200 bg-white grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse divide-slate-200">
                                <div className="px-3 py-2 flex items-center justify-between sm:block gap-2">
                                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-900 font-medium">
                                    <span
                                      aria-hidden="true"
                                      className="w-2.5 h-2.5 rounded-[2px] bg-emerald-600 shrink-0"
                                    />
                                    <span>
                                      {isAr
                                        ? 'مُحدّثة بنجاح'
                                        : 'Successfully Transitioned'}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                                    <span className="text-base font-bold text-emerald-950">
                                      {formatNumberEn(activeTransitionedCount)}
                                    </span>
                                    <span className="text-[11px] text-emerald-700">
                                      ({formatNumberEn(activeRoundedPct)}%)
                                    </span>
                                  </div>
                                </div>

                                <div className="px-3 py-2 flex items-center justify-between sm:block gap-2">
                                  <div className="flex items-center gap-1.5 text-[11px] text-amber-900 font-medium">
                                    <span
                                      aria-hidden="true"
                                      className="w-2.5 h-2.5 rounded-[2px] bg-amber-500 shrink-0"
                                    />
                                    <span>
                                      {isAr ? 'متجاوزة / غير مستوفية' : 'Guarded / Skipped'}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                                    <span className="text-base font-bold text-amber-950">
                                      {formatNumberEn(guardedCount)}
                                    </span>
                                    <span className="text-[11px] text-amber-800">
                                      ({formatNumberEn(guardedRoundedPct)}%)
                                    </span>
                                  </div>
                                </div>

                                <div className="px-3 py-2 flex items-center justify-between sm:block gap-2">
                                  <div className="flex items-center gap-1.5 text-[11px] text-sky-900 font-medium">
                                    <span
                                      aria-hidden="true"
                                      className="w-2.5 h-2.5 rounded-[2px] bg-sky-600 shrink-0"
                                    />
                                    <span>
                                      {isAr ? 'مُستعادة بالتراجع' : 'Manually Reverted'}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-baseline gap-1.5 font-mono tabular-nums">
                                    <span className="text-base font-bold text-sky-950">
                                      {formatNumberEn(manuallyRevertedCount)}
                                    </span>
                                    <span className="text-[11px] text-sky-800">
                                      ({formatNumberEn(revertedRoundedPct)}%)
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          );
                        })()}

                        {batchFeedback.revertError && (
                          <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-red-900 flex items-start gap-2">
                            <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                            <span>{batchFeedback.revertError}</span>
                          </div>
                        )}

                        {displayedRevertedItems.length > 0 && (
                          <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-3.5 space-y-2 text-emerald-950">
                            <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                              <span>
                                {isFullyReverted
                                  ? isAr
                                    ? `تم تنفيذ معاملة التراجع واستعادة ${formatNumberEn(displayedRevertedItems.length)} ملف طالب إلى الحالة السابقة.`
                                    : `Atomic revert committed: ${formatNumberEn(displayedRevertedItems.length)} student record(s) restored to their prior state.`
                                  : isAr
                                    ? `تم التراجع الفردي عن ${formatNumberEn(displayedRevertedItems.length)} انتقال طالب (${formatNumberEn(remainingCount)} متبقٍ ضمن العملية).`
                                    : `Reversed ${formatNumberEn(displayedRevertedItems.length)} student transition(s) individually (${formatNumberEn(remainingCount)} remaining in batch).`}
                              </span>
                              {batchFeedback.reverted?.revertBatchAuditLogId && (
                                <span className="font-mono text-[11px] text-emerald-800">
                                  {batchFeedback.reverted.revertBatchAuditLogId}
                                </span>
                              )}
                            </div>
                            <ul className="divide-y divide-emerald-200/80 rounded border border-emerald-200 bg-white/80">
                              {displayedRevertedItems.map((item) => {
                                const fromMeta =
                                  LIFECYCLE_LABELS[item.restoredFromState as StudentLifecycleState];
                                const toMeta =
                                  LIFECYCLE_LABELS[item.restoredToState as StudentLifecycleState];
                                return (
                                  <li
                                    key={item.studentId}
                                    className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px]"
                                  >
                                    <div>
                                      <span className="font-mono font-semibold text-slate-900">
                                        {item.registrationNo}
                                      </span>{' '}
                                      <span className="text-slate-700">
                                        {isAr ? item.fullNameAr : item.fullNameEn}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 font-medium text-emerald-900">
                                      <span>
                                        {fromMeta
                                          ? isAr
                                            ? fromMeta.ar
                                            : fromMeta.en
                                          : item.restoredFromState}
                                        {' → '}
                                        {toMeta
                                          ? isAr
                                            ? toMeta.ar
                                            : toMeta.en
                                          : item.restoredToState}
                                      </span>
                                      <span className="font-mono text-[10px] text-slate-600">
                                        {item.revertAuditLogId}
                                      </span>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}

                        {batchFeedback.results && batchFeedback.results.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-slate-600">
                              <span>
                                {isAr
                                  ? 'تفاصيل السجلات المشمولة بالتحديث الجماعي'
                                  : 'Per-Student Batch Update Outcomes'}
                              </span>
                              {batchFeedback.batchAuditLogId &&
                                !isFullyReverted &&
                                remainingCount > 0 && (
                                  <span className="font-normal text-slate-500">
                                    {isAr
                                      ? 'يمكنك التراجع عن أي طالب أُدرج بالخطأ'
                                      : 'Reverse any student included by mistake'}
                                  </span>
                                )}
                            </div>
                            <ul className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white max-h-60 overflow-y-auto">
                              {batchFeedback.results.map((r) => {
                                const fromMeta = r.fromState
                                  ? LIFECYCLE_LABELS[r.fromState as StudentLifecycleState]
                                  : undefined;
                                const toMeta = r.toState
                                  ? LIFECYCLE_LABELS[r.toState as StudentLifecycleState]
                                  : undefined;
                                const revertedItem = revertedByStudentId.get(r.studentId);
                                const isThisStudentReverting =
                                  batchFeedback.revertingStudentId === r.studentId;
                                const restoredToMeta = revertedItem
                                  ? LIFECYCLE_LABELS[
                                      revertedItem.restoredToState as StudentLifecycleState
                                    ]
                                  : undefined;

                                return (
                                  <li
                                    key={r.studentId}
                                    className="px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-[11px]"
                                  >
                                    <div className="min-w-0">
                                      <span className="font-mono font-semibold text-slate-900">
                                        {r.registrationNo}
                                      </span>{' '}
                                      <span className="text-slate-800">
                                        {isAr ? r.fullNameAr : r.fullNameEn}
                                      </span>
                                    </div>

                                    {r.ok ? (
                                      revertedItem ? (
                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                          <span className="text-amber-900 font-semibold">
                                            {isAr ? 'تمت الاستعادة → ' : 'Restored → '}
                                            {restoredToMeta
                                              ? isAr
                                                ? restoredToMeta.ar
                                                : restoredToMeta.en
                                              : revertedItem.restoredToState}
                                          </span>
                                          <span className="font-mono text-[10px] text-slate-600">
                                            {revertedItem.revertAuditLogId}
                                          </span>
                                        </div>
                                      ) : (
                                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                                          <span className="text-emerald-800 font-medium">
                                            {fromMeta
                                              ? isAr
                                                ? fromMeta.ar
                                                : fromMeta.en
                                              : r.fromState}
                                            {' → '}
                                            {toMeta ? (isAr ? toMeta.ar : toMeta.en) : r.toState}
                                          </span>
                                          {r.auditLogId && (
                                            <span className="font-mono text-[10px] text-slate-600">
                                              {r.auditLogId}
                                            </span>
                                          )}
                                          {batchFeedback.batchAuditLogId && !isFullyReverted && (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                handleRevertStudentFromBatch(r.studentId)
                                              }
                                              disabled={isBusy}
                                              title={
                                                isAr
                                                  ? 'التراجع عن انتقال هذا الطالب فقط'
                                                  : 'Reverse only this student transition'
                                              }
                                              className="inline-flex items-center gap-1 rounded border border-amber-500/80 bg-amber-50/80 px-2 py-0.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                                            >
                                              {isThisStudentReverting ? (
                                                <RefreshCw className="w-3 h-3 animate-spin shrink-0" />
                                              ) : (
                                                <RotateCcw className="w-3 h-3 shrink-0" />
                                              )}
                                              <span>
                                                {isThisStudentReverting
                                                  ? isAr
                                                    ? 'جاري التراجع...'
                                                    : 'Reversing...'
                                                  : isAr
                                                    ? 'تراجع'
                                                    : 'Reverse'}
                                              </span>
                                            </button>
                                          )}
                                        </div>
                                      )
                                    ) : (
                                      <span className="text-red-800">
                                        {isAr ? r.messageAr : r.messageEn}
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          </div>
                        )}
                      </div>

                      <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex flex-wrap items-center justify-between gap-3">
                        <div className="text-[11px] font-mono text-slate-500 truncate">
                          {batchFeedback.batchAuditLogId ? (
                            <span>
                              {isAr ? 'سجل التدقيق: ' : 'Audit Log ID: '}
                              {batchFeedback.batchAuditLogId}
                            </span>
                          ) : (
                            <span>
                              {isAr
                                ? 'لم يتم تسجيل تغييرات قابلة للاستعادة'
                                : 'No reversible state changes'}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {batchFeedback.batchAuditLogId &&
                            remainingCount > 0 &&
                            !isFullyReverted && (
                              <button
                                type="button"
                                onClick={handleRevertLastBatch}
                                disabled={isBusy}
                                className="inline-flex items-center gap-1.5 rounded-md border border-amber-600 bg-amber-50 px-3.5 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-50 whitespace-nowrap"
                              >
                                {batchFeedback.reverting ? (
                                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                                ) : (
                                  <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span>
                                  {batchFeedback.reverting
                                    ? isAr
                                      ? 'جاري استعادة الحالة السابقة...'
                                      : 'Reverting...'
                                    : displayedRevertedItems.length > 0
                                      ? isAr
                                        ? `تراجع عن المتبقي (${formatNumberEn(remainingCount)})`
                                        : `Revert Remaining (${formatNumberEn(remainingCount)})`
                                      : isAr
                                        ? 'تراجع (Revert)'
                                        : 'Revert'}
                                </span>
                              </button>
                            )}

                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => setBatchFeedbackModalOpen(false)}
                            className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-40 whitespace-nowrap"
                          >
                            {isAr ? 'إغلاق' : 'Close'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* Quiet Optional Details (collapsed by default) */}
              {actor && (
                <div className="no-print space-y-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const next = !(showOverviewInsights || showOverviewCommandCenter);
                        setShowOverviewInsights(next);
                        setShowOverviewCommandCenter(next);
                      }}
                      aria-expanded={showOverviewInsights || showOverviewCommandCenter}
                      className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                    >
                      <Activity className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                      <span>
                        {isAr ? 'تفاصيل وإحصاءات إضافية' : 'More Details & Activity'}
                      </span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 text-slate-500 transition-transform ${
                          showOverviewInsights || showOverviewCommandCenter ? 'rotate-180' : ''
                        }`}
                        aria-hidden="true"
                      />
                    </button>
                  </div>

                  {showOverviewCommandCenter && (
                    <RoleDirectorCommandCenter
                      students={students}
                      refreshNonce={facultyRefreshKey}
                      externalSummary={commandSummary}
                      externalLoading={commandSummaryLoading}
                      canOpenTab={(tab) => navItems.some((item) => item.id === tab)}
                      onNavigate={(tab, options) => {
                        if (navItems.some((item) => item.id === tab)) {
                          navigateToPrimary(tab, options);
                        }
                      }}
                    />
                  )}

                  {showOverviewInsights && (
                    <section
                      aria-label={isAr ? 'النشاط والتركيبة الطلابية' : 'Activity and Demographics'}
                      className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="border-b border-slate-200 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
                        <div
                          role="tablist"
                          aria-label={isAr ? 'عرض التحليلات والنشاط' : 'Insights view switcher'}
                          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto no-scrollbar max-w-full"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={overviewInsightsTab === 'activity'}
                            onClick={() => setOverviewInsightsTab('activity')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                              overviewInsightsTab === 'activity'
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <Activity className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                            <span>{t.overview.recentActivityTitle}</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={overviewInsightsTab === 'demographics'}
                            onClick={() => setOverviewInsightsTab('demographics')}
                            className={`inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                              overviewInsightsTab === 'demographics'
                                ? 'bg-white text-slate-900 shadow-sm'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <PieChartIcon className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                            <span>{isAr ? 'التركيبة الطلابية' : 'Student Demographics'}</span>
                          </button>
                        </div>

                        <span className="text-xs font-mono tabular-nums text-slate-500">
                          {overviewInsightsTab === 'activity'
                            ? isAr
                              ? `أحدث ${formatNumberEn(recentActivity.length)} إجراءات`
                              : `Latest ${formatNumberEn(recentActivity.length)} actions`
                            : isAr
                              ? `${formatNumberEn(students.length)} ملف طالب`
                              : `${formatNumberEn(students.length)} students`}
                        </span>
                      </div>

                      {overviewInsightsTab === 'activity' ? (
                        <RecentActivityWidget
                          embedded
                          locale={locale}
                          entries={recentActivity}
                          loading={activityLoading}
                          error={activityError}
                          activitySearch={activitySearch}
                          onActivitySearchChange={setActivitySearch}
                          onClearActivitySearch={() => {
                            setActivitySearch('');
                            setDebouncedActivitySearch('');
                          }}
                          activityCategoryFilter={activityCategoryFilter}
                          onActivityCategoryChange={setActivityCategoryFilter}
                          activityCategoryOptions={activityCategoryOptions}
                          hasActiveActivityFilters={hasActiveActivityFilters}
                          onResetActivityFilters={resetActivityFilters}
                          onRefresh={loadRecentActivity}
                          onViewFullAuditLog={() => navigateToPrimary('governanceAudit')}
                        />
                      ) : (
                        <StudentDemographicsSection
                          embedded
                          students={students}
                          filteredStudents={filteredStudents}
                          hasActiveFilters={hasActiveOverviewFilters}
                          isAr={isAr}
                          activeDepartmentId={departmentFilter}
                          activeStateFilter={stateFilter}
                          onSelectDepartment={(deptId) => setDepartmentFilter(deptId)}
                          onSelectState={(state) => setStateFilter(state)}
                          onResetFilters={resetOverviewFilters}
                        />
                      )}
                    </section>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === 'noticeBoard' && canViewNoticeBoard && (
            <NoticeBoardConsole onDataChanged={handleDataChanged} />
          )}

          {activeTab === 'departmentGovernance' && canViewDepartmentGovernance && (
            <DepartmentGovernanceDashboard
              onOpenStudentProfile={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
              }}
              onOpenLifecycle={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('lifecycleResearch');
              }}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'admissionsCoursesFinance' && canViewAdmissionsCoursesFinance && (
            <AdmissionsCoursesFinanceConsole
              students={students}
              initialSubTab={admissionsInitialSubTab}
              initialAdmissionsMode={admissionsInitialMode}
              initialFinanceSectionTab={admissionsFinanceSectionTab}
              onSelectStudentProfile={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
              }}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'academicCalendar' && (
            <AcademicCalendarConsole onDataChanged={handleDataChanged} />
          )}

          {activeTab === 'studentPortal' && (
            <StudentPortalDashboard
              students={students}
              selectedStudentId={effectiveSelectedStudentId}
              onSelectStudent={setSelectedStudentId}
              onDataChanged={handleDataChanged}
              onBackToStudents={() => navigateToPrimary('overview')}
              onOpenReports={(studentId, preferredForm) => {
                setSelectedStudentId(studentId);
                setPreferredReportForm(preferredForm);
                navigateToPrimary('officialReports');
              }}
              focusTarget={studentPortalFocus}
            />
          )}

          {activeTab === 'facultyPortal' && canViewFacultyPortal && (
            <FacultyPortalDashboard
              onDataChanged={handleDataChanged}
              onOpenStudentProfile={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
              }}
              canOpenFacultyReports={canViewFacultyReports}
              onOpenFacultyReports={() =>
                navigateToPrimary('facultyReports', { facultyTab: 'performance' })
              }
              focusTarget={facultyPortalFocus}
            />
          )}

          {activeTab === 'gradeConsole' && canViewGradeConsole && (
            <GradeApprovalConsole
              onDataChanged={handleDataChanged}
              focusFilter={gradeConsoleFocus}
            />
          )}

          {activeTab === 'lifecycleResearch' && canViewLifecycleResearch && (
            <LifecycleActionPanel
              students={students}
              selectedStudentId={effectiveSelectedStudentId}
              onSelectStudent={setSelectedStudentId}
              onDataChanged={handleDataChanged}
              onOpenReports={(studentId, preferredForm) => {
                setSelectedStudentId(studentId);
                setPreferredReportForm(preferredForm);
                navigateToPrimary('officialReports');
              }}
            />
          )}

          {activeTab === 'warningsEngine' && canViewWarningsEngine && (
            <WarningsEngineConsole
              onOpenStudentProfile={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
              }}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'officialReports' && (
            <OfficialReportsConsole
              students={students}
              selectedStudentId={effectiveSelectedStudentId}
              onSelectStudent={setSelectedStudentId}
              initialFormType={preferredReportForm}
              onDataChanged={handleDataChanged}
            />
          )}

          {activeTab === 'graduateArchive' && canViewGraduateArchive && (
            <GraduatedArchiveConsole onDataChanged={handleDataChanged} />
          )}

          {activeTab === 'facultyManagement' && canViewFacultyManagement && (
            <FacultyManagementConsole
              onDataChanged={handleDataChanged}
              onOpenPerformanceReports={() =>
                navigateToPrimary('facultyReports', { facultyTab: 'performance' })
              }
              onOpenAssignmentForm={(professorId) =>
                navigateToPrimary('facultyReports', {
                  facultyTab: 'assignments',
                  professorId,
                })
              }
            />
          )}

          {activeTab === 'facultyReports' && canViewFacultyReports && (
            <FacultyPerformanceConsole
              onOpenStudentProfile={(id) => {
                setSelectedStudentId(id);
                navigateToPrimary('studentPortal', { studentPortalTab: 'lifecycle' });
              }}
              refreshTrigger={facultyRefreshKey}
              initialWorkspaceTab={facultyReportsFocus?.tab}
              initialProfessorId={facultyReportsFocus?.professorId}
              focusNonce={facultyReportsFocus?.nonce}
            />
          )}

          {activeTab === 'qaCenter' && canViewQaCenter && <QualityAssuranceConsole />}

          {activeTab === 'governanceAudit' && canViewGovernanceAudit && (
            <GovernanceAuditView
              canOpenWorkspace={(tab) => navItems.some((item) => item.id === tab)}
              onOpenWorkspace={(tab) => navigateToPrimary(tab)}
            />
          )}

          {activeTab === 'systemAdmin' && canViewSystemAdmin && <SystemAdminDashboard />}

          {activeTab === 'helpCenter' && (
            <HelpCenterConsole
              initialChapterId={helpFocus?.chapterId}
              focusNonce={helpFocus?.nonce}
              canOpenWorkspace={(target: HelpWorkspaceTarget) => {
                if (target === 'accountSwitcher' || target === 'mfaSecurity') return true;
                return navItems.some((item) => item.id === target);
              }}
              onOpenWorkspace={(target: HelpWorkspaceTarget) => {
                if (target === 'accountSwitcher' || target === 'mfaSecurity') {
                  openUtilityPage(target);
                } else {
                  navigateToPrimary(target);
                }
              }}
            />
          )}

          {activeTab === 'accountSwitcher' && (
            <AccountSwitcherPage
              onBack={() => setActiveTab(returnTab)}
              onSuccess={() => setActiveTab(returnTab)}
              onOpenMfa={() => setActiveTab('mfaSecurity')}
            />
          )}

          {activeTab === 'mfaSecurity' && (
            <MfaSecurityPanel onBack={() => setActiveTab(returnTab)} />
          )}
        </main>
      </div>

      {/* Fixed Mobile Bottom Navigation Bar (compact thumb navigation) */}
      {(() => {
        const priorityIds: PrimaryNavTab[] = [
          'overview',
          'admissionsCoursesFinance',
          'facultyPortal',
          'studentPortal',
          'departmentGovernance',
          'gradeConsole',
          'qaCenter',
          'systemAdmin',
          'officialReports',
        ];
        const quickTabs: NavItemEntry[] = [];
        for (const pId of priorityIds) {
          const match = navItems.find((item) => item.id === pId);
          if (match && quickTabs.length < 3) {
            quickTabs.push(match);
          }
        }
        for (const item of navItems) {
          if (quickTabs.length >= 3) break;
          if (!quickTabs.some((q) => q.id === item.id)) {
            quickTabs.push(item);
          }
        }
        const isMoreActive = !quickTabs.some((q) => q.id === activeTab);

        return (
          <nav
            aria-label={isAr ? 'شريط التنقل السفلي' : 'Mobile bottom navigation'}
            className="md:hidden no-print fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe"
          >
            <div className="grid grid-cols-4 h-14">
              {quickTabs.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => navigateToPrimary(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`relative flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium transition-colors ${
                      isActive ? 'text-emerald-800 font-semibold' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span className="truncate max-w-full px-1">{item.label}</span>
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-expanded={mobileNavOpen}
                className={`relative flex flex-col items-center justify-center gap-0.5 px-1 text-[10px] font-medium transition-colors ${
                  isMoreActive ? 'text-emerald-800 font-semibold' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Menu className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span className="truncate max-w-full px-1">{isAr ? 'المزيد' : 'More'}</span>
                {unreadNoticeCount > 0 && !quickTabs.some((q) => q.id === 'noticeBoard') && (
                  <span className="absolute top-1.5 end-3 font-mono tabular-nums text-[9px] font-bold text-red-700">
                    {formatNumberEn(unreadNoticeCount)}
                  </span>
                )}
              </button>
            </div>
          </nav>
        );
      })()}

      <ContextualHelpDrawer
        open={quickHelpOpen}
        currentTab={activeTab}
        onClose={() => setQuickHelpOpen(false)}
        onOpenFullManual={(chapterId) => {
          setHelpFocus({ nonce: Date.now(), chapterId });
          navigateToPrimary('helpCenter');
        }}
      />

      <WorkflowCommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        isAr={isAr}
        activeRole={actor ? (getEffectiveRoleCode(actor) as RoleCode) : null}
        students={students}
        summary={commandSummary}
        canOpenTab={(tab) => navItems.some((item) => item.id === tab)}
        onNavigate={(tab, options) => {
          if (navItems.some((item) => item.id === tab)) {
            navigateToPrimary(tab, options);
          }
        }}
        onOpenRoleSwitcher={() => openUtilityPage('accountSwitcher')}
        onOpenQuickHelp={() => setQuickHelpOpen(true)}
        onToggleLocale={() => setLocale(isAr ? 'en-US' : 'ar-LY')}
      />
      {showOverviewCourseSheets && (
        <CourseResultsPrintSheet onClose={() => setShowOverviewCourseSheets(false)} />
      )}
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <SisWorkspace />
      <OfflineIndicator />
    </AuthProvider>
  );
}
