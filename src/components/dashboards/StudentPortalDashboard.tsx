import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BellRing,
  BookOpen,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  Clock,
  Coins,
  Compass,
  Edit3,
  FileText,
  Lock,
  Mail,
  Printer,
  QrCode,
  Search,
  ShieldCheck,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  GRADE_STATUS_LABELS,
  LIFECYCLE_LABELS,
  ROLE_LABELS,
  UI_TEXT,
} from '../../i18n/translations';
import {
  AcademicProgramRecord,
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  CourseScheduleItem,
  CreditTransferEquivalencyRecord,
  GradeRow,
  LifecycleTransitionLog,
  NotificationLogItem,
  NotificationPreferences,
  ProgramStudyPlanWorkspaceResponse,
  ReportFormType,
  RoleCode,
  ScheduleDayOfWeek,
  StudentAcademicLoadSummary,
  StudentAttendanceOverview,
  StudentProfileQrPayload,
  StudentRecord,
  StudentRequestItem,
  StudentTransferQuotaSummary,
  StudentTuitionSummary,
  ThesisRecord,
  TuitionLedgerEntry,
  TuitionWorkspaceResponse,
} from '../../types/sis';
import { computeGpaLetterGrade, computeLetterGrade, getLetterGradeTextColor } from '../../utils/grades';
import { formatDateEn, formatNumberEn } from '../../utils/numbers';
import { AttendanceSummaryWidget } from '../attendance/AttendanceSummaryWidget';
import { StudentAttendanceSection } from '../attendance/StudentAttendanceSection';
import {
  QrOverlayCheckInSuccess,
  StudentQrScannerOverlay,
} from '../attendance/StudentQrScannerOverlay';
import { SubmitExcuseModal } from '../attendance/SubmitExcuseModal';
import { ActiveSurveysSection } from '../qa/ActiveSurveysSection';
import { PermissionGate } from '../auth/PermissionGate';
import { canPerformAction, getEffectiveRoleCode, hasEffectivePermission } from '../../utils/rbac';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from '../reports/PrintPreviewModal';
import { DocumentReissuePanel } from '../reports/DocumentReissuePanel';
import {
  DEFAULT_STUDENT_PROFILE_SECTIONS,
  StudentProfilePrintSheet,
  StudentProfileSectionId,
} from '../reports/StudentProfilePrintSheet';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';
import { SearchableSelect } from '../ui/SearchableSelect';
import { AdvisingMeetingsSection } from './AdvisingMeetingsSection';
import { LifecycleActionPanel } from './LifecycleActionPanel';
import { StudentAdvisingPlansCard } from './StudentAdvisingPlansCard';
import { StudentProgressCharts } from './StudentProgressCharts';
import { StudentQrCredentialModal } from './StudentQrCredentialModal';
import { StudentThesisMilestonesCard } from './StudentThesisMilestonesCard';

interface CourseOption {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
}

interface StudentPortalDashboardProps {
  students: StudentRecord[];
  selectedStudentId: string;
  onSelectStudent: (id: string) => void;
  onDataChanged: () => void;
  onBackToStudents?: () => void;
  onOpenReports?: (studentId: string, preferredForm?: ReportFormType) => void;
  focusTarget?: {
    nonce: number;
    tab?: 'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox';
    section?: 'courseRegistration';
  };
}

