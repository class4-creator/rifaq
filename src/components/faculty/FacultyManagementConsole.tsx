import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Edit3,
  FileText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  UserCheck,
  UserPlus,
  UserX,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS } from '../../i18n/translations';
import {
  DepartmentLookup,
  FacultyCapacityType,
  FacultyManagedCourseRef,
  FacultyManagementWorkspaceResponse,
  FacultyMemberRecord,
  RoleCode,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

interface FacultyManagementConsoleProps {
  onDataChanged: () => void;
  onOpenPerformanceReports?: () => void;
  onOpenAssignmentForm?: (professorId: string) => void;
}

const RANK_PRESETS: Array<{ id: string; ar: string; en: string }> = [
  { id: 'prof', ar: 'أستاذ', en: 'Professor' },
  { id: 'assoc', ar: 'أستاذ مشارك', en: 'Associate Professor' },
  { id: 'asst', ar: 'أستاذ مساعد', en: 'Assistant Professor' },
  { id: 'lect', ar: 'محاضر', en: 'Lecturer' },
  { id: 'alect', ar: 'محاضر مساعد', en: 'Assistant Lecturer' },
];

export const FacultyManagementConsole: React.FC<FacultyManagementConsoleProps> = ({
  onDataChanged,
  onOpenPerformanceReports,
  onOpenAssignmentForm,
}) => {
  const { actor, locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<FacultyManagementWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [deptFilter, setDeptFilter] = useState('');
  const [rankFilter, setRankFilter] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');

  // Add / Edit Modal State
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<FacultyMemberRecord | null>(null);
  const [savingMember, setSavingMember] = useState(false);
  const [formState, setFormState] = useState({
    fullNameAr: '',
    fullNameEn: '',
    email: '',
    nationalId: '',
    phoneNumber: '',
    rankPresetId: 'asst',
    academicRankAr: 'أستاذ مساعد',
    academicRankEn: 'Assistant Professor',
    academicCode: '',
    facultyCapacity: 'PERMANENT' as FacultyCapacityType,
    originalWorkplaceAr: '',
    originalWorkplaceEn: '',
    bankName: '',
    bankBranch: '',
    bankAccountNo: '',
    facultyRoles: [RoleCode.COURSE_INSTRUCTOR] as RoleCode[],
    roleExpirations: {} as Record<string, string>,
    departmentIds: [] as string[],
    passcode: '',
    isActive: true,
  });

  // Assign Courses Modal State
  const [coursesModalMember, setCoursesModalMember] = useState<FacultyMemberRecord | null>(null);
  const [selectedCourseIds, setSelectedCourseIds] = useState<string[]>([]);
  const [courseModalSearch, setCourseModalSearch] = useState('');
  const [savingCourses, setSavingCourses] = useState(false);

  // Status toggle confirmation Modal State
  const [statusTarget, setStatusTarget] = useState<FacultyMemberRecord | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);

  const loadWorkspace = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    setError('');
    const res = await apiFetch<FacultyManagementWorkspaceResponse>('/api/v1/grad-studies/faculty');
    setLoading(false);
    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل سجل أعضاء هيئة التدريس.' : 'Failed to load faculty directory.')
      );
      return;
    }
    setWorkspace(res.data);
  }, [actor, apiFetch, isAr]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const facultyList = workspace?.faculty ?? [];
  const departments: DepartmentLookup[] = workspace?.departments ?? [];
  const catalogCourses: FacultyManagedCourseRef[] = workspace?.courses ?? [];
  const limits = workspace?.limits ?? {
    maxCoursesPerLecturer: 3,
    maxConcurrentSupervisedStudents: 5,
  };
  const allowedFacultyRoles = workspace?.allowedFacultyRoles ?? [
    RoleCode.COURSE_INSTRUCTOR,
    RoleCode.ACADEMIC_SUPERVISOR,
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.GRADE_REVIEW_COMMITTEE,
  ];
  const canCreateFaculty = Boolean(workspace?.canCreateFaculty) && !workspace?.isReadOnly;
  const canManageStatus = Boolean(workspace?.canManageStatus) && !workspace?.isReadOnly;
  const canManagePasscode = Boolean(workspace?.canManagePasscode) && !workspace?.isReadOnly;
  const canEditProfile =
    Boolean(workspace?.canEditProfile ?? workspace?.canManage) && !workspace?.isReadOnly;
  const canAssignCourses = Boolean(workspace?.canAssignCourses) && !workspace?.isReadOnly;
  const canManage = canCreateFaculty || canEditProfile || canAssignCourses || canManageStatus;

  const rankOptions: SearchableOption[] = useMemo(() => {
    const seen = new Map<string, string>();
    for (const f of facultyList) {
      const key = f.academicRankAr.trim();
      if (key && !seen.has(key)) {
        seen.set(key, isAr ? f.academicRankAr : f.academicRankEn);
      }
    }
    return [
      { value: '', label: isAr ? 'كل الدرجات العلمية' : 'All Academic Ranks' },
      ...Array.from(seen.entries()).map(([val, lbl]) => ({ value: val, label: lbl })),
    ];
  }, [facultyList, isAr]);

  const departmentFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل الأقسام العلمية' : 'All Departments' },
      ...departments.map((d) => ({
        value: d.id,
        code: d.code,
        label: isAr ? d.nameAr : d.nameEn,
        sublabel: isAr ? d.collegeNameAr : d.collegeNameEn,
      })),
    ],
    [departments, isAr]
  );

  const roleFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل الأدوار الأكاديمية' : 'All Faculty Roles' },
      ...allowedFacultyRoles.map((rc) => ({
        value: rc,
        label: isAr ? ROLE_LABELS[rc]?.ar ?? rc : ROLE_LABELS[rc]?.en ?? rc,
      })),
    ],
    [allowedFacultyRoles, isAr]
  );

  const filteredFaculty = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return facultyList.filter((m) => {
      if (deptFilter && !m.departmentIds.includes(deptFilter)) return false;
      if (rankFilter && m.academicRankAr.trim() !== rankFilter) return false;
      if (roleFilter && !m.facultyRoles.includes(roleFilter as RoleCode)) return false;
      if (statusFilter === 'ACTIVE' && !m.isActive) return false;
      if (statusFilter === 'INACTIVE' && m.isActive) return false;
      if (!q) return true;
      return [
        m.fullNameAr,
        m.fullNameEn,
        m.email,
        m.nationalId,
        m.phoneNumber,
        m.academicRankAr,
        m.academicRankEn,
        ...m.departments.map((d) => `${d.nameAr} ${d.nameEn}`),
        ...m.assignedCourses.map((c) => `${c.code} ${c.titleAr} ${c.titleEn}`),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [deptFilter, facultyList, rankFilter, roleFilter, searchQuery, statusFilter]);

  const kpis = useMemo(() => {
    const total = facultyList.length;
    const activeCount = facultyList.filter((f) => f.isActive).length;
    const suspendedCount = total - activeCount;
    const instructorsCount = facultyList.filter((f) =>
      f.facultyRoles.includes(RoleCode.COURSE_INSTRUCTOR)
    ).length;
    const supervisorsCount = facultyList.filter((f) =>
      f.facultyRoles.includes(RoleCode.ACADEMIC_SUPERVISOR)
    ).length;
    const assignedCoursesTotal = facultyList.reduce((sum, f) => sum + f.assignedCourses.length, 0);
    const overloadCount = facultyList.filter(
      (f) =>
        f.effectiveTeachingLoad > f.maxCoursesPerLecturer ||
        f.activeSupervisedCount > f.maxConcurrentSupervisedStudents
    ).length;
    return {
      total,
      activeCount,
      suspendedCount,
      instructorsCount,
      supervisorsCount,
      assignedCoursesTotal,
      overloadCount,
    };
  }, [facultyList]);

  const openCreateModal = () => {
    setEditingMember(null);
    setFeedback(null);
    setFormState({
      fullNameAr: '',
      fullNameEn: '',
      email: '',
      nationalId: '',
      phoneNumber: '',
      rankPresetId: 'asst',
      academicRankAr: 'أستاذ مساعد',
      academicRankEn: 'Assistant Professor',
      academicCode: '',
      facultyCapacity: 'PERMANENT',
      originalWorkplaceAr: '',
      originalWorkplaceEn: '',
      bankName: '',
      bankBranch: '',
      bankAccountNo: '',
      facultyRoles: [RoleCode.COURSE_INSTRUCTOR],
      roleExpirations: {},
      departmentIds: departments[0]?.id ? [departments[0].id] : [],
      passcode: '',
      isActive: true,
    });
    setMemberModalOpen(true);
  };

  const openEditModal = (member: FacultyMemberRecord) => {
    setEditingMember(member);
    setFeedback(null);
    const matchedPreset = RANK_PRESETS.find(
      (p) =>
        p.ar === member.academicRankAr.trim() ||
        p.en.toLowerCase() === member.academicRankEn.trim().toLowerCase()
    );
    const mappedExpirations: Record<string, string> = {};
    if (member.facultyRoleExpirations) {
      for (const [rc, exp] of Object.entries(member.facultyRoleExpirations)) {
        if (exp) {
          mappedExpirations[rc] = String(exp).slice(0, 10);
        }
      }
    }
    setFormState({
      fullNameAr: member.fullNameAr,
      fullNameEn: member.fullNameEn,
      email: member.email,
      nationalId: member.nationalId,
      phoneNumber: member.phoneNumber || '',
      rankPresetId: matchedPreset?.id || 'custom',
      academicRankAr: member.academicRankAr,
      academicRankEn: member.academicRankEn,
      academicCode: member.academicCode || '',
      facultyCapacity: member.facultyCapacity || 'PERMANENT',
      originalWorkplaceAr: member.originalWorkplaceAr || '',
      originalWorkplaceEn: member.originalWorkplaceEn || '',
      bankName: member.bankName || '',
      bankBranch: member.bankBranch || '',
      bankAccountNo: member.bankAccountNo || '',
      facultyRoles: member.facultyRoles.length ? [...member.facultyRoles] : [RoleCode.COURSE_INSTRUCTOR],
      roleExpirations: mappedExpirations,
      departmentIds: [...member.departmentIds],
      passcode: '',
      isActive: member.isActive,
    });
    setMemberModalOpen(true);
  };

  const handleRankPresetChange = (presetId: string) => {
    const preset = RANK_PRESETS.find((p) => p.id === presetId);
    if (!preset) {
      setFormState((prev) => ({ ...prev, rankPresetId: 'custom' }));
      return;
    }
    setFormState((prev) => ({
      ...prev,
      rankPresetId: presetId,
      academicRankAr: preset.ar,
      academicRankEn: preset.en,
    }));
  };

  const toggleFormRole = (role: RoleCode) => {
    setFormState((prev) => {
      const exists = prev.facultyRoles.includes(role);
      const next = exists
        ? prev.facultyRoles.filter((r) => r !== role)
        : [...prev.facultyRoles, role];
      return { ...prev, facultyRoles: next };
    });
  };

  const toggleFormDepartment = (deptId: string) => {
    setFormState((prev) => {
      const exists = prev.departmentIds.includes(deptId);
      const next = exists
        ? prev.departmentIds.filter((d) => d !== deptId)
        : [...prev.departmentIds, deptId];
      return { ...prev, departmentIds: next };
    });
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formState.facultyRoles.length) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'يجب اختيار دور أكاديمي واحد على الأقل لعضو هيئة التدريس.'
          : 'At least one faculty academic role must be selected.',
      });
      return;
    }
    if (!formState.departmentIds.length) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'يجب ربط عضو هيئة التدريس بقسم علمي واحد على الأقل.'
          : 'At least one academic department must be assigned.',
      });
      return;
    }

    const tempRolesMissingExpiry = formState.facultyRoles.filter(
      (rc) =>
        (rc === RoleCode.DEFENSE_COMMITTEE || rc === RoleCode.GRADE_REVIEW_COMMITTEE) &&
        !(formState.roleExpirations[rc] ?? '').trim()
    );
    if (tempRolesMissingExpiry.length > 0 && editingMember?.id !== actor?.userId) {
      setFeedback({
        type: 'err',
        text: isAr
          ? `يجب تحديد تاريخ انتهاء صلاحية مستقبلي للأدوار المؤقتة (${tempRolesMissingExpiry.join(', ')}).`
          : `Temporary committee roles require a future expiration date (${tempRolesMissingExpiry.join(', ')}).`,
      });
      return;
    }

    setSavingMember(true);
    setFeedback(null);

    const roleExpirationsPayload: Record<string, string | null> = {};
    for (const rc of formState.facultyRoles) {
      if (rc === RoleCode.DEFENSE_COMMITTEE || rc === RoleCode.GRADE_REVIEW_COMMITTEE) {
        roleExpirationsPayload[rc] = formState.roleExpirations[rc]?.trim() || null;
      }
    }

    const isEditingSelf = Boolean(editingMember && editingMember.id === actor?.userId);
    const payload: Record<string, unknown> = {
      fullNameAr: formState.fullNameAr.trim(),
      fullNameEn: formState.fullNameEn.trim(),
      email: formState.email.trim(),
      nationalId: formState.nationalId.trim(),
      phoneNumber: formState.phoneNumber.trim() || null,
      academicRankAr: formState.academicRankAr.trim(),
      academicRankEn: formState.academicRankEn.trim(),
      academicCode: formState.academicCode.trim() || null,
      facultyCapacity: formState.facultyCapacity,
      originalWorkplaceAr: formState.originalWorkplaceAr.trim() || null,
      originalWorkplaceEn: formState.originalWorkplaceEn.trim() || null,
      bankName: formState.bankName.trim() || null,
      bankBranch: formState.bankBranch.trim() || null,
      bankAccountNo: formState.bankAccountNo.trim() || null,
    };
    if (!isEditingSelf) {
      payload.facultyRoles = formState.facultyRoles;
      payload.roleExpirations = roleExpirationsPayload;
      payload.departmentIds = formState.departmentIds;
    }
    if (canManageStatus && !isEditingSelf) {
      payload.isActive = formState.isActive;
    }
    if (canManagePasscode && formState.passcode.trim().length > 0) {
      payload.passcode = formState.passcode.trim();
    }

    const res = editingMember
      ? await apiFetch<{ member: FacultyMemberRecord }>(
          `/api/v1/grad-studies/faculty/${encodeURIComponent(editingMember.id)}`,
          { method: 'PUT', body: JSON.stringify(payload) }
        )
      : await apiFetch<{ member: FacultyMemberRecord }>('/api/v1/grad-studies/faculty', {
          method: 'POST',
          body: JSON.stringify(payload),
        });

    setSavingMember(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حفظ بيانات عضو هيئة التدريس.' : 'Failed to save faculty member.'),
      });
      return;
    }

    setMemberModalOpen(false);
    setFeedback({
      type: 'ok',
      text: editingMember
        ? isAr
          ? `تم تحديث بيانات عضو هيئة التدريس «${res.data.member.fullNameAr}» بنجاح.`
          : `Updated faculty record for ${res.data.member.fullNameEn}.`
        : isAr
          ? `تم إضافة عضو هيئة التدريس «${res.data.member.fullNameAr}» بنجاح.`
          : `Added new faculty member ${res.data.member.fullNameEn}.`,
    });
    await loadWorkspace();
    onDataChanged();
  };

  const openAssignCoursesModal = (member: FacultyMemberRecord) => {
    setCoursesModalMember(member);
    setSelectedCourseIds(member.assignedCourses.map((c) => c.id));
    setCourseModalSearch('');
    setFeedback(null);
  };

  const toggleCourseSelection = (courseId: string) => {
    setSelectedCourseIds((prev) =>
      prev.includes(courseId) ? prev.filter((id) => id !== courseId) : [...prev, courseId]
    );
  };

  const previewEffectiveLoad = useMemo(() => {
    if (!coursesModalMember) return 0;
    return Number(
      (selectedCourseIds.length + (coursesModalMember.adminCourseEquivalentLoad ?? 0)).toFixed(2)
    );
  }, [coursesModalMember, selectedCourseIds.length]);

  const modalFilteredCourses = useMemo(() => {
    const q = courseModalSearch.trim().toLowerCase();
    return catalogCourses.filter((c) => {
      if (!q) return true;
      return `${c.code} ${c.titleAr} ${c.titleEn} ${c.departmentNameAr} ${c.departmentNameEn}`
        .toLowerCase()
        .includes(q);
    });
  }, [catalogCourses, courseModalSearch]);

  const handleSaveAssignedCourses = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!coursesModalMember) return;
    setSavingCourses(true);
    setFeedback(null);

    const res = await apiFetch<{ member: FacultyMemberRecord }>(
      `/api/v1/grad-studies/faculty/${encodeURIComponent(coursesModalMember.id)}/courses`,
      {
        method: 'PATCH',
        body: JSON.stringify({ courseIds: selectedCourseIds }),
      }
    );

    setSavingCourses(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إسناد المقررات لعضو هيئة التدريس.' : 'Failed to update course assignments.'),
      });
      return;
    }

    setCoursesModalMember(null);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديث المقررات المسندة إلى «${res.data.member.fullNameAr}» (${formatNumberEn(res.data.member.assignedCourses.length)} مقررات).`
        : `Updated assigned courses for ${res.data.member.fullNameEn} (${formatNumberEn(res.data.member.assignedCourses.length)} course(s)).`,
    });
    await loadWorkspace();
    onDataChanged();
  };

  const handleConfirmToggleStatus = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!statusTarget) return;
    setSavingStatus(true);
    setFeedback(null);

    const nextActive = !statusTarget.isActive;
    const res = await apiFetch<{ member: FacultyMemberRecord }>(
      `/api/v1/grad-studies/faculty/${encodeURIComponent(statusTarget.id)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          isActive: nextActive,
          reason: statusReason.trim() || undefined,
        }),
      }
    );
    setSavingStatus(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث حالة تفعيل عضو هيئة التدريس.' : 'Failed to update faculty status.'),
      });
      return;
    }

    setStatusTarget(null);
    setStatusReason('');
    setFeedback({
      type: 'ok',
      text: nextActive
        ? isAr
          ? `تم إعادة تفعيل حساب عضو هيئة التدريس «${res.data.member.fullNameAr}».`
          : `Reactivated faculty member ${res.data.member.fullNameEn}.`
        : isAr
          ? `تم تعليق حساب عضو هيئة التدريس «${res.data.member.fullNameAr}».`
          : `Suspended faculty member ${res.data.member.fullNameEn}.`,
    });
    await loadWorkspace();
    onDataChanged();
  };

  const hasActiveFilters = Boolean(
    searchQuery || deptFilter || rankFilter || roleFilter || statusFilter !== 'ALL'
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {isAr ? 'إدارة أعضاء هيئة التدريس' : 'Faculty Members Management'}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'إضافة وتحديث سجل أعضاء هيئة التدريس، الدرجات العلمية، الصلاحيات التدريسية والإشرافية، وإسناد المقررات وفق حدود النصاب بالقرار (501).'
              : 'Manage graduate faculty directory, academic ranks, departmental scopes, faculty roles, and Decree 501 workload-capped course assignments.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {onOpenPerformanceReports && (
            <button
              type="button"
              onClick={onOpenPerformanceReports}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <Award aria-hidden="true" className="w-3.5 h-3.5 text-emerald-800" />
              <span>{isAr ? 'تقارير أداء الأساتذة' : 'Faculty Performance'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadWorkspace}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
          {canCreateFaculty && (
            <button
              type="button"
              onClick={openCreateModal}
              className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold whitespace-nowrap"
            >
              <UserPlus aria-hidden="true" className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'إضافة عضو هيئة تدريس' : 'Add Faculty Member'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Read-only notice */}
      {workspace && !canManage && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <ShieldAlert aria-hidden="true" className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
          <div>
            {isAr
              ? 'وضع القراءة فقط: استعراض سجل أعضاء هيئة التدريس متاح للمتابعة؛ الإضافة والتعديل وإسناد المقررات مقتصرة على مدير النظام والقيادة الأكاديمية ورؤساء الأقسام.'
              : 'Read-only directory view: Adding, editing, or assigning courses to faculty members is restricted to academic leadership and department heads.'}
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={loadWorkspace}
            className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium hover:bg-red-50"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      )}

      {feedback && (
        <div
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
            aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss'}
            className="text-current opacity-70 hover:opacity-100"
          >
            <X aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* 4 Hairline KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{isAr ? 'إجمالي أعضاء هيئة التدريس' : 'Total Faculty Members'}</span>
            <Users aria-hidden="true" className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.total)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 font-mono tabular-nums">
            {isAr
              ? `نشط: ${formatNumberEn(kpis.activeCount)} · معلق: ${formatNumberEn(kpis.suspendedCount)}`
              : `Active: ${formatNumberEn(kpis.activeCount)} · Suspended: ${formatNumberEn(kpis.suspendedCount)}`}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{isAr ? 'أساتذة المقررات' : 'Course Instructors'}</span>
            <BookOpen aria-hidden="true" className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.instructorsCount)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 font-mono tabular-nums">
            {isAr
              ? `السقف الفعلي للمقررات: ${formatNumberEn(limits.maxCoursesPerLecturer)} مقرر`
              : `Max Teaching Cap: ${formatNumberEn(limits.maxCoursesPerLecturer)} courses`}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{isAr ? 'المشرفون العلميون' : 'Academic Supervisors'}</span>
            <UserCheck aria-hidden="true" className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.supervisorsCount)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 font-mono tabular-nums">
            {isAr
              ? `سقف الإشراف المتزامن: ${formatNumberEn(limits.maxConcurrentSupervisedStudents)} رسائل`
              : `Max Supervision Cap: ${formatNumberEn(limits.maxConcurrentSupervisedStudents)} theses`}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>{isAr ? 'المقررات المسندة وتجاوزات النصاب' : 'Assigned Courses & Overloads'}</span>
            <AlertTriangle aria-hidden="true" className="w-4 h-4 text-slate-400" />
          </div>
          <div className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.assignedCoursesTotal)}
          </div>
          <div
            className={`mt-1 text-[11px] font-mono tabular-nums font-medium ${
              kpis.overloadCount > 0 ? 'text-amber-800' : 'text-emerald-800'
            }`}
          >
            {kpis.overloadCount > 0
              ? isAr
                ? `تجاوز نصاب: ${formatNumberEn(kpis.overloadCount)} عضو`
                : `Workload Overload: ${formatNumberEn(kpis.overloadCount)}`
              : isAr
                ? 'جميع الأعضاء ضمن النصاب'
                : 'All within workload caps'}
          </div>
        </div>
      </div>

      {/* Directory & Filters Card */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 p-4 bg-slate-50/70 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold text-slate-900">
              {isAr
                ? `سجل أعضاء هيئة التدريس (${formatNumberEn(filteredFaculty.length)})`
                : `Faculty Directory (${formatNumberEn(filteredFaculty.length)})`}
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setDeptFilter('');
                  setRankFilter('');
                  setRoleFilter('');
                  setStatusFilter('ALL');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw aria-hidden="true" className="w-3 h-3" />
                <span>{isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}</span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
            <div className="md:col-span-4 relative">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                aria-label={isAr ? 'بحث بالاسم أو البريد أو الرقم الوطني' : 'Search faculty'}
                placeholder={
                  isAr
                    ? 'بحث بالاسم، البريد، الرقم الوطني، أو رمز المقرر...'
                    : 'Search name, email, national ID, or course code...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-2 text-xs placeholder:text-slate-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                value={deptFilter}
                onChange={setDeptFilter}
                options={departmentFilterOptions}
                clearable
                clearValue=""
                ariaLabel={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by department'}
              />
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                value={rankFilter}
                onChange={setRankFilter}
                options={rankOptions}
                clearable
                clearValue=""
                ariaLabel={isAr ? 'تصفية حسب الدرجة العلمية' : 'Filter by academic rank'}
              />
            </div>

            <div className="md:col-span-2">
              <SearchableSelect
                value={roleFilter}
                onChange={setRoleFilter}
                options={roleFilterOptions}
                clearable
                clearValue=""
                ariaLabel={isAr ? 'تصفية حسب الدور' : 'Filter by role'}
              />
            </div>

            <div className="md:col-span-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')}
                aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
              >
                <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                <option value="ACTIVE">{isAr ? 'نشط فقط' : 'Active Only'}</option>
                <option value="INACTIVE">{isAr ? 'معلق فقط' : 'Suspended Only'}</option>
              </select>
            </div>
          </div>
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                <th scope="col" className="py-2.5 px-4 text-start">
                  {isAr ? 'عضو هيئة التدريس' : 'Faculty Member'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الدرجة العلمية' : 'Academic Rank'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الأقسام والأدوار' : 'Departments & Roles'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'العبء التدريسي والإشرافي' : 'Workload & Supervision'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الحالة' : 'Status'}
                </th>
                <th scope="col" className="py-2.5 px-4 text-end">
                  {isAr ? 'الإجراءات' : 'Actions'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {loading && !workspace ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {isAr ? 'جاري تحميل سجل أعضاء هيئة التدريس...' : 'Loading faculty directory...'}
                  </td>
                </tr>
              ) : filteredFaculty.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-8 text-center text-slate-500">
                    {isAr
                      ? 'لا توجد سجلات أعضاء هيئة تدريس مطابقة لمعايير التصفية.'
                      : 'No faculty records match the active filters.'}
                  </td>
                </tr>
              ) : (
                filteredFaculty.map((member) => {
                  const isSelf = member.id === actor?.userId;
                  const isOverTeachingCap =
                    member.effectiveTeachingLoad > member.maxCoursesPerLecturer;
                  const isOverSupervisionCap =
                    member.activeSupervisedCount > member.maxConcurrentSupervisedStudents;

                  return (
                    <tr key={member.id} className="hover:bg-slate-50/70 align-top">
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900">
                          {isAr ? member.fullNameAr : member.fullNameEn}
                        </div>
                        <div className="text-[11px] text-slate-600 mt-0.5">
                          {isAr ? member.fullNameEn : member.fullNameAr}
                        </div>
                        <div className="font-mono text-[11px] text-slate-500 mt-1 space-y-0.5">
                          <div>{member.email}</div>
                          <div>
                            {member.nationalId}
                            {member.phoneNumber ? ` · ${member.phoneNumber}` : ''}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 text-slate-800 whitespace-nowrap">
                        <div className="font-medium">
                          {isAr ? member.academicRankAr : member.academicRankEn}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {member.facultyCapacity === 'COLLABORATING'
                            ? isAr
                              ? 'متعاون'
                              : 'Collaborating'
                            : member.facultyCapacity === 'VISITING'
                              ? isAr
                                ? 'زائر'
                                : 'Visiting'
                              : isAr
                                ? 'قار'
                                : 'Permanent'}
                          {member.academicCode ? (
                            <span className="font-mono text-slate-600 ms-1.5">
                              · {member.academicCode}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      <td className="py-3 px-3 space-y-1.5">
                        <div className="text-slate-800 font-medium">
                          {member.departments.length > 0
                            ? member.departments
                                .map((d) => (isAr ? d.nameAr : d.nameEn))
                                .join('، ')
                            : '—'}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {member.facultyRoles
                            .map((rc) => (isAr ? ROLE_LABELS[rc]?.ar ?? rc : ROLE_LABELS[rc]?.en ?? rc))
                            .join(' · ')}
                        </div>
                        {member.assignedCourses.length > 0 && (
                          <div className="font-mono text-[11px] text-slate-500">
                            {member.assignedCourses.map((c) => c.code).join(' · ')}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap space-y-1">
                        <div
                          className={
                            isOverTeachingCap ? 'font-semibold text-amber-800' : 'text-slate-800'
                          }
                        >
                          {isAr ? 'التدريس:' : 'Load:'}{' '}
                          {formatNumberEn(member.effectiveTeachingLoad)} /{' '}
                          {formatNumberEn(member.maxCoursesPerLecturer)}
                          <span className="text-[10px] text-slate-500 ms-1">
                            ({formatNumberEn(member.assignedCourses.length)}
                            {member.adminCourseEquivalentLoad > 0
                              ? `+${formatNumberEn(member.adminCourseEquivalentLoad)} إداري`
                              : ''}
                            )
                          </span>
                        </div>
                        <div
                          className={
                            isOverSupervisionCap
                              ? 'font-semibold text-amber-800'
                              : 'text-slate-600'
                          }
                        >
                          {isAr ? 'الإشراف:' : 'Sup:'}{' '}
                          {formatNumberEn(member.activeSupervisedCount)} /{' '}
                          {formatNumberEn(member.maxConcurrentSupervisedStudents)}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap">
                        {member.isActive ? (
                          <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                            <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                            <span>{isAr ? 'نشط' : 'Active'}</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                            <UserX aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                            <span>{isAr ? 'معلق' : 'Suspended'}</span>
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        {canManage ? (
                          <div className="inline-flex items-center gap-1.5">
                            {(onOpenAssignmentForm || onOpenPerformanceReports) && (
                              <button
                                type="button"
                                onClick={() => {
                                  if (onOpenAssignmentForm) {
                                    onOpenAssignmentForm(member.id);
                                  } else {
                                    onOpenPerformanceReports?.();
                                  }
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                              >
                                <FileText aria-hidden="true" className="w-3 h-3 text-emerald-800" />
                                <span>{isAr ? 'نموذج 303' : 'Form 303'}</span>
                              </button>
                            )}
                            {canEditProfile && (
                              <button
                                type="button"
                                onClick={() => openEditModal(member)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                              >
                                <Edit3 aria-hidden="true" className="w-3 h-3" />
                                <span>{isAr ? 'تعديل' : 'Edit'}</span>
                              </button>
                            )}
                            {canAssignCourses && (
                              <button
                                type="button"
                                onClick={() => openAssignCoursesModal(member)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                              >
                                <BookOpen aria-hidden="true" className="w-3 h-3 text-emerald-800" />
                                <span>{isAr ? 'إسناد مقررات' : 'Courses'}</span>
                              </button>
                            )}
                            {canManageStatus && (
                              <button
                                type="button"
                                disabled={isSelf}
                                title={
                                  isSelf
                                    ? isAr
                                      ? 'لا يمكن تعليق حسابك الحالي'
                                      : 'Cannot suspend your own account'
                                    : undefined
                                }
                                onClick={() => {
                                  setStatusTarget(member);
                                  setStatusReason('');
                                }}
                                className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium disabled:opacity-40 ${
                                  member.isActive
                                    ? 'border-red-300 bg-red-50 text-red-800 hover:bg-red-100'
                                    : 'border-emerald-700 bg-emerald-800 text-white hover:bg-emerald-900'
                                }`}
                              >
                                {member.isActive ? (
                                  <>
                                    <UserX aria-hidden="true" className="w-3 h-3" />
                                    <span>{isAr ? 'تعليق' : 'Suspend'}</span>
                                  </>
                                ) : (
                                  <>
                                    <UserCheck aria-hidden="true" className="w-3 h-3" />
                                    <span>{isAr ? 'تفعيل' : 'Activate'}</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Add / Edit Faculty Member Modal */}
      {memberModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={
            editingMember
              ? isAr
                ? 'تعديل بيانات عضو هيئة التدريس'
                : 'Edit Faculty Member'
              : isAr
                ? 'إضافة عضو هيئة تدريس جديد'
                : 'Add Faculty Member'
          }
        >
          <div className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe sm:my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <div className="flex items-center gap-2">
                <Plus aria-hidden="true" className="w-4 h-4 text-emerald-800" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingMember
                    ? isAr
                      ? `تعديل بيانات: ${editingMember.fullNameAr}`
                      : `Edit Faculty: ${editingMember.fullNameEn}`
                    : isAr
                      ? 'إضافة عضو هيئة تدريس جديد'
                      : 'Add New Faculty Member'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMemberModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveMember} className="p-5 space-y-4 text-xs max-h-[82vh] overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم الكامل (بالعربية) *' : 'Full Name (Arabic) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.fullNameAr}
                    onChange={(e) => setFormState((p) => ({ ...p, fullNameAr: e.target.value }))}
                    placeholder="أ.د. سالم علي المنصوري"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم الكامل (بالإنجليزية) *' : 'Full Name (English) *'}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={formState.fullNameEn}
                    onChange={(e) => setFormState((p) => ({ ...p, fullNameEn: e.target.value }))}
                    placeholder="Prof. Salem Al-Mansouri"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'البريد الإلكتروني الجامعي *' : 'University Email *'}
                  </label>
                  <input
                    type="email"
                    required
                    dir="ltr"
                    value={formState.email}
                    onChange={(e) => setFormState((p) => ({ ...p, email: e.target.value }))}
                    placeholder="faculty@alrifaq.edu.ly"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الرقم الوطني *' : 'National ID *'}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={formState.nationalId}
                    onChange={(e) => setFormState((p) => ({ ...p, nationalId: e.target.value }))}
                    placeholder="119780000123"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم الهاتف' : 'Phone Number'}
                  </label>
                  <input
                    type="text"
                    dir="ltr"
                    value={formState.phoneNumber}
                    onChange={(e) => setFormState((p) => ({ ...p, phoneNumber: e.target.value }))}
                    placeholder="+218910000000"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الدرجة العلمية (قائمة سريعة)' : 'Academic Rank Preset'}
                  </label>
                  <select
                    value={formState.rankPresetId}
                    onChange={(e) => handleRankPresetChange(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {RANK_PRESETS.map((p) => (
                      <option key={p.id} value={p.id}>
                        {isAr ? `${p.ar} — ${p.en}` : `${p.en} — ${p.ar}`}
                      </option>
                    ))}
                    <option value="custom">{isAr ? 'تخصيص يدوي' : 'Custom'}</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الدرجة العلمية (عربي) *' : 'Academic Rank (Arabic) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={formState.academicRankAr}
                    onChange={(e) =>
                      setFormState((p) => ({
                        ...p,
                        rankPresetId: 'custom',
                        academicRankAr: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الدرجة العلمية (إنجليزي) *' : 'Academic Rank (English) *'}
                  </label>
                  <input
                    type="text"
                    required
                    dir="ltr"
                    value={formState.academicRankEn}
                    onChange={(e) =>
                      setFormState((p) => ({
                        ...p,
                        rankPresetId: 'custom',
                        academicRankEn: e.target.value,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* SH.M (303) Collaboration & Banking Profile */}
              <div className="border-t border-slate-200 pt-3 space-y-3">
                <div className="font-medium text-slate-800">
                  {isAr
                    ? 'بيانات التكليف والتعاون والمصرف (نموذج ش.م 303 معدل)'
                    : 'Collaboration, Academic Code & Banking Metadata (Form SH.M 303)'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'الصفة' : 'Capacity'}
                    </label>
                    <select
                      value={formState.facultyCapacity}
                      onChange={(e) =>
                        setFormState((p) => ({
                          ...p,
                          facultyCapacity: e.target.value as FacultyCapacityType,
                        }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                    >
                      <option value="PERMANENT">
                        {isAr ? 'عضو هيئة تدريس قار' : 'Permanent Faculty'}
                      </option>
                      <option value="COLLABORATING">
                        {isAr ? 'عضو هيئة تدريس متعاون' : 'Collaborating Faculty'}
                      </option>
                      <option value="VISITING">
                        {isAr ? 'عضو هيئة تدريس زائر' : 'Visiting Faculty'}
                      </option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'الرقم الأكاديمي' : 'Academic Code'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formState.academicCode}
                      onChange={(e) => setFormState((p) => ({ ...p, academicCode: e.target.value }))}
                      placeholder="11-1-1-1965487"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'رقم الحساب المصرفي (15 رقم)' : 'Bank Account No. (15 digits)'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formState.bankAccountNo}
                      onChange={(e) => setFormState((p) => ({ ...p, bankAccountNo: e.target.value }))}
                      placeholder="201140000018368"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'جهة العمل الأصلية (عربي)' : 'Original Workplace (Arabic)'}
                    </label>
                    <input
                      type="text"
                      value={formState.originalWorkplaceAr}
                      onChange={(e) =>
                        setFormState((p) => ({ ...p, originalWorkplaceAr: e.target.value }))
                      }
                      placeholder="وزارة التعليم العالي والبحث العلمي"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'جهة العمل الأصلية (إنجليزي)' : 'Original Workplace (English)'}
                    </label>
                    <input
                      type="text"
                      dir="ltr"
                      value={formState.originalWorkplaceEn}
                      onChange={(e) =>
                        setFormState((p) => ({ ...p, originalWorkplaceEn: e.target.value }))
                      }
                      placeholder="Ministry of Higher Education"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'اسم المصرف' : 'Bank Name'}
                    </label>
                    <input
                      type="text"
                      value={formState.bankName}
                      onChange={(e) => setFormState((p) => ({ ...p, bankName: e.target.value }))}
                      placeholder="الصحاري"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'فرع المصرف' : 'Bank Branch'}
                    </label>
                    <input
                      type="text"
                      value={formState.bankBranch}
                      onChange={(e) => setFormState((p) => ({ ...p, bankBranch: e.target.value }))}
                      placeholder="الماية"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                </div>
              </div>

              {/* Faculty Academic Roles */}
              <div className="border-t border-slate-200 pt-3">
                <div className="font-medium text-slate-800 mb-2">
                  {isAr
                    ? 'الأدوار الأكاديمية المصرّح بها (مقيدة بالأدوار التدريسية والإشرافية) *'
                    : 'Permitted Faculty Academic Roles *'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {allowedFacultyRoles.map((role) => {
                    const checked = formState.facultyRoles.includes(role);
                    const isTempRole =
                      role === RoleCode.DEFENSE_COMMITTEE ||
                      role === RoleCode.GRADE_REVIEW_COMMITTEE;
                    return (
                      <div
                        key={role}
                        className={`rounded-lg border px-3 py-2 space-y-2 ${
                          checked
                            ? 'border-emerald-700 bg-emerald-50/70 text-emerald-950'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <label className="flex items-center gap-2 cursor-pointer font-medium">
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={Boolean(editingMember && editingMember.id === actor?.userId)}
                            onChange={() => toggleFormRole(role)}
                            className="accent-emerald-800"
                          />
                          <span>{isAr ? ROLE_LABELS[role]?.ar ?? role : ROLE_LABELS[role]?.en ?? role}</span>
                        </label>
                        {checked && isTempRole && (
                          <div className="ps-5">
                            <label className="block text-[10px] font-medium text-slate-600 mb-1">
                              {isAr ? 'تاريخ انتهاء العضوية المؤقتة *' : 'Committee Expiry Date *'}
                            </label>
                            <input
                              type="date"
                              required
                              disabled={Boolean(editingMember && editingMember.id === actor?.userId)}
                              value={formState.roleExpirations[role] || ''}
                              onChange={(e) =>
                                setFormState((prev) => ({
                                  ...prev,
                                  roleExpirations: {
                                    ...prev.roleExpirations,
                                    [role]: e.target.value,
                                  },
                                }))
                              }
                              className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Scoped Departments */}
              <div className="border-t border-slate-200 pt-3">
                <div className="font-medium text-slate-800 mb-2">
                  {isAr ? 'الأقسام العلمية التابعة للعضو *' : 'Assigned Academic Departments *'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-40 overflow-y-auto p-0.5">
                  {departments.map((dept) => {
                    const checked = formState.departmentIds.includes(dept.id);
                    return (
                      <label
                        key={dept.id}
                        className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer ${
                          checked
                            ? 'border-emerald-700 bg-emerald-50/70 text-emerald-950'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={Boolean(editingMember && editingMember.id === actor?.userId)}
                          onChange={() => toggleFormDepartment(dept.id)}
                          className="accent-emerald-800 mt-0.5"
                        />
                        <div className="min-w-0">
                          <div className="font-medium truncate">
                            {isAr ? dept.nameAr : dept.nameEn}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {dept.code} · {isAr ? dept.collegeNameAr : dept.collegeNameEn}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Optional Passcode & Active Checkbox (SYSTEM_ADMIN only) */}
              {(canManagePasscode || canManageStatus) && (
                <div className="border-t border-slate-200 pt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                  {canManagePasscode && (
                    <div>
                      <label className="block font-medium text-slate-700 mb-1">
                        {editingMember
                          ? isAr
                            ? 'رمز دخول جديد (اختياري — اتركه فارغاً للإبقاء على الحالي)'
                            : 'New Passcode (optional)'
                          : isAr
                            ? 'رمز دخول مخصص (اختياري — 6 أحرف على الأقل)'
                            : 'Custom Passcode (optional, min 6 chars)'}
                      </label>
                      <input
                        type="password"
                        minLength={6}
                        dir="ltr"
                        value={formState.passcode}
                        onChange={(e) => setFormState((p) => ({ ...p, passcode: e.target.value }))}
                        placeholder={isAr ? 'اختياري (الافتراضي رمز المنظومة الموحد)' : 'Optional'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  )}
                  {canManageStatus && editingMember && editingMember.id !== actor?.userId && (
                    <label className="flex items-center gap-2 pt-4 cursor-pointer text-slate-800 font-medium">
                      <input
                        type="checkbox"
                        checked={formState.isActive}
                        onChange={(e) => setFormState((p) => ({ ...p, isActive: e.target.checked }))}
                        className="accent-emerald-800"
                      />
                      <span>{isAr ? 'الحساب نشط ومفعّل' : 'Account is Active'}</span>
                    </label>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setMemberModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingMember}
                  className="btn-brand px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {savingMember
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : editingMember
                      ? isAr
                        ? 'حفظ التعديلات'
                        : 'Save Changes'
                      : isAr
                        ? 'إضافة العضو'
                        : 'Create Faculty Member'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Assign Courses Modal */}
      {coursesModalMember && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4 overflow-y-auto"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'إسناد المقررات لعضو هيئة التدريس' : 'Assign Courses to Faculty'}
        >
          <div className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe sm:my-auto">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? `إسناد المقررات: ${coursesModalMember.fullNameAr}`
                    : `Assign Courses: ${coursesModalMember.fullNameEn}`}
                </h3>
                <p className="text-[11px] text-slate-600 mt-0.5 font-mono tabular-nums">
                  {isAr
                    ? `المعاينة الحية للنصاب: ${formatNumberEn(selectedCourseIds.length)} مقرر + ${formatNumberEn(coursesModalMember.adminCourseEquivalentLoad)} إداري = ${formatNumberEn(previewEffectiveLoad)} / ${formatNumberEn(coursesModalMember.maxCoursesPerLecturer)} الحد الأقصى`
                    : `Live Workload Preview: ${formatNumberEn(selectedCourseIds.length)} course(s) + ${formatNumberEn(coursesModalMember.adminCourseEquivalentLoad)} admin = ${formatNumberEn(previewEffectiveLoad)} / ${formatNumberEn(coursesModalMember.maxCoursesPerLecturer)} max`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCoursesModalMember(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200 hover:text-slate-900"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveAssignedCourses} className="p-5 space-y-4 text-xs">
              {previewEffectiveLoad > coursesModalMember.maxCoursesPerLecturer && (
                <div className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-amber-900 flex items-start gap-2">
                  <AlertTriangle aria-hidden="true" className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                  <span>
                    {isAr
                      ? `تحذير النصاب اللائحي: العدد المختار (${formatNumberEn(previewEffectiveLoad)}) يتجاوز السقف المعتمد (${formatNumberEn(coursesModalMember.maxCoursesPerLecturer)})؛ سيرفض الخادم الحفظ ما لم تخفض العدد.`
                      : `Workload Cap Warning: Selected load (${formatNumberEn(previewEffectiveLoad)}) exceeds ceiling (${formatNumberEn(coursesModalMember.maxCoursesPerLecturer)}).`}
                  </span>
                </div>
              )}

              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
                />
                <input
                  type="text"
                  value={courseModalSearch}
                  onChange={(e) => setCourseModalSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث برمز أو اسم المقرر...' : 'Search course code or title...'}
                  className="w-full rounded-lg border border-slate-300 ps-8 pe-3 py-2 text-xs"
                />
              </div>

              <div className="max-h-72 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200">
                {modalFilteredCourses.map((course) => {
                  const checked = selectedCourseIds.includes(course.id);
                  const assignedElsewhere =
                    course.instructorUserId && course.instructorUserId !== coursesModalMember.id;
                  return (
                    <label
                      key={course.id}
                      className={`flex items-center justify-between gap-3 px-3.5 py-2.5 cursor-pointer ${
                        checked ? 'bg-emerald-50/60' : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleCourseSelection(course.id)}
                          className="accent-emerald-800 mt-0.5"
                        />
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900">
                            <span className="font-mono font-semibold me-1.5">{course.code}</span>
                            <span>{isAr ? course.titleAr : course.titleEn}</span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? course.departmentNameAr : course.departmentNameEn} ·{' '}
                            <span className="font-mono tabular-nums">
                              {formatNumberEn(course.credits)} {isAr ? 'وحدات' : 'cr.'}
                            </span>
                            {course.isRemedial
                              ? isAr
                                ? ' · استدراكي'
                                : ' · Remedial'
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div className="text-[11px] text-end shrink-0">
                        {assignedElsewhere ? (
                          <span className="text-slate-600">
                            {isAr ? 'مسند إلى:' : 'Current:'}{' '}
                            {isAr ? course.instructorNameAr : course.instructorNameEn}
                          </span>
                        ) : course.instructorUserId === coursesModalMember.id ? (
                          <span className="text-emerald-800 font-medium">
                            {isAr ? 'مسند حالياً للعضو' : 'Currently assigned'}
                          </span>
                        ) : (
                          <span className="text-slate-400">
                            {isAr ? 'غير مسند' : 'Unassigned'}
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setCoursesModalMember(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingCourses}
                  className="btn-brand px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {savingCourses
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'اعتماد إسناد المقررات'
                      : 'Save Course Assignments'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Activate / Suspend Confirmation Modal */}
      {statusTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'تغيير حالة حساب عضو هيئة التدريس' : 'Toggle Faculty Status'}
        >
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                {statusTarget.isActive
                  ? isAr
                    ? 'تعليق حساب عضو هيئة تدريس'
                    : 'Suspend Faculty Account'
                  : isAr
                    ? 'إعادة تفعيل حساب عضو هيئة تدريس'
                    : 'Reactivate Faculty Account'}
              </h3>
              <button
                type="button"
                onClick={() => setStatusTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmToggleStatus} className="p-5 space-y-4 text-xs">
              <p className="text-slate-700 leading-relaxed">
                {statusTarget.isActive
                  ? isAr
                    ? `هل أنت متأكد من تعليق صلاحيات عضو هيئة التدريس «${statusTarget.fullNameAr}»؟ لن يتمكن من تسجيل الدخول إلى المنظومة لحين إعادة تفعيله.`
                    : `Suspend ${statusTarget.fullNameEn}? They will not be able to sign in until reactivated.`
                  : isAr
                    ? `سيتم إعادة تفعيل حساب عضو هيئة التدريس «${statusTarget.fullNameAr}» لتمكينه من الدخول ومباشرة مهامه.`
                    : `Reactivate ${statusTarget.fullNameEn}'s portal access?`}
              </p>
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'السبب / الملاحظة الإدارية (اختياري)' : 'Administrative Reason (optional)'}
                </label>
                <input
                  type="text"
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  placeholder={isAr ? 'إجازة علمية، انتهاء تكليف، استئناف...' : 'Sabbatical, return from leave...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setStatusTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingStatus}
                  className={`rounded-lg px-4 py-2 text-xs font-semibold text-white disabled:opacity-50 ${
                    statusTarget.isActive
                      ? 'bg-red-700 hover:bg-red-800'
                      : 'bg-emerald-800 hover:bg-emerald-900'
                  }`}
                >
                  {savingStatus
                    ? isAr
                      ? 'جاري التنفيذ...'
                      : 'Updating...'
                    : statusTarget.isActive
                      ? isAr
                        ? 'تأكيد التعليق'
                        : 'Confirm Suspend'
                      : isAr
                        ? 'تأكيد التفعيل'
                        : 'Confirm Activate'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
