import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArchiveRestore,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  BookOpen,
  Calendar,
  CalendarCheck2,
  Clock,
  Coins,
  Edit3,
  FileCheck2,
  GraduationCap,
  Layers,
  Lock,
  Plus,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS, LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AcademicProgramRecord,
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  CampusRoomRecord,
  CourseCreditLoadOverview,
  CourseRecord,
  CourseScheduleItem,
  CreditTransferEquivalencyRecord,
  DegreeTrack,
  DepartmentLookup,
  ExamDefenseWorkspaceResponse,
  FinancialHistoryEntry,
  InstructorLookup,
  RoleCode,
  ScheduleDayOfWeek,
  StudentRecord,
  TransferEquivalencyStatus,
  TransferEquivalencyWorkspaceResponse,
  TuitionWorkspaceResponse,
} from '../../types/sis';
import { OnlineAdmissionModule } from '../admissions/OnlineAdmissionModule';
import { AttendanceConsole } from '../attendance/AttendanceConsole';
import { PermissionGate } from '../auth/PermissionGate';
import { FinancialFeeManagementWorkspace } from '../finance/FinancialFeeManagementWorkspace';
import { ProgramStudyPlanManager } from '../programs/ProgramStudyPlanManager';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

type DeskSubTab = 'admissions' | 'programs' | 'courses' | 'equivalency' | 'attendance' | 'finance';

interface AdmissionsCoursesFinanceConsoleProps {
  students: StudentRecord[];
  onSelectStudentProfile: (studentId: string) => void;
  onDataChanged: () => void;
  initialSubTab?: DeskSubTab;
  initialAdmissionsMode?: 'portalQueue' | 'directAdmit';
  initialFinanceSectionTab?: { nonce: number; tab: 'catalog' | 'impose' | 'journal' };
}