export const StudentPortalDashboard: React.FC<StudentPortalDashboardProps> = ({
  students,
  selectedStudentId,
  onSelectStudent,
  onDataChanged,
  onBackToStudents,
  onOpenReports,
  focusTarget,
}) => {
  const { locale, actor, publicData, apiFetch, visualIdentity } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [studentDetail, setStudentDetail] = useState<StudentRecord | null>(null);
  const [enrollments, setEnrollments] = useState<GradeRow[]>([]);
  const [academicLoad, setAcademicLoad] = useState<StudentAcademicLoadSummary | null>(null);
  const [transferEquivalencies, setTransferEquivalencies] = useState<CreditTransferEquivalencyRecord[]>([]);
  const [transferQuota, setTransferQuota] = useState<StudentTransferQuotaSummary | null>(null);
  const [programStudyPlan, setProgramStudyPlan] = useState<ProgramStudyPlanWorkspaceResponse | null>(null);
  const [courses, setCourses] = useState<CourseOption[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [registrationTerm, setRegistrationTerm] = useState<string>('');
  const [requests, setRequests] = useState<StudentRequestItem[]>([]);
  const [notifications, setNotifications] = useState<NotificationLogItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [smtpConfigured, setSmtpConfigured] = useState(false);
  const [notifPreferences, setNotifPreferences] = useState<NotificationPreferences>({
    emailEnabled: true,
    inAppEnabled: true,
  });
  const [notifFilter, setNotifFilter] = useState<'ALL' | 'UNREAD' | 'ATTENDANCE'>('ALL');
  const [notifUpdating, setNotifUpdating] = useState(false);
  const [showAllRequests, setShowAllRequests] = useState(false);
  const [requestSearch, setRequestSearch] = useState('');
  const [requestStatusFilter, setRequestStatusFilter] = useState<string>('ALL');
  const [requestTypeFilter, setRequestTypeFilter] = useState<string>('ALL');
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [isRetake, setIsRetake] = useState(false);
  const [requestDetails, setRequestDetails] = useState('');
  const [requestType, setRequestType] = useState<
    'COURSE_RETAKE' | 'OBJECTIVE_GRADE_REVIEW' | 'SEMESTER_SUSPENSION' | 'COURSE_WITHDRAWAL'
  >('COURSE_RETAKE');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [loading, setLoading] = useState(false);

  // Programs, Weekly Schedule, Tuition Ledger & Edit Student Profile state
  const [programsList, setProgramsList] = useState<AcademicProgramRecord[]>([]);
  const [courseSchedules, setCourseSchedules] = useState<CourseScheduleItem[]>([]);
  const [tuitionSummary, setTuitionSummary] = useState<StudentTuitionSummary | null>(null);
  const [tuitionEntries, setTuitionEntries] = useState<TuitionLedgerEntry[]>([]);
  const [confirmDropEnrollmentId, setConfirmDropEnrollmentId] = useState<string | null>(null);
  const [droppingEnrollmentId, setDroppingEnrollmentId] = useState<string | null>(null);
  const [editModalOpen, setEditModalOpen] = useState(false);
  const [savingStudentEdit, setSavingStudentEdit] = useState(false);
  const [editForm, setEditForm] = useState({
    fullNameAr: '',
    fullNameEn: '',
    email: '',
    nationalId: '',
    phoneNumber: '',
    registrationNo: '',
    enrolledTerm: '',
    programId: '',
    decreeRef: '',
  });

  // Print Preview modal state
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printPreviewLoading, setPrintPreviewLoading] = useState(false);
  const [printGeneratedAt, setPrintGeneratedAt] = useState('');
  const [portalPrintActive, setPortalPrintActive] = useState(false);
  const [profileThesis, setProfileThesis] = useState<ThesisRecord | null>(null);
  const [profileTransitions, setProfileTransitions] = useState<LifecycleTransitionLog[]>([]);
  const [printSections, setPrintSections] = useState<Record<StudentProfileSectionId, boolean>>(
    DEFAULT_STUDENT_PROFILE_SECTIONS
  );
  const [gpaIntegrityVerified, setGpaIntegrityVerified] = useState<boolean | null>(null);

  // Signed Student Profile QR Credential state
  const [studentQrCredential, setStudentQrCredential] =
    useState<StudentProfileQrPayload | null>(null);
  const [studentQrModalOpen, setStudentQrModalOpen] = useState(false);
  const [studentQrLoading, setStudentQrLoading] = useState(false);
  const [qrPrintActive, setQrPrintActive] = useState(false);

  // Digital Excuse Certificate submission & Camera QR Scanner Overlay state
  const [excuseModalOpen, setExcuseModalOpen] = useState(false);
  const [attendanceRefreshTrigger, setAttendanceRefreshTrigger] = useState(0);
  const [qrScannerOverlayOpen, setQrScannerOverlayOpen] = useState(false);
  const [openAttendanceSessions, setOpenAttendanceSessions] = useState<
    StudentAttendanceOverview['openSessions']
  >([]);
  const [attendanceOverview, setAttendanceOverview] = useState<StudentAttendanceOverview | null>(
    null
  );
  const [portalTab, setPortalTab] = useState<
    'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox'
  >(focusTarget?.tab || 'lifecycle');

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.tab) {
      setPortalTab(focusTarget.tab);
    }
    if (focusTarget.section === 'courseRegistration') {
      const timer = window.setTimeout(() => {
        const el = document.getElementById('course-registration-card');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 120);
      return () => window.clearTimeout(timer);
    }
  }, [focusTarget]);

  const studentSelectOptions = useMemo(
    () =>
      students.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: `${isAr ? s.programNameAr : s.programNameEn} · ${
          isAr ? LIFECYCLE_LABELS[s.currentState]?.ar : LIFECYCLE_LABELS[s.currentState]?.en
        }`,
        group: isAr
          ? DEGREE_TRACK_LABELS[s.degreeTrack]?.ar
          : DEGREE_TRACK_LABELS[s.degreeTrack]?.en,
        keywords: `${s.fullNameAr} ${s.fullNameEn} ${s.nationalId} ${s.departmentNameAr} ${s.departmentNameEn}`,
      })),
    [isAr, students]
  );

  const courseSelectOptions = useMemo(
    () =>
      courses.map((c) => ({
        value: c.id,
        code: c.code,
        label: isAr ? c.titleAr : c.titleEn,
        sublabel: `${c.credits} ${isAr ? 'وحدات' : 'cr.'}`,
        group: c.isRemedial
          ? isAr
            ? 'مقررات استدراكية'
            : 'Remedial'
          : isAr
            ? 'مقررات التخصص'
            : 'Core Courses',
        keywords: `${c.titleAr} ${c.titleEn} ${c.code}`,
      })),
    [courses, isAr]
  );

  const loadSummary = useCallback(async () => {
    if (!selectedStudentId || !actor || !students.some((s) => s.id === selectedStudentId)) return;
    setLoading(true);
    const [sumRes, crsRes, reqRes, notifRes, termsRes, progRes, schedRes, tuiRes, gpaIntRes] =
      await Promise.all([
        apiFetch<{
          student: StudentRecord;
          academicLoad?: StudentAcademicLoadSummary | null;
          transferEquivalencies?: CreditTransferEquivalencyRecord[];
          transferQuota?: StudentTransferQuotaSummary | null;
          enrollments: GradeRow[];
        }>(`/api/v1/grad-studies/students/${selectedStudentId}/transcript-summary`),
        apiFetch<{ courses: CourseOption[] }>('/api/v1/grad-studies/courses'),
        apiFetch<{ requests: StudentRequestItem[] }>('/api/v1/grad-studies/requests'),
        apiFetch<{
          smtpConfigured?: boolean;
          unreadCount?: number;
          preferences?: NotificationPreferences;
          logs: NotificationLogItem[];
        }>(`/api/v1/internal/notifications/logs/${selectedStudentId}`),
        apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
        apiFetch<{ programs: AcademicProgramRecord[] }>('/api/v1/grad-studies/programs'),
        apiFetch<{ schedules: CourseScheduleItem[] }>(
          `/api/v1/grad-studies/course-schedules?studentId=${encodeURIComponent(selectedStudentId)}`
        ),
        apiFetch<TuitionWorkspaceResponse>(
          `/api/v1/grad-studies/finance/tuition?studentId=${encodeURIComponent(selectedStudentId)}`
        ),
        apiFetch<{ verified: boolean }>(
          `/api/v1/grad-studies/students/${selectedStudentId}/gpa-integrity`
        ),
      ]);
    setLoading(false);
    setGpaIntegrityVerified(gpaIntRes.ok ? Boolean(gpaIntRes.data.verified) : null);
    if (sumRes.ok) {
      setStudentDetail(sumRes.data.student);
      setEnrollments(sumRes.data.enrollments);
      setAcademicLoad(sumRes.data.academicLoad ?? null);
      setTransferEquivalencies(sumRes.data.transferEquivalencies ?? []);
      setTransferQuota(sumRes.data.transferQuota ?? null);
      if (sumRes.data.student.programId) {
        const spRes = await apiFetch<ProgramStudyPlanWorkspaceResponse>(
          `/api/v1/grad-studies/programs/${encodeURIComponent(sumRes.data.student.programId)}/study-plan?studentId=${encodeURIComponent(sumRes.data.student.id)}`
        );
        if (spRes.ok) {
          setProgramStudyPlan(spRes.data);
        } else {
          setProgramStudyPlan(null);
        }
      } else {
        setProgramStudyPlan(null);
      }
    }
    if (crsRes.ok) {
      setCourses(crsRes.data.courses);
      if (crsRes.data.courses.length && !selectedCourseId) {
        setSelectedCourseId(crsRes.data.courses[0].id);
      }
    }
    if (reqRes.ok) {
      setRequests(reqRes.data.requests);
    }
    if (notifRes.ok) {
      setNotifications(notifRes.data.logs);
      setUnreadCount(
        typeof notifRes.data.unreadCount === 'number'
          ? notifRes.data.unreadCount
          : notifRes.data.logs.filter((n) => !n.readAt).length
      );
      setSmtpConfigured(Boolean(notifRes.data.smtpConfigured));
      if (notifRes.data.preferences) {
        setNotifPreferences(notifRes.data.preferences);
      }
    }
    if (termsRes.ok) {
      const list = termsRes.data.terms ?? [];
      setGovernedTerms(list);
      setRegistrationTerm((prev) => {
        if (prev && list.some((tm) => tm.labelAr === prev || tm.code === prev)) return prev;
        return (
          termsRes.data.currentTerm?.labelAr ||
          list.find((tm) => tm.status === 'REGISTRATION_OPEN' || tm.status === 'IN_PROGRESS')
            ?.labelAr ||
          ''
        );
      });
    }
    if (progRes.ok) {
      setProgramsList(progRes.data.programs ?? []);
    }
    if (schedRes.ok) {
      setCourseSchedules(schedRes.data.schedules ?? []);
    } else {
      setCourseSchedules([]);
    }
    if (tuiRes.ok) {
      setTuitionSummary(tuiRes.data.studentSummaries?.[0] ?? null);
      setTuitionEntries(tuiRes.data.entries ?? []);
    } else {
      setTuitionSummary(null);
      setTuitionEntries([]);
    }
  }, [actor, apiFetch, selectedCourseId, selectedStudentId, students]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary, attendanceRefreshTrigger]);

  const canManageNotificationPrefs = canPerformAction(
    actor,
    [RoleCode.GRADUATE_STUDENT, RoleCode.SYSTEM_ADMIN, RoleCode.GRAD_REGISTRAR],
    'PORTAL_NOTIFICATIONS_MANAGE'
  );

  const canMarkNotificationsRead =
    hasEffectivePermission(actor, 'PORTAL_NOTIFICATIONS_MANAGE') &&
    canPerformAction(
      actor,
      [
        RoleCode.GRADUATE_STUDENT,
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ],
      'PORTAL_NOTIFICATIONS_MANAGE'
    );

  const handleMarkNotificationRead = async (notificationId: string) => {
    if (!canMarkNotificationsRead || notifUpdating) return;
    setNotifUpdating(true);
    try {
      const res = await apiFetch<{ ok: boolean; unreadCount: number }>(
        `/api/v1/grad-studies/notifications/${encodeURIComponent(notificationId)}/read`,
        { method: 'POST' }
      );
      if (res.ok) {
        const nowIso = new Date().toISOString();
        setNotifications((prev) =>
          prev.map((item) => (item.id === notificationId ? { ...item, readAt: nowIso } : item))
        );
        setUnreadCount(res.data.unreadCount);
        onDataChanged();
      }
    } finally {
      setNotifUpdating(false);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    if (!canMarkNotificationsRead || !selectedStudentId || unreadCount === 0 || notifUpdating) {
      return;
    }
    setNotifUpdating(true);
    try {
      const res = await apiFetch<{ ok: boolean; unreadCount: number }>(
        '/api/v1/grad-studies/notifications/read-all',
        {
          method: 'POST',
          body: JSON.stringify({ studentId: selectedStudentId }),
        }
      );
      if (res.ok) {
        const nowIso = new Date().toISOString();
        setNotifications((prev) => prev.map((item) => ({ ...item, readAt: item.readAt ?? nowIso })));
        setUnreadCount(0);
        onDataChanged();
      }
    } finally {
      setNotifUpdating(false);
    }
  };

  const handleToggleNotificationPreference = async (field: 'emailEnabled' | 'inAppEnabled') => {
    if (!canManageNotificationPrefs || !selectedStudentId || notifUpdating) return;
    const nextPrefs = {
      emailEnabled: field === 'emailEnabled' ? !notifPreferences.emailEnabled : notifPreferences.emailEnabled,
      inAppEnabled: field === 'inAppEnabled' ? !notifPreferences.inAppEnabled : notifPreferences.inAppEnabled,
    };
    setNotifUpdating(true);
    try {
      const res = await apiFetch<{ preferences: NotificationPreferences }>(
        '/api/v1/grad-studies/notifications/preferences',
        {
          method: 'PUT',
          body: JSON.stringify({
            studentId: selectedStudentId,
            emailEnabled: nextPrefs.emailEnabled,
            inAppEnabled: nextPrefs.inAppEnabled,
          }),
        }
      );
      if (res.ok) {
        setNotifPreferences(res.data.preferences);
      }
    } finally {
      setNotifUpdating(false);
    }
  };

  const filteredNotifications = useMemo(() => {
    if (notifFilter === 'UNREAD') {
      return notifications.filter((n) => !n.readAt);
    }
    if (notifFilter === 'ATTENDANCE') {
      return notifications.filter(
        (n) => n.eventType === 'ATTENDANCE_WARNING' || n.eventType === 'ATTENDANCE_BARRED'
      );
    }
    return notifications;
  }, [notifFilter, notifications]);

  useEffect(() => {
    setStudentQrCredential(null);
    setStudentQrModalOpen(false);
    setQrScannerOverlayOpen(false);
    setOpenAttendanceSessions([]);
  }, [selectedStudentId]);

  useEffect(() => {
    const handleAfterPrint = () => {
      setPortalPrintActive(false);
      setQrPrintActive(false);
    };
    window.addEventListener('afterprint', handleAfterPrint);
    return () => window.removeEventListener('afterprint', handleAfterPrint);
  }, []);

  const handleGenerateStudentQr = async () => {
    if (!studentDetail || studentQrLoading) return;
    setFeedback(null);
    setStudentQrLoading(true);
    try {
      const res = await apiFetch<StudentProfileQrPayload>(
        `/api/v1/grad-studies/students/${encodeURIComponent(studentDetail.id)}/profile-qr`,
        { method: 'POST' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text:
            res.errorMessage ||
            (isAr
              ? 'تعذر توليد رمز التحقق الموقّع للطالب.'
              : 'Failed to generate signed Student QR credential.'),
        });
        return;
      }
      setStudentQrCredential(res.data);
      setStudentQrModalOpen(true);
      onDataChanged();
    } catch {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'تعذر الاتصال بالخادم لتوليد رمز QR.'
          : 'Network error generating Student QR credential.',
      });
    } finally {
      setStudentQrLoading(false);
    }
  };

  const handleOpenPrintPreview = async () => {
    if (!studentDetail || printPreviewLoading) return;
    setPrintPreviewLoading(true);
    try {
      const lifecycleRes = await apiFetch<{
        transitions: LifecycleTransitionLog[];
        thesis: ThesisRecord | null;
      }>(`/api/v1/grad-studies/students/${encodeURIComponent(studentDetail.id)}/lifecycle`);
      if (lifecycleRes.ok) {
        setProfileThesis(lifecycleRes.data.thesis);
        setProfileTransitions(lifecycleRes.data.transitions);
      } else {
        setProfileThesis(null);
        setProfileTransitions([]);
      }
      setPrintGeneratedAt(new Date().toISOString());
      setPrintPreviewOpen(true);
    } finally {
      setPrintPreviewLoading(false);
    }
  };

  const selectedRegTermObj = useMemo(
    () =>
      governedTerms.find(
        (tm) => tm.labelAr === registrationTerm || tm.code === registrationTerm
      ) ||
      governedTerms.find((tm) => tm.isCurrent) ||
      null,
    [governedTerms, registrationTerm]
  );

  const registrationWindowEval = useMemo(
    () => selectedRegTermObj?.windows.find((w) => w.windowType === 'REGISTRATION') ?? null,
    [selectedRegTermObj]
  );

  const suspensionWindowEval = useMemo(() => {
    const active = governedTerms.find((tm) => tm.isCurrent) || selectedRegTermObj;
    return active?.windows.find((w) => w.windowType === 'SUSPENSION') ?? null;
  }, [governedTerms, selectedRegTermObj]);

  const handleRegisterCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentDetail || !selectedCourseId) return;
    setFeedback(null);
    const activeTermLabel = registrationTerm || publicData?.activeTerm?.labelAr || '';
    if (!activeTermLabel) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى تحديد الفصل الدراسي أولاً من التقويم الأكاديمي.'
          : 'Please select an active academic term first.',
      });
      return;
    }
    const res = await apiFetch<{
      overloadAlert?: { logId: string; messagePreview: string } | null;
    }>('/api/v1/grad-studies/enrollments', {
      method: 'POST',
      body: JSON.stringify({
        studentId: studentDetail.id,
        courseId: selectedCourseId,
        termCode: activeTermLabel,
        isRetakeForImprovement: isRetake,
      }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Registration rejected' });
      return;
    }
    setFeedback({
      type: res.data.overloadAlert ? 'err' : 'ok',
      text: res.data.overloadAlert
        ? res.data.overloadAlert.messagePreview
        : isAr
          ? 'تم تسجيل المقرر بنجاح وفق ضوابط اللائحة 501.'
          : 'Course registered under Decree 501 compliance.',
    });
    await loadSummary();
    onDataChanged();
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentDetail) return;
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/students/${studentDetail.id}/requests`, {
      method: 'POST',
      body: JSON.stringify({
        requestType,
        targetId: selectedCourseId || null,
        details: requestDetails || requestType,
      }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to submit request' });
      return;
    }
    setRequestDetails('');
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم إرسال الطلب الإلكتروني بنجاح.' : 'Electronic request submitted.',
    });
    await loadSummary();
  };

  const openEditStudentModal = () => {
    if (!studentDetail) return;
    setEditForm({
      fullNameAr: studentDetail.fullNameAr,
      fullNameEn: studentDetail.fullNameEn,
      email: studentDetail.email || '',
      nationalId: studentDetail.nationalId || '',
      phoneNumber: studentDetail.phoneNumber || '',
      registrationNo: studentDetail.registrationNo,
      enrolledTerm: studentDetail.enrolledTerm || '',
      programId: studentDetail.programId,
      decreeRef: '',
    });
    setEditModalOpen(true);
  };

  const handleSaveStudentEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!studentDetail || savingStudentEdit) return;
    setFeedback(null);
    setSavingStudentEdit(true);
    try {
      const res = await apiFetch<{ transferredProgram?: boolean }>(
        `/api/v1/grad-studies/students/${encodeURIComponent(studentDetail.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            fullNameAr: editForm.fullNameAr.trim(),
            fullNameEn: editForm.fullNameEn.trim(),
            email: editForm.email.trim(),
            nationalId: editForm.nationalId.trim(),
            phoneNumber: editForm.phoneNumber.trim() || null,
            registrationNo: editForm.registrationNo.trim(),
            enrolledTerm: editForm.enrolledTerm.trim(),
            programId: editForm.programId,
            decreeRef: editForm.decreeRef.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحديث بيانات الطالب.' : 'Failed to update student profile.'),
        });
        return;
      }
      setEditModalOpen(false);
      setFeedback({
        type: 'ok',
        text: res.data.transferredProgram
          ? isAr
            ? 'تم تحديث بيانات الطالب وتنفيذ النقل الأكاديمي إلى البرنامج الجديد وتوثيقه.'
            : 'Student profile updated and academic program transfer logged.'
          : isAr
            ? 'تم تحديث بيانات ملف الطالب بنجاح.'
            : 'Student profile updated successfully.',
      });
      await loadSummary();
      onDataChanged();
    } finally {
      setSavingStudentEdit(false);
    }
  };

  const handleDropCourse = async (enrollmentId: string) => {
    if (droppingEnrollmentId) return;
    setFeedback(null);
    setDroppingEnrollmentId(enrollmentId);
    try {
      const res = await apiFetch<{ dropped: boolean; courseCode?: string }>(
        `/api/v1/grad-studies/enrollments/${encodeURIComponent(enrollmentId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر إسقاط المقرر.' : 'Failed to drop course.'),
        });
        return;
      }
      setConfirmDropEnrollmentId(null);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم إسقاط المقرر (${res.data.courseCode || ''}) وإعادة احتساب العبء الدراسي.`
          : `Dropped course (${res.data.courseCode || ''}) and recalculated academic load.`,
      });
      await loadSummary();
      onDataChanged();
    } finally {
      setDroppingEnrollmentId(null);
    }
  };

  const handleResolveRequest = async (
    requestId: string,
    decision: 'APPROVED' | 'REJECTED',
    autoExecute = false
  ) => {
    setFeedback(null);
    const res = await apiFetch<{
      status: string;
      autoExecuted?: { action: string } | null;
    }>(`/api/v1/grad-studies/requests/${requestId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ decision, autoExecute }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to resolve request' });
      return;
    }
    setFeedback({
      type: 'ok',
      text:
        decision === 'APPROVED'
          ? res.data.autoExecuted
            ? isAr
              ? `تمت الموافقة على الطلب وتنفيذ الإجراء الآلي (${res.data.autoExecuted.action}) وتوثيقه.`
              : `Request approved and auto-executed (${res.data.autoExecuted.action}).`
            : isAr
              ? 'تمت الموافقة على الطلب وتوثيقه في سجل التدقيق.'
              : 'Request approved and logged in AuditLog.'
          : isAr
            ? 'تم رفض الطلب وتوثيقه في سجل التدقيق.'
            : 'Request rejected and logged in AuditLog.',
    });
    await loadSummary();
    onDataChanged();
  };

  if (!actor) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        {t.auth.notSignedInPrompt}
      </div>
    );
  }

  const coreRows = enrollments.filter((e) => !e.isRemedial);
  const remedialRows = enrollments.filter((e) => e.isRemedial);

  const canDropCourseAction =
    Boolean(
      studentDetail &&
        !studentDetail.financialHold &&
        canPerformAction(
          actor,
          [
            RoleCode.GRAD_REGISTRAR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRADUATE_STUDENT,
          ],
          'COURSE_REGISTER'
        )
    );

  const renderGradeTable = (rows: GradeRow[]) => (
    <div className="overflow-x-auto">
      <table className="print-table w-full text-sm border-collapse">
        <thead>
          <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-600">
            <th scope="col" className="py-2.5 px-3 text-start">{t.studentPortal.courseCol}</th>
            <th scope="col" className="py-2.5 px-3 text-start">{t.studentPortal.termAttemptCol}</th>
            <th scope="col" className="py-2.5 px-3 text-end">{t.studentPortal.absenceCol}</th>
            <th scope="col" className="py-2.5 px-3 text-end">{t.studentPortal.midtermCol}</th>
            <th scope="col" className="py-2.5 px-3 text-end">{t.studentPortal.activityCol}</th>
            <th scope="col" className="py-2.5 px-3 text-end">{t.studentPortal.finalCol}</th>
            <th scope="col" className="py-2.5 px-3 text-end">{t.studentPortal.totalCol}</th>
            <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'الحرف' : 'Letter'}</th>
            <th scope="col" className="py-2.5 px-3 text-start">{t.studentPortal.labelCol}</th>
            <th scope="col" className="py-2.5 px-3 text-start">{t.studentPortal.statusCol}</th>
            {canDropCourseAction && (
              <th scope="col" className="no-print py-2.5 px-3 text-start">{isAr ? 'سحب' : 'Drop'}</th>
            )}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-200">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={canDropCourseAction ? 11 : 10} className="py-6 text-center text-xs text-slate-500">
                {isAr ? 'لا توجد مقررات مسجلة في هذه الفئة.' : 'No courses recorded in this section.'}
              </td>
            </tr>
          ) : (
            rows.map((r) => {
              const letterInfo = computeLetterGrade({
                totalScore: r.totalScore,
                isPassed: r.isPassed,
                isRemedial: r.isRemedial,
                isBarredFromExam: r.isBarredFromExam,
                status: r.status,
                thresholds: publicData?.academicParams,
              });
              const letterCode = r.letterGrade || letterInfo.code;
              const isDroppable = canDropCourseAction && r.status === 'DRAFT' && !r.isBarredFromExam;
              return (
              <tr key={r.gradeId} className="hover:bg-slate-50/80">
                <td className="py-2.5 px-3">
                  <div className="font-medium text-slate-900">
                    <span className="font-mono text-xs text-slate-500 me-2">{r.courseCode}</span>
                    {isAr ? r.courseTitleAr : r.courseTitleEn}
                  </div>
                  <div className="text-xs text-slate-500 font-mono">
                    {r.credits} {isAr ? 'وحدات' : 'cr.'}
                    {r.isRetakeForImprovement
                      ? isAr
                        ? ' · إعادة لتحسين المعدل'
                        : ' · Retake'
                      : ''}
                  </div>
                </td>
                <td className="py-2.5 px-3 text-xs text-slate-700 font-mono">
                  {r.termCode} · #{r.attemptNumber}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums text-xs">
                  <span className={r.isBarredFromExam ? 'text-red-700 font-semibold' : 'text-slate-700'}>
                    {r.absencePercentage.toFixed(1)}%
                  </span>
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums text-xs">
                  {r.midtermScore === 'MASKED_FINANCIAL_HOLD' ? '***' : r.midtermScore}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums text-xs">
                  {r.researchActivity === 'MASKED_FINANCIAL_HOLD' ? '***' : r.researchActivity}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums text-xs">
                  {r.finalExamScore === 'MASKED_FINANCIAL_HOLD' ? '***' : r.finalExamScore}
                </td>
                <td className="py-2.5 px-3 text-end font-mono tabular-nums font-semibold">
                  {r.totalScore === 'MASKED_FINANCIAL_HOLD' ? (
                    <span className="text-red-700 text-xs">{t.studentPortal.maskedValue}</span>
                  ) : (
                    <span className={r.isPassed ? 'text-emerald-800' : 'text-red-700'}>
                      {r.totalScore}
                    </span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-xs">
                  <span className={getLetterGradeTextColor(letterInfo.tone)}>{letterCode}</span>
                </td>
                <td className="py-2.5 px-3 text-xs text-slate-700">
                  {isAr ? r.gradeLabelAr : r.gradeLabelEn}
                  {r.isBarredFromExam && (
                    <span className="block text-[11px] font-medium text-red-700">
                      {t.studentPortal.barredBadge}
                    </span>
                  )}
                </td>
                <td className="py-2.5 px-3 text-xs">
                  <span className="inline-flex items-center gap-1 text-slate-700">
                    {r.status === 'LOCKED_BY_COLLEGE' && <Lock className="w-3 h-3 text-emerald-700" />}
                    {isAr ? GRADE_STATUS_LABELS[r.status]?.ar : GRADE_STATUS_LABELS[r.status]?.en}
                  </span>
                </td>
                {canDropCourseAction && (
                  <td className="no-print py-2.5 px-3 text-xs whitespace-nowrap">
                    {!isDroppable ? (
                      <span className="text-slate-400">—</span>
                    ) : confirmDropEnrollmentId === r.enrollmentId ? (
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          disabled={droppingEnrollmentId === r.enrollmentId}
                          onClick={() => handleDropCourse(r.enrollmentId)}
                          className="rounded border border-red-700 bg-red-700 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          {droppingEnrollmentId === r.enrollmentId
                            ? '...'
                            : isAr
                              ? 'تأكيد'
                              : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDropEnrollmentId(null)}
                          className="rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[11px] text-slate-700 hover:bg-slate-50"
                        >
                          {isAr ? 'تراجع' : 'No'}
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDropEnrollmentId(r.enrollmentId)}
                        className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800 hover:bg-red-100"
                      >
                        <Trash2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{isAr ? 'إسقاط' : 'Drop'}</span>
                      </button>
                    )}
                  </td>
                )}
              </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );

  const studentRequestCount = studentDetail
    ? requests.filter((r) => r.studentId === studentDetail.id).length
    : 0;

  const profileSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة الرسمية والختم الجامعي',
        labelEn: 'Institutional A4 Letterhead',
        descriptionAr: 'ترويسة الجامعة، عمادة الدراسات العليا، ورقم القيد',
        descriptionEn: 'University crest, Deanship header, and generation timestamp',
      },
      {
        id: 'identity',
        labelAr: 'بطاقة التعريف والقيد الأكاديمي',
        labelEn: 'Student Identification Strip',
        descriptionAr: 'الاسم الكامل، الرقم الوطني، الكلية والقسم، البرنامج، والوضع المالي',
        descriptionEn: 'Name, national ID, college/dept, program, and financial standing',
      },
      {
        id: 'kpis',
        labelAr: 'المؤشرات الأكاديمية (4 بطاقات)',
        labelEn: 'Academic KPI Summary',
        descriptionAr: 'المعدل التراكمي، الوحدات المنجزة، رصيد الإعادة، والإنذارات',
        descriptionEn: 'Cumulative GPA, earned credits, retake quota, and warnings',
      },
      {
        id: 'coreCourses',
        labelAr: 'مقررات التخصص الأساسية',
        labelEn: 'Core Graduate Courses',
        descriptionAr: 'سجل المقررات التخصصية والدرجات التفصيلية ونسبة الغياب',
        descriptionEn: 'Core coursework grades, component scores, and absence %',
        countBadge: `${formatNumberEn(coreRows.length)}`,
      },
      {
        id: 'remedialCourses',
        labelAr: 'المقررات الاستدراكية المؤهلة',
        labelEn: 'Qualifying Remedial Courses',
        descriptionAr: 'مقررات النجاح/الرسوب المستبعدة من المعدل وفق اللائحة 501',
        descriptionEn: 'Pass/Fail remedial coursework excluded from GPA',
        countBadge: `${formatNumberEn(remedialRows.length)}`,
      },
      {
        id: 'thesis',
        labelAr: 'الأطروحة والإشراف والمناقشة',
        labelEn: 'Thesis, Supervision & Viva Defense',
        descriptionAr: 'عنوان الرسالة، المشرفون، الاستلال العلمي، وحكم اللجنة',
        descriptionEn: 'Thesis title, supervisors, plagiarism check, and Viva verdict',
      },
      {
        id: 'transitions',
        labelAr: 'سجل التحولات اللائحية',
        labelEn: 'Lifecycle Transition History',
        descriptionAr: 'قرارات الانتقال بين حالات القيد وأرقام القرارات الإدارية',
        descriptionEn: 'State transition log with decree references and actors',
        countBadge: `${formatNumberEn(profileTransitions.length)}`,
      },
      {
        id: 'requests',
        labelAr: 'سجل الطلبات الإلكترونية',
        labelEn: 'Electronic Requests History',
        descriptionAr: 'طلبات إعادة المقررات، المراجعة الموضوعية، وإيقاف القيد',
        descriptionEn: 'Retake, objective review, and semester suspension petitions',
        countBadge: `${formatNumberEn(studentRequestCount)}`,
      },
      {
        id: 'notifications',
        labelAr: 'صندوق الإشعارات الأكاديمية',
        labelEn: 'Academic Notifications Inbox',
        descriptionAr: 'الإشعارات والإنذارات الأكاديمية الصادرة للطالب',
        descriptionEn: 'In-portal notices and academic alert history',
        countBadge: `${formatNumberEn(notifications.length)}`,
      },
      {
        id: 'signoff',
        labelAr: 'تذييل التوثيق والتوقيعات الرسمية',
        labelEn: 'Archival Sign-off & Signatures',
        descriptionAr: 'خانات اعتماد المسجل ومنسق القسم ومدير الدراسات العليا',
        descriptionEn: 'Signature lines and exporter archival attribution',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    [
      coreRows.length,
      notifications.length,
      profileTransitions.length,
      remedialRows.length,
      studentRequestCount,
    ]
  );

  return (
    <div className="space-y-6">
      <div className={portalPrintActive || qrPrintActive ? 'no-print space-y-6' : 'space-y-6'}>
      {/* A4 Archival Letterhead (shown only when printing directly from Student Portal) */}
      {studentDetail && (
        <div className="print-only-header items-center justify-between border-b-2 border-slate-900 pb-4 mb-4">
          <div className="space-y-1 text-xs">
            <p className="font-bold text-sm">
              {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
            </p>
            <p className="font-bold" style={{ color: visualIdentity.primaryColor }}>
              {isAr
                ? `${visualIdentity.institutionNameAr} — ${visualIdentity.deanshipAr}`
                : `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`}
            </p>
            <p className="text-[11px] text-slate-600">
              {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
            </p>
          </div>
          <div className="flex flex-col items-center">
            <BrandMark identity={visualIdentity} size={48} doubleSealRing />
            <span className="text-[10px] font-mono text-slate-600 mt-1">
              {visualIdentity.sealMonogram}
            </span>
          </div>
        </div>
      )}

      {/* Header & Student Selector */}
      <div className="print-avoid-break flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          {onBackToStudents && actor?.activeRole !== RoleCode.GRADUATE_STUDENT && (
            <button
              type="button"
              onClick={onBackToStudents}
              className="no-print mb-2 inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              {isAr ? (
                <ArrowRight className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
              ) : (
                <ArrowLeft className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
              )}
              <span>{isAr ? 'العودة إلى قائمة الطلاب' : 'Back to Students List'}</span>
            </button>
          )}
          <h2 className="text-xl font-semibold text-slate-900">{t.studentPortal.title}</h2>
          {studentDetail && (
            <p className="text-xs text-slate-600 mt-1">
              <span className="font-mono font-medium text-slate-900">
                {studentDetail.registrationNo}
              </span>
              <span className="mx-1.5">·</span>
              <span className="font-semibold text-slate-900">
                {isAr ? studentDetail.fullNameAr : studentDetail.fullNameEn}
              </span>
              <span className="mx-1.5">·</span>
              <span>{isAr ? studentDetail.programNameAr : studentDetail.programNameEn}</span>
              <span className="mx-1.5">·</span>
              <span>
                {isAr
                  ? DEGREE_TRACK_LABELS[studentDetail.degreeTrack]?.ar
                  : DEGREE_TRACK_LABELS[studentDetail.degreeTrack]?.en}
              </span>
              <span className="mx-1.5">·</span>
              <span className="font-medium text-emerald-800">
                {isAr
                  ? LIFECYCLE_LABELS[studentDetail.currentState]?.ar
                  : LIFECYCLE_LABELS[studentDetail.currentState]?.en}
              </span>
            </p>
          )}
        </div>

        <div className="no-print flex flex-wrap items-end gap-2.5 sm:gap-3 w-full lg:w-auto">
          {students.length > 1 && (
            <div className="w-full sm:w-auto sm:min-w-[290px]">
              <label className="block text-[11px] font-medium text-slate-500 mb-1">
                {t.studentPortal.selectStudent}
              </label>
              <SearchableSelect
                size="md"
                value={selectedStudentId}
                onChange={onSelectStudent}
                options={studentSelectOptions}
                showGroupFilters
                ariaLabel={t.studentPortal.selectStudent}
                searchPlaceholder={
                  isAr ? 'ابحث برقم القيد أو الاسم أو القسم...' : 'Search by reg no, name, or dept...'
                }
              />
            </div>
          )}
          {studentDetail &&
            actor.activeRole === RoleCode.GRADUATE_STUDENT &&
            actor.linkedStudentId === studentDetail.id && (
              <>
                <PermissionGate
                  allowedRoles={[RoleCode.GRADUATE_STUDENT]}
                  requiredPermission="ATTENDANCE_CHECKIN"
                >
                  <button
                    type="button"
                    onClick={() => setQrScannerOverlayOpen(true)}
                    className="btn-brand min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'مسح رمز الحضور بالكاميرا' : 'Scan Attendance QR'}</span>
                  </button>
                </PermissionGate>
                <button
                  type="button"
                  onClick={() => setExcuseModalOpen(true)}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
                  <span>{isAr ? 'تقديم عذر رسمي' : 'Submit Excuse'}</span>
                </button>
              </>
            )}
          {studentDetail && (
            <PermissionGate
              allowedRoles={
                getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
                  ? [RoleCode.GRADUATE_STUDENT]
                  : [
                      RoleCode.UNIVERSITY_VP_ACADEMIC,
                      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                      RoleCode.HEAD_OF_DEPARTMENT,
                      RoleCode.GRAD_REGISTRAR,
                      RoleCode.COURSE_INSTRUCTOR,
                      RoleCode.ACADEMIC_SUPERVISOR,
                      RoleCode.DEFENSE_COMMITTEE,
                    ]
              }
              requiredPermission={
                getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
                  ? 'STUDENT_DRAFT_REPORT_VIEW'
                  : 'OFFICIAL_REPORT_ISSUE'
              }
            >
              <button
                type="button"
                disabled={studentQrLoading}
                onClick={handleGenerateStudentQr}
                className={`min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0 ${
                  actor.activeRole === RoleCode.GRADUATE_STUDENT &&
                  actor.linkedStudentId === studentDetail.id
                    ? 'rounded-lg border border-slate-300 bg-white text-slate-900 hover:bg-slate-50'
                    : 'btn-brand'
                }`}
              >
                <QrCode
                  className={`w-3.5 h-3.5 shrink-0 ${
                    actor.activeRole === RoleCode.GRADUATE_STUDENT &&
                    actor.linkedStudentId === studentDetail.id
                      ? 'text-emerald-800'
                      : ''
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {studentQrLoading
                    ? isAr
                      ? 'جاري التوقيع التشفيري...'
                      : 'Signing QR...'
                    : isAr
                      ? 'توليد رمز QR للطالب'
                      : 'Generate Student QR'}
                </span>
              </button>
            </PermissionGate>
          )}
          {studentDetail && (
            <PermissionGate
              allowedRoles={[
                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                RoleCode.HEAD_OF_DEPARTMENT,
                RoleCode.GRAD_REGISTRAR,
              ]}
              requiredPermission="STUDENT_ADMIT"
            >
              <button
                type="button"
                onClick={openEditStudentModal}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Edit3 className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'تعديل البيانات / نقل البرنامج' : 'Edit Profile / Transfer'}</span>
              </button>
            </PermissionGate>
          )}
          {studentDetail && (
            <button
              type="button"
              disabled={printPreviewLoading}
              onClick={handleOpenPrintPreview}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 text-emerald-800" />
              <span>
                {printPreviewLoading
                  ? isAr
                    ? 'جاري تجهيز المعاينة...'
                    : 'Preparing Preview...'
                  : isAr
                    ? 'معاينة طباعة الملف A4'
                    : 'Print Preview (A4)'}
              </span>
            </button>
          )}
        </div>
      </div>

      {loading || !studentDetail ? (
        <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          {isAr ? 'جاري تحميل السجل الأكاديمي...' : 'Loading student academic record...'}
        </div>
      ) : (
        <>
          {/* Financial Hold Banner */}
          {studentDetail.financialHold && (
            <div className="print-avoid-break flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
              <AlertTriangle className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <p className="font-medium">{t.studentPortal.financialHoldAlert}</p>
            </div>
          )}

          {/* Persistent Academic Load Overload Alert Banner */}
          {academicLoad?.hasAnyOverload && (
            <div
              role="alert"
              className="print-avoid-break flex items-start gap-3 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-900"
            >
              <AlertTriangle aria-hidden="true" className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-semibold">
                  {isAr
                    ? `تنبيه تجاوز العبء الأكاديمي الأقصى (${academicLoad.maxTermCreditsLoad} وحدة معتمدة/فصل)`
                    : `Academic Load Overload Alert (Max ${academicLoad.maxTermCreditsLoad} Credits / Term)`}
                </p>
                <p className="font-mono tabular-nums">
                  {academicLoad.overloadedTerms
                    .map((tm) =>
                      isAr
                        ? `${tm.termCode}: ${tm.totalCredits} وحدة (فائض +${tm.excessCredits})`
                        : `${tm.termCode}: ${tm.totalCredits} cr (+${tm.excessCredits} excess)`
                    )
                    .join(' · ')}
                </p>
              </div>
            </div>
          )}

          {feedback && (
            <div
              className={`no-print rounded-lg border px-4 py-3 text-xs font-medium ${
                feedback.type === 'ok'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {feedback.text}
            </div>
          )}

          {/* Active Open Lecture Check-In Banner (Student Self-Service) */}
          {actor.activeRole === RoleCode.GRADUATE_STUDENT &&
            actor.linkedStudentId === studentDetail.id &&
            openAttendanceSessions.length > 0 && (
              <PermissionGate
                allowedRoles={[RoleCode.GRADUATE_STUDENT]}
                requiredPermission="ATTENDANCE_CHECKIN"
              >
                <div className="no-print rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <QrCode className="w-5 h-5 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs font-semibold text-slate-900">
                        {isAr
                          ? 'جلسة محاضرة مفتوحة الآن لتسجيل الحضور'
                          : 'Active Lecture Session Open for Check-In'}
                      </p>
                      <p className="text-xs text-slate-700 font-mono truncate">
                        {openAttendanceSessions
                          .map(
                            (os) =>
                              `${os.courseCode} · ${os.sectionCode} · #${formatNumberEn(os.sessionNumber)}`
                          )
                          .join('  |  ')}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setQrScannerOverlayOpen(true)}
                    className="btn-brand min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>
                      {isAr ? 'فتح ماسح الكاميرا الآن' : 'Launch Camera Scanner'}
                    </span>
                  </button>
                </div>
              </PermissionGate>
            )}

          {/* Unified Hairline KPI Strip */}
          <div className="print-kpi-grid grid grid-cols-2 lg:grid-cols-4 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="print-kpi-card p-3.5 sm:p-4 border-b border-e border-slate-200 lg:border-b-0">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-medium text-slate-500">{t.studentPortal.kpiGpa}</p>
                {studentDetail.cumulativeGpa !== 'MASKED_FINANCIAL_HOLD' &&
                  gpaIntegrityVerified === true && (
                    <span
                      title={t.studentPortal.gpaIntegrityNotice}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                      <span>{isAr ? 'موثق' : 'Verified'}</span>
                    </span>
                  )}
              </div>
              {studentDetail.cumulativeGpa === 'MASKED_FINANCIAL_HOLD' ? (
                <>
                  <p
                    dir="ltr"
                    className="mt-2 inline-block text-2xl font-semibold font-mono tabular-nums text-slate-900"
                  >
                    ---.--%
                  </p>
                  <p className="mt-1 text-xs text-slate-500">{t.studentPortal.maskedValue}</p>
                </>
              ) : (
                (() => {
                  const gpaLetter = computeGpaLetterGrade(
                    studentDetail.cumulativeGpa,
                    publicData?.academicParams
                  );
                  return (
                    <>
                      <div className="mt-2 flex items-baseline justify-start gap-2">
                        <span
                          dir="ltr"
                          className="inline-flex items-baseline gap-2 font-mono tabular-nums whitespace-nowrap"
                        >
                          <span className="text-2xl font-semibold text-slate-900">
                            {`${studentDetail.cumulativeGpa.toFixed(2)}%`}
                          </span>
                          <span
                            className={`text-base font-bold ${getLetterGradeTextColor(gpaLetter.tone)}`}
                          >
                            {gpaLetter.code}
                          </span>
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-slate-500">
                        <span className="font-medium text-slate-700">
                          {isAr ? gpaLetter.ar : gpaLetter.en}
                        </span>
                        <span aria-hidden="true" className="mx-1.5 text-slate-300">
                          ·
                        </span>
                        <span>{t.studentPortal.kpiGpaThreshold}</span>
                      </p>
                    </>
                  );
                })()
              )}
            </div>

            <div className="print-kpi-card p-3.5 sm:p-4 border-b border-slate-200 lg:border-b-0 lg:border-e">
              <p className="text-xs font-medium text-slate-500">{t.studentPortal.kpiEarnedCredits}</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {studentDetail.earnedCredits} / {studentDetail.requiredCredits}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {isAr ? 'وحدات الدرجة المنجزة' : 'Core degree credits'}
              </p>
            </div>

            <div className="print-kpi-card p-3.5 sm:p-4 border-e border-slate-200">
              <p className="text-xs font-medium text-slate-500">{t.studentPortal.kpiRetakeQuota}</p>
              <p className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {Math.max(0, studentDetail.maxRetakeCreditsCap - studentDetail.retakenCreditsUsed)} /{' '}
                {studentDetail.maxRetakeCreditsCap}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {isAr ? 'سقف الإعادة القانوني (9 وحدات)' : 'Statutory 9-credit retake cap'}
              </p>
            </div>

            <div className="print-kpi-card p-3.5 sm:p-4">
              <p className="text-xs font-medium text-slate-500">{t.studentPortal.kpiWarnings}</p>
              <p
                className={`mt-2 text-2xl font-semibold font-mono tabular-nums ${
                  studentDetail.academicWarningsCount >= 2 ? 'text-amber-700' : 'text-slate-900'
                }`}
              >
                {studentDetail.academicWarningsCount} / 3
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {isAr ? '3 إنذارات توجب الفصل' : '3 warnings trigger dismissal'}
              </p>
            </div>
          </div>

          <div className="no-print flex items-start gap-2.5 rounded-lg border border-emerald-900/20 bg-emerald-950/[0.04] px-3.5 py-2.5 text-xs text-slate-800">
            <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
            <p className="font-medium leading-relaxed">{t.studentPortal.gpaIntegrityNotice}</p>
          </div>

          <AttendanceSummaryWidget
            studentId={studentDetail.id}
            enrollments={enrollments}
            attendanceOverview={attendanceOverview}
            academicParams={publicData?.academicParams}
            isAr={isAr}
            onOpenAttendanceTab={() => setPortalTab('attendance')}
            onOpenCoursesTab={() => setPortalTab('academics')}
            onSubmitExcuse={
              actor.activeRole === RoleCode.GRADUATE_STUDENT &&
              actor.linkedStudentId === studentDetail.id
                ? () => setExcuseModalOpen(true)
                : undefined
            }
          />

          {/* 5-Tab Workspace Switcher (KISS: focused views instead of stacked sections) */}
          <div
            role="tablist"
            aria-label={isAr ? 'أقسام ملف الطالب' : 'Student Portal Sections'}
            className="no-print flex items-center gap-1 border-b border-slate-200 overflow-x-auto no-scrollbar max-w-full"
          >
            {(
              [
                {
                  id: 'lifecycle',
                  ar: 'دورة الحياة والأطروحة',
                  en: 'Lifecycle & Thesis',
                },
                {
                  id: 'academics',
                  ar: 'المقررات والتسجيل',
                  en: 'Courses & Registration',
                  count: enrollments.length,
                },
                {
                  id: 'attendance',
                  ar: 'الحضور والأعذار',
                  en: 'Attendance & Excuses',
                  count: openAttendanceSessions.length > 0 ? openAttendanceSessions.length : undefined,
                },
                {
                  id: 'requests',
                  ar: 'الطلبات الإلكترونية',
                  en: 'E-Requests',
                  count: studentRequestCount > 0 ? studentRequestCount : undefined,
                },
                {
                  id: 'inbox',
                  ar: 'الإشعارات',
                  en: 'Inbox',
                  count: unreadCount > 0 ? unreadCount : undefined,
                },
              ] as readonly { id: 'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox'; ar: string; en: string; count?: number }[]
            ).map((tab) => {
              const active = portalTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setPortalTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-emerald-800 text-emerald-900 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                  }`}
                >
                  <span>{isAr ? tab.ar : tab.en}</span>
                  {typeof tab.count === 'number' && (
                    <span
                      className={`font-mono tabular-nums text-[11px] ${
                        active ? 'text-emerald-800' : 'text-slate-500'
                      }`}
                    >
                      ({formatNumberEn(tab.count)})
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          {/* TAB 0: Lifecycle & Thesis (Full lifecycle state machine, history, thesis timeline, committee, defense) */}
          <div className={portalTab === 'lifecycle' ? 'space-y-6' : 'hidden'}>
            <LifecycleActionPanel
              embedded
              students={students}
              selectedStudentId={studentDetail.id}
              onSelectStudent={onSelectStudent}
              onDataChanged={() => {
                loadSummary();
                onDataChanged();
              }}
              onOpenReports={onOpenReports}
            />
          </div>

          {/* TAB 1: Academics (Progress Charts, Core Courses, Remedial Courses, & Course Registration) */}
          <div className={portalTab === 'academics' ? 'space-y-6' : 'hidden'}>
          <StudentProgressCharts
            student={studentDetail}
            enrollments={enrollments}
            governedTerms={governedTerms}
            academicParams={publicData?.academicParams}
            isAr={isAr}
          />
          {/* Core Courses Table */}
          <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-emerald-800" />
                {t.studentPortal.coreCoursesTitle}
              </h3>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {coreRows.length} {isAr ? 'مقررات' : 'courses'}
              </span>
            </div>
            {renderGradeTable(coreRows)}
            <div className="border-t border-slate-200 bg-slate-50/70 px-4 py-2 text-[11px] font-mono text-slate-600 flex flex-wrap items-center justify-between gap-2">
              <span>{isAr ? 'سلم التقديرات بالحروف (القرار 501):' : 'Decree 501 Letter Scale:'}</span>
              <span>
                A+ ≥95 · A ≥90 · A- ≥85 · B+ ≥80 · B ≥75 · C+ ≥70 · C ≥65 · F &lt;65 · P/NP ({isAr ? 'استدراكي' : 'Remedial'}) · DN ({isAr ? 'محروم غياب' : 'Barred'})
              </span>
            </div>
          </div>

          {/* Term Academic Load Meter */}
          {academicLoad && (
            <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr ? 'مؤشر العبء الأكاديمي الفصلي' : 'Term Academic Load Meter'}
                  </h3>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    {isAr
                      ? `النطاق اللائحي المسموح: ${academicLoad.minTermCreditsLoad} إلى ${academicLoad.maxTermCreditsLoad} وحدة معتمدة في الفصل`
                      : `Permitted Range: ${academicLoad.minTermCreditsLoad} – ${academicLoad.maxTermCreditsLoad} credits per term`}
                  </p>
                </div>
                <span
                  className={`inline-block rounded border px-2.5 py-0.5 text-[11px] font-semibold ${
                    academicLoad.hasAnyOverload
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  }`}
                >
                  {academicLoad.hasAnyOverload
                    ? isAr ? 'تجاوز الحد الأقصى' : 'Overloaded'
                    : isAr ? 'ضمن الحد المسموح' : 'Within Limit'}
                </span>
              </div>

              {academicLoad.terms.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {isAr ? 'لا توجد ساعات فصلية مسجلة حالياً.' : 'No registered term credits yet.'}
                </p>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {academicLoad.terms.map((tm) => {
                    const pct = Math.min(
                      100,
                      Math.round((tm.totalCredits / Math.max(1, tm.maxAllowedCredits)) * 100)
                    );
                    const badgeStyle = tm.isOverloaded
                      ? 'border-red-300 bg-red-50 text-red-900'
                      : tm.isUnderloaded
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-emerald-300 bg-emerald-50 text-emerald-900';
                    const badgeText = tm.isOverloaded
                      ? isAr ? `فائض +${tm.excessCredits}` : `Overload +${tm.excessCredits}`
                      : tm.isUnderloaded
                        ? isAr ? 'دون الحد الأدنى' : 'Below Min'
                        : isAr ? 'عبء نظامي' : 'Normal';
                    return (
                      <div key={tm.termCode} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-mono font-semibold text-slate-900">{tm.termCode}</span>
                          <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${badgeStyle}`}>
                            {badgeText}
                          </span>
                        </div>
                        <div className="w-full h-2 bg-slate-200 rounded overflow-hidden">
                          <div
                            className={`h-full transition-all ${tm.isOverloaded ? 'bg-red-700' : 'bg-emerald-700'}`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>
                        <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-700">
                          <span>
                            {isAr ? 'تخصص:' : 'Core:'} {tm.coreCredits} · {isAr ? 'استدراكي:' : 'Rem:'} {tm.remedialCredits}
                          </span>
                          <span className="font-semibold">
                            {tm.totalCredits} / {tm.maxAllowedCredits} {isAr ? 'و' : 'cr'}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Remedial Courses Table */}
          {remedialRows.length > 0 && (
            <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white">
              <div className="border-b border-slate-200 px-4 py-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t.studentPortal.remedialCoursesTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">{t.studentPortal.remedialNotice}</p>
              </div>
              {renderGradeTable(remedialRows)}
            </div>
          )}

          {/* Credit Transfer Equivalencies (TR) */}
          {transferEquivalencies.length > 0 && (
            <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <ArrowLeftRight aria-hidden="true" className="w-4 h-4 text-emerald-800 shrink-0" />
                    <span>
                      {isAr ? 'معادلة المقررات المحولة (TR)' : 'Credit Transfer Equivalencies (TR)'}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isAr
                      ? 'المقررات المحولة المعتمدة تُضاف إلى الساعات المنجزة فقط دون التأثير على المعدل التراكمي.'
                      : 'Approved transfer credits count toward earned hours only and do not alter internal GPA.'}
                  </p>
                </div>
                {transferQuota && (
                  <span className="text-xs font-mono tabular-nums text-slate-700">
                    {isAr ? 'رصيد المعادلة (حد 50%):' : 'Transfer Cap (50%):'}{' '}
                    <strong>{transferQuota.approvedTransferCredits}</strong> / {transferQuota.maxTransferableCredits}{' '}
                    {isAr ? 'و' : 'cr'}
                  </span>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                      <th scope="col" className="py-2 px-3 text-start">{isAr ? 'المقرر المحول والجهة' : 'Source Course & Institution'}</th>
                      <th scope="col" className="py-2 px-3 text-start">{isAr ? 'المقرر المكافئ' : 'Equivalent Course'}</th>
                      <th scope="col" className="py-2 px-3 text-center">{isAr ? 'الساعات (TR)' : 'Hours (TR)'}</th>
                      <th scope="col" className="py-2 px-3 text-center">{isAr ? 'التطابق' : 'Match'}</th>
                      <th scope="col" className="py-2 px-3 text-start">{isAr ? 'الحالة والقرار' : 'Status & Decree'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {transferEquivalencies.map((teq) => (
                      <tr key={teq.id} className="hover:bg-slate-50/70">
                        <td className="py-2 px-3">
                          <div className="font-medium text-slate-900">
                            <span className="font-mono text-slate-600 me-1.5">{teq.sourceCourseCode}</span>
                            {isAr ? teq.sourceCourseTitleAr : teq.sourceCourseTitleEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? teq.sourceInstitutionAr : teq.sourceInstitutionEn} ({teq.sourceGrade}%)
                          </div>
                        </td>
                        <td className="py-2 px-3">
                          <span className="font-mono font-semibold text-emerald-900 me-1.5">
                            {teq.equivalentCourseCode}
                          </span>
                          {isAr ? teq.equivalentCourseTitleAr : teq.equivalentCourseTitleEn}
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums font-semibold">
                          {teq.creditedHours} TR
                        </td>
                        <td className="py-2 px-3 text-center font-mono tabular-nums">
                          {teq.syllabusMatchPct}%
                        </td>
                        <td className="py-2 px-3">
                          <span
                            className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              teq.status === 'APPROVED'
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : teq.status === 'UNDER_DEPT_REVIEW'
                                  ? 'border-sky-300 bg-sky-50 text-sky-900'
                                  : teq.status === 'PENDING'
                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                    : 'border-red-300 bg-red-50 text-red-900'
                            }`}
                          >
                            {teq.status}
                          </span>
                          {teq.decreeRef && (
                            <span className="ms-2 font-mono text-[11px] text-slate-600">
                              {teq.decreeRef}
                            </span>
                          )}
                          {teq.rejectionReason && (
                            <div className="text-[11px] text-red-700 mt-0.5">{teq.rejectionReason}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Course Registration */}
          <div
            id="course-registration-card"
            className="no-print rounded-lg border border-slate-200 bg-white p-5 space-y-4"
          >
              <h3 className="text-sm font-semibold text-slate-900">
                {t.studentPortal.registerCourseTitle}
              </h3>
              <PermissionGate
                allowedRoles={[
                  RoleCode.GRAD_REGISTRAR,
                  RoleCode.HEAD_OF_DEPARTMENT,
                  RoleCode.GRADUATE_STUDENT,
                ]}
                requiredPermission="COURSE_REGISTER"
                blockOnFinancialHold={true}
                financialHold={studentDetail.financialHold}
                fallback={
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'تسجيل المقررات متاح للمسجل، منسق القسم، أو الطالب غير المحجوز مالياً.'
                      : 'Course registration restricted to Registrar, Dept Coordinator, or cleared student.'}
                  </p>
                }
              >
                <form onSubmit={handleRegisterCourse} className="space-y-3">
                  {governedTerms.length > 0 && (
                    <div>
                      <label htmlFor="student-portal-reg-term" className="block text-xs font-medium text-slate-700 mb-1">
                        {isAr ? 'الفصل الدراسي للتسجيل' : 'Target Academic Term'}
                      </label>
                      <select
                        id="student-portal-reg-term"
                        value={registrationTerm}
                        onChange={(e) => setRegistrationTerm(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                      >
                        {governedTerms
                          .filter((tm) => tm.status !== 'CLOSED' && tm.status !== 'ARCHIVED')
                          .map((tm) => (
                            <option key={tm.id} value={tm.labelAr}>
                              {isAr ? tm.labelAr : tm.labelEn} ({tm.code})
                            </option>
                          ))}
                      </select>
                      {registrationWindowEval && (
                        <p
                          className={`mt-1.5 text-[11px] font-mono tabular-nums ${
                            registrationWindowEval.isOpen ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          {registrationWindowEval.isOpen
                            ? isAr
                              ? `نافذة التسجيل مفتوحة حتى ${registrationWindowEval.endDate} (الإضافة والسحب حتى ${selectedRegTermObj?.addDropEnd})`
                              : `Registration open until ${registrationWindowEval.endDate} (Add/Drop until ${selectedRegTermObj?.addDropEnd})`
                            : isAr
                              ? `نافذة التسجيل مغلقة (${registrationWindowEval.startDate} → ${registrationWindowEval.endDate}) — يتطلب استثناءً بقرار من المسجل/الإدارة`
                              : `Registration window closed (${registrationWindowEval.startDate} → ${registrationWindowEval.endDate}) — contact Registrar`}
                        </p>
                      )}
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      {t.studentPortal.selectCourse}
                    </label>
                    <SearchableSelect
                      size="md"
                      value={selectedCourseId}
                      onChange={setSelectedCourseId}
                      options={courseSelectOptions}
                      showGroupFilters
                      ariaLabel={t.studentPortal.selectCourse}
                      searchPlaceholder={
                        isAr ? 'ابحث برمز أو اسم المقرر...' : 'Search course code or title...'
                      }
                    />
                  </div>
                  <label className="flex items-center gap-2 text-xs text-slate-700">
                    <input
                      type="checkbox"
                      checked={isRetake}
                      onChange={(e) => setIsRetake(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{t.studentPortal.registerAsRetake}</span>
                  </label>
                  {(() => {
                    const targetTermLabel = registrationTerm || publicData?.activeTerm?.labelAr || '';
                    const currentTermCredits =
                      academicLoad?.terms.find((tm) => tm.termCode === targetTermLabel)?.totalCredits ?? 0;
                    const chosenCourse = courses.find((c) => c.id === selectedCourseId);
                    const addCr = chosenCourse?.credits ?? 0;
                    const projected = currentTermCredits + addCr;
                    const maxCap =
                      academicLoad?.maxTermCreditsLoad ??
                      publicData?.academicParams?.maxTermCreditsLoad ??
                      12;
                    const willOverload = addCr > 0 && projected > maxCap;

                    return (
                      <div className="space-y-2">
                        {addCr > 0 && (
                          <div className="text-[11px] font-mono tabular-nums text-slate-700">
                            {isAr
                              ? `العبء المتوقع بعد التسجيل (${targetTermLabel || 'الفصل الحالي'}): ${currentTermCredits} + ${addCr} = ${projected} / ${maxCap} وحدة`
                              : `Projected term load (${targetTermLabel || 'current'}): ${currentTermCredits} + ${addCr} = ${projected} / ${maxCap} credits`}
                          </div>
                        )}
                        {willOverload && (
                          <div
                            role="alert"
                            className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900 flex items-start gap-2"
                          >
                            <AlertTriangle aria-hidden="true" className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                            <span>
                              {isAr
                                ? `تحذير: تسجيل هذا المقرر سيرفع العبء الفصلي إلى ${projected} وحدة متجاوزاً الحد الأقصى (${maxCap} وحدة)، وسيُصدر تنبيه عبء زائد.`
                                : `Warning: Registering this course raises term load to ${projected} cr (exceeds ${maxCap} cr max) and will emit an overload alert.`}
                            </span>
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                  >
                    {t.studentPortal.registerBtn}
                  </button>
                </form>
              </PermissionGate>
            </div>

            {programStudyPlan && programStudyPlan.items.length > 0 && (
              <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      {isAr
                        ? `الخطة الدراسية المعتمدة للبرنامج (${programStudyPlan.program.code})`
                        : `Program Study Plan & Prerequisites (${programStudyPlan.program.code})`}
                    </h3>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isAr
                        ? `توزيع المقررات الإجبارية والاختيارية والاستدراكية ومتطلباتها السابقة`
                        : `Mandatory, elective, and remedial curriculum sequence with linked prerequisites`}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-xs text-slate-700">
                    <span>
                      {isAr ? 'وحدات الخطة:' : 'Plan Credits:'}{' '}
                      <strong className="text-slate-900">
                        {programStudyPlan.summary.totalPlannedCredits} / {programStudyPlan.summary.requiredCredits}
                      </strong>
                    </span>
                    <span className="text-slate-600">
                      {isAr
                        ? `مجتاز: ${programStudyPlan.items.filter((i) => i.studentStatus === 'PASSED').length} / ${programStudyPlan.items.length}`
                        : `Passed: ${programStudyPlan.items.filter((i) => i.studentStatus === 'PASSED').length} / ${programStudyPlan.items.length}`}
                    </span>
                  </div>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الفصل' : 'Sem'}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر' : 'Course'}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'التصنيف' : 'Type'}</th>
                        <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الوحدات' : 'Cr'}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المتطلبات السابقة' : 'Prerequisites'}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'حالة الإنجاز' : 'Progress'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {programStudyPlan.items.map((item) => {
                        const typeLabel =
                          item.requirementType === 'REMEDIAL'
                            ? isAr
                              ? 'استدراكي'
                              : 'Remedial'
                            : item.requirementType === 'ELECTIVE'
                              ? isAr
                                ? 'اختياري'
                                : 'Elective'
                              : item.requirementType === 'RESEARCH_SEMINAR'
                                ? isAr
                                  ? 'حلقة بحث'
                                  : 'Seminar'
                                : isAr
                                  ? 'إجباري'
                                  : 'Mandatory';
                        const typeClass =
                          item.requirementType === 'REMEDIAL'
                            ? 'border-amber-300 bg-amber-50 text-amber-900'
                            : item.requirementType === 'ELECTIVE'
                              ? 'border-sky-300 bg-sky-50 text-sky-900'
                              : 'border-emerald-300 bg-emerald-50 text-emerald-900';
                        const stuStatusLabel =
                          item.studentStatus === 'PASSED'
                            ? isAr
                              ? 'ناجح ومجتاز'
                              : 'Passed'
                            : item.studentStatus === 'ENROLLED'
                              ? isAr
                                ? 'مسجل حالياً'
                                : 'Enrolled'
                              : item.studentStatus === 'FAILED_OR_RETAKE'
                                ? isAr
                                  ? 'يتطلب إعادة'
                                  : 'Retake Needed'
                                : isAr
                                  ? 'غير مسجل بعد'
                                  : 'Remaining';
                        const stuStatusClass =
                          item.studentStatus === 'PASSED'
                            ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                            : item.studentStatus === 'ENROLLED'
                              ? 'border-sky-300 bg-sky-50 text-sky-900'
                              : item.studentStatus === 'FAILED_OR_RETAKE'
                                ? 'border-red-300 bg-red-50 text-red-900'
                                : 'border-slate-300 bg-slate-50 text-slate-700';

                        return (
                          <tr key={item.id} className="hover:bg-slate-50/70">
                            <td className="py-2.5 px-4 font-mono font-semibold text-slate-700 whitespace-nowrap">
                              {isAr ? `ف${item.recommendedSemester}` : `S${item.recommendedSemester}`}
                            </td>
                            <td className="py-2.5 px-4">
                              <span className="font-mono font-semibold text-slate-900 me-2">
                                {item.courseCode}
                              </span>
                              <span className="text-slate-900 font-medium">
                                {isAr ? item.courseTitleAr : item.courseTitleEn}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${typeClass}`}>
                                {typeLabel}
                              </span>
                            </td>
                            <td className="py-2.5 px-4 text-center font-mono tabular-nums font-semibold text-slate-900">
                              {item.credits}
                            </td>
                            <td className="py-2.5 px-4">
                              {item.prerequisites.length === 0 ? (
                                <span className="text-slate-500">—</span>
                              ) : (
                                <div className="flex flex-wrap gap-1">
                                  {item.prerequisites.map((pr) => (
                                    <span
                                      key={pr.id}
                                      title={isAr ? pr.titleAr : pr.titleEn}
                                      className="rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] text-slate-800"
                                    >
                                      {pr.code}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 whitespace-nowrap">
                              <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${stuStatusClass}`}>
                                {stuStatusLabel}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* Student Weekly Class Timetable */}
            <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr ? 'الجدول الأسبوعي للمقررات المسجلة' : 'Weekly Class Timetable'}
                  </h3>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  {formatNumberEn(courseSchedules.length)} {isAr ? 'حصص' : 'slots'}
                </span>
              </div>
              {courseSchedules.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  {isAr
                    ? 'لم تُجدول حصص أسبوعية للمقررات المسجلة حالياً.'
                    : 'No weekly lecture slots scheduled for registered courses yet.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'اليوم' : 'Day'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'التوقيت' : 'Time'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'المقرر' : 'Course'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الشعبة' : 'Section'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'القاعة' : 'Room'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'أستاذ المقرر' : 'Instructor'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {courseSchedules.map((slot) => {
                        const dayLabels: Record<ScheduleDayOfWeek, { ar: string; en: string }> = {
                          SAT: { ar: 'السبت', en: 'Saturday' },
                          SUN: { ar: 'الأحد', en: 'Sunday' },
                          MON: { ar: 'الاثنين', en: 'Monday' },
                          TUE: { ar: 'الثلاثاء', en: 'Tuesday' },
                          WED: { ar: 'الأربعاء', en: 'Wednesday' },
                          THU: { ar: 'الخميس', en: 'Thursday' },
                        };
                        return (
                          <tr key={slot.id} className="hover:bg-slate-50/70">
                            <td className="py-2 px-4 font-semibold text-slate-900">
                              {isAr ? dayLabels[slot.dayOfWeek]?.ar : dayLabels[slot.dayOfWeek]?.en}
                            </td>
                            <td className="py-2 px-4 font-mono tabular-nums text-slate-800 whitespace-nowrap" dir="ltr">
                              {slot.startTime} – {slot.endTime}
                            </td>
                            <td className="py-2 px-4">
                              <span className="font-mono font-semibold text-emerald-900 me-1.5">
                                {slot.courseCode}
                              </span>
                              <span>{isAr ? slot.courseTitleAr : slot.courseTitleEn}</span>
                            </td>
                            <td className="py-2 px-4 font-mono text-slate-700">{slot.sectionCode}</td>
                            <td className="py-2 px-4 text-slate-700">
                              {slot.roomCode
                                ? `${slot.roomCode} · ${isAr ? slot.roomNameAr : slot.roomNameEn}`
                                : slot.roomLabel || '—'}
                            </td>
                            <td className="py-2 px-4 text-slate-700">
                              {slot.instructorNameAr
                                ? isAr
                                  ? slot.instructorNameAr
                                  : slot.instructorNameEn
                                : '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Read-only Student Tuition Statement & Balance */}
            <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 bg-slate-50/70 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr ? 'الرسوم الدراسية وكشف الحساب المالي' : 'Tuition Account & Financial Statement'}
                  </h3>
                </div>
                {tuitionSummary && (
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                    <span className="text-slate-600">
                      {isAr ? 'المستحق:' : 'Debits:'} <strong className="text-slate-900">{tuitionSummary.totalDebits.toFixed(2)} LYD</strong>
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className="text-slate-600">
                      {isAr ? 'المسدد:' : 'Paid:'} <strong className="text-emerald-800">{tuitionSummary.totalCredits.toFixed(2)} LYD</strong>
                    </span>
                    <span className="text-slate-400">·</span>
                    <span className={tuitionSummary.balanceDue > 0 ? 'text-red-700 font-bold' : 'text-emerald-800 font-bold'}>
                      {isAr ? 'الرصيد المتبقي:' : 'Balance Due:'} {tuitionSummary.balanceDue.toFixed(2)} LYD
                    </span>
                  </div>
                )}
              </div>
              {tuitionEntries.length === 0 ? (
                <div className="p-5 text-xs text-slate-500">
                  {isAr
                    ? 'لا توجد قيود رسوم أو دفعات مسجلة في الحساب المالي للطالب حتى الآن.'
                    : 'No tuition assessments or payments posted to this student account yet.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الفصل' : 'Term'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'البيان' : 'Description'}</th>
                        <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الإيصال / المرجع' : 'Receipt / Ref'}</th>
                        <th scope="col" className="py-2 px-4 text-end">{isAr ? 'المبلغ (د.ل)' : 'Amount (LYD)'}</th>
                        <th scope="col" className="py-2 px-4 text-start font-mono">{isAr ? 'التاريخ' : 'Date'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {tuitionEntries.slice(0, 12).map((en) => (
                        <tr key={en.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-4 font-mono text-slate-700">{en.termCode}</td>
                          <td className="py-2 px-4 text-slate-900">
                            {isAr ? en.descriptionAr : en.descriptionEn}
                          </td>
                          <td className="py-2 px-4 font-mono text-slate-600">
                            {en.receiptNo || en.decreeRef || '—'}
                          </td>
                          <td
                            className={`py-2 px-4 text-end font-mono tabular-nums font-semibold ${
                              en.direction === 'CREDIT' ? 'text-emerald-800' : 'text-red-700'
                            }`}
                            dir="ltr"
                          >
                            {en.direction === 'CREDIT' ? '-' : '+'}
                            {en.amount.toFixed(2)}
                          </td>
                          <td className="py-2 px-4 font-mono text-[11px] text-slate-500">{en.createdAt.slice(0, 10)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            <StudentThesisMilestonesCard student={studentDetail} onDataChanged={onDataChanged} />
            <StudentAdvisingPlansCard student={studentDetail} onDataChanged={onDataChanged} />
            <AdvisingMeetingsSection student={studentDetail} onDataChanged={onDataChanged} />
            <ActiveSurveysSection compactOnEmpty onSubmitted={onDataChanged} />
          </div>

          {/* TAB 2: Smart Attendance QR Check-In & Excuse Petitions */}
          <div className={portalTab === 'attendance' ? 'space-y-6' : 'hidden'}>
            <StudentAttendanceSection
              studentId={studentDetail.id}
              refreshTrigger={attendanceRefreshTrigger}
              onOpenSessionsLoaded={setOpenAttendanceSessions}
              onOverviewLoaded={setAttendanceOverview}
              onOpenScannerOverlay={() => setQrScannerOverlayOpen(true)}
              onDataChanged={() => {
                loadSummary();
                onDataChanged();
              }}
            />
          </div>

          {/* TAB 3: E-Requests & Queue */}
          <div className={portalTab === 'requests' ? 'space-y-6' : 'hidden'}>
            <div className="no-print rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">{t.studentPortal.requestsTitle}</h3>
                {suspensionWindowEval && (
                  <span
                    className={`text-[11px] font-mono tabular-nums ${
                      suspensionWindowEval.isOpen ? 'text-slate-600' : 'text-amber-700'
                    }`}
                  >
                    {isAr
                      ? `مهلة إيقاف القيد: ${suspensionWindowEval.endDate}`
                      : `Suspension cutoff: ${suspensionWindowEval.endDate}`}
                  </span>
                )}
              </div>
              <PermissionGate
                allowedRoles={[RoleCode.GRADUATE_STUDENT]}
                requiredPermission="STUDENT_REQUEST_SUBMIT"
                fallback={
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'تقديم الطلبات متاح لطالب الدراسات العليا فقط.'
                      : 'Submitting e-requests is available to Graduate Students only.'}
                  </p>
                }
              >
                <form onSubmit={handleSubmitRequest} className="space-y-3">
                  <SearchableSelect
                    size="md"
                    value={requestType}
                    ariaLabel={isAr ? 'نوع الطلب الأكاديمي' : 'E-request type'}
                    onChange={(val) =>
                      setRequestType(
                        val as
                          | 'COURSE_RETAKE'
                          | 'OBJECTIVE_GRADE_REVIEW'
                          | 'SEMESTER_SUSPENSION'
                          | 'COURSE_WITHDRAWAL'
                      )
                    }
                    options={[
                      { value: 'COURSE_RETAKE', label: t.studentPortal.requestRetake },
                      { value: 'OBJECTIVE_GRADE_REVIEW', label: t.studentPortal.requestReview },
                      { value: 'SEMESTER_SUSPENSION', label: t.studentPortal.requestSuspension },
                      {
                        value: 'COURSE_WITHDRAWAL',
                        label: isAr ? 'طلب سحب / إسقاط مقرر دراسي' : 'Course Withdrawal Request',
                      },
                    ]}
                  />
                  <input
                    type="text"
                    required
                    value={requestDetails}
                    onChange={(e) => setRequestDetails(e.target.value)}
                    aria-label={
                      isAr
                        ? 'تفاصيل المقرر أو المبررات اللائحية للطلب'
                        : 'Course code or statutory justification for request'
                    }
                    placeholder={
                      isAr
                        ? 'اذكر المقرر أو المبررات اللائحية للطلب...'
                        : 'Specify course code or statutory justification...'
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {t.studentPortal.submitRequestBtn}
                  </button>
                </form>
              </PermissionGate>
            </div>

          {/* Submitted E-Requests & Staff Approval Queue */}
          <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr ? 'سجل ومتابعة الطلبات الإلكترونية' : 'Electronic Requests Tracking & Queue'}
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isAr
                      ? 'متابعة حالة طلبات الإعادة، المراجعة الموضوعية، وإيقاف القيد'
                      : 'Track and process retake, objective review, and semester suspension petitions'}
                  </p>
                </div>
                {actor.activeRole !== RoleCode.GRADUATE_STUDENT && (
                  <button
                    type="button"
                    onClick={() => setShowAllRequests((v) => !v)}
                    className="no-print rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    {showAllRequests
                      ? isAr
                        ? 'عرض طلبات هذا الطالب فقط'
                        : 'Show Selected Student Only'
                      : isAr
                        ? `عرض كافة الطلبات (${requests.length})`
                        : `Show All University Requests (${requests.length})`}
                  </button>
                )}
              </div>

              <div className="no-print grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div className="relative">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={requestSearch}
                    onChange={(e) => setRequestSearch(e.target.value)}
                    aria-label={isAr ? 'ابحث في تفاصيل الطلب أو الطالب' : 'Search request details or student'}
                    placeholder={
                      isAr ? 'ابحث في تفاصيل الطلب أو الطالب...' : 'Search request details or student...'
                    }
                    className="w-full rounded-lg border border-slate-300 ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {requestSearch && (
                    <button
                      type="button"
                      onClick={() => setRequestSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-2 end-2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <SearchableSelect
                  value={requestTypeFilter}
                  onChange={setRequestTypeFilter}
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب نوع الطلب' : 'Filter by request type'}
                  options={[
                    { value: 'ALL', label: isAr ? 'كل أنواع الطلبات' : 'All Request Types' },
                    { value: 'COURSE_RETAKE', label: t.studentPortal.requestRetake },
                    { value: 'OBJECTIVE_GRADE_REVIEW', label: t.studentPortal.requestReview },
                    { value: 'SEMESTER_SUSPENSION', label: t.studentPortal.requestSuspension },
                    {
                      value: 'COURSE_WITHDRAWAL',
                      label: isAr ? 'سحب مقرر دراسي' : 'Course Withdrawal',
                    },
                  ]}
                />

                <SearchableSelect
                  value={requestStatusFilter}
                  onChange={setRequestStatusFilter}
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب حالة الطلب' : 'Filter by request status'}
                  options={[
                    { value: 'ALL', label: isAr ? 'كل الحالات' : 'All Statuses' },
                    { value: 'PENDING', label: isAr ? 'قيد المراجعة' : 'Pending' },
                    { value: 'APPROVED', label: isAr ? 'معتمد' : 'Approved' },
                    { value: 'REJECTED', label: isAr ? 'مرفوض' : 'Rejected' },
                  ]}
                />
              </div>
            </div>

            {(() => {
              const rq = requestSearch.trim().toLowerCase();
              const visibleRequests = (
                showAllRequests
                  ? requests
                  : requests.filter((r) => r.studentId === studentDetail.id)
              ).filter((r) => {
                if (requestStatusFilter !== 'ALL' && r.status !== requestStatusFilter) return false;
                if (
                  requestTypeFilter !== 'ALL' &&
                  !(
                    r.requestType === requestTypeFilter ||
                    (requestTypeFilter === 'OBJECTIVE_GRADE_REVIEW' && r.requestType === 'OBJECTIVE_REVIEW')
                  )
                )
                  return false;
                if (!rq) return true;
                return (
                  r.details.toLowerCase().includes(rq) ||
                  r.studentNameAr.toLowerCase().includes(rq) ||
                  r.studentNameEn.toLowerCase().includes(rq) ||
                  r.registrationNo.toLowerCase().includes(rq)
                );
              });

              const requestTypeLabel = (rt: StudentRequestItem['requestType']) => {
                if (rt === 'COURSE_RETAKE') return t.studentPortal.requestRetake;
                if (rt === 'OBJECTIVE_REVIEW' || rt === 'OBJECTIVE_GRADE_REVIEW')
                  return t.studentPortal.requestReview;
                if (rt === 'COURSE_WITHDRAWAL')
                  return isAr ? 'طلب سحب مقرر دراسي' : 'Course Withdrawal';
                if (rt === 'THESIS_EXTENSION')
                  return isAr ? 'طلب تمديد أطروحة' : 'Thesis Extension';
                return t.studentPortal.requestSuspension;
              };

              return visibleRequests.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  {isAr ? 'لا توجد طلبات إلكترونية مسجلة.' : 'No electronic requests submitted yet.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="print-table w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                        {showAllRequests && (
                          <th scope="col" className="py-2.5 px-4 text-start">{t.overview.studentName}</th>
                        )}
                        <th scope="col" className="py-2.5 px-4 text-start">
                          {isAr ? 'نوع الطلب' : 'Request Type'}
                        </th>
                        <th scope="col" className="py-2.5 px-4 text-start">
                          {isAr ? 'التفاصيل والمبررات' : 'Details'}
                        </th>
                        <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                        <th scope="col" className="py-2.5 px-4 text-start font-mono">
                          {isAr ? 'التاريخ' : 'Submitted'}
                        </th>
                        <th scope="col" className="no-print py-2.5 px-4 text-start">{isAr ? 'البت' : 'Resolution'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {visibleRequests.map((reqItem) => (
                        <tr key={reqItem.id} className="hover:bg-slate-50/70">
                          {showAllRequests && (
                            <td className="py-2.5 px-4">
                              <div className="font-medium text-slate-900">
                                {isAr ? reqItem.studentNameAr : reqItem.studentNameEn}
                              </div>
                              <div className="font-mono text-[11px] text-slate-500">
                                {reqItem.registrationNo}
                              </div>
                            </td>
                          )}
                          <td className="py-2.5 px-4 font-medium text-slate-900">
                            {requestTypeLabel(reqItem.requestType)}
                          </td>
                          <td className="py-2.5 px-4 text-slate-700">{reqItem.details}</td>
                          <td className="py-2.5 px-4">
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                reqItem.status === 'APPROVED'
                                  ? 'text-emerald-800'
                                  : reqItem.status === 'REJECTED'
                                    ? 'text-red-700'
                                    : 'text-amber-700'
                              }`}
                            >
                              {reqItem.status === 'APPROVED' ? (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              ) : reqItem.status === 'REJECTED' ? (
                                <XCircle className="w-3.5 h-3.5" />
                              ) : (
                                <Clock className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {reqItem.status === 'APPROVED'
                                  ? isAr
                                    ? 'معتمد'
                                    : 'Approved'
                                  : reqItem.status === 'REJECTED'
                                    ? isAr
                                      ? 'مرفوض'
                                      : 'Rejected'
                                    : isAr
                                      ? 'قيد المراجعة'
                                      : 'Pending'}
                              </span>
                            </span>
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                            {reqItem.createdAt}
                          </td>
                          <td className="no-print py-2.5 px-4">
                            {reqItem.status === 'PENDING' ? (
                              <PermissionGate
                                allowedRoles={[
                                  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                                  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                                  RoleCode.HEAD_OF_DEPARTMENT,
                                  RoleCode.GRAD_REGISTRAR,
                                ]}
                                requiredPermission="STUDENT_REQUEST_RESOLVE"
                              >
                                <div className="flex flex-wrap items-center gap-1.5">
                                  {(reqItem.requestType === 'SEMESTER_SUSPENSION' ||
                                    reqItem.requestType === 'COURSE_WITHDRAWAL') && (
                                    <button
                                      type="button"
                                      onClick={() => handleResolveRequest(reqItem.id, 'APPROVED', true)}
                                      className="rounded border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                                    >
                                      {isAr ? 'اعتماد وتنفيذ آلي' : 'Approve & Execute'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleResolveRequest(reqItem.id, 'APPROVED', false)}
                                    className="rounded border border-emerald-700 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                                  >
                                    {isAr ? 'موافقة' : 'Approve'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleResolveRequest(reqItem.id, 'REJECTED', false)}
                                    className="rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                                  >
                                    {isAr ? 'رفض' : 'Reject'}
                                  </button>
                                </div>
                              </PermissionGate>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              );
            })()}
          </div>

          <DocumentReissuePanel
            mode="student"
            students={students}
            selectedStudentId={studentDetail.id}
            onDataChanged={() => {
              loadSummary();
              onDataChanged();
            }}
          />
          </div>

          {/* TAB 4: Built-in Official Notifications Inbox */}
          <div className={portalTab === 'inbox' ? 'space-y-6' : 'hidden'}>
          <div className="print-card print-avoid-break rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <BellRing className="w-4 h-4 text-emerald-800 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr
                      ? 'صندوق الإشعارات والإنذارات الأكاديمية الرسمي'
                      : 'Official Academic Notifications Inbox'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'تنبيهات آلية عبر البريد وداخل المنظومة عند تجاوز الغياب 15%، إضافةً لإشعارات الحرمان والمناقشة'
                      : 'Automated brief email & in-app alerts when absence exceeds 15%, plus barring & defense notices'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <span className="text-xs font-mono tabular-nums text-slate-600">
                  {formatNumberEn(notifications.length)} {isAr ? 'إشعار' : 'notices'}
                  {unreadCount > 0 && (
                    <>
                      <span className="mx-1.5 text-slate-300">·</span>
                      <span className="font-semibold text-amber-800">
                        {formatNumberEn(unreadCount)} {isAr ? 'غير مقروء' : 'unread'}
                      </span>
                    </>
                  )}
                </span>
                {canMarkNotificationsRead && unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={notifUpdating}
                    onClick={handleMarkAllNotificationsRead}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Check className="w-3 h-3" />
                    <span>{isAr ? 'تعليم الكل كمقروء' : 'Mark all read'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="no-print border-b border-slate-200 px-5 py-2.5 bg-white flex flex-wrap items-center justify-between gap-3 text-xs">
              <div role="group" aria-label={isAr ? 'تصفية الإشعارات' : 'Filter notifications'} className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                    { id: 'UNREAD', ar: 'غير المقروءة', en: 'Unread' },
                    { id: 'ATTENDANCE', ar: 'تنبيهات الغياب (>15%)', en: 'Absence Alerts (>15%)' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    aria-pressed={notifFilter === tab.id}
                    onClick={() => setNotifFilter(tab.id)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                      notifFilter === tab.id
                        ? 'bg-slate-900 text-white'
                        : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {isAr ? tab.ar : tab.en}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
                <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    disabled={!canManageNotificationPrefs || notifUpdating}
                    checked={notifPreferences.emailEnabled}
                    onChange={() => handleToggleNotificationPreference('emailEnabled')}
                    className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  <Mail aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                  <span>
                    {isAr ? 'تنبيه البريد الإلكتروني' : 'Email Alerts'}
                    {!smtpConfigured && (
                      <span className="text-slate-500">
                        {' '}
                        ({isAr ? 'معاينة مدمجة' : 'Inbox mirror'})
                      </span>
                    )}
                  </span>
                </label>
                <span className="text-slate-300">·</span>
                <label className="inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    disabled={!canManageNotificationPrefs || notifUpdating}
                    checked={notifPreferences.inAppEnabled}
                    onChange={() => handleToggleNotificationPreference('inAppEnabled')}
                    className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  <BellRing className="w-3.5 h-3.5 text-slate-500" />
                  <span>{isAr ? 'تنبيه داخل البوابة' : 'In-App Alerts'}</span>
                </label>
              </div>
            </div>

            {filteredNotifications.length === 0 ? (
              <div className="py-8 text-center text-xs text-slate-500">
                {notifications.length === 0
                  ? isAr
                    ? 'لا توجد إشعارات أكاديمية صادرة لهذا الملف حتى الآن.'
                    : 'No official academic notifications issued for this record yet.'
                  : isAr
                    ? 'لا توجد إشعارات مطابقة للتصفية الحالية.'
                    : 'No notifications match the active filter.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {filteredNotifications.map((n) => {
                  const isUnread = !n.readAt;
                  const isAttendanceEvent =
                    n.eventType === 'ATTENDANCE_WARNING' || n.eventType === 'ATTENDANCE_BARRED';
                  const isOverloadEvent = n.eventType === 'ACADEMIC_LOAD_OVERLOAD';
                  const isTransferEvent = n.eventType === 'TRANSFER_EQUIVALENCY_DECISION';
                  const isAdvisingEvent = n.eventType === 'ACADEMIC_ADVISING';
                  const channelLabel =
                    n.provider === 'callmebot_free'
                      ? isAr
                        ? 'بوابة الطالب + واتساب'
                        : 'Portal Inbox + WhatsApp'
                      : n.provider === 'smtp_and_inbox'
                        ? isAr
                          ? 'بريد إلكتروني + تنبيه البوابة'
                          : 'Email Sent + In-App Alert'
                        : n.channel === 'EMAIL_AND_IN_APP'
                          ? isAr
                            ? 'تنبيه البوابة + نسخة بريدية'
                            : 'In-App Alert + Email Notice'
                          : isAr
                            ? 'تنبيه داخل البوابة'
                            : 'In-App Alert';

                  return (
                    <div
                      key={n.id}
                      className={`print-notice-item px-5 py-3.5 space-y-1.5 ${
                        isAdvisingEvent
                          ? isUnread
                            ? 'bg-emerald-50/60'
                            : 'bg-emerald-50/25'
                          : isUnread
                            ? 'bg-amber-50/45'
                            : 'bg-white'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                          {(isAttendanceEvent || isOverloadEvent) && (
                            <AlertTriangle
                              className={`w-3.5 h-3.5 shrink-0 ${
                                n.eventType === 'ATTENDANCE_BARRED' || isOverloadEvent
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            />
                          )}
                          {isTransferEvent && (
                            <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-emerald-800" />
                          )}
                          {isAdvisingEvent && (
                            <Compass className="w-3.5 h-3.5 shrink-0 text-emerald-800" />
                          )}
                          <span className={isAdvisingEvent ? 'font-semibold text-emerald-900' : 'font-mono font-semibold text-slate-900'}>
                            {isAdvisingEvent
                              ? isAr
                                ? 'توجيه وإرشاد أكاديمي'
                                : 'Academic Advising Guidance'
                              : n.eventType}
                          </span>
                          <span className="text-slate-500" aria-hidden="true">·</span>
                          <span className="text-emerald-800 font-medium">{channelLabel}</span>
                          {n.recipientEmailMasked && n.recipientEmailMasked !== 'PORTAL_INBOX' && (
                            <>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="font-mono text-[11px] text-slate-600">
                                {n.recipientEmailMasked}
                              </span>
                            </>
                          )}
                          {typeof n.absencePercentage === 'number' && (
                            <>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums font-semibold text-amber-800">
                                {formatNumberEn(n.absencePercentage, {
                                  minimumFractionDigits: 1,
                                  maximumFractionDigits: 1,
                                })}%
                              </span>
                            </>
                          )}
                          {isUnread && (
                            <>
                              <span className="text-slate-500" aria-hidden="true">·</span>
                              <span className="text-[11px] font-semibold text-amber-800">
                                {isAr ? 'جديد' : 'Unread'}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 shrink-0">
                          <span className="font-mono text-[11px] tabular-nums text-slate-500">
                            {formatDateEn(n.createdAt)}
                          </span>
                          {isUnread && canMarkNotificationsRead && (
                            <button
                              type="button"
                              disabled={notifUpdating}
                              onClick={() => handleMarkNotificationRead(n.id)}
                              className="no-print rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              {isAr ? 'تمت القراءة' : 'Mark read'}
                            </button>
                          )}
                        </div>
                      </div>
                      {n.subject && (
                        <div className="text-xs font-semibold text-slate-900">{n.subject}</div>
                      )}
                      <p className="text-xs text-slate-700 whitespace-pre-line leading-relaxed">
                        {n.messagePreview}
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </div>
        </>
      )}
      </div>

      {/* Dedicated Printable Single Student Profile Sheet (normal document flow for @media print) */}
      {studentDetail && portalPrintActive && (
        <StudentProfilePrintSheet
          student={studentDetail}
          enrollments={enrollments}
          thesis={profileThesis}
          transitions={profileTransitions}
          requests={requests}
          notifications={notifications}
          isAr={isAr}
          visualIdentity={visualIdentity}
          actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
          actorRoleLabel={
            isAr
              ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
              : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
          }
          generatedAtIso={printGeneratedAt || new Date().toISOString()}
          includedSections={printSections}
          academicParams={publicData?.academicParams}
          previewMode={false}
        />
      )}

      {/* Print Preview Modal for Single Student Profile Report */}
      {studentDetail && (
        <PrintPreviewModal
          isOpen={printPreviewOpen}
          onClose={() => {
            setPrintPreviewOpen(false);
            setPortalPrintActive(false);
          }}
          onPrint={() => {
            setPortalPrintActive(true);
            window.requestAnimationFrame(() => {
              window.requestAnimationFrame(() => {
                window.print();
              });
            });
          }}
          title={
            isAr
              ? `معاينة طباعة ملف الطالب — ${studentDetail.fullNameAr}`
              : `Print Preview — ${studentDetail.fullNameEn}`
          }
          subtitle={
            isAr
              ? `رقم القيد: ${studentDetail.registrationNo} · ${studentDetail.programNameAr}`
              : `Reg. No: ${studentDetail.registrationNo} · ${studentDetail.programNameEn}`
          }
          isAr={isAr}
          sections={profileSectionOptions}
          includedSections={printSections}
          onToggleSection={(id) =>
            setPrintSections((prev) => ({
              ...prev,
              [id as StudentProfileSectionId]: prev[id as StudentProfileSectionId] === false,
            }))
          }
          onSelectAll={() =>
            setPrintSections({
              letterhead: true,
              identity: true,
              kpis: true,
              coreCourses: true,
              remedialCourses: true,
              thesis: true,
              transitions: true,
              requests: true,
              notifications: true,
              signoff: true,
              pageNumbers: true,
            })
          }
          onResetDefault={() => setPrintSections(DEFAULT_STUDENT_PROFILE_SECTIONS)}
          pageSummaryText={studentDetail.registrationNo}
        >
          <StudentProfilePrintSheet
            student={studentDetail}
            enrollments={enrollments}
            thesis={profileThesis}
            transitions={profileTransitions}
            requests={requests}
            notifications={notifications}
            isAr={isAr}
            visualIdentity={visualIdentity}
            actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
            actorRoleLabel={
              isAr
                ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
            }
            generatedAtIso={printGeneratedAt || new Date().toISOString()}
            includedSections={printSections}
            academicParams={publicData?.academicParams}
            previewMode={true}
          />
        </PrintPreviewModal>
      )}

      {/* Printable Signed Physical Student Credential Card (active during window.print()) */}
      {qrPrintActive && studentQrCredential && (
        <div className="print-only-sheet p-8 max-w-2xl mx-auto text-slate-900 space-y-5">
          <div className="relative overflow-hidden border-2 border-slate-900 rounded-xl p-6 space-y-4">
            <DynamicPrintWatermark
              identity={visualIdentity}
              status="OFFICIAL"
              serialNo={studentQrCredential.serialNo}
              referenceNo={studentQrCredential.student.registrationNo}
              verificationHash={studentQrCredential.hash}
              issuedAt={studentQrCredential.issuedAt}
              isAr={isAr}
              fixedInPrint={false}
              compact={true}
            />
            <div className="flex items-center justify-between border-b-2 border-slate-900 pb-3">
              <div className="flex items-center gap-3">
                <BrandMark identity={visualIdentity} size={46} doubleSealRing />
                <div>
                  <div className="text-sm font-bold">{visualIdentity.institutionNameAr}</div>
                  <div className="text-xs text-slate-600">{visualIdentity.institutionNameEn}</div>
                  <div className="text-[11px] text-slate-700">
                    {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                  </div>
                </div>
              </div>
              <div className="text-end text-xs font-mono">
                <div className="font-bold">{studentQrCredential.serialNo}</div>
                <div className="text-[10px] text-slate-600">{studentQrCredential.algorithm}</div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-6">
              <div className="space-y-2 text-xs flex-1">
                <div>
                  <div className="text-[10px] text-slate-500">
                    {isAr ? 'اسم الطالب' : 'Student Name'}
                  </div>
                  <div className="text-base font-bold">
                    {isAr
                      ? studentQrCredential.student.fullNameAr
                      : studentQrCredential.student.fullNameEn}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      {isAr ? 'رقم القيد' : 'Registration No.'}
                    </span>
                    <span className="font-mono font-semibold">
                      {studentQrCredential.student.registrationNo}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      {isAr ? 'الحالة' : 'Standing'}
                    </span>
                    <span className="font-semibold">
                      {isAr
                        ? LIFECYCLE_LABELS[studentQrCredential.student.currentState]?.ar
                        : LIFECYCLE_LABELS[studentQrCredential.student.currentState]?.en}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      {isAr ? 'البرنامج' : 'Program'}
                    </span>
                    <span>
                      {isAr
                        ? studentQrCredential.student.programNameAr
                        : studentQrCredential.student.programNameEn}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500 block text-[10px]">
                      {isAr ? 'صالح حتى' : 'Valid Until'}
                    </span>
                    <span className="font-mono">
                      {formatDateEn(studentQrCredential.expiresAt, isAr)}
                    </span>
                  </div>
                </div>
              </div>

              {studentQrCredential.qrDataUrl.startsWith('data:image/png;base64,') && (
                <img
                  src={studentQrCredential.qrDataUrl}
                  alt={studentQrCredential.serialNo}
                  className="w-36 h-36 border border-slate-300 p-1.5 bg-white shrink-0"
                />
              )}
            </div>

            <div className="border-t border-slate-300 pt-2 text-[10px] font-mono text-slate-600 flex justify-between gap-4">
              <span>SHA-256: {studentQrCredential.hash.slice(0, 32)}…</span>
              <span>
                {isAr ? 'الإصدار: ' : 'Issued: '}
                {formatDateEn(studentQrCredential.issuedAt, isAr)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Signed Student Profile QR Modal */}
      <StudentQrCredentialModal
        isOpen={studentQrModalOpen}
        credential={studentQrCredential}
        visualIdentity={visualIdentity}
        isAr={isAr}
        regenerating={studentQrLoading}
        onClose={() => setStudentQrModalOpen(false)}
        onRegenerate={handleGenerateStudentQr}
        onPrintCard={() => {
          setQrPrintActive(true);
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => {
              window.print();
            });
          });
        }}
      />

      {excuseModalOpen && studentDetail && (
        <SubmitExcuseModal
          studentId={studentDetail.id}
          onClose={() => setExcuseModalOpen(false)}
          onSubmitted={(result) => {
            setExcuseModalOpen(false);
            setAttendanceRefreshTrigger((prev) => prev + 1);
            setFeedback({
              type: 'ok',
              text: isAr
                ? `تم رفع الشهادة الرقمية وتقديم العذر (${formatNumberEn(result.affectedCount)} جلسات للفترة ${result.startDate} – ${result.endDate}) — تم وضع علامة في منظومة الحضور الذكي لإعادة احتساب الغياب.`
                : `Digital certificate uploaded & excuse submitted (${formatNumberEn(result.affectedCount)} session(s) for ${result.startDate} – ${result.endDate}) — Smart Attendance has been flagged to recalculate absence status.`,
            });
            loadSummary();
            onDataChanged();
          }}
        />
      )}

      {studentDetail && (
        <StudentQrScannerOverlay
          isOpen={qrScannerOverlayOpen}
          studentId={studentDetail.id}
          openSessions={openAttendanceSessions}
          onClose={() => setQrScannerOverlayOpen(false)}
          onCheckedIn={(result: QrOverlayCheckInSuccess) => {
            setAttendanceRefreshTrigger((prev) => prev + 1);
            setFeedback({
              type: 'ok',
              text: isAr
                ? `تم تسجيل حضورك اللاتلامسي بالكاميرا بنجاح (${result.courseCode || ''} · ${result.sectionCode || ''}) وبانتظار تأكيد أستاذ المقرر.`
                : `Contactless camera QR check-in recorded (${result.courseCode || ''} · ${result.sectionCode || ''}) — pending instructor verification.`,
            });
            loadSummary();
            onDataChanged();
          }}
        />
      )}
      {editModalOpen && studentDetail && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-student-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !savingStudentEdit) setEditModalOpen(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingStudentEdit) setEditModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleSaveStudentEdit}
            className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[92vh] pb-safe"
          >
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 flex items-center justify-between gap-3">
              <div>
                <h3 id="edit-student-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr ? 'تعديل بيانات الطالب أو نقل البرنامج الأكاديمي' : 'Edit Student Profile & Program Transfer'}
                </h3>
                <p className="text-[11px] text-slate-600 font-mono mt-0.5">{studentDetail.registrationNo}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="text-slate-500 hover:text-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 overflow-y-auto text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-stu-name-ar" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم الكامل (عربي)' : 'Full Name (Arabic)'}
                  </label>
                  <input
                    id="edit-stu-name-ar"
                    type="text"
                    required
                    value={editForm.fullNameAr}
                    onChange={(e) => setEditForm((f) => ({ ...f, fullNameAr: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-name-en" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم الكامل (إنجليزي)' : 'Full Name (English)'}
                  </label>
                  <input
                    id="edit-stu-name-en"
                    type="text"
                    required
                    dir="ltr"
                    value={editForm.fullNameEn}
                    onChange={(e) => setEditForm((f) => ({ ...f, fullNameEn: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-email" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'البريد الإلكتروني' : 'Email'}
                  </label>
                  <input
                    id="edit-stu-email"
                    type="email"
                    required
                    dir="ltr"
                    value={editForm.email}
                    onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-natid" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الرقم الوطني' : 'National ID'}
                  </label>
                  <input
                    id="edit-stu-natid"
                    type="text"
                    required
                    dir="ltr"
                    value={editForm.nationalId}
                    onChange={(e) => setEditForm((f) => ({ ...f, nationalId: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-phone" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم الهاتف' : 'Phone Number'}
                  </label>
                  <input
                    id="edit-stu-phone"
                    type="tel"
                    dir="ltr"
                    value={editForm.phoneNumber}
                    onChange={(e) => setEditForm((f) => ({ ...f, phoneNumber: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-regno" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم القيد' : 'Registration No.'}
                  </label>
                  <input
                    id="edit-stu-regno"
                    type="text"
                    required
                    dir="ltr"
                    value={editForm.registrationNo}
                    onChange={(e) => setEditForm((f) => ({ ...f, registrationNo: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-term" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'فصل الالتحاق' : 'Enrolled Term'}
                  </label>
                  <input
                    id="edit-stu-term"
                    type="text"
                    value={editForm.enrolledTerm}
                    onChange={(e) => setEditForm((f) => ({ ...f, enrolledTerm: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="edit-stu-decree" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم القرار / المرجع الإداري' : 'Administrative / Transfer Ref'}
                  </label>
                  <input
                    id="edit-stu-decree"
                    type="text"
                    value={editForm.decreeRef}
                    onChange={(e) => setEditForm((f) => ({ ...f, decreeRef: e.target.value }))}
                    placeholder={isAr ? 'مثال: DEC-2026-TRANSFER' : 'e.g. DEC-2026-TRANSFER'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
              </div>
              <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-700">
                <Lock className="w-3.5 h-3.5 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
                <p className="leading-relaxed font-medium">{t.studentPortal.gpaIntegrityNotice}</p>
              </div>
              {programsList.length > 0 && (
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'البرنامج الأكاديمي (نقل قيد الطالب بين البرامج)' : 'Academic Program (Transfer Track)'}
                  </label>
                  <SearchableSelect
                    value={editForm.programId}
                    onChange={(val) => setEditForm((f) => ({ ...f, programId: val }))}
                    ariaLabel={isAr ? 'البرنامج الأكاديمي' : 'Academic Program'}
                    options={programsList.map((p) => ({
                      value: p.id,
                      code: p.code,
                      label: isAr ? p.nameAr : p.nameEn,
                      sublabel: isAr ? p.departmentNameAr : p.departmentNameEn,
                    }))}
                  />
                  {editForm.programId !== studentDetail.programId && (
                    <p className="mt-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                      {isAr
                        ? 'تنبيه نقل البرنامج: سيتم توثيق النقل كـ TRANSFER_STUDENT_PROGRAM وتحديث الخطة المطلوبة حسب البرنامج المستهدف.'
                        : 'Program transfer note: this change logs TRANSFER_STUDENT_PROGRAM and binds graduation plan rules to the new program.'}
                    </p>
                  )}
                </div>
              )}
            </div>
            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={savingStudentEdit}
                onClick={() => setEditModalOpen(false)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingStudentEdit}
                className="btn-brand px-4 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                {savingStudentEdit
                  ? isAr
                    ? 'جاري الحفظ...'
                    : 'Saving...'
                  : isAr
                    ? 'حفظ التعديلات'
                    : 'Save Profile'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
