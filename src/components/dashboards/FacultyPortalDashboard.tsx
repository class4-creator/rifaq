import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Award,
  BookCheck,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  FileCheck2,
  History,
  QrCode,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { UI_TEXT } from '../../i18n/translations';
import {
  AttendanceCourseSummary,
  CourseRecord,
  CourseScheduleItem,
  GradeRow,
  GradeStatus,
  RoleCode,
  ScheduleDayOfWeek,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { getEffectiveRoleCode } from '../../utils/rbac';
import { AttendanceConsole } from '../attendance/AttendanceConsole';
import { FacultyAcademicHistoryView } from './FacultyAcademicHistoryView';
import { GradeApprovalConsole } from './GradeApprovalConsole';

export type FacultyPortalSubTab = 'courses' | 'grades' | 'attendance' | 'history';

interface FacultyPortalDashboardProps {
  onDataChanged: () => void;
  onOpenStudentProfile?: (studentId: string) => void;
  onOpenFacultyReports?: () => void;
  canOpenFacultyReports?: boolean;
  focusTarget?: {
    nonce: number;
    subTab?: FacultyPortalSubTab;
    courseId?: string;
    studentId?: string;
    attendanceSubView?: 'sessions' | 'excuses';
  };
}

interface EnrichedFacultyCourse {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  isRemedial: boolean;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  instructorUserId: string | null;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  enrolledCount: number;
  sections: string[];
  schedules: CourseScheduleItem[];
  openSessionId: string | null;
  openSessionsCount: number;
  finalizedSessionsCount: number;
  pendingExcusesCount: number;
  gradeCounts: {
    total: number;
    draft: number;
    submitted: number;
    deptApproved: number;
    locked: number;
    review: number;
    barred: number;
  };
}

const DAY_LABELS: Record<ScheduleDayOfWeek, { ar: string; en: string }> = {
  SAT: { ar: 'السبت', en: 'Sat' },
  SUN: { ar: 'الأحد', en: 'Sun' },
  MON: { ar: 'الاثنين', en: 'Mon' },
  TUE: { ar: 'الثلاثاء', en: 'Tue' },
  WED: { ar: 'الأربعاء', en: 'Wed' },
  THU: { ar: 'الخميس', en: 'Thu' },
};

export const FacultyPortalDashboard: React.FC<FacultyPortalDashboardProps> = ({
  onDataChanged,
  onOpenStudentProfile,
  onOpenFacultyReports,
  canOpenFacultyReports = false,
  focusTarget,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];
  const fp = t.facultyPortal;

  const effRole = getEffectiveRoleCode(actor);
  const isPureInstructor = effRole === RoleCode.COURSE_INSTRUCTOR;

  const [subTab, setSubTab] = useState<FacultyPortalSubTab>(() => focusTarget?.subTab || 'courses');
  const [focusedCourseId, setFocusedCourseId] = useState<string>(() => focusTarget?.courseId || '');
  const [gradeFocus, setGradeFocus] = useState<{ nonce: number; courseId?: string } | undefined>(() =>
    focusTarget?.subTab === 'grades' && focusTarget.courseId
      ? { nonce: focusTarget.nonce, courseId: focusTarget.courseId }
      : undefined
  );
  const [attendanceFocus, setAttendanceFocus] = useState<
    { nonce: number; courseId?: string; subView?: 'sessions' | 'excuses' } | undefined
  >(() =>
    focusTarget?.subTab === 'attendance'
      ? {
          nonce: focusTarget.nonce,
          courseId: focusTarget.courseId,
          subView: focusTarget.attendanceSubView || 'sessions',
        }
      : undefined
  );
  const [historyFocus, setHistoryFocus] = useState<
    { nonce: number; courseId?: string; studentId?: string } | undefined
  >(() =>
    focusTarget?.subTab === 'history'
      ? {
          nonce: focusTarget.nonce,
          courseId: focusTarget.courseId,
          studentId: focusTarget.studentId,
        }
      : undefined
  );

  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [attendanceCourses, setAttendanceCourses] = useState<AttendanceCourseSummary[]>([]);
  const [grades, setGrades] = useState<GradeRow[]>([]);
  const [schedules, setSchedules] = useState<CourseScheduleItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [scopeMode, setScopeMode] = useState<'mine' | 'scoped'>('mine');
  const [termFilter, setTermFilter] = useState<string>('ALL');

  const loadFacultyWorkspace = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    setErrorMessage(null);
    try {
      const [coursesRes, attRes, gradesRes, schedRes] = await Promise.all([
        apiFetch<{ courses: CourseRecord[] }>('/api/v1/grad-studies/courses'),
        apiFetch<{ courses: AttendanceCourseSummary[] }>(
          '/api/v1/grad-studies/attendance/courses'
        ),
        apiFetch<{ grades: GradeRow[] }>('/api/v1/grad-studies/grades'),
        apiFetch<{ schedules: CourseScheduleItem[] }>('/api/v1/grad-studies/course-schedules'),
      ]);

      if (coursesRes.ok) {
        setCourses(coursesRes.data.courses ?? []);
      } else {
        setErrorMessage(coursesRes.errorMessage || (isAr ? 'تعذر تحميل المقررات' : 'Failed to load courses'));
      }
      if (attRes.ok) {
        setAttendanceCourses(attRes.data.courses ?? []);
      }
      if (gradesRes.ok) {
        setGrades(gradesRes.data.grades ?? []);
      }
      if (schedRes.ok) {
        setSchedules(schedRes.data.schedules ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, [actor, apiFetch, isAr]);

  useEffect(() => {
    void loadFacultyWorkspace();
  }, [loadFacultyWorkspace]);

  useEffect(() => {
    if (!focusTarget) return;
    if (focusTarget.courseId !== undefined) {
      setFocusedCourseId(focusTarget.courseId);
    }
    if (focusTarget.subTab) {
      setSubTab(focusTarget.subTab);
      if (focusTarget.subTab === 'grades') {
        setGradeFocus({ nonce: focusTarget.nonce, courseId: focusTarget.courseId });
      } else if (focusTarget.subTab === 'attendance') {
        setAttendanceFocus({
          nonce: focusTarget.nonce,
          courseId: focusTarget.courseId,
          subView: focusTarget.attendanceSubView || 'sessions',
        });
      } else if (focusTarget.subTab === 'history') {
        setHistoryFocus({
          nonce: focusTarget.nonce,
          courseId: focusTarget.courseId,
          studentId: focusTarget.studentId,
        });
      }
    }
  }, [focusTarget]);

  const attCourseMap = useMemo(() => {
    const map = new Map<string, AttendanceCourseSummary>();
    for (const ac of attendanceCourses) {
      map.set(ac.id, ac);
    }
    return map;
  }, [attendanceCourses]);

  const myDirectlyAssignedCount = useMemo(() => {
    if (!actor) return 0;
    return courses.filter((c) => c.instructorUserId === actor.userId).length;
  }, [actor, courses]);

  // If a department head / dean / admin opens Faculty Portal and doesn't personally teach any course,
  // automatically switch scopeMode to 'scoped' so they immediately see their scoped faculty courses.
  useEffect(() => {
    if (!loading && !isPureInstructor && myDirectlyAssignedCount === 0 && scopeMode === 'mine') {
      setScopeMode('scoped');
    }
  }, [isPureInstructor, loading, myDirectlyAssignedCount, scopeMode]);

  const enrichedCourses = useMemo<EnrichedFacultyCourse[]>(() => {
    const gradeMap = new Map<string, GradeRow[]>();
    for (const g of grades) {
      const list = gradeMap.get(g.courseId) ?? [];
      list.push(g);
      gradeMap.set(g.courseId, list);
    }

    const schedMap = new Map<string, CourseScheduleItem[]>();
    for (const sc of schedules) {
      if (termFilter !== 'ALL' && sc.termCode !== termFilter) continue;
      const list = schedMap.get(sc.courseId) ?? [];
      list.push(sc);
      schedMap.set(sc.courseId, list);
    }

    // Build unified course catalog inside actor scope
    const scopedIdSet = new Set<string>();
    for (const ac of attendanceCourses) scopedIdSet.add(ac.id);
    for (const g of grades) scopedIdSet.add(g.courseId);
    for (const sc of schedules) scopedIdSet.add(sc.courseId);

    const candidateCourses = courses.filter((c) => {
      if (isPureInstructor || scopeMode === 'mine') {
        return c.instructorUserId === actor?.userId;
      }
      return c.instructorUserId === actor?.userId || scopedIdSet.has(c.id);
    });

    return candidateCourses
      .map((c) => {
        const att = attCourseMap.get(c.id);
        const cGrades = (gradeMap.get(c.id) ?? []).filter(
          (g) => termFilter === 'ALL' || g.termCode === termFilter
        );
        const cSched = schedMap.get(c.id) ?? [];

        const sectionSet = new Set<string>(att?.sections ?? []);
        for (const sc of cSched) {
          if (sc.sectionCode) sectionSet.add(sc.sectionCode);
        }

        let draft = 0;
        let submitted = 0;
        let deptApproved = 0;
        let locked = 0;
        let review = 0;
        let barred = 0;
        for (const r of cGrades) {
          if (r.status === GradeStatus.DRAFT) draft += 1;
          else if (r.status === GradeStatus.SUBMITTED_BY_INSTRUCTOR) submitted += 1;
          else if (r.status === GradeStatus.APPROVED_BY_DEPT) deptApproved += 1;
          else if (r.status === GradeStatus.LOCKED_BY_COLLEGE) locked += 1;
          else if (r.status === GradeStatus.UNDER_OBJECTIVE_REVIEW) review += 1;
          if (r.isBarredFromExam) barred += 1;
        }

        return {
          id: c.id,
          code: c.code,
          titleAr: c.titleAr,
          titleEn: c.titleEn,
          credits: c.credits,
          isRemedial: c.isRemedial,
          departmentId: c.departmentId,
          departmentNameAr: c.departmentNameAr,
          departmentNameEn: c.departmentNameEn,
          instructorUserId: c.instructorUserId,
          instructorNameAr: c.instructorNameAr,
          instructorNameEn: c.instructorNameEn,
          enrolledCount: att?.enrolledCount ?? c.enrolledCount,
          sections: Array.from(sectionSet).sort(),
          schedules: cSched,
          openSessionId: att?.openSessionId ?? null,
          openSessionsCount: att?.openSessionsCount ?? 0,
          finalizedSessionsCount: att?.finalizedSessionsCount ?? 0,
          pendingExcusesCount: att?.pendingExcusesCount ?? 0,
          gradeCounts: {
            total: cGrades.length,
            draft,
            submitted,
            deptApproved,
            locked,
            review,
            barred,
          },
        };
      })
      .sort((a, b) => a.code.localeCompare(b.code));
  }, [
    actor?.userId,
    attCourseMap,
    attendanceCourses,
    courses,
    grades,
    isPureInstructor,
    schedules,
    scopeMode,
    termFilter,
  ]);

  const availableTerms = useMemo(() => {
    const set = new Set<string>();
    for (const sc of schedules) set.add(sc.termCode);
    for (const g of grades) set.add(g.termCode);
    for (const ac of attendanceCourses) {
      for (const tm of ac.terms) set.add(tm);
    }
    return Array.from(set).sort();
  }, [attendanceCourses, grades, schedules]);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return enrichedCourses;
    return enrichedCourses.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        c.titleAr.toLowerCase().includes(q) ||
        c.titleEn.toLowerCase().includes(q) ||
        c.departmentNameAr.toLowerCase().includes(q) ||
        c.departmentNameEn.toLowerCase().includes(q) ||
        (c.instructorNameAr || '').toLowerCase().includes(q) ||
        (c.instructorNameEn || '').toLowerCase().includes(q)
    );
  }, [enrichedCourses, searchQuery]);

  const kpis = useMemo(() => {
    let totalCredits = 0;
    let totalEnrolled = 0;
    let totalDraftGrades = 0;
    let totalSubmittedOrLocked = 0;
    let totalPendingExcuses = 0;
    let totalBarred = 0;
    let liveSessions = 0;
    let weeklySlotCount = 0;

    for (const c of enrichedCourses) {
      totalCredits += c.credits;
      totalEnrolled += c.enrolledCount;
      totalDraftGrades += c.gradeCounts.draft;
      totalSubmittedOrLocked +=
        c.gradeCounts.submitted + c.gradeCounts.deptApproved + c.gradeCounts.locked;
      totalPendingExcuses += c.pendingExcusesCount;
      totalBarred += c.gradeCounts.barred;
      liveSessions += c.openSessionsCount;
      weeklySlotCount += c.schedules.length;
    }

    return {
      courseCount: enrichedCourses.length,
      totalCredits,
      totalEnrolled,
      totalDraftGrades,
      totalSubmittedOrLocked,
      totalPendingExcuses,
      totalBarred,
      liveSessions,
      weeklySlotCount,
    };
  }, [enrichedCourses]);

  const activeFocusedCourse = useMemo(
    () => enrichedCourses.find((c) => c.id === focusedCourseId) ?? null,
    [enrichedCourses, focusedCourseId]
  );

  const openCourseGrades = (courseId?: string) => {
    const targetId = courseId !== undefined ? courseId : focusedCourseId;
    setFocusedCourseId(targetId);
    setGradeFocus({ nonce: Date.now(), courseId: targetId || undefined });
    setSubTab('grades');
  };

  const openCourseAttendance = (
    courseId?: string,
    attSubView: 'sessions' | 'excuses' = 'sessions'
  ) => {
    const targetId =
      courseId !== undefined ? courseId : focusedCourseId || enrichedCourses[0]?.id || '';
    setFocusedCourseId(targetId);
    setAttendanceFocus({
      nonce: Date.now(),
      courseId: targetId || undefined,
      subView: attSubView,
    });
    setSubTab('attendance');
  };

  const openCourseHistory = (courseId?: string, studentId?: string) => {
    const targetId = courseId !== undefined ? courseId : focusedCourseId;
    setFocusedCourseId(targetId);
    setHistoryFocus({
      nonce: Date.now(),
      courseId: targetId || undefined,
      studentId,
    });
    setSubTab('history');
  };

  const handleEmbeddedMutation = () => {
    void loadFacultyWorkspace();
    onDataChanged();
  };

  const visibleWeeklySchedules = useMemo(() => {
    const courseIds = new Set(filteredCourses.map((c) => c.id));
    return schedules.filter(
      (sc) => courseIds.has(sc.courseId) && (termFilter === 'ALL' || sc.termCode === termFilter)
    );
  }, [filteredCourses, schedules, termFilter]);

  const BackIcon = isAr ? ArrowRight : ArrowLeft;

  return (
    <div className="space-y-6">
      {/* Page Header & Direct Sub-Workspace Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">{fp.title}</h2>
          <p className="text-xs text-slate-600 mt-1">{fp.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar max-w-full w-full sm:w-auto">
            <button
              type="button"
              onClick={() => setSubTab('courses')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'courses'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{fp.tabs.courses}</span>
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({formatNumberEn(enrichedCourses.length)})
              </span>
            </button>

            <button
              type="button"
              onClick={() => openCourseGrades(focusedCourseId || undefined)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'grades'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <BookCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{fp.tabs.grades}</span>
              {kpis.totalDraftGrades > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-amber-700">
                  ({formatNumberEn(kpis.totalDraftGrades)})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openCourseAttendance(focusedCourseId || undefined, 'sessions')}
              className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'attendance'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{fp.tabs.attendance}</span>
              {(kpis.totalPendingExcuses > 0 || kpis.liveSessions > 0) && (
                <span className="font-mono tabular-nums text-[11px] text-emerald-700">
                  ({formatNumberEn(kpis.totalPendingExcuses || kpis.liveSessions)})
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => openCourseHistory(focusedCourseId || undefined)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                subTab === 'history'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{fp.tabs.history}</span>
            </button>
          </div>

          {canOpenFacultyReports && onOpenFacultyReports && (
            <button
              type="button"
              onClick={onOpenFacultyReports}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Award className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
              <span>{fp.performanceShortcut}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => void loadFacultyWorkspace()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            <span>{fp.refresh}</span>
          </button>
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>{fp.kpiCourses}</span>
            <BookOpen className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.courseCount)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {formatNumberEn(kpis.totalCredits)} {fp.creditHoursLabel} ·{' '}
            {formatNumberEn(kpis.weeklySlotCount)} {fp.weeklySlotsLabel}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>{fp.kpiEnrolled}</span>
            <Users className="w-4 h-4 text-slate-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.totalEnrolled)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {fp.kpiEnrolledHint}
          </div>
        </div>

        <button
          type="button"
          onClick={() => openCourseGrades(focusedCourseId || undefined)}
          className="text-start rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>{fp.kpiPendingGrades}</span>
            <ClipboardCheck
              className={`w-4 h-4 shrink-0 ${
                kpis.totalDraftGrades > 0 ? 'text-amber-600' : 'text-emerald-700'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.totalDraftGrades)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {formatNumberEn(kpis.totalSubmittedOrLocked)} {fp.submittedOrLockedLabel}
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            openCourseAttendance(
              focusedCourseId || undefined,
              kpis.totalPendingExcuses > 0 ? 'excuses' : 'sessions'
            )
          }
          className="text-start rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4 hover:border-slate-300 transition-colors"
        >
          <div className="flex items-center justify-between text-[11px] sm:text-xs font-medium text-slate-500">
            <span>{fp.kpiAttendanceAlerts}</span>
            <AlertTriangle
              className={`w-4 h-4 shrink-0 ${
                kpis.totalBarred > 0 || kpis.totalPendingExcuses > 0
                  ? 'text-amber-600'
                  : 'text-slate-400'
              }`}
              aria-hidden="true"
            />
          </div>
          <div className="mt-2 text-xl sm:text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.totalPendingExcuses)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500 tabular-nums">
            {formatNumberEn(kpis.totalBarred)} {fp.barredCountLabel} ·{' '}
            {formatNumberEn(kpis.liveSessions)} {fp.liveSessionsLabel}
          </div>
        </button>
      </div>

      {errorMessage && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900">
          {errorMessage}
        </div>
      )}

      {/* Sub-Tab 1: Assigned Courses Directory & Weekly Schedule */}
      {subTab === 'courses' && (
        <div className="space-y-6">
          {/* Search & Scope Controls */}
          <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="relative w-full sm:flex-1 sm:min-w-[220px] sm:max-w-md">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={fp.searchPlaceholder}
                placeholder={fp.searchPlaceholder}
                className="w-full min-h-[42px] sm:min-h-0 rounded-lg border border-slate-300 bg-white ps-8 pe-8 py-2 sm:py-1.5 text-sm sm:text-xs placeholder:text-slate-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-1.5 inline-flex items-center justify-center w-7 h-7 sm:w-5 sm:h-5 text-slate-500 hover:text-slate-800"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              {availableTerms.length > 0 && (
                <select
                  value={termFilter}
                  onChange={(e) => setTermFilter(e.target.value)}
                  aria-label={isAr ? 'تصفية حسب الفصل الدراسي' : 'Filter by term'}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 text-sm sm:text-xs text-slate-800"
                >
                  <option value="ALL">{fp.allTerms}</option>
                  {availableTerms.map((tm) => (
                    <option key={tm} value={tm}>
                      {tm}
                    </option>
                  ))}
                </select>
              )}

              {!isPureInstructor && (
                <div className="flex items-center gap-1 p-0.5 bg-slate-100 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setScopeMode('mine')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      scopeMode === 'mine'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {fp.scopeMine} ({formatNumberEn(myDirectlyAssignedCount)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setScopeMode('scoped')}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      scopeMode === 'scoped'
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {fp.scopeAll}
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Assigned Courses Table */}
          {loading ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              {isAr ? 'جاري تحميل المقررات المسندة...' : 'Loading assigned courses...'}
            </div>
          ) : filteredCourses.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center space-y-2">
              <BookOpen className="w-7 h-7 text-slate-400 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-800">{fp.emptyTitle}</div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">{fp.emptySubtitle}</p>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">{fp.coursesTableTitle}</h3>
                  <p className="text-xs text-slate-500">{fp.coursesTableSubtitle}</p>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {formatNumberEn(filteredCourses.length)} {fp.coursesCountSuffix}
                </span>
              </div>

              {/* Mobile Card List: Assigned Courses */}
              <div className="md:hidden no-print divide-y divide-slate-200">
                {filteredCourses.map((course) => {
                  const deptName = isAr ? course.departmentNameAr : course.departmentNameEn;
                  const courseTitle = isAr ? course.titleAr : course.titleEn;
                  const instrName = isAr ? course.instructorNameAr : course.instructorNameEn;
                  return (
                    <div key={course.id} className="p-4 space-y-2.5 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-bold text-brand">
                            {course.code}
                          </div>
                          <div className="text-sm font-semibold text-slate-900">
                            {courseTitle}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {deptName} · {formatNumberEn(course.credits)} {fp.creditsShort}
                            {scopeMode === 'scoped' && instrName ? ` · ${instrName}` : ''}
                          </div>
                        </div>
                        <div className="text-end shrink-0">
                          <div className="text-base font-semibold font-mono tabular-nums text-slate-900">
                            {formatNumberEn(course.enrolledCount)}
                          </div>
                          <div className="text-[10px] text-slate-500">{fp.studentsUnit}</div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                        <span>
                          {course.gradeCounts.total === 0
                            ? fp.noGradesYet
                            : course.gradeCounts.draft > 0
                              ? `${formatNumberEn(course.gradeCounts.draft)} ${fp.draftLabel}`
                              : fp.allSubmittedLabel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {course.openSessionsCount > 0
                            ? `${formatNumberEn(course.openSessionsCount)} ${fp.liveNow}`
                            : `${formatNumberEn(course.finalizedSessionsCount)} ${fp.finalizedSessionsLabel}`}
                        </span>
                        {course.pendingExcusesCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <button
                              type="button"
                              onClick={() => openCourseAttendance(course.id, 'excuses')}
                              className="font-medium text-amber-700 hover:underline"
                            >
                              {formatNumberEn(course.pendingExcusesCount)} {fp.pendingExcusesLabel}
                            </button>
                          </>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => openCourseHistory(course.id)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-2 min-h-[40px] text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <History className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                          <span className="truncate">{fp.history.tabBtnTitle}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCourseGrades(course.id)}
                          className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-2 min-h-[40px] text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <BookCheck className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                          <span className="truncate">{fp.btnInputGrades}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openCourseAttendance(course.id, 'sessions')}
                          className="btn-brand inline-flex items-center justify-center gap-1 px-2 py-2 min-h-[40px] text-[11px] font-medium whitespace-nowrap"
                        >
                          <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span className="truncate">{fp.btnManageAttendance}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="hidden md:block overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600">
                      <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                        {fp.colCourse}
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                        {fp.colSchedule}
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-center whitespace-nowrap">
                        {fp.colEnrolled}
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                        {fp.colGrades}
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-start whitespace-nowrap">
                        {fp.colAttendance}
                      </th>
                      <th className="py-2.5 px-4 font-semibold text-end whitespace-nowrap">
                        {fp.colActions}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredCourses.map((course) => {
                      const deptName = isAr ? course.departmentNameAr : course.departmentNameEn;
                      const courseTitle = isAr ? course.titleAr : course.titleEn;
                      const instrName = isAr
                        ? course.instructorNameAr
                        : course.instructorNameEn;

                      return (
                        <tr key={course.id} className="hover:bg-slate-50/70 transition-colors">
                          {/* Course Identity */}
                          <td className="py-3.5 px-4 align-top min-w-[230px]">
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono font-bold text-brand whitespace-nowrap">
                                {course.code}
                              </span>
                              <span className="font-semibold text-slate-900">{courseTitle}</span>
                            </div>
                            <div className="mt-1 text-[11px] text-slate-500">
                              <span>{deptName}</span>
                              <span aria-hidden="true"> · </span>
                              <span className="font-mono tabular-nums">
                                {formatNumberEn(course.credits)} {fp.creditsShort}
                              </span>
                              <span aria-hidden="true"> · </span>
                              <span
                                className={
                                  course.isRemedial ? 'text-amber-700 font-medium' : 'text-slate-600'
                                }
                              >
                                {course.isRemedial ? fp.remedialLabel : fp.coreLabel}
                              </span>
                              {scopeMode === 'scoped' && instrName && (
                                <>
                                  <span aria-hidden="true"> · </span>
                                  <span className="text-slate-700">{instrName}</span>
                                </>
                              )}
                            </div>
                          </td>

                          {/* Weekly Schedule & Section Codes */}
                          <td className="py-3.5 px-4 align-top min-w-[200px]">
                            {course.schedules.length > 0 ? (
                              <div className="space-y-1">
                                {course.schedules.slice(0, 3).map((sc) => {
                                  const dayLabel = isAr
                                    ? DAY_LABELS[sc.dayOfWeek]?.ar || sc.dayOfWeek
                                    : DAY_LABELS[sc.dayOfWeek]?.en || sc.dayOfWeek;
                                  const roomText =
                                    (isAr ? sc.roomNameAr : sc.roomNameEn) ||
                                    sc.roomCode ||
                                    sc.roomLabel ||
                                    '';
                                  return (
                                    <div key={sc.id} className="text-[11px] text-slate-700">
                                      <span className="font-mono font-semibold text-slate-900">
                                        {sc.sectionCode}
                                      </span>
                                      <span aria-hidden="true"> · </span>
                                      <span>{dayLabel}</span>{' '}
                                      <span className="font-mono tabular-nums text-slate-600">
                                        {sc.startTime}–{sc.endTime}
                                      </span>
                                      {roomText && (
                                        <span className="text-slate-500"> · {roomText}</span>
                                      )}
                                    </div>
                                  );
                                })}
                                {course.schedules.length > 3 && (
                                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                                    +{formatNumberEn(course.schedules.length - 3)} {fp.moreSlots}
                                  </div>
                                )}
                              </div>
                            ) : course.sections.length > 0 ? (
                              <div className="text-[11px] font-mono text-slate-600">
                                {course.sections.join(' · ')}
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-400">{fp.noScheduleYet}</span>
                            )}
                          </td>

                          {/* Enrolled */}
                          <td className="py-3.5 px-4 align-top text-center">
                            <span className="text-sm font-semibold font-mono tabular-nums text-slate-900">
                              {formatNumberEn(course.enrolledCount)}
                            </span>
                            <div className="text-[11px] text-slate-500">{fp.studentsUnit}</div>
                          </td>

                          {/* Grade Progress */}
                          <td className="py-3.5 px-4 align-top min-w-[175px]">
                            {course.gradeCounts.total === 0 ? (
                              <span className="text-[11px] text-slate-400">{fp.noGradesYet}</span>
                            ) : (
                              <div className="space-y-1 text-[11px] tabular-nums">
                                <div className="flex items-center gap-1.5">
                                  {course.gradeCounts.draft > 0 ? (
                                    <span className="font-semibold text-amber-700">
                                      {formatNumberEn(course.gradeCounts.draft)} {fp.draftLabel}
                                    </span>
                                  ) : (
                                    <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                                      <CheckCircle2 className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>{fp.allSubmittedLabel}</span>
                                    </span>
                                  )}
                                </div>
                                <div className="text-slate-500 font-mono">
                                  {formatNumberEn(course.gradeCounts.submitted)}{' '}
                                  {fp.submittedShort} ·{' '}
                                  {formatNumberEn(
                                    course.gradeCounts.deptApproved + course.gradeCounts.locked
                                  )}{' '}
                                  {fp.certifiedShort}
                                </div>
                              </div>
                            )}
                          </td>

                          {/* Attendance & Excuses */}
                          <td className="py-3.5 px-4 align-top min-w-[180px]">
                            <div className="space-y-1 text-[11px] tabular-nums">
                              <div className="flex items-center gap-1.5">
                                {course.openSessionsCount > 0 ? (
                                  <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700">
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 shrink-0" aria-hidden="true" />
                                    <span>
                                      {formatNumberEn(course.openSessionsCount)} {fp.liveNow}
                                    </span>
                                  </span>
                                ) : (
                                  <span className="text-slate-600">
                                    {formatNumberEn(course.finalizedSessionsCount)}{' '}
                                    {fp.finalizedSessionsLabel}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-2 text-slate-500">
                                {course.pendingExcusesCount > 0 ? (
                                  <button
                                    type="button"
                                    onClick={() => openCourseAttendance(course.id, 'excuses')}
                                    className="font-medium text-amber-700 hover:underline whitespace-nowrap"
                                  >
                                    {formatNumberEn(course.pendingExcusesCount)}{' '}
                                    {fp.pendingExcusesLabel}
                                  </button>
                                ) : (
                                  <span>
                                    {formatNumberEn(0)} {fp.pendingExcusesLabel}
                                  </span>
                                )}
                                {course.gradeCounts.barred > 0 && (
                                  <>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-medium text-red-700">
                                      {formatNumberEn(course.gradeCounts.barred)} {fp.barredShort}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </td>

                          {/* Direct Course Actions */}
                          <td className="py-3.5 px-4 align-top text-end">
                            <div className="inline-flex flex-wrap items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => openCourseHistory(course.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <History className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
                                <span>{fp.history.tabBtnTitle}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCourseGrades(course.id)}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <BookCheck className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                                <span>{fp.btnInputGrades}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openCourseAttendance(course.id, 'sessions')}
                                className="btn-brand inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
                              >
                                <QrCode className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                                <span>{fp.btnManageAttendance}</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Weekly Timetable Strip */}
          {visibleWeeklySchedules.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{fp.timetableTitle}</h3>
                    <p className="text-xs text-slate-500">{fp.timetableSubtitle}</p>
                  </div>
                </div>
                <span className="text-xs font-mono tabular-nums text-slate-500">
                  {formatNumberEn(visibleWeeklySchedules.length)} {fp.weeklySlotsLabel}
                </span>
              </div>

              <div className="divide-y divide-slate-200">
                {visibleWeeklySchedules.map((slot) => {
                  const dayLabel = isAr
                    ? DAY_LABELS[slot.dayOfWeek]?.ar || slot.dayOfWeek
                    : DAY_LABELS[slot.dayOfWeek]?.en || slot.dayOfWeek;
                  const roomLabel =
                    (isAr ? slot.roomNameAr : slot.roomNameEn) ||
                    slot.roomCode ||
                    slot.roomLabel ||
                    (isAr ? 'قاعة غير محددة' : 'Room TBD');
                  return (
                    <div
                      key={slot.id}
                      className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs hover:bg-slate-50/70"
                    >
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="font-semibold text-slate-900 min-w-[64px]">
                          {dayLabel}
                        </span>
                        <span className="font-mono tabular-nums text-slate-700">
                          {slot.startTime}–{slot.endTime}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          |
                        </span>
                        <span className="font-mono font-bold text-brand">{slot.courseCode}</span>
                        <span className="font-medium text-slate-900">
                          {isAr ? slot.courseTitleAr : slot.courseTitleEn}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500">
                          ({slot.sectionCode})
                        </span>
                      </div>
                      <div className="flex items-center gap-3 text-[11px] text-slate-500">
                        <span>{roomLabel}</span>
                        <span>·</span>
                        <span className="font-mono">{slot.termCode}</span>
                        <button
                          type="button"
                          onClick={() => openCourseAttendance(slot.courseId, 'sessions')}
                          className="text-brand font-medium hover:underline whitespace-nowrap"
                        >
                          {fp.launchSessionShort}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Active Course Switcher Banner for Embedded Grade / Attendance Consoles */}
      {(subTab === 'grades' || subTab === 'attendance') && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => setSubTab('courses')}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 hover:text-slate-900 whitespace-nowrap"
            >
              <BackIcon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{fp.backToCourses}</span>
            </button>

            <span aria-hidden="true" className="text-slate-300">
              |
            </span>

            <div className="flex items-center gap-2">
              <label
                htmlFor="faculty-portal-course-switcher"
                className="text-xs font-medium text-slate-600 whitespace-nowrap"
              >
                {fp.focusedCourseLabel}
              </label>
              <select
                id="faculty-portal-course-switcher"
                value={focusedCourseId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setFocusedCourseId(nextId);
                  if (subTab === 'grades') {
                    setGradeFocus({ nonce: Date.now(), courseId: nextId || undefined });
                  } else {
                    setAttendanceFocus({
                      nonce: Date.now(),
                      courseId: nextId || undefined,
                      subView: 'sessions',
                    });
                  }
                }}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 max-w-xs"
              >
                {subTab === 'grades' && <option value="">{fp.allAssignedCourses}</option>}
                {enrichedCourses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} — {isAr ? c.titleAr : c.titleEn}
                  </option>
                ))}
              </select>
            </div>

            {activeFocusedCourse && (
              <span className="text-[11px] text-slate-500 tabular-nums hidden sm:inline">
                {formatNumberEn(activeFocusedCourse.enrolledCount)} {fp.studentsUnit} ·{' '}
                {formatNumberEn(activeFocusedCourse.credits)} {fp.creditsShort}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openCourseHistory(focusedCourseId || undefined)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <History className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
              <span>{fp.history.tabBtnTitle}</span>
            </button>
            {subTab === 'grades' ? (
              <button
                type="button"
                onClick={() => openCourseAttendance(focusedCourseId || undefined, 'sessions')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <QrCode className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                <span>{fp.switchToAttendance}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => openCourseGrades(focusedCourseId || undefined)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileCheck2 className="w-3.5 h-3.5 text-brand shrink-0" aria-hidden="true" />
                <span>{fp.switchToGrades}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Sub-Tab 2: Embedded Grade Input & Certification Console */}
      {subTab === 'grades' && (
        <GradeApprovalConsole
          embedded
          focusCourse={gradeFocus}
          onDataChanged={handleEmbeddedMutation}
        />
      )}

      {/* Sub-Tab 3: Embedded Smart Attendance & Excuse Petitions Console */}
      {subTab === 'attendance' && (
        <AttendanceConsole
          embedded
          focusCourse={attendanceFocus}
          onDataChanged={handleEmbeddedMutation}
          onSelectStudentProfile={onOpenStudentProfile}
        />
      )}

      {/* Sub-Tab 4: Student Academic History & Cumulative GPA Progression */}
      {subTab === 'history' && (
        <FacultyAcademicHistoryView
          key={historyFocus?.nonce ?? 0}
          taughtCourses={enrichedCourses}
          allCourses={courses}
          allGradesInScope={grades}
          initialCourseId={historyFocus?.courseId}
          initialStudentId={historyFocus?.studentId}
          onJumpToGradeCourse={(courseId) => openCourseGrades(courseId)}
          onOpenStudentProfile={onOpenStudentProfile}
        />
      )}
    </div>
  );
};
