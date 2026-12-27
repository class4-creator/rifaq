import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpenCheck,
  Calendar,
  CalendarPlus,
  CalendarRange,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  GitCommitHorizontal,
  GraduationCap,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Unlock,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AcademicTermRecord,
  AcademicTermSeason,
  AcademicTermStatus,
  AcademicTermWorkspaceResponse,
  RoleCode,
  TermMilestonePillar,
  TermReadinessReport,
  TermWindowEvaluation,
  TermWindowType,
  WindowPhaseStatus,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { SearchableSelect } from '../ui/SearchableSelect';
import { ExamDefenseRoomScheduler } from './ExamDefenseRoomScheduler';

interface AcademicCalendarConsoleProps {
  onDataChanged?: () => void;
}

const SEASON_META: Record<
  AcademicTermSeason,
  { ar: string; en: string; badgeClass: string }
> = {
  FALL: {
    ar: 'خريف',
    en: 'Fall',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  SPRING: {
    ar: 'ربيع',
    en: 'Spring',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  SUMMER: {
    ar: 'صيف (اختياري)',
    en: 'Summer (Optional)',
    badgeClass: 'border-sky-300 bg-sky-50 text-sky-900',
  },
};

const STATUS_META: Record<
  AcademicTermStatus,
  { ar: string; en: string; badgeClass: string; order: number }
> = {
  PLANNING: {
    ar: 'قيد التخطيط',
    en: 'Planning',
    badgeClass: 'border-slate-300 bg-slate-100 text-slate-800',
    order: 1,
  },
  ADMISSIONS_OPEN: {
    ar: 'القبول مفتوح',
    en: 'Admissions Open',
    badgeClass: 'border-sky-300 bg-sky-50 text-sky-900',
    order: 2,
  },
  REGISTRATION_OPEN: {
    ar: 'التسجيل مفتوح',
    en: 'Registration Open',
    badgeClass: 'border-indigo-300 bg-indigo-50 text-indigo-900',
    order: 3,
  },
  IN_PROGRESS: {
    ar: 'قيد الدراسة والبحث',
    en: 'In Progress',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
    order: 4,
  },
  EXAMS_GRADING: {
    ar: 'الامتحانات ورصد الدرجات',
    en: 'Exams & Grading',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
    order: 5,
  },
  CLOSED: {
    ar: 'مغلق رسمياً',
    en: 'Closed',
    badgeClass: 'border-rose-300 bg-rose-50 text-rose-900',
    order: 6,
  },
  ARCHIVED: {
    ar: 'مؤرشف نهائياً',
    en: 'Archived',
    badgeClass: 'border-slate-300 bg-slate-200 text-slate-700',
    order: 7,
  },
};

const ALLOWED_TRANSITIONS: Record<AcademicTermStatus, AcademicTermStatus[]> = {
  PLANNING: ['ADMISSIONS_OPEN', 'REGISTRATION_OPEN', 'IN_PROGRESS'],
  ADMISSIONS_OPEN: ['PLANNING', 'REGISTRATION_OPEN', 'IN_PROGRESS', 'CLOSED'],
  REGISTRATION_OPEN: ['ADMISSIONS_OPEN', 'IN_PROGRESS', 'EXAMS_GRADING', 'CLOSED'],
  IN_PROGRESS: ['REGISTRATION_OPEN', 'EXAMS_GRADING', 'CLOSED'],
  EXAMS_GRADING: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: ['ARCHIVED'],
  ARCHIVED: [],
};

const PILLAR_META: Record<
  TermMilestonePillar,
  {
    titleAr: string;
    titleEn: string;
    subtitleAr: string;
    subtitleEn: string;
    icon: React.ComponentType<{ className?: string }>;
  }
> = {
  ADMISSIONS_REGISTRATION: {
    titleAr: 'القبول والتسجيل والإضافة والسحب',
    titleEn: 'Admissions, Registration & Add/Drop',
    subtitleAr: 'بوابات استقطاب الطلبة وتسجيل المقررات الدراسية',
    subtitleEn: 'Intake gating, course registration, and add/drop controls',
    icon: CalendarRange,
  },
  SUSPENSION_WITHDRAWAL: {
    titleAr: 'إيقاف القيد وسحب الملف',
    titleEn: 'Suspension & Withdrawal Deadlines',
    subtitleAr: 'المهل النظامية لإيقاف القيد الفصلي أو سحب الملف وفق القرار 501',
    subtitleEn: 'Statutory cutoffs for semester suspension petitions and withdrawal',
    icon: Clock,
  },
  ATTENDANCE_GRADING: {
    titleAr: 'الدراسة والحضور الذكي واعتماد الدرجات',
    titleEn: 'Classes, Smart Attendance & Grade Lock',
    subtitleAr: 'جلسات الحضور ومهل الرصد من الأستاذ والقسم والقفل النهائي بالكلية',
    subtitleEn: 'Attendance finalization and three-tier grade submission & lock windows',
    icon: BookOpenCheck,
  },
  THESIS_DEFENSE: {
    titleAr: 'الرسائل العلمية والتقارير والمناقشات',
    titleEn: 'Thesis Periodic Reports & Defense',
    subtitleAr: 'نافذة تقارير المتابعة الدورية للمشرف ومهلة جدولة لجان الفايفا',
    subtitleEn: 'Supervisor periodic reporting window and viva defense scheduling deadline',
    icon: GraduationCap,
  },
};

const PHASE_BADGE: Record<
  WindowPhaseStatus,
  { ar: string; en: string; className: string }
> = {
  OPEN: {
    ar: 'مفتوح الآن',
    en: 'Open Now',
    className: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  CLOSING_SOON: {
    ar: 'يغلق قريباً',
    en: 'Closing Soon',
    className: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  UPCOMING: {
    ar: 'قادم',
    en: 'Upcoming',
    className: 'border-sky-300 bg-sky-50 text-sky-900',
  },
  CLOSED: {
    ar: 'مغلق',
    en: 'Closed',
    className: 'border-slate-300 bg-slate-100 text-slate-600',
  },
};

const WINDOW_LABELS: Record<TermWindowType, { ar: string; en: string }> = {
  ADMISSIONS: { ar: 'القبول الإلكتروني', en: 'Online Admissions' },
  REGISTRATION: { ar: 'تسجيل المقررات', en: 'Course Registration' },
  ADD_DROP: { ar: 'الإضافة والسحب', en: 'Course Add / Drop' },
  SUSPENSION: { ar: 'إيقاف القيد الفصلي', en: 'Semester Suspension' },
  WITHDRAWAL: { ar: 'سحب الملف النهائي', en: 'Permanent Withdrawal' },
  ATTENDANCE_MANAGE: { ar: 'الحضور الذكي والاعتماد', en: 'Smart Attendance Finalize' },
  GRADE_ENTRY: { ar: 'رصد واعتماد الدرجات', en: 'Grade Entry & Dept Approval' },
  GRADE_LOCK: { ar: 'القفل النهائي بالكلية', en: 'College Final Grade Lock' },
  PERIODIC_REPORT: { ar: 'التقارير الدورية للرسائل', en: 'Periodic Thesis Reports' },
  DEFENSE_SCHEDULE: { ar: 'جدولة المناقشات', en: 'Defense Scheduling' },
};

interface TermFormState {
  code: string;
  academicYear: string;
  season: AcademicTermSeason;
  labelAr: string;
  labelEn: string;
  startDate: string;
  endDate: string;
  admissionsStart: string;
  admissionsEnd: string;
  registrationStart: string;
  registrationEnd: string;
  addDropEnd: string;
  suspensionDeadline: string;
  withdrawalDeadline: string;
  classesStart: string;
  classesEnd: string;
  attendanceFinalizeDeadline: string;
  finalExamsStart: string;
  finalExamsEnd: string;
  gradeEntryDeadline: string;
  gradeLockDeadline: string;
  periodicReportStart: string;
  periodicReportEnd: string;
  defenseSchedulingDeadline: string;
  decreeRef: string;
  notes: string;
  initialStatus: AcademicTermStatus;
  setAsCurrent: boolean;
}

function addMonthsIso(iso: string, months: number): string {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return iso;
  const d = new Date(Date.UTC(parts[0], parts[1] - 1 + months, parts[2]));
  return d.toISOString().slice(0, 10);
}

function buildDefaultForm(season: AcademicTermSeason = 'FALL'): TermFormState {
  const currentYear = new Date().getUTCFullYear();
  const baseYear = season === 'FALL' ? currentYear : currentYear + 1;
  const fallYear = season === 'FALL' ? baseYear : baseYear - 1;
  const springYear = fallYear + 1;
  return {
    code: `${baseYear}-${season}`,
    academicYear: `${fallYear}-${springYear}`,
    season,
    labelAr: season === 'FALL' ? `خريف ${baseYear}` : season === 'SPRING' ? `ربيع ${baseYear}` : `صيف ${baseYear}`,
    labelEn: season === 'FALL' ? `Fall ${baseYear}` : season === 'SPRING' ? `Spring ${baseYear}` : `Summer ${baseYear}`,
    startDate: `${fallYear}-09-01`,
    endDate: `${springYear}-02-15`,
    admissionsStart: `${fallYear}-08-01`,
    admissionsEnd: `${fallYear}-09-18`,
    registrationStart: `${fallYear}-09-05`,
    registrationEnd: `${fallYear}-09-25`,
    addDropEnd: `${fallYear}-10-05`,
    suspensionDeadline: `${fallYear}-11-15`,
    withdrawalDeadline: `${fallYear}-12-15`,
    classesStart: `${fallYear}-09-20`,
    classesEnd: `${springYear}-01-12`,
    attendanceFinalizeDeadline: `${springYear}-01-18`,
    finalExamsStart: `${springYear}-01-15`,
    finalExamsEnd: `${springYear}-01-30`,
    gradeEntryDeadline: `${springYear}-02-05`,
    gradeLockDeadline: `${springYear}-02-12`,
    periodicReportStart: `${fallYear}-10-15`,
    periodicReportEnd: `${springYear}-01-25`,
    defenseSchedulingDeadline: `${springYear}-02-01`,
    decreeRef: '',
    notes: '',
    initialStatus: 'PLANNING',
    setAsCurrent: false,
  };
}

function termToForm(term: AcademicTermRecord): TermFormState {
  return {
    code: term.code,
    academicYear: term.academicYear,
    season: term.season,
    labelAr: term.labelAr,
    labelEn: term.labelEn,
    startDate: term.startDate,
    endDate: term.endDate,
    admissionsStart: term.admissionsStart,
    admissionsEnd: term.admissionsEnd,
    registrationStart: term.registrationStart,
    registrationEnd: term.registrationEnd,
    addDropEnd: term.addDropEnd,
    suspensionDeadline: term.suspensionDeadline,
    withdrawalDeadline: term.withdrawalDeadline,
    classesStart: term.classesStart,
    classesEnd: term.classesEnd,
    attendanceFinalizeDeadline: term.attendanceFinalizeDeadline,
    finalExamsStart: term.finalExamsStart,
    finalExamsEnd: term.finalExamsEnd,
    gradeEntryDeadline: term.gradeEntryDeadline,
    gradeLockDeadline: term.gradeLockDeadline,
    periodicReportStart: term.periodicReportStart,
    periodicReportEnd: term.periodicReportEnd,
    defenseSchedulingDeadline: term.defenseSchedulingDeadline,
    decreeRef: term.decreeRef || '',
    notes: term.notes || '',
    initialStatus: term.status,
    setAsCurrent: term.isCurrent,
  };
}

function buildShiftedCloneForm(source: AcademicTermRecord): TermFormState {
  const nextSeason: AcademicTermSeason =
    source.season === 'SPRING' ? 'FALL' : source.season === 'FALL' ? 'SPRING' : 'FALL';
  const shiftMonths = source.season === 'SUMMER' ? 12 : 6;
  const shiftedStart = addMonthsIso(source.startDate, shiftMonths);
  const yearNum = Number(shiftedStart.slice(0, 4)) || new Date().getUTCFullYear();
  const nextYear =
    nextSeason === 'FALL' ? `${yearNum}-${yearNum + 1}` : `${yearNum - 1}-${yearNum}`;

  return {
    code: `${yearNum}-${nextSeason}`,
    academicYear: nextYear,
    season: nextSeason,
    labelAr:
      nextSeason === 'FALL'
        ? `خريف ${yearNum}`
        : nextSeason === 'SPRING'
          ? `ربيع ${yearNum}`
          : `صيف ${yearNum}`,
    labelEn:
      nextSeason === 'FALL'
        ? `Fall ${yearNum}`
        : nextSeason === 'SPRING'
          ? `Spring ${yearNum}`
          : `Summer ${yearNum}`,
    startDate: shiftedStart,
    endDate: addMonthsIso(source.endDate, shiftMonths),
    admissionsStart: addMonthsIso(source.admissionsStart, shiftMonths),
    admissionsEnd: addMonthsIso(source.admissionsEnd, shiftMonths),
    registrationStart: addMonthsIso(source.registrationStart, shiftMonths),
    registrationEnd: addMonthsIso(source.registrationEnd, shiftMonths),
    addDropEnd: addMonthsIso(source.addDropEnd, shiftMonths),
    suspensionDeadline: addMonthsIso(source.suspensionDeadline, shiftMonths),
    withdrawalDeadline: addMonthsIso(source.withdrawalDeadline, shiftMonths),
    classesStart: addMonthsIso(source.classesStart, shiftMonths),
    classesEnd: addMonthsIso(source.classesEnd, shiftMonths),
    attendanceFinalizeDeadline: addMonthsIso(source.attendanceFinalizeDeadline, shiftMonths),
    finalExamsStart: addMonthsIso(source.finalExamsStart, shiftMonths),
    finalExamsEnd: addMonthsIso(source.finalExamsEnd, shiftMonths),
    gradeEntryDeadline: addMonthsIso(source.gradeEntryDeadline, shiftMonths),
    gradeLockDeadline: addMonthsIso(source.gradeLockDeadline, shiftMonths),
    periodicReportStart: addMonthsIso(source.periodicReportStart, shiftMonths),
    periodicReportEnd: addMonthsIso(source.periodicReportEnd, shiftMonths),
    defenseSchedulingDeadline: addMonthsIso(source.defenseSchedulingDeadline, shiftMonths),
    decreeRef: '',
    notes: '',
    initialStatus: 'PLANNING',
    setAsCurrent: false,
  };
}

export const AcademicCalendarConsole: React.FC<AcademicCalendarConsoleProps> = ({
  onDataChanged,
}) => {
  const { locale, actor, apiFetch, refreshPublicStatus } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<AcademicTermWorkspaceResponse | null>(null);
  const [consoleView, setConsoleView] = useState<'calendar' | 'roomScheduler'>('calendar');
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [seasonFilter, setSeasonFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [yearFilter, setYearFilter] = useState<string>('');
  const [selectedTermId, setSelectedTermId] = useState<string>('');

  // Create / Edit Modal
  const [editorMode, setEditorMode] = useState<'create' | 'edit' | null>(null);
  const [editingTermId, setEditingTermId] = useState<string | null>(null);
  const [formState, setFormState] = useState<TermFormState>(() => buildDefaultForm('FALL'));
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState('');

  // Transition & Readiness Modal
  const [transitionOpen, setTransitionOpen] = useState(false);
  const [readinessLoading, setReadinessLoading] = useState(false);
  const [readiness, setReadiness] = useState<TermReadinessReport | null>(null);
  const [nextStatus, setNextStatus] = useState<AcademicTermStatus>('IN_PROGRESS');
  const [transitionSetCurrent, setTransitionSetCurrent] = useState(false);
  const [transitionDecree, setTransitionDecree] = useState('');
  const [transitionNotes, setTransitionNotes] = useState('');
  const [forceCloseBlockers, setForceCloseBlockers] = useState(false);
  const [transitionBusy, setTransitionBusy] = useState(false);
  const [transitionError, setTransitionError] = useState('');

  // Override Modal
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideWindowType, setOverrideWindowType] = useState<TermWindowType>('REGISTRATION');
  const [overrideTargetId, setOverrideTargetId] = useState('');
  const [overrideExpiresAt, setOverrideExpiresAt] = useState('');
  const [overrideDecreeRef, setOverrideDecreeRef] = useState('');
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideBusy, setOverrideBusy] = useState(false);
  const [overrideError, setOverrideError] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const effectivePermissions = actor?.effectivePermissions ?? [];
  const isSoDBlockedRole =
    actor?.activeRole === RoleCode.SYSTEM_ADMIN ||
    actor?.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
    actor?.activeRoleMeta?.isReadOnly === true;

  const canManageTerms =
    !isSoDBlockedRole &&
    (effectivePermissions.includes('ACADEMIC_TERM_MANAGE') ||
      actor?.activeRole === RoleCode.UNIVERSITY_VP_ACADEMIC ||
      actor?.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR ||
      actor?.activeRole === RoleCode.GRAD_REGISTRAR);

  const canOverride =
    !isSoDBlockedRole &&
    (effectivePermissions.includes('ACADEMIC_TERM_CLOSE_OVERRIDE') ||
      actor?.activeRole === RoleCode.UNIVERSITY_VP_ACADEMIC ||
      actor?.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const res = await apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms');
      if (!res.ok) {
        setErrorMsg(
          res.errorMessage ||
            (isAr ? 'تعذر تحميل بيانات التقويم الأكاديمي.' : 'Failed to load academic calendar.')
        );
        return;
      }
      setWorkspace(res.data);
      setSelectedTermId((prev) => {
        if (prev && res.data.terms.some((t) => t.id === prev)) return prev;
        return res.data.currentTerm?.id || res.data.terms[0]?.id || '';
      });
    } finally {
      setLoading(false);
    }
  }, [apiFetch, isAr]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const academicYearsList = useMemo(() => {
    if (!workspace) return [];
    const set = new Set(workspace.terms.map((t) => t.academicYear));
    return Array.from(set).sort().reverse();
  }, [workspace]);

  const filteredTerms = useMemo(() => {
    if (!workspace) return [];
    const q = searchQuery.trim().toLowerCase();
    return workspace.terms.filter((t) => {
      if (yearFilter && t.academicYear !== yearFilter) return false;
      if (seasonFilter && t.season !== seasonFilter) return false;
      if (statusFilter && t.status !== statusFilter) return false;
      if (!q) return true;
      return (
        t.code.toLowerCase().includes(q) ||
        t.labelAr.toLowerCase().includes(q) ||
        t.labelEn.toLowerCase().includes(q) ||
        t.academicYear.toLowerCase().includes(q)
      );
    });
  }, [workspace, yearFilter, seasonFilter, statusFilter, searchQuery]);

  const selectedTerm = useMemo(() => {
    if (!workspace) return null;
    return (
      workspace.terms.find((t) => t.id === selectedTermId) ||
      filteredTerms[0] ||
      workspace.currentTerm ||
      workspace.terms[0] ||
      null
    );
  }, [workspace, selectedTermId, filteredTerms]);

  const selectedTermProgressPct = useMemo(() => {
    if (!selectedTerm || !workspace?.serverDate) return 0;
    const s = Date.parse(`${selectedTerm.startDate}T00:00:00Z`);
    const e = Date.parse(`${selectedTerm.endDate}T00:00:00Z`);
    const now = Date.parse(`${workspace.serverDate}T00:00:00Z`);
    if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return 0;
    if (now <= s) return 0;
    if (now >= e) return 100;
    return Math.round(((now - s) / (e - s)) * 100);
  }, [selectedTerm, workspace?.serverDate]);

  const windowsByPillar = useMemo(() => {
    const grouped: Record<TermMilestonePillar, TermWindowEvaluation[]> = {
      ADMISSIONS_REGISTRATION: [],
      SUSPENSION_WITHDRAWAL: [],
      ATTENDANCE_GRADING: [],
      THESIS_DEFENSE: [],
    };
    if (!selectedTerm) return grouped;
    for (const w of selectedTerm.windows) {
      grouped[w.pillar]?.push(w);
    }
    return grouped;
  }, [selectedTerm]);

  const openCreateModal = (cloneFrom?: AcademicTermRecord) => {
    setFormError('');
    setEditingTermId(null);
    setFormState(cloneFrom ? buildShiftedCloneForm(cloneFrom) : buildDefaultForm('FALL'));
    setEditorMode('create');
  };

  const openEditModal = (term: AcademicTermRecord) => {
    setFormError('');
    setEditingTermId(term.id);
    setFormState(termToForm(term));
    setEditorMode('edit');
  };

  const handleSaveTermForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormBusy(true);
    setFormError('');
    try {
      const path =
        editorMode === 'edit' && editingTermId
          ? `/api/v1/grad-studies/terms/${encodeURIComponent(editingTermId)}/calendar`
          : '/api/v1/grad-studies/terms';
      const method = editorMode === 'edit' ? 'PUT' : 'POST';
      const res = await apiFetch<{ term: AcademicTermRecord }>(path, {
        method,
        body: JSON.stringify(formState),
      });
      if (!res.ok) {
        setFormError(
          res.errorMessage ||
            (isAr ? 'تعذر حفظ تقويم الفصل الدراسي.' : 'Failed to save term calendar.')
        );
        return;
      }
      setEditorMode(null);
      setSelectedTermId(res.data.term.id);
      setFeedback({
        type: 'ok',
        text:
          editorMode === 'edit'
            ? isAr
              ? `تم تحديث تقويم (${res.data.term.labelAr}) بنجاح.`
              : `Calendar updated for ${res.data.term.labelEn}.`
            : isAr
              ? `تم إنشاء الفصل الدراسي (${res.data.term.labelAr}) واعتماده بالتقويم.`
              : `Created academic term ${res.data.term.labelEn}.`,
      });
      await loadWorkspace();
      await refreshPublicStatus();
      onDataChanged?.();
    } finally {
      setFormBusy(false);
    }
  };

  const openTransitionModal = async (term: AcademicTermRecord) => {
    const allowed = ALLOWED_TRANSITIONS[term.status] ?? [];
    setNextStatus(allowed[0] ?? term.status);
    setTransitionSetCurrent(term.isCurrent);
    setTransitionDecree(term.decreeRef || '');
    setTransitionNotes('');
    setForceCloseBlockers(false);
    setTransitionError('');
    setReadiness(null);
    setTransitionOpen(true);

    setReadinessLoading(true);
    try {
      const res = await apiFetch<{ readiness: TermReadinessReport }>(
        `/api/v1/grad-studies/terms/${encodeURIComponent(term.id)}/readiness`
      );
      if (res.ok) {
        setReadiness(res.data.readiness);
      }
    } finally {
      setReadinessLoading(false);
    }
  };

  const handleSubmitTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTerm) return;
    setTransitionBusy(true);
    setTransitionError('');
    try {
      const res = await apiFetch<{ term: AcademicTermRecord; readiness: TermReadinessReport }>(
        `/api/v1/grad-studies/terms/${encodeURIComponent(selectedTerm.id)}/transition`,
        {
          method: 'POST',
          body: JSON.stringify({
            nextStatus,
            setAsCurrent: transitionSetCurrent,
            decreeRef: transitionDecree.trim() || undefined,
            notes: transitionNotes.trim() || undefined,
            forceCloseWithBlockers: forceCloseBlockers,
          }),
        }
      );
      if (!res.ok) {
        setTransitionError(
          res.errorMessage ||
            (isAr ? 'فشل تغيير حالة الفصل الدراسي.' : 'Failed to transition term status.')
        );
        return;
      }
      setTransitionOpen(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تحديث حالة الفصل (${res.data.term.labelAr}) إلى (${STATUS_META[res.data.term.status].ar}).`
          : `Transitioned ${res.data.term.labelEn} to ${STATUS_META[res.data.term.status].en}.`,
      });
      await loadWorkspace();
      await refreshPublicStatus();
      onDataChanged?.();
    } finally {
      setTransitionBusy(false);
    }
  };

  const openOverrideModal = (windowType: TermWindowType) => {
    const defaultExp = new Date(Date.now() + 72 * 3600_000).toISOString().slice(0, 16);
    setOverrideWindowType(windowType);
    setOverrideTargetId('');
    setOverrideExpiresAt(defaultExp);
    setOverrideDecreeRef('');
    setOverrideReason('');
    setOverrideError('');
    setOverrideOpen(true);
  };

  const handleGrantOverride = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedTerm) return;
    setOverrideBusy(true);
    setOverrideError('');
    try {
      const res = await apiFetch(
        `/api/v1/grad-studies/terms/${encodeURIComponent(selectedTerm.id)}/overrides`,
        {
          method: 'POST',
          body: JSON.stringify({
            windowType: overrideWindowType,
            targetId: overrideTargetId.trim() || null,
            expiresAt: new Date(overrideExpiresAt).toISOString(),
            decreeRef: overrideDecreeRef.trim(),
            reason: overrideReason.trim(),
          }),
        }
      );
      if (!res.ok) {
        setOverrideError(
          res.errorMessage ||
            (isAr ? 'تعذر منح الاستثناء الزمني.' : 'Failed to grant window override.')
        );
        return;
      }
      setOverrideOpen(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تسجيل استثناء زمني موثق لنافذة (${WINDOW_LABELS[overrideWindowType].ar}).`
          : `Granted audited window override for ${WINDOW_LABELS[overrideWindowType].en}.`,
      });
      await loadWorkspace();
      onDataChanged?.();
    } finally {
      setOverrideBusy(false);
    }
  };

  const handleRevokeOverride = async (overrideId: string) => {
    setRevokingId(overrideId);
    try {
      const res = await apiFetch(
        `/api/v1/grad-studies/terms/overrides/${encodeURIComponent(overrideId)}/revoke`,
        { method: 'POST' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text:
            res.errorMessage ||
            (isAr ? 'تعذر إلغاء الاستثناء الزمني.' : 'Failed to revoke window override.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم سحب الاستثناء الزمني واستعادة القفل الصارم للنافذة.'
          : 'Window override revoked; strict calendar gate restored.',
      });
      await loadWorkspace();
    } finally {
      setRevokingId(null);
    }
  };

  const currentTerm = workspace?.currentTerm ?? null;
  const selectedIsLocked =
    selectedTerm?.status === 'CLOSED' || selectedTerm?.status === 'ARCHIVED';
  const selectedAllowedNext = selectedTerm ? ALLOWED_TRANSITIONS[selectedTerm.status] ?? [] : [];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-slate-900">
            {isAr
              ? 'إدارة الفصول والتقويم الأكاديمي للدراسات العليا'
              : 'Graduate Academic Terms & Calendar Governance'}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'تنظيم دورة حياة الفصول الدراسية (خريف، ربيع، صيف اختياري) مع تطبيق صارم لنوافذ القبول، التسجيل، الحضور، الدرجات، والرسائل وفق القرار (501).'
              : 'Govern Fall, Spring, and optional Summer cycles with strict Decree 501 calendar window enforcement across admissions, registration, attendance, grading, and theses.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={loadWorkspace}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>

          {canManageTerms && consoleView === 'calendar' && (
            <>
              {selectedTerm && (
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedTerm)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100"
                >
                  <Copy className="w-3.5 h-3.5 text-slate-500" />
                  <span>{isAr ? 'نسخ وزحزحة فصل تالٍ' : 'Clone & Shift Next Term'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openCreateModal()}
                style={{ backgroundColor: 'var(--brand-primary)' }}
                className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold text-white hover:opacity-95 shadow-xs"
              >
                <Plus className="w-4 h-4" />
                <span>{isAr ? 'إنشاء فصل دراسي جديد' : 'New Academic Term'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub-view Switcher: Academic Terms & Windows vs. Exam & Defense Room Scheduling */}
      <div
        role="tablist"
        aria-label={isAr ? 'أقسام التقويم وجدولة القاعات' : 'Calendar and Room Scheduling Views'}
        className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto no-scrollbar max-w-full"
      >
        <button
          type="button"
          role="tab"
          aria-selected={consoleView === 'calendar'}
          onClick={() => setConsoleView('calendar')}
          className={`border-b-2 px-4 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
            consoleView === 'calendar'
              ? 'border-emerald-800 text-emerald-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
          }`}
        >
          {isAr ? 'التقويم الأكاديمي والنوافذ الزمنية' : 'Academic Terms & Calendar Windows'}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={consoleView === 'roomScheduler'}
          onClick={() => setConsoleView('roomScheduler')}
          className={`border-b-2 px-4 py-2.5 text-xs font-medium whitespace-nowrap transition-colors ${
            consoleView === 'roomScheduler'
              ? 'border-emerald-800 text-emerald-900 font-semibold'
              : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
          }`}
        >
          {isAr
            ? 'جدولة قاعات الامتحانات ومناقشات الفايفا'
            : 'Exam & Defense Room Scheduling'}
        </button>
      </div>

      {consoleView === 'roomScheduler' ? (
        <ExamDefenseRoomScheduler onDataChanged={onDataChanged} />
      ) : (
        <>

      {/* Separation of Powers Advisory for Tech/QA */}
      {isSoDBlockedRole && (
        <div className="rounded-xl border border-slate-200 bg-slate-100/80 px-4 py-3 text-xs text-slate-700 flex items-center gap-2.5">
          <ShieldAlert className="w-4 h-4 text-slate-600 shrink-0" />
          <span>
            {isAr
              ? 'وضع القراءة فقط: تعديل الفصول والتقويم الأكاديمي ومنح الاستثناءات الزمنية محصور بالقيادة الأكاديمية والمسجل العام وفق ضوابط فصل السلطات.'
              : 'Read-Only Oversight: Term lifecycle transitions and calendar modifications are restricted to Academic Leadership and the Registrar under Separation of Powers.'}
          </span>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`rounded-xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
              : 'border-rose-300 bg-rose-50 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span className="font-medium">{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
            className="text-slate-500 hover:text-slate-800"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="rounded-xl border border-rose-300 bg-rose-50 px-4 py-3 text-xs text-rose-900">
          {errorMsg}
        </div>
      )}

      {/* KPI 4-Column Row */}
      {workspace && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{isAr ? 'الفصل النشط حالياً' : 'Active Current Term'}</span>
              <Calendar className="w-4 h-4 text-emerald-700" />
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <div className="text-lg font-bold text-slate-900 truncate">
                {currentTerm
                  ? isAr
                    ? currentTerm.labelAr
                    : currentTerm.labelEn
                  : isAr
                    ? 'غير محدد'
                    : 'Not Set'}
              </div>
              {currentTerm && (
                <span className="font-mono tabular-nums text-[11px] font-semibold text-slate-600">
                  {currentTerm.code}
                </span>
              )}
            </div>
            <div className="mt-2 text-[11px] text-slate-500 font-mono tabular-nums">
              {currentTerm
                ? `${currentTerm.startDate} → ${currentTerm.endDate}`
                : workspace.serverDate}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{isAr ? 'النوافذ المفتوحة للفصل الحالي' : 'Open Windows (Current)'}</span>
              <Unlock className="w-4 h-4 text-sky-700" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(workspace.stats.currentTermOpenWindowsCount)} / 10
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              {isAr
                ? `تاريخ الخادم المرجعي: ${workspace.serverDate}`
                : `Server clock: ${workspace.serverDate}`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{isAr ? 'إجمالي الفصول والمفتوحة' : 'Governed & Active Terms'}</span>
              <CalendarRange className="w-4 h-4 text-indigo-700" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(workspace.stats.openTermsCount)}{' '}
              <span className="text-sm font-normal text-slate-500">
                / {formatNumberEn(workspace.stats.totalTerms)}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              {isAr
                ? `${formatNumberEn(workspace.stats.upcomingDeadlinesCount)} نافذة تغلق خلال 7 أيام`
                : `${formatNumberEn(workspace.stats.upcomingDeadlinesCount)} deadline(s) closing within 7d`}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>{isAr ? 'الاستثناءات الزمنية السارية' : 'Active Decree Overrides'}</span>
              <KeyRound className="w-4 h-4 text-amber-700" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(workspace.stats.activeOverridesCount)}
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              {isAr
                ? 'استثناءات موثقة بقرار ومؤقتة المدة'
                : 'Time-bound decree-backed exceptions'}
            </div>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          <div className="relative">
            <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                isAr ? 'ابحث برمز الفصل أو المسمى...' : 'Search term code or label...'
              }
              aria-label={isAr ? 'ابحث برمز الفصل أو المسمى' : 'Search term code or label'}
              className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-2 text-xs text-slate-800 placeholder:text-slate-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30 focus:border-emerald-700"
            />
          </div>

          <SearchableSelect
            value={yearFilter}
            onChange={setYearFilter}
            options={[
              { value: '', label: isAr ? 'كل الأعوام الجامعية' : 'All Academic Years' },
              ...academicYearsList.map((yr) => ({
                value: yr,
                label: yr,
                code: yr,
              })),
            ]}
            placeholder={isAr ? 'العام الجامعي' : 'Academic Year'}
            ariaLabel={isAr ? 'العام الجامعي' : 'Academic Year'}
          />

          <SearchableSelect
            value={seasonFilter}
            onChange={setSeasonFilter}
            ariaLabel={isAr ? 'نوع الفصل' : 'Season'}
            options={[
              { value: '', label: isAr ? 'كل الفصول (خريف/ربيع/صيف)' : 'All Seasons' },
              { value: 'FALL', label: isAr ? 'خريف (FALL)' : 'Fall (FALL)' },
              { value: 'SPRING', label: isAr ? 'ربيع (SPRING)' : 'Spring (SPRING)' },
              { value: 'SUMMER', label: isAr ? 'صيف اختياري (SUMMER)' : 'Summer (SUMMER)' },
            ]}
            placeholder={isAr ? 'نوع الفصل' : 'Season'}
          />

          <SearchableSelect
            value={statusFilter}
            onChange={setStatusFilter}
            ariaLabel={isAr ? 'حالة الفصل' : 'Term Status'}
            options={[
              { value: '', label: isAr ? 'كل الحالات' : 'All Statuses' },
              ...(Object.keys(STATUS_META) as AcademicTermStatus[]).map((st) => ({
                value: st,
                label: isAr ? STATUS_META[st].ar : STATUS_META[st].en,
                code: st,
              })),
            ]}
            placeholder={isAr ? 'حالة الفصل' : 'Term Status'}
          />
        </div>
      </div>

      {/* Main Split: Left Terms Table + Right Milestone Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Governed Terms Ledger */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {isAr ? 'سجل الفصول الدراسية' : 'Academic Terms Ledger'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? `${formatNumberEn(filteredTerms.length)} فصل دراسي`
                  : `${formatNumberEn(filteredTerms.length)} term(s) listed`}
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200 max-h-[680px] overflow-y-auto">
            {filteredTerms.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد فصول دراسية مطابقة لمعايير البحث.'
                  : 'No academic terms match the active filters.'}
              </div>
            ) : (
              filteredTerms.map((term) => {
                const isSelected = selectedTerm?.id === term.id;
                const openCount = term.windows.filter((w) => w.isOpen).length;
                const stMeta = STATUS_META[term.status];
                const seMeta = SEASON_META[term.season];
                return (
                  <button
                    key={term.id}
                    type="button"
                    onClick={() => setSelectedTermId(term.id)}
                    className={`w-full text-start p-4 transition-colors ${
                      isSelected ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-slate-900">
                            {isAr ? term.labelAr : term.labelEn}
                          </span>
                          <span className="font-mono tabular-nums text-[11px] text-slate-500">
                            {term.code}
                          </span>
                          {term.isCurrent && (
                            <span className="rounded border border-emerald-400 bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-950">
                              {isAr ? 'الفصل الحالي' : 'CURRENT'}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
                          <span
                            className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${seMeta.badgeClass}`}
                          >
                            {isAr ? seMeta.ar : seMeta.en}
                          </span>
                          <span className="font-mono tabular-nums">{term.academicYear}</span>
                          <span className="font-mono tabular-nums">
                            {term.startDate} → {term.endDate}
                          </span>
                        </div>
                      </div>

                      <span
                        className={`shrink-0 rounded border px-2 py-0.5 text-[11px] font-semibold ${stMeta.badgeClass}`}
                      >
                        {isAr ? stMeta.ar : stMeta.en}
                      </span>
                    </div>

                    <div className="mt-2.5 flex items-center justify-between text-[11px] text-slate-600">
                      <span className="font-mono tabular-nums">
                        {isAr
                          ? `نوافذ مفتوحة: ${openCount}/10`
                          : `Open windows: ${openCount}/10`}
                      </span>
                      {term.activeOverridesCount > 0 && (
                        <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900 font-mono tabular-nums">
                          {isAr
                            ? `${term.activeOverridesCount} استثناء نشط`
                            : `${term.activeOverridesCount} override(s)`}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Right: Milestone Inspector & Lifecycle Controls */}
        <div className="xl:col-span-7 space-y-5">
          {selectedTerm ? (
            <>
              <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-bold text-slate-900">
                        {isAr ? selectedTerm.labelAr : selectedTerm.labelEn}
                      </h3>
                      <span className="font-mono tabular-nums rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-xs text-slate-700">
                        {selectedTerm.code}
                      </span>
                      <span
                        className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${STATUS_META[selectedTerm.status].badgeClass}`}
                      >
                        {isAr
                          ? STATUS_META[selectedTerm.status].ar
                          : STATUS_META[selectedTerm.status].en}
                      </span>
                      {selectedTerm.isCurrent && (
                        <span className="rounded border border-emerald-400 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                          {isAr ? 'مفعل كفصل حالي' : 'Active Default Term'}
                        </span>
                      )}
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        {isAr ? 'العام الجامعي:' : 'Academic Year:'}{' '}
                        <strong className="font-mono tabular-nums">
                          {selectedTerm.academicYear}
                        </strong>
                      </span>
                      <span>
                        {isAr ? 'النطاق الكلي:' : 'Term Bounds:'}{' '}
                        <strong className="font-mono tabular-nums">
                          {selectedTerm.startDate} → {selectedTerm.endDate}
                        </strong>
                      </span>
                      {selectedTerm.decreeRef && (
                        <span>
                          {isAr ? 'المرجع:' : 'Decree:'}{' '}
                          <strong className="font-mono">{selectedTerm.decreeRef}</strong>
                        </span>
                      )}
                    </div>
                    {selectedTerm.notes && (
                      <p className="mt-2 text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                        {selectedTerm.notes}
                      </p>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {canManageTerms && (
                      <>
                        <button
                          type="button"
                          disabled={selectedIsLocked}
                          onClick={() => openEditModal(selectedTerm)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-45 disabled:cursor-not-allowed"
                        >
                          {selectedIsLocked ? (
                            <Lock aria-hidden="true" className="w-3.5 h-3.5 text-slate-500" />
                          ) : (
                            <Edit3 aria-hidden="true" className="w-3.5 h-3.5 text-slate-600" />
                          )}
                          <span>{isAr ? 'تعديل التواريخ' : 'Edit Calendar'}</span>
                        </button>

                        {selectedAllowedNext.length > 0 && (
                          <button
                            type="button"
                            onClick={() => openTransitionModal(selectedTerm)}
                            style={{ backgroundColor: 'var(--brand-primary)' }}
                            className="inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                          >
                            <GitCommitHorizontal className="w-3.5 h-3.5" />
                            <span>{isAr ? 'تغيير المرحلة / الإغلاق' : 'Transition Stage'}</span>
                          </button>
                        )}
                      </>
                    )}

                    {canOverride && !selectedIsLocked && (
                      <button
                        type="button"
                        onClick={() => openOverrideModal('REGISTRATION')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-950 hover:bg-amber-100"
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        <span>{isAr ? 'منح استثناء زمني' : 'Grant Override'}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Term Progress Strip */}
                <div className="pt-2 border-t border-slate-100">
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5">
                    <span>
                      {isAr
                        ? 'التقدم الزمني للفصل الدراسي'
                        : 'Academic Term Timeline Progression'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-700">
                      {selectedTermProgressPct}% ({selectedTerm.classesStart} →{' '}
                      {selectedTerm.classesEnd} {isAr ? 'دراسة' : 'classes'} |{' '}
                      {selectedTerm.finalExamsStart} → {selectedTerm.finalExamsEnd}{' '}
                      {isAr ? 'امتحانات' : 'exams'})
                    </span>
                  </div>
                  <div className="h-2 w-full rounded bg-slate-100 overflow-hidden">
                    <div
                      className="h-full transition-all"
                      style={{
                        width: `${selectedTermProgressPct}%`,
                        backgroundColor: 'var(--brand-primary)',
                      }}
                    />
                  </div>
                </div>
              </div>

              {/* 4 Milestone Pillars */}
              {(
                [
                  'ADMISSIONS_REGISTRATION',
                  'SUSPENSION_WITHDRAWAL',
                  'ATTENDANCE_GRADING',
                  'THESIS_DEFENSE',
                ] as TermMilestonePillar[]
              ).map((pillar) => {
                const pMeta = PILLAR_META[pillar];
                const PillarIcon = pMeta.icon;
                const pWindows = windowsByPillar[pillar] ?? [];
                return (
                  <div
                    key={pillar}
                    className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <PillarIcon className="w-4 h-4 text-slate-700 shrink-0" />
                        <div>
                          <h4 className="text-xs font-bold text-slate-900">
                            {isAr ? pMeta.titleAr : pMeta.titleEn}
                          </h4>
                          <p className="text-[11px] text-slate-500">
                            {isAr ? pMeta.subtitleAr : pMeta.subtitleEn}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="divide-y divide-slate-100">
                      {pWindows.map((win) => {
                        const phaseMeta = PHASE_BADGE[win.phase];
                        return (
                          <div
                            key={win.windowType}
                            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-semibold text-slate-900">
                                  {isAr ? win.labelAr : win.labelEn}
                                </span>
                                {win.overrideActive && (
                                  <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                                    {isAr ? 'مفتوح باستثناء قرار' : 'Decree Override Active'}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500 font-mono tabular-nums">
                                <span>
                                  {win.startDate} → {win.endDate}
                                </span>
                                {win.daysRemaining !== null && (
                                  <span className="text-slate-700 font-semibold">
                                    {isAr
                                      ? `متبقي ${win.daysRemaining} يوم`
                                      : `${win.daysRemaining}d left`}
                                  </span>
                                )}
                                {win.daysUntilStart !== null && (
                                  <span className="text-sky-700 font-semibold">
                                    {isAr
                                      ? `يبدأ بعد ${win.daysUntilStart} يوم`
                                      : `Starts in ${win.daysUntilStart}d`}
                                  </span>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <span
                                className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${phaseMeta.className}`}
                              >
                                {isAr ? phaseMeta.ar : phaseMeta.en}
                              </span>
                              {canOverride && !selectedIsLocked && !win.isOpen && (
                                <button
                                  type="button"
                                  onClick={() => openOverrideModal(win.windowType)}
                                  className="rounded border border-amber-300 bg-white px-2 py-0.5 text-[11px] font-medium text-amber-900 hover:bg-amber-50"
                                >
                                  {isAr ? 'فتح باستثناء' : 'Override'}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
              {isAr
                ? 'اختر فصلاً دراسياً من القائمة لعرض تقويمه التفصيلي.'
                : 'Select an academic term from the ledger to inspect its milestones.'}
            </div>
          )}
        </div>
      </div>

      {/* Audited Window Overrides Ledger */}
      {workspace && (
        <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900">
                {isAr
                  ? 'سجل الاستثناءات الزمنية المعتمدة بقرار'
                  : 'Audited Decree Window Overrides'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isAr
                  ? 'جميع الاستثناءات الزمنية الممنوحة لتمديد النوافذ المغلقة مؤقتاً ومراجعتها'
                  : 'Time-bound exceptions authorizing specific actions past scheduled calendar deadlines'}
              </p>
            </div>
          </div>

          {workspace.overrides.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد استثناءات زمنية مسجلة حالياً.'
                : 'No window overrides have been granted.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'الفصل' : 'Term'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'النافذة' : 'Window'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'النطاق' : 'Target'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'رقم القرار والمبرر' : 'Decree & Reason'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'الصلاحية' : 'Expires'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-start font-semibold">
                      {isAr ? 'الحالة' : 'Status'}
                    </th>
                    {canOverride && (
                      <th scope="col" className="px-4 py-2.5 text-end font-semibold">
                        {isAr ? 'إجراء' : 'Action'}
                      </th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {workspace.overrides.map((ov) => (
                    <tr key={ov.id} className="hover:bg-slate-50">
                      <td className="px-4 py-2.5 font-medium text-slate-900">
                        <div>{isAr ? ov.termLabelAr : ov.termLabelEn}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{ov.termCode}</div>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {isAr
                          ? WINDOW_LABELS[ov.windowType]?.ar
                          : WINDOW_LABELS[ov.windowType]?.en}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[11px] text-slate-600">
                        {ov.targetId || (isAr ? 'عام على الفصل' : 'Term-wide')}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="font-mono font-semibold text-slate-800">
                          {ov.decreeRef}
                        </div>
                        <div className="text-[11px] text-slate-500 max-w-xs truncate">
                          {ov.reason}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 font-mono tabular-nums text-[11px] text-slate-600">
                        {ov.expiresAt.slice(0, 16).replace('T', ' ')}
                      </td>
                      <td className="px-4 py-2.5">
                        {ov.isActive ? (
                          <span className="rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                            {isAr ? 'سارٍ' : 'Active'}
                          </span>
                        ) : ov.revokedAt ? (
                          <span className="rounded border border-rose-300 bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-900">
                            {isAr ? 'ملغى' : 'Revoked'}
                          </span>
                        ) : (
                          <span className="rounded border border-slate-300 bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600">
                            {isAr ? 'منتهٍ' : 'Expired'}
                          </span>
                        )}
                      </td>
                      {canOverride && (
                        <td className="px-4 py-2.5 text-end">
                          {ov.isActive && (
                            <button
                              type="button"
                              disabled={revokingId === ov.id}
                              onClick={() => handleRevokeOverride(ov.id)}
                              className="rounded border border-rose-300 bg-white px-2.5 py-1 text-[11px] font-medium text-rose-800 hover:bg-rose-50 disabled:opacity-50"
                            >
                              {isAr ? 'سحب الاستثناء' : 'Revoke'}
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Modal 1: Create / Edit Term Calendar */}
      {editorMode && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="term-editor-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !formBusy) setEditorMode(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !formBusy) setEditorMode(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-4xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-xl pb-safe">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <CalendarPlus className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <h3 id="term-editor-modal-title" className="text-sm font-bold text-slate-900">
                  {editorMode === 'edit'
                    ? isAr
                      ? 'تعديل التواريخ والمواعيد النظامية للفصل'
                      : 'Edit Academic Term Calendar'
                    : isAr
                      ? 'إنشاء فصل دراسي جديد في التقويم المعتمد'
                      : 'Create New Academic Term'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditorMode(null)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSaveTermForm} className="overflow-y-auto p-5 space-y-5 text-xs">
              {formError && (
                <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-900">
                  {formError}
                </div>
              )}

              {/* Identity & Bounds */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="term-form-code" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رمز الفصل (Code)' : 'Term Code'}
                  </label>
                  <input
                    id="term-form-code"
                    type="text"
                    dir="ltr"
                    required
                    disabled={editorMode === 'edit'}
                    value={formState.code}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, code: e.target.value.toUpperCase() }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label htmlFor="term-form-year" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'العام الجامعي' : 'Academic Year'}
                  </label>
                  <input
                    id="term-form-year"
                    type="text"
                    dir="ltr"
                    required
                    value={formState.academicYear}
                    onChange={(e) => setFormState((s) => ({ ...s, academicYear: e.target.value }))}
                    placeholder="YYYY-YYYY"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="term-form-season" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الموسم / النظام' : 'Term Season'}
                  </label>
                  <select
                    id="term-form-season"
                    value={formState.season}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        season: e.target.value as AcademicTermSeason,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                  >
                    <option value="FALL">{isAr ? 'خريف (FALL)' : 'Fall (FALL)'}</option>
                    <option value="SPRING">{isAr ? 'ربيع (SPRING)' : 'Spring (SPRING)'}</option>
                    <option value="SUMMER">
                      {isAr ? 'صيف اختياري (SUMMER)' : 'Optional Summer (SUMMER)'}
                    </option>
                  </select>
                </div>

                <div>
                  <label htmlFor="term-form-label-ar" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية' : 'Arabic Label'}
                  </label>
                  <input
                    id="term-form-label-ar"
                    type="text"
                    required
                    value={formState.labelAr}
                    onChange={(e) => setFormState((s) => ({ ...s, labelAr: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="term-form-label-en" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالإنجليزية' : 'English Label'}
                  </label>
                  <input
                    id="term-form-label-en"
                    type="text"
                    dir="ltr"
                    required
                    value={formState.labelEn}
                    onChange={(e) => setFormState((s) => ({ ...s, labelEn: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="term-form-decree-ref" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'مرجع القرار' : 'Decree Reference'}
                  </label>
                  <input
                    id="term-form-decree-ref"
                    type="text"
                    value={formState.decreeRef}
                    onChange={(e) => setFormState((s) => ({ ...s, decreeRef: e.target.value }))}
                    placeholder={isAr ? 'رقم القرار الإداري' : 'Administrative decree ref'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="term-form-start-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ بداية الفصل' : 'Term Start Date'}
                  </label>
                  <input
                    id="term-form-start-date"
                    type="date"
                    dir="ltr"
                    required
                    value={formState.startDate}
                    onChange={(e) => setFormState((s) => ({ ...s, startDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="term-form-end-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ نهاية الفصل' : 'Term End Date'}
                  </label>
                  <input
                    id="term-form-end-date"
                    type="date"
                    dir="ltr"
                    required
                    value={formState.endDate}
                    onChange={(e) => setFormState((s) => ({ ...s, endDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                {editorMode === 'create' && (
                  <div>
                    <label htmlFor="term-form-initial-status" className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'الحالة المبدئية' : 'Initial Status'}
                    </label>
                    <select
                      id="term-form-initial-status"
                      value={formState.initialStatus}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          initialStatus: e.target.value as AcademicTermStatus,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                    >
                      <option value="PLANNING">{STATUS_META.PLANNING[isAr ? 'ar' : 'en']}</option>
                      <option value="ADMISSIONS_OPEN">
                        {STATUS_META.ADMISSIONS_OPEN[isAr ? 'ar' : 'en']}
                      </option>
                      <option value="REGISTRATION_OPEN">
                        {STATUS_META.REGISTRATION_OPEN[isAr ? 'ar' : 'en']}
                      </option>
                      <option value="IN_PROGRESS">
                        {STATUS_META.IN_PROGRESS[isAr ? 'ar' : 'en']}
                      </option>
                    </select>
                  </div>
                )}
              </div>

              {/* Pillar 1: Admissions & Registration */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
                <h4 className="font-bold text-slate-800">
                  1.{' '}
                  {isAr
                    ? PILLAR_META.ADMISSIONS_REGISTRATION.titleAr
                    : PILLAR_META.ADMISSIONS_REGISTRATION.titleEn}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                  <div>
                    <label htmlFor="term-form-adm-start" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'بدء القبول' : 'Admissions Start'}
                    </label>
                    <input
                      id="term-form-adm-start"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.admissionsStart}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, admissionsStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-adm-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية القبول' : 'Admissions End'}
                    </label>
                    <input
                      id="term-form-adm-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.admissionsEnd}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, admissionsEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-reg-start" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'بدء التسجيل' : 'Registration Start'}
                    </label>
                    <input
                      id="term-form-reg-start"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.registrationStart}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, registrationStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-reg-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية التسجيل' : 'Registration End'}
                    </label>
                    <input
                      id="term-form-reg-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.registrationEnd}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, registrationEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-add-drop-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية الإضافة والسحب' : 'Add/Drop End'}
                    </label>
                    <input
                      id="term-form-add-drop-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.addDropEnd}
                      onChange={(e) => setFormState((s) => ({ ...s, addDropEnd: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Pillar 2: Suspension & Withdrawal */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
                <h4 className="font-bold text-slate-800">
                  2.{' '}
                  {isAr
                    ? PILLAR_META.SUSPENSION_WITHDRAWAL.titleAr
                    : PILLAR_META.SUSPENSION_WITHDRAWAL.titleEn}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="term-form-susp-deadline" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'آخر موعد لإيقاف القيد' : 'Suspension Deadline'}
                    </label>
                    <input
                      id="term-form-susp-deadline"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.suspensionDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, suspensionDeadline: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-withd-deadline" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'آخر موعد لسحب الملف' : 'Withdrawal Deadline'}
                    </label>
                    <input
                      id="term-form-withd-deadline"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.withdrawalDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, withdrawalDeadline: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Pillar 3: Classes, Attendance & Grading */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
                <h4 className="font-bold text-slate-800">
                  3.{' '}
                  {isAr
                    ? PILLAR_META.ATTENDANCE_GRADING.titleAr
                    : PILLAR_META.ATTENDANCE_GRADING.titleEn}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="term-form-classes-start" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'بدء الدراسة' : 'Classes Start'}
                    </label>
                    <input
                      id="term-form-classes-start"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.classesStart}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, classesStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-classes-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية الدراسة' : 'Classes End'}
                    </label>
                    <input
                      id="term-form-classes-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.classesEnd}
                      onChange={(e) => setFormState((s) => ({ ...s, classesEnd: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-att-finalize" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'مهلة اعتماد الحضور' : 'Attendance Finalize'}
                    </label>
                    <input
                      id="term-form-att-finalize"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.attendanceFinalizeDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          attendanceFinalizeDeadline: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-exams-start" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'بدء الامتحانات' : 'Final Exams Start'}
                    </label>
                    <input
                      id="term-form-exams-start"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.finalExamsStart}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, finalExamsStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-exams-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية الامتحانات' : 'Final Exams End'}
                    </label>
                    <input
                      id="term-form-exams-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.finalExamsEnd}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, finalExamsEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-grade-entry" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'مهلة رصد الدرجات' : 'Grade Entry Deadline'}
                    </label>
                    <input
                      id="term-form-grade-entry"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.gradeEntryDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, gradeEntryDeadline: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-grade-lock" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'مهلة القفل النهائي' : 'Grade Lock Deadline'}
                    </label>
                    <input
                      id="term-form-grade-lock"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.gradeLockDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, gradeLockDeadline: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                </div>
              </div>

              {/* Pillar 4: Thesis & Defense */}
              <div className="rounded-lg border border-slate-200 p-3.5 space-y-3 bg-slate-50/50">
                <h4 className="font-bold text-slate-800">
                  4.{' '}
                  {isAr ? PILLAR_META.THESIS_DEFENSE.titleAr : PILLAR_META.THESIS_DEFENSE.titleEn}
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="term-form-periodic-start" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'بدء التقارير الدورية' : 'Periodic Report Start'}
                    </label>
                    <input
                      id="term-form-periodic-start"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.periodicReportStart}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, periodicReportStart: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-periodic-end" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'نهاية التقارير الدورية' : 'Periodic Report End'}
                    </label>
                    <input
                      id="term-form-periodic-end"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.periodicReportEnd}
                      onChange={(e) =>
                        setFormState((s) => ({ ...s, periodicReportEnd: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                  <div>
                    <label htmlFor="term-form-defense-deadline" className="block text-[11px] text-slate-600 mb-1">
                      {isAr ? 'مهلة جدولة المناقشات' : 'Defense Scheduling'}
                    </label>
                    <input
                      id="term-form-defense-deadline"
                      type="date"
                      dir="ltr"
                      required
                      value={formState.defenseSchedulingDeadline}
                      onChange={(e) =>
                        setFormState((s) => ({
                          ...s,
                          defenseSchedulingDeadline: e.target.value,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono bg-white"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label htmlFor="term-form-notes" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات القرار والتقويم' : 'Calendar Notes'}
                </label>
                <textarea
                  id="term-form-notes"
                  rows={2}
                  value={formState.notes}
                  onChange={(e) => setFormState((s) => ({ ...s, notes: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              {editorMode === 'create' && formState.initialStatus !== 'PLANNING' && (
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={formState.setAsCurrent}
                    onChange={(e) => setFormState((s) => ({ ...s, setAsCurrent: e.target.checked }))}
                  />
                  <span>
                    {isAr
                      ? 'تعيين هذا الفصل كفصل دراسي حالي افتراضي في المنظومة'
                      : 'Set as the default current active academic term'}
                  </span>
                </label>
              )}

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setEditorMode(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-100"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={formBusy}
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                  className="rounded-lg px-4 py-2 font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {formBusy
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : editorMode === 'edit'
                      ? isAr
                        ? 'حفظ تعديلات التقويم'
                        : 'Save Calendar Updates'
                      : isAr
                        ? 'اعتماد وإنشاء الفصل'
                        : 'Create Academic Term'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Transition Stage & Readiness Verification */}
      {transitionOpen && selectedTerm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="term-transition-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !transitionBusy) setTransitionOpen(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !transitionBusy) setTransitionOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-xl max-h-[92dvh] sm:max-h-[90vh] flex flex-col overflow-hidden shadow-xl pb-safe">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <GitCommitHorizontal className="w-4 h-4 text-emerald-700" aria-hidden="true" />
                <h3 id="term-transition-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr
                    ? `ترقية حالة الفصل — ${selectedTerm.labelAr}`
                    : `Transition Term Stage — ${selectedTerm.labelEn}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setTransitionOpen(false)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitTransition} className="overflow-y-auto p-5 space-y-4 text-xs">
              {transitionError && (
                <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-900">
                  {transitionError}
                </div>
              )}

              {/* Live Term Readiness Blockers Audit */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">
                    {isAr
                      ? 'فحص الجاهزية ومعلقات الفصل (Readiness Check)'
                      : 'Term Close Readiness Audit'}
                  </span>
                  {readinessLoading && <RefreshCw className="w-3.5 h-3.5 animate-spin text-slate-500" />}
                </div>

                {readiness && (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 font-mono tabular-nums">
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'درجات مسودة' : 'Draft Grades'}
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatNumberEn(readiness.draftGradesCount)}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'بانتظار القسم' : 'Submitted (Dept)'}
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatNumberEn(readiness.submittedGradesCount)}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'بانتظار قفل الكلية' : 'Dept Approved'}
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatNumberEn(readiness.deptApprovedGradesCount)}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'جلسات حضور مفتوحة' : 'Open Sessions'}
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatNumberEn(readiness.openAttendanceSessionsCount)}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'أعذار غياب معلقة' : 'Pending Excuses'}
                        </div>
                        <div className="text-sm font-bold text-slate-900">
                          {formatNumberEn(readiness.pendingExcuseRequestsCount)}
                        </div>
                      </div>
                      <div className="rounded border border-slate-200 bg-white px-2.5 py-2">
                        <div className="text-[10px] text-slate-500 font-sans">
                          {isAr ? 'إجمالي المعلقات' : 'Total Blockers'}
                        </div>
                        <div
                          className={`text-sm font-bold ${
                            readiness.canCleanClose ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          {formatNumberEn(readiness.totalBlockers)}
                        </div>
                      </div>
                    </div>

                    {readiness.canCleanClose ? (
                      <div className="text-[11px] text-emerald-800 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>
                          {isAr
                            ? 'الفصل مستوفٍ لجميع شروط الإغلاق النظيف دون أي درجات أو جلسات معلقة.'
                            : 'All grades and attendance sessions are finalized; ready for clean close.'}
                        </span>
                      </div>
                    ) : (
                      <div className="text-[11px] text-amber-900">
                        {isAr
                          ? 'توجد معلقات نشطة؛ يتعذر الإغلاق التلقائي دون تصفية المعلقات أو قرار استثناء من الوكيل العلمي / مدير الدراسات العليا.'
                          : 'Active readiness blockers remain; clear them or invoke a VP Academic / Grad Director override to close.'}
                      </div>
                    )}
                  </>
                )}
              </div>

              <div>
                <label htmlFor="term-transition-next-status" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'المرحلة التالية المستهدفة' : 'Target Next Stage'}
                </label>
                <select
                  id="term-transition-next-status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as AcademicTermStatus)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  {selectedAllowedNext.map((st) => (
                    <option key={st} value={st}>
                      {isAr ? STATUS_META[st].ar : STATUS_META[st].en} ({st})
                    </option>
                  ))}
                </select>
              </div>

              {nextStatus !== 'CLOSED' && nextStatus !== 'ARCHIVED' && (
                <label className="flex items-center gap-2 text-slate-700">
                  <input
                    type="checkbox"
                    checked={transitionSetCurrent}
                    onChange={(e) => setTransitionSetCurrent(e.target.checked)}
                  />
                  <span>
                    {isAr
                      ? 'تعيين كفصل حالي افتراضي في المنظومة'
                      : 'Promote as the active default term'}
                  </span>
                </label>
              )}

              <div>
                <label htmlFor="term-transition-decree" className="block font-medium text-slate-700 mb-1">
                  {isAr
                    ? `رقم القرار الإداري ${nextStatus === 'CLOSED' ? '(إلزامي عند الإغلاق)' : '(اختياري)'}`
                    : `Decree Reference ${nextStatus === 'CLOSED' ? '(Required to Close)' : '(Optional)'}`}
                </label>
                <input
                  id="term-transition-decree"
                  type="text"
                  required={nextStatus === 'CLOSED'}
                  value={transitionDecree}
                  onChange={(e) => setTransitionDecree(e.target.value)}
                  placeholder={isAr ? 'مرجع قرار الاعتماد / الإغلاق' : 'Transition decree reference'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              {nextStatus === 'CLOSED' && readiness && readiness.totalBlockers > 0 && canOverride && (
                <label className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-amber-950">
                  <input
                    type="checkbox"
                    checked={forceCloseBlockers}
                    onChange={(e) => setForceCloseBlockers(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    {isAr
                      ? `تجاوز ${formatNumberEn(readiness.totalBlockers)} معلقات وإغلاق الفصل قسراً بموجب صلاحية القيادة الأكاديمية`
                      : `Force-close term despite ${formatNumberEn(readiness.totalBlockers)} open blocker(s) under Decree override authority`}
                  </span>
                </label>
              )}

              <div>
                <label htmlFor="term-transition-notes" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات الاعتماد' : 'Transition Notes'}
                </label>
                <textarea
                  id="term-transition-notes"
                  rows={2}
                  value={transitionNotes}
                  onChange={(e) => setTransitionNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTransitionOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-100"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={transitionBusy}
                  style={{ backgroundColor: 'var(--brand-primary)' }}
                  className="rounded-lg px-4 py-2 font-semibold text-white hover:opacity-95 disabled:opacity-50"
                >
                  {transitionBusy
                    ? isAr
                      ? 'جاري التنفيذ...'
                      : 'Updating...'
                    : isAr
                      ? 'تنفيذ الانتقال'
                      : 'Confirm Transition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Grant Window Override */}
      {overrideOpen && selectedTerm && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="term-override-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !overrideBusy) setOverrideOpen(false);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !overrideBusy) setOverrideOpen(false);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="bg-white rounded-t-2xl sm:rounded-xl border border-slate-200 w-full max-w-lg max-h-[92dvh] flex flex-col overflow-hidden shadow-xl pb-safe">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between bg-slate-50">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-700" aria-hidden="true" />
                <h3 id="term-override-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr
                    ? `منح استثناء زمني موثق — ${selectedTerm.labelAr}`
                    : `Grant Audited Window Override — ${selectedTerm.labelEn}`}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setOverrideOpen(false)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleGrantOverride} className="p-5 space-y-4 text-xs">
              {overrideError && (
                <div role="alert" className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-2 text-rose-900">
                  {overrideError}
                </div>
              )}

              <div>
                <label htmlFor="term-override-window-type" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'النافذة المستهدفة بالاستثناء' : 'Calendar Window Type'}
                </label>
                <select
                  id="term-override-window-type"
                  value={overrideWindowType}
                  onChange={(e) => setOverrideWindowType(e.target.value as TermWindowType)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 bg-white"
                >
                  {(Object.keys(WINDOW_LABELS) as TermWindowType[]).map((wt) => (
                    <option key={wt} value={wt}>
                      {isAr ? WINDOW_LABELS[wt].ar : WINDOW_LABELS[wt].en} ({wt})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="term-override-target-id" className="block font-medium text-slate-700 mb-1">
                  {isAr
                    ? 'معرّف مخصص (اختياري: رقم الطالب أو المقرر)'
                    : 'Scoped Target ID (Optional: studentId / courseId)'}
                </label>
                <input
                  id="term-override-target-id"
                  type="text"
                  dir="ltr"
                  value={overrideTargetId}
                  onChange={(e) => setOverrideTargetId(e.target.value)}
                  placeholder={isAr ? 'اتركه فارغاً ليشمل جميع السجلات' : 'Leave blank for term-wide'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label htmlFor="term-override-expires-at" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'صالح حتى تاريخ وساعة' : 'Expires At'}
                </label>
                <input
                  id="term-override-expires-at"
                  type="datetime-local"
                  dir="ltr"
                  required
                  value={overrideExpiresAt}
                  onChange={(e) => setOverrideExpiresAt(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label htmlFor="term-override-decree-ref" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع القرار العلمي / الإداري' : 'Official Decree Reference'}
                </label>
                <input
                  id="term-override-decree-ref"
                  type="text"
                  required
                  value={overrideDecreeRef}
                  onChange={(e) => setOverrideDecreeRef(e.target.value)}
                  placeholder={isAr ? 'مرجع قرار الاستثناء' : 'Override decree reference'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>

              <div>
                <label htmlFor="term-override-reason" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'المبرر الأكاديمي للاستثناء' : 'Academic Justification'}
                </label>
                <textarea
                  id="term-override-reason"
                  rows={2}
                  required
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setOverrideOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 font-medium text-slate-700 hover:bg-slate-100"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={overrideBusy}
                  className="rounded-lg bg-amber-700 px-4 py-2 font-semibold text-white hover:bg-amber-800 disabled:opacity-50"
                >
                  {overrideBusy
                    ? isAr
                      ? 'جاري التسجيل...'
                      : 'Granting...'
                    : isAr
                      ? 'اعتماد ومنح الاستثناء'
                      : 'Grant Audited Override'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};
