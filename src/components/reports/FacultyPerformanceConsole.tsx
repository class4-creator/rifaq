import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Award,
  BookOpen,
  Briefcase,
  CalendarCheck2,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  GraduationCap,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  ROLE_LABELS,
  UI_TEXT,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  CourseSectionAttendanceTrendSeries,
  FacultyAdminDutyType,
  FacultyPerformanceDossier,
  FacultyPerformanceOverviewResponse,
  FacultyPerformanceSummary,
  FacultyWorkloadComplianceStatus,
  RoleCode,
  SectionAttendanceTrendPoint,
} from '../../types/sis';
import { downloadCsv } from '../../utils/export';
import { computeGpaLetterGrade, getLetterGradeTextColor } from '../../utils/grades';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import {
  DEFAULT_FACULTY_REPORT_SECTIONS,
  FacultyPerformancePrintSheet,
  FacultyReportSectionId,
} from './FacultyPerformancePrintSheet';
import { FacultyAssignmentFormsConsole } from './FacultyAssignmentFormsConsole';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from './PrintPreviewModal';

interface FacultyPerformanceConsoleProps {
  onOpenStudentProfile?: (studentId: string) => void;
  refreshTrigger?: number;
  initialWorkspaceTab?: 'performance' | 'assignments';
  initialProfessorId?: string;
  focusNonce?: number;
}

type FocusFilter = 'ALL' | 'TEACHING' | 'SUPERVISION' | 'ADMIN' | 'ALERTS';
type SortField = 'name' | 'performanceRate' | 'courses' | 'supervision' | 'passRate' | 'attendance' | 'alerts';

const ADMIN_DUTY_TEMPLATES: Record<
  FacultyAdminDutyType,
  { labelAr: string; labelEn: string; defaultEquiv: number; defaultHours: number }
> = {
  DEPT_HEAD: {
    labelAr: 'رئيس قسم علمي',
    labelEn: 'Department Chair',
    defaultEquiv: 1.0,
    defaultHours: 8,
  },
  GRAD_COORDINATOR: {
    labelAr: 'منسق الدراسات العليا بالقسم',
    labelEn: 'Dept. Graduate Coordinator',
    defaultEquiv: 1.0,
    defaultHours: 6,
  },
  COLLEGE_DEAN: {
    labelAr: 'عميد كلية / رئيس لجنة الدراسات العليا',
    labelEn: 'College Dean / Grad Chair',
    defaultEquiv: 1.5,
    defaultHours: 10,
  },
  VP_ACADEMIC: {
    labelAr: 'وكيل الجامعة للشؤون الأكاديمية',
    labelEn: 'VP Academic Affairs',
    defaultEquiv: 2.0,
    defaultHours: 12,
  },
  QA_COMMITTEE: {
    labelAr: 'عضو لجنة الجودة والاعتماد الأكاديمي',
    labelEn: 'Quality Assurance & Accreditation Member',
    defaultEquiv: 0.5,
    defaultHours: 4,
  },
  SCIENTIFIC_COMMITTEE: {
    labelAr: 'عضو اللجنة العلمية أو لجان المجالس',
    labelEn: 'Scientific / Council Committee Member',
    defaultEquiv: 0.5,
    defaultHours: 4,
  },
  EXAM_CONTROL: {
    labelAr: 'رئيس أو عضو لجنة الامتحانات والكنترول',
    labelEn: 'Examination Control Committee',
    defaultEquiv: 0.5,
    defaultHours: 4,
  },
  OTHER: {
    labelAr: 'تكليف إداري أو بحثي خاص',
    labelEn: 'Special Administrative Assignment',
    defaultEquiv: 0.5,
    defaultHours: 3,
  },
};

function getLoadStatusText(status: FacultyWorkloadComplianceStatus, isAr: boolean) {
  if (status === 'EXCEEDS_CAP') {
    return {
      text: isAr ? 'يتجاوز السقف' : 'Exceeds Cap',
      cls: 'text-red-700 font-semibold',
    };
  }
  if (status === 'AT_CAP') {
    return {
      text: isAr ? 'مكتمل النصاب' : 'At Cap',
      cls: 'text-amber-800 font-semibold',
    };
  }
  return {
    text: isAr ? 'ضمن النصاب' : 'Within Cap',
    cls: 'text-emerald-800 font-medium',
  };
}

function getRatingTextColor(code: string): string {
  if (code === 'EXCELLENT') return 'text-emerald-800';
  if (code === 'VERY_GOOD') return 'text-teal-800';
  if (code === 'GOOD') return 'text-sky-800';
  if (code === 'ACCEPTABLE') return 'text-amber-800';
  return 'text-red-700';
}