export const AdmissionsCoursesFinanceConsole: React.FC<AdmissionsCoursesFinanceConsoleProps> = ({
  students,
  onSelectStudentProfile,
  onDataChanged,
  initialSubTab,
  initialAdmissionsMode,
  initialFinanceSectionTab,
}) => {
  const { locale, actor, apiFetch, publicData } = useAuth();
  const isAr = locale === 'ar-LY';

  const canViewAdmissionsTab = Boolean(
    actor &&
      [
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ].includes(actor.activeRole)
  );
  const canViewAttendanceTab = Boolean(
    actor &&
      [
        RoleCode.COURSE_INSTRUCTOR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.SYSTEM_ADMIN,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ].includes(actor.activeRole)
  );

  const allowedSubTabs = useMemo<DeskSubTab[]>(() => {
    const tabs: DeskSubTab[] = [];
    if (canViewAdmissionsTab) tabs.push('admissions');
    tabs.push('programs', 'courses', 'equivalency');
    if (canViewAttendanceTab) tabs.push('attendance');
    tabs.push('finance');
    return tabs;
  }, [canViewAdmissionsTab, canViewAttendanceTab]);

  const computeDefaultTab = useCallback(
    (preferred?: DeskSubTab): DeskSubTab => {
      if (preferred && allowedSubTabs.includes(preferred)) return preferred;
      if (actor?.activeRole === RoleCode.FINANCE_OFFICER) return 'finance';
      if (actor?.activeRole === RoleCode.COURSE_INSTRUCTOR) return 'attendance';
      return allowedSubTabs[0] || 'programs';
    },
    [actor?.activeRole, allowedSubTabs]
  );

  const [subTab, setSubTab] = useState<DeskSubTab>(() => computeDefaultTab(initialSubTab));

  useEffect(() => {
    if (initialSubTab && allowedSubTabs.includes(initialSubTab)) {
      setSubTab(initialSubTab);
    }
  }, [allowedSubTabs, initialSubTab]);

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [departments, setDepartments] = useState<DepartmentLookup[]>([]);
  const [instructors, setInstructors] = useState<InstructorLookup[]>([]);
  const [programs, setPrograms] = useState<AcademicProgramRecord[]>([]);
  const [courses, setCourses] = useState<CourseRecord[]>([]);
  const [workloadLimits, setWorkloadLimits] = useState<{
    maxCoursesPerLecturer: number;
    maxConcurrentSupervisedStudents: number;
  }>({
    maxCoursesPerLecturer: publicData?.academicParams?.maxCoursesPerLecturer ?? 0,
    maxConcurrentSupervisedStudents:
      publicData?.academicParams?.maxConcurrentSupervisedStudents ?? 0,
  });
  const [financeHistory, setFinanceHistory] = useState<FinancialHistoryEntry[]>([]);

  // Academic Programs State
  const [programSearch, setProgramSearch] = useState('');
  const [programDeptFilter, setProgramDeptFilter] = useState('');
  const [programTrackFilter, setProgramTrackFilter] = useState<'ALL' | DegreeTrack>('ALL');
  const [createProgramModalOpen, setCreateProgramModalOpen] = useState(false);
  const [programLimitsTouched, setProgramLimitsTouched] = useState(false);
  const [newProgram, setNewProgram] = useState({
    departmentId: '',
    code: '',
    nameAr: '',
    nameEn: '',
    degreeTrack: DegreeTrack.HIGH_DIPLOMA_MASTERS,
    requiredCredits: 24,
    minCoursePassGrade: publicData?.academicParams?.minCoursePassGrade ?? 65,
    minGraduationGpa: publicData?.academicParams?.minGraduationGpa ?? 70,
    minDurationMonths: 18,
    maxDurationMonths: 36,
    maxExtensionMonths: 12,
    maxSuspensionTerms: publicData?.academicParams?.maxSuspensionTerms ?? 2,
    maxRetakeCreditsCap: publicData?.academicParams?.maxRetakeCreditsCap ?? 9,
  });
  const [creatingProgram, setCreatingProgram] = useState(false);
  const [editingProgram, setEditingProgram] = useState<AcademicProgramRecord | null>(null);
  const [studyPlanProgram, setStudyPlanProgram] = useState<AcademicProgramRecord | null>(null);
  const [savingProgram, setSavingProgram] = useState(false);
  const [confirmDeleteProgram, setConfirmDeleteProgram] = useState(false);
  const [deletingProgram, setDeletingProgram] = useState(false);

  // Courses Catalog State
  const [courseSearch, setCourseSearch] = useState('');
  const [courseDeptFilter, setCourseDeptFilter] = useState('');
  const [courseTypeFilter, setCourseTypeFilter] = useState<'ALL' | 'CORE' | 'REMEDIAL'>('ALL');
  const [showArchivedCourses, setShowArchivedCourses] = useState(false);
  const [togglingArchiveCourseId, setTogglingArchiveCourseId] = useState<string | null>(null);
  const [createCourseModalOpen, setCreateCourseModalOpen] = useState(false);
  const [prereqSearchQuery, setPrereqSearchQuery] = useState('');
  const [newCourse, setNewCourse] = useState({
    departmentId: '',
    code: '',
    titleAr: '',
    titleEn: '',
    credits: 3,
    isRemedial: false,
    instructorUserId: '',
    prerequisiteIds: [] as string[],
  });
  const [creatingCourse, setCreatingCourse] = useState(false);
  const [editingCourse, setEditingCourse] = useState<CourseRecord | null>(null);
  const [editingPrereqIds, setEditingPrereqIds] = useState<string[]>([]);
  const [editingOriginalInstructorId, setEditingOriginalInstructorId] = useState<string | null>(null);
  const [savingCourse, setSavingCourse] = useState(false);
  const [creditLoadOverview, setCreditLoadOverview] = useState<CourseCreditLoadOverview | null>(null);
  const [inlineCreditDrafts, setInlineCreditDrafts] = useState<Record<string, number>>({});
  const [savingInlineCourseId, setSavingInlineCourseId] = useState<string | null>(null);
  const [confirmDeleteCourse, setConfirmDeleteCourse] = useState(false);
  const [deletingCourse, setDeletingCourse] = useState(false);

  // Weekly Course Timetable State
  const [courseSchedules, setCourseSchedules] = useState<CourseScheduleItem[]>([]);
  const [campusRooms, setCampusRooms] = useState<CampusRoomRecord[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [scheduleTermFilter, setScheduleTermFilter] = useState('');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [deletingScheduleId, setDeletingScheduleId] = useState<string | null>(null);
  const [newSchedule, setNewSchedule] = useState({
    courseId: '',
    termCode: '',
    sectionCode: 'SEC-A',
    dayOfWeek: 'SAT' as ScheduleDayOfWeek,
    startTime: '09:00',
    endTime: '11:00',
    roomId: '',
    roomLabel: '',
    notes: '',
  });

  // Credit Transfer Equivalency State
  const [transferWorkspace, setTransferWorkspace] =
    useState<TransferEquivalencyWorkspaceResponse | null>(null);
  const [transferSearch, setTransferSearch] = useState('');
  const [transferStatusFilter, setTransferStatusFilter] = useState<'ALL' | TransferEquivalencyStatus>('ALL');
  const [transferStudentFilter, setTransferStudentFilter] = useState('');
  const [createTransferModalOpen, setCreateTransferModalOpen] = useState(false);
  const [creatingTransfer, setCreatingTransfer] = useState(false);
  const [newTransfer, setNewTransfer] = useState({
    studentId: '',
    sourceInstitutionAr: '',
    sourceInstitutionEn: '',
    sourceCountry: 'Libya',
    sourceProgram: '',
    sourceCourseCode: '',
    sourceCourseTitleAr: '',
    sourceCourseTitleEn: '',
    sourceCredits: 3,
    sourceGrade: 80,
    sourceCompletionYear: '2024',
    equivalentCourseId: '',
    creditedHours: 3,
    syllabusMatchPct: 85,
    committeeNotes: '',
  });
  const [selectedTransfer, setSelectedTransfer] = useState<CreditTransferEquivalencyRecord | null>(null);
  const [evalDecreeRef, setEvalDecreeRef] = useState('');
  const [evalReason, setEvalReason] = useState('');
  const [evalCommitteeNotes, setEvalCommitteeNotes] = useState('');
  const [evaluatingTransfer, setEvaluatingTransfer] = useState(false);

  // Financial Clearance & Fee Management State
  const [holdModalStudent, setHoldModalStudent] = useState<StudentRecord | null>(null);
  const [holdNextState, setHoldNextState] = useState<boolean>(true);
  const [holdDecreeRef, setHoldDecreeRef] = useState('');
  const [holdReason, setHoldReason] = useState('');
  const [savingHold, setSavingHold] = useState(false);
  const [tuitionWorkspace, setTuitionWorkspace] = useState<TuitionWorkspaceResponse | null>(null);

  useEffect(() => {
    setSubTab((current) => {
      if (initialSubTab && allowedSubTabs.includes(initialSubTab)) return initialSubTab;
      if (!allowedSubTabs.includes(current)) return computeDefaultTab();
      return current;
    });
  }, [allowedSubTabs, computeDefaultTab, initialSubTab]);

  useEffect(() => {
    const p = publicData?.academicParams;
    if (!p || programLimitsTouched) return;
    setNewProgram((prev) => ({
      ...prev,
      minCoursePassGrade: p.minCoursePassGrade,
      minGraduationGpa: p.minGraduationGpa,
      maxSuspensionTerms: p.maxSuspensionTerms,
      maxRetakeCreditsCap: p.maxRetakeCreditsCap,
    }));
  }, [programLimitsTouched, publicData?.academicParams]);

  const loadConsoleData = useCallback(async () => {
    if (!actor) return;
    const [
      lookupRes,
      programsRes,
      coursesRes,
      finRes,
      creditLoadRes,
      transferRes,
      schedRes,
      examRes,
      termsRes,
      tuitionRes,
    ] = await Promise.all([
      apiFetch<{
        limits?: {
          maxCoursesPerLecturer: number;
          maxConcurrentSupervisedStudents: number;
        };
        departments: DepartmentLookup[];
        instructors: InstructorLookup[];
      }>('/api/v1/grad-studies/catalog-lookups'),
      apiFetch<{ programs: AcademicProgramRecord[] }>('/api/v1/grad-studies/programs'),
      apiFetch<{ courses: CourseRecord[] }>(
        showArchivedCourses
          ? '/api/v1/grad-studies/courses?includeArchived=true'
          : '/api/v1/grad-studies/courses'
      ),
      apiFetch<{ history: FinancialHistoryEntry[] }>(
        '/api/v1/grad-studies/financial-clearance/history'
      ),
      apiFetch<CourseCreditLoadOverview>('/api/v1/grad-studies/courses/credit-load-overview'),
      apiFetch<TransferEquivalencyWorkspaceResponse>('/api/v1/grad-studies/transfer-equivalencies'),
      apiFetch<{ schedules: CourseScheduleItem[] }>('/api/v1/grad-studies/course-schedules'),
      apiFetch<ExamDefenseWorkspaceResponse>('/api/v1/grad-studies/exam-schedules'),
      apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
      apiFetch<TuitionWorkspaceResponse>('/api/v1/grad-studies/finance/tuition'),
    ]);

    if (lookupRes.ok) {
      setDepartments(lookupRes.data.departments);
      setInstructors(lookupRes.data.instructors);
      if (lookupRes.data.limits) {
        setWorkloadLimits(lookupRes.data.limits);
      }
      if (lookupRes.data.departments.length) {
        const firstDeptId = lookupRes.data.departments[0].id;
        setNewCourse((prev) => (prev.departmentId ? prev : { ...prev, departmentId: firstDeptId }));
        setNewProgram((prev) => (prev.departmentId ? prev : { ...prev, departmentId: firstDeptId }));
      }
    }
    if (programsRes.ok) {
      setPrograms(programsRes.data.programs);
    }
    if (coursesRes.ok) {
      setCourses(coursesRes.data.courses);
      const activeOnly = coursesRes.data.courses.filter((c) => !c.isArchived);
      const drafts: Record<string, number> = {};
      for (const c of coursesRes.data.courses) {
        drafts[c.id] = c.credits;
      }
      setInlineCreditDrafts(drafts);
      if (activeOnly.length) {
        const firstCrsId = activeOnly[0].id;
        setNewSchedule((prev) => (prev.courseId ? prev : { ...prev, courseId: firstCrsId }));
      }
      const firstCore = activeOnly.find((c) => !c.isRemedial);
      if (firstCore) {
        setNewTransfer((prev) =>
          prev.equivalentCourseId
            ? prev
            : {
                ...prev,
                equivalentCourseId: firstCore.id,
                creditedHours: Math.min(prev.sourceCredits, firstCore.credits),
              }
        );
      }
    }
    if (finRes.ok) {
      setFinanceHistory(finRes.data.history);
    }
    if (creditLoadRes.ok) {
      setCreditLoadOverview(creditLoadRes.data);
    }
    if (transferRes.ok) {
      setTransferWorkspace(transferRes.data);
    }
    if (schedRes.ok) {
      setCourseSchedules(schedRes.data.schedules ?? []);
    }
    if (examRes.ok) {
      setCampusRooms((examRes.data.rooms ?? []).filter((rm) => rm.isActive));
    }
    if (termsRes.ok) {
      const termList = termsRes.data.terms ?? [];
      setGovernedTerms(termList);
      const defaultTerm =
        termsRes.data.currentTerm?.labelAr ||
        termList.find((tm) => tm.status !== 'ARCHIVED')?.labelAr ||
        '';
      if (defaultTerm) {
        setNewSchedule((prev) => (prev.termCode ? prev : { ...prev, termCode: defaultTerm }));
      }
    }
    if (tuitionRes.ok) {
      setTuitionWorkspace(tuitionRes.data);
    }
  }, [actor, apiFetch, showArchivedCourses]);

  useEffect(() => {
    loadConsoleData();
  }, [loadConsoleData]);

  const departmentOptions: SearchableOption[] = useMemo(
    () =>
      departments.map((d) => ({
        value: d.id,
        code: d.code,
        label: isAr ? d.nameAr : d.nameEn,
        sublabel: isAr ? d.collegeNameAr : d.collegeNameEn,
        keywords: `${d.code} ${d.nameAr} ${d.nameEn} ${d.collegeNameAr} ${d.collegeNameEn}`,
      })),
    [departments, isAr]
  );

  const departmentFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل الأقسام العلمية' : 'All Departments' },
      ...departmentOptions,
    ],
    [departmentOptions, isAr]
  );

  const instructorOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? '— بدون تحديد أستاذ —' : '— Unassigned —' },
      ...instructors.map((inst) => {
        const rank = isAr ? inst.academicRankAr : inst.academicRankEn;
        const maxCourses = inst.maxCoursesPerLecturer ?? workloadLimits.maxCoursesPerLecturer;
        const maxSupervision =
          inst.maxConcurrentSupervisedStudents ?? workloadLimits.maxConcurrentSupervisedStudents;
        const coursesCount = inst.taughtCoursesCount ?? 0;
        const adminEquiv = inst.adminCourseEquivalentLoad ?? 0;
        const effLoad = inst.effectiveTeachingLoad ?? Number((coursesCount + adminEquiv).toFixed(2));
        const activeSup = inst.activeSupervisedCount ?? 0;
        const atCourseCap = effLoad + 1 > maxCourses;

        const statsParts: string[] = [
          isAr
            ? `مقررات: ${coursesCount}${adminEquiv > 0 ? `+${adminEquiv} إداري` : ''}/${maxCourses}${atCourseCap ? ' (مكتمل النصاب)' : ''}`
            : `Courses: ${coursesCount}${adminEquiv > 0 ? `+${adminEquiv} adm` : ''}/${maxCourses}${atCourseCap ? ' (At Cap)' : ''}`,
          isAr ? `إشراف نشط: ${activeSup}/${maxSupervision}` : `Active Sup: ${activeSup}/${maxSupervision}`,
        ];
        if (inst.mastersThesesCount) {
          statsParts.push(
            isAr ? `${inst.mastersThesesCount} ماجستير` : `${inst.mastersThesesCount} M.Sc.`
          );
        }
        if (inst.doctorateThesesCount) {
          statsParts.push(
            isAr ? `${inst.doctorateThesesCount} دكتوراه` : `${inst.doctorateThesesCount} Ph.D.`
          );
        }
        return {
          value: inst.id,
          label: isAr ? inst.fullNameAr : inst.fullNameEn,
          sublabel: `${rank} · ${statsParts.join(' · ')}`,
          keywords: `${inst.fullNameAr} ${inst.fullNameEn} ${inst.academicRankAr} ${inst.academicRankEn} ${statsParts.join(' ')}`,
        };
      }),
    ],
    [instructors, isAr, workloadLimits.maxConcurrentSupervisedStudents, workloadLimits.maxCoursesPerLecturer]
  );

  const selectedNewInstructor = instructors.find((i) => i.id === newCourse.instructorUserId);
  const newInstructorEffLoad = selectedNewInstructor
    ? (selectedNewInstructor.effectiveTeachingLoad ??
        (selectedNewInstructor.taughtCoursesCount ?? 0) +
          (selectedNewInstructor.adminCourseEquivalentLoad ?? 0))
    : 0;
  const newInstructorAtCap = Boolean(
    selectedNewInstructor &&
      newInstructorEffLoad + 1 >
        (selectedNewInstructor.maxCoursesPerLecturer ?? workloadLimits.maxCoursesPerLecturer)
  );

  const selectedEditInstructor = editingCourse?.instructorUserId
    ? instructors.find((i) => i.id === editingCourse.instructorUserId)
    : undefined;
  const editInstructorChanged =
    Boolean(editingCourse?.instructorUserId) &&
    editingCourse?.instructorUserId !== editingOriginalInstructorId;
  const editInstructorEffLoad = selectedEditInstructor
    ? (selectedEditInstructor.effectiveTeachingLoad ??
        (selectedEditInstructor.taughtCoursesCount ?? 0) +
          (selectedEditInstructor.adminCourseEquivalentLoad ?? 0))
    : 0;
  const editInstructorAtCap = Boolean(
    editInstructorChanged &&
      selectedEditInstructor &&
      editInstructorEffLoad + 1 >
        (selectedEditInstructor.maxCoursesPerLecturer ?? workloadLimits.maxCoursesPerLecturer)
  );

  const filteredPrograms = useMemo(() => {
    const q = programSearch.trim().toLowerCase();
    return programs.filter((p) => {
      if (programDeptFilter && p.departmentId !== programDeptFilter) return false;
      if (programTrackFilter !== 'ALL' && p.degreeTrack !== programTrackFilter) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q) ||
        p.departmentNameAr.toLowerCase().includes(q) ||
        p.departmentNameEn.toLowerCase().includes(q) ||
        p.collegeNameAr.toLowerCase().includes(q) ||
        p.collegeNameEn.toLowerCase().includes(q)
      );
    });
  }, [programDeptFilter, programSearch, programTrackFilter, programs]);

  const degreeTrackOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: DegreeTrack.HIGH_DIPLOMA_MASTERS,
        label: isAr
          ? DEGREE_TRACK_LABELS[DegreeTrack.HIGH_DIPLOMA_MASTERS].ar
          : DEGREE_TRACK_LABELS[DegreeTrack.HIGH_DIPLOMA_MASTERS].en,
      },
      {
        value: DegreeTrack.DOCTORATE,
        label: isAr
          ? DEGREE_TRACK_LABELS[DegreeTrack.DOCTORATE].ar
          : DEGREE_TRACK_LABELS[DegreeTrack.DOCTORATE].en,
      },
    ],
    [isAr]
  );

  const filteredCourses = useMemo(() => {
    const q = courseSearch.trim().toLowerCase();
    return courses.filter((c) => {
      if (courseDeptFilter && c.departmentId !== courseDeptFilter) return false;
      if (courseTypeFilter === 'CORE' && c.isRemedial) return false;
      if (courseTypeFilter === 'REMEDIAL' && !c.isRemedial) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.titleAr.toLowerCase().includes(q) ||
        c.titleEn.toLowerCase().includes(q) ||
        (c.instructorNameAr || '').toLowerCase().includes(q) ||
        (c.instructorNameEn || '').toLowerCase().includes(q)
      );
    });
  }, [courseDeptFilter, courseSearch, courseTypeFilter, courses]);

  const transferStudentOptions: SearchableOption[] = useMemo(
    () =>
      students.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: `${isAr ? s.programNameAr : s.programNameEn} (${s.earnedCredits}/${s.requiredCredits} ${isAr ? 'و' : 'cr'})`,
        keywords: `${s.registrationNo} ${s.fullNameAr} ${s.fullNameEn} ${s.nationalId}`,
      })),
    [isAr, students]
  );

  const activeCourses = useMemo(() => courses.filter((c) => !c.isArchived), [courses]);

  const coreCourseOptions = useMemo(
    () => activeCourses.filter((c) => !c.isRemedial),
    [activeCourses]
  );

  const filteredTransfers = useMemo(() => {
    const items = transferWorkspace?.equivalencies ?? [];
    const q = transferSearch.trim().toLowerCase();
    return items.filter((item) => {
      if (transferStatusFilter !== 'ALL' && item.status !== transferStatusFilter) return false;
      if (transferStudentFilter && item.studentId !== transferStudentFilter) return false;
      if (!q) return true;
      return (
        item.registrationNo.toLowerCase().includes(q) ||
        item.studentNameAr.toLowerCase().includes(q) ||
        item.studentNameEn.toLowerCase().includes(q) ||
        item.sourceInstitutionAr.toLowerCase().includes(q) ||
        item.sourceInstitutionEn.toLowerCase().includes(q) ||
        item.sourceCourseCode.toLowerCase().includes(q) ||
        item.sourceCourseTitleAr.toLowerCase().includes(q) ||
        item.sourceCourseTitleEn.toLowerCase().includes(q) ||
        item.equivalentCourseCode.toLowerCase().includes(q) ||
        item.equivalentCourseTitleAr.toLowerCase().includes(q) ||
        (item.decreeRef || '').toLowerCase().includes(q)
      );
    });
  }, [transferSearch, transferStatusFilter, transferStudentFilter, transferWorkspace]);

  if (!actor) return null;

  const validateProgramFields = (p: {
    minDurationMonths: number;
    maxDurationMonths: number;
    requiredCredits: number;
    maxRetakeCreditsCap: number;
    minCoursePassGrade: number;
    minGraduationGpa: number;
  }): string | null => {
    if (p.minDurationMonths > p.maxDurationMonths) {
      return isAr
        ? 'الحد الأدنى لمدة الدراسة (بالأشهر) لا يجوز أن يتجاوز الحد الأقصى لمدة الدراسة.'
        : 'Minimum study duration cannot exceed maximum study duration.';
    }
    if (p.maxRetakeCreditsCap > p.requiredCredits) {
      return isAr
        ? 'سقف وحدات الإعادة لا يجوز أن يتجاوز إجمالي الوحدات المطلوبة للدرجة.'
        : 'Max retake credits cap cannot exceed program required credits.';
    }
    if (p.minCoursePassGrade > p.minGraduationGpa) {
      return isAr
        ? 'الحد الأدنى لمعدل التخرج لا يجوز أن يقل عن حد النجاح في المقرر.'
        : 'Minimum graduation GPA cannot be lower than minimum course pass grade.';
    }
    return null;
  };

  const newProgramValidationError = validateProgramFields(newProgram);
  const editProgramValidationError = editingProgram ? validateProgramFields(editingProgram) : null;

  const programManagePermission =
    actor.activeRole === RoleCode.SYSTEM_ADMIN ? 'SYSTEM_ADMIN_MANAGE' : 'COURSE_CATALOG_MANAGE';
  const programManageRoles: RoleCode[] = [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
  ];

  const handleNewProgramTrackChange = (track: DegreeTrack) => {
    const isPhd = track === DegreeTrack.DOCTORATE;
    const p = publicData?.academicParams;
    setNewProgram((prev) => ({
      ...prev,
      degreeTrack: track,
      ...(programLimitsTouched
        ? {}
        : {
            requiredCredits: isPhd ? 18 : 24,
            minDurationMonths: isPhd ? 24 : 18,
            maxDurationMonths: isPhd ? 48 : 36,
            maxExtensionMonths: 12,
            maxSuspensionTerms: p?.maxSuspensionTerms ?? 2,
            maxRetakeCreditsCap: p?.maxRetakeCreditsCap ?? 9,
            minCoursePassGrade: p?.minCoursePassGrade ?? 65,
            minGraduationGpa: p?.minGraduationGpa ?? 70,
          }),
    }));
  };

  const applyDecree501ProgramDefaults = (target: 'new' | 'edit') => {
    const track =
      target === 'new'
        ? newProgram.degreeTrack
        : editingProgram?.degreeTrack || DegreeTrack.HIGH_DIPLOMA_MASTERS;
    const isPhd = track === DegreeTrack.DOCTORATE;
    const p = publicData?.academicParams;
    const defaults = {
      requiredCredits: isPhd ? 18 : 24,
      minDurationMonths: isPhd ? 24 : 18,
      maxDurationMonths: isPhd ? 48 : 36,
      maxExtensionMonths: 12,
      maxSuspensionTerms: p?.maxSuspensionTerms ?? 2,
      maxRetakeCreditsCap: p?.maxRetakeCreditsCap ?? 9,
      minCoursePassGrade: p?.minCoursePassGrade ?? 65,
      minGraduationGpa: p?.minGraduationGpa ?? 70,
    };
    if (target === 'new') {
      setProgramLimitsTouched(false);
      setNewProgram((prev) => ({ ...prev, ...defaults }));
    } else {
      setEditingProgram((prev) => (prev ? { ...prev, ...defaults } : null));
    }
  };

  const handleCreateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newProgramValidationError) {
      setFeedback({ type: 'err', text: newProgramValidationError });
      return;
    }
    setFeedback(null);
    setCreatingProgram(true);
    try {
      const res = await apiFetch<{ program: AcademicProgramRecord }>('/api/v1/grad-studies/programs', {
        method: 'POST',
        body: JSON.stringify(newProgram),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create academic program' });
        return;
      }
      setProgramLimitsTouched(false);
      const p = publicData?.academicParams;
      setNewProgram((prev) => ({
        ...prev,
        code: '',
        nameAr: '',
        nameEn: '',
        degreeTrack: DegreeTrack.HIGH_DIPLOMA_MASTERS,
        requiredCredits: 24,
        minCoursePassGrade: p?.minCoursePassGrade ?? 65,
        minGraduationGpa: p?.minGraduationGpa ?? 70,
        minDurationMonths: 18,
        maxDurationMonths: 36,
        maxExtensionMonths: 12,
        maxSuspensionTerms: p?.maxSuspensionTerms ?? 2,
        maxRetakeCreditsCap: p?.maxRetakeCreditsCap ?? 9,
      }));
      setCreateProgramModalOpen(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تمت إضافة البرنامج الأكاديمي (${res.data.program.code}) وضبط ضوابط المدة والوحدات بنجاح.`
          : `Academic program (${res.data.program.code}) created with duration and credit limits.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setCreatingProgram(false);
    }
  };

  const handleUpdateProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingProgram) return;
    if (editProgramValidationError) {
      setFeedback({ type: 'err', text: editProgramValidationError });
      return;
    }
    setFeedback(null);
    setSavingProgram(true);
    try {
      const res = await apiFetch<{ program: AcademicProgramRecord }>(
        `/api/v1/grad-studies/programs/${encodeURIComponent(editingProgram.id)}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            departmentId: editingProgram.departmentId,
            code: editingProgram.code,
            nameAr: editingProgram.nameAr,
            nameEn: editingProgram.nameEn,
            degreeTrack: editingProgram.degreeTrack,
            requiredCredits: editingProgram.requiredCredits,
            minCoursePassGrade: editingProgram.minCoursePassGrade,
            minGraduationGpa: editingProgram.minGraduationGpa,
            minDurationMonths: editingProgram.minDurationMonths,
            maxDurationMonths: editingProgram.maxDurationMonths,
            maxExtensionMonths: editingProgram.maxExtensionMonths,
            maxSuspensionTerms: editingProgram.maxSuspensionTerms,
            maxRetakeCreditsCap: editingProgram.maxRetakeCreditsCap,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update academic program' });
        return;
      }
      const code = res.data.program.code;
      setEditingProgram(null);
      setConfirmDeleteProgram(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم حفظ تحديثات البرنامج الأكاديمي (${code}) ومدد الدراسة وحدود الوحدات.`
          : `Academic program (${code}) degree, duration, and credit limits updated.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setSavingProgram(false);
    }
  };

  const handleDeleteProgram = async () => {
    if (!editingProgram) return;
    setFeedback(null);
    setDeletingProgram(true);
    try {
      const res = await apiFetch<{ deleted: boolean }>(
        `/api/v1/grad-studies/programs/${encodeURIComponent(editingProgram.id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Cannot delete linked program' });
        setConfirmDeleteProgram(false);
        return;
      }
      const code = editingProgram.code;
      setEditingProgram(null);
      setConfirmDeleteProgram(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم حذف البرنامج الأكاديمي (${code}) من الدليل.`
          : `Academic program (${code}) deleted.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setDeletingProgram(false);
    }
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreatingCourse(true);
    try {
      const res = await apiFetch<{ id: string; code: string }>('/api/v1/grad-studies/courses', {
        method: 'POST',
        body: JSON.stringify({
          ...newCourse,
          instructorUserId: newCourse.instructorUserId || null,
          prerequisiteIds: newCourse.prerequisiteIds,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create course' });
        return;
      }
      setNewCourse((prev) => ({
        ...prev,
        code: '',
        titleAr: '',
        titleEn: '',
        credits: 3,
        isRemedial: false,
        instructorUserId: '',
        prerequisiteIds: [],
      }));
      setPrereqSearchQuery('');
      setCreateCourseModalOpen(false);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تمت إضافة المقرر (${res.data.code}) وتعيين صلاحية أستاذ المادة والمتطلبات السابقة بنجاح.`
          : `Course (${res.data.code}) created with instructor scope and prerequisites synced.`,
      });
      await loadConsoleData();
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleUpdateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCourse) return;
    setFeedback(null);
    setSavingCourse(true);
    try {
      const res = await apiFetch<{ overloadedAlertsCount?: number }>(
        `/api/v1/grad-studies/courses/${editingCourse.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            titleAr: editingCourse.titleAr,
            titleEn: editingCourse.titleEn,
            credits: editingCourse.credits,
            isRemedial: editingCourse.isRemedial,
            instructorUserId: editingCourse.instructorUserId || null,
            prerequisiteIds: editingPrereqIds,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update course' });
        return;
      }
      const code = editingCourse.code;
      const alertsCount = res.data.overloadedAlertsCount ?? 0;
      setEditingCourse(null);
      setEditingPrereqIds([]);
      setPrereqSearchQuery('');
      setFeedback({
        type: 'ok',
        text:
          alertsCount > 0
            ? isAr
              ? `تم تحديث المقرر (${code}) وإعادة احتساب العبء الدراسي — تم تنبيه (${alertsCount}) طالب لتجاوز الحد الأقصى.`
              : `Course (${code}) updated & academic loads recalculated (${alertsCount} student overload alerts dispatched).`
            : isAr
              ? `تم تحديث بيانات المقرر (${code}) وصلاحية أستاذ المادة والمتطلبات السابقة.`
              : `Course (${code}), instructor assignment, and prerequisites updated.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setSavingCourse(false);
    }
  };

  const handleSaveInlineCourseCredits = async (courseId: string, credits: number) => {
    setFeedback(null);
    setSavingInlineCourseId(courseId);
    try {
      const res = await apiFetch<{
        code: string;
        credits: number;
        overloadedAlertsCount: number;
      }>(`/api/v1/grad-studies/courses/${courseId}/credits`, {
        method: 'PATCH',
        body: JSON.stringify({ credits }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update course credits' });
        return;
      }
      const alertsCount = res.data.overloadedAlertsCount ?? 0;
      setFeedback({
        type: 'ok',
        text:
          alertsCount > 0
            ? isAr
              ? `تم تعديل وحدات (${res.data.code}) إلى (${res.data.credits}) وإرسال (${alertsCount}) تنبيه عبء أكاديمي زائد.`
              : `Updated ${res.data.code} to ${res.data.credits} credits; ${alertsCount} overload alerts triggered.`
            : isAr
              ? `تم تحديث الساعات المعتمدة للمقرر (${res.data.code}) إلى ${res.data.credits} وحدات.`
              : `Updated ${res.data.code} credits to ${res.data.credits}.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setSavingInlineCourseId(null);
    }
  };

  const handleToggleArchiveCourse = async (course: CourseRecord) => {
    const nextArchived = !course.isArchived;
    setFeedback(null);
    setTogglingArchiveCourseId(course.id);
    try {
      const res = await apiFetch<{ id: string; code: string; isArchived: boolean }>(
        `/api/v1/grad-studies/courses/${encodeURIComponent(course.id)}/archive`,
        {
          method: 'PATCH',
          body: JSON.stringify({ isArchived: nextArchived }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text:
            res.errorMessage ||
            (nextArchived
              ? isAr
                ? 'تعذر أرشفة المقرر.'
                : 'Cannot archive course.'
              : isAr
                ? 'تعذر استعادة المقرر.'
                : 'Cannot restore course.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: nextArchived
          ? isAr
            ? `تمت أرشفة المقرر (${course.code}) وإخفاؤه من قوائم الاختيار النشطة.`
            : `Course (${course.code}) archived and hidden from active pickers.`
          : isAr
            ? `تمت استعادة المقرر (${course.code}) إلى الدليل النشط.`
            : `Course (${course.code}) restored to the active catalog.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setTogglingArchiveCourseId(null);
    }
  };

  const handleDeleteCourse = async () => {
    if (!editingCourse || deletingCourse) return;
    setFeedback(null);
    setDeletingCourse(true);
    try {
      const res = await apiFetch<{ deleted: boolean }>(
        `/api/v1/grad-studies/courses/${encodeURIComponent(editingCourse.id)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر حذف المقرر.' : 'Cannot delete course.'),
        });
        setConfirmDeleteCourse(false);
        return;
      }
      const deletedCode = editingCourse.code;
      setEditingCourse(null);
      setConfirmDeleteCourse(false);
      setEditingPrereqIds([]);
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم حذف المقرر (${deletedCode}) من الدليل الدراسي بنجاح.`
          : `Course (${deletedCode}) deleted from catalog.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setDeletingCourse(false);
    }
  };

  const handleCreateCourseSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSchedule.courseId || savingSchedule) return;
    setFeedback(null);
    setSavingSchedule(true);
    try {
      const res = await apiFetch<{ id: string }>('/api/v1/grad-studies/course-schedules', {
        method: 'POST',
        body: JSON.stringify({
          courseId: newSchedule.courseId,
          termCode: newSchedule.termCode || publicData?.activeTerm?.labelAr || '',
          sectionCode: newSchedule.sectionCode.trim() || 'SEC-A',
          dayOfWeek: newSchedule.dayOfWeek,
          startTime: newSchedule.startTime,
          endTime: newSchedule.endTime,
          roomId: newSchedule.roomId || null,
          roomLabel: newSchedule.roomId ? null : newSchedule.roomLabel.trim() || null,
          notes: newSchedule.notes.trim() || null,
        }),
      });
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر حفظ الحصة الزمنية.' : 'Failed to schedule slot.'),
        });
        return;
      }
      setNewSchedule((s) => ({ ...s, notes: '', roomLabel: '' }));
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تمت إضافة الموعد إلى الجدول الدراسي الأسبوعي بنجاح بدون تعارض.'
          : 'Weekly course slot scheduled with zero conflicts.',
      });
      await loadConsoleData();
    } finally {
      setSavingSchedule(false);
    }
  };

  const handleDeleteCourseSchedule = async (scheduleId: string) => {
    if (deletingScheduleId) return;
    setFeedback(null);
    setDeletingScheduleId(scheduleId);
    try {
      const res = await apiFetch<{ deleted: boolean }>(
        `/api/v1/grad-studies/course-schedules/${encodeURIComponent(scheduleId)}`,
        { method: 'DELETE' }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر حذف الموعد.' : 'Failed to delete schedule slot.'),
        });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr ? 'تم حذف الموعد من الجدول الأسبوعي.' : 'Schedule slot removed.',
      });
      await loadConsoleData();
    } finally {
      setDeletingScheduleId(null);
    }
  };

  const handleCreateTransferRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setCreatingTransfer(true);
    try {
      const res = await apiFetch<{ record: CreditTransferEquivalencyRecord }>(
        '/api/v1/grad-studies/transfer-equivalencies',
        {
          method: 'POST',
          body: JSON.stringify(newTransfer),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create transfer request' });
        return;
      }
      setCreateTransferModalOpen(false);
      setNewTransfer((prev) => ({
        ...prev,
        sourceInstitutionAr: '',
        sourceInstitutionEn: '',
        sourceProgram: '',
        sourceCourseCode: '',
        sourceCourseTitleAr: '',
        sourceCourseTitleEn: '',
        committeeNotes: '',
      }));
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تسجيل طلب معادلة المقرر (${res.data.record.sourceCourseCode} ← ${res.data.record.equivalentCourseCode}) وإحالته للمسار العلمي.`
          : `Transfer equivalency request (${res.data.record.sourceCourseCode} → ${res.data.record.equivalentCourseCode}) recorded.`,
      });
      await loadConsoleData();
    } finally {
      setCreatingTransfer(false);
    }
  };

  const handleEvaluateTransfer = async (
    action: 'MARK_UNDER_REVIEW' | 'APPROVE' | 'REJECT' | 'REVOKE'
  ) => {
    if (!selectedTransfer) return;
    setFeedback(null);
    setEvaluatingTransfer(true);
    try {
      const res = await apiFetch<{
        record: CreditTransferEquivalencyRecord;
        updatedEarnedCredits: number;
      }>(`/api/v1/grad-studies/transfer-equivalencies/${selectedTransfer.id}/evaluate`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          decreeRef: evalDecreeRef.trim() || undefined,
          reason: evalReason.trim() || undefined,
          committeeNotes: evalCommitteeNotes.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Evaluation action failed' });
        return;
      }
      setSelectedTransfer(res.data.record);
      setFeedback({
        type: 'ok',
        text:
          action === 'APPROVE'
            ? isAr
              ? `تم اعتماد معادلة (${res.data.record.equivalentCourseCode}) واحتساب ${res.data.record.creditedHours} وحدات (رصيد الطالب الآن: ${res.data.updatedEarnedCredits}).`
              : `Approved equivalency for ${res.data.record.equivalentCourseCode} (+${res.data.record.creditedHours} cr; earned: ${res.data.updatedEarnedCredits}).`
            : action === 'MARK_UNDER_REVIEW'
              ? isAr
                ? 'تمت إحالة الطلب إلى اللجنة العلمية بالقسم للمراجعة والتقييم.'
                : 'Request advanced to Department Scientific Committee review.'
              : isAr
                ? `تم تحديث حالة المعادلة إلى (${res.data.record.status}) وتوثيق القرار وإشعار الطالب.`
                : `Transfer equivalency status updated to ${res.data.record.status}.`,
      });
      await loadConsoleData();
      onDataChanged();
    } finally {
      setEvaluatingTransfer(false);
    }
  };

  const openFinancialHoldModal = (student: StudentRecord, nextHold: boolean) => {
    setFeedback(null);
    setHoldModalStudent(student);
    setHoldNextState(nextHold);
    setHoldDecreeRef('');
    setHoldReason(
      nextHold
        ? isAr
          ? 'مستحقات رسوم فصلية غير مسددة'
          : 'Outstanding semester tuition balance'
        : isAr
          ? 'تم سداد الرسوم وتقديم الإيصال المالي'
          : 'Tuition settled and verified receipt presented'
    );
  };

  const handleConfirmFinancialHold = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holdModalStudent || !holdDecreeRef.trim()) return;
    setSavingHold(true);
    setFeedback(null);
    try {
      const res = await apiFetch(
        `/api/v1/grad-studies/students/${holdModalStudent.id}/financial-hold`,
        {
          method: 'POST',
          body: JSON.stringify({
            financialHold: holdNextState,
            decreeRef: holdDecreeRef.trim(),
            reason: holdReason.trim() || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update financial hold' });
        return;
      }
      const regNo = holdModalStudent.registrationNo;
      setHoldModalStudent(null);
      setFeedback({
        type: 'ok',
        text: holdNextState
          ? isAr
            ? `تم فرض الحجز المالي على الطالب (${regNo}) وحجب عرض الدرجات والمعدل.`
            : `Financial hold imposed on (${regNo}); GPA & grades are now masked.`
          : isAr
            ? `تم رفع الحجز المالي عن الطالب (${regNo}) وإتاحة كشوف الدرجات والتسجيل.`
            : `Financial hold cleared for (${regNo}); transcript & enrollment restored.`,
      });
      onDataChanged();
      await loadConsoleData();
    } finally {
      setSavingHold(false);
    }
  };

  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  // Full Page: Academic Program Study Plan & Prerequisite Manager
  if (studyPlanProgram) {
    return (
      <ProgramStudyPlanManager
        program={studyPlanProgram}
        allPrograms={programs}
        onSelectProgram={(prog) => setStudyPlanProgram(prog)}
        onBack={() => setStudyPlanProgram(null)}
        onOpenProgramLimits={(prog) => {
          setStudyPlanProgram(null);
          setConfirmDeleteProgram(false);
          setEditingProgram({ ...prog });
        }}
        onDataChanged={() => {
          void loadConsoleData();
          onDataChanged();
        }}
      />
    );
  }

  // Full Page: Academic Program Editor (Degrees, Study Duration & Credit Limits)
  if (editingProgram) {
    const maxTotalCeilingMonths =
      editingProgram.maxDurationMonths + editingProgram.maxExtensionMonths;
    const canDeleteProgram =
      editingProgram.studentsCount === 0 && editingProgram.applicationsCount === 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => {
                setEditingProgram(null);
                setConfirmDeleteProgram(false);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى البرامج الأكاديمية' : 'Back to Academic Programs'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <GraduationCap aria-hidden="true" className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {isAr
                  ? `إدارة البرنامج الأكاديمي: ${editingProgram.code}`
                  : `Academic Program Configuration: ${editingProgram.code}`}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? editingProgram.departmentNameAr : editingProgram.departmentNameEn}
              {' · '}
              {isAr ? editingProgram.collegeNameAr : editingProgram.collegeNameEn}
              {' · '}
              <span className="font-mono tabular-nums">
                {editingProgram.studentsCount} {isAr ? 'طالب' : 'students'}
              </span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                const target = { ...editingProgram };
                setEditingProgram(null);
                setConfirmDeleteProgram(false);
                setStudyPlanProgram(target);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-brand/40 bg-emerald-50/70 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100/70 whitespace-nowrap shrink-0"
            >
              <Layers aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'إدارة الخطة الدراسية' : 'Manage Study Plan'}</span>
            </button>

            <button
              type="button"
              onClick={() => applyDecree501ProgramDefaults('edit')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <RotateCcw aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr ? 'تطبيق افتراضات القرار (501)' : 'Apply Decree 501 Defaults'}
              </span>
            </button>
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleUpdateProgram}
            className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-5 text-xs"
          >
            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                {isAr ? 'الهوية والدرجة العلمية' : 'Program Identity & Degree Track'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'القسم العلمي' : 'Academic Department'}
                  </label>
                  <SearchableSelect
                    value={editingProgram.departmentId}
                    onChange={(val) =>
                      setEditingProgram((p) => (p ? { ...p, departmentId: val } : null))
                    }
                    options={departmentOptions}
                    ariaLabel={isAr ? 'القسم العلمي' : 'Academic Department'}
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-code" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'رمز البرنامج' : 'Program Code'}
                  </label>
                  <input
                    id="edit-prog-code"
                    type="text"
                    required
                    dir="ltr"
                    value={editingProgram.code}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, code: e.target.value.toUpperCase() } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'الدرجة العلمية' : 'Degree Track'}
                  </label>
                  <SearchableSelect
                    value={editingProgram.degreeTrack}
                    onChange={(val) =>
                      setEditingProgram((p) =>
                        p ? { ...p, degreeTrack: val as DegreeTrack } : null
                      )
                    }
                    options={degreeTrackOptions}
                    ariaLabel={isAr ? 'الدرجة العلمية' : 'Degree Track'}
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'اسم البرنامج بالعربية' : 'Program Name (Arabic)'}
                  </label>
                  <input
                    id="edit-prog-name-ar"
                    type="text"
                    required
                    value={editingProgram.nameAr}
                    onChange={(e) =>
                      setEditingProgram((p) => (p ? { ...p, nameAr: e.target.value } : null))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-name-en" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'اسم البرنامج بالإنجليزية' : 'Program Name (English)'}
                  </label>
                  <input
                    id="edit-prog-name-en"
                    type="text"
                    required
                    dir="ltr"
                    value={editingProgram.nameEn}
                    onChange={(e) =>
                      setEditingProgram((p) => (p ? { ...p, nameEn: e.target.value } : null))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                {isAr ? 'مدة الدراسة وضوابط التمديد والإيقاف' : 'Study Duration, Extension & Suspension Limits'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label htmlFor="edit-prog-min-dur" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'الحد الأدنى (أشهر)' : 'Min Duration (mo)'}
                  </label>
                  <input
                    id="edit-prog-min-dur"
                    type="number"
                    min={6}
                    max={72}
                    required
                    value={editingProgram.minDurationMonths}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, minDurationMonths: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-max-dur" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'الحد الأقصى (أشهر)' : 'Max Duration (mo)'}
                  </label>
                  <input
                    id="edit-prog-max-dur"
                    type="number"
                    min={6}
                    max={120}
                    required
                    value={editingProgram.maxDurationMonths}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, maxDurationMonths: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-ext-dur" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'سقف التمديد (أشهر)' : 'Max Extension (mo)'}
                  </label>
                  <input
                    id="edit-prog-ext-dur"
                    type="number"
                    min={0}
                    max={36}
                    required
                    value={editingProgram.maxExtensionMonths}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, maxExtensionMonths: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-susp-terms" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'أقصى فصول إيقاف' : 'Max Susp. Terms'}
                  </label>
                  <input
                    id="edit-prog-susp-terms"
                    type="number"
                    min={0}
                    max={10}
                    required
                    value={editingProgram.maxSuspensionTerms}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, maxSuspensionTerms: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                {isAr ? 'حدود الوحدات الدراسية ومعايير النجاح' : 'Credit Limits & Academic Thresholds'}
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <div>
                  <label htmlFor="edit-prog-req-cr" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'الوحدات المطلوبة' : 'Required Credits'}
                  </label>
                  <input
                    id="edit-prog-req-cr"
                    type="number"
                    min={6}
                    max={90}
                    required
                    value={editingProgram.requiredCredits}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, requiredCredits: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-retake-cap" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'سقف وحدات الإعادة' : 'Retake Credits Cap'}
                  </label>
                  <input
                    id="edit-prog-retake-cap"
                    type="number"
                    min={0}
                    max={30}
                    required
                    value={editingProgram.maxRetakeCreditsCap}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, maxRetakeCreditsCap: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-pass-grade" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'حد نجاح المقرر (%)' : 'Min Course Pass %'}
                  </label>
                  <input
                    id="edit-prog-pass-grade"
                    type="number"
                    min={50}
                    max={100}
                    step="0.5"
                    required
                    value={editingProgram.minCoursePassGrade}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, minCoursePassGrade: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label htmlFor="edit-prog-grad-gpa" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                    {isAr ? 'معدل التخرج (%)' : 'Min Grad GPA %'}
                  </label>
                  <input
                    id="edit-prog-grad-gpa"
                    type="number"
                    min={50}
                    max={100}
                    step="0.5"
                    required
                    value={editingProgram.minGraduationGpa}
                    onChange={(e) =>
                      setEditingProgram((p) =>
                        p ? { ...p, minGraduationGpa: Number(e.target.value) } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                  />
                </div>
              </div>
            </div>

            {editProgramValidationError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
              >
                {editProgramValidationError}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-4">
              <div>
                {canDeleteProgram && !confirmDeleteProgram && (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteProgram(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'حذف البرنامج' : 'Delete Program'}</span>
                  </button>
                )}
                {canDeleteProgram && confirmDeleteProgram && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-red-800">
                      {isAr ? 'تأكيد الحذف النهائي؟' : 'Confirm deletion?'}
                    </span>
                    <button
                      type="button"
                      disabled={deletingProgram}
                      onClick={handleDeleteProgram}
                      className="rounded-lg bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                    >
                      {deletingProgram
                        ? isAr
                          ? 'جاري الحذف...'
                          : 'Deleting...'
                        : isAr
                          ? 'نعم، احذف'
                          : 'Yes, Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingProgram}
                      onClick={() => setConfirmDeleteProgram(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                    >
                      {isAr ? 'تراجع' : 'Keep'}
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingProgram(null);
                    setConfirmDeleteProgram(false);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingProgram || Boolean(editProgramValidationError)}
                  className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  <Save aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? 'حفظ التغييرات' : 'Save Program'}</span>
                </button>
              </div>
            </div>
          </form>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200 text-xs">
            <div className="p-5 space-y-1.5">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'ضوابط القرار (501) للدرجة العلمية' : 'Decree 501 Program Compliance'}
              </h3>
              <p className="text-slate-600 leading-relaxed">
                {editingProgram.degreeTrack === DegreeTrack.DOCTORATE
                  ? isAr
                    ? 'مسار الإجازة الدقيقة (الدكتوراه): يخضع الطالب للامتحان الشامل قبل تسجيل الأطروحة، وتمتد المدة النظامية القصوى مع التمديد الاستثنائي وفق قرارات مجلس الدراسات العليا.'
                    : 'Doctorate (Ph.D.) Track: Requires comprehensive examination clearance prior to thesis registration, with statutory duration and extension caps enforced.'
                  : isAr
                    ? 'مسار الإجازة العالية (الماجستير / الدبلوم العالي): تُحسب الوحدات المطلوبة والمعدل التراكمي للمقررات الأساسية مع سقف محدد لوحدات الإعادة.'
                    : "Master's / High Diploma Track: Required coursework credits count toward cumulative GPA subject to the retake credits cap and graduation threshold."}
              </p>
            </div>
            <div className="p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'الدرجة العلمية' : 'Degree Track'}</span>
                <span className="font-semibold text-slate-900">
                  {isAr
                    ? DEGREE_TRACK_LABELS[editingProgram.degreeTrack]?.ar
                    : DEGREE_TRACK_LABELS[editingProgram.degreeTrack]?.en}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'المدة النظامية للدراسة' : 'Standard Study Window'}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {editingProgram.minDurationMonths}–{editingProgram.maxDurationMonths}{' '}
                  {isAr ? 'شهر' : 'mo'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'السقف الأقصى مع التمديد' : 'Total Ceiling (incl. Extension)'}</span>
                <span className="font-mono tabular-nums font-semibold text-emerald-800">
                  {maxTotalCeilingMonths} {isAr ? 'شهر' : 'mo'}
                  {editingProgram.maxExtensionMonths > 0
                    ? ` (+${editingProgram.maxExtensionMonths})`
                    : ''}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'حدود الوحدات والإعادة' : 'Credits / Retake Cap'}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {editingProgram.requiredCredits} {isAr ? 'وحدة' : 'cr'} · {isAr ? 'إعادة ≤' : 'retake ≤'}{' '}
                  {editingProgram.maxRetakeCreditsCap}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'الطلبة المقيدون بالبرنامج' : 'Enrolled Students'}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {editingProgram.activeStudentsCount} {isAr ? 'نشط' : 'active'} /{' '}
                  {editingProgram.studentsCount} {isAr ? 'إجمالي' : 'total'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'مقررات القسم / طلبات القبول' : 'Dept. Courses / Applications'}</span>
                <span className="font-mono tabular-nums font-medium text-slate-800">
                  {editingProgram.coursesCount} {isAr ? 'مقرر' : 'courses'} ·{' '}
                  {editingProgram.applicationsCount} {isAr ? 'طلب' : 'apps'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Full Page: Course Curriculum & Instructor Assignment Editor
  if (editingCourse) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setEditingCourse(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى دليل المقررات' : 'Back to Course Catalog'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <BookOpen className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {isAr
                  ? `إدارة المقرر وتعيين الأستاذ: ${editingCourse.code}`
                  : `Course & Instructor Assignment: ${editingCourse.code}`}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? editingCourse.departmentNameAr : editingCourse.departmentNameEn}
              {' · '}
              <span className="font-mono tabular-nums">
                {editingCourse.enrolledCount} {isAr ? 'طالب مسجل' : 'enrolled'}
              </span>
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleUpdateCourse}
            className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-4 text-xs"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="edit-course-title-ar" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'اسم المقرر بالعربية' : 'Title (Arabic)'}
                </label>
                <input
                  id="edit-course-title-ar"
                  type="text"
                  required
                  value={editingCourse.titleAr}
                  onChange={(e) =>
                    setEditingCourse((c) => (c ? { ...c, titleAr: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
              <div>
                <label htmlFor="edit-course-title-en" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'اسم المقرر بالإنجليزية' : 'Title (English)'}
                </label>
                <input
                  id="edit-course-title-en"
                  type="text"
                  required
                  value={editingCourse.titleEn}
                  onChange={(e) =>
                    setEditingCourse((c) => (c ? { ...c, titleEn: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
              <div>
                <label htmlFor="edit-course-credits" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'الوحدات الدراسية' : 'Credits'}
                </label>
                <input
                  id="edit-course-credits"
                  type="number"
                  min={1}
                  max={6}
                  value={editingCourse.credits}
                  onChange={(e) =>
                    setEditingCourse((c) =>
                      c ? { ...c, credits: Number(e.target.value) } : null
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                />
              </div>
              <label className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2 text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editingCourse.isRemedial}
                  onChange={(e) =>
                    setEditingCourse((c) =>
                      c ? { ...c, isRemedial: e.target.checked } : null
                    )
                  }
                />
                <span>{isAr ? 'مقرر استدراكي (نجاح/رسوب)' : 'Remedial Course (Pass/Fail)'}</span>
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-700 mb-1.5">
                {isAr ? 'أستاذ المقرر المعين' : 'Assigned Course Instructor'}
              </label>
              <SearchableSelect
                value={editingCourse.instructorUserId || ''}
                onChange={(val) =>
                  setEditingCourse((c) =>
                    c ? { ...c, instructorUserId: val || null } : null
                  )
                }
                options={instructorOptions}
                clearable
                ariaLabel={isAr ? 'أستاذ المقرر المعين' : 'Assigned Course Instructor'}
              />
              <p className="mt-1.5 text-[11px] text-slate-600 font-mono tabular-nums">
                {isAr
                  ? `الحد اللائحي للمحاضر: حد أقصى ${workloadLimits.maxCoursesPerLecturer} مقرر دراسات عليا`
                  : `Graduate faculty policy cap: max ${workloadLimits.maxCoursesPerLecturer} courses per lecturer`}
              </p>
              {editInstructorAtCap && selectedEditInstructor && (
                <p role="alert" className="mt-1.5 text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                  {isAr
                    ? `هذا الأستاذ بلغ النصاب الأقصى بعد احتساب المهام الإدارية (${selectedEditInstructor.taughtCoursesCount ?? 0} مقررات + ${selectedEditInstructor.adminCourseEquivalentLoad ?? 0} إداري = ${editInstructorEffLoad}/${workloadLimits.maxCoursesPerLecturer}). اختر محاضراً آخر أو زد الحد من إعدادات النظام.`
                    : `This lecturer reached the effective workload cap (${selectedEditInstructor.taughtCoursesCount ?? 0} courses + ${selectedEditInstructor.adminCourseEquivalentLoad ?? 0} admin = ${editInstructorEffLoad}/${workloadLimits.maxCoursesPerLecturer}).`}
                </p>
              )}
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-700">
                  {isAr ? 'المتطلبات السابقة للمقرر' : 'Course Prerequisites'}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-600">
                  {editingPrereqIds.length} {isAr ? 'محدد' : 'selected'}
                </span>
              </div>
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-300 bg-slate-50/50">
                {courses
                  .filter(
                    (c) =>
                      c.id !== editingCourse.id &&
                      (!c.isArchived || editingPrereqIds.includes(c.id))
                  )
                  .map((cand) => {
                    const checked = editingPrereqIds.includes(cand.id);
                    return (
                      <label
                        key={cand.id}
                        className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                          checked ? 'bg-emerald-50/75 text-slate-900' : 'hover:bg-white text-slate-700'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            aria-label={isAr ? `${cand.code} ${cand.titleAr}` : `${cand.code} ${cand.titleEn}`}
                            onChange={() =>
                              setEditingPrereqIds((prev) =>
                                prev.includes(cand.id)
                                  ? prev.filter((id) => id !== cand.id)
                                  : [...prev, cand.id]
                              )
                            }
                            className="h-4 w-4 rounded border-slate-400 text-emerald-800 shrink-0"
                          />
                          <span className="font-mono font-semibold text-slate-900 shrink-0">
                            {cand.code}
                          </span>
                          <span className="truncate">{isAr ? cand.titleAr : cand.titleEn}</span>
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 shrink-0">
                          {cand.credits} {isAr ? 'و' : 'cr'}
                        </span>
                      </label>
                    );
                  })}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-4">
              <div>
                {confirmDeleteCourse ? (
                  <div className="inline-flex flex-wrap items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5">
                    <span className="text-[11px] font-medium text-red-900">
                      {isAr ? 'تأكيد حذف المقرر نهائياً؟' : 'Confirm permanent course deletion?'}
                    </span>
                    <button
                      type="button"
                      disabled={deletingCourse}
                      onClick={handleDeleteCourse}
                      className="rounded border border-red-700 bg-red-700 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-red-800 disabled:opacity-50"
                    >
                      {deletingCourse ? '...' : isAr ? 'نعم، احذف' : 'Yes, Delete'}
                    </button>
                    <button
                      type="button"
                      disabled={deletingCourse}
                      onClick={() => setConfirmDeleteCourse(false)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                    >
                      {isAr ? 'تراجع' : 'Cancel'}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteCourse(true)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'حذف المقرر' : 'Delete Course'}</span>
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingCourse(null);
                    setConfirmDeleteCourse(false);
                    setEditingPrereqIds([]);
                  }}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingCourse || editInstructorAtCap}
                  className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  <Save aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? 'حفظ التغييرات' : 'Save Course'}</span>
                </button>
              </div>
            </div>
          </form>

          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200 text-xs">
            <div className="p-5 space-y-1">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'ضوابط القرار (501) ونطاق الصلاحية' : 'Decree 501 & Scope Impact'}
              </h3>
              <p className="text-slate-600 leading-relaxed">
                {editingCourse.isRemedial
                  ? isAr
                    ? 'المقرر مصنف كمقرر استدراكي مؤهل: يُعامل بنظام النجاح/الرسوب (≥ 65%) ولا يُحتسب في المعدل التراكمي أو وحدات الدرجة.'
                    : 'Classified as a qualifying remedial course: Pass/Fail (≥ 65%) and excluded from cumulative GPA and degree credits.'
                  : isAr
                    ? 'المقرر مصنف كمقرر تخصص أساسي: تدخل درجاته في احتساب المعدل التراكمي بحد نجاح 65% للمقرر و70% للتخرج.'
                    : 'Classified as a core degree course: grades count toward cumulative GPA with 65% course pass and 70% graduation threshold.'}
              </p>
            </div>
            <div className="p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'رمز المقرر' : 'Course Code'}</span>
                <span className="font-mono font-semibold text-slate-900">{editingCourse.code}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'عدد المسجلين حالياً' : 'Enrolled Students'}</span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {editingCourse.enrolledCount}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'المتطلبات السابقة' : 'Prerequisites'}</span>
                <span className="font-mono font-medium text-slate-900">
                  {editingPrereqIds.length > 0
                    ? courses
                        .filter((c) => editingPrereqIds.includes(c.id))
                        .map((c) => c.code)
                        .join(' · ')
                    : isAr
                      ? 'لا يوجد'
                      : 'None'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-600">{isAr ? 'تزامن الصلاحية' : 'RBAC Scope Sync'}</span>
                <span className="font-medium text-emerald-800">
                  {isAr ? 'تلقائي عند الحفظ' : 'Synced on save'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  // Full Page: Financial Clearance & Hold Resolution Workbench
  if (holdModalStudent) {
    const studentFinanceEvents = financeHistory.filter(
      (h) => h.registrationNo === holdModalStudent.registrationNo
    );

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setHoldModalStudent(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى السجل المالي' : 'Back to Financial Clearance Ledger'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              {holdNextState ? (
                <Lock className="w-5 h-5 text-red-700 shrink-0" />
              ) : (
                <Unlock className="w-5 h-5 text-emerald-800 shrink-0" />
              )}
              <h2 className="text-xl font-semibold text-slate-900">
                {holdNextState
                  ? isAr
                    ? 'فرض الحجز المالي على ملف الطالب'
                    : 'Impose Financial Hold on Student Account'
                  : isAr
                    ? 'الإفراج المالي ورفع الحجز عن الطالب'
                    : 'Clear Financial Hold & Restore Access'}
              </h2>
            </div>
            <p className="text-xs text-slate-600">
              {isAr ? holdModalStudent.fullNameAr : holdModalStudent.fullNameEn}
              {' · '}
              <span className="font-mono">{holdModalStudent.registrationNo}</span>
              {' · '}
              {isAr ? holdModalStudent.programNameAr : holdModalStudent.programNameEn}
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

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Student Context + Financial Decision Form */}
          <form
            onSubmit={handleConfirmFinancialHold}
            className="lg:col-span-7 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200 text-xs"
          >
            <div className="p-5 grid grid-cols-2 sm:grid-cols-3 gap-4">
              <div>
                <div className="text-slate-500">{isAr ? 'الرقم الوطني' : 'National ID'}</div>
                <div className="mt-1 font-mono font-semibold text-slate-900">
                  {holdModalStudent.nationalId}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{isAr ? 'الحالة الأكاديمية' : 'Lifecycle State'}</div>
                <div className="mt-1 font-medium text-slate-900">
                  {isAr
                    ? LIFECYCLE_LABELS[holdModalStudent.currentState]?.ar
                    : LIFECYCLE_LABELS[holdModalStudent.currentState]?.en}
                </div>
              </div>
              <div>
                <div className="text-slate-500">{isAr ? 'أثر الإجراء على النتائج' : 'Transcript Effect'}</div>
                <div
                  className={`mt-1 font-semibold ${
                    holdNextState ? 'text-red-700' : 'text-emerald-800'
                  }`}
                >
                  {holdNextState
                    ? isAr
                      ? 'حجب المعدل وكشوف الدرجات'
                      : 'Masks GPA & Grades'
                    : isAr
                      ? 'إتاحة المعدل وكشوف الدرجات'
                      : 'Restores GPA & Grades'}
                </div>
              </div>
            </div>

            <div className="p-6 space-y-4">
              <div>
                <label htmlFor="fin-hold-ref" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'رقم الإيصال المالي / المرجع' : 'Receipt / Clearance Reference'}
                </label>
                <input
                  id="fin-hold-ref"
                  type="text"
                  required
                  value={holdDecreeRef}
                  onChange={(e) => setHoldDecreeRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="fin-hold-reason" className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'السبب / البيان المالي' : 'Financial Reason / Note'}
                </label>
                <input
                  id="fin-hold-reason"
                  type="text"
                  required
                  value={holdReason}
                  onChange={(e) => setHoldReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 px-6 py-4 bg-slate-50">
              <button
                type="button"
                onClick={() => setHoldModalStudent(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={savingHold}
                className={`rounded-lg px-5 py-2 text-xs font-medium text-white disabled:opacity-50 whitespace-nowrap ${
                  holdNextState
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-emerald-800 hover:bg-emerald-900'
                }`}
              >
                {holdNextState
                  ? isAr
                    ? 'تأكيد فرض الحجز'
                    : 'Impose Financial Hold'
                  : isAr
                    ? 'تأكيد الإفراج المالي'
                    : 'Clear Financial Hold'}
              </button>
            </div>
          </form>

          {/* Student's Specific Financial Audit Trail */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/70">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'السجل المالي السابق لهذا الطالب' : 'Student Financial Audit Trail'}
              </h3>
            </div>
            {studentFinanceEvents.length === 0 ? (
              <div className="p-6 text-xs text-slate-500">
                {isAr
                  ? 'لا توجد قيود مالية سابقة مسجلة لهذا الطالب.'
                  : 'No prior financial clearance events recorded for this student.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {studentFinanceEvents.map((h) => (
                  <div key={h.id} className="p-4 text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={
                          h.action === 'SET_FINANCIAL_HOLD'
                            ? 'font-semibold text-red-700'
                            : 'font-semibold text-emerald-800'
                        }
                      >
                        {h.action === 'SET_FINANCIAL_HOLD'
                          ? isAr
                            ? 'فرض حجز مالي'
                            : 'Hold Imposed'
                          : isAr
                            ? 'إفراج ورفع حجز'
                            : 'Hold Cleared'}
                      </span>
                      <span className="font-mono text-[11px] text-slate-500">{h.createdAt}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-700">{h.decreeRef || '—'}</div>
                    {h.reason && <div className="text-slate-600">{h.reason}</div>}
                    <div className="text-[11px] text-slate-500">
                      {isAr ? h.actorNameAr : h.actorNameEn}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + Sub-tabs */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {isAr ? 'القبول والمقررات والمالية' : 'Admissions, Courses & Finance'}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'إدارة القبول، البرامج، المقررات، الحضور والرسوم.'
              : 'Manage admissions, programs, courses, attendance, and fees.'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label={
            isAr
              ? 'أقسام مكتب القبول والبرامج والمقررات والمالية'
              : 'Admissions, programs, catalog, attendance, and finance sections'
          }
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar max-w-full w-full lg:w-auto"
        >
          {(
            [
              {
                id: 'admissions',
                icon: UserPlus,
                ar: 'القبول',
                en: 'Admissions',
              },
              {
                id: 'programs',
                icon: Layers,
                ar: 'البرامج',
                en: 'Programs',
              },
              {
                id: 'courses',
                icon: BookOpen,
                ar: 'المقررات',
                en: 'Courses',
              },
              {
                id: 'equivalency',
                icon: ArrowLeftRight,
                ar: 'المعادلة',
                en: 'Equivalency',
              },
              {
                id: 'attendance',
                icon: CalendarCheck2,
                ar: 'الحضور',
                en: 'Attendance',
              },
              {
                id: 'finance',
                icon: Coins,
                ar: 'الرسوم',
                en: 'Finance',
              },
            ] as const
          )
            .filter((tab) => allowedSubTabs.includes(tab.id))
            .map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFeedback(null);
                  setSubTab(tab.id);
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <Icon aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? tab.ar : tab.en}</span>
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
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
            aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss message'}
            className="text-slate-600 hover:text-slate-900 shrink-0"
          >
            <X aria-hidden="true" className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: Online Admission Module */}
      {subTab === 'admissions' && (
        <OnlineAdmissionModule
          onSelectStudentProfile={onSelectStudentProfile}
          onDataChanged={onDataChanged}
          initialMode={initialAdmissionsMode}
        />
      )}

      {/* TAB 2: Academic Programs (Degrees, Study Duration & Credit Limits) */}
      {subTab === 'programs' && (
        <div className="space-y-5">
          {/* Academic Programs Header + New Program CTA */}
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h3 className="text-base font-semibold text-slate-900">
                {isAr ? 'البرامج الأكاديمية' : 'Academic Programs'}
              </h3>
              <p className="text-xs text-slate-600">
                {isAr
                  ? 'الدرجات، مدة الدراسة، وحدود الوحدات'
                  : 'Degrees, Study Duration, and Credit Limits'}
              </p>
            </div>

            <PermissionGate
              allowedRoles={programManageRoles}
              requiredPermission={programManagePermission}
              fallback={
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900">
                  <ShieldAlert aria-hidden="true" className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'إدارة البرامج محصورة في مدير الدراسات والعمداء ومنسقي الأقسام ومدير النظام'
                      : 'Program management restricted to Director, Deans, Coordinators & SysAdmin'}
                  </span>
                </span>
              }
            >
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setProgramLimitsTouched(false);
                  setCreateProgramModalOpen(true);
                }}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus aria-hidden="true" className="w-4 h-4 shrink-0" />
                <span>{isAr ? 'برنامج جديد' : 'New Program'}</span>
              </button>
            </PermissionGate>
          </div>

          {/* Academic Programs Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
                {isAr
                  ? `البرامج المعتمدة (${filteredPrograms.length} / ${programs.length})`
                  : `Academic Programs (${filteredPrograms.length} / ${programs.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={programSearch}
                    onChange={(e) => setProgramSearch(e.target.value)}
                    placeholder={isAr ? 'ابحث برمز، اسم، قسم...' : 'Search code, program, dept...'}
                    aria-label={isAr ? 'ابحث في البرامج الأكاديمية' : 'Search academic programs'}
                    className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {programSearch && (
                    <button
                      type="button"
                      onClick={() => setProgramSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={programDeptFilter}
                  onChange={setProgramDeptFilter}
                  options={departmentFilterOptions}
                  clearable
                  ariaLabel={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by department'}
                  className="w-52"
                />
                <SearchableSelect
                  value={programTrackFilter}
                  onChange={(v) => setProgramTrackFilter((v || 'ALL') as 'ALL' | DegreeTrack)}
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب الدرجة العلمية' : 'Filter by degree track'}
                  className="w-48"
                  options={[
                    { value: 'ALL', label: isAr ? 'كل الدرجات العلمية' : 'All Degrees' },
                    ...degreeTrackOptions,
                  ]}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الرمز' : 'Code'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'البرنامج الأكاديمي' : 'Program'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'القسم والكلية' : 'Department & College'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الدرجة العلمية' : 'Degree'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'مدة الدراسة' : 'Study Duration'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'حدود الوحدات والنجاح' : 'Credits & Thresholds'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الخطة الدراسية' : 'Study Plan'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الطلبة' : 'Students'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'إجراءات' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredPrograms.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-600">
                        {isAr
                          ? 'لا توجد برامج أكاديمية مطابقة لمعايير التصفية الحالية.'
                          : 'No academic programs matched the current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredPrograms.map((prog) => {
                      const isPhd = prog.degreeTrack === DegreeTrack.DOCTORATE;
                      return (
                        <tr key={prog.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {prog.code}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">
                              {isAr ? prog.nameAr : prog.nameEn}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {isAr ? prog.nameEn : prog.nameAr}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="text-slate-800">
                              {isAr ? prog.departmentNameAr : prog.departmentNameEn}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {isAr ? prog.collegeNameAr : prog.collegeNameEn}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                isPhd ? 'text-indigo-800' : 'text-emerald-800'
                              }`}
                            >
                              {isAr
                                ? DEGREE_TRACK_LABELS[prog.degreeTrack]?.ar
                                : DEGREE_TRACK_LABELS[prog.degreeTrack]?.en}
                            </span>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-slate-900 inline-flex items-center gap-1">
                              <Clock aria-hidden="true" className="w-3 h-3 text-slate-600 shrink-0" />
                              <span>
                                {prog.minDurationMonths}–{prog.maxDurationMonths}{' '}
                                {isAr ? 'شهر' : 'mo'}
                              </span>
                            </div>
                            <div className="font-mono tabular-nums text-[11px] text-slate-600">
                              {isAr
                                ? `تمديد +${prog.maxExtensionMonths} · إيقاف ${prog.maxSuspensionTerms}`
                                : `ext +${prog.maxExtensionMonths}m · susp ${prog.maxSuspensionTerms}t`}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">
                              {prog.requiredCredits} {isAr ? 'وحدة' : 'cr'} ·{' '}
                              <span className="text-slate-700 font-medium">
                                {isAr ? `إعادة ≤ ${prog.maxRetakeCreditsCap}` : `retake ≤ ${prog.maxRetakeCreditsCap}`}
                              </span>
                            </div>
                            <div className="font-mono tabular-nums text-[11px] text-slate-600">
                              {isAr
                                ? `نجاح ${prog.minCoursePassGrade}% · تخرج ${prog.minGraduationGpa}%`
                                : `pass ${prog.minCoursePassGrade}% · grad ${prog.minGraduationGpa}%`}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-slate-900">
                              {prog.studyPlanCoursesCount ?? 0} {isAr ? 'مقررات' : 'courses'}
                            </div>
                            <div className="font-mono tabular-nums text-[11px] text-slate-600">
                              {prog.studyPlanCredits ?? 0} / {prog.requiredCredits}{' '}
                              {isAr ? 'وحدة تخصص' : 'degree cr'}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                            <span className="font-semibold text-slate-900">{prog.activeStudentsCount}</span>
                            <span className="text-slate-600"> / {prog.studentsCount}</span>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setFeedback(null);
                                  setStudyPlanProgram(prog);
                                }}
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50/80 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100/80 whitespace-nowrap shrink-0"
                              >
                                <Layers aria-hidden="true" className="w-3 h-3 shrink-0" />
                                <span>{isAr ? 'الخطة الدراسية' : 'Study Plan'}</span>
                              </button>
                              <PermissionGate
                                allowedRoles={programManageRoles}
                                requiredPermission={programManagePermission}
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setFeedback(null);
                                    setConfirmDeleteProgram(false);
                                    setEditingProgram({ ...prog });
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                                >
                                  <Edit3 aria-hidden="true" className="w-3 h-3 shrink-0" />
                                  <span>{isAr ? 'تعديل الحدود' : 'Edit Limits'}</span>
                                </button>
                              </PermissionGate>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Accessible New Academic Program Modal */}
          {createProgramModalOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-program-modal-title"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !creatingProgram) {
                  setCreateProgramModalOpen(false);
                }
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget && !creatingProgram) {
                  setCreateProgramModalOpen(false);
                }
              }}
              className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <form
                onSubmit={handleCreateProgram}
                className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[92vh] pb-safe"
              >
                <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="rounded-lg bg-emerald-100 p-2 text-emerald-800 shrink-0">
                      <GraduationCap aria-hidden="true" className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h4 id="create-program-modal-title" className="text-sm font-bold text-slate-900">
                        {isAr ? 'إضافة برنامج أكاديمي جديد' : 'Create New Academic Program'}
                      </h4>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {isAr
                          ? 'تحديد الدرجة العلمية، مدة الدراسة النظامية والتمديد، وحدود الوحدات والمعدل'
                          : 'Configure degree track, study duration & extension caps, and credit/GPA limits'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={creatingProgram}
                    onClick={() => setCreateProgramModalOpen(false)}
                    aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                    className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 shrink-0"
                  >
                    <X aria-hidden="true" className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto text-xs">
                  {feedback && feedback.type === 'err' && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
                    >
                      {feedback.text}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'القسم العلمي' : 'Department'}
                      </label>
                      <SearchableSelect
                        value={newProgram.departmentId}
                        onChange={(val) => setNewProgram((p) => ({ ...p, departmentId: val }))}
                        options={departmentOptions}
                        searchPlaceholder={isAr ? 'ابحث باسم القسم...' : 'Search department...'}
                        ariaLabel={isAr ? 'القسم العلمي' : 'Department'}
                      />
                    </div>
                    <div>
                      <label htmlFor="new-prog-code" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'رمز البرنامج' : 'Program Code'}
                      </label>
                      <input
                        id="new-prog-code"
                        type="text"
                        required
                        dir="ltr"
                        value={newProgram.code}
                        onChange={(e) =>
                          setNewProgram((p) => ({ ...p, code: e.target.value.toUpperCase() }))
                        }
                        placeholder="MSC-DS-501"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono placeholder:text-slate-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'الدرجة العلمية' : 'Degree Track'}
                      </label>
                      <SearchableSelect
                        value={newProgram.degreeTrack}
                        onChange={(val) => handleNewProgramTrackChange(val as DegreeTrack)}
                        options={degreeTrackOptions}
                        ariaLabel={isAr ? 'الدرجة العلمية' : 'Degree Track'}
                      />
                    </div>
                    <div>
                      <label htmlFor="new-prog-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'اسم البرنامج بالعربية' : 'Program Name (Arabic)'}
                      </label>
                      <input
                        id="new-prog-name-ar"
                        type="text"
                        required
                        value={newProgram.nameAr}
                        onChange={(e) => setNewProgram((p) => ({ ...p, nameAr: e.target.value }))}
                        placeholder={isAr ? 'ماجستير علم البيانات' : 'Arabic program title'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-prog-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'اسم البرنامج بالإنجليزية' : 'Program Name (English)'}
                      </label>
                      <input
                        id="new-prog-name-en"
                        type="text"
                        required
                        dir="ltr"
                        value={newProgram.nameEn}
                        onChange={(e) => setNewProgram((p) => ({ ...p, nameEn: e.target.value }))}
                        placeholder="M.Sc. in Data Science"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
                      />
                    </div>
                  </div>

                  {/* Study Duration Section */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        {isAr ? 'مدة الدراسة وضوابط التمديد والإيقاف' : 'Study Duration & Suspension Limits'}
                      </span>
                      <button
                        type="button"
                        onClick={() => applyDecree501ProgramDefaults('new')}
                        className="text-[11px] font-medium text-emerald-800 hover:underline"
                      >
                        {isAr ? 'افتراضات القرار 501' : 'Decree 501 defaults'}
                      </button>
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label htmlFor="new-prog-min-dur" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'الأدنى (أشهر)' : 'Min (months)'}
                        </label>
                        <input
                          id="new-prog-min-dur"
                          type="number"
                          min={6}
                          max={72}
                          required
                          value={newProgram.minDurationMonths}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, minDurationMonths: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-max-dur" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'الأقصى (أشهر)' : 'Max (months)'}
                        </label>
                        <input
                          id="new-prog-max-dur"
                          type="number"
                          min={6}
                          max={120}
                          required
                          value={newProgram.maxDurationMonths}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, maxDurationMonths: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-ext-dur" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'تمديد (أشهر)' : 'Extension (mo)'}
                        </label>
                        <input
                          id="new-prog-ext-dur"
                          type="number"
                          min={0}
                          max={36}
                          required
                          value={newProgram.maxExtensionMonths}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, maxExtensionMonths: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-susp-terms" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'فصول الإيقاف' : 'Susp. Terms'}
                        </label>
                        <input
                          id="new-prog-susp-terms"
                          type="number"
                          min={0}
                          max={10}
                          required
                          value={newProgram.maxSuspensionTerms}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, maxSuspensionTerms: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Credit Limits Section */}
                  <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-800">
                      {isAr ? 'حدود الوحدات ومعايير النجاح والتخرج' : 'Credit Limits & Academic Thresholds'}
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div>
                        <label htmlFor="new-prog-req-cr" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'الوحدات المطلوبة' : 'Req. Credits'}
                        </label>
                        <input
                          id="new-prog-req-cr"
                          type="number"
                          min={6}
                          max={90}
                          required
                          value={newProgram.requiredCredits}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, requiredCredits: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-retake-cap" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'سقف الإعادة (و)' : 'Retake Cap (cr)'}
                        </label>
                        <input
                          id="new-prog-retake-cap"
                          type="number"
                          min={0}
                          max={30}
                          required
                          value={newProgram.maxRetakeCreditsCap}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({
                              ...p,
                              maxRetakeCreditsCap: Number(e.target.value),
                            }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-pass-grade" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'نجاح المقرر (%)' : 'Pass Grade (%)'}
                        </label>
                        <input
                          id="new-prog-pass-grade"
                          type="number"
                          min={50}
                          max={100}
                          step="0.5"
                          required
                          value={newProgram.minCoursePassGrade}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, minCoursePassGrade: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="new-prog-grad-gpa" className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'معدل التخرج (%)' : 'Grad GPA (%)'}
                        </label>
                        <input
                          id="new-prog-grad-gpa"
                          type="number"
                          min={50}
                          max={100}
                          step="0.5"
                          required
                          value={newProgram.minGraduationGpa}
                          onChange={(e) => {
                            setProgramLimitsTouched(true);
                            setNewProgram((p) => ({ ...p, minGraduationGpa: Number(e.target.value) }));
                          }}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>

                  {newProgramValidationError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2 text-xs font-medium text-red-900"
                    >
                      {newProgramValidationError}
                    </div>
                  )}
                </div>

                <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={creatingProgram}
                    onClick={() => setCreateProgramModalOpen(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={
                      creatingProgram ||
                      !newProgram.departmentId ||
                      Boolean(newProgramValidationError)
                    }
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'اعتماد البرنامج الجديد' : 'Create Academic Program'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Course Catalog & Instructor Assignment */}
      {subTab === 'courses' && (
        <div className="space-y-5">
          {/* Course Catalog Header + New Course CTA */}
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-0.5">
              <h3 className="text-base font-semibold text-slate-900">
                {isAr ? 'دليل المقررات' : 'Course Catalog'}
              </h3>
              <p className="text-xs text-slate-600">
                {isAr
                  ? 'المقررات، الوحدات، والمتطلبات السابقة'
                  : 'Courses, Credits, and Prerequisites'}
              </p>
            </div>

            <PermissionGate
              allowedRoles={[
                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                RoleCode.HEAD_OF_DEPARTMENT,
              ]}
              requiredPermission="COURSE_CATALOG_MANAGE"
              fallback={
                <span className="inline-flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-900">
                  <ShieldAlert aria-hidden="true" className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'إضافة المقررات محصورة في مدير الدراسات ومنسقي الأقسام والعمداء'
                      : 'Course creation restricted to Director, Coordinators & Deans'}
                  </span>
                </span>
              }
            >
              <button
                type="button"
                onClick={() => {
                  setFeedback(null);
                  setPrereqSearchQuery('');
                  setCreateCourseModalOpen(true);
                }}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
              >
                <Plus aria-hidden="true" className="w-4 h-4 shrink-0" />
                <span>{isAr ? 'مقرر جديد' : 'New Course'}</span>
              </button>
            </PermissionGate>
          </div>

          {/* Course Credit-Hour Management & Automatic Academic Load Alerts Panel */}
          {creditLoadOverview && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-600">
                    {isAr ? 'إجمالي المقررات والوحدات' : 'Catalog Courses & Credits'}
                  </div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                    {creditLoadOverview.stats.totalCourses} · {creditLoadOverview.stats.totalCredits}{' '}
                    <span className="text-xs font-normal text-slate-600">
                      {isAr ? 'وحدة' : 'cr.'}
                    </span>
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-600">
                    {isAr ? 'متوسط الساعات للمقرر' : 'Avg Credits / Course'}
                  </div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-slate-900">
                    {creditLoadOverview.stats.averageCredits.toFixed(2)}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-600">
                    {isAr ? 'حدود العبء الفصلي' : 'Term Load Limits'}
                  </div>
                  <div className="mt-1 text-xl font-semibold font-mono tabular-nums text-emerald-800">
                    {creditLoadOverview.stats.minTermCreditsLoad} – {creditLoadOverview.stats.maxTermCreditsLoad}{' '}
                    <span className="text-xs font-normal text-slate-600">
                      {isAr ? 'وحدة/فصل' : 'cr/term'}
                    </span>
                  </div>
                </div>
                <div
                  className={`rounded-lg border p-4 ${
                    creditLoadOverview.stats.overloadedStudentTermsCount > 0
                      ? 'border-red-300 bg-red-50/70'
                      : 'border-slate-200 bg-white'
                  }`}
                >
                  <div className="text-xs text-slate-700">
                    {isAr ? 'حالات تجاوز العبء الأقصى' : 'Academic Overload Alerts'}
                  </div>
                  <div
                    className={`mt-1 text-xl font-semibold font-mono tabular-nums ${
                      creditLoadOverview.stats.overloadedStudentTermsCount > 0
                        ? 'text-red-800'
                        : 'text-emerald-800'
                    }`}
                  >
                    {creditLoadOverview.stats.overloadedStudentTermsCount}
                  </div>
                </div>
              </div>

              {creditLoadOverview.overloadedStudentTerms.length > 0 && (
                <div className="rounded-lg border border-red-300 bg-red-50/60 overflow-hidden">
                  <div className="border-b border-red-200 px-4 py-2.5 flex items-center justify-between gap-2 bg-red-100/60">
                    <div className="flex items-center gap-2 text-xs font-semibold text-red-900">
                      <AlertTriangle aria-hidden="true" className="w-4 h-4 text-red-700 shrink-0" />
                      <span>
                        {isAr
                          ? `تنبيه تلقائي: طلبة تجاوزوا الحد الأقصى للعبء الأكاديمي (${creditLoadOverview.stats.maxTermCreditsLoad} وحدة/فصل)`
                          : `Auto Alert: Students Exceeding Max Term Academic Load (${creditLoadOverview.stats.maxTermCreditsLoad} cr/term)`}
                      </span>
                    </div>
                  </div>
                  <div className="overflow-x-auto bg-white">
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                          <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                          <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الفصل' : 'Term'}</th>
                          <th scope="col" className="py-2 px-4 text-center">{isAr ? 'تخصص + استدراكي' : 'Core + Remedial'}</th>
                          <th scope="col" className="py-2 px-4 text-center">{isAr ? 'العبء المسجل' : 'Total Load'}</th>
                          <th scope="col" className="py-2 px-4 text-center">{isAr ? 'الفائض' : 'Excess'}</th>
                          <th scope="col" className="py-2 px-4 text-start">{isAr ? 'معاينة' : 'Inspect'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {creditLoadOverview.overloadedStudentTerms.map((ov) => (
                          <tr key={`${ov.studentId}-${ov.termCode}`} className="hover:bg-red-50/40">
                            <td className="py-2 px-4">
                              <span className="font-mono font-semibold text-slate-900 me-2">
                                {ov.registrationNo}
                              </span>
                              <span className="font-medium text-slate-900">
                                {isAr ? ov.fullNameAr : ov.fullNameEn}
                              </span>
                            </td>
                            <td className="py-2 px-4 font-mono text-slate-700">{ov.termCode}</td>
                            <td className="py-2 px-4 text-center font-mono tabular-nums text-slate-700">
                              {ov.coreCredits} + {ov.remedialCredits}
                            </td>
                            <td className="py-2 px-4 text-center font-mono tabular-nums font-bold text-red-700">
                              {ov.totalCredits} / {ov.maxTermCreditsLoad}
                            </td>
                            <td className="py-2 px-4 text-center font-mono tabular-nums font-semibold text-red-800">
                              +{ov.excessCredits}
                            </td>
                            <td className="py-2 px-4">
                              <button
                                type="button"
                                onClick={() => onSelectStudentProfile(ov.studentId)}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                              >
                                {isAr ? 'فتح السجل' : 'Inspect'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Courses Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
                {isAr
                  ? `المقررات المعتمدة (${filteredCourses.length} / ${courses.length})`
                  : `Course Catalog (${filteredCourses.length} / ${courses.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={courseSearch}
                    onChange={(e) => setCourseSearch(e.target.value)}
                    placeholder={isAr ? 'ابحث برمز، اسم، أستاذ...' : 'Search code, title, instructor...'}
                    aria-label={isAr ? 'ابحث في دليل المقررات' : 'Search course catalog'}
                    className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {courseSearch && (
                    <button
                      type="button"
                      onClick={() => setCourseSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={courseDeptFilter}
                  onChange={setCourseDeptFilter}
                  options={departmentFilterOptions}
                  clearable
                  ariaLabel={isAr ? 'تصفية حسب القسم العلمي' : 'Filter by department'}
                  className="w-52"
                />
                <SearchableSelect
                  value={courseTypeFilter}
                  onChange={(v) => setCourseTypeFilter((v || 'ALL') as 'ALL' | 'CORE' | 'REMEDIAL')}
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب تصنيف المقرر' : 'Filter by course type'}
                  className="w-40"
                  options={[
                    { value: 'ALL', label: isAr ? 'كل الأنواع' : 'All Types' },
                    { value: 'CORE', label: isAr ? 'مقررات تخصص' : 'Core Courses' },
                    { value: 'REMEDIAL', label: isAr ? 'مقررات استدراكية' : 'Remedial Courses' },
                  ]}
                />
                <button
                  type="button"
                  onClick={() => setShowArchivedCourses((prev) => !prev)}
                  aria-pressed={showArchivedCourses}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    showArchivedCourses
                      ? 'border-amber-600 bg-amber-50 text-amber-900'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <Archive aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                  <span>{isAr ? 'عرض المؤرشفة' : 'Show Archived'}</span>
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الرمز' : 'Code'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر' : 'Course'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'القسم العلمي' : 'Department'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'الساعات المعتمدة' : 'Credits'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المتطلبات السابقة' : 'Prerequisites'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'أستاذ المقرر' : 'Instructor'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'المسجلون' : 'Enrolled'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'تعديل' : 'Edit'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredCourses.map((c) => {
                    const prereqs = c.prerequisites ?? [];
                    const draftCred = inlineCreditDrafts[c.id] ?? c.credits;
                    const credChanged = draftCred !== c.credits;
                    return (
                      <tr
                        key={c.id}
                        className={
                          c.isArchived ? 'bg-slate-50/80 text-slate-500' : 'hover:bg-slate-50/70'
                        }
                      >
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                          <div className="inline-flex items-center gap-1.5 flex-wrap">
                            <span className={c.isArchived ? 'line-through text-slate-500' : ''}>
                              {c.code}
                            </span>
                            {c.isArchived && (
                              <span className="inline-flex items-center rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 font-sans text-[10px] font-medium text-amber-900">
                                {isAr ? 'مؤرشف' : 'Archived'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          <span className={c.isArchived ? 'text-slate-600' : ''}>
                            {isAr ? c.titleAr : c.titleEn}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-600">
                          {isAr ? c.departmentNameAr : c.departmentNameEn}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                          <PermissionGate
                            allowedRoles={[
                              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                              RoleCode.HEAD_OF_DEPARTMENT,
                            ]}
                            requiredPermission="COURSE_CATALOG_MANAGE"
                            fallback={<span>{c.credits}</span>}
                          >
                            <div className="inline-flex items-center gap-1">
                              <select
                                aria-label={isAr ? `وحدات ${c.code}` : `Credits for ${c.code}`}
                                value={draftCred}
                                disabled={savingInlineCourseId === c.id}
                                onChange={(e) =>
                                  setInlineCreditDrafts((prev) => ({
                                    ...prev,
                                    [c.id]: Number(e.target.value),
                                  }))
                                }
                                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-xs font-mono tabular-nums"
                              >
                                {[1, 2, 3, 4, 5, 6].map((hr) => (
                                  <option key={hr} value={hr}>
                                    {hr}
                                  </option>
                                ))}
                              </select>
                              {credChanged && (
                                <button
                                  type="button"
                                  disabled={savingInlineCourseId === c.id}
                                  onClick={() => handleSaveInlineCourseCredits(c.id, draftCred)}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-800 px-2 py-0.5 text-[11px] font-medium text-white hover:bg-emerald-900"
                                >
                                  <Save aria-hidden="true" className="w-3 h-3" />
                                  <span>{isAr ? 'حفظ' : 'Save'}</span>
                                </button>
                              )}
                            </div>
                          </PermissionGate>
                        </td>
                        <td className="py-2.5 px-4">
                          {prereqs.length > 0 ? (
                            <div className="flex flex-wrap items-center gap-1">
                              {prereqs.map((p) => (
                                <span
                                  key={p.id}
                                  title={isAr ? p.titleAr : p.titleEn}
                                  className="inline-flex items-center rounded border border-slate-300 bg-slate-50 px-1.5 py-0.5 font-mono text-[11px] font-medium text-slate-800"
                                >
                                  {p.code}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="text-[11px] text-slate-600">
                              {isAr ? 'بدون متطلب' : 'None'}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={
                              c.isRemedial
                                ? 'text-amber-800 font-medium'
                                : 'text-emerald-800 font-medium'
                            }
                          >
                            {c.isRemedial
                              ? isAr
                                ? 'استدراكي (نجاح/رسوب)'
                                : 'Remedial (P/F)'
                              : isAr
                                ? 'تخصص أساسي'
                                : 'Core GPA'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 text-slate-800">
                          {c.instructorUserId
                            ? isAr
                              ? c.instructorNameAr
                              : c.instructorNameEn
                            : isAr
                              ? 'غير معين'
                              : 'Unassigned'}
                        </td>
                        <td className="py-2.5 px-4 text-center font-mono tabular-nums">
                          {c.enrolledCount}
                        </td>
                        <td className="py-2.5 px-4">
                          <PermissionGate
                            allowedRoles={[
                              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                              RoleCode.HEAD_OF_DEPARTMENT,
                            ]}
                            requiredPermission="COURSE_CATALOG_MANAGE"
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingOriginalInstructorId(c.instructorUserId ?? null);
                                  setEditingPrereqIds((c.prerequisites ?? []).map((p) => p.id));
                                  setEditingCourse({ ...c });
                                }}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                              >
                                <Edit3 aria-hidden="true" className="w-3 h-3 shrink-0" />
                                <span>{isAr ? 'تعيين أستاذ / تعديل' : 'Edit / Assign'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={togglingArchiveCourseId === c.id}
                                onClick={() => handleToggleArchiveCourse(c)}
                                title={
                                  c.isArchived
                                    ? isAr
                                      ? 'استعادة المقرر إلى الدليل النشط'
                                      : 'Restore course to active catalog'
                                    : isAr
                                      ? 'أرشفة المقرر وإخفاؤه من قوائم الاختيار'
                                      : 'Archive course from active pickers'
                                }
                                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap disabled:opacity-50 ${
                                  c.isArchived
                                    ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                                    : 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                                }`}
                              >
                                {c.isArchived ? (
                                  <>
                                    <ArchiveRestore aria-hidden="true" className="w-3 h-3 shrink-0" />
                                    <span>{isAr ? 'استعادة' : 'Restore'}</span>
                                  </>
                                ) : (
                                  <>
                                    <Archive aria-hidden="true" className="w-3 h-3 shrink-0" />
                                    <span>{isAr ? 'أرشفة' : 'Archive'}</span>
                                  </>
                                )}
                              </button>
                            </div>
                          </PermissionGate>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Weekly Course Class Timetable */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Calendar className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                <div>
                  <h4 className="text-xs font-semibold text-slate-900">
                    {isAr ? 'الجدول الدراسي الأسبوعي للمقررات' : 'Weekly Course Lecture Timetable'}
                  </h4>
                  <p className="text-[11px] text-slate-600">
                    {isAr
                      ? 'توزيع القاعات والأيام والساعات للمقررات مع منع تعارض القاعات وأعضاء هيئة التدريس'
                      : 'Assign lecture days, time slots, and rooms with automated room & faculty conflict prevention'}
                  </p>
                </div>
              </div>
              {governedTerms.length > 0 && (
                <select
                  aria-label={isAr ? 'تصفية الجدول حسب الفصل' : 'Filter timetable by term'}
                  value={scheduleTermFilter}
                  onChange={(e) => setScheduleTermFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                >
                  <option value="">{isAr ? 'كل الفصول الدراسية' : 'All Terms'}</option>
                  {governedTerms.map((tm) => (
                    <option key={tm.id} value={tm.labelAr}>
                      {isAr ? tm.labelAr : tm.labelEn}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <PermissionGate
              allowedRoles={[
                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                RoleCode.HEAD_OF_DEPARTMENT,
                RoleCode.GRAD_REGISTRAR,
              ]}
              requiredPermission="EXAM_DEFENSE_SCHEDULE_MANAGE"
            >
              <form
                onSubmit={handleCreateCourseSchedule}
                className="border-b border-slate-200 bg-slate-50/40 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
              >
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'المقرر الدراسي' : 'Course'}
                  </label>
                  <select
                    required
                    value={newSchedule.courseId}
                    onChange={(e) => setNewSchedule((s) => ({ ...s, courseId: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                  >
                    {activeCourses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.code} · {isAr ? c.titleAr : c.titleEn}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الفصل الدراسي' : 'Term'}
                  </label>
                  {governedTerms.length > 0 ? (
                    <select
                      required
                      value={newSchedule.termCode}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, termCode: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      {governedTerms.map((tm) => (
                        <option key={tm.id} value={tm.labelAr}>
                          {isAr ? tm.labelAr : tm.labelEn}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={newSchedule.termCode}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, termCode: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'الشعبة' : 'Section'}
                    </label>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={newSchedule.sectionCode}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, sectionCode: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'اليوم' : 'Day'}
                    </label>
                    <select
                      value={newSchedule.dayOfWeek}
                      onChange={(e) =>
                        setNewSchedule((s) => ({ ...s, dayOfWeek: e.target.value as ScheduleDayOfWeek }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5"
                    >
                      <option value="SAT">{isAr ? 'السبت' : 'Saturday'}</option>
                      <option value="SUN">{isAr ? 'الأحد' : 'Sunday'}</option>
                      <option value="MON">{isAr ? 'الاثنين' : 'Monday'}</option>
                      <option value="TUE">{isAr ? 'الثلاثاء' : 'Tuesday'}</option>
                      <option value="WED">{isAr ? 'الأربعاء' : 'Wednesday'}</option>
                      <option value="THU">{isAr ? 'الخميس' : 'Thursday'}</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'من الساعة' : 'Start'}
                    </label>
                    <input
                      type="time"
                      required
                      dir="ltr"
                      value={newSchedule.startTime}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, startTime: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'إلى الساعة' : 'End'}
                    </label>
                    <input
                      type="time"
                      required
                      dir="ltr"
                      value={newSchedule.endTime}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, endTime: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono"
                    />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'القاعة الدراسية من الدليل أو كتابةً' : 'Campus Room or Custom Room Label'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <select
                      value={newSchedule.roomId}
                      onChange={(e) => setNewSchedule((s) => ({ ...s, roomId: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                    >
                      <option value="">{isAr ? '— كتابة اسم قاعة يدوياً —' : '— Custom room label —'}</option>
                      {campusRooms.map((rm) => (
                        <option key={rm.id} value={rm.id}>
                          {rm.code} · {isAr ? rm.nameAr : rm.nameEn} ({rm.capacity})
                        </option>
                      ))}
                    </select>
                    {!newSchedule.roomId && (
                      <input
                        type="text"
                        required
                        value={newSchedule.roomLabel}
                        onChange={(e) => setNewSchedule((s) => ({ ...s, roomLabel: e.target.value }))}
                        placeholder={isAr ? 'مثال: مدرج 1 / قاعة السمنار' : 'e.g. Lecture Hall A'}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5"
                      />
                    )}
                  </div>
                </div>
                <div className="sm:col-span-2 flex items-end justify-end gap-2">
                  <button
                    type="submit"
                    disabled={savingSchedule}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{savingSchedule ? (isAr ? 'جاري الجدولة...' : 'Scheduling...') : isAr ? 'إضافة للجدول' : 'Add Slot'}</span>
                  </button>
                </div>
              </form>
            </PermissionGate>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'اليوم' : 'Day'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'التوقيت' : 'Time'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'المقرر والشعبة' : 'Course & Section'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الفصل' : 'Term'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'القاعة' : 'Room'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الأستاذ' : 'Instructor'}</th>
                    <th scope="col" className="py-2 px-4 text-start">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {courseSchedules
                    .filter((sl) => !scheduleTermFilter || sl.termCode === scheduleTermFilter)
                    .map((sl) => {
                      const dayMeta: Record<ScheduleDayOfWeek, { ar: string; en: string }> = {
                        SAT: { ar: 'السبت', en: 'Saturday' },
                        SUN: { ar: 'الأحد', en: 'Sunday' },
                        MON: { ar: 'الاثنين', en: 'Monday' },
                        TUE: { ar: 'الثلاثاء', en: 'Tuesday' },
                        WED: { ar: 'الأربعاء', en: 'Wednesday' },
                        THU: { ar: 'الخميس', en: 'Thursday' },
                      };
                      return (
                        <tr key={sl.id} className="hover:bg-slate-50/70">
                          <td className="py-2 px-4 font-semibold text-slate-900">
                            {isAr ? dayMeta[sl.dayOfWeek]?.ar : dayMeta[sl.dayOfWeek]?.en}
                          </td>
                          <td className="py-2 px-4 font-mono tabular-nums whitespace-nowrap" dir="ltr">
                            {sl.startTime} – {sl.endTime}
                          </td>
                          <td className="py-2 px-4">
                            <span className="font-mono font-semibold text-emerald-900 me-1.5">
                              {sl.courseCode}
                            </span>
                            <span>{isAr ? sl.courseTitleAr : sl.courseTitleEn}</span>
                            <span className="ms-1.5 font-mono text-[11px] text-slate-500">
                              · {sl.sectionCode}
                            </span>
                          </td>
                          <td className="py-2 px-4 text-slate-600">{sl.termCode}</td>
                          <td className="py-2 px-4 text-slate-700">
                            {sl.roomCode
                              ? `${sl.roomCode} · ${isAr ? sl.roomNameAr : sl.roomNameEn}`
                              : sl.roomLabel || '—'}
                          </td>
                          <td className="py-2 px-4 text-slate-700">
                            {sl.instructorNameAr
                              ? isAr
                                ? sl.instructorNameAr
                                : sl.instructorNameEn
                              : '—'}
                          </td>
                          <td className="py-2 px-4">
                            <PermissionGate
                              allowedRoles={[
                                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                                RoleCode.HEAD_OF_DEPARTMENT,
                                RoleCode.GRAD_REGISTRAR,
                              ]}
                              requiredPermission="EXAM_DEFENSE_SCHEDULE_MANAGE"
                              fallback={<span className="text-slate-400">—</span>}
                            >
                              <button
                                type="button"
                                disabled={deletingScheduleId === sl.id}
                                onClick={() => handleDeleteCourseSchedule(sl.id)}
                                className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-800 hover:bg-red-100 disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" aria-hidden="true" />
                                <span>{isAr ? 'حذف' : 'Remove'}</span>
                              </button>
                            </PermissionGate>
                          </td>
                        </tr>
                      );
                    })}
                  {courseSchedules.filter((sl) => !scheduleTermFilter || sl.termCode === scheduleTermFilter)
                    .length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-5 text-center text-slate-500">
                        {isAr ? 'لا توجد حصص مجدولة لهذا الفلتر.' : 'No scheduled slots matching this filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Accessible New Course Modal */}
          {createCourseModalOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-course-modal-title"
              onKeyDown={(e) => {
                if (e.key === 'Escape' && !creatingCourse) {
                  setCreateCourseModalOpen(false);
                }
              }}
              onClick={(e) => {
                if (e.target === e.currentTarget && !creatingCourse) {
                  setCreateCourseModalOpen(false);
                }
              }}
              className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
            >
              <form
                onSubmit={handleCreateCourse}
                className="w-full max-w-2xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[92vh] pb-safe"
              >
                <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <div className="rounded-lg bg-emerald-100 p-2 text-emerald-800 shrink-0">
                      <BookOpen aria-hidden="true" className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h4 id="create-course-modal-title" className="text-sm font-bold text-slate-900">
                        {isAr ? 'إضافة مقرر دراسات عليا جديد' : 'Create New Graduate Course'}
                      </h4>
                      <p className="text-[11px] text-slate-600 mt-0.5">
                        {isAr
                          ? 'تحديد القسم، الوحدات، أستاذ المقرر، والمتطلبات السابقة وفق دليل الدراسات العليا'
                          : 'Configure department, credits, instructor assignment, and course prerequisites'}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={creatingCourse}
                    onClick={() => setCreateCourseModalOpen(false)}
                    aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                    className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 shrink-0"
                  >
                    <X aria-hidden="true" className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto text-xs">
                  {feedback && feedback.type === 'err' && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-900"
                    >
                      {feedback.text}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'القسم العلمي' : 'Department'}
                      </label>
                      <SearchableSelect
                        value={newCourse.departmentId}
                        onChange={(val) => setNewCourse((c) => ({ ...c, departmentId: val }))}
                        options={departmentOptions}
                        searchPlaceholder={isAr ? 'ابحث باسم القسم...' : 'Search department...'}
                        ariaLabel={isAr ? 'القسم العلمي' : 'Department'}
                      />
                    </div>
                    <div>
                      <label htmlFor="new-course-code" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'رمز المقرر' : 'Course Code'}
                      </label>
                      <input
                        id="new-course-code"
                        type="text"
                        required
                        dir="ltr"
                        value={newCourse.code}
                        onChange={(e) =>
                          setNewCourse((c) => ({ ...c, code: e.target.value.toUpperCase() }))
                        }
                        placeholder="CS-610"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono placeholder:text-slate-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-course-title-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'اسم المقرر بالعربية' : 'Course Title (Arabic)'}
                      </label>
                      <input
                        id="new-course-title-ar"
                        type="text"
                        required
                        value={newCourse.titleAr}
                        onChange={(e) => setNewCourse((c) => ({ ...c, titleAr: e.target.value }))}
                        placeholder={isAr ? 'تعلم الآلة المتقدم' : 'Arabic title'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-course-title-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'اسم المقرر بالإنجليزية' : 'Course Title (English)'}
                      </label>
                      <input
                        id="new-course-title-en"
                        type="text"
                        required
                        dir="ltr"
                        value={newCourse.titleEn}
                        onChange={(e) => setNewCourse((c) => ({ ...c, titleEn: e.target.value }))}
                        placeholder="Advanced Machine Learning"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
                      />
                    </div>
                    <div>
                      <label htmlFor="new-course-credits" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'الوحدات الدراسية' : 'Credits'}
                      </label>
                      <input
                        id="new-course-credits"
                        type="number"
                        min={1}
                        max={6}
                        value={newCourse.credits}
                        onChange={(e) =>
                          setNewCourse((c) => ({ ...c, credits: Number(e.target.value) }))
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr
                          ? `أستاذ المقرر (الحد الأقصى: ${workloadLimits.maxCoursesPerLecturer} مقرر)`
                          : `Assigned Instructor (Max ${workloadLimits.maxCoursesPerLecturer} courses)`}
                      </label>
                      <SearchableSelect
                        value={newCourse.instructorUserId}
                        onChange={(val) => setNewCourse((c) => ({ ...c, instructorUserId: val }))}
                        options={instructorOptions}
                        clearable
                        searchPlaceholder={isAr ? 'ابحث باسم الأستاذ...' : 'Search instructor...'}
                        ariaLabel={isAr ? 'أستاذ المقرر' : 'Assigned Instructor'}
                      />
                      {newInstructorAtCap && selectedNewInstructor && (
                        <p role="alert" className="mt-1 text-[11px] font-medium text-amber-800">
                          {isAr
                            ? `بلغ الأستاذ النصاب الفعلي الأقصى (${selectedNewInstructor.taughtCoursesCount ?? 0} مقررات + ${selectedNewInstructor.adminCourseEquivalentLoad ?? 0} إداري = ${newInstructorEffLoad}/${workloadLimits.maxCoursesPerLecturer})`
                            : `Lecturer at effective cap (${selectedNewInstructor.taughtCoursesCount ?? 0} courses + ${selectedNewInstructor.adminCourseEquivalentLoad ?? 0} admin = ${newInstructorEffLoad}/${workloadLimits.maxCoursesPerLecturer})`}
                        </p>
                      )}
                    </div>
                  </div>

                  <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newCourse.isRemedial}
                      onChange={(e) =>
                        setNewCourse((c) => ({ ...c, isRemedial: e.target.checked }))
                      }
                      className="h-4 w-4 rounded border-slate-400 text-emerald-800"
                    />
                    <span>
                      {isAr ? 'مقرر استدراكي (مستبعد من المعدل التراكمي)' : 'Remedial Course (Excluded from GPA)'}
                    </span>
                  </label>

                  {/* Prerequisites Multi-Select Checklist */}
                  <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-800">
                        {isAr ? 'المتطلبات السابقة (اختياري)' : 'Prerequisites (Optional)'}
                      </span>
                      <span className="text-[11px] font-mono tabular-nums text-emerald-800 font-medium">
                        {newCourse.prerequisiteIds.length} {isAr ? 'محدد' : 'selected'}
                      </span>
                    </div>
                    <div className="relative">
                      <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                      <input
                        type="text"
                        value={prereqSearchQuery}
                        onChange={(e) => setPrereqSearchQuery(e.target.value)}
                        placeholder={isAr ? 'تصفية قائمة المتطلبات السابقة بالرمز أو الاسم...' : 'Filter prerequisites by code or title...'}
                        aria-label={isAr ? 'تصفية قائمة المتطلبات السابقة' : 'Filter prerequisite courses'}
                        className="w-full rounded-md border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs placeholder:text-slate-500"
                      />
                    </div>
                    <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
                      {courses
                        .filter((cand) => {
                          const pq = prereqSearchQuery.trim().toLowerCase();
                          if (!pq) return true;
                          return (
                            cand.code.toLowerCase().includes(pq) ||
                            cand.titleAr.toLowerCase().includes(pq) ||
                            cand.titleEn.toLowerCase().includes(pq)
                          );
                        })
                        .map((cand) => {
                          const checked = newCourse.prerequisiteIds.includes(cand.id);
                          return (
                            <label
                              key={cand.id}
                              className={`flex items-center justify-between gap-2 px-3 py-2 cursor-pointer transition-colors ${
                                checked ? 'bg-emerald-50/75 text-slate-900' : 'hover:bg-slate-50 text-slate-700'
                              }`}
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  aria-label={isAr ? `${cand.code} ${cand.titleAr}` : `${cand.code} ${cand.titleEn}`}
                                  onChange={() =>
                                    setNewCourse((c) => ({
                                      ...c,
                                      prerequisiteIds: c.prerequisiteIds.includes(cand.id)
                                        ? c.prerequisiteIds.filter((id) => id !== cand.id)
                                        : [...c.prerequisiteIds, cand.id],
                                    }))
                                  }
                                  className="h-4 w-4 rounded border-slate-400 text-emerald-800 shrink-0"
                                />
                                <span className="font-mono font-semibold text-slate-900 shrink-0">
                                  {cand.code}
                                </span>
                                <span className="truncate">{isAr ? cand.titleAr : cand.titleEn}</span>
                              </span>
                              <span className="font-mono text-[11px] text-slate-600 shrink-0">
                                {cand.credits} {isAr ? 'و' : 'cr'}
                              </span>
                            </label>
                          );
                        })}
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={creatingCourse}
                    onClick={() => setCreateCourseModalOpen(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingCourse || !newCourse.departmentId || newInstructorAtCap}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <Plus aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'إضافة المقرر للدليل' : 'Add Course to Catalog'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {/* TAB: Credit Transfer Equivalency Workspace */}
      {subTab === 'equivalency' && (
        <div className="space-y-6">
          {/* Header & Decree 501 Policy Bar */}
          <div className="rounded-lg border border-slate-200 bg-white px-5 py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-0.5">
                <h3 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <ArrowLeftRight aria-hidden="true" className="w-4 h-4 text-emerald-800 shrink-0" />
                  <span>
                    {isAr
                      ? 'نظام معادلة المقررات المحولة (القرار 501)'
                      : 'Credit Transfer Equivalency Management (Decree No. 501)'}
                  </span>
                </h3>
                <p className="text-xs text-slate-600">
                  {isAr
                    ? 'تقييم ومعادلة المقررات المنجزة في جامعات أخرى معتمدة واحتساب الساعات المعتمدة (TR) دون التأثير على المعدل التراكمي الداخلي.'
                    : 'Evaluate external graduate coursework against Al-Rifaq equivalents, sync credit-only (TR) earned hours, and preserve internal GPA isolation.'}
                </p>
              </div>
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
                  onClick={() => {
                    setFeedback(null);
                    setNewTransfer((prev) => ({
                      ...prev,
                      studentId: prev.studentId || students[0]?.id || '',
                      equivalentCourseId: prev.equivalentCourseId || coreCourseOptions[0]?.id || '',
                    }));
                    setCreateTransferModalOpen(true);
                  }}
                  className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0"
                >
                  <Plus aria-hidden="true" className="w-4 h-4 shrink-0" />
                  <span>{isAr ? 'طلب معادلة مقرر محول' : 'New Transfer Request'}</span>
                </button>
              </PermissionGate>
            </div>

            <div className="border-t border-slate-200 pt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] text-slate-700 font-mono tabular-nums">
              <span className="inline-flex items-center gap-1.5">
                <FileCheck2 aria-hidden="true" className="w-3.5 h-3.5 text-emerald-800" />
                <span>
                  {isAr
                    ? `الحد الأدنى للتقدير الخارجي: ≥ ${transferWorkspace?.rules.minExternalGrade ?? 70}%`
                    : `Min External Grade: ≥ ${transferWorkspace?.rules.minExternalGrade ?? 70}%`}
                </span>
              </span>
              <span className="text-slate-300">|</span>
              <span>
                {isAr
                  ? `الحد الأدنى لتطابق المفردات: ≥ ${transferWorkspace?.rules.minSyllabusMatchPct ?? 75}%`
                  : `Min Syllabus Match: ≥ ${transferWorkspace?.rules.minSyllabusMatchPct ?? 75}%`}
              </span>
              <span className="text-slate-300">|</span>
              <span>
                {isAr
                  ? `السقف الأعلى للمعادلة: ≤ ${transferWorkspace?.rules.maxProgramTransferPct ?? 50}% من وحدات البرنامج`
                  : `Program Transfer Cap: ≤ ${transferWorkspace?.rules.maxProgramTransferPct ?? 50}% of required credits`}
              </span>
              <span className="text-slate-300">|</span>
              <span className="text-emerald-800 font-semibold">
                {isAr ? 'الساعات المعتمدة فقط (TR) — مستبعد من المعدل' : 'Credit-Only (TR) — Excluded from GPA'}
              </span>
            </div>
          </div>

          {/* 4 KPI Cards */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-600">
                {isAr ? 'إجمالي الطلبات / قيد النظر' : 'Total / Pending Review'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {transferWorkspace?.summary.totalRequests ?? 0}
                <span className="ms-2 text-xs font-medium text-amber-800">
                  ({(transferWorkspace?.summary.pendingCount ?? 0) + (transferWorkspace?.summary.underReviewCount ?? 0)}{' '}
                  {isAr ? 'نشط' : 'active'})
                </span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-600">
                {isAr ? 'المعادلات والساعات المعتمدة' : 'Approved Cases & Hours'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-800">
                {transferWorkspace?.summary.approvedCount ?? 0} · {transferWorkspace?.summary.totalApprovedCredits ?? 0}{' '}
                <span className="text-xs font-normal text-slate-600">{isAr ? 'وحدة' : 'cr'}</span>
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-600">
                {isAr ? 'طلبة لديهم ملفات معادلة' : 'Students w/ Transfers'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {transferWorkspace?.summary.uniqueStudentsCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-600">
                {isAr ? 'طلبات مرفوضة أو ملغاة' : 'Rejected / Revoked'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-red-700">
                {transferWorkspace?.summary.rejectedOrRevokedCount ?? 0}
              </div>
            </div>
          </div>

          {/* 50% Transfer Cap Progress Strip */}
          {transferWorkspace && transferWorkspace.studentQuotas.length > 0 && (
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-semibold text-slate-900">
                  {isAr
                    ? 'رصيد وسقف المعادلة المتاح للطلبة (بحد أقصى 50% من وحدات البرنامج)'
                    : 'Student Transfer Quota & 50% Program Cap Tracking'}
                </h4>
                <span className="text-[11px] font-mono tabular-nums text-slate-600">
                  {transferWorkspace.studentQuotas.length} {isAr ? 'ملف طالب' : 'student records'}
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {transferWorkspace.studentQuotas.map((q) => {
                  const pct =
                    q.maxTransferableCredits > 0
                      ? Math.min(100, Math.round((q.approvedTransferCredits / q.maxTransferableCredits) * 100))
                      : 0;
                  return (
                    <div key={q.studentId} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {isAr ? q.studentNameAr : q.studentNameEn}
                          </div>
                          <div className="text-[11px] font-mono text-slate-600 truncate">
                            {q.registrationNo} · {isAr ? q.programNameAr : q.programNameEn}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => onSelectStudentProfile(q.studentId)}
                          className="text-[11px] font-medium text-emerald-800 hover:underline shrink-0"
                        >
                          {isAr ? 'الملف' : 'Profile'}
                        </button>
                      </div>
                      <div className="w-full h-2 bg-slate-200 rounded overflow-hidden">
                        <div
                          className="h-full bg-emerald-700 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-slate-700">
                        <span>
                          {isAr ? 'معتمد:' : 'Approved:'} <strong>{q.approvedTransferCredits}</strong> / {q.maxTransferableCredits}{' '}
                          {isAr ? 'و' : 'cr'}
                        </span>
                        <span>
                          {isAr ? 'متبقي:' : 'Remaining:'} <strong>{q.remainingTransferQuota}</strong> · {isAr ? 'إجمالي المنجز:' : 'Earned:'}{' '}
                          {q.earnedCredits}/{q.requiredCredits}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Detailed Equivalencies Table & Filter Bar */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
                {isAr
                  ? `سجل طلبات وقرارات معادلة المقررات (${filteredTransfers.length})`
                  : `Transfer Equivalency Registry (${filteredTransfers.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={transferSearch}
                    onChange={(e) => setTransferSearch(e.target.value)}
                    placeholder={isAr ? 'بحث بالطالب، الجامعة، المقرر، القرار...' : 'Search student, institution, course, decree...'}
                    aria-label={isAr ? 'بحث في سجل المعادلات' : 'Search transfer equivalencies'}
                    className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {transferSearch && (
                    <button
                      type="button"
                      onClick={() => setTransferSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={transferStudentFilter}
                  onChange={setTransferStudentFilter}
                  clearable
                  ariaLabel={isAr ? 'تصفية حسب الطالب' : 'Filter by student'}
                  className="w-52"
                  options={[
                    { value: '', label: isAr ? 'كل الطلبة' : 'All Students' },
                    ...transferStudentOptions,
                  ]}
                />
                <SearchableSelect
                  value={transferStatusFilter}
                  onChange={(v) => setTransferStatusFilter((v || 'ALL') as 'ALL' | TransferEquivalencyStatus)}
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
                  className="w-44"
                  options={[
                    { value: 'ALL', label: isAr ? 'كل الحالات' : 'All Statuses' },
                    { value: 'PENDING', label: isAr ? 'قيد الانتظار' : 'Pending' },
                    { value: 'UNDER_DEPT_REVIEW', label: isAr ? 'مراجعة القسم العلمي' : 'Dept Review' },
                    { value: 'APPROVED', label: isAr ? 'معتمد (TR)' : 'Approved (TR)' },
                    { value: 'REJECTED', label: isAr ? 'مرفوض' : 'Rejected' },
                    { value: 'REVOKED', label: isAr ? 'ملغى' : 'Revoked' },
                  ]}
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب والبرنامج' : 'Student & Program'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر المحول (الجهة المانحة)' : 'Source Course & Institution'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر المكافئ والساعات' : 'Equivalent Course & Credits'}</th>
                    <th scope="col" className="py-2.5 px-4 text-center">{isAr ? 'التطابق / الدرجة' : 'Match / Grade'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الحالة والقرار' : 'Status & Decree'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTransfers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-600">
                        {isAr ? 'لا توجد طلبات معادلة مطابقة لمعايير البحث.' : 'No transfer equivalency records match the filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredTransfers.map((item) => {
                      const statusStyle =
                        item.status === 'APPROVED'
                          ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                          : item.status === 'UNDER_DEPT_REVIEW'
                            ? 'border-sky-300 bg-sky-50 text-sky-900'
                            : item.status === 'PENDING'
                              ? 'border-amber-300 bg-amber-50 text-amber-900'
                              : 'border-red-300 bg-red-50 text-red-900';
                      const statusLabel =
                        item.status === 'APPROVED'
                          ? isAr ? 'معتمد (TR)' : 'Approved (TR)'
                          : item.status === 'UNDER_DEPT_REVIEW'
                            ? isAr ? 'مراجعة اللجنة العلمية' : 'Dept Review'
                            : item.status === 'PENDING'
                              ? isAr ? 'مسجل / قيد الانتظار' : 'Pending'
                              : item.status === 'REJECTED'
                                ? isAr ? 'مرفوض لائحياً' : 'Rejected'
                                : isAr ? 'ملغى' : 'Revoked';

                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">
                              {isAr ? item.studentNameAr : item.studentNameEn}
                            </div>
                            <div className="font-mono text-[11px] text-slate-600">
                              {item.registrationNo} · {isAr ? item.programNameAr : item.programNameEn}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              <span className="font-mono text-slate-700 me-1.5">{item.sourceCourseCode}</span>
                              {isAr ? item.sourceCourseTitleAr : item.sourceCourseTitleEn}
                            </div>
                            <div className="text-[11px] text-slate-600">
                              {isAr ? item.sourceInstitutionAr : item.sourceInstitutionEn} ({item.sourceCountry}) · {item.sourceCompletionYear}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              {item.sourceProgram} · {item.sourceCredits} {isAr ? 'و' : 'cr'}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-medium text-slate-900">
                              <span className="font-mono font-semibold text-emerald-900 me-1.5">
                                {item.equivalentCourseCode}
                              </span>
                              {isAr ? item.equivalentCourseTitleAr : item.equivalentCourseTitleEn}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums text-slate-700 mt-0.5">
                              {isAr ? 'الساعات المحتسبة:' : 'Credited:'}{' '}
                              <strong>{item.creditedHours}</strong> / {item.equivalentCourseCredits}{' '}
                              {isAr ? 'وحدة (TR)' : 'cr (TR)'}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-center font-mono tabular-nums">
                            <div
                              className={
                                item.syllabusMatchPct >= 75
                                  ? 'text-emerald-800 font-semibold'
                                  : 'text-red-700 font-semibold'
                              }
                            >
                              {item.syllabusMatchPct}% {isAr ? 'تطابق' : 'match'}
                            </div>
                            <div
                              className={
                                item.sourceGrade >= 70
                                  ? 'text-[11px] text-slate-700'
                                  : 'text-[11px] text-red-700 font-semibold'
                              }
                            >
                              {item.sourceGrade}% {isAr ? 'درجة' : 'grade'}
                            </div>
                          </td>
                          <td className="py-3 px-4 space-y-1">
                            <span
                              className={`inline-block rounded border px-2 py-0.5 text-[11px] font-semibold ${statusStyle}`}
                            >
                              {statusLabel}
                            </span>
                            {item.decreeRef && (
                              <div className="font-mono text-[11px] text-slate-700">
                                {item.decreeRef}
                              </div>
                            )}
                            {item.rejectionReason && (
                              <div className="text-[11px] text-red-700 max-w-xs line-clamp-2">
                                {item.rejectionReason}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-4">
                            <button
                              type="button"
                              onClick={() => {
                                setFeedback(null);
                                setSelectedTransfer(item);
                                setEvalDecreeRef(item.decreeRef || '');
                                setEvalReason(item.rejectionReason || '');
                                setEvalCommitteeNotes(item.committeeNotes || '');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                            >
                              <FileCheck2 aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'التفاصيل والتقييم' : 'Details & Evaluate'}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Modal: New Credit Transfer Equivalency Request */}
          {createTransferModalOpen && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="create-transfer-modal-title"
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
            >
              <form
                onSubmit={handleCreateTransferRequest}
                className="w-full max-w-2xl rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] sm:max-h-[90vh] flex flex-col pb-safe"
              >
                <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
                  <h4 id="create-transfer-modal-title" className="text-sm font-semibold text-slate-900">
                    {isAr ? 'تسجيل طلب معادلة مقرر محول' : 'New Credit Transfer Equivalency Request'}
                  </h4>
                  <button
                    type="button"
                    onClick={() => setCreateTransferModalOpen(false)}
                    className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                    aria-label={isAr ? 'إغلاق' : 'Close'}
                  >
                    <X aria-hidden="true" className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto text-xs">
                  <div>
                    <label className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'الطالب المعني' : 'Graduate Student'}
                    </label>
                    <SearchableSelect
                      value={newTransfer.studentId}
                      onChange={(val) => setNewTransfer((p) => ({ ...p, studentId: val }))}
                      options={transferStudentOptions}
                      ariaLabel={isAr ? 'اختر الطالب' : 'Select Student'}
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="teq-src-inst-ar" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'الجامعة / المؤسسة المحول منها (عربي)' : 'Source Institution (Arabic)'}
                      </label>
                      <input
                        id="teq-src-inst-ar"
                        type="text"
                        required
                        value={newTransfer.sourceInstitutionAr}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceInstitutionAr: e.target.value }))}
                        placeholder={isAr ? 'مثال: جامعة طرابلس' : 'e.g. University of Tripoli'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-src-inst-en" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'الجامعة المحول منها (إنجليزي)' : 'Source Institution (English)'}
                      </label>
                      <input
                        id="teq-src-inst-en"
                        type="text"
                        value={newTransfer.sourceInstitutionEn}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceInstitutionEn: e.target.value }))}
                        placeholder="University of Tripoli"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-src-prog" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'البرنامج الأكاديمي السابق' : 'Source Program'}
                      </label>
                      <input
                        id="teq-src-prog"
                        type="text"
                        required
                        value={newTransfer.sourceProgram}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceProgram: e.target.value }))}
                        placeholder={isAr ? 'ماجستير هندسة مدنية' : 'M.Sc. Civil Engineering'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="teq-src-country" className="block font-medium text-slate-700 mb-1">
                          {isAr ? 'الدولة' : 'Country'}
                        </label>
                        <input
                          id="teq-src-country"
                          type="text"
                          value={newTransfer.sourceCountry}
                          onChange={(e) => setNewTransfer((p) => ({ ...p, sourceCountry: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2"
                        />
                      </div>
                      <div>
                        <label htmlFor="teq-src-year" className="block font-medium text-slate-700 mb-1">
                          {isAr ? 'سنة الإتمام' : 'Year'}
                        </label>
                        <input
                          id="teq-src-year"
                          type="text"
                          required
                          value={newTransfer.sourceCompletionYear}
                          onChange={(e) => setNewTransfer((p) => ({ ...p, sourceCompletionYear: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                        />
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
                    <div>
                      <label htmlFor="teq-src-course-code" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'رمز المقرر المحول' : 'Source Course Code'}
                      </label>
                      <input
                        id="teq-src-course-code"
                        type="text"
                        required
                        value={newTransfer.sourceCourseCode}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceCourseCode: e.target.value }))}
                        placeholder="CE-610"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="teq-src-course-title" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'اسم المقرر المحول (عربي)' : 'Source Course Title (Arabic)'}
                      </label>
                      <input
                        id="teq-src-course-title"
                        type="text"
                        required
                        value={newTransfer.sourceCourseTitleAr}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceCourseTitleAr: e.target.value }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-src-credits" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'وحدات المقرر المحول' : 'Source Credits'}
                      </label>
                      <input
                        id="teq-src-credits"
                        type="number"
                        min={1}
                        max={6}
                        required
                        value={newTransfer.sourceCredits}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceCredits: Number(e.target.value) }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-src-grade" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'الدرجة المئوية (%)' : 'External Grade (%)'}
                      </label>
                      <input
                        id="teq-src-grade"
                        type="number"
                        step="0.5"
                        min={0}
                        max={100}
                        required
                        value={newTransfer.sourceGrade}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, sourceGrade: Number(e.target.value) }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-syllabus-match" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'تطابق المفردات (%)' : 'Syllabus Match (%)'}
                      </label>
                      <input
                        id="teq-syllabus-match"
                        type="number"
                        min={0}
                        max={100}
                        required
                        value={newTransfer.syllabusMatchPct}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, syllabusMatchPct: Number(e.target.value) }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 border-t border-slate-200 pt-3">
                    <div className="sm:col-span-2">
                      <label htmlFor="teq-equiv-course" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'المقرر المكافئ في جامعة الرفاق' : 'Equivalent Al-Rifaq Core Course'}
                      </label>
                      <select
                        id="teq-equiv-course"
                        required
                        value={newTransfer.equivalentCourseId}
                        onChange={(e) => {
                          const selected = coreCourseOptions.find((c) => c.id === e.target.value);
                          setNewTransfer((p) => ({
                            ...p,
                            equivalentCourseId: e.target.value,
                            creditedHours: selected
                              ? Math.min(p.sourceCredits, selected.credits)
                              : p.creditedHours,
                          }));
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                      >
                        {coreCourseOptions.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.code} — {isAr ? c.titleAr : c.titleEn} ({c.credits} {isAr ? 'و' : 'cr'})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="teq-credited-hours" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'الساعات المعادلة المحتسبة' : 'Credited Hours'}
                      </label>
                      <input
                        id="teq-credited-hours"
                        type="number"
                        min={1}
                        max={6}
                        required
                        value={newTransfer.creditedHours}
                        onChange={(e) => setNewTransfer((p) => ({ ...p, creditedHours: Number(e.target.value) }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono tabular-nums"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="teq-committee-notes" className="block font-medium text-slate-700 mb-1">
                      {isAr ? 'ملاحظات لجنة المعادلة (اختياري)' : 'Committee Notes (Optional)'}
                    </label>
                    <textarea
                      id="teq-committee-notes"
                      rows={2}
                      value={newTransfer.committeeNotes}
                      onChange={(e) => setNewTransfer((p) => ({ ...p, committeeNotes: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2"
                    />
                  </div>
                </div>

                <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    disabled={creatingTransfer}
                    onClick={() => setCreateTransferModalOpen(false)}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {isAr ? 'إلغاء' : 'Cancel'}
                  </button>
                  <button
                    type="submit"
                    disabled={creatingTransfer || !newTransfer.studentId || !newTransfer.equivalentCourseId}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                  >
                    <Plus aria-hidden="true" className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تسجيل طلب المعادلة' : 'Submit Equivalency Request'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}

          {/* Modal: Detailed Inspection & Decree 501 Evaluation */}
          {selectedTransfer && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="eval-transfer-modal-title"
              className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
            >
              <div className="w-full max-w-3xl rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] sm:max-h-[92vh] flex flex-col pb-safe">
                <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
                  <div>
                    <h4 id="eval-transfer-modal-title" className="text-sm font-semibold text-slate-900">
                      {isAr
                        ? `التدقيق العلمي وقرار المعادلة: ${selectedTransfer.sourceCourseCode} ↔ ${selectedTransfer.equivalentCourseCode}`
                        : `Equivalency Inspection & Evaluation: ${selectedTransfer.sourceCourseCode} ↔ ${selectedTransfer.equivalentCourseCode}`}
                    </h4>
                    <p className="text-[11px] font-mono text-slate-600">
                      {selectedTransfer.registrationNo} · {isAr ? selectedTransfer.studentNameAr : selectedTransfer.studentNameEn}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedTransfer(null)}
                    className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-100"
                    aria-label={isAr ? 'إغلاق' : 'Close'}
                  >
                    <X aria-hidden="true" className="w-4 h-4" />
                  </button>
                </div>

                <div className="p-5 space-y-4 overflow-y-auto text-xs">
                  {/* Side-by-side comparison */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                        {isAr ? 'المقرر المحول من الجامعة المانحة' : 'External Source Course'}
                      </div>
                      <div className="text-sm font-semibold text-slate-900">
                        {selectedTransfer.sourceCourseCode} — {isAr ? selectedTransfer.sourceCourseTitleAr : selectedTransfer.sourceCourseTitleEn}
                      </div>
                      <div className="text-slate-700">
                        {isAr ? selectedTransfer.sourceInstitutionAr : selectedTransfer.sourceInstitutionEn} ({selectedTransfer.sourceCountry})
                      </div>
                      <div className="text-slate-600">{selectedTransfer.sourceProgram}</div>
                      <div className="pt-1 font-mono tabular-nums text-slate-800 flex flex-wrap gap-3">
                        <span>{isAr ? 'الوحدات:' : 'Credits:'} <strong>{selectedTransfer.sourceCredits}</strong></span>
                        <span>{isAr ? 'الدرجة:' : 'Grade:'} <strong>{selectedTransfer.sourceGrade}%</strong></span>
                        <span>{isAr ? 'سنة الإتمام:' : 'Year:'} <strong>{selectedTransfer.sourceCompletionYear}</strong></span>
                      </div>
                    </div>

                    <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-1.5">
                      <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-800">
                        {isAr ? 'المقرر المكافئ في جامعة الرفاق' : 'Equivalent Al-Rifaq Course'}
                      </div>
                      <div className="text-sm font-semibold text-slate-900">
                        {selectedTransfer.equivalentCourseCode} — {isAr ? selectedTransfer.equivalentCourseTitleAr : selectedTransfer.equivalentCourseTitleEn}
                      </div>
                      <div className="text-slate-700">
                        {isAr ? selectedTransfer.departmentNameAr : selectedTransfer.departmentNameEn} · {isAr ? selectedTransfer.programNameAr : selectedTransfer.programNameEn}
                      </div>
                      <div className="pt-1 font-mono tabular-nums text-slate-800 flex flex-wrap gap-3">
                        <span>{isAr ? 'وحدات المكافئ:' : 'Course Cr:'} <strong>{selectedTransfer.equivalentCourseCredits}</strong></span>
                        <span>{isAr ? 'الساعات المحتسبة:' : 'Credited (TR):'} <strong>{selectedTransfer.creditedHours}</strong></span>
                        <span>{isAr ? 'التطابق:' : 'Match:'} <strong>{selectedTransfer.syllabusMatchPct}%</strong></span>
                      </div>
                    </div>
                  </div>

                  {/* Decree 501 Eligibility Checklist */}
                  {(() => {
                    const quota = transferWorkspace?.studentQuotas.find(
                      (q) => q.studentId === selectedTransfer.studentId
                    );
                    const gradeOk = selectedTransfer.sourceGrade >= (transferWorkspace?.rules.minExternalGrade ?? 70);
                    const syllabusOk = selectedTransfer.syllabusMatchPct >= (transferWorkspace?.rules.minSyllabusMatchPct ?? 75);
                    const nonRemedialOk = !selectedTransfer.equivalentCourseIsRemedial;
                    const quotaOk = quota
                      ? selectedTransfer.status === 'APPROVED' || quota.remainingTransferQuota >= selectedTransfer.creditedHours
                      : true;

                    return (
                      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
                        <div className="font-semibold text-slate-900">
                          {isAr ? 'ضوابط الاعتماد وفق القرار رقم (501)' : 'Decree No. 501 Eligibility Checklist'}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono tabular-nums">
                          <div className={`rounded border px-3 py-2 ${gradeOk ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`}>
                            {gradeOk ? '✓' : '✕'} {isAr ? `الدرجة الخارجية (${selectedTransfer.sourceGrade}% ≥ 70%)` : `External Grade (${selectedTransfer.sourceGrade}% ≥ 70%)`}
                          </div>
                          <div className={`rounded border px-3 py-2 ${syllabusOk ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`}>
                            {syllabusOk ? '✓' : '✕'} {isAr ? `تطابق المفردات (${selectedTransfer.syllabusMatchPct}% ≥ 75%)` : `Syllabus Match (${selectedTransfer.syllabusMatchPct}% ≥ 75%)`}
                          </div>
                          <div className={`rounded border px-3 py-2 ${nonRemedialOk ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`}>
                            {nonRemedialOk ? '✓' : '✕'} {isAr ? 'مقرر تخصص أساسي غير استدراكي' : 'Non-Remedial Core Course'}
                          </div>
                          <div className={`rounded border px-3 py-2 ${quotaOk ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-red-300 bg-red-50 text-red-900'}`}>
                            {quotaOk ? '✓' : '✕'}{' '}
                            {quota
                              ? isAr
                                ? `الرصيد المتاح (${quota.remainingTransferQuota} وحدة متبقية من حد ${quota.maxTransferableCredits})`
                                : `Quota Available (${quota.remainingTransferQuota} cr remaining of ${quota.maxTransferableCredits})`
                              : isAr
                                ? 'ضمن سقف 50% من وحدات البرنامج'
                                : 'Within 50% program cap'}
                          </div>
                        </div>
                      </div>
                    );
                  })()}

                  {/* Evaluation Inputs & Actions */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="teq-eval-decree" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'رقم القرار الرسمي للاعتماد' : 'Official Decree Reference (Required for Approval)'}
                      </label>
                      <input
                        id="teq-eval-decree"
                        type="text"
                        value={evalDecreeRef}
                        onChange={(e) => setEvalDecreeRef(e.target.value)}
                        placeholder="DEC-501-TEQ-2026-01"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="teq-eval-reason" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'سبب الرفض أو الإلغاء (عند الرفض/الإلغاء)' : 'Rejection / Revocation Reason (5+ chars)'}
                      </label>
                      <input
                        id="teq-eval-reason"
                        type="text"
                        value={evalReason}
                        onChange={(e) => setEvalReason(e.target.value)}
                        placeholder={isAr ? 'سبب لائحي أو عدم تطابق...' : 'Statutory reason...'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label htmlFor="teq-eval-notes" className="block font-medium text-slate-700 mb-1">
                        {isAr ? 'ملاحظات وتوصية اللجنة العلمية' : 'Scientific Committee Notes'}
                      </label>
                      <textarea
                        id="teq-eval-notes"
                        rows={2}
                        value={evalCommitteeNotes}
                        onChange={(e) => setEvalCommitteeNotes(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2"
                      />
                    </div>
                  </div>
                </div>

                <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedTransfer(null)}
                    className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                  >
                    {isAr ? 'إغلاق' : 'Close'}
                  </button>
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedTransfer.status === 'PENDING' && (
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
                          disabled={evaluatingTransfer}
                          onClick={() => handleEvaluateTransfer('MARK_UNDER_REVIEW')}
                          className="rounded-lg border border-sky-700 bg-sky-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-sky-800 disabled:opacity-50"
                        >
                          {isAr ? 'إحالة للتقييم العلمي' : 'Send to Dept Review'}
                        </button>
                      </PermissionGate>
                    )}

                    {(selectedTransfer.status === 'PENDING' || selectedTransfer.status === 'UNDER_DEPT_REVIEW') && (
                      <PermissionGate
                        allowedRoles={[
                          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                          RoleCode.HEAD_OF_DEPARTMENT,
                        ]}
                        requiredPermission="COURSE_CATALOG_MANAGE"
                      >
                        <button
                          type="button"
                          disabled={evaluatingTransfer}
                          onClick={() => handleEvaluateTransfer('REJECT')}
                          className="rounded-lg border border-red-300 bg-red-50 px-3.5 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50"
                        >
                          {isAr ? 'رفض المعادلة' : 'Reject'}
                        </button>
                        <button
                          type="button"
                          disabled={evaluatingTransfer}
                          onClick={() => handleEvaluateTransfer('APPROVE')}
                          className="rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                        >
                          {isAr ? 'اعتماد المعادلة واحتساب الساعات' : 'Approve & Credit Hours'}
                        </button>
                      </PermissionGate>
                    )}

                    {selectedTransfer.status === 'APPROVED' && (
                      <PermissionGate
                        allowedRoles={[
                          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                          RoleCode.HEAD_OF_DEPARTMENT,
                        ]}
                        requiredPermission="COURSE_CATALOG_MANAGE"
                      >
                        <button
                          type="button"
                          disabled={evaluatingTransfer}
                          onClick={() => handleEvaluateTransfer('REVOKE')}
                          className="rounded-lg border border-red-700 bg-red-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                        >
                          {isAr ? 'إلغاء المعادلة المعتمدة' : 'Revoke Equivalency'}
                        </button>
                      </PermissionGate>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Smart Attendance & Decree 501 Sync */}
      {subTab === 'attendance' && (
        <AttendanceConsole
          onDataChanged={() => {
            loadConsoleData();
            onDataChanged();
          }}
          onSelectStudentProfile={onSelectStudentProfile}
        />
      )}

      {/* TAB 4: Financial Fee Management, Imposition & Clearance */}
      {subTab === 'finance' && (
        <FinancialFeeManagementWorkspace
          students={students}
          programs={programs}
          governedTerms={governedTerms}
          tuitionWorkspace={tuitionWorkspace}
          financeHistory={financeHistory}
          onRefresh={loadConsoleData}
          onDataChanged={onDataChanged}
          onOpenFinancialHoldModal={openFinancialHoldModal}
          onNotify={setFeedback}
          initialSectionTab={initialFinanceSectionTab}
        />
      )}
    </div>
  );
};
