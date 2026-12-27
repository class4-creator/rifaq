import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Copy,
  Edit3,
  GitBranch,
  GraduationCap,
  Layers,
  Link2,
  Lock,
  Plus,
  Printer,
  Save,
  Search,
  Trash2,
  Unlock,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS } from '../../i18n/translations';
import {
  AcademicProgramRecord,
  CourseRecord,
  ProgramStudyPlanCourseItem,
  ProgramStudyPlanWorkspaceResponse,
  RoleCode,
  StudentRecord,
  StudyPlanRequirementType,
} from '../../types/sis';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface ProgramStudyPlanManagerProps {
  program: AcademicProgramRecord;
  allPrograms: AcademicProgramRecord[];
  onSelectProgram: (program: AcademicProgramRecord) => void;
  onBack: () => void;
  onOpenProgramLimits?: (program: AcademicProgramRecord) => void;
  onDataChanged: () => void;
}

type TypeFilter = 'ALL' | StudyPlanRequirementType;

const REQUIREMENT_LABELS: Record<
  StudyPlanRequirementType,
  { ar: string; en: string; badgeClass: string }
> = {
  GENERAL: {
    ar: 'متطلب عام',
    en: 'General',
    badgeClass: 'border-teal-300 bg-teal-50 text-teal-900',
  },
  CORE_MANDATORY: {
    ar: 'إجباري',
    en: 'Mandatory',
    badgeClass: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  },
  ELECTIVE: {
    ar: 'اختياري',
    en: 'Elective',
    badgeClass: 'border-sky-300 bg-sky-50 text-sky-900',
  },
  REMEDIAL: {
    ar: 'استدراكي',
    en: 'Remedial',
    badgeClass: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  RESEARCH_SEMINAR: {
    ar: 'حلقة بحث (إجباري)',
    en: 'Research Seminar',
    badgeClass: 'border-indigo-300 bg-indigo-50 text-indigo-900',
  },
  THESIS: {
    ar: 'رسالة الماجستير',
    en: 'Thesis',
    badgeClass: 'border-purple-300 bg-purple-50 text-purple-900',
  },
};

export const ProgramStudyPlanManager: React.FC<ProgramStudyPlanManagerProps> = ({
  program,
  allPrograms,
  onSelectProgram,
  onBack,
  onOpenProgramLimits,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const [workspace, setWorkspace] = useState<ProgramStudyPlanWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('ALL');
  const [semesterFilter, setSemesterFilter] = useState<'ALL' | number>('ALL');

  // Add Course to Plan form state
  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [newRequirementType, setNewRequirementType] =
    useState<StudyPlanRequirementType>('CORE_MANDATORY');
  const [newSemester, setNewSemester] = useState<number>(1);
  const [newNotes, setNewNotes] = useState('');
  const [newPrereqIds, setNewPrereqIds] = useState<string[]>([]);
  const [newPrereqSearch, setNewPrereqSearch] = useState('');
  const [showNewPrereqsBox, setShowNewPrereqsBox] = useState(false);
  const [addingCourse, setAddingCourse] = useState(false);

  // Copy from another program state
  const [copySourceProgramId, setCopySourceProgramId] = useState('');
  const [copyingPlan, setCopyingPlan] = useState(false);

  // Inline Row Edit (Type / Semester / Notes / Prerequisites)
  const [editingItemId, setEditingItemId] = useState<string | null>(null);
  const [editRequirementType, setEditRequirementType] =
    useState<StudyPlanRequirementType>('CORE_MANDATORY');
  const [editSemester, setEditSemester] = useState<number>(1);
  const [editNotes, setEditNotes] = useState('');
  const [editPrereqIds, setEditPrereqIds] = useState<string[]>([]);
  const [editPrereqSearch, setEditPrereqSearch] = useState('');
  const [savingItem, setSavingItem] = useState(false);

  // Inline Delete Confirmation
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);

  // Student / Advisor Degree Audit Selector
  const isStudentActor = actor?.activeRole === RoleCode.GRADUATE_STUDENT;
  const [programStudents, setProgramStudents] = useState<StudentRecord[]>([]);
  const [selectedStudentId, setSelectedStudentId] = useState<string>('');

  // Load students in this program for advisor/HOD degree-audit preview
  useEffect(() => {
    if (!actor || isStudentActor) {
      setProgramStudents([]);
      return;
    }
    let active = true;
    void (async () => {
      const res = await apiFetch<{ students: StudentRecord[] }>('/api/v1/grad-studies/students');
      if (active && res.ok && Array.isArray(res.data?.students)) {
        setProgramStudents(res.data.students.filter((s) => s.programId === program.id));
      }
    })();
    return () => {
      active = false;
    };
  }, [actor, apiFetch, isStudentActor, program.id]);

  const loadStudyPlan = useCallback(async () => {
    setLoading(true);
    const qs =
      !isStudentActor && selectedStudentId
        ? `?studentId=${encodeURIComponent(selectedStudentId)}`
        : '';
    const res = await apiFetch<ProgramStudyPlanWorkspaceResponse>(
      `/api/v1/grad-studies/programs/${encodeURIComponent(program.id)}/study-plan${qs}`
    );
    if (res.ok) {
      setWorkspace(res.data);
    } else {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر تحميل الخطة الدراسية.' : 'Failed to load study plan.'),
      });
    }
    setLoading(false);
  }, [apiFetch, isAr, isStudentActor, program.id, selectedStudentId]);

  useEffect(() => {
    setSelectedStudentId('');
  }, [program.id]);

  useEffect(() => {
    setFeedback(null);
    setEditingItemId(null);
    setConfirmRemoveId(null);
    setSelectedCourseId('');
    setNewPrereqIds([]);
    setShowNewPrereqsBox(false);
    setCopySourceProgramId('');
    void loadStudyPlan();
  }, [loadStudyPlan]);

  // Check whether actor can edit prerequisites of a specific course (scope-aware)
  const canActorEditCoursePrereqs = useCallback(
    (courseDeptId: string, courseCollegeId?: string): boolean => {
      if (!actor || !workspace?.canManage) return false;
      if (
        actor.activeRole === RoleCode.SYSTEM_ADMIN ||
        actor.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR
      ) {
        return true;
      }
      if (actor.activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR) {
        return actor.scopes.some(
          (s) =>
            s.scopeLevel === 'UNIVERSITY' ||
            (s.scopeLevel === 'COLLEGE' && s.targetId === (courseCollegeId || program.collegeId))
        );
      }
      if (actor.activeRole === RoleCode.HEAD_OF_DEPARTMENT) {
        return actor.scopes.some(
          (s) =>
            s.scopeLevel === 'UNIVERSITY' ||
            (s.scopeLevel === 'DEPARTMENT' && s.targetId === courseDeptId)
        );
      }
      return false;
    },
    [actor, program.collegeId, workspace?.canManage]
  );

  const programSwitcherOptions = useMemo<SearchableOption[]>(
    () =>
      allPrograms.map((p) => ({
        value: p.id,
        label: `[${p.code}] ${isAr ? p.nameAr : p.nameEn}`,
        sublabel: `${isAr ? p.departmentNameAr : p.departmentNameEn} · ${p.studyPlanCredits ?? 0}/${p.requiredCredits} ${isAr ? 'و' : 'cr'}`,
      })),
    [allPrograms, isAr]
  );

  const copySourceOptions = useMemo<SearchableOption[]>(
    () =>
      allPrograms
        .filter((p) => p.id !== program.id)
        .map((p) => ({
          value: p.id,
          label: `[${p.code}] ${isAr ? p.nameAr : p.nameEn}`,
          sublabel: `${p.studyPlanCoursesCount ?? 0} ${isAr ? 'مقررات' : 'courses'} · ${p.studyPlanCredits ?? 0} ${isAr ? 'وحدة' : 'cr'}`,
        })),
    [allPrograms, isAr, program.id]
  );

  const availableCourseOptions = useMemo<SearchableOption[]>(() => {
    if (!workspace) return [];
    return workspace.availableCourses.map((c) => ({
      value: c.id,
      label: `[${c.code}] ${isAr ? c.titleAr : c.titleEn}`,
      sublabel: `${c.credits} ${isAr ? 'و' : 'cr'} · ${
        c.isRemedial ? (isAr ? 'استدراكي' : 'Remedial') : isAr ? 'نظامي' : 'Degree'
      } · ${isAr ? c.departmentNameAr : c.departmentNameEn}`,
    }));
  }, [isAr, workspace]);

  const selectedAddCourse = useMemo<CourseRecord | undefined>(() => {
    if (!workspace || !selectedCourseId) return undefined;
    return workspace.availableCourses.find((c) => c.id === selectedCourseId);
  }, [selectedCourseId, workspace]);

  // Sync default requirement type & existing prerequisites when selecting a course to add
  useEffect(() => {
    if (!selectedAddCourse) {
      setNewPrereqIds([]);
      return;
    }
    if (selectedAddCourse.isRemedial) {
      setNewRequirementType('REMEDIAL');
    } else if (newRequirementType === 'REMEDIAL') {
      setNewRequirementType('CORE_MANDATORY');
    }
    setNewPrereqIds((selectedAddCourse.prerequisites ?? []).map((p) => p.id));
  }, [selectedAddCourse]);

  // Map courseId -> recommendedSemester inside current study plan for sequence hints
  const planSemesterByCourseId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of workspace?.items ?? []) {
      map.set(item.courseId, item.recommendedSemester);
    }
    return map;
  }, [workspace?.items]);

  const handleAddCourseToPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !selectedAddCourse) return;
    setFeedback(null);
    setAddingCourse(true);

    const canUpdatePrereqs = canActorEditCoursePrereqs(
      selectedAddCourse.departmentId,
      selectedAddCourse.collegeId
    );

    const payload: Record<string, unknown> = {
      courseId: selectedCourseId,
      requirementType: newRequirementType,
      recommendedSemester: newSemester,
      isMandatory:
        newRequirementType === 'CORE_MANDATORY' || newRequirementType === 'RESEARCH_SEMINAR',
      notes: newNotes.trim() || null,
    };
    if (canUpdatePrereqs) {
      payload.prerequisiteIds = newPrereqIds;
    }

    const res = await apiFetch<{
      item: ProgramStudyPlanCourseItem;
      workspace: ProgramStudyPlanWorkspaceResponse;
    }>(`/api/v1/grad-studies/programs/${encodeURIComponent(program.id)}/study-plan/courses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    setAddingCourse(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إضافة المقرر إلى الخطة الدراسية.' : 'Failed to add course to study plan.'),
      });
      return;
    }

    setWorkspace(res.data.workspace);
    setSelectedCourseId('');
    setNewNotes('');
    setNewPrereqIds([]);
    setNewPrereqSearch('');
    setShowNewPrereqsBox(false);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تمت إضافة المقرر (${res.data.item.courseCode}) إلى الخطة الدراسية وربط متطلباته بنجاح.`
        : `Course (${res.data.item.courseCode}) added to study plan successfully.`,
    });
    onDataChanged();
  };

  const startEditingItem = (item: ProgramStudyPlanCourseItem) => {
    setConfirmRemoveId(null);
    setEditingItemId(item.id);
    setEditRequirementType(item.requirementType);
    setEditSemester(item.recommendedSemester);
    setEditNotes(item.notes || '');
    setEditPrereqIds(item.prerequisites.map((p) => p.id));
    setEditPrereqSearch('');
  };

  const handleSaveEditedItem = async (item: ProgramStudyPlanCourseItem) => {
    setFeedback(null);
    setSavingItem(true);

    const catalogMatch = workspace?.catalogCourses.find((c) => c.id === item.courseId);
    const canEditPrereqs = canActorEditCoursePrereqs(item.departmentId, catalogMatch?.collegeId);

    const payload: Record<string, unknown> = {
      requirementType: editRequirementType,
      recommendedSemester: editSemester,
      isMandatory:
        editRequirementType === 'CORE_MANDATORY' || editRequirementType === 'RESEARCH_SEMINAR',
      notes: editNotes.trim() || null,
    };
    if (canEditPrereqs) {
      payload.prerequisiteIds = editPrereqIds;
    }

    const res = await apiFetch<{
      item: ProgramStudyPlanCourseItem;
      workspace: ProgramStudyPlanWorkspaceResponse;
    }>(
      `/api/v1/grad-studies/programs/${encodeURIComponent(program.id)}/study-plan/courses/${encodeURIComponent(item.id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );

    setSavingItem(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث بيانات المقرر في الخطة.' : 'Failed to update study plan course.'),
      });
      return;
    }

    setWorkspace(res.data.workspace);
    setEditingItemId(null);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديث المقرر (${item.courseCode}) ومتطلباته السابقة في الخطة الدراسية.`
        : `Updated (${item.courseCode}) classification and prerequisites.`,
    });
    onDataChanged();
  };

  const handleRemoveItem = async (item: ProgramStudyPlanCourseItem) => {
    setFeedback(null);
    setRemovingId(item.id);
    const res = await apiFetch<{ deleted: boolean; workspace: ProgramStudyPlanWorkspaceResponse }>(
      `/api/v1/grad-studies/programs/${encodeURIComponent(program.id)}/study-plan/courses/${encodeURIComponent(item.id)}`,
      { method: 'DELETE' }
    );
    setRemovingId(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إزالة المقرر من الخطة الدراسية.' : 'Failed to remove course from study plan.'),
      });
      return;
    }
    setWorkspace(res.data.workspace);
    setConfirmRemoveId(null);
    if (editingItemId === item.id) setEditingItemId(null);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تمت إزالة المقرر (${item.courseCode}) من الخطة الدراسية.`
        : `Removed (${item.courseCode}) from study plan.`,
    });
    onDataChanged();
  };

  const handleCopyFromProgram = async () => {
    if (!copySourceProgramId) return;
    setFeedback(null);
    setCopyingPlan(true);
    const res = await apiFetch<{
      addedCount: number;
      skippedCount: number;
      workspace: ProgramStudyPlanWorkspaceResponse;
    }>(`/api/v1/grad-studies/programs/${encodeURIComponent(program.id)}/study-plan/copy-from`, {
      method: 'POST',
      body: JSON.stringify({ sourceProgramId: copySourceProgramId }),
    });
    setCopyingPlan(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر نسخ الخطة الدراسية.' : 'Failed to copy study plan.'),
      });
      return;
    }
    setWorkspace(res.data.workspace);
    setCopySourceProgramId('');
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم استيراد ${res.data.addedCount} مقرر(ات) إلى الخطة (وتجاهل ${res.data.skippedCount} مكرر).`
        : `Imported ${res.data.addedCount} course(s) into the study plan (${res.data.skippedCount} already assigned).`,
    });
    onDataChanged();
  };

  const activeProgram = workspace?.program ?? program;
  const summary = workspace?.summary;

  const filteredItems = useMemo(() => {
    const items = workspace?.items ?? [];
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      if (typeFilter !== 'ALL' && item.requirementType !== typeFilter) return false;
      if (semesterFilter !== 'ALL' && item.recommendedSemester !== semesterFilter) return false;
      if (!q) return true;
      const prereqMatch = item.prerequisites.some(
        (pr) =>
          pr.code.toLowerCase().includes(q) ||
          pr.titleAr.toLowerCase().includes(q) ||
          pr.titleEn.toLowerCase().includes(q)
      );
      return (
        item.courseCode.toLowerCase().includes(q) ||
        item.courseTitleAr.toLowerCase().includes(q) ||
        item.courseTitleEn.toLowerCase().includes(q) ||
        prereqMatch
      );
    });
  }, [searchQuery, semesterFilter, typeFilter, workspace?.items]);

  const groupedBySemester = useMemo(() => {
    const groups = new Map<number, ProgramStudyPlanCourseItem[]>();
    for (const item of filteredItems) {
      const list = groups.get(item.recommendedSemester) ?? [];
      list.push(item);
      groups.set(item.recommendedSemester, list);
    }
    return Array.from(groups.entries()).sort((a, b) => a[0] - b[0]);
  }, [filteredItems]);

  const availableSemesters = useMemo(() => {
    const sems = new Set<number>();
    for (const item of workspace?.items ?? []) {
      sems.add(item.recommendedSemester);
    }
    return Array.from(sems).sort((a, b) => a - b);
  }, [workspace?.items]);

  const renderPrerequisiteSelector = (
    targetCourseId: string,
    targetSemester: number,
    selectedIds: string[],
    onToggle: (id: string) => void,
    searchText: string,
    onSearchChange: (val: string) => void,
    disabled: boolean
  ) => {
    const q = searchText.trim().toLowerCase();
    const candidates = (workspace?.catalogCourses ?? []).filter((c) => {
      if (c.id === targetCourseId) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.titleAr.toLowerCase().includes(q) ||
        c.titleEn.toLowerCase().includes(q)
      );
    });

    return (
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-800">
            <GitBranch aria-hidden="true" className="w-3.5 h-3.5 text-brand shrink-0" />
            <span>
              {isAr
                ? 'ربط المتطلبات السابقة للمقرر (Prerequisites)'
                : 'Link Course Prerequisites'}
            </span>
          </div>
          <span className="font-mono tabular-nums text-[11px] text-slate-600">
            {selectedIds.length} {isAr ? 'محدد' : 'selected'}
          </span>
        </div>

        {disabled ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
            {isAr
              ? 'هذا المقرر يتبع قسماً علمياً آخر؛ تقتصر صلاحية تعديل متطلباته السابقة على القسم المالك للمقرر أو عمادة الكلية / إدارة الدراسات العليا.'
              : 'This course belongs to an external department; prerequisite edits require catalog scope over that owning department.'}
          </div>
        ) : (
          <>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={searchText}
                onChange={(e) => onSearchChange(e.target.value)}
                aria-label={
                  isAr ? 'تصفية المتطلبات برمز أو اسم المقرر' : 'Filter prerequisites by code or title'
                }
                placeholder={
                  isAr ? 'تصفية المتطلبات برمز أو اسم المقرر...' : 'Filter prerequisites by code or title...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs placeholder:text-slate-500"
              />
            </div>

            <div className="max-h-44 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-300 bg-slate-50/50">
              {candidates.length === 0 ? (
                <div className="px-3 py-4 text-center text-[11px] text-slate-500">
                  {isAr ? 'لا توجد مقررات مطابقة.' : 'No matching catalog courses.'}
                </div>
              ) : (
                candidates.map((cand) => {
                  const checked = selectedIds.includes(cand.id);
                  const semInPlan = planSemesterByCourseId.get(cand.id);
                  const laterSemWarning =
                    checked && semInPlan !== undefined && semInPlan > targetSemester;

                  return (
                    <label
                      key={cand.id}
                      className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                        checked ? 'bg-emerald-50/80 text-slate-900' : 'hover:bg-white text-slate-700'
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggle(cand.id)}
                          aria-label={isAr ? `${cand.code} ${cand.titleAr}` : `${cand.code} ${cand.titleEn}`}
                          className="h-4 w-4 rounded border-slate-400 text-emerald-800 shrink-0"
                        />
                        <span className="font-mono font-semibold text-slate-900 shrink-0">
                          {cand.code}
                        </span>
                        <span className="truncate text-xs">
                          {isAr ? cand.titleAr : cand.titleEn}
                        </span>
                        {cand.isRemedial && (
                          <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-900 shrink-0">
                            {isAr ? 'استدراكي' : 'Remedial'}
                          </span>
                        )}
                        {semInPlan !== undefined && (
                          <span className="rounded border border-slate-300 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-700 shrink-0">
                            {isAr ? `ف ${semInPlan}` : `Sem ${semInPlan}`}
                          </span>
                        )}
                      </span>
                      <span className="flex items-center gap-2 shrink-0">
                        {laterSemWarning && (
                          <span className="text-[10px] font-medium text-amber-800">
                            {isAr ? 'فصل لاحق!' : 'Later sem!'}
                          </span>
                        )}
                        <span className="font-mono tabular-nums text-[11px] text-slate-600">
                          {cand.credits} {isAr ? 'و' : 'cr'}
                        </span>
                      </span>
                    </label>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  const requiredElectiveCredits = summary?.requiredElectiveCredits ?? 0;
  const mandatoryCredits =
    summary?.mandatoryCredits ??
    (summary
      ? (summary.generalCredits ?? 0) +
        summary.coreMandatoryCredits +
        summary.researchSeminarCredits
      : 0);
  const targetEffectiveCredits =
    summary && requiredElectiveCredits > 0
      ? mandatoryCredits + Math.min(summary.electiveCredits, requiredElectiveCredits)
      : summary?.totalPlannedCredits ?? 0;
  const targetProgressPct =
    summary && summary.requiredCredits > 0
      ? Math.min(100, Math.round((targetEffectiveCredits / summary.requiredCredits) * 100))
      : 0;
  const studentProgress = workspace?.studentProgress ?? null;
  const studentPickerOptions = useMemo<SearchableOption[]>(
    () => [
      {
        value: '',
        label: isAr ? 'عرض الخطة العامة (بدون طالب)' : 'Program Curriculum (No Student)',
        sublabel: isAr ? 'إظهار المتطلبات والوحدات فقط' : 'Show structure & credits only',
      },
      ...programStudents.map((s) => ({
        value: s.id,
        label: `${s.registrationNo} — ${isAr ? s.fullNameAr : s.fullNameEn}`,
        sublabel: `${s.earnedCredits}/${s.requiredCredits} ${isAr ? 'وحدة' : 'cr'} · ${s.currentState}`,
      })),
    ],
    [isAr, programStudents]
  );

  return (
    <div className="space-y-6">
      {/* Print-Only Dynamic Security Watermark (repeats across all A4 pages) */}
      <div className="hidden print:block">
        <DynamicPrintWatermark
          status="OFFICIAL"
          serialNo={`PLAN-${activeProgram.code}`}
          referenceNo={studentProgress?.registrationNo || activeProgram.code}
          isAr={isAr}
          fixedInPrint={true}
          forceVisible={true}
        />
      </div>
      {/* Print-Only Official Sheet Header */}
      <div className="hidden print:block border-b-2 border-slate-900 pb-3 mb-4 space-y-1">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-lg font-bold text-slate-900">
              {isAr
                ? 'جامعة الرفاق للعلوم التطبيقية والإنسانية — صحيفة الخطة الدراسية ومتابعة التخرج'
                : 'Al-Rifaq University — Official Study Plan & Degree Audit Sheet'}
            </h1>
            <p className="text-xs text-slate-700">
              {isAr ? activeProgram.nameAr : activeProgram.nameEn} ({activeProgram.code}) ·{' '}
              {isAr ? activeProgram.departmentNameAr : activeProgram.departmentNameEn}
            </p>
            <p className="text-[11px] text-slate-600">
              {isAr
                ? 'وفق لائحة الدراسة والامتحانات بالأكاديمية الليبية للدراسات العليا (2022) — مقياس 4.0'
                : 'Per Libyan Academy Study & Examinations Regulation (2022) — 4.0 GPA Scale'}
            </p>
          </div>
          <div className="text-end text-[11px] font-mono text-slate-700">
            <div>{new Date().toISOString().slice(0, 10)}</div>
            <div>
              {isAr ? `الهدف: ${activeProgram.requiredCredits} وحدة` : `Target: ${activeProgram.requiredCredits} cr`}
            </div>
          </div>
        </div>
        {studentProgress && (
          <div className="mt-2 pt-2 border-t border-slate-300 grid grid-cols-4 gap-2 text-[11px]">
            <div>
              <span className="font-semibold">{isAr ? 'الطالب:' : 'Student:'}</span>{' '}
              {isAr ? studentProgress.fullNameAr : studentProgress.fullNameEn}
            </div>
            <div className="font-mono">
              <span className="font-semibold font-sans">{isAr ? 'القيد:' : 'ID:'}</span>{' '}
              {studentProgress.registrationNo}
            </div>
            <div className="font-mono">
              <span className="font-semibold font-sans">{isAr ? 'المنجز:' : 'Earned:'}</span>{' '}
              {studentProgress.earnedTotalCredits}/{studentProgress.requiredTotalCredits}
            </div>
            <div className="font-mono">
              <span className="font-semibold font-sans">{isAr ? 'المعدل:' : 'GPA:'}</span>{' '}
              {studentProgress.cumulativeGpaPct === 'MASKED_FINANCIAL_HOLD' ||
              typeof studentProgress.cumulativeGpa4 !== 'number'
                ? isAr
                  ? 'محجوب مالياً'
                  : 'Masked'
                : `${studentProgress.cumulativeGpaPct.toFixed(1)}% (${studentProgress.cumulativeGpa4.toFixed(2)} / ${studentProgress.cumulativeLetterGrade})`}
            </div>
          </div>
        )}
      </div>

      {/* Top Navigation & Program Switcher */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4 print:hidden">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
          >
            <BackArrow aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'العودة إلى دليل البرامج الأكاديمية' : 'Back to Academic Programs'}</span>
          </button>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <Layers aria-hidden="true" className="w-5 h-5 text-brand shrink-0" />
            <h2 className="text-xl font-semibold text-slate-900">
              {isAr ? 'إدارة الخطة الدراسية للبرنامج' : 'Program Study Plan & Prerequisites'}:{' '}
              <span className="font-mono">{activeProgram.code}</span>
            </h2>
          </div>

          <p className="text-xs text-slate-600">
            {isAr ? activeProgram.nameAr : activeProgram.nameEn}
            {' · '}
            {isAr ? activeProgram.departmentNameAr : activeProgram.departmentNameEn}
            {' · '}
            {isAr
              ? DEGREE_TRACK_LABELS[activeProgram.degreeTrack]?.ar
              : DEGREE_TRACK_LABELS[activeProgram.degreeTrack]?.en}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {!isStudentActor && programStudents.length > 0 && (
            <div className="w-72">
              <SearchableSelect
                value={selectedStudentId}
                onChange={(val) => setSelectedStudentId(val)}
                options={studentPickerOptions}
                searchPlaceholder={isAr ? 'اختر طالباً لمتابعة تقدمه...' : 'Audit a student progress...'}
                ariaLabel={isAr ? 'اختيار طالب لعرض التقدم الأكاديمي' : 'Select student for degree audit'}
              />
            </div>
          )}

          {allPrograms.length > 1 && (
            <div className="w-64">
              <SearchableSelect
                value={activeProgram.id}
                onChange={(val) => {
                  const found = allPrograms.find((p) => p.id === val);
                  if (found && found.id !== activeProgram.id) {
                    onSelectProgram(found);
                  }
                }}
                options={programSwitcherOptions}
                searchPlaceholder={isAr ? 'انتقل لبرنامج آخر...' : 'Switch program...'}
                ariaLabel={isAr ? 'التبديل إلى برنامج آخر' : 'Switch academic program'}
              />
            </div>
          )}

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
            <span>{isAr ? 'طباعة الصحيفة' : 'Print Sheet'}</span>
          </button>

          {workspace?.canManage && onOpenProgramLimits && (
            <button
              type="button"
              onClick={() => onOpenProgramLimits(activeProgram)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Edit3 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'حدود الدرجة والمدة' : 'Program Limits'}</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {loading && !workspace ? (
        <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-600">
          {isAr ? 'جاري تحميل هيكل الخطة الدراسية...' : 'Loading study plan structure...'}
        </div>
      ) : workspace && summary ? (
        <>
          {/* Read-only notice when user cannot mutate this program */}
          {!workspace.canManage && (
            <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-700">
              {isAr
                ? 'وضع العرض فقط: يمكنك استعراض هيكل الخطة الدراسية ومتطلبات المقررات السابقة. التعديل متاح لمجلس القسم المختص أو عمادة الكلية أو مدير الدراسات العليا.'
                : 'Read-only view: Curriculum structure and prerequisite links are visible for review. Modifications require departmental, dean, or graduate director scope.'}
            </div>
          )}

          {/* Student & Advisor Degree Audit Progress Card */}
          {studentProgress && (
            <div className="rounded-lg border border-brand/25 bg-brand/[0.03] p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <UserCheck aria-hidden="true" className="w-4 h-4 text-brand shrink-0" />
                  <div>
                    <div className="text-sm font-semibold text-slate-900">
                      {isAr ? 'متابعة التقدم الأكاديمي للطالب:' : 'Student Degree Audit Progress:'}{' '}
                      <span>{isAr ? studentProgress.fullNameAr : studentProgress.fullNameEn}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-600">
                      {studentProgress.registrationNo} · {studentProgress.currentState}
                      {studentProgress.academicWarningsCount > 0 && (
                        <span className="ms-2 text-amber-800 font-semibold">
                          {isAr
                            ? `إنذارات أكاديمية: ${studentProgress.academicWarningsCount}`
                            : `Warnings: ${studentProgress.academicWarningsCount}`}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <span
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-medium ${
                    studentProgress.thesisEligible
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  {studentProgress.thesisEligible ? (
                    <Unlock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Lock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {studentProgress.thesisEligible
                      ? isAr
                        ? 'مؤهل لتسجيل الرسالة (≥30 وحدة)'
                        : 'Eligible for Thesis (≥30 cr)'
                      : isAr
                        ? `الرسالة مقفلة — متبقٍ ${studentProgress.thesisRemainingCredits} وحدة`
                        : `Thesis Locked — ${studentProgress.thesisRemainingCredits} cr remaining`}
                  </span>
                </span>
              </div>

              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="rounded border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'الوحدات المنجزة للدرجة' : 'Earned Degree Credits'}
                  </div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                    {studentProgress.earnedTotalCredits} / {studentProgress.requiredTotalCredits}{' '}
                    {isAr ? 'وحدة' : 'cr'}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'المقررات الإجبارية المجتازة' : 'Mandatory Passed'}
                  </div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                    {studentProgress.passedMandatoryCount} / {studentProgress.totalMandatoryCount}{' '}
                    <span className="text-[11px] font-normal text-slate-500">
                      ({studentProgress.earnedMandatoryCredits}/{studentProgress.requiredMandatoryCredits}{' '}
                      {isAr ? 'و' : 'cr'})
                    </span>
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'حصة الاختياري المنجزة' : 'Elective Quota Earned'}
                  </div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                    {studentProgress.earnedElectiveCredits} /{' '}
                    {studentProgress.requiredElectiveCredits || summary.electiveCredits}{' '}
                    {isAr ? 'وحدة' : 'cr'}
                    {(studentProgress.maxElectiveCredits ?? 0) > 0 && (
                      <span className="text-[11px] font-normal text-slate-500 ms-1.5">
                        ({isAr ? `مسجل ${studentProgress.registeredElectiveCredits ?? studentProgress.earnedElectiveCredits}/${studentProgress.maxElectiveCredits}` : `reg ${studentProgress.registeredElectiveCredits ?? studentProgress.earnedElectiveCredits}/${studentProgress.maxElectiveCredits} cap`})
                      </span>
                    )}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-white px-3 py-2">
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'المعدل التراكمي (مقياس 4.0)' : 'Cumulative GPA (4.0 Scale)'}
                  </div>
                  <div className="font-mono tabular-nums font-bold text-slate-900 mt-0.5">
                    {studentProgress.cumulativeGpaPct === 'MASKED_FINANCIAL_HOLD' ||
                    typeof studentProgress.cumulativeGpa4 !== 'number'
                      ? isAr
                        ? 'محجوب مالياً'
                        : 'Masked'
                      : `${studentProgress.cumulativeGpaPct.toFixed(1)}% · ${studentProgress.cumulativeGpa4.toFixed(2)} (${studentProgress.cumulativeLetterGrade})`}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* 4 Single-Elevation KPI Summary Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {isAr ? 'الوحدات المطلوبة للدرجة (إجباري + اختياري)' : 'Degree Target (Mand. + Elec.)'}
                </span>
                <GraduationCap aria-hidden="true" className="w-4 h-4 text-brand shrink-0" />
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <div className="font-mono tabular-nums text-xl font-bold text-slate-900">
                  {targetEffectiveCredits}{' '}
                  <span className="text-sm font-medium text-slate-500">
                    / {summary.requiredCredits} {isAr ? 'وحدة' : 'cr'}
                  </span>
                </div>
                <span
                  className={`rounded border px-2 py-0.5 font-mono tabular-nums text-[11px] font-medium ${
                    summary.isCreditTargetMatched
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                      : 'border-amber-300 bg-amber-50 text-amber-900'
                  }`}
                >
                  {summary.isCreditTargetMatched
                    ? isAr
                      ? 'مطابق'
                      : 'Matched'
                    : summary.creditsDelta > 0
                      ? `+${summary.creditsDelta}`
                      : `${summary.creditsDelta}`}
                </span>
              </div>
              <div className="h-1.5 w-full rounded bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    summary.isCreditTargetMatched ? 'bg-emerald-700' : 'bg-brand'
                  }`}
                  style={{ width: `${targetProgressPct}%` }}
                />
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>{isAr ? 'المقررات الإجبارية وحلقات البحث' : 'Mandatory Coursework'}</span>
                <CheckCircle2 aria-hidden="true" className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="font-mono tabular-nums text-xl font-bold text-slate-900">
                {mandatoryCredits}{' '}
                <span className="text-sm font-medium text-slate-500">{isAr ? 'وحدة' : 'cr'}</span>
              </div>
              <div className="font-mono tabular-nums text-[11px] text-slate-600">
                {isAr
                  ? `عام ${summary.generalCredits ?? 0} و · إجباري ${summary.coreMandatoryCredits} و · بحث ${summary.researchSeminarCredits} و`
                  : `General ${summary.generalCredits ?? 0} · Core ${summary.coreMandatoryCredits} · Seminar ${summary.researchSeminarCredits}`}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>{isAr ? 'حصة الاختياري / المعروض بالخطة' : 'Elective Quota / Pool'}</span>
                <BookOpen aria-hidden="true" className="w-4 h-4 text-sky-700 shrink-0" />
              </div>
              <div className="font-mono tabular-nums text-xl font-bold text-slate-900">
                {requiredElectiveCredits > 0 ? requiredElectiveCredits : summary.electiveCredits}{' '}
                <span className="text-sm font-medium text-slate-500">
                  {requiredElectiveCredits > 0
                    ? `/ ${summary.electiveCredits} ${isAr ? 'متاح' : 'pool'}`
                    : isAr
                      ? 'وحدة'
                      : 'cr'}
                </span>
              </div>
              <div className="font-mono tabular-nums text-[11px] text-slate-600">
                {isAr
                  ? `${workspace.items.filter((i) => i.requirementType === 'ELECTIVE').length} مقرر اختياري · سقف التسجيل ${summary.maxElectiveCredits ?? summary.electiveCredits} و`
                  : `${workspace.items.filter((i) => i.requirementType === 'ELECTIVE').length} elective course(s) · ${summary.maxElectiveCredits ?? summary.electiveCredits} cr cap`}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {(summary.thesisCredits ?? 0) > 0
                    ? isAr
                      ? 'الرسالة وشرط الوحدات'
                      : 'Thesis & Unit Gate'
                    : isAr
                      ? 'المقررات الاستدراكية'
                      : 'Remedial Courses'}
                </span>
                <AlertTriangle
                  aria-hidden="true"
                  className={`w-4 h-4 shrink-0 ${
                    (summary.thesisCredits ?? 0) > 0 ? 'text-purple-700' : 'text-amber-700'
                  }`}
                />
              </div>
              <div className="font-mono tabular-nums text-xl font-bold text-slate-900">
                {(summary.thesisCredits ?? 0) > 0
                  ? summary.thesisCredits
                  : summary.remedialCredits}{' '}
                <span className="text-sm font-medium text-slate-500">{isAr ? 'وحدة' : 'cr'}</span>
              </div>
              <div className="text-[11px] text-slate-600">
                {(summary.thesisCredits ?? 0) > 0
                  ? isAr
                    ? `تُفتح بعد إتمام ${summary.requiredCredits} وحدة دراسية`
                    : `Unlocks after completing ${summary.requiredCredits} units`
                  : isAr
                    ? 'مستثناة من المعدل التراكمي ووحدات الدرجة'
                    : 'Excluded from GPA & degree credits'}
              </div>
            </div>
          </div>

          {/* Add Course + Link Prerequisites Panel (for authorized managers) */}
          {workspace.canManage && (
            <form
              onSubmit={handleAddCourseToPlan}
              className="rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
                <div className="flex items-center gap-2">
                  <Plus aria-hidden="true" className="w-4 h-4 text-brand shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr
                      ? 'إضافة مقرر إلى الخطة الدراسية وتحديد تصنيفه ومتطلباته السابقة'
                      : 'Add Course to Study Plan & Link Prerequisites'}
                  </h3>
                </div>

                {copySourceOptions.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="w-60">
                      <SearchableSelect
                        value={copySourceProgramId}
                        onChange={setCopySourceProgramId}
                        options={copySourceOptions}
                        clearable
                        placeholder={isAr ? 'استيراد من خطة برنامج...' : 'Copy from program...'}
                        ariaLabel={isAr ? 'استيراد من خطة برنامج آخر' : 'Copy from another program'}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={!copySourceProgramId || copyingPlan}
                      onClick={handleCopyFromProgram}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Copy aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                      <span>{copyingPlan ? (isAr ? 'جاري النسخ...' : 'Copying...') : isAr ? 'استيراد الخطة' : 'Import'}</span>
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
                <div className="md:col-span-5">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'المقرر الدراسي' : 'Course'}
                  </label>
                  <SearchableSelect
                    value={selectedCourseId}
                    onChange={setSelectedCourseId}
                    options={availableCourseOptions}
                    clearable
                    placeholder={
                      availableCourseOptions.length === 0
                        ? isAr
                          ? 'جميع مقررات الدليل مضافة لهذه الخطة'
                          : 'All catalog courses are already assigned'
                        : isAr
                          ? 'اختر مقرراً من الدليل...'
                          : 'Select catalog course...'
                    }
                    searchPlaceholder={isAr ? 'ابحث برمز المقرر أو اسمه...' : 'Search course code or title...'}
                    ariaLabel={isAr ? 'المقرر الدراسي' : 'Course'}
                  />
                </div>

                <div className="md:col-span-3">
                  <label
                    htmlFor="study-plan-new-type"
                    className="block text-[11px] font-medium text-slate-700 mb-1.5"
                  >
                    {isAr ? 'تصنيف المقرر' : 'Classification'}
                  </label>
                  <select
                    id="study-plan-new-type"
                    value={newRequirementType}
                    disabled={Boolean(selectedAddCourse?.isRemedial)}
                    onChange={(e) =>
                      setNewRequirementType(e.target.value as StudyPlanRequirementType)
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs disabled:bg-slate-100"
                  >
                    {!selectedAddCourse?.isRemedial && (
                      <>
                        <option value="GENERAL">
                          {isAr ? 'متطلب عام' : 'General'}
                        </option>
                        <option value="CORE_MANDATORY">
                          {isAr ? 'إجباري (متطلب تخصص)' : 'Mandatory (Core)'}
                        </option>
                        <option value="ELECTIVE">
                          {isAr ? 'اختياري (متطلب مسار)' : 'Elective'}
                        </option>
                        <option value="RESEARCH_SEMINAR">
                          {isAr ? 'حلقة بحث (إجباري)' : 'Research Seminar (Mandatory)'}
                        </option>
                        <option value="THESIS">
                          {isAr ? 'رسالة الماجستير' : 'Thesis'}
                        </option>
                      </>
                    )}
                    {(!selectedAddCourse || selectedAddCourse.isRemedial) && (
                      <option value="REMEDIAL">
                        {isAr ? 'استدراكي (تأهيلي)' : 'Remedial (Qualifying)'}
                      </option>
                    )}
                  </select>
                </div>

                <div className="md:col-span-2">
                  <label
                    htmlFor="study-plan-new-sem"
                    className="block text-[11px] font-medium text-slate-700 mb-1.5"
                  >
                    {isAr ? 'الفصل المقترح' : 'Semester'}
                  </label>
                  <select
                    id="study-plan-new-sem"
                    value={newSemester}
                    onChange={(e) => setNewSemester(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                      <option key={s} value={s}>
                        {isAr ? `الفصل ${s}` : `Semester ${s}`}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={!selectedCourseId}
                    onClick={() => setShowNewPrereqsBox((v) => !v)}
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap ${
                      showNewPrereqsBox || newPrereqIds.length > 0
                        ? 'border-brand/40 bg-emerald-50/70 text-emerald-900'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <Link2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isAr ? 'المتطلبات' : 'Prereqs'} ({newPrereqIds.length})
                    </span>
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-12 gap-3.5 items-end">
                <div className="md:col-span-9">
                  <label
                    htmlFor="study-plan-new-notes"
                    className="block text-[11px] font-medium text-slate-700 mb-1.5"
                  >
                    {isAr ? 'ملاحظات أكاديمية أو شروط تسجيل (اختياري)' : 'Academic Notes (Optional)'}
                  </label>
                  <input
                    id="study-plan-new-notes"
                    type="text"
                    maxLength={300}
                    value={newNotes}
                    onChange={(e) => setNewNotes(e.target.value)}
                    placeholder={
                      isAr
                        ? 'مثال: يُدرس في الفصل الأول قبل تسجيل البحث، أو بديل لمسار الذكاء الاصطناعي...'
                        : 'Optional curriculum guidance or track condition...'
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
                  />
                </div>
                <div className="md:col-span-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={!selectedCourseId || addingCourse}
                    className="btn-brand w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    <Plus aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {addingCourse
                        ? isAr
                          ? 'جاري الإضافة...'
                          : 'Adding...'
                        : isAr
                          ? 'إضافة للخطة الدراسية'
                          : 'Add to Study Plan'}
                    </span>
                  </button>
                </div>
              </div>

              {selectedAddCourse && showNewPrereqsBox && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                  {renderPrerequisiteSelector(
                    selectedAddCourse.id,
                    newSemester,
                    newPrereqIds,
                    (pid) =>
                      setNewPrereqIds((prev) =>
                        prev.includes(pid) ? prev.filter((id) => id !== pid) : [...prev, pid]
                      ),
                    newPrereqSearch,
                    setNewPrereqSearch,
                    !canActorEditCoursePrereqs(
                      selectedAddCourse.departmentId,
                      selectedAddCourse.collegeId
                    )
                  )}
                </div>
              )}
            </form>
          )}

          {/* Filter Bar */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {(
                [
                  { id: 'ALL', ar: 'الكل', en: 'All' },
                  { id: 'GENERAL', ar: 'عام', en: 'General' },
                  { id: 'CORE_MANDATORY', ar: 'إجباري', en: 'Mandatory' },
                  { id: 'ELECTIVE', ar: 'اختياري', en: 'Elective' },
                  { id: 'THESIS', ar: 'الرسالة', en: 'Thesis' },
                  { id: 'REMEDIAL', ar: 'استدراكي', en: 'Remedial' },
                  { id: 'RESEARCH_SEMINAR', ar: 'حلقة بحث', en: 'Seminar' },
                ] as const
              ).map((tab) => {
                const active = typeFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setTypeFilter(tab.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      active
                        ? 'border-brand bg-brand text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {isAr ? tab.ar : tab.en}
                  </button>
                );
              })}

              {availableSemesters.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5 ps-2 border-s border-slate-200">
                  <button
                    type="button"
                    onClick={() => setSemesterFilter('ALL')}
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                      semesterFilter === 'ALL'
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {isAr ? 'كل الفصول' : 'All Semesters'}
                  </button>
                  {availableSemesters.map((sem) => (
                    <button
                      key={sem}
                      type="button"
                      onClick={() => setSemesterFilter(sem)}
                      className={`rounded-lg border px-2.5 py-1.5 font-mono text-xs font-medium whitespace-nowrap ${
                        semesterFilter === sem
                          ? 'border-slate-900 bg-slate-900 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isAr ? `ف${sem}` : `S${sem}`}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative w-64">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isAr ? 'ابحث برمز، مقرر، أو متطلب سابق...' : 'Search course or prerequisite...'
                }
                aria-label={isAr ? 'بحث في الخطة الدراسية' : 'Search study plan'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* Semester-by-Semester Study Plan Matrix */}
          {groupedBySemester.length === 0 ? (
            <div className="rounded-lg border border-slate-200 bg-white p-10 text-center text-xs text-slate-600">
              {workspace.items.length === 0
                ? isAr
                  ? 'لم يتم إدراج أي مقررات في الخطة الدراسية لهذا البرنامج بعد. استخدم نموذج الإضافة أعلاه لبناء الخطة.'
                  : 'No courses have been assigned to this program study plan yet. Use the form above to build the curriculum.'
                : isAr
                  ? 'لا توجد مقررات مطابقة لمعايير التصفية الحالية.'
                  : 'No study plan courses match the current filter.'}
            </div>
          ) : (
            <div className="space-y-4">
              {groupedBySemester.map(([semesterNum, semItems]) => {
                const semMeta = summary.semesterBreakdown.find((s) => s.semester === semesterNum);
                return (
                  <div
                    key={semesterNum}
                    className="rounded-lg border border-slate-200 bg-white overflow-hidden"
                  >
                    <div className="border-b border-slate-200 bg-slate-50/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span className="rounded border border-slate-300 bg-white px-2 py-0.5 font-mono text-xs font-semibold text-slate-900">
                          {isAr ? `الفصل ${semesterNum}` : `Semester ${semesterNum}`}
                        </span>
                        <span className="text-xs font-semibold text-slate-800">
                          {isAr
                            ? `مقررات المستوى / الفصل الدراسي (${semItems.length})`
                            : `Curriculum Term ${semesterNum} (${semItems.length} courses)`}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 font-mono tabular-nums text-xs text-slate-700">
                        <span>
                          {isAr ? 'وحدات التخصص:' : 'Degree Credits:'}{' '}
                          <strong className="text-slate-900">{semMeta?.degreeCredits ?? 0}</strong>
                        </span>
                        {(semMeta?.remedialCredits ?? 0) > 0 && (
                          <span className="text-amber-800">
                            {isAr ? 'استدراكي:' : 'Remedial:'}{' '}
                            <strong>{semMeta?.remedialCredits}</strong>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 bg-slate-50/50 text-slate-700 font-medium">
                            <th scope="col" className="py-2.5 px-4 text-start">
                              {isAr ? 'الرمز' : 'Code'}
                            </th>
                            <th scope="col" className="py-2.5 px-4 text-start">
                              {isAr ? 'المقرر والأستاذ' : 'Course & Instructor'}
                            </th>
                            <th scope="col" className="py-2.5 px-4 text-start">
                              {isAr ? 'التصنيف' : 'Classification'}
                            </th>
                            <th scope="col" className="py-2.5 px-4 text-center">
                              {isAr ? 'الوحدات' : 'Credits'}
                            </th>
                            <th scope="col" className="py-2.5 px-4 text-start">
                              {isAr ? 'المتطلبات السابقة (Prerequisites)' : 'Prerequisites'}
                            </th>
                            {workspace.canManage && (
                              <th scope="col" className="py-2.5 px-4 text-end">
                                {isAr ? 'إدارة' : 'Actions'}
                              </th>
                            )}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {semItems.map((item) => {
                            const reqMeta = REQUIREMENT_LABELS[item.requirementType];
                            const isEditing = editingItemId === item.id;
                            const isCrossDept = item.departmentId !== activeProgram.departmentId;
                            const catalogMatch = workspace.catalogCourses.find(
                              (c) => c.id === item.courseId
                            );
                            const canEditPrereqs = canActorEditCoursePrereqs(
                              item.departmentId,
                              catalogMatch?.collegeId
                            );

                            return (
                              <React.Fragment key={item.id}>
                                <tr className={isEditing ? 'bg-slate-50/90' : 'hover:bg-slate-50/60'}>
                                  <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap align-top">
                                    <div>{item.courseCode}</div>
                                    {isCrossDept && (
                                      <div className="mt-1 rounded border border-slate-300 bg-slate-100 px-1.5 py-0.5 text-[10px] font-sans font-medium text-slate-700 inline-block">
                                        {isAr ? item.departmentNameAr : item.departmentNameEn}
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-3 px-4 align-top">
                                    <div className="font-medium text-slate-900">
                                      {isAr ? item.courseTitleAr : item.courseTitleEn}
                                    </div>
                                    <div className="text-[11px] text-slate-600 mt-0.5">
                                      {item.instructorNameAr || item.instructorNameEn
                                        ? isAr
                                          ? `المحاضر: ${item.instructorNameAr}`
                                          : `Instructor: ${item.instructorNameEn}`
                                        : isAr
                                          ? 'محاضر غير معين'
                                          : 'Unassigned instructor'}
                                    </div>
                                    {item.notes && (
                                      <div className="mt-1 text-[11px] text-slate-600 bg-slate-50 border border-slate-200 rounded px-2 py-1">
                                        {item.notes}
                                      </div>
                                    )}
                                  </td>

                                  <td className="py-3 px-4 whitespace-nowrap align-top">
                                    <span
                                      className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${reqMeta.badgeClass}`}
                                    >
                                      {isAr ? reqMeta.ar : reqMeta.en}
                                    </span>
                                  </td>

                                  <td className="py-3 px-4 text-center font-mono tabular-nums font-semibold text-slate-900 align-top">
                                    <div>{item.credits}</div>
                                    <div className="text-[10px] font-normal text-slate-500 mt-0.5 whitespace-nowrap">
                                      {isAr
                                        ? `نظري ${item.theoryHours ?? item.credits} · عملي ${item.practicalHours ?? 0}`
                                        : `T:${item.theoryHours ?? item.credits} P:${item.practicalHours ?? 0}`}
                                    </div>
                                  </td>

                                  <td className="py-3 px-4 align-top">
                                    {item.prerequisites.length === 0 ? (
                                      <span className="text-[11px] text-slate-500">
                                        {isAr ? 'لا يوجد متطلب سابق' : 'No prerequisites'}
                                      </span>
                                    ) : (
                                      <div className="flex flex-wrap gap-1.5">
                                        {item.prerequisites.map((pr) => {
                                          const prSem = planSemesterByCourseId.get(pr.id);
                                          const outOfOrder =
                                            prSem !== undefined && prSem > item.recommendedSemester;
                                          const isMissingForStudent =
                                            Boolean(studentProgress) &&
                                            (item.missingPrerequisiteCodes ?? []).includes(pr.code);
                                          return (
                                            <span
                                              key={pr.id}
                                              title={isAr ? pr.titleAr : pr.titleEn}
                                              className={`inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] ${
                                                isMissingForStudent
                                                  ? 'border-red-300 bg-red-50 text-red-900'
                                                  : outOfOrder
                                                    ? 'border-amber-300 bg-amber-50 text-amber-900'
                                                    : studentProgress
                                                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                                      : 'border-slate-300 bg-slate-50 text-slate-800'
                                              }`}
                                            >
                                              <span className="font-mono font-semibold">
                                                {pr.code}
                                              </span>
                                              <span className="text-slate-600 truncate max-w-[140px]">
                                                {isAr ? pr.titleAr : pr.titleEn}
                                              </span>
                                              {studentProgress && (
                                                <span className="font-semibold">
                                                  {isMissingForStudent
                                                    ? isAr
                                                      ? '· مفقود'
                                                      : '· Missing'
                                                    : '· ✓'}
                                                </span>
                                              )}
                                            </span>
                                          );
                                        })}
                                      </div>
                                    )}
                                    {studentProgress && item.studentStatus && (
                                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px]">
                                        <span
                                          className={`rounded border px-1.5 py-0.5 font-medium ${
                                            item.studentStatus === 'PASSED'
                                              ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                              : item.studentStatus === 'ENROLLED'
                                                ? 'border-sky-300 bg-sky-50 text-sky-900'
                                                : item.studentStatus === 'FAILED_OR_RETAKE'
                                                  ? 'border-red-300 bg-red-50 text-red-900'
                                                  : 'border-slate-200 bg-slate-50 text-slate-600'
                                          }`}
                                        >
                                          {item.studentStatus === 'PASSED'
                                            ? isAr
                                              ? 'مجتاز'
                                              : 'Passed'
                                            : item.studentStatus === 'ENROLLED'
                                              ? isAr
                                                ? 'مسجل حالياً'
                                                : 'Enrolled'
                                              : item.studentStatus === 'FAILED_OR_RETAKE'
                                                ? isAr
                                                  ? 'غير مجتاز / إعادة'
                                                  : 'Retake'
                                                : isAr
                                                  ? 'لم يُدرس'
                                                  : 'Not Started'}
                                        </span>
                                        {item.studentScore === 'MASKED_FINANCIAL_HOLD' ? (
                                          <span className="text-red-700">
                                            {isAr ? 'محجوب مالياً' : 'Financially Masked'}
                                          </span>
                                        ) : typeof item.studentScore === 'number' ? (
                                          <span className="font-mono tabular-nums text-slate-700">
                                            {item.studentScore}%
                                            {item.studentLetterGrade
                                              ? ` · ${item.studentLetterGrade}`
                                              : ''}
                                            {typeof item.studentGpaPoints === 'number'
                                              ? ` (${item.studentGpaPoints.toFixed(1)})`
                                              : ''}
                                          </span>
                                        ) : null}
                                      </div>
                                    )}
                                  </td>

                                  {workspace.canManage && (
                                    <td className="py-3 px-4 text-end whitespace-nowrap align-top">
                                      <div className="inline-flex items-center gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() =>
                                            isEditing
                                              ? setEditingItemId(null)
                                              : startEditingItem(item)
                                          }
                                          className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 ${
                                            isEditing
                                              ? 'border-slate-900 bg-slate-900 text-white'
                                              : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                                          }`}
                                        >
                                          <Link2 aria-hidden="true" className="w-3 h-3 shrink-0" />
                                          <span>
                                            {isEditing
                                              ? isAr
                                                ? 'إغلاق'
                                                : 'Close'
                                              : isAr
                                                ? 'تعديل ومتطلبات'
                                                : 'Edit & Prereqs'}
                                          </span>
                                        </button>

                                        {confirmRemoveId === item.id ? (
                                          <div className="inline-flex items-center gap-1">
                                            <button
                                              type="button"
                                              disabled={removingId === item.id}
                                              onClick={() => handleRemoveItem(item)}
                                              className="rounded bg-red-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                                            >
                                              {isAr ? 'تأكيد' : 'Confirm'}
                                            </button>
                                            <button
                                              type="button"
                                              disabled={removingId === item.id}
                                              onClick={() => setConfirmRemoveId(null)}
                                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                                            >
                                              {isAr ? 'إلغاء' : 'Cancel'}
                                            </button>
                                          </div>
                                        ) : (
                                          <button
                                            type="button"
                                            onClick={() => {
                                              setEditingItemId(null);
                                              setConfirmRemoveId(item.id);
                                            }}
                                            aria-label={
                                              isAr
                                                ? `إزالة ${item.courseCode} من الخطة`
                                                : `Remove ${item.courseCode}`
                                            }
                                            className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
                                          >
                                            <Trash2 aria-hidden="true" className="w-3 h-3 shrink-0" />
                                          </button>
                                        )}
                                      </div>
                                    </td>
                                  )}
                                </tr>

                                {/* Inline Row Editor for Classification, Semester, Notes & Linked Prerequisites */}
                                {isEditing && workspace.canManage && (
                                  <tr className="bg-slate-50">
                                    <td colSpan={6} className="p-4 border-t border-slate-200">
                                      <div className="rounded-lg border border-slate-300 bg-white p-4 space-y-4">
                                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
                                          <div>
                                            <label
                                              htmlFor={`study-plan-edit-type-${item.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              {isAr ? 'تصنيف المقرر' : 'Classification'}
                                            </label>
                                            <select
                                              id={`study-plan-edit-type-${item.id}`}
                                              value={editRequirementType}
                                              disabled={item.isRemedial}
                                              onChange={(e) =>
                                                setEditRequirementType(
                                                  e.target.value as StudyPlanRequirementType
                                                )
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs disabled:bg-slate-100"
                                            >
                                              {!item.isRemedial && (
                                                <>
                                                  <option value="GENERAL">
                                                    {isAr ? 'متطلب عام' : 'General'}
                                                  </option>
                                                  <option value="CORE_MANDATORY">
                                                    {isAr ? 'إجباري (متطلب تخصص)' : 'Mandatory (Core)'}
                                                  </option>
                                                  <option value="ELECTIVE">
                                                    {isAr ? 'اختياري' : 'Elective'}
                                                  </option>
                                                  <option value="RESEARCH_SEMINAR">
                                                    {isAr
                                                      ? 'حلقة بحث (إجباري)'
                                                      : 'Research Seminar (Mandatory)'}
                                                  </option>
                                                  <option value="THESIS">
                                                    {isAr ? 'رسالة الماجستير' : 'Thesis'}
                                                  </option>
                                                </>
                                              )}
                                              {item.isRemedial && (
                                                <option value="REMEDIAL">
                                                  {isAr ? 'استدراكي' : 'Remedial'}
                                                </option>
                                              )}
                                            </select>
                                          </div>

                                          <div>
                                            <label
                                              htmlFor={`study-plan-edit-sem-${item.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              {isAr ? 'الفصل المقترح' : 'Semester'}
                                            </label>
                                            <select
                                              id={`study-plan-edit-sem-${item.id}`}
                                              value={editSemester}
                                              onChange={(e) =>
                                                setEditSemester(Number(e.target.value))
                                              }
                                              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                            >
                                              {[1, 2, 3, 4, 5, 6, 7, 8].map((s) => (
                                                <option key={s} value={s}>
                                                  {isAr ? `الفصل ${s}` : `Semester ${s}`}
                                                </option>
                                              ))}
                                            </select>
                                          </div>

                                          <div className="sm:col-span-2">
                                            <label
                                              htmlFor={`study-plan-edit-notes-${item.id}`}
                                              className="block text-[11px] font-medium text-slate-700 mb-1"
                                            >
                                              {isAr ? 'ملاحظات المقرر بالخطة' : 'Plan Notes'}
                                            </label>
                                            <input
                                              id={`study-plan-edit-notes-${item.id}`}
                                              type="text"
                                              maxLength={300}
                                              value={editNotes}
                                              onChange={(e) => setEditNotes(e.target.value)}
                                              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs"
                                            />
                                          </div>
                                        </div>

                                        <div className="border-t border-slate-200 pt-3">
                                          {renderPrerequisiteSelector(
                                            item.courseId,
                                            editSemester,
                                            editPrereqIds,
                                            (pid) =>
                                              setEditPrereqIds((prev) =>
                                                prev.includes(pid)
                                                  ? prev.filter((id) => id !== pid)
                                                  : [...prev, pid]
                                              ),
                                            editPrereqSearch,
                                            setEditPrereqSearch,
                                            !canEditPrereqs
                                          )}
                                        </div>

                                        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
                                          <button
                                            type="button"
                                            disabled={savingItem}
                                            onClick={() => setEditingItemId(null)}
                                            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                          >
                                            {isAr ? 'إلغاء' : 'Cancel'}
                                          </button>
                                          <button
                                            type="button"
                                            disabled={savingItem}
                                            onClick={() => handleSaveEditedItem(item)}
                                            className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
                                          >
                                            <Save aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                                            <span>
                                              {savingItem
                                                ? isAr
                                                  ? 'جاري الحفظ...'
                                                  : 'Saving...'
                                                : isAr
                                                  ? 'حفظ التصنيف والمتطلبات'
                                                  : 'Save Changes'}
                                            </span>
                                          </button>
                                        </div>
                                      </div>
                                    </td>
                                  </tr>
                                )}
                              </React.Fragment>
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
        </>
      ) : null}
    </div>
  );
};
