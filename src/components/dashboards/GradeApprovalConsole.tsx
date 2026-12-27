import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BellRing,
  CalendarCheck2,
  CheckCircle2,
  Clock,
  Eye,
  FileEdit,
  FileSpreadsheet,
  FileText,
  Gavel,
  Layers,
  Lock,
  MessageCircle,
  Printer,
  RotateCcw,
  Save,
  Scale,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Table2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { GRADE_STATUS_LABELS, REPORT_FORM_LABELS, UI_TEXT } from '../../i18n/translations';
import {
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  CourseRosterReportPayload,
  GradeAttendancePetitionSummary,
  GradeOverrideRequest,
  GradeRow,
  GradeStatus,
  RoleCode,
  ScopeLevel,
} from '../../types/sis';
import {
  computeGpaLetterGrade,
  computeLetterGrade,
  getLetterGradeTextColor,
} from '../../utils/grades';
import { formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import { ExcuseCertificatePreviewModal } from '../attendance/ExcuseCertificatePreviewModal';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';
import { SearchableSelect } from '../ui/SearchableSelect';

interface GradeApprovalConsoleProps {
  onDataChanged: () => void;
  focusFilter?: { nonce: number; status?: string };
  focusCourse?: { nonce: number; courseId?: string };
  embedded?: boolean;
}

interface CourseRosterGroup {
  key: string;
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  termCode: string;
  departmentNameAr: string;
  departmentNameEn: string;
  credits: number;
  isRemedial: boolean;
  rows: GradeRow[];
  counts: Record<GradeStatus, number>;
}

export const GradeApprovalConsole: React.FC<GradeApprovalConsoleProps> = ({
  onDataChanged,
  focusFilter,
  focusCourse,
  embedded = false,
}) => {
  const { locale, actor, publicData, apiFetch, visualIdentity } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [grades, setGrades] = useState<GradeRow[]>([]);
  const [overrideRequests, setOverrideRequests] = useState<GradeOverrideRequest[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<string>(() => focusFilter?.status || 'ALL');
  const [gradeSearch, setGradeSearch] = useState('');
  const [courseFilter, setCourseFilter] = useState(() => focusCourse?.courseId || '');
  const [termFilter, setTermFilter] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [loading, setLoading] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Edit individual student score modal state (prior to submitting course roster)
  const [editingRow, setEditingRow] = useState<GradeRow | null>(null);
  const [midterm, setMidterm] = useState(0);
  const [activity, setActivity] = useState(0);
  const [finalScore, setFinalScore] = useState(0);
  const [absencePct, setAbsencePct] = useState(0);
  const [excused, setExcused] = useState(false);

  // Course-level Dean Permanent Lock modal state
  const [lockingCourse, setLockingCourse] = useState<CourseRosterGroup | null>(null);
  const [decreeRef, setDecreeRef] = useState('');

  // Open Objective Review modal (individual petition on already locked row)
  const [reviewOpenRow, setReviewOpenRow] = useState<GradeRow | null>(null);
  const [requestRef, setRequestRef] = useState('');

  // Commit Objective Review modal
  const [commitRow, setCommitRow] = useState<GradeRow | null>(null);
  const [adjustedFinal, setAdjustedFinal] = useState(0);
  const [committeeReportRef, setCommitteeReportRef] = useState('');

  // Inline Batch Course Score Entry state (spreadsheet mode per course)
  const [batchEditingKey, setBatchEditingKey] = useState<string | null>(null);
  const [batchDrafts, setBatchDrafts] = useState<
    Record<
      string,
      {
        midtermScore: number;
        researchActivity: number;
        finalExamScore: number;
        absencePercentage: number;
        hasApprovedExcuse: boolean;
      }
    >
  >({});
  const [batchSaving, setBatchSaving] = useState(false);

  // Course Results Roster A4 Report (Form 06) state
  const [issuingCourseKey, setIssuingCourseKey] = useState<string | null>(null);
  const [rosterReport, setRosterReport] = useState<CourseRosterReportPayload | null>(null);

  // Instructor Attendance Verification mode & petition certificate preview
  const [attendanceVerificationActive, setAttendanceVerificationActive] = useState(false);
  const [verifyingCourseKeys, setVerifyingCourseKeys] = useState<Record<string, boolean>>({});
  const [petitionsOnlyFilter, setPetitionsOnlyFilter] = useState(false);
  const [verifyingEnrollmentId, setVerifyingEnrollmentId] = useState<string | null>(null);
  const [previewPetitionCert, setPreviewPetitionCert] =
    useState<GradeAttendancePetitionSummary | null>(null);

  // Grade Override Request modal & HOD resolution state
  const [overrideModalCandidates, setOverrideModalCandidates] = useState<GradeRow[]>([]);
  const [overrideSelectedGradeId, setOverrideSelectedGradeId] = useState<string>('');
  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');
  const [overrideProposeScores, setOverrideProposeScores] = useState(false);
  const [overrideMidterm, setOverrideMidterm] = useState(0);
  const [overrideActivity, setOverrideActivity] = useState(0);
  const [overrideFinal, setOverrideFinal] = useState(0);
  const [overrideSubmitting, setOverrideSubmitting] = useState(false);
  const [overrideModalError, setOverrideModalError] = useState<string | null>(null);
  const [overrideReviewerNotes, setOverrideReviewerNotes] = useState<Record<string, string>>({});
  const [resolvingOverrideId, setResolvingOverrideId] = useState<string | null>(null);

  const instructorScopedCourseIds = useMemo(() => {
    if (!actor) return new Set<string>();
    return new Set(
      actor.scopes
        .filter((s) => s.scopeLevel === ScopeLevel.COURSE)
        .map((s) => s.targetId)
    );
  }, [actor]);

  const canInstructorMutateCourse = useCallback(
    (courseId: string) => {
      if (!actor) return false;
      if (
        actor.scopes.some(
          (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
        )
      ) {
        return true;
      }
      return instructorScopedCourseIds.has(courseId);
    },
    [actor, instructorScopedCourseIds]
  );

  const loadGrades = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    const [res, termsRes, overridesRes] = await Promise.all([
      apiFetch<{ grades: GradeRow[] }>('/api/v1/grad-studies/grades'),
      apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
      apiFetch<{ requests: GradeOverrideRequest[] }>('/api/v1/grad-studies/grade-overrides'),
    ]);
    setLoading(false);
    if (res.ok) {
      setGrades(res.data.grades);
    }
    if (termsRes.ok) {
      setGovernedTerms(termsRes.data.terms ?? []);
    }
    if (overridesRes.ok) {
      setOverrideRequests(overridesRes.data.requests ?? []);
    }
  }, [actor, apiFetch]);

  useEffect(() => {
    loadGrades();
  }, [loadGrades]);

  useEffect(() => {
    if (!overrideModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !overrideSubmitting) {
        setOverrideModalOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [overrideModalOpen, overrideSubmitting]);

  useEffect(() => {
    if (!focusFilter?.status) return;
    setStatusFilter(focusFilter.status);
  }, [focusFilter]);

  useEffect(() => {
    if (!focusCourse) return;
    setCourseFilter(focusCourse.courseId || '');
  }, [focusCourse]);

  const statusCounts = useMemo(() => {
    const map: Record<string, number> = { ALL: grades.length };
    for (const st of Object.values(GradeStatus)) {
      map[st] = 0;
    }
    for (const g of grades) {
      map[g.status] = (map[g.status] ?? 0) + 1;
    }
    return map;
  }, [grades]);

  const myRoleActionTargetStatus = useMemo(() => {
    const eff = actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole;
    if (eff === RoleCode.COURSE_INSTRUCTOR) return GradeStatus.DRAFT;
    if (eff === RoleCode.HEAD_OF_DEPARTMENT) return GradeStatus.SUBMITTED_BY_INSTRUCTOR;
    if (eff === RoleCode.COLLEGE_DEAN_GRAD_CHAIR) return GradeStatus.APPROVED_BY_DEPT;
    if (eff === RoleCode.GRADE_REVIEW_COMMITTEE) return GradeStatus.UNDER_OBJECTIVE_REVIEW;
    return null;
  }, [actor?.activeRole, actor?.activeRoleMeta?.baseRoleCode]);

  const filterLookups = useMemo(() => {
    const courseMap = new Map<string, { id: string; code: string; titleAr: string; titleEn: string }>();
    const termSet = new Set<string>();
    const deptMap = new Map<string, { id: string; nameAr: string; nameEn: string }>();
    for (const g of grades) {
      if (!courseMap.has(g.courseId)) {
        courseMap.set(g.courseId, {
          id: g.courseId,
          code: g.courseCode,
          titleAr: g.courseTitleAr,
          titleEn: g.courseTitleEn,
        });
      }
      termSet.add(g.termCode);
      if (!deptMap.has(g.departmentId)) {
        deptMap.set(g.departmentId, {
          id: g.departmentId,
          nameAr: g.departmentNameAr,
          nameEn: g.departmentNameEn,
        });
      }
    }
    return {
      courses: Array.from(courseMap.values()).sort((a, b) => a.code.localeCompare(b.code)),
      terms: Array.from(termSet).sort(),
      departments: Array.from(deptMap.values()),
    };
  }, [grades]);

  const courseGroups = useMemo<CourseRosterGroup[]>(() => {
    const q = gradeSearch.trim().toLowerCase();
    const filteredRows = grades.filter((g) => {
      if (statusFilter !== 'ALL' && g.status !== statusFilter) return false;
      if (courseFilter && g.courseId !== courseFilter) return false;
      if (termFilter && g.termCode !== termFilter) return false;
      if (deptFilter && g.departmentId !== deptFilter) return false;
      if (petitionsOnlyFilter && (g.attendancePetitions?.length ?? 0) === 0) return false;
      if (!q) return true;
      return (
        g.courseCode.toLowerCase().includes(q) ||
        g.courseTitleAr.toLowerCase().includes(q) ||
        g.courseTitleEn.toLowerCase().includes(q) ||
        g.studentNameAr.toLowerCase().includes(q) ||
        g.studentNameEn.toLowerCase().includes(q) ||
        g.studentRegNo.toLowerCase().includes(q) ||
        (g.decreeRef || '').toLowerCase().includes(q)
      );
    });

    const map = new Map<string, CourseRosterGroup>();
    for (const g of filteredRows) {
      const key = `${g.courseId}::${g.termCode}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          courseId: g.courseId,
          courseCode: g.courseCode,
          courseTitleAr: g.courseTitleAr,
          courseTitleEn: g.courseTitleEn,
          termCode: g.termCode,
          departmentNameAr: g.departmentNameAr,
          departmentNameEn: g.departmentNameEn,
          credits: g.credits,
          isRemedial: g.isRemedial,
          rows: [],
          counts: {
            [GradeStatus.DRAFT]: 0,
            [GradeStatus.SUBMITTED_BY_INSTRUCTOR]: 0,
            [GradeStatus.APPROVED_BY_DEPT]: 0,
            [GradeStatus.LOCKED_BY_COLLEGE]: 0,
            [GradeStatus.UNDER_OBJECTIVE_REVIEW]: 0,
          },
        };
        map.set(key, group);
      }
      group.rows.push(g);
      group.counts[g.status] = (group.counts[g.status] ?? 0) + 1;
    }

    return Array.from(map.values()).sort((a, b) => a.courseCode.localeCompare(b.courseCode));
  }, [courseFilter, deptFilter, gradeSearch, grades, petitionsOnlyFilter, statusFilter, termFilter]);

  const petitionStats = useMemo(() => {
    let total = 0;
    let pending = 0;
    for (const g of grades) {
      const list = g.attendancePetitions ?? [];
      if (list.length > 0) total += 1;
      if (list.some((p) => p.status === 'PENDING')) pending += 1;
    }
    return { studentsWithPetitions: total, pendingCount: pending };
  }, [grades]);

  const pendingOverrideByGradeId = useMemo(() => {
    const map = new Map<string, GradeOverrideRequest>();
    for (const req of overrideRequests) {
      if (req.status === 'PENDING_DEPT_APPROVAL') {
        map.set(req.gradeId, req);
      }
    }
    return map;
  }, [overrideRequests]);

  const visibleOverrideRequests = useMemo(() => {
    const q = gradeSearch.trim().toLowerCase();
    return overrideRequests.filter((req) => {
      if (courseFilter && req.courseId !== courseFilter) return false;
      if (deptFilter && req.departmentId !== deptFilter) return false;
      if (termFilter && req.termCode !== termFilter) return false;
      if (q) {
        const hit =
          req.courseCode.toLowerCase().includes(q) ||
          req.studentNameAr.toLowerCase().includes(q) ||
          req.studentNameEn.toLowerCase().includes(q) ||
          req.studentRegNo.toLowerCase().includes(q) ||
          req.reason.toLowerCase().includes(q);
        if (!hit) return false;
      }
      return true;
    });
  }, [courseFilter, deptFilter, gradeSearch, overrideRequests, termFilter]);

  const activeOverrideRow = useMemo(
    () =>
      overrideModalCandidates.find((r) => r.gradeId === overrideSelectedGradeId) ??
      overrideModalCandidates[0] ??
      null,
    [overrideModalCandidates, overrideSelectedGradeId]
  );

  const hasActiveFilters = Boolean(
    statusFilter !== 'ALL' ||
      gradeSearch.trim() ||
      courseFilter ||
      termFilter ||
      deptFilter ||
      petitionsOnlyFilter
  );

  const resetFilters = () => {
    setStatusFilter('ALL');
    setGradeSearch('');
    setCourseFilter('');
    setTermFilter('');
    setDeptFilter('');
    setPetitionsOnlyFilter(false);
  };

  if (!actor) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        {t.auth.notSignedInPrompt}
      </div>
    );
  }

  const handleSaveScores = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRow) return;
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/enrollments/${editingRow.enrollmentId}/grade`, {
      method: 'PUT',
      body: JSON.stringify({
        midtermScore: midterm,
        researchActivity: activity,
        finalExamScore: finalScore,
        absencePercentage: absencePct,
        hasApprovedExcuse: excused,
      }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update grade' });
      return;
    }
    setEditingRow(null);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم رصد الدرجة وحساب ضوابط الغياب بنجاح.' : 'Grade saved & absence rules applied.',
    });
    await loadGrades();
    onDataChanged();
  };

  const handleAction = async (path: string, body?: Record<string, unknown>, okMsg?: string) => {
    setFeedback(null);
    const res = await apiFetch<{ updatedCount?: number }>(path, {
      method: 'POST',
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Operation rejected' });
      return false;
    }
    const countNote =
      typeof res.data?.updatedCount === 'number'
        ? isAr
          ? ` (${res.data.updatedCount} طالب)`
          : ` (${res.data.updatedCount} students)`
        : '';
    setFeedback({
      type: 'ok',
      text: `${okMsg || (isAr ? 'تم تنفيذ الإجراء بنجاح.' : 'Action succeeded.')}${countNote}`,
    });
    await loadGrades();
    onDataChanged();
    return true;
  };

  const startBatchEdit = (group: CourseRosterGroup) => {
    const drafts: typeof batchDrafts = {};
    for (const row of group.rows) {
      if (row.status === GradeStatus.DRAFT) {
        drafts[row.enrollmentId] = {
          midtermScore: typeof row.midtermScore === 'number' ? row.midtermScore : 0,
          researchActivity: typeof row.researchActivity === 'number' ? row.researchActivity : 0,
          finalExamScore: typeof row.finalExamScore === 'number' ? row.finalExamScore : 0,
          absencePercentage: row.absencePercentage,
          hasApprovedExcuse: row.hasApprovedExcuse,
        };
      }
    }
    setBatchDrafts(drafts);
    setBatchEditingKey(group.key);
    setFeedback(null);
  };

  const updateBatchDraft = (
    enrollmentId: string,
    patch: Partial<{
      midtermScore: number;
      researchActivity: number;
      finalExamScore: number;
      absencePercentage: number;
      hasApprovedExcuse: boolean;
    }>
  ) => {
    setBatchDrafts((prev) => {
      const current = prev[enrollmentId] ?? {
        midtermScore: 0,
        researchActivity: 0,
        finalExamScore: 0,
        absencePercentage: 0,
        hasApprovedExcuse: false,
      };
      return {
        ...prev,
        [enrollmentId]: { ...current, ...patch },
      };
    });
  };

  const handleSaveBatchCourseScores = async (group: CourseRosterGroup) => {
    const entries = group.rows
      .filter((r) => r.status === GradeStatus.DRAFT && batchDrafts[r.enrollmentId])
      .map((r) => ({
        enrollmentId: r.enrollmentId,
        ...batchDrafts[r.enrollmentId],
      }));

    if (entries.length === 0) return;
    setBatchSaving(true);
    setFeedback(null);
    const res = await apiFetch<{ updatedCount: number }>(
      `/api/v1/grad-studies/courses/${group.courseId}/grades/batch`,
      {
        method: 'PUT',
        body: JSON.stringify({ entries }),
      }
    );
    setBatchSaving(false);

    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Batch grade update failed' });
      return;
    }

    setBatchEditingKey(null);
    setBatchDrafts({});
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم حفظ وتقييم درجات جميع طلبة مقرر ${group.courseCode} جماعياً (${res.data.updatedCount} طالب).`
        : `Batch saved & evaluated scores for ${group.courseCode} (${res.data.updatedCount} students).`,
    });
    await loadGrades();
    onDataChanged();
  };

  const handleIssueCourseRoster = async (group: CourseRosterGroup) => {
    setIssuingCourseKey(group.key);
    setFeedback(null);
    const res = await apiFetch<CourseRosterReportPayload>(
      '/api/v1/grad-studies/reports/course-roster',
      {
        method: 'POST',
        body: JSON.stringify({
          courseId: group.courseId,
          termCode: group.termCode,
        }),
      }
    );
    setIssuingCourseKey(null);
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to issue course roster' });
      return;
    }
    setRosterReport(res.data);
  };

  const handleToggleAttendanceVerification = async (row: GradeRow, nextExcused: boolean) => {
    setVerifyingEnrollmentId(row.enrollmentId);
    setFeedback(null);
    const res = await apiFetch<{
      enrollmentId: string;
      hasApprovedExcuse: boolean;
      absencePercentage: number;
      isBarredFromExam: boolean;
      resolvedExcuseIds: string[];
      revertedExcuseIds: string[];
    }>(`/api/v1/grad-studies/enrollments/${row.enrollmentId}/attendance-verification`, {
      method: 'POST',
      body: JSON.stringify({ excused: nextExcused }),
    });
    setVerifyingEnrollmentId(null);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || 'Attendance verification update failed',
      });
      return;
    }

    const pctStr = formatNumberEn(res.data.absencePercentage, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    const studentLabel = isAr ? row.studentNameAr : row.studentNameEn;
    setFeedback({
      type: 'ok',
      text: nextExcused
        ? isAr
          ? `تم تفعيل حالة (بعذر) للطالب ${studentLabel} (${row.courseCode}) وتحديث تتبع الحضور إلى ${pctStr}% غياب.`
          : `Flagged Excused status for ${studentLabel} (${row.courseCode}) — attendance tracking updated to ${pctStr}% absence.`
        : isAr
          ? `تم إلغاء حالة (بعذر) للطالب ${studentLabel} (${row.courseCode}) وإعادة احتساب الغياب إلى ${pctStr}%.`
          : `Cleared Excused status for ${studentLabel} (${row.courseCode}) — attendance recalculated to ${pctStr}%.`,
    });

    await loadGrades();
    onDataChanged();
  };

  const isGradeFinalizedForOverride = (st: GradeStatus) =>
    st === GradeStatus.SUBMITTED_BY_INSTRUCTOR ||
    st === GradeStatus.APPROVED_BY_DEPT ||
    st === GradeStatus.LOCKED_BY_COLLEGE;

  const syncOverrideModalScoresFromRow = (row: GradeRow) => {
    setOverrideMidterm(typeof row.midtermScore === 'number' ? row.midtermScore : 0);
    setOverrideActivity(typeof row.researchActivity === 'number' ? row.researchActivity : 0);
    setOverrideFinal(typeof row.finalExamScore === 'number' ? row.finalExamScore : 0);
  };

  const openGradeOverrideModal = (targetRow: GradeRow, groupRows?: GradeRow[]) => {
    const finalizedCandidates = (groupRows ?? [targetRow]).filter((r) =>
      isGradeFinalizedForOverride(r.status)
    );
    const candidates = finalizedCandidates.length > 0 ? finalizedCandidates : [targetRow];
    setOverrideModalCandidates(candidates);
    setOverrideSelectedGradeId(targetRow.gradeId);
    syncOverrideModalScoresFromRow(targetRow);
    setOverrideReason('');
    setOverrideProposeScores(false);
    setOverrideModalError(null);
    setOverrideModalOpen(true);
  };

  const handleSubmitGradeOverrideRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeOverrideRow) return;

    const trimmedReason = overrideReason.trim();
    if (trimmedReason.length < 10) {
      setOverrideModalError(
        isAr
          ? 'يرجى كتابة مبرر واضح لطلب تعديل الدرجة (10 أحرف على الأقل).'
          : 'Please document a clear reason of at least 10 characters.'
      );
      return;
    }

    setOverrideSubmitting(true);
    setOverrideModalError(null);
    setFeedback(null);

    const payload: Record<string, unknown> = {
      reason: trimmedReason,
    };
    if (overrideProposeScores) {
      payload.proposedMidtermScore = overrideMidterm;
      payload.proposedResearchActivity = overrideActivity;
      payload.proposedFinalExamScore = overrideFinal;
    }

    const res = await apiFetch<{
      request: GradeOverrideRequest;
      notifiedHeads: Array<{ userId: string; fullNameAr: string; fullNameEn: string }>;
    }>(`/api/v1/grad-studies/grades/${activeOverrideRow.gradeId}/override-request`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    setOverrideSubmitting(false);

    if (!res.ok) {
      setOverrideModalError(
        res.errorMessage ||
          (isAr ? 'تعذر إرسال طلب تعديل الدرجة.' : 'Failed to submit grade override request.')
      );
      return;
    }

    const headNames = (res.data.notifiedHeads ?? [])
      .map((h) => (isAr ? h.fullNameAr : h.fullNameEn))
      .filter(Boolean);

    setOverrideModalOpen(false);
    setOverrideReason('');
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم إرسال طلب تعديل الدرجة للطالب ${activeOverrideRow.studentNameAr} (${activeOverrideRow.courseCode}) وإشعار رئيس القسم${headNames.length > 0 ? ` (${headNames.join('، ')})` : ''} للمراجعة والاعتماد.`
        : `Grade override request submitted for ${activeOverrideRow.studentNameEn} (${activeOverrideRow.courseCode}). Head of Department${headNames.length > 0 ? ` (${headNames.join(', ')})` : ''} notified for approval.`,
    });
    await loadGrades();
    onDataChanged();
  };

  const handleResolveGradeOverride = async (
    requestId: string,
    decision: 'APPROVED' | 'REJECTED'
  ) => {
    const notes = (overrideReviewerNotes[requestId] ?? '').trim();
    if (decision === 'REJECTED' && notes.length < 5) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال سبب رفض طلب تعديل الدرجة في حقل الملاحظات (5 أحرف على الأقل).'
          : 'Please enter reviewer notes (at least 5 characters) before rejecting an override request.',
      });
      return;
    }

    setResolvingOverrideId(requestId);
    setFeedback(null);
    const res = await apiFetch<{
      request: GradeOverrideRequest;
      reopenedToDraft: boolean;
    }>(`/api/v1/grad-studies/grade-overrides/${encodeURIComponent(requestId)}/resolve`, {
      method: 'POST',
      body: JSON.stringify({
        decision,
        reviewerNotes: notes || undefined,
      }),
    });
    setResolvingOverrideId(null);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر البت في طلب تعديل الدرجة.' : 'Failed to resolve grade override request.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text:
        decision === 'APPROVED'
          ? isAr
            ? `تمت الموافقة على طلب التعديل وإعادة فتح الدرجة في مقرر ${res.data.request.courseCode} كمسودة (DRAFT) لاستكمال الرصد والاعتماد.`
            : `Approved grade override for ${res.data.request.courseCode} and reopened grade to DRAFT for instructor update & re-submission.`
          : isAr
            ? `تم رفض طلب تعديل الدرجة في مقرر ${res.data.request.courseCode} وإشعار أستاذ المقرر.`
            : `Rejected grade override request for ${res.data.request.courseCode} and notified the instructor.`,
    });
    await loadGrades();
    onDataChanged();
  };

  const formatPetitionCategory = (cat: GradeAttendancePetitionSummary['category']) => {
    if (cat === 'MEDICAL') return isAr ? 'عذر طبي' : 'Medical';
    if (cat === 'OFFICIAL_MISSION') return isAr ? 'مهمة رسمية' : 'Official Mission';
    return isAr ? 'ظرف طارئ' : 'Emergency';
  };

  const formatPetitionStatus = (st: GradeAttendancePetitionSummary['status']) => {
    if (st === 'APPROVED') return isAr ? 'معتمد' : 'Approved';
    if (st === 'REJECTED') return isAr ? 'مرفوض' : 'Rejected';
    return isAr ? 'قيد المراجعة' : 'Pending';
  };

  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const evaluatePreviewScore = (
    m: number,
    a: number,
    f: number,
    abs: number,
    hasExcuse: boolean,
    isRemedial: boolean
  ) => {
    const acadParams = publicData?.academicParams;
    const maxAbsence = acadParams?.maxAbsencePct ?? 25;
    const passMin = acadParams?.minCoursePassGrade ?? 65;
    const excMin = acadParams?.excellentMin ?? 85;
    const vgMin = acadParams?.veryGoodMin ?? 75;
    const goodMin = acadParams?.goodMin ?? 65;
    const barred = abs > maxAbsence && !hasExcuse;
    const total = Number((m + a + f).toFixed(1));
    if (barred) {
      return {
        total,
        barred: true,
        passed: false,
        labelAr: `محروم غياب (>${maxAbsence}%)`,
        labelEn: `Barred (Absence >${maxAbsence}%)`,
        letterCode: 'DN' as const,
        letterTone: 'barred' as const,
      };
    }
    const passed = total >= passMin;
    if (isRemedial) {
      return {
        total,
        barred: false,
        passed,
        labelAr: passed ? 'ناجح (استدراكي)' : 'راسب (استدراكي)',
        labelEn: passed ? 'Pass (Remedial)' : 'Fail (Remedial)',
        letterCode: passed ? ('P' as const) : ('NP' as const),
        letterTone: passed ? ('pass' as const) : ('fail' as const),
      };
    }
    let labelAr = 'راسب';
    let labelEn = 'Fail';
    if (total >= excMin) {
      labelAr = 'ممتاز';
      labelEn = 'Excellent';
    } else if (total >= vgMin) {
      labelAr = 'جيد جداً';
      labelEn = 'Very Good';
    } else if (total >= goodMin) {
      labelAr = 'جيد';
      labelEn = 'Good';
    }
    const letterInfo = computeLetterGrade({
      totalScore: barred ? 0 : total,
      isPassed: passed,
      isRemedial,
      isBarredFromExam: barred,
      thresholds: acadParams,
    });
    return { total, barred: false, passed, labelAr, labelEn, letterCode: letterInfo.code, letterTone: letterInfo.tone };
  };

  // Sub-Page 1: Full-Page Student Score & Absence Editor
  if (editingRow) {
    const preview = evaluatePreviewScore(
      midterm,
      activity,
      finalScore,
      absencePct,
      excused,
      editingRow.isRemedial
    );
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setEditingRow(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى مسار اعتماد الدرجات' : 'Back to Grade Console'}</span>
            </button>
            <h2 className="text-xl font-semibold text-slate-900 pt-1">
              {t.grades.editScores} · {editingRow.courseCode}
            </h2>
            <p className="text-xs text-slate-600">
              {isAr ? editingRow.courseTitleAr : editingRow.courseTitleEn}
              {' · '}
              <span className="font-mono">{editingRow.termCode}</span>
              {' · '}
              {isAr ? editingRow.departmentNameAr : editingRow.departmentNameEn}
            </p>
          </div>
          <div className="text-xs text-slate-600 text-end">
            <div className="font-semibold text-slate-900">
              {isAr ? editingRow.studentNameAr : editingRow.studentNameEn}
            </div>
            <div className="font-mono text-slate-500 mt-0.5">{editingRow.studentRegNo}</div>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSaveScores}
            className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-5"
          >
            <div className="border-b border-slate-200 pb-3">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'تفصيل درجات المقرر ونسبة الغياب' : 'Course Score Breakdown & Attendance'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'الحد الأقصى: النصفي 20 · النشاط البحثي 20 · الامتحان النهائي 60 (المجموع 100).'
                  : 'Maximum weights: Midterm 20 · Research Activity 20 · Final Exam 60 (Total 100).'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label htmlFor="grade-edit-midterm" className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.studentPortal.midtermCol} (/20)
                </label>
                <input
                  id="grade-edit-midterm"
                  type="number"
                  min={0}
                  max={20}
                  step="0.5"
                  value={midterm}
                  onChange={(e) => setMidterm(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="grade-edit-activity" className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.studentPortal.activityCol} (/20)
                </label>
                <input
                  id="grade-edit-activity"
                  type="number"
                  min={0}
                  max={20}
                  step="0.5"
                  value={activity}
                  onChange={(e) => setActivity(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="grade-edit-final" className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.studentPortal.finalCol} (/60)
                </label>
                <input
                  id="grade-edit-final"
                  type="number"
                  min={0}
                  max={60}
                  step="0.5"
                  value={finalScore}
                  onChange={(e) => setFinalScore(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end border-t border-slate-200 pt-4">
              <div>
                <label htmlFor="grade-edit-absence" className="block text-xs font-medium text-slate-700 mb-1.5">
                  {t.grades.absencePct}
                </label>
                <input
                  id="grade-edit-absence"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={absencePct}
                  onChange={(e) => setAbsencePct(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                />
              </div>
              <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excused}
                  onChange={(e) => setExcused(e.target.checked)}
                />
                <span>{t.grades.excused}</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-4">
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium whitespace-nowrap"
              >
                <Save className="w-3.5 h-3.5 shrink-0" />
                <span>{t.grades.saveScores}</span>
              </button>
            </div>
          </form>

          {/* Live Statutory Evaluation Preview */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'المعاينة الآلية وفق القرار (501)' : 'Live Decree 501 Evaluation Preview'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {editingRow.isRemedial
                  ? isAr
                    ? 'مقرر استدراكي: نجاح/رسوب (≥ 65%) ولا يدخل في المعدل التراكمي.'
                    : 'Remedial Course: Pass/Fail (≥ 65%), excluded from GPA.'
                  : isAr
                    ? 'مقرر تخصص أساسي: يُحتسب في المعدل التراكمي بنسبة نجاح ≥ 65%.'
                    : 'Core Course: Included in GPA, minimum passing score 65%.'}
              </p>
            </div>

            <div className="p-5 grid grid-cols-2 gap-4">
              <div>
                <div className="text-xs text-slate-500">{isAr ? 'المجموع المتوقع' : 'Calculated Total'}</div>
                <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                  {preview.total}%
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">{isAr ? 'التقدير اللائحي' : 'Grade Classification'}</div>
                <div
                  className={`mt-1 text-base font-semibold ${
                    preview.barred
                      ? 'text-red-700'
                      : preview.passed
                        ? 'text-emerald-800'
                        : 'text-red-700'
                  }`}
                >
                  <span className="font-mono font-bold me-1.5">{preview.letterCode}</span>
                  <span>· {isAr ? preview.labelAr : preview.labelEn}</span>
                </div>
              </div>
            </div>

            <div className="p-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'حالة الاعتماد الحالية' : 'Approval Status'}</span>
                <span className="font-medium text-slate-900">
                  {isAr
                    ? GRADE_STATUS_LABELS[editingRow.status]?.ar
                    : GRADE_STATUS_LABELS[editingRow.status]?.en}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'ضابط الغياب (>25%)' : 'Absence Rule (>25%)'}</span>
                <span className={preview.barred ? 'font-semibold text-red-700' : 'font-medium text-emerald-800'}>
                  {preview.barred
                    ? isAr
                      ? 'محروم من دخول الامتحان'
                      : 'Barred from Exam'
                    : isAr
                      ? 'مستوفٍ لنسبة الحضور'
                      : 'Eligible'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'الوحدات والمحاولة' : 'Credits & Attempt'}</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {editingRow.credits} cr · #{editingRow.attemptNumber}
                  {editingRow.isRetakeForImprovement ? (isAr ? ' (إعادة)' : ' (Retake)') : ''}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Sub-Page 2: Full-Page College Dean Permanent Course Lock
  if (lockingCourse) {
    const deptApprovedRows = lockingCourse.rows.filter(
      (r) => r.status === GradeStatus.APPROVED_BY_DEPT
    );
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setLockingCourse(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى مسار اعتماد الدرجات' : 'Back to Grade Console'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <Lock className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {t.grades.lockDean} · {lockingCourse.courseCode}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? lockingCourse.courseTitleAr : lockingCourse.courseTitleEn}
              {' · '}
              <span className="font-mono">{lockingCourse.termCode}</span>
              {' · '}
              {isAr ? lockingCourse.departmentNameAr : lockingCourse.departmentNameEn}
            </p>
          </div>
        </div>

        {feedback && (
          <div
            className={`rounded-lg border px-4 py-3 text-xs font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            {feedback.text}
          </div>
        )}

        {/* Course Certification Summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">{isAr ? 'إجمالي طلبة المادة' : 'Total Enrolled'}</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {lockingCourse.rows.length}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">{isAr ? 'جاهز للقفل بالكلية' : 'Ready to Lock (Dept)'}</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-brand">
              {deptApprovedRows.length}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">{isAr ? 'مقفل مسبقاً' : 'Already Locked'}</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {lockingCourse.counts[GradeStatus.LOCKED_BY_COLLEGE]}
            </div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs text-slate-500">{isAr ? 'الوحدات الدراسية' : 'Course Credits'}</div>
            <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {lockingCourse.credits}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Roster Preview Table */}
          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/70">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'معاينة الطلبة المشمولين بقرار الاعتماد والقفل النهائي'
                  : 'Students Included in College Permanent Lock'}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'رقم القيد' : 'Reg. No.'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{t.studentPortal.totalCol}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{t.studentPortal.labelCol}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{t.studentPortal.statusCol}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {lockingCourse.rows.map((r) => (
                    <tr
                      key={r.gradeId}
                      className={r.status === GradeStatus.APPROVED_BY_DEPT ? 'bg-emerald-50/30' : ''}
                    >
                      <td className="py-2.5 px-4 font-mono font-medium text-slate-900">
                        {r.studentRegNo}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900">
                        {isAr ? r.studentNameAr : r.studentNameEn}
                      </td>
                      <td className="py-2.5 px-4 text-center font-mono tabular-nums font-semibold">
                        {r.totalScore ?? '—'}
                      </td>
                      <td className="py-2.5 px-4">
                        <span className="font-mono font-bold text-slate-900 me-1.5">
                          {r.letterGrade ||
                            computeLetterGrade({
                              totalScore: r.totalScore,
                              isPassed: r.isPassed,
                              isRemedial: r.isRemedial,
                              isBarredFromExam: r.isBarredFromExam,
                              status: r.status,
                              thresholds: publicData?.academicParams,
                            }).code}
                        </span>
                        <span className="text-slate-600">
                          · {isAr ? r.gradeLabelAr : r.gradeLabelEn}
                        </span>
                      </td>
                      <td className="py-2.5 px-4 text-slate-700">
                        {isAr
                          ? GRADE_STATUS_LABELS[r.status]?.ar
                          : GRADE_STATUS_LABELS[r.status]?.en}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Decree Reference & Certification Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await handleAction(
                `/api/v1/grad-studies/courses/${lockingCourse.courseId}/grades/lock-college`,
                { termCode: lockingCourse.termCode, decreeRef },
                isAr
                  ? `تم اعتماد نتائج كل طلبة مقرر ${lockingCourse.courseCode} وقفلها نهائياً (423)`
                  : `All ${lockingCourse.courseCode} course grades locked by College Dean`
              );
              if (ok) setLockingCourse(null);
            }}
            className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-950">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <p className="leading-relaxed">
                {isAr
                  ? `سيتم اعتماد وقفل نتائج جميع الطلبة المعتمدين بالقسم في هذه المادة (${deptApprovedRows.length} طلبة) برمز HTTP 423، ويُحتسب المعدل العام تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية دون إمكانية التعديل اليدوي أو التلاعب به.`
                  : `This will permanently lock (HTTP 423) all department-approved grades in ${lockingCourse.courseCode} (${deptApprovedRows.length} students). GPAs are automatically recalculated strictly from the most recent official grades recorded per course and protected against unauthorized manual adjustments or tampering.`}
              </p>
            </div>

            <div>
              <label htmlFor="grade-lock-decree-ref" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.grades.decreeRefLabel}
              </label>
              <input
                id="grade-lock-decree-ref"
                type="text"
                required
                value={decreeRef}
                onChange={(e) => setDecreeRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setLockingCourse(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium whitespace-nowrap"
              >
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>{t.grades.lockDean}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Sub-Page 3: Full-Page Open Post-Lock Objective Review Petition
  if (reviewOpenRow) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setReviewOpenRow(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى مسار اعتماد الدرجات' : 'Back to Grade Console'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <Scale className="w-5 h-5 text-amber-700 shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {t.grades.openReview} · {reviewOpenRow.courseCode}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? reviewOpenRow.studentNameAr : reviewOpenRow.studentNameEn}
              {' · '}
              <span className="font-mono">{reviewOpenRow.studentRegNo}</span>
              {' · '}
              {isAr ? reviewOpenRow.courseTitleAr : reviewOpenRow.courseTitleEn}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Locked Grade Record Details */}
          <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'بيانات الدرجة المقفلة محل المراجعة' : 'Locked Grade Record Under Petition'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 font-mono">
                {reviewOpenRow.decreeRef || '—'} · {reviewOpenRow.termCode}
              </p>
            </div>
            <div className="p-5 grid grid-cols-2 sm:grid-cols-4 gap-4 text-center">
              <div>
                <div className="text-[11px] text-slate-500">{t.studentPortal.midtermCol}</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
                  {reviewOpenRow.midtermScore ?? '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{t.studentPortal.activityCol}</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
                  {reviewOpenRow.researchActivity ?? '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{t.studentPortal.finalCol}</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums">
                  {reviewOpenRow.finalExamScore ?? '—'}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">{t.studentPortal.totalCol}</div>
                <div className="mt-1 text-lg font-semibold font-mono tabular-nums text-slate-900">
                  {reviewOpenRow.totalScore ?? '—'}
                </div>
              </div>
            </div>
            <div className="p-5 flex items-center justify-between text-xs">
              <span className="text-slate-600">{t.studentPortal.labelCol}</span>
              <span className="font-semibold text-slate-900">
                <span className="font-mono font-bold me-1.5">
                  {reviewOpenRow.letterGrade ||
                    computeLetterGrade({
                      totalScore: reviewOpenRow.totalScore,
                      isPassed: reviewOpenRow.isPassed,
                      isRemedial: reviewOpenRow.isRemedial,
                      isBarredFromExam: reviewOpenRow.isBarredFromExam,
                      status: reviewOpenRow.status,
                      thresholds: publicData?.academicParams,
                    }).code}
                </span>
                · {isAr ? reviewOpenRow.gradeLabelAr : reviewOpenRow.gradeLabelEn}
              </span>
            </div>
          </div>

          {/* Open Objective Review Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await handleAction(
                `/api/v1/grad-studies/grades/${reviewOpenRow.gradeId}/open-review`,
                { requestRef },
                isAr ? 'تم فتح مسار المراجعة الموضوعية.' : 'Objective review opened.'
              );
              if (ok) setReviewOpenRow(null);
            }}
            className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-6 space-y-4"
          >
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'سيتم تحويل حالة هذه النتيجة من "معتمدة ومقفلة لائحياً" إلى "قيد المراجعة الموضوعية" لتمكين لجنة المراجعة الموضوعية للدرجات من فحص الورقة الامتحانية وإصدار القرار النهائي.'
                : 'Transitioning this record from College-Locked to Under Objective Review enables the Objective Grade Review Committee to inspect the exam paper and commit a statutory decision.'}
            </p>
            <div>
              <label htmlFor="grade-review-request-ref" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.grades.requestRefLabel}
              </label>
              <input
                id="grade-review-request-ref"
                type="text"
                required
                value={requestRef}
                onChange={(e) => setRequestRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setReviewOpenRow(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-amber-700 px-5 py-2 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
              >
                {t.grades.openReview}
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  // Sub-Page 4: Full-Page Objective Review Committee Decision & Re-Lock
  if (commitRow) {
    const oldFinal = typeof commitRow.finalExamScore === 'number' ? commitRow.finalExamScore : 0;
    const mScore = typeof commitRow.midtermScore === 'number' ? commitRow.midtermScore : 0;
    const aScore = typeof commitRow.researchActivity === 'number' ? commitRow.researchActivity : 0;
    const proposedPreview = evaluatePreviewScore(
      mScore,
      aScore,
      adjustedFinal,
      commitRow.absencePercentage,
      commitRow.hasApprovedExcuse,
      commitRow.isRemedial
    );
    const oldTotal = typeof commitRow.totalScore === 'number' ? commitRow.totalScore : mScore + aScore + oldFinal;
    const delta = Number((proposedPreview.total - oldTotal).toFixed(1));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setCommitRow(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى مسار اعتماد الدرجات' : 'Back to Grade Console'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <Gavel className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {t.grades.commitReview} · {commitRow.courseCode}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? commitRow.studentNameAr : commitRow.studentNameEn}
              {' · '}
              <span className="font-mono">{commitRow.studentRegNo}</span>
              {' · '}
              {isAr ? commitRow.courseTitleAr : commitRow.courseTitleEn}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Before vs After Comparison */}
          <div className="lg:col-span-6 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
            <div className="p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'مقارنة الدرجة قبل وبعد قرار اللجنة' : 'Before vs. After Committee Comparison'}
              </h3>
            </div>
            <div className="grid grid-cols-2 divide-x divide-slate-200">
              <div className="p-5 space-y-2">
                <div className="text-xs font-medium text-slate-500">
                  {isAr ? 'الدرجة السابقة المقفلة' : 'Previous Locked Score'}
                </div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-700">
                  {oldTotal}%
                </div>
                <div className="text-xs text-slate-600">
                  {t.studentPortal.finalCol}: <span className="font-mono">{oldFinal}/60</span>
                </div>
                <div className="text-xs font-medium text-slate-700">
                  <span className="font-mono font-bold me-1.5">
                    {commitRow.letterGrade ||
                      computeLetterGrade({
                        totalScore: commitRow.totalScore,
                        isPassed: commitRow.isPassed,
                        isRemedial: commitRow.isRemedial,
                        isBarredFromExam: commitRow.isBarredFromExam,
                        status: commitRow.status,
                        thresholds: publicData?.academicParams,
                      }).code}
                  </span>
                  · {isAr ? commitRow.gradeLabelAr : commitRow.gradeLabelEn}
                </div>
              </div>

              <div className="p-5 space-y-2 bg-emerald-50/30">
                <div className="text-xs font-medium text-brand">
                  {isAr ? 'الدرجة الجديدة المقترحة' : 'Proposed Committee Score'}
                </div>
                <div className="text-2xl font-semibold font-mono tabular-nums text-slate-900">
                  {proposedPreview.total}%
                  {delta !== 0 && (
                    <span
                      className={`mx-2 text-xs font-mono ${
                        delta > 0 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      ({delta > 0 ? `+${delta}` : delta})
                    </span>
                  )}
                </div>
                <div className="text-xs text-slate-600">
                  {t.studentPortal.finalCol}: <span className="font-mono">{adjustedFinal}/60</span>
                </div>
                <div
                  className={`text-xs font-semibold ${
                    proposedPreview.passed ? 'text-emerald-800' : 'text-red-700'
                  }`}
                >
                  <span className="font-mono font-bold me-1.5">{proposedPreview.letterCode}</span>
                  · {isAr ? proposedPreview.labelAr : proposedPreview.labelEn}
                </div>
              </div>
            </div>
            <div className="p-4 text-xs text-slate-600 flex items-center justify-between">
              <span>{isAr ? 'درجة أعمال السنة (النصفي + النشاط)' : 'Coursework (Midterm + Activity)'}</span>
              <span className="font-mono tabular-nums font-medium text-slate-900">
                {mScore} + {aScore} = {mScore + aScore} / 40
              </span>
            </div>
          </div>

          {/* Committee Decision Form */}
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const ok = await handleAction(
                `/api/v1/grad-studies/grades/${commitRow.gradeId}/commit-review`,
                { newFinalExamScore: adjustedFinal, committeeReportRef },
                isAr
                  ? 'تم اعتماد قرار لجنة المراجعة وإعادة قفل الدرجة.'
                  : 'Committee decision committed & grade re-locked.'
              );
              if (ok) setCommitRow(null);
            }}
            className="lg:col-span-6 rounded-lg border border-slate-200 bg-white p-6 space-y-4"
          >
            <div>
              <label htmlFor="grade-commit-final" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.grades.newFinalScoreLabel}
              </label>
              <input
                id="grade-commit-final"
                type="number"
                min={0}
                max={60}
                step="0.5"
                required
                value={adjustedFinal}
                onChange={(e) => setAdjustedFinal(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
              />
            </div>
            <div>
              <label htmlFor="grade-commit-report-ref" className="block text-xs font-medium text-slate-700 mb-1.5">
                {t.grades.reportRefLabel}
              </label>
              <input
                id="grade-commit-report-ref"
                type="text"
                required
                value={committeeReportRef}
                onChange={(e) => setCommitteeReportRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono"
              />
            </div>
            <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCommitRow(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium whitespace-nowrap"
              >
                <Gavel className="w-3.5 h-3.5 shrink-0" />
                <span>{t.grades.commitReview}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className={`space-y-6 ${rosterReport ? 'no-print' : ''}`}>
      <div className="space-y-3 border-b border-slate-200 pb-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            {embedded ? (
              <>
                <h3 className="text-base font-semibold text-slate-900">{t.grades.title}</h3>
                <p className="text-xs text-slate-500 mt-0.5">{t.grades.subtitle}</p>
              </>
            ) : (
              <>
                <h2 className="text-xl font-semibold text-slate-900">{t.grades.title}</h2>
                <p className="text-xs text-slate-600 mt-1">{t.grades.subtitle}</p>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Instructor Attendance Verification Mode Toggle */}
            <PermissionGate
              allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
              requiredPermission="GRADE_ENTRY_SUBMIT"
              blockWhenLocked={false}
            >
              <button
                type="button"
                role="switch"
                aria-checked={attendanceVerificationActive}
                onClick={() => {
                  const next = !attendanceVerificationActive;
                  setAttendanceVerificationActive(next);
                  if (!next) {
                    setVerifyingCourseKeys({});
                    setPetitionsOnlyFilter(false);
                  }
                }}
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  attendanceVerificationActive
                    ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                    : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                    attendanceVerificationActive ? 'bg-emerald-700' : 'bg-slate-300'
                  }`}
                >
                  <span
                    className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                      attendanceVerificationActive
                        ? isAr
                          ? '-translate-x-3.5'
                          : 'translate-x-3.5'
                        : isAr
                          ? '-translate-x-0.5'
                          : 'translate-x-0.5'
                    }`}
                  />
                </span>
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                <span>{isAr ? 'التحقق من الحضور' : 'Attendance Verification'}</span>
                {petitionStats.pendingCount > 0 && (
                  <span className="font-mono tabular-nums text-[11px] text-amber-800">
                    · {formatNumberEn(petitionStats.pendingCount)}{' '}
                    {isAr ? 'التماس' : 'pending'}
                  </span>
                )}
              </button>
            </PermissionGate>

            {/* Quick My-Role Action Queue Filter */}
            {myRoleActionTargetStatus && (
              <button
                type="button"
                onClick={() =>
                  setStatusFilter((prev) =>
                    prev === myRoleActionTargetStatus ? 'ALL' : myRoleActionTargetStatus
                  )
                }
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  statusFilter === myRoleActionTargetStatus
                    ? 'border-emerald-800 bg-emerald-800 text-white'
                    : 'border-emerald-300 bg-emerald-50/70 text-emerald-900 hover:bg-emerald-100'
                }`}
              >
                <span>{isAr ? 'طابور مهام دوري' : 'My Role Queue'}</span>
                <span className="font-mono tabular-nums">
                  ({formatNumberEn(statusCounts[myRoleActionTargetStatus] ?? 0)})
                </span>
              </button>
            )}

            {/* Interactive segmented status filter */}
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['ALL', ...Object.values(GradeStatus)] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    statusFilter === st
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {st === 'ALL'
                    ? `${t.grades.all} (${formatNumberEn(statusCounts.ALL ?? 0)})`
                    : `${isAr ? GRADE_STATUS_LABELS[st]?.ar : GRADE_STATUS_LABELS[st]?.en} (${formatNumberEn(statusCounts[st] ?? 0)})`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Multi-criteria Search & Searchable Dropdown Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-center">
          <div className="relative lg:col-span-2">
            <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2 start-2.5 pointer-events-none" />
            <input
              type="text"
              value={gradeSearch}
              onChange={(e) => setGradeSearch(e.target.value)}
              aria-label={isAr ? 'ابحث برمز المقرر أو اسم الطالب أو رقم القيد' : 'Search course code, student, reg no, or decree'}
              placeholder={
                isAr
                  ? 'ابحث برمز المقرر، اسم الطالب، رقم القيد، القرار...'
                  : 'Search course code, student, reg no, decree...'
              }
              className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
            />
            {gradeSearch && (
              <button
                type="button"
                onClick={() => setGradeSearch('')}
                aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                className="absolute top-2 end-2 text-slate-500 hover:text-slate-800"
              >
                <X aria-hidden="true" className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <SearchableSelect
            value={courseFilter}
            onChange={setCourseFilter}
            clearable
            ariaLabel={isAr ? 'تصفية حسب المقرر الدراسي' : 'Filter by course'}
            placeholder={isAr ? 'كل المقررات الدراسية' : 'All Courses'}
            searchPlaceholder={isAr ? 'بحث برمز أو اسم المقرر...' : 'Search courses...'}
            options={[
              { value: '', label: isAr ? 'كل المقررات الدراسية' : 'All Courses' },
              ...filterLookups.courses.map((c) => ({
                value: c.id,
                code: c.code,
                label: isAr ? c.titleAr : c.titleEn,
                keywords: `${c.titleAr} ${c.titleEn}`,
              })),
            ]}
          />

          <SearchableSelect
            value={deptFilter}
            onChange={setDeptFilter}
            clearable
            ariaLabel={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by department'}
            placeholder={isAr ? 'كل الأقسام العلمية' : 'All Departments'}
            options={[
              { value: '', label: isAr ? 'كل الأقسام العلمية' : 'All Departments' },
              ...filterLookups.departments.map((d) => ({
                value: d.id,
                label: isAr ? d.nameAr : d.nameEn,
                keywords: `${d.nameAr} ${d.nameEn}`,
              })),
            ]}
          />

          <div className="flex items-center gap-2">
            <div className="flex-1">
              <SearchableSelect
                value={termFilter}
                onChange={setTermFilter}
                clearable
                minWidth={170}
                ariaLabel={isAr ? 'تصفية حسب الفصل الدراسي' : 'Filter by term'}
                placeholder={isAr ? 'كل الفصول' : 'All Terms'}
                options={[
                  { value: '', label: isAr ? 'كل الفصول الدراسية' : 'All Terms' },
                  ...filterLookups.terms.map((tm) => ({ value: tm, label: tm })),
                ]}
              />
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetFilters}
                aria-label={isAr ? 'إعادة ضبط التصفية' : 'Reset Filters'}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                title={isAr ? 'إعادة ضبط التصفية' : 'Reset Filters'}
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {attendanceVerificationActive && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 px-4 py-2.5 text-xs text-emerald-950">
            <div className="flex items-center gap-2">
              <CalendarCheck2 className="w-4 h-4 text-emerald-800 shrink-0" />
              <span>
                {isAr
                  ? 'وضع التحقق من الحضور مفعّل: يمكنك تعيين حالة (بعذر) يدوياً للطلبة الذين قدموا التماسات رقمية لتحديث نسب الغياب وحالة الحرمان في منظومة الحضور الذكي تلقائياً.'
                  : 'Attendance Verification mode active: manually toggle Excused status for students with submitted digital petitions to automatically recalculate attendance tracking and exam barring.'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPetitionsOnlyFilter((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
                petitionsOnlyFilter
                  ? 'border-emerald-800 bg-emerald-800 text-white'
                  : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-50'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? `عرض مقدمي الالتماسات فقط (${formatNumberEn(petitionStats.studentsWithPetitions)})`
                  : `Petitions Only (${formatNumberEn(petitionStats.studentsWithPetitions)})`}
              </span>
            </button>
          </div>
        )}
      </div>

      {(actor.activeRole === RoleCode.SYSTEM_ADMIN ||
        actor.activeRole === RoleCode.FINANCE_OFFICER ||
        actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER) && (
        <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-3 text-xs text-amber-950 flex items-center gap-2.5">
          <Shield className="w-4 h-4 text-amber-800 shrink-0" />
          <span>
            {isAr
              ? 'وضع القراءة فقط بموجب مبدأ فصل السلطات: الرصد والاعتماد والقفل محصور حصراً في أستاذ المقرر، منسق القسم، عميد الكلية، ولجنة المراجعة الموضوعية.'
              : 'Read-only Separation of Powers mode: Score entry, department approval, college locking, and review verdicts are strictly reserved for academic and committee tiers.'}
          </span>
        </div>
      )}

      {feedback && (
        <div
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {visibleOverrideRequests.length > 0 && (() => {
        const pendingCount = visibleOverrideRequests.filter(
          (r) => r.status === 'PENDING_DEPT_APPROVAL'
        ).length;
        return (
          <section
            aria-label={t.grades.overrideQueueTitle}
            className="rounded-lg border border-slate-200 bg-white overflow-hidden"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-5 py-3.5">
              <div className="flex items-center gap-2.5">
                <BellRing className="w-4 h-4 text-amber-700 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {t.grades.overrideQueueTitle}{' '}
                    <span className="font-mono tabular-nums text-xs text-slate-500">
                      ({formatNumberEn(visibleOverrideRequests.length)})
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500">{t.grades.overrideQueueSubtitle}</p>
                </div>
              </div>
              {pendingCount > 0 && (
                <span className="text-xs font-medium text-amber-800 font-mono tabular-nums">
                  {formatNumberEn(pendingCount)} {t.grades.overrideStatusPending}
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-200">
              {visibleOverrideRequests.map((ov) => {
                const isPending = ov.status === 'PENDING_DEPT_APPROVAL';
                const isSelfRequester = actor.userId === ov.requestedByUserId;
                const isBusy = resolvingOverrideId === ov.id;
                const statusColor =
                  ov.status === 'APPROVED'
                    ? 'text-emerald-800'
                    : ov.status === 'REJECTED'
                      ? 'text-red-700'
                      : 'text-amber-800';
                const statusLabel =
                  ov.status === 'APPROVED'
                    ? t.grades.overrideStatusApproved
                    : ov.status === 'REJECTED'
                      ? t.grades.overrideStatusRejected
                      : t.grades.overrideStatusPending;

                return (
                  <div key={ov.id} className="p-4 sm:px-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-emerald-900">
                            {ov.courseCode}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {isAr ? ov.studentNameAr : ov.studentNameEn}
                          </span>
                          <span className="font-mono text-slate-500">· {ov.studentRegNo}</span>
                          <span className="font-mono text-slate-500">· {ov.termCode}</span>
                        </div>
                        <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2 tabular-nums">
                          <span>
                            {isAr ? 'مقدم الطلب:' : 'Requested by:'}{' '}
                            <strong className="font-medium text-slate-800">
                              {isAr ? ov.requestedByNameAr : ov.requestedByNameEn}
                            </strong>
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {isAr ? 'الحالة السابقة:' : 'Prior status:'}{' '}
                            {isAr
                              ? GRADE_STATUS_LABELS[ov.previousStatus]?.ar
                              : GRADE_STATUS_LABELS[ov.previousStatus]?.en}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">
                            {isAr ? 'الحالي:' : 'Current:'} {ov.currentTotalScore}
                            {ov.proposedTotalScore !== null
                              ? ` → ${isAr ? 'المقترح:' : 'Proposed:'} ${ov.proposedTotalScore}`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <div className="text-end text-xs">
                        <div className={`font-semibold ${statusColor}`}>{statusLabel}</div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {ov.createdAt.slice(0, 16).replace('T', ' ')}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border border-slate-200 bg-slate-50/70 px-3 py-2 text-xs text-slate-800">
                      <span className="font-medium text-slate-600 me-1.5">
                        {isAr ? 'المبرر الموثق:' : 'Documented Reason:'}
                      </span>
                      <span>{ov.reason}</span>
                      {ov.notifiedHodNames.length > 0 && (
                        <div className="mt-1 text-[11px] text-slate-500">
                          {isAr ? 'أُخطر رئيس القسم:' : 'Notified HOD:'}{' '}
                          {ov.notifiedHodNames.join('، ')}
                        </div>
                      )}
                      {ov.reviewerNotes && (
                        <div className="mt-1 text-[11px] text-slate-700">
                          {isAr ? 'ملاحظات القرار:' : 'Decision Notes:'} {ov.reviewerNotes}
                        </div>
                      )}
                    </div>

                    {isPending && (
                      <PermissionGate
                        allowedRoles={[RoleCode.HEAD_OF_DEPARTMENT]}
                        requiredPermission="GRADE_DEPT_APPROVE"
                        blockWhenLocked={false}
                      >
                        {isSelfRequester ? (
                          <p className="text-[11px] text-amber-800">
                            {isAr
                              ? 'فصل السلطات: لا يمكن لمن قدّم الطلب أن يبت فيه بنفسه.'
                              : 'Separation of Duties: You cannot resolve your own override request.'}
                          </p>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            <input
                              type="text"
                              value={overrideReviewerNotes[ov.id] ?? ''}
                              onChange={(e) =>
                                setOverrideReviewerNotes((prev) => ({
                                  ...prev,
                                  [ov.id]: e.target.value,
                                }))
                              }
                              aria-label={t.grades.overrideReviewerNotesLabel}
                              placeholder={t.grades.overrideReviewerNotesPlaceholder}
                              className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs placeholder:text-slate-400"
                            />
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleResolveGradeOverride(ov.id, 'APPROVED')}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t.grades.overrideApproveReopenBtn}</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleResolveGradeOverride(ov.id, 'REJECTED')}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{t.grades.overrideRejectBtn}</span>
                            </button>
                          </div>
                        )}
                      </PermissionGate>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })()}

      {loading ? (
        <div className="rounded-lg border border-slate-200 bg-white py-10 text-center text-xs text-slate-500">
          {isAr ? 'جاري تحميل كشوفات المواد...' : 'Loading course grade rosters...'}
        </div>
      ) : courseGroups.length === 0 ? (
        <div className="rounded-lg border border-slate-200 bg-white py-10 text-center text-xs text-slate-500">
          {isAr ? 'لا توجد كشوفات درجات مطابقة للتصفية.' : 'No course grade rosters match this filter.'}
        </div>
      ) : (
        <div className="space-y-6">
          {courseGroups.map((group) => {
            const draftCount = group.counts[GradeStatus.DRAFT] || 0;
            const submittedCount = group.counts[GradeStatus.SUBMITTED_BY_INSTRUCTOR] || 0;
            const deptApprovedCount = group.counts[GradeStatus.APPROVED_BY_DEPT] || 0;
            const lockedCount = group.counts[GradeStatus.LOCKED_BY_COLLEGE] || 0;
            const groupPetitionCount = group.rows.filter(
              (r) => (r.attendancePetitions?.length ?? 0) > 0
            ).length;
            const isCourseVerificationOpen =
              attendanceVerificationActive || Boolean(verifyingCourseKeys[group.key]);

            const termObj = governedTerms.find(
              (tm) =>
                tm.labelAr === group.termCode ||
                tm.labelEn === group.termCode ||
                tm.code === group.termCode
            );
            const gradeEntryWin = termObj?.windows.find((w) => w.windowType === 'GRADE_ENTRY');
            const gradeLockWin = termObj?.windows.find((w) => w.windowType === 'GRADE_LOCK');

            return (
              <div
                key={group.key}
                className="rounded-lg border border-slate-200 bg-white overflow-hidden"
              >
                {/* Course Roster Header + Whole-Course Batch Approval Actions */}
                <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-slate-50/80 px-5 py-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Layers className="w-4 h-4 text-emerald-800 shrink-0" />
                      <span className="font-mono text-xs font-semibold text-emerald-900">
                        {group.courseCode}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">
                        {isAr ? group.courseTitleAr : group.courseTitleEn}
                      </h3>
                      <span className="text-xs font-mono text-slate-500">· {group.termCode}</span>
                      {gradeEntryWin && (
                        <span
                          className={`text-[11px] font-mono tabular-nums ${
                            gradeEntryWin.isOpen ? 'text-emerald-700' : 'text-amber-700'
                          }`}
                        >
                          ·{' '}
                          {gradeEntryWin.isOpen
                            ? isAr
                              ? `رصد الدرجات مفتوح حتى ${gradeEntryWin.endDate}`
                              : `Grading open until ${gradeEntryWin.endDate}`
                            : isAr
                              ? `نافذة الرصد مغلقة (انتهت ${gradeEntryWin.endDate})`
                              : `Grading window closed (${gradeEntryWin.endDate})`}
                          {gradeLockWin &&
                            (isAr
                              ? ` · القفل حتى ${gradeLockWin.endDate}`
                              : ` · Lock until ${gradeLockWin.endDate}`)}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-600 font-mono tabular-nums">
                      {isAr ? group.departmentNameAr : group.departmentNameEn} ·{' '}
                      {isAr ? `${group.rows.length} طلبة` : `${group.rows.length} students`} ·{' '}
                      {group.isRemedial
                        ? isAr
                          ? 'مقرر استدراكي'
                          : 'Remedial'
                        : isAr
                          ? `${group.credits} وحدات`
                          : `${group.credits} credits`}
                      {draftCount > 0 && ` · ${isAr ? 'مسودة' : 'Draft'}: ${draftCount}`}
                      {submittedCount > 0 && ` · ${isAr ? 'محالة' : 'Submitted'}: ${submittedCount}`}
                      {deptApprovedCount > 0 &&
                        ` · ${isAr ? 'معتمدة بالقسم' : 'Dept Approved'}: ${deptApprovedCount}`}
                      {lockedCount > 0 && ` · ${isAr ? 'مقفلة' : 'Locked'}: ${lockedCount}`}
                    </p>
                  </div>

                  {/* Course-Wide Batch Actions & Official Roster Print */}
                  <div className="flex flex-wrap items-center gap-2">
                    <PermissionGate
                      allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
                      requiredPermission="GRADE_ENTRY_SUBMIT"
                      blockWhenLocked={false}
                    >
                      <button
                        type="button"
                        role="switch"
                        aria-checked={isCourseVerificationOpen}
                        onClick={() => {
                          if (attendanceVerificationActive) {
                            setAttendanceVerificationActive(false);
                            setVerifyingCourseKeys({});
                          } else {
                            setVerifyingCourseKeys((prev) => ({
                              ...prev,
                              [group.key]: !prev[group.key],
                            }));
                          }
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          isCourseVerificationOpen
                            ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                            : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <CalendarCheck2 className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                        <span>{isAr ? 'التحقق من الحضور' : 'Attendance Verification'}</span>
                        {groupPetitionCount > 0 && (
                          <span className="font-mono tabular-nums text-[11px] text-amber-800">
                            · {formatNumberEn(groupPetitionCount)}
                          </span>
                        )}
                      </button>
                    </PermissionGate>

                    {draftCount > 0 && (
                      <PermissionGate
                        allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
                        requiredPermission="GRADE_ENTRY_SUBMIT"
                      >
                        {batchEditingKey === group.key ? (
                          <>
                            <button
                              type="button"
                              disabled={batchSaving}
                              onClick={() => handleSaveBatchCourseScores(group)}
                              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>
                                {t.grades.saveBatchBtn} ({draftCount})
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={batchSaving}
                              onClick={() => {
                                setBatchEditingKey(null);
                                setBatchDrafts({});
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{t.grades.cancelBatchBtn}</span>
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => startBatchEdit(group)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                            >
                              <Table2 className="w-3.5 h-3.5 text-emerald-800" />
                              <span>
                                {t.grades.batchEntryBtn} ({draftCount})
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                handleAction(
                                  `/api/v1/grad-studies/courses/${group.courseId}/grades/submit`,
                                  { termCode: group.termCode },
                                  isAr
                                    ? `تمت إحالة نتائج كل طلبة مقرر ${group.courseCode} للقسم`
                                    : `Submitted entire ${group.courseCode} roster to department`
                                )
                              }
                              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                            >
                              <Send className="w-3.5 h-3.5" />
                              <span>
                                {t.grades.submitInstructor} ({draftCount})
                              </span>
                            </button>
                          </>
                        )}
                      </PermissionGate>
                    )}

                    {submittedCount > 0 && (
                      <PermissionGate
                        allowedRoles={[RoleCode.HEAD_OF_DEPARTMENT]}
                        requiredPermission="GRADE_DEPT_APPROVE"
                      >
                        <button
                          type="button"
                          onClick={() =>
                            handleAction(
                              `/api/v1/grad-studies/courses/${group.courseId}/grades/approve-dept`,
                              { termCode: group.termCode },
                              isAr
                                ? `تم اعتماد نتائج كل طلبة مقرر ${group.courseCode} على مستوى القسم`
                                : `Approved entire ${group.courseCode} roster by department`
                            )
                          }
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>
                            {t.grades.approveDept} ({submittedCount})
                          </span>
                        </button>
                      </PermissionGate>
                    )}

                    {deptApprovedCount > 0 && (
                      <PermissionGate
                        allowedRoles={[RoleCode.COLLEGE_DEAN_GRAD_CHAIR]}
                        requiredPermission="GRADE_COLLEGE_LOCK"
                      >
                        <button
                          type="button"
                          onClick={() => setLockingCourse(group)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>
                            {t.grades.lockDean} ({deptApprovedCount})
                          </span>
                        </button>
                      </PermissionGate>
                    )}

                    <PermissionGate
                      allowedRoles={[
                        RoleCode.UNIVERSITY_VP_ACADEMIC,
                        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                        RoleCode.HEAD_OF_DEPARTMENT,
                        RoleCode.GRAD_REGISTRAR,
                        RoleCode.COURSE_INSTRUCTOR,
                      ]}
                      requiredPermission="OFFICIAL_REPORT_ISSUE"
                      blockWhenLocked={false}
                    >
                      <button
                        type="button"
                        disabled={issuingCourseKey === group.key}
                        onClick={() => handleIssueCourseRoster(group)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-800" />
                        <span>{t.grades.issueCourseRoster}</span>
                      </button>
                    </PermissionGate>

                    {submittedCount + deptApprovedCount + lockedCount > 0 &&
                      canInstructorMutateCourse(group.courseId) && (
                      <PermissionGate
                        allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
                        requiredPermission="GRADE_ENTRY_SUBMIT"
                        blockWhenLocked={false}
                      >
                        {(() => {
                          const finalizedRows = group.rows.filter((r) =>
                            isGradeFinalizedForOverride(r.status)
                          );
                          const defaultRow =
                            finalizedRows.find((r) => !pendingOverrideByGradeId.has(r.gradeId)) ??
                            finalizedRows[0];
                          if (!defaultRow) return null;
                          return (
                            <button
                              type="button"
                              onClick={() => openGradeOverrideModal(defaultRow, finalizedRows)}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="w-3.5 h-3.5 text-amber-800" aria-hidden="true" />
                              <span>{t.grades.requestOverride}</span>
                            </button>
                          );
                        })()}
                      </PermissionGate>
                    )}
                  </div>
                </div>

                {/* Students Table Inside This Course */}
                <div className="overflow-x-auto">
                  <table className="w-full text-sm border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-white text-xs font-medium text-slate-600">
                        <th scope="col" className="py-2.5 px-4 text-start">{t.overview.regNo}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{t.overview.studentName}</th>
                        <th scope="col" className="py-2.5 px-4 text-end">{t.studentPortal.midtermCol}</th>
                        <th scope="col" className="py-2.5 px-4 text-end">{t.studentPortal.activityCol}</th>
                        <th scope="col" className="py-2.5 px-4 text-end">{t.studentPortal.finalCol}</th>
                        <th scope="col" className="py-2.5 px-4 text-end">{t.grades.absencePct}</th>
                        {isCourseVerificationOpen && (
                          <th scope="col" className="py-2.5 px-4 text-start">
                            {isAr ? 'التحقق من الحضور (الالتماسات)' : 'Attendance Verification'}
                          </th>
                        )}
                        <th scope="col" className="py-2.5 px-4 text-end">{t.studentPortal.totalCol}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">{t.studentPortal.statusCol}</th>
                        <th scope="col" className="py-2.5 px-4 text-start">
                          {isAr ? 'الرصد والمراجعة' : 'Score / Appeal'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {group.rows.map((g) => {
                        const isInlineEditing =
                          batchEditingKey === group.key &&
                          g.status === GradeStatus.DRAFT &&
                          Boolean(batchDrafts[g.enrollmentId]);
                        const draft = isInlineEditing ? batchDrafts[g.enrollmentId] : null;
                        const maxAbsenceLimit = publicData?.academicParams?.maxAbsencePct ?? 25;
                        const liveBarred =
                          draft &&
                          draft.absencePercentage > maxAbsenceLimit &&
                          !draft.hasApprovedExcuse;
                        const liveTotal = draft
                          ? liveBarred
                            ? 0
                            : Number(
                                (
                                  draft.midtermScore +
                                  draft.researchActivity +
                                  draft.finalExamScore
                                ).toFixed(2)
                              )
                          : null;

                        return (
                          <tr
                            key={g.gradeId}
                            className={isInlineEditing ? 'bg-emerald-50/40' : 'hover:bg-slate-50/70'}
                          >
                            <td className="py-3 px-4 font-mono text-xs text-slate-700">
                              {g.studentRegNo}
                            </td>
                            <td className="py-3 px-4 font-medium text-slate-900">
                              {isAr ? g.studentNameAr : g.studentNameEn}
                            </td>
                            <td className="py-3 px-4 text-end font-mono tabular-nums text-xs text-slate-700">
                              {draft ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={20}
                                  step="0.5"
                                  aria-label={isAr ? `الدرجة النصفية للطالب ${g.studentNameAr}` : `Midterm score for ${g.studentNameEn}`}
                                  value={draft.midtermScore}
                                  onChange={(e) =>
                                    updateBatchDraft(g.enrollmentId, {
                                      midtermScore: Number(e.target.value),
                                    })
                                  }
                                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-end text-xs font-mono"
                                />
                              ) : g.midtermScore === 'MASKED_FINANCIAL_HOLD' ? (
                                '***'
                              ) : (
                                <div className="inline-flex flex-col items-end gap-0.5">
                                  <span>{g.midtermScore}</span>
                                  {typeof g.midtermScore === 'number' &&
                                    g.midtermScore === 0 &&
                                    !g.isBarredFromExam &&
                                    ((typeof g.researchActivity === 'number' && g.researchActivity > 0) ||
                                      (typeof g.finalExamScore === 'number' && g.finalExamScore > 0)) && (
                                      <span className="font-sans text-[10px] font-medium text-amber-800 whitespace-nowrap">
                                        {isAr ? 'النصفي غير مرصود (0/20)' : 'Midterm 0/20 missing'}
                                      </span>
                                    )}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-end font-mono tabular-nums text-xs text-slate-700">
                              {draft ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={20}
                                  step="0.5"
                                  aria-label={isAr ? `درجة النشاط للطالب ${g.studentNameAr}` : `Activity score for ${g.studentNameEn}`}
                                  value={draft.researchActivity}
                                  onChange={(e) =>
                                    updateBatchDraft(g.enrollmentId, {
                                      researchActivity: Number(e.target.value),
                                    })
                                  }
                                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-end text-xs font-mono"
                                />
                              ) : g.researchActivity === 'MASKED_FINANCIAL_HOLD' ? (
                                '***'
                              ) : (
                                g.researchActivity
                              )}
                            </td>
                            <td className="py-3 px-4 text-end font-mono tabular-nums text-xs text-slate-700">
                              {draft ? (
                                <input
                                  type="number"
                                  min={0}
                                  max={60}
                                  step="0.5"
                                  aria-label={isAr ? `درجة الامتحان النهائي للطالب ${g.studentNameAr}` : `Final exam score for ${g.studentNameEn}`}
                                  value={draft.finalExamScore}
                                  onChange={(e) =>
                                    updateBatchDraft(g.enrollmentId, {
                                      finalExamScore: Number(e.target.value),
                                    })
                                  }
                                  className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-end text-xs font-mono"
                                />
                              ) : g.finalExamScore === 'MASKED_FINANCIAL_HOLD' ? (
                                '***'
                              ) : (
                                g.finalExamScore
                              )}
                            </td>
                            <td className="py-3 px-4 text-end font-mono tabular-nums text-xs">
                              {draft ? (
                                <div className="inline-flex flex-col items-end gap-1">
                                  <input
                                    type="number"
                                    min={0}
                                    max={100}
                                    step="0.5"
                                    aria-label={isAr ? `نسبة الغياب للطالب ${g.studentNameAr}` : `Absence percentage for ${g.studentNameEn}`}
                                    value={draft.absencePercentage}
                                    onChange={(e) =>
                                      updateBatchDraft(g.enrollmentId, {
                                        absencePercentage: Number(e.target.value),
                                      })
                                    }
                                    className="w-16 rounded border border-slate-300 bg-white px-2 py-1 text-end text-xs font-mono"
                                  />
                                  <label className="inline-flex items-center gap-1 text-[11px] text-slate-600 cursor-pointer">
                                    <input
                                      type="checkbox"
                                      checked={draft.hasApprovedExcuse}
                                      onChange={(e) =>
                                        updateBatchDraft(g.enrollmentId, {
                                          hasApprovedExcuse: e.target.checked,
                                        })
                                      }
                                    />
                                    <span>{t.grades.excused}</span>
                                  </label>
                                </div>
                              ) : (
                                <>
                                  <span
                                    className={
                                      g.isBarredFromExam
                                        ? 'text-red-700 font-semibold'
                                        : 'text-slate-700'
                                    }
                                  >
                                    {g.absencePercentage.toFixed(1)}%
                                  </span>
                                  <span className="block text-[11px] text-slate-500">
                                    {g.hasApprovedExcuse ? t.grades.excused : t.grades.unexcused}
                                  </span>
                                </>
                              )}
                            </td>
                            {isCourseVerificationOpen && (() => {
                              const petitions = g.attendancePetitions ?? [];
                              const hasPetitions = petitions.length > 0;
                              const isGradeLocked =
                                g.status === GradeStatus.LOCKED_BY_COLLEGE ||
                                g.status === GradeStatus.UNDER_OBJECTIVE_REVIEW;
                              const isSavingVerify = verifyingEnrollmentId === g.enrollmentId;
                              const primaryPetition = petitions[0] ?? null;
                              const isToggleDisabled =
                                !hasPetitions ||
                                isGradeLocked ||
                                isSavingVerify ||
                                actor.activeRole !== RoleCode.COURSE_INSTRUCTOR;

                              return (
                                <td className="py-3 px-4 text-xs align-top min-w-[230px]">
                                  {hasPetitions && primaryPetition ? (
                                    <div className="space-y-1.5">
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          role="switch"
                                          aria-checked={g.hasApprovedExcuse}
                                          disabled={isToggleDisabled}
                                          onClick={() =>
                                            void handleToggleAttendanceVerification(
                                              g,
                                              !g.hasApprovedExcuse
                                            )
                                          }
                                          className={`inline-flex items-center gap-2 rounded-md border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                                            g.hasApprovedExcuse
                                              ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                                          }`}
                                        >
                                          <span
                                            aria-hidden="true"
                                            className={`relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors ${
                                              g.hasApprovedExcuse ? 'bg-emerald-700' : 'bg-slate-300'
                                            }`}
                                          >
                                            <span
                                              className={`inline-block h-3 w-3 transform rounded-full bg-white transition-transform ${
                                                g.hasApprovedExcuse
                                                  ? isAr
                                                    ? '-translate-x-3.5'
                                                    : 'translate-x-3.5'
                                                  : isAr
                                                    ? '-translate-x-0.5'
                                                    : 'translate-x-0.5'
                                              }`}
                                            />
                                          </span>
                                          <span>
                                            {isSavingVerify
                                              ? isAr
                                                ? 'جاري التحديث...'
                                                : 'Syncing...'
                                              : g.hasApprovedExcuse
                                                ? isAr
                                                  ? 'بعذر معتمد'
                                                  : 'Excused'
                                                : isAr
                                                  ? 'تفعيل بعذر'
                                                  : 'Flag Excused'}
                                          </span>
                                        </button>
                                      </div>

                                      <div className="text-[11px] text-slate-600 leading-snug">
                                        <span className="font-medium text-slate-800">
                                          {formatPetitionCategory(primaryPetition.category)}
                                        </span>
                                        {' · '}
                                        <span className="font-mono tabular-nums">
                                          {primaryPetition.startDate}
                                        </span>
                                        {' · '}
                                        <span
                                          className={
                                            primaryPetition.status === 'APPROVED'
                                              ? 'text-emerald-800 font-medium'
                                              : primaryPetition.status === 'REJECTED'
                                                ? 'text-red-700 font-medium'
                                                : 'text-amber-700 font-medium'
                                          }
                                        >
                                          {formatPetitionStatus(primaryPetition.status)}
                                        </span>
                                        {petitions.length > 1 && (
                                          <span className="text-slate-500">
                                            {' · +'}
                                            {formatNumberEn(petitions.length - 1)}
                                          </span>
                                        )}
                                      </div>

                                      <div
                                        className="text-[11px] text-slate-500 truncate max-w-[240px]"
                                        title={primaryPetition.details}
                                      >
                                        {primaryPetition.details}
                                      </div>

                                      {primaryPetition.hasCertificate && (
                                        <button
                                          type="button"
                                          onClick={() => setPreviewPetitionCert(primaryPetition)}
                                          className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline whitespace-nowrap"
                                        >
                                          <Eye className="w-3 h-3 shrink-0" />
                                          <span className="truncate max-w-[180px]">
                                            {primaryPetition.certificateFileName ||
                                              (isAr ? 'معاينة الشهادة' : 'View Certificate')}
                                          </span>
                                        </button>
                                      )}
                                    </div>
                                  ) : (
                                    <div className="flex items-center gap-2 text-[11px] text-slate-600">
                                      <button
                                        type="button"
                                        role="switch"
                                        aria-checked={false}
                                        disabled
                                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] text-slate-600 cursor-not-allowed whitespace-nowrap"
                                        title={
                                          isAr
                                            ? 'متاح فقط لمن قدم التماساً رقمياً'
                                            : 'Requires a submitted digital petition'
                                        }
                                      >
                                        <span
                                          aria-hidden="true"
                                          className="relative inline-flex h-3.5 w-6 shrink-0 items-center rounded-full bg-slate-200"
                                        >
                                          <span
                                            className={`inline-block h-2.5 w-2.5 rounded-full bg-white ${
                                              isAr ? '-translate-x-0.5' : 'translate-x-0.5'
                                            }`}
                                          />
                                        </span>
                                        <span>
                                          {isAr ? 'لا يوجد التماس رقمي' : 'No digital petition'}
                                        </span>
                                      </button>
                                    </div>
                                  )}
                                </td>
                              );
                            })()}
                            <td className="py-3 px-4 text-end font-mono tabular-nums">
                              {draft ? (
                                (() => {
                                  const liveLetter = computeLetterGrade({
                                    totalScore: liveTotal ?? 0,
                                    isPassed: liveBarred
                                      ? false
                                      : (liveTotal ?? 0) >=
                                        (publicData?.academicParams?.minCoursePassGrade ?? 65),
                                    isRemedial: g.isRemedial,
                                    isBarredFromExam: Boolean(liveBarred),
                                    status: g.status,
                                    thresholds: publicData?.academicParams,
                                  });
                                  return (
                                    <>
                                      <span
                                        className={`font-semibold ${
                                          liveBarred ? 'text-red-700' : 'text-emerald-900'
                                        }`}
                                      >
                                        {liveTotal} ·{' '}
                                        <span className={getLetterGradeTextColor(liveLetter.tone)}>
                                          {liveLetter.code}
                                        </span>
                                      </span>
                                      <span className="block text-[11px] text-slate-500">
                                        {liveBarred
                                          ? isAr
                                            ? `محروم غياب (>${maxAbsenceLimit}%)`
                                            : `Barred (>${maxAbsenceLimit}%)`
                                          : isAr
                                            ? liveLetter.ar
                                            : liveLetter.en}
                                      </span>
                                    </>
                                  );
                                })()
                              ) : (
                                (() => {
                                  const rowLetter = computeLetterGrade({
                                    totalScore: g.totalScore,
                                    isPassed: g.isPassed,
                                    isRemedial: g.isRemedial,
                                    isBarredFromExam: g.isBarredFromExam,
                                    status: g.status,
                                    thresholds: publicData?.academicParams,
                                  });
                                  const code = g.letterGrade || rowLetter.code;
                                  return (
                                    <>
                                      <span className="font-semibold text-slate-900">
                                        {g.totalScore === 'MASKED_FINANCIAL_HOLD' ? '***' : g.totalScore}{' '}
                                        <span className={getLetterGradeTextColor(rowLetter.tone)}>
                                          ({code})
                                        </span>
                                      </span>
                                      <span className="block text-xs text-slate-500">
                                        {isAr ? g.gradeLabelAr : g.gradeLabelEn}
                                      </span>
                                    </>
                                  );
                                })()
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs">
                              <div className="font-medium text-slate-800">
                                {isAr
                                  ? GRADE_STATUS_LABELS[g.status]?.ar
                                  : GRADE_STATUS_LABELS[g.status]?.en}
                              </div>
                              {g.decreeRef && (
                                <div className="text-[11px] text-slate-500 font-mono">
                                  {g.decreeRef}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <div className="flex flex-wrap items-center gap-2">
                                {/* Individual Edit button when not in batch spreadsheet mode */}
                                {!isInlineEditing && (
                                  <PermissionGate
                                    allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
                                    requiredPermission="GRADE_ENTRY_SUBMIT"
                                    recordStatus={g.status}
                                    blockWhenLocked={true}
                                  >
                                {g.status !== GradeStatus.UNDER_OBJECTIVE_REVIEW && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingRow(g);
                                      setMidterm(
                                        typeof g.midtermScore === 'number' ? g.midtermScore : 0
                                      );
                                      setActivity(
                                        typeof g.researchActivity === 'number'
                                          ? g.researchActivity
                                          : 0
                                      );
                                      setFinalScore(
                                        typeof g.finalExamScore === 'number' ? g.finalExamScore : 0
                                      );
                                      setAbsencePct(g.absencePercentage);
                                      setExcused(g.hasApprovedExcuse);
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <FileEdit className="w-3.5 h-3.5" />
                                    <span>{t.grades.editScores}</span>
                                  </button>
                                )}
                                </PermissionGate>
                                )}

                              {isGradeFinalizedForOverride(g.status) &&
                                canInstructorMutateCourse(g.courseId) && (
                                <PermissionGate
                                  allowedRoles={[RoleCode.COURSE_INSTRUCTOR]}
                                  requiredPermission="GRADE_ENTRY_SUBMIT"
                                  blockWhenLocked={false}
                                >
                                  {pendingOverrideByGradeId.has(g.gradeId) ? (
                                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-800 whitespace-nowrap">
                                      <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                                      <span>{t.grades.overridePendingLabel}</span>
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        openGradeOverrideModal(
                                          g,
                                          group.rows.filter((r) =>
                                            isGradeFinalizedForOverride(r.status)
                                          )
                                        )
                                      }
                                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                                      <span>{t.grades.requestOverride}</span>
                                    </button>
                                  )}
                                </PermissionGate>
                              )}

                              {/* Post-Lock Objective Review Petition (Dean opens, Committee commits) */}
                              {g.status === GradeStatus.LOCKED_BY_COLLEGE && (
                                <PermissionGate
                                  allowedRoles={[RoleCode.COLLEGE_DEAN_GRAD_CHAIR]}
                                  requiredPermission="GRADE_REVIEW_OPEN"
                                  recordStatus={g.status}
                                  blockWhenLocked={false}
                                >
                                  <button
                                    type="button"
                                    onClick={() => setReviewOpenRow(g)}
                                    className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
                                  >
                                    <Scale className="w-3.5 h-3.5" />
                                    <span>{t.grades.openReview}</span>
                                  </button>
                                </PermissionGate>
                              )}

                              {g.status === GradeStatus.UNDER_OBJECTIVE_REVIEW && (
                                <PermissionGate
                                  allowedRoles={[RoleCode.GRADE_REVIEW_COMMITTEE]}
                                  requiredPermission="GRADE_REVIEW_COMMIT"
                                  recordStatus={g.status}
                                  blockWhenLocked={false}
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setCommitRow(g);
                                      setAdjustedFinal(
                                        typeof g.finalExamScore === 'number' ? g.finalExamScore : 45
                                      );
                                    }}
                                    className="inline-flex items-center gap-1 rounded-md bg-amber-700 px-2.5 py-1 text-xs font-medium text-white hover:bg-amber-800 whitespace-nowrap"
                                  >
                                    <Gavel className="w-3.5 h-3.5" />
                                    <span>{t.grades.commitReview}</span>
                                  </button>
                                  </PermissionGate>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            );
          })}
        </div>
      )}

      </div>

      {/* Form 06: Official A4 Course Results Roster — Dedicated Full-Page Print Preview & Printable Sheet */}
      {rosterReport && (() => {
        const BackArrow = isAr ? ArrowRight : ArrowLeft;
        const rosterSheet = (
          <div
            dir="rtl"
            className="print-only-sheet relative mx-auto max-w-[210mm] rounded-lg border border-slate-300 bg-white p-8 shadow-sm text-slate-900 overflow-hidden"
          >
            <DynamicPrintWatermark
              identity={visualIdentity}
              status={rosterReport.isDraftWatermark ? 'DRAFT' : 'OFFICIAL'}
              serialNo={rosterReport.decreeRef || 'FORM-06'}
              referenceNo={`${rosterReport.course.code} · ${rosterReport.course.termCode}`}
              verificationHash={rosterReport.hash}
              issuedAt={rosterReport.issuedAt}
              isAr={true}
              fixedInPrint={true}
            />
            {rosterReport.isDraftWatermark && (
              <div className="pointer-events-none select-none mb-4 border border-dashed border-red-400 bg-red-50/70 px-3 py-1.5 text-center text-xs font-bold text-red-700">
                {t.reports.draftWatermark}
              </div>
            )}

            {/* Official Libyan Ministry & University Letterhead */}
            <div className="print-letterhead flex items-center justify-between border-b-2 border-slate-900 pb-4 mb-5">
              <div className="space-y-1 text-xs">
                <p className="font-bold text-sm">{visualIdentity.ministryLineAr}</p>
                <p className="font-bold" style={{ color: visualIdentity.primaryColor }}>
                  {visualIdentity.institutionNameAr} — {visualIdentity.deanshipAr}
                </p>
                <p className="text-[11px] text-slate-600">{visualIdentity.decreeBadgeAr}</p>
              </div>

              <div className="flex flex-col items-center">
                <BrandMark identity={visualIdentity} size={56} doubleSealRing />
                <span className="text-[10px] font-mono text-slate-600 mt-1">
                  {visualIdentity.sealMonogram}
                </span>
              </div>

              <div className="flex flex-col items-end">
                <img
                  src={rosterReport.qrDataUrl}
                  alt="QR Verification"
                  className="w-20 h-20 border border-slate-300 p-0.5"
                  referrerPolicy="no-referrer"
                />
                <span className="text-[10px] font-mono text-slate-600 mt-1">تحقق رقمي QR</span>
              </div>
            </div>

            <div className="print-avoid-break text-center mb-5">
              <h3 className="text-base font-bold text-slate-900">
                {REPORT_FORM_LABELS.course_results_roster.ar}
              </h3>
              <p className="text-xs text-slate-600">{REPORT_FORM_LABELS.course_results_roster.en}</p>
            </div>

            {/* Course Identification Strip */}
            <div className="print-profile-strip grid grid-cols-2 sm:grid-cols-3 gap-2 border border-slate-400 bg-slate-50 p-3 mb-4 text-xs">
              <div>
                <span className="text-slate-600">رمز المقرر: </span>
                <strong className="font-mono">{rosterReport.course.code}</strong>
              </div>
              <div>
                <span className="text-slate-600">اسم المقرر: </span>
                <strong>{rosterReport.course.titleAr}</strong>
              </div>
              <div>
                <span className="text-slate-600">الفصل الدراسي: </span>
                <strong className="font-mono">{rosterReport.course.termCode}</strong>
              </div>
              <div>
                <span className="text-slate-600">الكلية / القسم: </span>
                <span>
                  {rosterReport.course.collegeNameAr} — {rosterReport.course.departmentNameAr}
                </span>
              </div>
              <div>
                <span className="text-slate-600">أستاذ المقرر: </span>
                <span>{rosterReport.course.instructorNameAr}</span>
              </div>
              <div>
                <span className="text-slate-600">المرجع / الوحدات: </span>
                <span className="font-mono">
                  {rosterReport.decreeRef} ({rosterReport.course.credits} وحدات)
                </span>
              </div>
            </div>

            {/* Statistical Summary Strip */}
            <div className="print-summary-strip grid grid-cols-5 gap-2 border border-slate-400 p-2.5 mb-5 text-xs text-center tabular-nums">
              <div>
                <div className="text-slate-600">إجمالي الطلبة</div>
                <strong className="font-mono text-sm">{rosterReport.summary.totalStudents}</strong>
              </div>
              <div>
                <div className="text-slate-600">الناجحون</div>
                <strong className="font-mono text-sm text-emerald-800">
                  {rosterReport.summary.passedCount}
                </strong>
              </div>
              <div>
                <div className="text-slate-600">الراسبون</div>
                <strong className="font-mono text-sm text-red-700">
                  {rosterReport.summary.failedCount}
                </strong>
              </div>
              <div>
                <div className="text-slate-600">المحرومون غياب</div>
                <strong className="font-mono text-sm text-amber-800">
                  {rosterReport.summary.barredCount}
                </strong>
              </div>
              <div>
                <div className="text-slate-600">المتوسط العام</div>
                <strong className="font-mono text-sm">
                  {rosterReport.summary.averageScore}% (
                  {rosterReport.summary.averageLetterGrade ||
                    computeGpaLetterGrade(
                      rosterReport.summary.averageScore,
                      publicData?.academicParams
                    ).code}
                  )
                </strong>
              </div>
            </div>

            {/* Complete Student Results Table */}
            <table className="print-table w-full border border-slate-400 text-xs border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-center">#</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">رقم القيد</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">اسم الطالب</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الغياب %</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النصفي (20)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النشاط (20)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النهائي (60)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">المجموع (100)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الحرف</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">التقدير</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">حالة الاعتماد</th>
                </tr>
              </thead>
              <tbody>
                {rosterReport.grades.map((g, idx) => (
                  <tr key={g.gradeId}>
                    <td className="border border-slate-400 p-2 text-center font-mono">{idx + 1}</td>
                    <td className="border border-slate-400 p-2 font-mono">{g.studentRegNo}</td>
                    <td className="border border-slate-400 p-2 font-medium">{g.studentNameAr}</td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {g.absencePercentage.toFixed(1)}%
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {g.midtermScore}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {g.researchActivity}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {g.finalExamScore}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono font-bold">
                      {g.totalScore}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono font-bold">
                      {g.letterGrade ||
                        computeLetterGrade({
                          totalScore: g.totalScore,
                          isPassed: g.isPassed,
                          isRemedial: g.isRemedial,
                          isBarredFromExam: g.isBarredFromExam,
                          status: g.status,
                          thresholds: publicData?.academicParams,
                        }).code}
                    </td>
                    <td className="border border-slate-400 p-2 text-center">{g.gradeLabelAr}</td>
                    <td className="border border-slate-400 p-2 text-center">
                      {GRADE_STATUS_LABELS[g.status]?.ar}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="print-signature-block grid grid-cols-3 gap-6 pt-10 text-xs text-center">
              <div className="border-t border-slate-400 pt-2">أستاذ المقرر الدراسي</div>
              <div className="border-t border-slate-400 pt-2">منسق الدراسات العليا بالقسم</div>
              <div className="border-t border-slate-400 pt-2">عميد الكلية (الختم الرسمي)</div>
            </div>

            <div className="print-archival-footer mt-8 pt-3 border-t border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
              <span>SHA-256: {rosterReport.hash}</span>
              <span>Issued: {rosterReport.issuedAt}</span>
            </div>
          </div>
        );

        return (
          <>
            <div className="batch-print-only">{rosterSheet}</div>
            <div
              dir={isAr ? 'rtl' : 'ltr'}
              role="dialog"
              aria-modal="true"
              aria-label={isAr ? 'صفحة معاينة وطباعة كشف نتائج المقرر' : 'Course Results Print Preview Page'}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setRosterReport(null);
              }}
              className="no-print fixed inset-0 z-50 flex flex-col bg-slate-100 overflow-hidden"
            >
              <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:px-6 py-3 shrink-0 shadow-xs">
                <div className="flex items-center gap-3 min-w-0">
                  <button
                    type="button"
                    onClick={() => setRosterReport(null)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors shrink-0"
                  >
                    <BackArrow className="h-4 w-4" />
                    <span>{isAr ? 'رجوع' : 'Back'}</span>
                  </button>
                  <div className="h-6 w-px bg-slate-200 shrink-0 hidden sm:block" />
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">
                    <Eye className="h-4 w-4" />
                  </div>
                  <div className="min-w-0">
                    <h1 className="text-sm font-semibold text-slate-900 truncate">
                      {isAr
                        ? REPORT_FORM_LABELS.course_results_roster.ar
                        : REPORT_FORM_LABELS.course_results_roster.en}
                    </h1>
                    <p className="text-xs text-slate-500 truncate mt-0.5 font-mono">
                      {rosterReport.course.code} · {rosterReport.course.termCode}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      isAr
                        ? `جامعة الرفاق الأهلية — كشف نتائج مقرر دراسي\nالمقرر: ${rosterReport.course.code} (${rosterReport.course.titleAr})\nالفصل: ${rosterReport.course.termCode}\nالناجحون: ${rosterReport.summary.passedCount}/${rosterReport.summary.totalStudents}\nرمز التحقق SHA-256: ${rosterReport.hash}`
                        : `Al-Rifaq University — Official Course Results Roster\nCourse: ${rosterReport.course.code} (${rosterReport.course.titleEn})\nTerm: ${rosterReport.course.termCode}\nPassed: ${rosterReport.summary.passedCount}/${rosterReport.summary.totalStudents}\nVerification SHA-256: ${rosterReport.hash}`
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-700" />
                    <span>{isAr ? 'مشاركة واتساب' : 'WhatsApp Share'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-4 h-4" />
                    <span>{t.reports.printBtn}</span>
                  </button>
                </div>
              </header>

              <div className="flex-1 overflow-y-auto bg-slate-200/75 p-4 sm:p-8">
                {rosterSheet}
              </div>
            </div>
          </>
        );
      })()}

      {overrideModalOpen && activeOverrideRow && (() => {
        const currentTotal =
          typeof activeOverrideRow.totalScore === 'number' ? activeOverrideRow.totalScore : 0;
        const proposedPreview = overrideProposeScores
          ? evaluatePreviewScore(
              overrideMidterm,
              overrideActivity,
              overrideFinal,
              activeOverrideRow.absencePercentage,
              activeOverrideRow.hasApprovedExcuse,
              activeOverrideRow.isRemedial
            )
          : null;

        return (
          <div
            dir={isAr ? 'rtl' : 'ltr'}
            role="dialog"
            aria-modal="true"
            aria-labelledby="grade-override-modal-title"
            className="no-print fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 overflow-y-auto"
          >
            <div className="w-full max-w-xl rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-lg overflow-hidden max-h-[92dvh] flex flex-col pb-safe sm:my-auto">
              <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 bg-slate-50/70">
                <div className="flex items-start gap-2.5">
                  <RotateCcw className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                  <div>
                    <h3 id="grade-override-modal-title" className="text-sm font-semibold text-slate-900">
                      {t.grades.overrideModalTitle} · {activeOverrideRow.courseCode}
                    </h3>
                    <p className="text-xs text-slate-600 mt-0.5">{t.grades.overrideModalSubtitle}</p>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={overrideSubmitting}
                  onClick={() => setOverrideModalOpen(false)}
                  aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-200/70 hover:text-slate-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSubmitGradeOverrideRequest} className="p-5 space-y-4">
                {overrideModalCandidates.length > 1 && (
                  <div>
                    <label
                      htmlFor="override-student-select"
                      className="block text-xs font-medium text-slate-700 mb-1.5"
                    >
                      {t.grades.overrideSelectStudent}
                    </label>
                    <select
                      id="override-student-select"
                      value={activeOverrideRow.gradeId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setOverrideSelectedGradeId(nextId);
                        const match = overrideModalCandidates.find((r) => r.gradeId === nextId);
                        if (match) syncOverrideModalScoresFromRow(match);
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900"
                    >
                      {overrideModalCandidates.map((cand) => (
                        <option
                          key={cand.gradeId}
                          value={cand.gradeId}
                          disabled={pendingOverrideByGradeId.has(cand.gradeId)}
                        >
                          {cand.studentRegNo} — {isAr ? cand.studentNameAr : cand.studentNameEn} (
                          {cand.totalScore}%)
                          {pendingOverrideByGradeId.has(cand.gradeId)
                            ? ` · ${t.grades.overridePendingLabel}`
                            : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {isAr ? activeOverrideRow.studentNameAr : activeOverrideRow.studentNameEn}
                    </span>
                    <span className="font-mono text-slate-600">
                      {activeOverrideRow.studentRegNo} · {activeOverrideRow.termCode}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 font-mono tabular-nums">
                    <span>
                      {t.studentPortal.midtermCol}:{' '}
                      {typeof activeOverrideRow.midtermScore === 'number'
                        ? activeOverrideRow.midtermScore
                        : '***'}
                      /20 · {t.studentPortal.activityCol}:{' '}
                      {typeof activeOverrideRow.researchActivity === 'number'
                        ? activeOverrideRow.researchActivity
                        : '***'}
                      /20 · {t.studentPortal.finalCol}:{' '}
                      {typeof activeOverrideRow.finalExamScore === 'number'
                        ? activeOverrideRow.finalExamScore
                        : '***'}
                      /60
                    </span>
                    <span className="font-semibold text-slate-900">
                      {t.studentPortal.totalCol}: {currentTotal}% (
                      {activeOverrideRow.letterGrade || '—'})
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t.studentPortal.statusCol}:{' '}
                    <span className="font-medium text-slate-800">
                      {isAr
                        ? GRADE_STATUS_LABELS[activeOverrideRow.status]?.ar
                        : GRADE_STATUS_LABELS[activeOverrideRow.status]?.en}
                    </span>
                    {activeOverrideRow.decreeRef && (
                      <span className="font-mono"> · {activeOverrideRow.decreeRef}</span>
                    )}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="grade-override-reason"
                    className="block text-xs font-medium text-slate-700 mb-1.5"
                  >
                    {t.grades.overrideReasonLabel}
                  </label>
                  <textarea
                    id="grade-override-reason"
                    rows={3}
                    required
                    minLength={10}
                    maxLength={1000}
                    value={overrideReason}
                    onChange={(e) => setOverrideReason(e.target.value)}
                    placeholder={t.grades.overrideReasonPlaceholder}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400"
                  />
                  <div className="mt-1 flex items-center justify-between text-[11px] text-slate-500">
                    <span>{t.grades.overrideReasonHint}</span>
                    <span className="font-mono tabular-nums">
                      {formatNumberEn(overrideReason.trim().length)}/1000
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 p-3.5 space-y-3">
                  <label className="flex items-center gap-2 text-xs font-medium text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={overrideProposeScores}
                      onChange={(e) => setOverrideProposeScores(e.target.checked)}
                    />
                    <span>{t.grades.overrideProposeScoresLabel}</span>
                  </label>

                  {overrideProposeScores && (
                    <div className="space-y-3 pt-1">
                      <div className="grid grid-cols-3 gap-3">
                        <div>
                          <label
                            htmlFor="override-midterm"
                            className="block text-[11px] text-slate-600 mb-1"
                          >
                            {t.studentPortal.midtermCol} (/20)
                          </label>
                          <input
                            id="override-midterm"
                            type="number"
                            min={0}
                            max={20}
                            step="0.5"
                            value={overrideMidterm}
                            onChange={(e) => setOverrideMidterm(Number(e.target.value))}
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="override-activity"
                            className="block text-[11px] text-slate-600 mb-1"
                          >
                            {t.studentPortal.activityCol} (/20)
                          </label>
                          <input
                            id="override-activity"
                            type="number"
                            min={0}
                            max={20}
                            step="0.5"
                            value={overrideActivity}
                            onChange={(e) => setOverrideActivity(Number(e.target.value))}
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="override-final"
                            className="block text-[11px] text-slate-600 mb-1"
                          >
                            {t.studentPortal.finalCol} (/60)
                          </label>
                          <input
                            id="override-final"
                            type="number"
                            min={0}
                            max={60}
                            step="0.5"
                            value={overrideFinal}
                            onChange={(e) => setOverrideFinal(Number(e.target.value))}
                            className="w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                          />
                        </div>
                      </div>
                      {proposedPreview && (
                        <div className="flex items-center justify-between text-xs border-t border-slate-200 pt-2 font-mono tabular-nums">
                          <span className="text-slate-600">
                            {isAr ? 'المجموع المقترح:' : 'Proposed Total:'}
                          </span>
                          <span className="font-semibold text-slate-900">
                            {proposedPreview.total}% ({proposedPreview.letterCode}) ·{' '}
                            {isAr ? proposedPreview.labelAr : proposedPreview.labelEn}
                          </span>
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
                  <BellRing className="w-4 h-4 text-amber-800 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{t.grades.overrideWorkflowNotice}</span>
                </div>

                {overrideModalError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-800">
                    {overrideModalError}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    disabled={overrideSubmitting}
                    onClick={() => setOverrideModalOpen(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={overrideSubmitting || pendingOverrideByGradeId.has(activeOverrideRow.gradeId)}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{t.grades.overrideSubmitBtn}</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {previewPetitionCert && (
        <ExcuseCertificatePreviewModal
          excuseId={previewPetitionCert.excuseId}
          fileName={previewPetitionCert.certificateFileName}
          mimeType={null}
          sizeBytes={null}
          sha256Digest={null}
          onClose={() => setPreviewPetitionCert(null)}
        />
      )}
    </div>
  );
};