export const FacultyPerformanceConsole: React.FC<FacultyPerformanceConsoleProps> = ({
  onOpenStudentProfile,
  refreshTrigger = 0,
  initialWorkspaceTab,
  initialProfessorId,
  focusNonce,
}) => {
  const { locale, actor, apiFetch, visualIdentity, publicData } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [workspaceTab, setWorkspaceTab] = useState<'performance' | 'assignments'>(
    initialWorkspaceTab || 'performance'
  );
  const [overview, setOverview] = useState<FacultyPerformanceOverviewResponse | null>(null);
  const [overviewLoading, setOverviewLoading] = useState(false);
  const [overviewError, setOverviewError] = useState('');

  const [selectedProfessorId, setSelectedProfessorId] = useState<string>(initialProfessorId || '');
  const [dossier, setDossier] = useState<FacultyPerformanceDossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierError, setDossierError] = useState('');

  useEffect(() => {
    if (initialWorkspaceTab) {
      setWorkspaceTab(initialWorkspaceTab);
    }
    if (initialProfessorId) {
      setSelectedProfessorId(initialProfessorId);
    }
  }, [focusNonce, initialProfessorId, initialWorkspaceTab]);

  const [termFilter, setTermFilter] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('');
  const [focusFilter, setFocusFilter] = useState<FocusFilter>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [sortState, setSortState] = useState<{ field: SortField; dir: 'asc' | 'desc' }>({
    field: 'performanceRate',
    dir: 'desc',
  });
  const [trendMetricMode, setTrendMetricMode] = useState<'attendance' | 'absence'>('attendance');
  const [trendRiskOnly, setTrendRiskOnly] = useState<boolean>(false);
  const [highlightedSectionKey, setHighlightedSectionKey] = useState<string | null>(null);

  // A4 Print & Preview state
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printActive, setPrintActive] = useState(false);
  const [includedSections, setIncludedSections] = useState<Record<FacultyReportSectionId, boolean>>(
    DEFAULT_FACULTY_REPORT_SECTIONS
  );

  useEffect(() => {
    const onAfterPrint = () => setPrintActive(false);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  // Administrative duties assignment & feedback state
  const [adminModalOpen, setAdminModalOpen] = useState(false);
  const [adminSaving, setAdminSaving] = useState(false);
  const [adminFeedback, setAdminFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(
    null
  );
  const [adminForm, setAdminForm] = useState<{
    dutyType: FacultyAdminDutyType;
    titleAr: string;
    titleEn: string;
    courseEquivalentLoad: string;
    weeklyHours: string;
    decreeRef: string;
    startDate: string;
    endDate: string;
    notes: string;
  }>({
    dutyType: 'GRAD_COORDINATOR',
    titleAr: ADMIN_DUTY_TEMPLATES.GRAD_COORDINATOR.labelAr,
    titleEn: ADMIN_DUTY_TEMPLATES.GRAD_COORDINATOR.labelEn,
    courseEquivalentLoad: String(ADMIN_DUTY_TEMPLATES.GRAD_COORDINATOR.defaultEquiv),
    weeklyHours: String(ADMIN_DUTY_TEMPLATES.GRAD_COORDINATOR.defaultHours),
    decreeRef: '',
    startDate: new Date().toISOString().slice(0, 10),
    endDate: '',
    notes: '',
  });

  const canManageAdminDuties =
    actor?.activeRole === RoleCode.UNIVERSITY_VP_ACADEMIC ||
    actor?.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR ||
    actor?.activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
    actor?.activeRole === RoleCode.HEAD_OF_DEPARTMENT;

  const isRestrictedRole =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT ||
    actor?.activeRole === RoleCode.FINANCE_OFFICER;

  const loadOverview = useCallback(async () => {
    if (!actor || isRestrictedRole) return;
    setOverviewLoading(true);
    setOverviewError('');
    try {
      const qs = new URLSearchParams();
      if (termFilter) qs.set('termCode', termFilter);
      if (deptFilter) qs.set('departmentId', deptFilter);
      const query = qs.toString();
      const res = await apiFetch<FacultyPerformanceOverviewResponse>(
        `/api/v1/grad-studies/reports/faculty-performance${query ? `?${query}` : ''}`
      );
      if (!res.ok) {
        setOverviewError(
          res.errorMessage ||
            (isAr ? 'تعذر تحميل تقارير أداء الأساتذة.' : 'Failed to load faculty performance data.')
        );
        return;
      }
      setOverview(res.data);
      if (res.data.professors.length > 0) {
        setSelectedProfessorId((prev) =>
          prev && res.data.professors.some((p) => p.userId === prev)
            ? prev
            : res.data.professors[0].userId
        );
      } else {
        setSelectedProfessorId('');
        setDossier(null);
      }
    } catch {
      setOverviewError(
        isAr ? 'تعذر الاتصال بالخادم.' : 'Network error loading faculty performance overview.'
      );
    } finally {
      setOverviewLoading(false);
    }
  }, [actor, apiFetch, deptFilter, isAr, isRestrictedRole, termFilter]);

  const loadDossier = useCallback(async () => {
    if (!actor || !selectedProfessorId || isRestrictedRole) {
      setDossier(null);
      return;
    }
    setDossierLoading(true);
    setDossierError('');
    try {
      const qs = new URLSearchParams();
      if (termFilter) qs.set('termCode', termFilter);
      const query = qs.toString();
      const res = await apiFetch<FacultyPerformanceDossier>(
        `/api/v1/grad-studies/reports/faculty-performance/${encodeURIComponent(
          selectedProfessorId
        )}${query ? `?${query}` : ''}`
      );
      if (!res.ok) {
        setDossierError(
          res.errorMessage ||
            (isAr ? 'تعذر تحميل ملف أداء الأستاذ.' : 'Failed to load faculty performance dossier.')
        );
        return;
      }
      setDossier(res.data);
    } catch {
      setDossierError(
        isAr ? 'تعذر الاتصال بالخادم لتحميل ملف الأستاذ.' : 'Network error loading faculty dossier.'
      );
    } finally {
      setDossierLoading(false);
    }
  }, [actor, apiFetch, isRestrictedRole, selectedProfessorId, termFilter]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview, refreshTrigger]);

  useEffect(() => {
    loadDossier();
  }, [loadDossier, refreshTrigger]);

  const termOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كافة الفصول الدراسية' : 'All Academic Terms' },
      ...(overview?.availableTerms || []).map((term) => ({
        value: term,
        label: term,
      })),
    ],
    [isAr, overview?.availableTerms]
  );

  const deptOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كافة الأقسام العلمية' : 'All Academic Departments' },
      ...(overview?.departments || []).map((d) => ({
        value: d.id,
        code: d.code,
        label: isAr ? d.nameAr : d.nameEn,
        sublabel: isAr ? d.collegeNameAr : d.collegeNameEn,
      })),
    ],
    [isAr, overview?.departments]
  );

  const filteredProfessors = useMemo(() => {
    const list = overview?.professors || [];
    const q = searchQuery.trim().toLowerCase();
    const filtered = list.filter((p) => {
      if (focusFilter === 'TEACHING' && p.teaching.coursesCount === 0) return false;
      if (focusFilter === 'SUPERVISION' && p.supervision.totalSupervisedCount === 0) return false;
      if (focusFilter === 'ADMIN' && (p.administrative?.activeDutiesCount ?? 0) === 0) return false;
      if (focusFilter === 'ALERTS' && p.alertsCount === 0) return false;
      if (!q) return true;
      const haystack = [
        p.fullNameAr,
        p.fullNameEn,
        p.academicRankAr,
        p.academicRankEn,
        p.email,
        ...p.departments.map((d) => `${d.nameAr} ${d.nameEn} ${d.collegeNameAr} ${d.collegeNameEn}`),
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });

    const dir = sortState.dir === 'asc' ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortState.field) {
        case 'name':
          return (
            (isAr ? a.fullNameAr.localeCompare(b.fullNameAr, 'ar') : a.fullNameEn.localeCompare(b.fullNameEn)) *
            dir
          );
        case 'performanceRate':
          return (
            ((a.performanceRate?.overallScorePct ?? -1) - (b.performanceRate?.overallScorePct ?? -1)) *
            dir
          );
        case 'courses':
          return (
            ((a.administrative?.effectiveTeachingLoad ?? a.teaching.coursesCount) -
              (b.administrative?.effectiveTeachingLoad ?? b.teaching.coursesCount)) *
            dir
          );
        case 'supervision':
          return (a.supervision.activeSupervisedCount - b.supervision.activeSupervisedCount) * dir;
        case 'passRate':
          return ((a.teaching.passRatePct ?? -1) - (b.teaching.passRatePct ?? -1)) * dir;
        case 'attendance':
          return (
            ((a.attendance.averageAttendanceRatePct ?? -1) -
              (b.attendance.averageAttendanceRatePct ?? -1)) *
            dir
          );
        case 'alerts':
        default:
          if (a.alertsCount !== b.alertsCount) {
            return (a.alertsCount - b.alertsCount) * dir;
          }
          return (
            (b.teaching.totalEnrollments + b.supervision.totalSupervisedCount) -
            (a.teaching.totalEnrollments + a.supervision.totalSupervisedCount)
          );
      }
    });
  }, [focusFilter, isAr, overview?.professors, searchQuery, sortState]);

  const cohortStats = useMemo(() => {
    const list = filteredProfessors;
    const teachingProfs = list.filter((p) => p.teaching.coursesCount > 0);
    const supervisingProfs = list.filter((p) => p.supervision.totalSupervisedCount > 0);
    const passRates = list
      .map((p) => p.teaching.passRatePct)
      .filter((v): v is number => v !== null);
    const avgScores = list
      .map((p) => p.teaching.averageScore)
      .filter((v): v is number => v !== null);
    const attRates = list
      .map((p) => p.attendance.averageAttendanceRatePct)
      .filter((v): v is number => v !== null);
    const satRates = list
      .map((p) => p.supervision.satisfactoryRatePct)
      .filter((v): v is number => v !== null);

    const avgPass =
      passRates.length > 0
        ? Math.round((passRates.reduce((s, v) => s + v, 0) / passRates.length) * 10) / 10
        : null;
    const avgScore =
      avgScores.length > 0
        ? Math.round((avgScores.reduce((s, v) => s + v, 0) / avgScores.length) * 10) / 10
        : null;
    const avgAtt =
      attRates.length > 0
        ? Math.round((attRates.reduce((s, v) => s + v, 0) / attRates.length) * 10) / 10
        : null;
    const avgSat =
      satRates.length > 0
        ? Math.round((satRates.reduce((s, v) => s + v, 0) / satRates.length) * 10) / 10
        : null;

    const perfRates = list
      .map((p) => p.performanceRate?.overallScorePct)
      .filter((v): v is number => typeof v === 'number');
    const avgPerformanceRate =
      perfRates.length > 0
        ? Math.round((perfRates.reduce((s, v) => s + v, 0) / perfRates.length) * 10) / 10
        : null;

    const totalSessions = list.reduce((s, p) => s + p.attendance.finalizedSessions, 0);
    const totalTheses = list.reduce((s, p) => s + p.supervision.activeSupervisedCount, 0);
    const totalAlerts = list.reduce((s, p) => s + p.alertsCount, 0);
    const adminDutiesFacultyCount = list.filter(
      (p) => (p.administrative?.activeDutiesCount ?? 0) > 0
    ).length;

    return {
      totalFaculty: list.length,
      teachingCount: teachingProfs.length,
      supervisingCount: supervisingProfs.length,
      adminDutiesFacultyCount,
      avgPerformanceRate,
      avgPass,
      avgScore,
      avgScoreLetter:
        avgScore !== null
          ? computeGpaLetterGrade(avgScore, publicData?.academicParams).code
          : null,
      avgAtt,
      totalSessions,
      avgSat,
      totalTheses,
      totalAlerts,
    };
  }, [filteredProfessors, publicData?.academicParams]);

  const toggleSort = (field: SortField) => {
    setSortState((prev) =>
      prev.field === field
        ? { field, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { field, dir: field === 'name' ? 'asc' : 'desc' }
    );
  };

  const renderSortIcon = (field: SortField) => {
    if (sortState.field !== field) {
      return <ArrowUpDown aria-hidden="true" className="w-3 h-3 text-slate-500 shrink-0" />;
    }
    return sortState.dir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-brand shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-brand shrink-0" />
    );
  };

  const hasActiveFilters = Boolean(
    termFilter || deptFilter || focusFilter !== 'ALL' || searchQuery.trim()
  );

  const resetFilters = () => {
    setTermFilter('');
    setDeptFilter('');
    setFocusFilter('ALL');
    setSearchQuery('');
  };

  const handleAssignAdminDuty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProfessorId) return;
    setAdminSaving(true);
    setAdminFeedback(null);
    try {
      const res = await apiFetch<{ duty: unknown }>(
        '/api/v1/grad-studies/faculty-admin-duties',
        {
          method: 'POST',
          body: JSON.stringify({
            userId: selectedProfessorId,
            dutyType: adminForm.dutyType,
            titleAr: adminForm.titleAr,
            titleEn: adminForm.titleEn,
            courseEquivalentLoad: Number(adminForm.courseEquivalentLoad),
            weeklyHours: Number(adminForm.weeklyHours),
            decreeRef: adminForm.decreeRef,
            startDate: adminForm.startDate,
            endDate: adminForm.endDate || null,
            notes: adminForm.notes || null,
          }),
        }
      );
      if (!res.ok) {
        setAdminFeedback({
          type: 'err',
          msg:
            res.errorMessage ||
            (isAr ? 'تعذر إسناد المهمة الإدارية.' : 'Failed to assign administrative duty.'),
        });
        return;
      }
      setAdminModalOpen(false);
      setAdminForm((prev) => ({ ...prev, decreeRef: '', endDate: '', notes: '' }));
      setAdminFeedback({
        type: 'ok',
        msg: isAr
          ? 'تم إسناد المهمة الإدارية واحتسابها ضمن النصاب بنجاح.'
          : 'Administrative duty assigned and factored into faculty workload.',
      });
      await Promise.all([loadOverview(), loadDossier()]);
    } finally {
      setAdminSaving(false);
    }
  };

  const handleToggleAdminDutyActive = async (dutyId: string, nextActive: boolean) => {
    setAdminFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/faculty-admin-duties/${encodeURIComponent(dutyId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: nextActive }),
    });
    if (!res.ok) {
      setAdminFeedback({
        type: 'err',
        msg:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث حالة التكليف الإداري.' : 'Failed to update duty status.'),
      });
      return;
    }
    await Promise.all([loadOverview(), loadDossier()]);
  };

  const handleRemoveAdminDuty = async (dutyId: string) => {
    setAdminFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/faculty-admin-duties/${encodeURIComponent(dutyId)}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      setAdminFeedback({
        type: 'err',
        msg:
          res.errorMessage ||
          (isAr ? 'تعذر حذف سجل المهمة الإدارية.' : 'Failed to remove duty.'),
      });
      return;
    }
    await Promise.all([loadOverview(), loadDossier()]);
  };

  const handleExportCsv = () => {
    if (filteredProfessors.length === 0) return;
    const headers = isAr
      ? [
          'الاسم',
          'الدرجة العلمية',
          'البريد',
          'معدل الأداء %',
          'التقييم العام',
          'المقررات',
          'معادل المهام الإدارية',
          'الساعات الإدارية/أسبوع',
          'العبء التدريسي الفعلي',
          'الحد الأقصى للنصاب',
          'إجمالي المسجلين',
          'نسبة النجاح %',
          'متوسط الدرجة %',
          'التقدير بالحرف',
          'اكتمال الرصد %',
          'الجلسات المعتمدة',
          'نسبة الحضور %',
          'الأطروحات النشطة',
          'حد الإشراف',
          'نسبة التقارير المرضية %',
          'التنبيهات التنظيمية',
        ]
      : [
          'Faculty Name',
          'Academic Rank',
          'Email',
          'Performance Rate %',
          'Performance Rating',
          'Courses Taught',
          'Admin Equiv. Load',
          'Admin Hrs/Week',
          'Effective Teaching Load',
          'Course Cap',
          'Enrolled Students',
          'Pass Rate %',
          'Avg Score %',
          'Avg Letter Grade',
          'Grade Completion %',
          'Finalized Sessions',
          'Attendance Rate %',
          'Active Theses',
          'Supervision Cap',
          'Satisfactory Reports %',
          'Regulatory Alerts',
        ];

    const rows = filteredProfessors.map((p) => [
      isAr ? p.fullNameAr : p.fullNameEn,
      isAr ? p.academicRankAr : p.academicRankEn,
      p.email,
      p.performanceRate?.overallScorePct ?? '',
      p.performanceRate
        ? isAr
          ? p.performanceRate.ratingLabelAr
          : p.performanceRate.ratingLabelEn
        : '',
      p.teaching.coursesCount,
      p.administrative?.courseEquivalentLoad ?? 0,
      p.administrative?.weeklyHours ?? 0,
      p.administrative?.effectiveTeachingLoad ?? p.teaching.coursesCount,
      p.teaching.maxCoursesPerLecturer,
      p.teaching.totalEnrollments,
      p.teaching.passRatePct ?? '',
      p.teaching.averageScore ?? '',
      p.teaching.averageLetterGrade ?? '',
      p.teaching.gradeCompletionRatePct,
      p.attendance.finalizedSessions,
      p.attendance.averageAttendanceRatePct ?? '',
      p.supervision.activeSupervisedCount,
      p.supervision.maxConcurrentSupervisedStudents,
      p.supervision.satisfactoryRatePct ?? '',
      p.alertsCount,
    ]);

    downloadCsv(headers, rows, `alrifaq_faculty_performance_${termFilter || 'all_terms'}.csv`);
  };

  const letterChartData = useMemo(() => {
    if (!dossier) return [];
    const ld = dossier.letterDistribution;
    const base = [
      { letter: 'A+', count: ld.aPlus, fill: '#065f46' },
      { letter: 'A', count: ld.a, fill: '#047857' },
      { letter: 'A-', count: ld.aMinus, fill: '#059669' },
      { letter: 'B+', count: ld.bPlus, fill: '#0f766e' },
      { letter: 'B', count: ld.b, fill: '#0d9488' },
      { letter: 'C+', count: ld.cPlus, fill: '#0284c7' },
      { letter: 'C', count: ld.c, fill: '#0369a1' },
      { letter: 'F', count: ld.f, fill: '#b91c1c' },
    ];
    if (ld.remedialPass > 0) base.push({ letter: 'P', count: ld.remedialPass, fill: '#0ea5e9' });
    if (ld.remedialFail > 0) base.push({ letter: 'NP', count: ld.remedialFail, fill: '#dc2626' });
    if (ld.barred > 0) base.push({ letter: 'DN', count: ld.barred, fill: '#d97706' });
    if (ld.pending > 0) base.push({ letter: 'IP', count: ld.pending, fill: '#64748b' });
    return base;
  }, [dossier]);

  const courseOutcomesChartData = useMemo(() => {
    if (!dossier) return [];
    return dossier.courses.map((c) => ({
      label: c.code,
      passRate: c.passRatePct ?? 0,
      attendanceRate: c.averageAttendanceRatePct ?? 0,
      completionRate: c.gradeCompletionRatePct,
    }));
  }, [dossier]);

  const thesisOutcomesChartData = useMemo(() => {
    if (!dossier) return [];
    return dossier.theses.map((th) => ({
      label: th.registrationNo,
      completionPct: th.latestCompletionPct ?? 0,
      plagiarismPct: th.plagiarismPct ?? 0,
    }));
  }, [dossier]);

  const sectionTrendsMeta = overview?.sectionAttendanceTrends;

  const visibleTrendSections = useMemo(() => {
    const all = sectionTrendsMeta?.sections ?? [];
    if (!trendRiskOnly) return all;
    return all.filter((s) => s.riskStatus !== 'NORMAL');
  }, [sectionTrendsMeta?.sections, trendRiskOnly]);

  const sectionColorMap = useMemo(() => {
    const approachingColors = ['#d97706', '#ea580c', '#b45309', '#f59e0b'];
    const normalColors = ['#059669', '#0284c7', '#0f766e', '#475569', '#0369a1'];
    let appIdx = 0;
    let normIdx = 0;
    const map: Record<string, string> = {};
    for (const s of sectionTrendsMeta?.sections ?? []) {
      if (s.riskStatus === 'AT_OR_OVER_BARRIER') {
        map[s.sectionKey] = '#dc2626';
      } else if (s.riskStatus === 'APPROACHING_BARRIER') {
        map[s.sectionKey] = approachingColors[appIdx % approachingColors.length];
        appIdx += 1;
      } else {
        map[s.sectionKey] = normalColors[normIdx % normalColors.length];
        normIdx += 1;
      }
    }
    return map;
  }, [sectionTrendsMeta?.sections]);

  const sectionTrendChartData = useMemo(() => {
    if (visibleTrendSections.length === 0) return [];
    const dateSet = new Set<string>();
    for (const sec of visibleTrendSections) {
      for (const pt of sec.points) {
        if (pt.sessionDate) dateSet.add(pt.sessionDate);
      }
    }
    const sortedDates = Array.from(dateSet).sort();
    return sortedDates.map((dateKey) => {
      const row: Record<string, unknown> = {
        dateKey,
        displayDate: dateKey.length === 10 ? dateKey.slice(5) : dateKey,
      };
      for (const sec of visibleTrendSections) {
        // Use the last recorded point on this date if multiple sessions fell on the same date
        const matches = sec.points.filter((p) => p.sessionDate === dateKey);
        if (matches.length > 0) {
          const pt = matches[matches.length - 1];
          row[sec.sectionKey] =
            trendMetricMode === 'attendance'
              ? pt.cumulativeAttendanceRatePct
              : pt.cumulativeAbsenceRatePct;
          row[`__meta_${sec.sectionKey}`] = pt;
        }
      }
      return row;
    });
  }, [trendMetricMode, visibleTrendSections]);

  const barrierCounts = useMemo(() => {
    const all = sectionTrendsMeta?.sections ?? [];
    return {
      total: all.length,
      overBarrier: all.filter((s) => s.riskStatus === 'AT_OR_OVER_BARRIER').length,
      approaching: all.filter((s) => s.riskStatus === 'APPROACHING_BARRIER').length,
    };
  }, [sectionTrendsMeta?.sections]);

  const printSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة الرسمية والختم الجامعي',
        labelEn: 'Institutional A4 Letterhead',
        descriptionAr: 'ترويسة الجامعة، عمادة الدراسات العليا، وتاريخ الإصدار',
        descriptionEn: 'University crest, Deanship header, and timestamp',
      },
      {
        id: 'identity',
        labelAr: 'بيانات عضو هيئة التدريس والأقسام',
        labelEn: 'Faculty Identification Strip',
        descriptionAr: 'الاسم، الدرجة العلمية، البريد، الأقسام، والأدوار',
        descriptionEn: 'Name, academic rank, email, departments, and roles',
      },
      {
        id: 'kpis',
        labelAr: 'بطاقات مؤشرات الأداء (4 بطاقات)',
        labelEn: 'Performance KPI Cards (4)',
        descriptionAr: 'العبء التدريسي، المتوسط والحرف، الحضور الذكي، والإشراف',
        descriptionEn: 'Teaching load, avg score & letter, attendance, supervision',
      },
      {
        id: 'courses',
        labelAr: 'جدول المقررات الدراسية وتوزيع التقديرات',
        labelEn: 'Course Teaching & Letter Distribution',
        descriptionAr: 'مؤشرات المقررات ونسب النجاح والحضور وتوزيع الحروف',
        descriptionEn: 'Per-course metrics, attendance, and letter distribution',
        countBadge: dossier ? formatNumberEn(dossier.courses.length) : undefined,
      },
      {
        id: 'theses',
        labelAr: 'سجل الإشراف على الرسائل والأطروحات',
        labelEn: 'Thesis Supervision Register',
        descriptionAr: 'الباحثون، نسب الاستلال العلمي، والتقارير الدورية',
        descriptionEn: 'Candidates, plagiarism checks, and periodic reports',
        countBadge: dossier ? formatNumberEn(dossier.theses.length) : undefined,
      },
      {
        id: 'adminDuties',
        labelAr: 'المهام والأعباء الإدارية المحتسبة',
        labelEn: 'Administrative Duties & Credits',
        descriptionAr: 'التكليفات الإدارية ومعادلها التدريسي وساعاتها الأسبوعية',
        descriptionEn: 'Assigned admin duties, course equivalent, and weekly hours',
        countBadge: dossier ? formatNumberEn(dossier.adminDuties?.length ?? 0) : undefined,
      },
      {
        id: 'compliance',
        labelAr: 'ملخص الالتزام التنظيمي (القرار 501)',
        labelEn: 'Decree 501 Regulatory Compliance',
        descriptionAr: 'الأنصبة القانونية والمسودات والأعذار المعلقة',
        descriptionEn: 'Statutory caps, pending drafts, and open sessions',
      },
      {
        id: 'signoff',
        labelAr: 'خانات الاعتماد والتوقيعات الرسمية',
        labelEn: 'Official Sign-off & Signatures',
        descriptionAr: 'توقيعات منسق القسم وعميد الكلية ومدير الدراسات العليا',
        descriptionEn: 'Signature lines for Department, Dean, and Grad Director',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    [dossier]
  );

  if (!actor) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        {t.auth.notSignedInPrompt}
      </div>
    );
  }

  if (isRestrictedRole) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-6 flex items-start gap-3 text-sm text-amber-950">
        <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
        <div>
          <h3 className="font-semibold">
            {isAr ? 'وصول مقيد لائحياً (فصل السلطات)' : 'Statutory Access Restriction (SoD)'}
          </h3>
          <p className="mt-1 text-xs text-amber-900">
            {isAr
              ? 'تقارير تقييم أداء أعضاء هيئة التدريس متاحة فقط للقيادات الأكاديمية، المسجل، مراقب الجودة، وأعضاء هيئة التدريس (لملفاتهم الشخصية).'
              : 'Faculty performance reports are restricted to academic leadership, Registrar, QA Officer, and faculty members (for their own dossier).'}
          </p>
        </div>
      </div>
    );
  }

  const selectedSummary: FacultyPerformanceSummary | null = dossier?.summary || null;

  return (
    <div className="space-y-6">
      <div className={printActive ? 'no-print space-y-6' : 'space-y-6'}>
        {/* Header */}
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900 flex items-center gap-2">
              <Award className="w-5 h-5 text-brand shrink-0" />
              <span>{t.facultyReports.title}</span>
            </h2>
            <p className="text-xs text-slate-600 mt-1">{t.facultyReports.subtitle}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {workspaceTab === 'performance' && (
              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredProfessors.length === 0}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5 text-emerald-800" />
                <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                loadOverview();
                loadDossier();
              }}
              disabled={overviewLoading || dossierLoading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${overviewLoading || dossierLoading ? 'animate-spin' : ''}`}
              />
              <span>{isAr ? 'تحديث البيانات' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Segmented Workspace Switcher */}
        <div
          role="tablist"
          aria-label={isAr ? 'مساحة العمل' : 'Faculty Workspace Mode'}
          className="inline-flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 bg-slate-100 p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'performance'}
            onClick={() => setWorkspaceTab('performance')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              workspaceTab === 'performance'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Award className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
            <span>
              {isAr ? 'معدل الأداء ومؤشرات التدريس' : 'Performance Rate & Analytics'}
            </span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={workspaceTab === 'assignments'}
            onClick={() => setWorkspaceTab('assignments')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
              workspaceTab === 'assignments'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <FileText className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
            <span>
              {isAr
                ? 'نماذج التكليف — نموذج ش.م (303) معدل'
                : 'Assignment Forms — Form SH.M (303)'}
            </span>
          </button>
        </div>

        {workspaceTab === 'assignments' ? (
          <FacultyAssignmentFormsConsole
            professors={overview?.professors ?? []}
            selectedProfessorId={selectedProfessorId}
            onSelectProfessor={setSelectedProfessorId}
            termFilter={termFilter}
            onTermFilterChange={setTermFilter}
            onFormIssued={() => {
              loadOverview();
              loadDossier();
            }}
          />
        ) : (
          <>
        {/* Filter Toolbar */}
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
            <div className="md:col-span-4">
              <label htmlFor="faculty-search-input" className="block text-[11px] font-medium text-slate-600 mb-1">
                {isAr ? 'بحث في أعضاء هيئة التدريس' : 'Search Faculty Member'}
              </label>
              <div className="relative">
                <Search aria-hidden="true" className="w-4 h-4 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  id="faculty-search-input"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    isAr ? 'الاسم، الدرجة العلمية، البريد، القسم...' : 'Name, rank, email, department...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-3 py-2 text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t.facultyReports.filterTerm}
              </label>
              <SearchableSelect
                size="sm"
                value={termFilter}
                onChange={setTermFilter}
                options={termOptions}
                ariaLabel={t.facultyReports.filterTerm}
              />
            </div>

            <div className="md:col-span-3">
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {t.facultyReports.filterDept}
              </label>
              <SearchableSelect
                size="sm"
                value={deptFilter}
                onChange={setDeptFilter}
                options={deptOptions}
                ariaLabel={t.facultyReports.filterDept}
              />
            </div>

            <div className="md:col-span-2 flex justify-end">
              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <RotateCcw aria-hidden="true" className="w-3.5 h-3.5" />
                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                </button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
            <div role="group" aria-label={isAr ? 'تصفية التركيز' : 'Focus filter'} className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', labelAr: 'الجميع', labelEn: 'All Faculty' },
                  { id: 'TEACHING', labelAr: 'التدريس فقط', labelEn: 'Teaching Load' },
                  { id: 'SUPERVISION', labelAr: 'الإشراف العلمي', labelEn: 'Thesis Supervision' },
                  { id: 'ADMIN', labelAr: 'مهام إدارية', labelEn: 'Admin Duties' },
                  { id: 'ALERTS', labelAr: 'تنبيهات تنظيمية', labelEn: 'Compliance Alerts' },
                ] as const
              ).map((item) => {
                const active = focusFilter === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setFocusFilter(item.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-emerald-800 text-white'
                        : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {isAr ? item.labelAr : item.labelEn}
                  </button>
                );
              })}
            </div>

            {overview?.limits && (
              <div className="text-[11px] font-mono tabular-nums text-slate-500">
                {isAr
                  ? `السقف اللائحي: ${formatNumberEn(overview.limits.maxCoursesPerLecturer)} مقررات · ${formatNumberEn(overview.limits.maxConcurrentSupervisedStudents)} إشراف نشط · غياب ≤${formatNumberEn(overview.limits.maxAbsencePct)}% · استلال ≤${formatNumberEn(overview.limits.plagiarismCeilingPct)}%`
                  : `Caps: ${formatNumberEn(overview.limits.maxCoursesPerLecturer)} courses · ${formatNumberEn(overview.limits.maxConcurrentSupervisedStudents)} active theses · Abs ≤${formatNumberEn(overview.limits.maxAbsencePct)}% · Plag ≤${formatNumberEn(overview.limits.plagiarismCeilingPct)}%`}
              </div>
            )}
          </div>
        </div>

        {/* Error State */}
        {overviewError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-red-900">
            <span>{overviewError}</span>
            <button
              type="button"
              onClick={loadOverview}
              className="rounded-md border border-red-300 bg-white px-3 py-1.5 font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
            >
              {isAr ? 'إعادة المحاولة' : 'Retry'}
            </button>
          </div>
        )}

        {/* 5 Cohort KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t.facultyReports.kpiFacultyCount}</span>
              <Users aria-hidden="true" className="w-4 h-4 text-slate-500" />
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {formatNumberEn(cohortStats.totalFaculty)}
            </div>
            <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
              {isAr
                ? `تدريس: ${formatNumberEn(cohortStats.teachingCount)} · إداري: ${formatNumberEn(cohortStats.adminDutiesFacultyCount)} · إشراف: ${formatNumberEn(cohortStats.supervisingCount)}`
                : `Teach: ${formatNumberEn(cohortStats.teachingCount)} · Admin: ${formatNumberEn(cohortStats.adminDutiesFacultyCount)} · Sup: ${formatNumberEn(cohortStats.supervisingCount)}`}
            </div>
          </div>

          <div className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4">
            <div className="flex items-center justify-between text-xs font-medium text-emerald-900">
              <span>{t.facultyReports.kpiAvgPerformanceRate}</span>
              <Award aria-hidden="true" className="w-4 h-4 text-emerald-700" />
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-emerald-950">
              {cohortStats.avgPerformanceRate !== null
                ? `${formatNumberEn(cohortStats.avgPerformanceRate)}%`
                : '—'}
            </div>
            <div className="mt-1 text-xs text-emerald-800">
              {isAr ? 'التدريس 35% · الحضور 25% · الإشراف 25% · الالتزام 15%' : 'Teach 35% · Att 25% · Sup 25% · Comp 15%'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t.facultyReports.kpiAvgPassRate}</span>
              <BookOpen aria-hidden="true" className="w-4 h-4 text-slate-500" />
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {cohortStats.avgPass !== null ? `${formatNumberEn(cohortStats.avgPass)}%` : '—'}
              {cohortStats.avgScoreLetter && (
                <span className="ms-2 text-base font-bold text-emerald-800">
                  {cohortStats.avgScoreLetter}
                </span>
              )}
            </div>
            <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
              {cohortStats.avgScore !== null
                ? isAr
                  ? `متوسط الدرجات: ${formatNumberEn(cohortStats.avgScore)}%`
                  : `Mean Score: ${formatNumberEn(cohortStats.avgScore)}%`
                : isAr
                  ? 'لا توجد نتائج مقيمة'
                  : 'No evaluated grades'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t.facultyReports.kpiAvgAttendance}</span>
              <CalendarCheck2 aria-hidden="true" className="w-4 h-4 text-slate-500" />
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {cohortStats.avgAtt !== null ? `${formatNumberEn(cohortStats.avgAtt)}%` : '—'}
            </div>
            <div className="mt-1 text-xs text-slate-600 font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(cohortStats.totalSessions)} جلسة حضور معتمدة`
                : `${formatNumberEn(cohortStats.totalSessions)} finalized lecture sessions`}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs font-medium text-slate-600">
              <span>{t.facultyReports.kpiSupervisionQuality}</span>
              <GraduationCap aria-hidden="true" className="w-4 h-4 text-slate-500" />
            </div>
            <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {cohortStats.avgSat !== null ? `${formatNumberEn(cohortStats.avgSat)}%` : '—'}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              {isAr
                ? `${formatNumberEn(cohortStats.totalTheses)} رسالة نشطة · ${formatNumberEn(cohortStats.totalAlerts)} تنبيه`
                : `${formatNumberEn(cohortStats.totalTheses)} active theses · ${formatNumberEn(cohortStats.totalAlerts)} alerts`}
            </div>
          </div>
        </div>

        {/* Course Section Attendance Trends & 25% Absence Barrier Monitor (Recharts) */}
        <section
          aria-labelledby="section-attendance-trends-heading"
          className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3.5">
            <div className="space-y-1">
              <h3
                id="section-attendance-trends-heading"
                className="text-sm font-semibold text-slate-900"
              >
                {isAr
                  ? 'اتجاهات متوسط الحضور حسب الشعبة الدراسية'
                  : 'Course Section Attendance Trends Over Term'}
              </h3>
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
                <span>
                  {isAr
                    ? sectionTrendsMeta?.termLabelAr || 'الفصل الحالي'
                    : sectionTrendsMeta?.termLabelEn || 'Current Term'}
                </span>
                {sectionTrendsMeta?.termStartDate && sectionTrendsMeta?.termEndDate && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {sectionTrendsMeta.termStartDate} – {sectionTrendsMeta.termEndDate}
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span>
                  {isAr
                    ? `عائق الحرمان ${formatNumberEn(sectionTrendsMeta?.maxAbsencePct ?? 25)}% غياب`
                    : `${formatNumberEn(sectionTrendsMeta?.maxAbsencePct ?? 25)}% absence barrier`}
                </span>
                {(barrierCounts.approaching > 0 || barrierCounts.overBarrier > 0) && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-amber-800">
                      {isAr
                        ? `${formatNumberEn(barrierCounts.approaching + barrierCounts.overBarrier)} شعب تقترب أو تبلغ حد الـ 25%`
                        : `${formatNumberEn(barrierCounts.approaching + barrierCounts.overBarrier)} section(s) near or at 25% absence barrier`}
                    </span>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div
                role="group"
                aria-label={isAr ? 'تصفية الشعب' : 'Section risk filter'}
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setTrendRiskOnly(false)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    !trendRiskOnly
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr
                    ? `كل الشعب (${formatNumberEn(barrierCounts.total)})`
                    : `All Sections (${formatNumberEn(barrierCounts.total)})`}
                </button>
                <button
                  type="button"
                  onClick={() => setTrendRiskOnly(true)}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    trendRiskOnly
                      ? 'bg-amber-700 text-white shadow-xs'
                      : 'text-slate-700 hover:text-slate-900'
                  }`}
                >
                  {isAr
                    ? `قرب حد 25% (${formatNumberEn(barrierCounts.approaching + barrierCounts.overBarrier)})`
                    : `Near 25% Barrier (${formatNumberEn(barrierCounts.approaching + barrierCounts.overBarrier)})`}
                </button>
              </div>

              <div
                role="group"
                aria-label={isAr ? 'مقياس الرسم البياني' : 'Chart metric mode'}
                className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
              >
                <button
                  type="button"
                  onClick={() => setTrendMetricMode('attendance')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    trendMetricMode === 'attendance'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'متوسط الحضور %' : 'Attendance %'}
                </button>
                <button
                  type="button"
                  onClick={() => setTrendMetricMode('absence')}
                  className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    trendMetricMode === 'absence'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? 'نسبة الغياب %' : 'Absence %'}
                </button>
              </div>
            </div>
          </div>

          {visibleTrendSections.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {trendRiskOnly
                ? isAr
                  ? 'لا توجد شعب تقترب من حاجز الغياب (25%) في الفصل المحدد.'
                  : 'No course sections are currently approaching the 25% absence barrier in this term.'
                : isAr
                  ? 'لا توجد جلسات حضور معتمدة للشعب في الفصل المحدد لعرض الاتجاه الزمني.'
                  : 'No finalized attendance sessions found for course sections in the selected term.'}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              <div className="lg:col-span-8 space-y-2">
                <div className="h-72 w-full" dir="ltr">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart
                      data={sectionTrendChartData}
                      margin={{ top: 12, right: 16, left: -10, bottom: 4 }}
                    >
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis
                        dataKey="displayDate"
                        tick={{ fontSize: 11, fill: '#475569' }}
                        tickMargin={6}
                      />
                      <YAxis
                        domain={trendMetricMode === 'attendance' ? [50, 100] : [0, 35]}
                        tickFormatter={(val: number) => `${val}%`}
                        tick={{ fontSize: 11, fill: '#64748b' }}
                      />
                      {trendMetricMode === 'attendance' ? (
                        <>
                          <ReferenceArea
                            y1={50}
                            y2={100 - (sectionTrendsMeta?.maxAbsencePct ?? 25)}
                            fill="#fee2e2"
                            fillOpacity={0.38}
                          />
                          <ReferenceArea
                            y1={100 - (sectionTrendsMeta?.maxAbsencePct ?? 25)}
                            y2={100 - (sectionTrendsMeta?.warningThresholdPct ?? 15)}
                            fill="#fef3c7"
                            fillOpacity={0.35}
                          />
                          <ReferenceLine
                            y={100 - (sectionTrendsMeta?.maxAbsencePct ?? 25)}
                            stroke="#dc2626"
                            strokeDasharray="5 4"
                            strokeWidth={1.75}
                            label={{
                              value: isAr ? 'حاجز الحرمان (75% حضور / 25% غياب)' : '25% Absence Barrier (75% Att.)',
                              position: 'insideTopRight',
                              fill: '#b91c1c',
                              fontSize: 10,
                            }}
                          />
                          <ReferenceLine
                            y={100 - (sectionTrendsMeta?.warningThresholdPct ?? 15)}
                            stroke="#d97706"
                            strokeDasharray="3 3"
                            strokeWidth={1.25}
                            label={{
                              value: isAr ? 'منطقة الإنذار المبكر (85% حضور)' : 'Warning Zone (85% Att.)',
                              position: 'insideTopLeft',
                              fill: '#b45309',
                              fontSize: 10,
                            }}
                          />
                        </>
                      ) : (
                        <>
                          <ReferenceArea
                            y1={sectionTrendsMeta?.maxAbsencePct ?? 25}
                            y2={35}
                            fill="#fee2e2"
                            fillOpacity={0.42}
                          />
                          <ReferenceArea
                            y1={sectionTrendsMeta?.warningThresholdPct ?? 15}
                            y2={sectionTrendsMeta?.maxAbsencePct ?? 25}
                            fill="#fef3c7"
                            fillOpacity={0.38}
                          />
                          <ReferenceLine
                            y={sectionTrendsMeta?.maxAbsencePct ?? 25}
                            stroke="#dc2626"
                            strokeDasharray="5 4"
                            strokeWidth={1.75}
                            label={{
                              value: isAr ? 'حاجز الحرمان (25% غياب)' : '25% Absence Barrier',
                              position: 'insideTopRight',
                              fill: '#b91c1c',
                              fontSize: 10,
                            }}
                          />
                          <ReferenceLine
                            y={sectionTrendsMeta?.warningThresholdPct ?? 15}
                            stroke="#d97706"
                            strokeDasharray="3 3"
                            strokeWidth={1.25}
                            label={{
                              value: isAr ? 'عتبة الإنذار (15% غياب)' : 'Early Alert (15% Absence)',
                              position: 'insideBottomRight',
                              fill: '#b45309',
                              fontSize: 10,
                            }}
                          />
                        </>
                      )}
                      <Tooltip
                        content={({ active, payload, label }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const rowObj = payload[0]?.payload as Record<string, unknown> | undefined;
                          return (
                            <div className="rounded-lg border border-slate-200 bg-white px-3 py-2.5 shadow-md text-xs space-y-1.5 max-w-xs">
                              <div className="font-mono font-semibold text-slate-900 border-b border-slate-100 pb-1">
                                {String(rowObj?.dateKey ?? label ?? '')}
                              </div>
                              {payload.map((entry) => {
                                const key = String(entry.dataKey ?? '');
                                const sec = visibleTrendSections.find((s) => s.sectionKey === key);
                                const pt = rowObj?.[`__meta_${key}`] as SectionAttendanceTrendPoint | undefined;
                                if (!sec || !pt) return null;
                                return (
                                  <div key={key} className="flex items-center justify-between gap-3">
                                    <span className="font-medium text-slate-800 truncate">
                                      <span
                                        className="inline-block w-2 h-2 rounded-xs me-1.5"
                                        style={{ backgroundColor: entry.color }}
                                      />
                                      {sec.courseCode} · {sec.sectionCode}
                                    </span>
                                    <span className="font-mono tabular-nums text-slate-900 shrink-0">
                                      {formatNumberEn(pt.cumulativeAttendanceRatePct)}%{' '}
                                      <span
                                        className={
                                          pt.cumulativeAbsenceRatePct >= (sectionTrendsMeta?.maxAbsencePct ?? 25)
                                            ? 'text-red-700 font-semibold'
                                            : pt.cumulativeAbsenceRatePct >= (sectionTrendsMeta?.warningThresholdPct ?? 15)
                                              ? 'text-amber-800 font-semibold'
                                              : 'text-slate-500'
                                        }
                                      >
                                        ({formatNumberEn(pt.cumulativeAbsenceRatePct)}% {isAr ? 'غياب' : 'abs'})
                                      </span>
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          );
                        }}
                      />
                      <Legend wrapperStyle={{ fontSize: '11px' }} />
                      {visibleTrendSections.map((sec) => {
                        const color = sectionColorMap[sec.sectionKey] || '#0f766e';
                        const hasActiveHighlight =
                          highlightedSectionKey !== null &&
                          visibleTrendSections.some((s) => s.sectionKey === highlightedSectionKey);
                        const isDimmed =
                          hasActiveHighlight && highlightedSectionKey !== sec.sectionKey;
                        const isRisk = sec.riskStatus !== 'NORMAL';
                        const strokeW =
                          highlightedSectionKey === sec.sectionKey
                            ? 3.25
                            : isRisk
                              ? 2.75
                              : 1.75;
                        return (
                          <Line
                            key={sec.sectionKey}
                            type="monotone"
                            dataKey={sec.sectionKey}
                            name={`${sec.courseCode} · ${sec.sectionCode}`}
                            stroke={color}
                            strokeWidth={strokeW}
                            strokeOpacity={isDimmed ? 0.2 : 1}
                            connectNulls
                            dot={{
                              r: isRisk ? 4 : 3,
                              fill: color,
                              strokeWidth: 1,
                              stroke: '#ffffff',
                              fillOpacity: isDimmed ? 0.2 : 1,
                            }}
                            activeDot={{ r: 6 }}
                          />
                        );
                      })}
                    </LineChart>
                  </ResponsiveContainer>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>
                    {isAr
                      ? 'المخطط يعرض التراكم الفعلي لنسبة الحضور والغياب عبر الجلسات المعتمدة منذ بداية الفصل.'
                      : 'Plots cumulative attendance & unexcused absence progression across finalized sessions in the term.'}
                  </span>
                  {highlightedSectionKey && (
                    <button
                      type="button"
                      onClick={() => setHighlightedSectionKey(null)}
                      className="text-emerald-800 hover:underline font-medium"
                    >
                      {isAr ? 'إظهار جميع الشعب بوضوح' : 'Clear section highlight'}
                    </button>
                  )}
                </div>
              </div>

              {/* Section Barrier Watchlist */}
              <div className="lg:col-span-4 space-y-2 max-h-80 overflow-y-auto pe-1">
                <div className="text-xs font-semibold text-slate-800 pb-1 border-b border-slate-100 flex items-center justify-between">
                  <span>{isAr ? 'مراقبة الشعب القريبة من الحرمان' : 'Section Barrier Watchlist'}</span>
                  <span className="font-mono tabular-nums text-[11px] text-slate-500">
                    {formatNumberEn(visibleTrendSections.length)}
                  </span>
                </div>
                {visibleTrendSections.map((sec: CourseSectionAttendanceTrendSeries) => {
                  const isHighlighted = highlightedSectionKey === sec.sectionKey;
                  const maxAbs = sectionTrendsMeta?.maxAbsencePct ?? 25;
                  const marginLeft = Math.max(0, Math.round((maxAbs - sec.latestAbsenceRatePct) * 10) / 10);
                  const riskLabel =
                    sec.riskStatus === 'AT_OR_OVER_BARRIER'
                      ? isAr
                        ? 'تجاوز/بلغ حد 25%'
                        : 'At / Over 25% Barrier'
                      : sec.riskStatus === 'APPROACHING_BARRIER'
                        ? isAr
                          ? `يقترب (${formatNumberEn(marginLeft)}% متبقية)`
                          : `Approaching (${formatNumberEn(marginLeft)}% margin)`
                        : isAr
                          ? 'معدل آمن'
                          : 'Healthy Attendance';
                  const riskTextCls =
                    sec.riskStatus === 'AT_OR_OVER_BARRIER'
                      ? 'text-red-700 font-semibold'
                      : sec.riskStatus === 'APPROACHING_BARRIER'
                        ? 'text-amber-800 font-semibold'
                        : 'text-emerald-800 font-medium';

                  return (
                    <button
                      key={sec.sectionKey}
                      type="button"
                      onClick={() => {
                        setHighlightedSectionKey((prev) =>
                          prev === sec.sectionKey ? null : sec.sectionKey
                        );
                        if (
                          sec.instructorUserId &&
                          filteredProfessors.some((p) => p.userId === sec.instructorUserId)
                        ) {
                          setSelectedProfessorId(sec.instructorUserId);
                        }
                      }}
                      className={`w-full text-start rounded-lg border p-2.5 transition-colors space-y-1 ${
                        isHighlighted
                          ? 'border-slate-900 bg-slate-50'
                          : sec.riskStatus === 'AT_OR_OVER_BARRIER'
                            ? 'border-red-200 bg-red-50/40 hover:bg-red-50/70'
                            : sec.riskStatus === 'APPROACHING_BARRIER'
                              ? 'border-amber-200 bg-amber-50/40 hover:bg-amber-50/70'
                              : 'border-slate-200 bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900 font-mono flex items-center gap-1.5">
                          <span
                            className="inline-block w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: sectionColorMap[sec.sectionKey] || '#0f766e' }}
                          />
                          <span>
                            {sec.courseCode} · {sec.sectionCode}
                          </span>
                        </span>
                        <span className="text-xs font-mono tabular-nums font-semibold text-slate-900">
                          {formatNumberEn(sec.latestAttendanceRatePct)}%
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600 truncate">
                        {isAr ? sec.courseTitleAr : sec.courseTitleEn}
                        {sec.instructorNameAr || sec.instructorNameEn
                          ? ` · ${isAr ? sec.instructorNameAr : sec.instructorNameEn}`
                          : ''}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums">
                        <span className={riskTextCls}>{riskLabel}</span>
                        <span className="text-slate-500">
                          {isAr
                            ? `غياب ${formatNumberEn(sec.latestAbsenceRatePct)}% · ${formatNumberEn(sec.finalizedSessionsCount)} جلسات`
                            : `Abs ${formatNumberEn(sec.latestAbsenceRatePct)}% · ${formatNumberEn(sec.finalizedSessionsCount)} sess`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* Master-Detail Split */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Master Table */}
          <div className="xl:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between bg-slate-50/70">
              <h3 className="text-sm font-semibold text-slate-900">
                {t.facultyReports.directoryTitle}
              </h3>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {formatNumberEn(filteredProfessors.length)}
              </span>
            </div>

            {overviewLoading && !overview ? (
              <div className="p-4 space-y-3">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-14 rounded bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : filteredProfessors.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-slate-500">
                  {isAr
                    ? 'لا يوجد أعضاء هيئة تدريس مطابقون لمعايير البحث الحالية.'
                    : 'No faculty members match the current filters.'}
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إعادة ضبط التصفية' : 'Reset Filters'}</span>
                  </button>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                      <th scope="col" className="py-2.5 px-3 text-start">
                        <button
                          type="button"
                          onClick={() => toggleSort('name')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'الأستاذ' : 'Professor'}</span>
                          {renderSortIcon('name')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort('performanceRate')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'معدل الأداء' : 'Perf. Rate'}</span>
                          {renderSortIcon('performanceRate')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort('courses')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'العبء الفعلي' : 'Eff. Load'}</span>
                          {renderSortIcon('courses')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort('supervision')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'إشراف' : 'Theses'}</span>
                          {renderSortIcon('supervision')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort('passRate')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'النجاح / الحرف' : 'Pass / Grade'}</span>
                          {renderSortIcon('passRate')}
                        </button>
                      </th>
                      <th scope="col" className="py-2.5 px-2 text-center">
                        <button
                          type="button"
                          onClick={() => toggleSort('alerts')}
                          className="inline-flex items-center gap-1 hover:text-slate-900"
                        >
                          <span>{isAr ? 'تنبيه' : 'Alerts'}</span>
                          {renderSortIcon('alerts')}
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {filteredProfessors.map((prof) => {
                      const isSelected = prof.userId === selectedProfessorId;
                      const effectiveLoad =
                        prof.administrative?.effectiveTeachingLoad ?? prof.teaching.coursesCount;
                      const adminEquiv = prof.administrative?.courseEquivalentLoad ?? 0;
                      const teachExceed =
                        prof.teaching.loadStatus === 'EXCEEDS_CAP' ||
                        prof.administrative?.effectiveTeachingLoadStatus === 'EXCEEDS_CAP';
                      const supExceed = prof.supervision.loadStatus === 'EXCEEDS_CAP';
                      const deptSummary =
                        prof.departments.length > 0
                          ? prof.departments
                              .map((d) => (isAr ? d.nameAr : d.nameEn))
                              .join(' · ')
                          : isAr
                            ? 'نطاق عام'
                            : 'General';

                      return (
                        <tr
                          key={prof.userId}
                          onClick={() => setSelectedProfessorId(prof.userId)}
                          onKeyDown={(e) => {
                            if (
                              e.target === e.currentTarget &&
                              (e.key === 'Enter' || e.key === ' ')
                            ) {
                              e.preventDefault();
                              setSelectedProfessorId(prof.userId);
                            }
                          }}
                          className={`cursor-pointer transition-colors ${
                            isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50/80'
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedProfessorId(prof.userId);
                              }}
                              aria-pressed={isSelected}
                              className="text-start font-semibold text-slate-900 hover:text-emerald-800 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600 rounded"
                            >
                              {isAr ? prof.fullNameAr : prof.fullNameEn}
                            </button>
                            <div className="text-[11px] text-slate-500">
                              {isAr ? prof.academicRankAr : prof.academicRankEn} · {deptSummary}
                            </div>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                            {prof.performanceRate ? (
                              <>
                                <div className={`font-bold ${getRatingTextColor(prof.performanceRate.ratingCode)}`}>
                                  {formatNumberEn(prof.performanceRate.overallScorePct)}%
                                </div>
                                <div className="text-[10px] font-sans text-slate-600">
                                  {isAr ? prof.performanceRate.ratingLabelAr : prof.performanceRate.ratingLabelEn}
                                </div>
                              </>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                            <div className={teachExceed ? 'text-red-700 font-bold' : 'text-slate-900'}>
                              {formatNumberEn(effectiveLoad)}/
                              {formatNumberEn(prof.teaching.maxCoursesPerLecturer)}
                            </div>
                            {adminEquiv > 0 && (
                              <div className="text-[10px] text-emerald-800">
                                +{formatNumberEn(adminEquiv)} {isAr ? 'إداري' : 'adm'}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                            <span className={supExceed ? 'text-red-700 font-bold' : 'text-slate-900'}>
                              {formatNumberEn(prof.supervision.activeSupervisedCount)}/
                              {formatNumberEn(prof.supervision.maxConcurrentSupervisedStudents)}
                            </span>
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                            {prof.teaching.passRatePct !== null ? (
                              <span>
                                {formatNumberEn(prof.teaching.passRatePct)}%
                                {prof.teaching.averageLetterGrade && (
                                  <span className="ms-1 font-bold text-emerald-800">
                                    {prof.teaching.averageLetterGrade}
                                  </span>
                                )}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                            {prof.alertsCount > 0 ? (
                              <span className="font-semibold text-amber-800">
                                {formatNumberEn(prof.alertsCount)}
                              </span>
                            ) : (
                              <span className="text-emerald-800">0</span>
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

          {/* Detail Dossier */}
          <div className="xl:col-span-7 space-y-5">
            {dossierLoading && !dossier ? (
              <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
                <div className="h-8 w-2/3 rounded bg-slate-100 animate-pulse" />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-20 rounded bg-slate-100 animate-pulse" />
                  ))}
                </div>
                <div className="h-56 rounded bg-slate-100 animate-pulse" />
              </div>
            ) : dossierError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-6 flex items-center justify-between gap-3 text-xs text-red-900">
                <span>{dossierError}</span>
                <button
                  type="button"
                  onClick={loadDossier}
                  className="rounded-md border border-red-300 bg-white px-3 py-1.5 font-medium text-red-800 hover:bg-red-100"
                >
                  {isAr ? 'إعادة المحاولة' : 'Retry'}
                </button>
              </div>
            ) : !dossier || !selectedSummary ? (
              <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
                {isAr
                  ? 'اختر عضو هيئة تدريس من القائمة لعرض تقرير الأداء التفصيلي.'
                  : 'Select a faculty member from the directory to inspect their performance dossier.'}
              </div>
            ) : (
              <>
                {/* Dossier Identity Header */}
                <div className="rounded-lg border border-slate-200 bg-white p-5 flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1 min-w-0">
                    <div className="text-xs font-medium text-brand">
                      {isAr ? selectedSummary.academicRankAr : selectedSummary.academicRankEn}
                      {' · '}
                      <span className="font-mono text-slate-500">{selectedSummary.email}</span>
                    </div>
                    <h3 className="text-lg font-semibold text-slate-900">
                      {isAr ? selectedSummary.fullNameAr : selectedSummary.fullNameEn}
                    </h3>
                    <p className="text-xs text-slate-600">
                      {selectedSummary.roles
                        .map((r) => (isAr ? ROLE_LABELS[r]?.ar || r : ROLE_LABELS[r]?.en || r))
                        .join(' · ')}
                      {selectedSummary.departments.length > 0 && (
                        <>
                          {' — '}
                          {selectedSummary.departments
                            .map((d) =>
                              isAr
                                ? `${d.nameAr} (${d.collegeNameAr})`
                                : `${d.nameEn} (${d.collegeNameEn})`
                            )
                            .join(' · ')}
                        </>
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWorkspaceTab('assignments')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileText className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{isAr ? 'نموذج ش.م (303) / التكليف' : 'Form SH.M (303)'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPreviewOpen(true)}
                      className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{t.reports.printBtn}</span>
                    </button>
                  </div>
                </div>

                {/* Dossier 4 KPIs */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'العبء الفعلي (تدريس + إداري)' : 'Effective Load (Teach + Admin)'}
                    </div>
                    <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {formatNumberEn(
                        selectedSummary.administrative?.effectiveTeachingLoad ??
                          selectedSummary.teaching.coursesCount
                      )}
                      <span className="text-sm font-normal text-slate-500">
                        /{formatNumberEn(selectedSummary.teaching.maxCoursesPerLecturer)}
                      </span>
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums">
                      <span
                        className={
                          getLoadStatusText(
                            selectedSummary.administrative?.effectiveTeachingLoadStatus ??
                              selectedSummary.teaching.loadStatus,
                            isAr
                          ).cls
                        }
                      >
                        {formatNumberEn(selectedSummary.teaching.coursesCount)}{' '}
                        {isAr ? 'مقررات' : 'crs'} +{' '}
                        {formatNumberEn(selectedSummary.administrative?.courseEquivalentLoad ?? 0)}{' '}
                        {isAr ? 'إداري' : 'adm'}
                      </span>
                      {' · '}
                      <span className="text-slate-500">
                        {selectedSummary.teaching.passRatePct !== null
                          ? `${formatNumberEn(selectedSummary.teaching.passRatePct)}% ${isAr ? 'نجاح' : 'pass'}`
                          : `${formatNumberEn(selectedSummary.teaching.totalEnrollments)} ${isAr ? 'طالب' : 'stu'}`}
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'متوسط التقدير والحرف' : 'Mean Grade & Letter'}
                    </div>
                    <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {selectedSummary.teaching.averageScore !== null
                        ? `${formatNumberEn(selectedSummary.teaching.averageScore)}%`
                        : '—'}
                      {selectedSummary.teaching.averageLetterGrade && (
                        <span
                          className={`ms-2 text-lg font-bold ${getLetterGradeTextColor(
                            computeGpaLetterGrade(
                              selectedSummary.teaching.averageScore,
                              publicData?.academicParams
                            ).tone
                          )}`}
                        >
                          {selectedSummary.teaching.averageLetterGrade}
                        </span>
                      )}
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                      {isAr
                        ? `اكتمال الرصد: ${formatNumberEn(selectedSummary.teaching.gradeCompletionRatePct)}%`
                        : `Graded: ${formatNumberEn(selectedSummary.teaching.gradeCompletionRatePct)}%`}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'الانضباط والحضور الذكي' : 'Smart Lecture Attendance'}
                    </div>
                    <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {selectedSummary.attendance.averageAttendanceRatePct !== null
                        ? `${formatNumberEn(selectedSummary.attendance.averageAttendanceRatePct)}%`
                        : '—'}
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500">
                      {isAr
                        ? `${formatNumberEn(selectedSummary.attendance.finalizedSessions)} معتمدة · ${formatNumberEn(selectedSummary.attendance.pendingExcusesCount)} عذر معلق`
                        : `${formatNumberEn(selectedSummary.attendance.finalizedSessions)} finalized · ${formatNumberEn(selectedSummary.attendance.pendingExcusesCount)} excuses`}
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-3.5">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'الإشراف والتقارير الدورية' : 'Supervision & Reports'}
                    </div>
                    <div className="mt-1.5 text-xl font-semibold font-mono tabular-nums text-slate-900">
                      {selectedSummary.supervision.satisfactoryRatePct !== null
                        ? `${formatNumberEn(selectedSummary.supervision.satisfactoryRatePct)}%`
                        : '—'}
                    </div>
                    <div className="mt-1 text-[11px] font-mono tabular-nums">
                      <span
                        className={
                          getLoadStatusText(selectedSummary.supervision.loadStatus, isAr).cls
                        }
                      >
                        {formatNumberEn(selectedSummary.supervision.activeSupervisedCount)}/
                        {formatNumberEn(selectedSummary.supervision.maxConcurrentSupervisedStudents)}{' '}
                        {isAr ? 'نشط' : 'active'}
                      </span>
                      {' · '}
                      <span className="text-slate-500">
                        {formatNumberEn(selectedSummary.supervision.totalPeriodicReports)}{' '}
                        {isAr ? 'تقارير' : 'reports'}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Composite Performance Rate 4-Dimension Breakdown */}
                {selectedSummary.performanceRate && (
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-2.5">
                      <div>
                        <h4 className="text-xs font-semibold text-slate-900">
                          {isAr
                            ? 'مؤشر معدل الأداء المركب لعضو هيئة التدريس (4 محاور موزونة)'
                            : 'Composite Faculty Performance Rate (4 Weighted Dimensions)'}
                        </h4>
                        <p className="text-[11px] text-slate-500 mt-0.5">
                          {isAr
                            ? 'تُطبع الأوزان تلقائياً على المحاور المتاحة فعلياً لعضو هيئة التدريس وفق القرار رقم (501).'
                            : 'Normalized dynamically across applicable faculty activity dimensions under Decree 501.'}
                        </p>
                      </div>
                      <div className="text-end font-mono tabular-nums">
                        <span
                          className={`text-xl font-bold ${getRatingTextColor(
                            selectedSummary.performanceRate.ratingCode
                          )}`}
                        >
                          {formatNumberEn(selectedSummary.performanceRate.overallScorePct)}%
                        </span>
                        <span
                          className={`ms-2 text-xs font-sans font-bold ${getRatingTextColor(
                            selectedSummary.performanceRate.ratingCode
                          )}`}
                        >
                          {isAr
                            ? selectedSummary.performanceRate.ratingLabelAr
                            : selectedSummary.performanceRate.ratingLabelEn}
                        </span>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                      {[
                        {
                          labelAr: 'التدريس ونتائج المقررات (35%)',
                          labelEn: 'Teaching & Grading (35%)',
                          score: selectedSummary.performanceRate.teachingScorePct,
                          barCls: 'bg-emerald-700',
                        },
                        {
                          labelAr: 'انضباط الحضور والجلسات (25%)',
                          labelEn: 'Lecture Attendance (25%)',
                          score: selectedSummary.performanceRate.attendanceScorePct,
                          barCls: 'bg-sky-700',
                        },
                        {
                          labelAr: 'الإشراف والتقارير الدورية (25%)',
                          labelEn: 'Thesis Supervision (25%)',
                          score: selectedSummary.performanceRate.supervisionScorePct,
                          barCls: 'bg-teal-700',
                        },
                        {
                          labelAr: 'الالتزام بالأنصبة واللوائح (15%)',
                          labelEn: 'Decree 501 Compliance (15%)',
                          score: selectedSummary.performanceRate.complianceScorePct,
                          barCls: 'bg-slate-700',
                        },
                      ].map((dim, idx) => (
                        <div key={idx} className="rounded border border-slate-200 bg-slate-50/60 p-2.5 space-y-1.5">
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="text-slate-700 font-medium">
                              {isAr ? dim.labelAr : dim.labelEn}
                            </span>
                            <span className="font-mono tabular-nums font-bold text-slate-900">
                              {dim.score !== null ? `${formatNumberEn(dim.score)}%` : '—'}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full ${dim.barCls}`}
                              style={{ width: `${Math.max(0, Math.min(100, dim.score ?? 0))}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Charts Row */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {/* Letter Grade Distribution */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-semibold text-slate-900">
                        {isAr
                          ? 'توزيع التقديرات بالحروف في مقررات الأستاذ'
                          : 'Course Letter Grade Distribution'}
                      </h4>
                      <span className="text-[11px] font-mono text-slate-500">
                        {isAr ? 'القرار 501' : 'Decree 501'}
                      </span>
                    </div>
                    {selectedSummary.teaching.totalEnrollments === 0 ? (
                      <div className="h-48 flex items-center justify-center text-xs text-slate-600">
                        {isAr ? 'لا توجد درجات مقررات مسجلة' : 'No course grades recorded'}
                      </div>
                    ) : (
                      <div className="h-52 w-full" dir="ltr">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={letterChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="letter" tick={{ fontSize: 11, fill: '#334155' }} />
                            <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} />
                            <Tooltip
                              contentStyle={{
                                fontSize: '12px',
                                borderRadius: '8px',
                                borderColor: '#cbd5e1',
                              }}
                            />
                            <Bar dataKey="count" name={isAr ? 'عدد الطلبة' : 'Students'} radius={[4, 4, 0, 0]}>
                              {letterChartData.map((entry) => (
                                <Cell key={entry.letter} fill={entry.fill} />
                              ))}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>

                  {/* Course Outcomes or Thesis Completion Comparison */}
                  <div className="rounded-lg border border-slate-200 bg-white p-4">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-semibold text-slate-900">
                        {dossier.courses.length > 0
                          ? isAr
                            ? 'مقارنة النجاح والحضور واكتمال الرصد (%)'
                            : 'Pass vs. Attendance vs. Grade Completion (%)'
                          : isAr
                            ? 'تقدم الأطروحات مقابل نسبة الاستلال (%)'
                            : 'Thesis Completion vs. Plagiarism (%)'}
                      </h4>
                    </div>
                    {(dossier.courses.length > 0 ? courseOutcomesChartData : thesisOutcomesChartData).length === 0 ? (
                      <div className="h-48 flex items-center justify-center text-xs text-slate-600">
                        {isAr ? 'لا توجد بيانات مقارنة متاحة' : 'No comparison data available'}
                      </div>
                    ) : dossier.courses.length > 0 ? (
                      <div className="h-52 w-full" dir="ltr">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={courseOutcomesChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} />
                            <Tooltip
                              contentStyle={{
                                fontSize: '12px',
                                borderRadius: '8px',
                                borderColor: '#cbd5e1',
                              }}
                            />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar
                              dataKey="passRate"
                              name={isAr ? 'النجاح %' : 'Pass %'}
                              fill="#065f46"
                              radius={[3, 3, 0, 0]}
                            />
                            <Bar
                              dataKey="attendanceRate"
                              name={isAr ? 'الحضور %' : 'Attendance %'}
                              fill="#0284c7"
                              radius={[3, 3, 0, 0]}
                            />
                            <Bar
                              dataKey="completionRate"
                              name={isAr ? 'اكتمال الرصد %' : 'Graded %'}
                              fill="#0f766e"
                              radius={[3, 3, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    ) : (
                      <div className="h-52 w-full" dir="ltr">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={thesisOutcomesChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#334155' }} />
                            <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} />
                            <Tooltip
                              contentStyle={{
                                fontSize: '12px',
                                borderRadius: '8px',
                                borderColor: '#cbd5e1',
                              }}
                            />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar
                              dataKey="completionPct"
                              name={isAr ? 'الإنجاز %' : 'Completion %'}
                              fill="#065f46"
                              radius={[3, 3, 0, 0]}
                            />
                            <Bar
                              dataKey="plagiarismPct"
                              name={isAr ? 'الاستلال %' : 'Plagiarism %'}
                              fill="#d97706"
                              radius={[3, 3, 0, 0]}
                            />
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                    )}
                  </div>
                </div>

                {/* Course Performance Table */}
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-slate-900">
                      {isAr ? 'أداء المقررات الدراسية وسير الرصد' : 'Course Teaching & Grading Pipeline'}
                    </h4>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {formatNumberEn(dossier.courses.length)} {isAr ? 'مقررات' : 'courses'}
                    </span>
                  </div>
                  {dossier.courses.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {isAr
                        ? 'لا توجد مقررات مسندة لهذا الأستاذ في النطاق المحدد.'
                        : 'No courses assigned to this faculty member in the selected scope.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'المقرر' : 'Course'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'الطلبة' : 'Enrolled'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'النجاح' : 'Pass %'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">
                              {isAr ? 'المتوسط / الحرف' : 'Avg / Letter'}
                            </th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'مسار الاعتماد' : 'Pipeline'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'الحضور' : 'Attendance'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {dossier.courses.map((c) => (
                            <tr key={c.courseId} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3">
                                <div className="font-medium text-slate-900">
                                  <span className="font-mono text-slate-500 me-1.5">{c.code}</span>
                                  {isAr ? c.titleAr : c.titleEn}
                                </div>
                                <div className="text-[11px] text-slate-500">
                                  {isAr ? c.departmentNameAr : c.departmentNameEn} ·{' '}
                                  {formatNumberEn(c.credits)} {isAr ? 'وحدات' : 'cr.'}
                                  {c.isRemedial ? (isAr ? ' · استدراكي' : ' · Remedial') : ''}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                <div>{formatNumberEn(c.enrolledCount)}</div>
                                {c.barredCount > 0 && (
                                  <div className="text-[10px] text-red-700">
                                    {formatNumberEn(c.barredCount)} {isAr ? 'محروم' : 'barred'}
                                  </div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                {c.passRatePct !== null ? `${formatNumberEn(c.passRatePct)}%` : '—'}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                {c.averageScore !== null ? (
                                  <span>
                                    {formatNumberEn(c.averageScore)}%{' '}
                                    <span className="font-bold text-emerald-800">
                                      ({c.averageLetterGrade || '—'})
                                    </span>
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums text-[11px] text-slate-600">
                                <div>{formatNumberEn(c.gradeCompletionRatePct)}%</div>
                                <div className="text-[10px] text-slate-500">
                                  {isAr
                                    ? `مقفل ${formatNumberEn(c.gradeStatusBreakdown.lockedByCollege)} · مسودة ${formatNumberEn(c.gradeStatusBreakdown.draft)}`
                                    : `Lck ${formatNumberEn(c.gradeStatusBreakdown.lockedByCollege)} · Drf ${formatNumberEn(c.gradeStatusBreakdown.draft)}`}
                                </div>
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                <div>
                                  {c.averageAttendanceRatePct !== null
                                    ? `${formatNumberEn(c.averageAttendanceRatePct)}%`
                                    : '—'}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {formatNumberEn(c.finalizedSessions)}/{formatNumberEn(c.totalSessions)}{' '}
                                  {isAr ? 'جلسات' : 'sess.'}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Thesis Supervision Table */}
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
                    <h4 className="text-sm font-semibold text-slate-900">
                      {isAr ? 'الإشراف على الرسائل والأطروحات العلمية' : 'Thesis & Dissertation Supervision'}
                    </h4>
                    <span className="text-xs font-mono tabular-nums text-slate-500">
                      {formatNumberEn(dossier.theses.length)} {isAr ? 'رسائل' : 'theses'}
                    </span>
                  </div>
                  {dossier.theses.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {isAr
                        ? 'لا توجد رسائل علمية مسندة للإشراف حالياً.'
                        : 'No supervised theses or dissertations recorded.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الباحث' : 'Candidate'}</th>
                            <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'عنوان البحث والدرجة' : 'Title & Track'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'الاستلال %' : 'Plag %'}</th>
                            <th scope="col" className="py-2.5 px-2 text-center">{isAr ? 'التقارير / الإنجاز' : 'Reports'}</th>
                            <th scope="col" className="py-2.5 px-2 text-start">{isAr ? 'المرحلة / الحكم' : 'Status / Verdict'}</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {dossier.theses.map((th) => {
                            const plagOver =
                              th.plagiarismPct !== null &&
                              th.plagiarismPct > dossier.limits.plagiarismCeilingPct;
                            return (
                              <tr key={th.thesisId} className="hover:bg-slate-50/70">
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-slate-900">
                                    {isAr ? th.studentNameAr : th.studentNameEn}
                                  </div>
                                  <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2">
                                    <span>{th.registrationNo}</span>
                                    {onOpenStudentProfile && (
                                      <button
                                        type="button"
                                        onClick={() => onOpenStudentProfile(th.studentId)}
                                        className="inline-flex items-center gap-0.5 text-emerald-800 hover:underline font-sans"
                                      >
                                        <span>{isAr ? 'الملف' : 'File'}</span>
                                        <ExternalLink className="w-3 h-3" />
                                      </button>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-3">
                                  <div className="font-medium text-slate-800 line-clamp-2">
                                    {isAr ? th.titleAr : th.titleEn}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {isAr
                                      ? DEGREE_TRACK_LABELS[th.degreeTrack]?.ar
                                      : DEGREE_TRACK_LABELS[th.degreeTrack]?.en}
                                    {' · '}
                                    {th.roleType === 'PRIMARY'
                                      ? isAr
                                        ? 'مشرف رئيسي'
                                        : 'Primary'
                                      : isAr
                                        ? 'مشرف مساعد'
                                        : 'Co-Supervisor'}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                  {th.plagiarismPct !== null ? (
                                    <span className={plagOver ? 'text-red-700 font-bold' : 'text-slate-800'}>
                                      {formatNumberEn(th.plagiarismPct)}%
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                  <div>{formatNumberEn(th.periodicReportsCount)}</div>
                                  {th.latestCompletionPct !== null && (
                                    <div className="text-[10px] text-slate-500">
                                      {formatNumberEn(th.latestCompletionPct)}%
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 text-xs">
                                  <span className="text-slate-800 font-medium">
                                    {th.verdict
                                      ? isAr
                                        ? VERDICT_LABELS[th.verdict]?.ar
                                        : VERDICT_LABELS[th.verdict]?.en
                                      : isAr
                                        ? LIFECYCLE_LABELS[th.currentState]?.ar
                                        : LIFECYCLE_LABELS[th.currentState]?.en}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Administrative Duties & Workload Credit Section */}
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                        <Briefcase className="w-4 h-4 text-emerald-800 shrink-0" />
                        <span>
                          {isAr
                            ? 'المهام والأعباء الإدارية المحتسبة ضمن النصاب'
                            : 'Administrative Duties & Workload Credit'}
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                        {isAr
                          ? `المكافئ التدريسي النشط: ${formatNumberEn(selectedSummary.administrative?.courseEquivalentLoad ?? 0)} مقرر · ${formatNumberEn(selectedSummary.administrative?.weeklyHours ?? 0)} ساعة/أسبوع · الإجمالي الفعلي: ${formatNumberEn(selectedSummary.administrative?.effectiveTeachingLoad ?? selectedSummary.teaching.coursesCount)}/${formatNumberEn(selectedSummary.teaching.maxCoursesPerLecturer)}`
                          : `Active Admin Equiv: ${formatNumberEn(selectedSummary.administrative?.courseEquivalentLoad ?? 0)} courses · ${formatNumberEn(selectedSummary.administrative?.weeklyHours ?? 0)} hrs/wk · Effective Load: ${formatNumberEn(selectedSummary.administrative?.effectiveTeachingLoad ?? selectedSummary.teaching.coursesCount)}/${formatNumberEn(selectedSummary.teaching.maxCoursesPerLecturer)}`}
                      </p>
                    </div>
                    {canManageAdminDuties && (
                      <button
                        type="button"
                        onClick={() => {
                          setAdminFeedback(null);
                          setAdminModalOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{isAr ? 'إسناد مهمة إدارية' : 'Assign Admin Duty'}</span>
                      </button>
                    )}
                  </div>

                  {adminFeedback && (
                    <div
                      className={`px-4 py-2 text-xs border-b ${
                        adminFeedback.type === 'ok'
                          ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                          : 'bg-red-50 border-red-200 text-red-900'
                      }`}
                    >
                      {adminFeedback.msg}
                    </div>
                  )}

                  {(dossier.adminDuties ?? []).length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-500">
                      {isAr
                        ? 'لا توجد مهام إدارية أو لجان مسندة لهذا العضو حالياً.'
                        : 'No administrative duties or committee assignments recorded.'}
                    </div>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                            <th scope="col" className="py-2.5 px-3 text-start">
                              {isAr ? 'المهمة الإدارية والقرار' : 'Duty & Decree'}
                            </th>
                            <th scope="col" className="py-2.5 px-2 text-center">
                              {isAr ? 'المعادل التدريسي' : 'Course Equiv.'}
                            </th>
                            <th scope="col" className="py-2.5 px-2 text-center">
                              {isAr ? 'ساعات/أسبوع' : 'Hrs/Wk'}
                            </th>
                            <th scope="col" className="py-2.5 px-2 text-center">
                              {isAr ? 'الفترة والحالة' : 'Period & Status'}
                            </th>
                            {canManageAdminDuties && (
                              <th scope="col" className="py-2.5 px-2 text-center">
                                {isAr ? 'إجراء' : 'Action'}
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {(dossier.adminDuties ?? []).map((duty) => (
                            <tr key={duty.id} className="hover:bg-slate-50/70">
                              <td className="py-2.5 px-3">
                                <div className="font-medium text-slate-900">
                                  {isAr ? duty.titleAr : duty.titleEn}
                                </div>
                                <div className="text-[11px] text-slate-500 font-mono">
                                  {isAr
                                    ? ADMIN_DUTY_TEMPLATES[duty.dutyType]?.labelAr
                                    : ADMIN_DUTY_TEMPLATES[duty.dutyType]?.labelEn}{' '}
                                  · {duty.decreeRef}
                                </div>
                                {duty.notes && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">{duty.notes}</div>
                                )}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums font-semibold text-emerald-900">
                                {formatNumberEn(duty.courseEquivalentLoad)}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums text-slate-700">
                                {formatNumberEn(duty.weeklyHours)}
                              </td>
                              <td className="py-2.5 px-2 text-center font-mono tabular-nums">
                                <div className="text-[11px] text-slate-600">
                                  {duty.startDate}
                                  {duty.endDate ? ` → ${duty.endDate}` : ''}
                                </div>
                                <div
                                  className={`text-[11px] font-semibold ${
                                    duty.isActive ? 'text-emerald-800' : 'text-slate-500'
                                  }`}
                                >
                                  {duty.isActive
                                    ? isAr
                                      ? 'نشطة ومحتسبة'
                                      : 'Active'
                                    : isAr
                                      ? 'موقوفة'
                                      : 'Inactive'}
                                </div>
                              </td>
                              {canManageAdminDuties && (
                                <td className="py-2.5 px-2 text-center">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleToggleAdminDutyActive(duty.id, !duty.isActive)
                                      }
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                    >
                                      {duty.isActive
                                        ? isAr
                                          ? 'إنهاء'
                                          : 'End'
                                        : isAr
                                          ? 'تفعيل'
                                          : 'Activate'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleRemoveAdminDuty(duty.id)}
                                      title={isAr ? 'حذف التكليف' : 'Remove duty'}
                                      className="rounded border border-red-200 bg-white p-1 text-red-700 hover:bg-red-50"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>

                {/* Decree 501 Compliance Checklist & Recent Audit Actions */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-900">
                      {isAr ? 'فحص الالتزام التنظيمي (القرار 501)' : 'Decree 501 Compliance Checks'}
                    </h4>
                    <ul className="divide-y divide-slate-100 text-xs">
                      {[
                        {
                          ok:
                            (selectedSummary.administrative?.effectiveTeachingLoadStatus ??
                              selectedSummary.teaching.loadStatus) !== 'EXCEEDS_CAP',
                          labelAr: `العبء التدريسي الفعلي (${formatNumberEn(selectedSummary.teaching.coursesCount)} مقررات + ${formatNumberEn(selectedSummary.administrative?.courseEquivalentLoad ?? 0)} إداري = ${formatNumberEn(selectedSummary.administrative?.effectiveTeachingLoad ?? selectedSummary.teaching.coursesCount)} / ${formatNumberEn(dossier.limits.maxCoursesPerLecturer)})`,
                          labelEn: `Effective Teaching Cap (${formatNumberEn(selectedSummary.teaching.coursesCount)} cr + ${formatNumberEn(selectedSummary.administrative?.courseEquivalentLoad ?? 0)} adm = ${formatNumberEn(selectedSummary.administrative?.effectiveTeachingLoad ?? selectedSummary.teaching.coursesCount)} / ${formatNumberEn(dossier.limits.maxCoursesPerLecturer)})`,
                        },
                        {
                          ok: selectedSummary.supervision.loadStatus !== 'EXCEEDS_CAP',
                          labelAr: `نصاب الإشراف النشط (${formatNumberEn(selectedSummary.supervision.activeSupervisedCount)} / ${formatNumberEn(dossier.limits.maxConcurrentSupervisedStudents)})`,
                          labelEn: `Active Supervision Cap (${formatNumberEn(selectedSummary.supervision.activeSupervisedCount)} / ${formatNumberEn(dossier.limits.maxConcurrentSupervisedStudents)})`,
                        },
                        {
                          ok: selectedSummary.teaching.pendingDraftGrades === 0,
                          labelAr: `درجات مسودة غير محالة (${formatNumberEn(selectedSummary.teaching.pendingDraftGrades)})`,
                          labelEn: `Unsubmitted Draft Grades (${formatNumberEn(selectedSummary.teaching.pendingDraftGrades)})`,
                        },
                        {
                          ok: selectedSummary.attendance.openSessions === 0,
                          labelAr: `جلسات حضور مفتوحة (${formatNumberEn(selectedSummary.attendance.openSessions)})`,
                          labelEn: `Open Unfinalized Sessions (${formatNumberEn(selectedSummary.attendance.openSessions)})`,
                        },
                        {
                          ok: selectedSummary.attendance.pendingExcusesCount === 0,
                          labelAr: `أعذار غياب بانتظار البت (${formatNumberEn(selectedSummary.attendance.pendingExcusesCount)})`,
                          labelEn: `Pending Excuse Petitions (${formatNumberEn(selectedSummary.attendance.pendingExcusesCount)})`,
                        },
                        {
                          ok: selectedSummary.supervision.plagiarismViolationsCount === 0,
                          labelAr: `تجاوز سقف الاستلال (> ${formatNumberEn(dossier.limits.plagiarismCeilingPct)}%)`,
                          labelEn: `Plagiarism > ${formatNumberEn(dossier.limits.plagiarismCeilingPct)}% Violations (${formatNumberEn(selectedSummary.supervision.plagiarismViolationsCount)})`,
                        },
                      ].map((chk, idx) => (
                        <li key={idx} className="py-2 flex items-center justify-between gap-2">
                          <span className="text-slate-700">{isAr ? chk.labelAr : chk.labelEn}</span>
                          {chk.ok ? (
                            <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>{isAr ? 'متوافق' : 'OK'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-amber-800 font-semibold">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>{isAr ? 'يتطلب إجراء' : 'Attention'}</span>
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
                    <h4 className="text-xs font-semibold text-slate-900">
                      {isAr ? 'أحدث الإجراءات الأكاديمية الموثقة' : 'Recent Documented Academic Actions'}
                    </h4>
                    {dossier.recentAuditActions.length === 0 ? (
                      <p className="text-xs text-slate-600 py-4 text-center">
                        {isAr ? 'لا توجد إجراءات مسجلة في سجل التدقيق.' : 'No audit actions recorded.'}
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-100 text-xs max-h-60 overflow-y-auto">
                        {dossier.recentAuditActions.map((a) => (
                          <li key={a.id} className="py-2 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-mono font-semibold text-slate-900 text-[11px]">
                                {a.action}
                              </span>
                              <span className="font-mono text-[10px] text-slate-600">
                                {formatDateTimeEn(a.createdAt, isAr, {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {a.entityType} · <span className="font-mono">{a.entityId}</span>
                              {a.decreeRef ? ` · ${a.decreeRef}` : ''}
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
          </>
        )}
      </div>

      {/* Dedicated Hidden A4 Print Sheet */}
      {dossier && (
        <FacultyPerformancePrintSheet
          dossier={dossier}
          termCodeFilter={termFilter}
          isAr={isAr}
          visualIdentity={visualIdentity}
          actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
          actorRoleLabel={
            isAr
              ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
              : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
          }
          includedSections={includedSections}
          previewMode={false}
        />
      )}

      {/* Print Preview Modal */}
      {dossier && (
        <PrintPreviewModal
          isOpen={printPreviewOpen}
          onClose={() => setPrintPreviewOpen(false)}
          onPrint={() => {
            setPrintActive(true);
            window.requestAnimationFrame(() => {
              window.requestAnimationFrame(() => {
                window.print();
              });
            });
          }}
          title={
            isAr
              ? `معاينة طباعة تقرير أداء الأستاذ — ${dossier.summary.fullNameAr}`
              : `Print Preview — Faculty Performance (${dossier.summary.fullNameEn})`
          }
          subtitle={
            isAr
              ? `المقررات: ${formatNumberEn(dossier.courses.length)} · الإشراف: ${formatNumberEn(dossier.theses.length)}`
              : `Courses: ${formatNumberEn(dossier.courses.length)} · Theses: ${formatNumberEn(dossier.theses.length)}`
          }
          isAr={isAr}
          sections={printSectionOptions}
          includedSections={includedSections}
          onToggleSection={(id) =>
            setIncludedSections((prev) => ({
              ...prev,
              [id as FacultyReportSectionId]: prev[id as FacultyReportSectionId] === false,
            }))
          }
          onSelectAll={() =>
            setIncludedSections({
              letterhead: true,
              identity: true,
              kpis: true,
              courses: true,
              theses: true,
              adminDuties: true,
              compliance: true,
              signoff: true,
              pageNumbers: true,
            })
          }
          onResetDefault={() => setIncludedSections(DEFAULT_FACULTY_REPORT_SECTIONS)}
          pageSummaryText={isAr ? 'تقرير أداء عضو هيئة تدريس · A4' : 'Faculty Performance · A4'}
        >
          <FacultyPerformancePrintSheet
            dossier={dossier}
            termCodeFilter={termFilter}
            isAr={isAr}
            visualIdentity={visualIdentity}
            actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
            actorRoleLabel={
              isAr
                ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
            }
            includedSections={includedSections}
            previewMode={true}
          />
        </PrintPreviewModal>
      )}

      {/* Assign Administrative Duty Modal */}
      {adminModalOpen && selectedSummary && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="assign-admin-duty-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setAdminModalOpen(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setAdminModalOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <div>
                <h3 id="assign-admin-duty-title" className="text-sm font-semibold text-slate-900">
                  {isAr ? 'إسناد مهمة إدارية واحتسابها ضمن النصاب' : 'Assign Administrative Workload Duty'}
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  {isAr ? selectedSummary.fullNameAr : selectedSummary.fullNameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdminModalOpen(false)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleAssignAdminDuty} className="p-5 space-y-3.5 text-xs">
              <div>
                <label htmlFor="faculty-duty-type" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'تصنيف المهمة الإدارية' : 'Duty Classification'}
                </label>
                <select
                  id="faculty-duty-type"
                  value={adminForm.dutyType}
                  onChange={(e) => {
                    const nextType = e.target.value as FacultyAdminDutyType;
                    const tpl = ADMIN_DUTY_TEMPLATES[nextType];
                    setAdminForm((prev) => ({
                      ...prev,
                      dutyType: nextType,
                      titleAr: tpl.labelAr,
                      titleEn: tpl.labelEn,
                      courseEquivalentLoad: String(tpl.defaultEquiv),
                      weeklyHours: String(tpl.defaultHours),
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {(Object.keys(ADMIN_DUTY_TEMPLATES) as FacultyAdminDutyType[]).map((k) => (
                    <option key={k} value={k}>
                      {isAr
                        ? `${ADMIN_DUTY_TEMPLATES[k].labelAr} (${ADMIN_DUTY_TEMPLATES[k].defaultEquiv} مقرر)`
                        : `${ADMIN_DUTY_TEMPLATES[k].labelEn} (${ADMIN_DUTY_TEMPLATES[k].defaultEquiv} course eq.)`}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="faculty-duty-title-ar" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'المسمى بالعربية' : 'Arabic Title'}
                  </label>
                  <input
                    id="faculty-duty-title-ar"
                    required
                    type="text"
                    value={adminForm.titleAr}
                    onChange={(e) => setAdminForm((prev) => ({ ...prev, titleAr: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="faculty-duty-title-en" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'المسمى بالإنجليزية' : 'English Title'}
                  </label>
                  <input
                    id="faculty-duty-title-en"
                    required
                    type="text"
                    value={adminForm.titleEn}
                    onChange={(e) => setAdminForm((prev) => ({ ...prev, titleEn: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="faculty-duty-course-eq" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'معادل المقررات' : 'Course Equivalent'}
                  </label>
                  <input
                    id="faculty-duty-course-eq"
                    required
                    type="number"
                    min="0.25"
                    max="4"
                    step="0.25"
                    value={adminForm.courseEquivalentLoad}
                    onChange={(e) =>
                      setAdminForm((prev) => ({ ...prev, courseEquivalentLoad: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="faculty-duty-weekly-hours" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'ساعات أسبوعياً' : 'Hours / Week'}
                  </label>
                  <input
                    id="faculty-duty-weekly-hours"
                    required
                    type="number"
                    min="1"
                    max="40"
                    value={adminForm.weeklyHours}
                    onChange={(e) =>
                      setAdminForm((prev) => ({ ...prev, weeklyHours: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="faculty-duty-decree-ref" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم القرار' : 'Decree Ref.'}
                  </label>
                  <input
                    id="faculty-duty-decree-ref"
                    required
                    type="text"
                    placeholder="DEC-501-ADM-2026"
                    value={adminForm.decreeRef}
                    onChange={(e) =>
                      setAdminForm((prev) => ({ ...prev, decreeRef: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="faculty-duty-start-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ المباشرة' : 'Start Date'}
                  </label>
                  <input
                    id="faculty-duty-start-date"
                    required
                    type="date"
                    value={adminForm.startDate}
                    onChange={(e) =>
                      setAdminForm((prev) => ({ ...prev, startDate: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="faculty-duty-end-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ الانتهاء (اختياري)' : 'End Date (Optional)'}
                  </label>
                  <input
                    id="faculty-duty-end-date"
                    type="date"
                    value={adminForm.endDate}
                    onChange={(e) => setAdminForm((prev) => ({ ...prev, endDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="faculty-duty-notes" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات التكليف' : 'Assignment Notes'}
                </label>
                <input
                  id="faculty-duty-notes"
                  type="text"
                  value={adminForm.notes}
                  onChange={(e) => setAdminForm((prev) => ({ ...prev, notes: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900"
                />
              </div>

              {(() => {
                const baseEff =
                  selectedSummary.administrative?.effectiveTeachingLoad ??
                  selectedSummary.teaching.coursesCount;
                const projected = Number(
                  (baseEff + (Number(adminForm.courseEquivalentLoad) || 0)).toFixed(2)
                );
                const cap = selectedSummary.teaching.maxCoursesPerLecturer;
                const over = projected > cap;
                return (
                  <div
                    className={`rounded-lg border px-3 py-2 text-[11px] font-mono tabular-nums ${
                      over
                        ? 'border-amber-300 bg-amber-50 text-amber-900'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    {isAr
                      ? `العبء المتوقع بعد التكليف: ${formatNumberEn(projected)} / ${formatNumberEn(cap)} (حالياً ${formatNumberEn(baseEff)})${over ? ' — سيتجاوز النصاب اللائحي' : ''}`
                      : `Projected Effective Load: ${formatNumberEn(projected)} / ${formatNumberEn(cap)} (current ${formatNumberEn(baseEff)})${over ? ' — exceeds statutory cap' : ''}`}
                  </div>
                );
              })()}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setAdminModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={adminSaving}
                  className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {adminSaving
                    ? isAr
                      ? 'جارٍ الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'اعتماد وإسناد المهمة'
                      : 'Assign & Count Load'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
