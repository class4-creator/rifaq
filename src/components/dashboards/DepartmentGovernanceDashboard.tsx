import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  BookOpen,
  Building2,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileDown,
  FileText,
  GitBranch,
  Mail,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Trash2,
  UserCheck,
  UserPlus,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { FallRetakeReadinessCard } from './FallRetakeReadinessCard';
import {
  COMMITTEE_ROLE_LABELS,
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  LIFECYCLE_TRANSITION_CATALOG,
  LifecycleTransitionRuleMeta,
  MASTERS_MIDTERM_EVAL_LABELS,
  SCHEDULE_EVENT_TYPE_LABELS,
  SCHEDULE_STATUS_LABELS,
  UI_TEXT,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  DefenseSchedulingDocumentItem,
  DefenseSchedulingDocumentMode,
  DegreeTrack,
  DepartmentGovernanceResponse,
  DepartmentGovernanceStudentItem,
  DepartmentGovernanceThesisItem,
  MasterMidtermEvalStatus,
  RoleCode,
  ScheduleConflictPreviewResponse,
  ScheduledSessionEventType,
  StudentLifecycleState,
} from '../../types/sis';
import { mergeVisualIdentity } from '../../utils/branding';
import { buildDefensePdfFileName, exportElementAsA4Pdf } from '../../utils/defensePdfExport';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { canPerformAction, hasRoleOrBase } from '../../utils/rbac';
import { DefenseSchedulingFormPrintSheet } from '../reports/DefenseSchedulingFormPrintSheet';
import { CampusRoomsDirectory } from '../terms/CampusRoomsDirectory';
import { ScheduleConflictSidePanel } from '../terms/ScheduleConflictSidePanel';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { DefenseHallFloorPlan } from './DefenseHallFloorPlan';
import { ThesisMilestoneReviewQueue } from './ThesisMilestoneReviewQueue';

type GovernanceSection = 'milestones' | 'supervisors' | 'theses' | 'milestone_queue' | 'defense';

type MilestoneStageFilter =
  | 'ALL'
  | 'COURSEWORK'
  | 'COMPREHENSIVE_EXAM_PENDING'
  | 'THESIS_PROPOSAL_PENDING'
  | 'ACTIVE_RESEARCH'
  | 'DEFENSE_STAGE'
  | 'SUSPENDED_INTERRUPTED'
  | 'GRADUATED';

type ThesisTrackerFilter =
  | 'ALL'
  | 'READY_FOR_DEFENSE'
  | 'MIDTERM_PENDING'
  | 'MISSING_REPORT'
  | 'PLAGIARISM_ALERT'
  | 'PROPOSAL_PENDING';

interface DepartmentGovernanceDashboardProps {
  onOpenStudentProfile: (studentId: string) => void;
  onOpenLifecycle: (studentId: string) => void;
  onDataChanged: () => void;
}

export const DepartmentGovernanceDashboard: React.FC<DepartmentGovernanceDashboardProps> = ({
  onOpenStudentProfile,
  onOpenLifecycle,
  onDataChanged,
}) => {
  const { locale, actor, publicData, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];

  const [data, setData] = useState<DepartmentGovernanceResponse | null>(null);
  const [selectedDeptId, setSelectedDeptId] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const [activeSection, setActiveSection] = useState<GovernanceSection>('milestones');

  // Section 1: Lifecycle milestones filters & inline transition modal
  const [milestoneFilter, setMilestoneFilter] = useState<MilestoneStageFilter>('ALL');
  const [milestoneSearch, setMilestoneSearch] = useState('');
  const [transitionModalStudent, setTransitionModalStudent] =
    useState<DepartmentGovernanceStudentItem | null>(null);
  const [selectedTransitionRule, setSelectedTransitionRule] =
    useState<LifecycleTransitionRuleMeta | null>(null);
  const [transitionDecreeRef, setTransitionDecreeRef] = useState('');
  const [transitionNotes, setTransitionNotes] = useState('');

  // Section 2: Supervisor assignments state
  const [supTargetStudentId, setSupTargetStudentId] = useState('');
  const [supTitleAr, setSupTitleAr] = useState('');
  const [supTitleEn, setSupTitleEn] = useState('');
  const [supPrimaryId, setSupPrimaryId] = useState('');
  const [supCoId, setSupCoId] = useState('');
  const [supRoleType, setSupRoleType] = useState<'PRIMARY' | 'CO_SUPERVISOR'>('PRIMARY');
  const [supAssignUserId, setSupAssignUserId] = useState('');
  const [supDecreeRef, setSupDecreeRef] = useState('');
  const [supApproveProposal, setSupApproveProposal] = useState(true);

  // Section 3: Thesis progress tracking state
  const [thesisFilter, setThesisFilter] = useState<ThesisTrackerFilter>('ALL');
  const [thesisSearch, setThesisSearch] = useState('');
  const [reportModalThesis, setReportModalThesis] =
    useState<DepartmentGovernanceThesisItem | null>(null);
  const [reportTerm, setReportTerm] = useState(publicData?.activeTerm?.labelAr || '');
  const [reportCompletionPct, setReportCompletionPct] = useState(50);
  const [reportSatisfactory, setReportSatisfactory] = useState(true);
  const [reportRemarksAr, setReportRemarksAr] = useState('');
  const [reportRemarksEn, setReportRemarksEn] = useState('');

  const [plagiarismModalThesis, setPlagiarismModalThesis] =
    useState<DepartmentGovernanceThesisItem | null>(null);
  const [plagiarismPctInput, setPlagiarismPctInput] = useState(10);
  const [plagiarismMarkReady, setPlagiarismMarkReady] = useState(true);

  const [midtermModalThesis, setMidtermModalThesis] =
    useState<DepartmentGovernanceThesisItem | null>(null);
  const [midtermStatusInput, setMidtermStatusInput] = useState<
    'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED'
  >('PASSED');
  const [midtermScoreInput, setMidtermScoreInput] = useState('');
  const [midtermDateInput, setMidtermDateInput] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [midtermDecreeInput, setMidtermDecreeInput] = useState('');
  const [midtermRemarksArInput, setMidtermRemarksArInput] = useState('');
  const [midtermRemarksEnInput, setMidtermRemarksEnInput] = useState('');

  // Section 4: Defense Committee & Room Scheduling state
  const [defenseFilter, setDefenseFilter] = useState<'ALL' | 'READY' | 'INCOMPLETE'>('ALL');
  const [schedFormOpen, setSchedFormOpen] = useState(false);
  const [schedEventType, setSchedEventType] =
    useState<ScheduledSessionEventType>('THESIS_VIVA');
  const [schedRoomId, setSchedRoomId] = useState('');
  const [schedStudentId, setSchedStudentId] = useState('');
  const [schedLeadFacultyId, setSchedLeadFacultyId] = useState('');
  const [schedTitleAr, setSchedTitleAr] = useState('');
  const [schedTitleEn, setSchedTitleEn] = useState('');
  const [schedDate, setSchedDate] = useState(() => {
    const d = new Date(Date.now() + 7 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [schedStartTime, setSchedStartTime] = useState('10:00');
  const [schedEndTime, setSchedEndTime] = useState('12:00');
  const [schedAttendees, setSchedAttendees] = useState(20);
  const [schedDecreeRef, setSchedDecreeRef] = useState('DEC-501-VIVA-2026');
  const [schedNotes, setSchedNotes] = useState('');
  const [schedConflictPreview, setSchedConflictPreview] =
    useState<ScheduleConflictPreviewResponse | null>(null);
  const [schedConflictLoading, setSchedConflictLoading] = useState(false);
  const [roomsDirectoryOpen, setRoomsDirectoryOpen] = useState(false);

  // Section 4B: Electronic Defense Committee Form, Email Dispatch & Floor Plan state
  const [committeeFormOpen, setCommitteeFormOpen] = useState(false);
  const [committeeFormThesisId, setCommitteeFormThesisId] = useState('');
  const [committeeFormMode, setCommitteeFormMode] =
    useState<DefenseSchedulingDocumentMode>('FORMAL_DEFENSE_ORDER');
  const [committeeFormScheduleId, setCommitteeFormScheduleId] = useState('');
  const [committeeFormRoomId, setCommitteeFormRoomId] = useState('');
  const [committeeFormDate, setCommitteeFormDate] = useState(() => {
    const d = new Date(Date.now() + 14 * 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [committeeFormStartTime, setCommitteeFormStartTime] = useState('10:00');
  const [committeeFormEndTime, setCommitteeFormEndTime] = useState('12:00');
  const [committeeFormAttendees, setCommitteeFormAttendees] = useState(25);
  const [committeeFormDecreeRef, setCommitteeFormDecreeRef] = useState('DEC-501-VIVA-2026');
  const [committeeFormCouncilRef, setCommitteeFormCouncilRef] = useState('');
  const [committeeFormNotesAr, setCommitteeFormNotesAr] = useState('');
  const [committeeFormNotesEn, setCommitteeFormNotesEn] = useState('');
  const [committeeFormMemberEmails, setCommitteeFormMemberEmails] = useState<Record<string, string>>(
    {}
  );
  const [committeeFormSendEmails, setCommitteeFormSendEmails] = useState(true);
  const [committeeFormNotifyStudent, setCommitteeFormNotifyStudent] = useState(true);
  const [committeeConflictPreview, setCommitteeConflictPreview] =
    useState<ScheduleConflictPreviewResponse | null>(null);
  const [committeeConflictLoading, setCommitteeConflictLoading] = useState(false);

  const [floorPlanInspectRoomId, setFloorPlanInspectRoomId] = useState('');
  const [floorPlanInspectAttendees, setFloorPlanInspectAttendees] = useState(25);
  const [floorPlanInspectThesisId, setFloorPlanInspectThesisId] = useState('');
  const [previewDocModal, setPreviewDocModal] = useState<DefenseSchedulingDocumentItem | null>(null);
  const [exportingPdfHash, setExportingPdfHash] = useState<string | null>(null);
  const [pdfRenderTargetDoc, setPdfRenderTargetDoc] =
    useState<DefenseSchedulingDocumentItem | null>(null);
  const pdfExportContainerRef = useRef<HTMLDivElement | null>(null);

  const loadGovernanceData = useCallback(
    async (deptOverride?: string) => {
      if (!actor) return;
      setLoading(true);
      setError(null);
      try {
        const targetDept = deptOverride !== undefined ? deptOverride : selectedDeptId;
        const query = targetDept ? `?departmentId=${encodeURIComponent(targetDept)}` : '';
        const res = await apiFetch<DepartmentGovernanceResponse>(
          `/api/v1/grad-studies/department-governance${query}`
        );
        if (!res.ok) {
          setError(
            res.errorMessage ||
              (isAr
                ? 'تعذر تحميل بيانات حوكمة القسم العلمي.'
                : 'Failed to load Department Governance workspace.')
          );
          return;
        }
        setData(res.data);
        if (!targetDept && res.data.department?.id) {
          setSelectedDeptId(res.data.department.id);
        }
        if (!schedRoomId && res.data.rooms.length > 0) {
          setSchedRoomId(res.data.rooms[0].id);
        }
        if (!committeeFormRoomId && res.data.rooms.length > 0) {
          setCommitteeFormRoomId(res.data.rooms[0].id);
        }
        if (!floorPlanInspectRoomId && res.data.rooms.length > 0) {
          setFloorPlanInspectRoomId(res.data.rooms[0].id);
        }
        if (!committeeFormThesisId && res.data.theses.length > 0) {
          const preferred =
            res.data.theses.find((th) => th.committeeSummary.isDecree501Complete) ||
            res.data.theses[0];
          setCommitteeFormThesisId(preferred.id);
        }
        if (!floorPlanInspectThesisId && res.data.theses.length > 0) {
          setFloorPlanInspectThesisId(res.data.theses[0].id);
        }
        if (!supTargetStudentId && res.data.students.length > 0) {
          const candidate =
            res.data.students.find(
              (s) =>
                [
                  StudentLifecycleState.THESIS_PROPOSAL_PENDING,
                  StudentLifecycleState.ACTIVE_RESEARCH,
                ].includes(s.currentState) && !s.hasPrimarySupervisor
            ) ||
            res.data.students.find(
              (s) =>
                s.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING ||
                s.currentState === StudentLifecycleState.ACTIVE_RESEARCH
            ) ||
            res.data.students[0];
          setSupTargetStudentId(candidate.id);
        }
      } catch {
        setError(
          isAr
            ? 'تعذر الاتصال بالخادم أثناء تحميل لوحة القسم.'
            : 'Network error loading Department Governance workspace.'
        );
      } finally {
        setLoading(false);
      }
    },
    [actor, apiFetch, isAr, schedRoomId, selectedDeptId, supTargetStudentId]
  );

  useEffect(() => {
    loadGovernanceData();
  }, [loadGovernanceData]);

  useEffect(() => {
    if (!reportTerm && publicData?.activeTerm?.labelAr) {
      setReportTerm(publicData.activeTerm.labelAr);
    }
  }, [publicData?.activeTerm?.labelAr, reportTerm]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || busy) return;
      if (previewDocModal) setPreviewDocModal(null);
      else if (transitionModalStudent) setTransitionModalStudent(null);
      else if (reportModalThesis) setReportModalThesis(null);
      else if (plagiarismModalThesis) setPlagiarismModalThesis(null);
      else if (midtermModalThesis) setMidtermModalThesis(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    busy,
    midtermModalThesis,
    plagiarismModalThesis,
    previewDocModal,
    reportModalThesis,
    transitionModalStudent,
  ]);

  // Real-time room/student/committee conflict pre-check when Electronic Defense Form creates a new Viva slot
  useEffect(() => {
    if (
      !committeeFormOpen ||
      committeeFormMode !== 'FORMAL_DEFENSE_ORDER' ||
      Boolean(committeeFormScheduleId) ||
      !committeeFormRoomId ||
      !committeeFormDate ||
      !committeeFormStartTime ||
      !committeeFormEndTime
    ) {
      setCommitteeConflictPreview(null);
      setCommitteeConflictLoading(false);
      return;
    }
    const targetThesis = (data?.theses ?? []).find((tItem) => tItem.id === committeeFormThesisId);
    const primarySup = targetThesis?.supervisors.find((s) => s.roleType === 'PRIMARY');
    let active = true;
    setCommitteeConflictLoading(true);
    const params = new URLSearchParams({
      roomId: committeeFormRoomId,
      eventDate: committeeFormDate,
      startTime: committeeFormStartTime,
      endTime: committeeFormEndTime,
    });
    if (targetThesis?.id) params.set('thesisId', targetThesis.id);
    if (targetThesis?.studentId) params.set('studentId', targetThesis.studentId);
    if (primarySup?.supervisorUserId) params.set('leadFacultyUserId', primarySup.supervisorUserId);

    apiFetch<ScheduleConflictPreviewResponse>(
      `/api/v1/grad-studies/exam-schedules/conflicts?${params.toString()}`
    ).then((res) => {
      if (!active) return;
      setCommitteeConflictLoading(false);
      if (res.ok) {
        setCommitteeConflictPreview(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [
    apiFetch,
    committeeFormDate,
    committeeFormEndTime,
    committeeFormMode,
    committeeFormOpen,
    committeeFormRoomId,
    committeeFormScheduleId,
    committeeFormStartTime,
    committeeFormThesisId,
    data?.theses,
  ]);

  // Real-time room/student/committee conflict pre-check when booking form is open
  useEffect(() => {
    if (!schedFormOpen || !schedRoomId || !schedDate || !schedStartTime || !schedEndTime) {
      setSchedConflictPreview(null);
      setSchedConflictLoading(false);
      return;
    }
    let active = true;
    setSchedConflictLoading(true);
    const targetThesis = (data?.theses ?? []).find((th) => th.studentId === schedStudentId);
    const params = new URLSearchParams({
      roomId: schedRoomId,
      eventDate: schedDate,
      startTime: schedStartTime,
      endTime: schedEndTime,
    });
    if (targetThesis?.id) params.set('thesisId', targetThesis.id);
    if (schedStudentId) params.set('studentId', schedStudentId);
    if (schedLeadFacultyId) params.set('leadFacultyUserId', schedLeadFacultyId);

    apiFetch<ScheduleConflictPreviewResponse>(
      `/api/v1/grad-studies/exam-schedules/conflicts?${params.toString()}`
    ).then((res) => {
      if (!active) return;
      setSchedConflictLoading(false);
      if (res.ok) {
        setSchedConflictPreview(res.data);
      }
    });
    return () => {
      active = false;
    };
  }, [
    apiFetch,
    data?.theses,
    schedDate,
    schedEndTime,
    schedFormOpen,
    schedLeadFacultyId,
    schedRoomId,
    schedStartTime,
    schedStudentId,
  ]);

  const deptGovernanceRoles = useMemo(
    () => [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
    ],
    []
  );

  const canMutateLifecycle = canPerformAction(actor, deptGovernanceRoles, 'LIFECYCLE_TRANSITION');
  const canManageSupervisors = canPerformAction(
    actor,
    [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    ],
    'THESIS_PROPOSAL_MANAGE'
  );
  const canSubmitPeriodicReport = canPerformAction(
    actor,
    [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.ACADEMIC_SUPERVISOR,
    ],
    'PERIODIC_REPORT_SUBMIT'
  );
  const canRecordPlagiarism = canPerformAction(
    actor,
    [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.ACADEMIC_SUPERVISOR,
    ],
    'PLAGIARISM_CHECK_RECORD'
  );
  const canRecordMidtermEval = canPerformAction(
    actor,
    [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.ACADEMIC_SUPERVISOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    ],
    'MASTERS_MIDTERM_EVAL_RECORD'
  );
  const canManageSchedules = canPerformAction(
    actor,
    [
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.GRAD_REGISTRAR,
    ],
    'EXAM_DEFENSE_SCHEDULE_MANAGE'
  );
  const canManageRooms = canPerformAction(
    actor,
    [
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.GRAD_REGISTRAR,
    ],
    'EXAM_DEFENSE_SCHEDULE_MANAGE'
  );
  const canIssueDefenseDocs =
    canManageSchedules &&
    canPerformAction(
      actor,
      [
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      ],
      'OFFICIAL_REPORT_ISSUE'
    );

  const thesisByStudentId = useMemo(() => {
    const map = new Map<string, DepartmentGovernanceThesisItem>();
    for (const th of data?.theses ?? []) {
      map.set(th.studentId, th);
    }
    return map;
  }, [data?.theses]);

  const filteredStudents = useMemo(() => {
    if (!data) return [];
    const q = milestoneSearch.trim().toLowerCase();
    return data.students.filter((s) => {
      if (milestoneFilter === 'COURSEWORK') {
        if (
          s.currentState !== StudentLifecycleState.ACTIVE_COURSEWORK &&
          s.currentState !== StudentLifecycleState.ENROLLED_REMEDIAL
        ) {
          return false;
        }
      } else if (milestoneFilter === 'COMPREHENSIVE_EXAM_PENDING') {
        if (s.currentState !== StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING) return false;
      } else if (milestoneFilter === 'THESIS_PROPOSAL_PENDING') {
        if (s.currentState !== StudentLifecycleState.THESIS_PROPOSAL_PENDING) return false;
      } else if (milestoneFilter === 'ACTIVE_RESEARCH') {
        if (s.currentState !== StudentLifecycleState.ACTIVE_RESEARCH) return false;
      } else if (milestoneFilter === 'DEFENSE_STAGE') {
        if (
          ![
            StudentLifecycleState.DEFENSE_SCHEDULED,
            StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
            StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
          ].includes(s.currentState)
        ) {
          return false;
        }
      } else if (milestoneFilter === 'SUSPENDED_INTERRUPTED') {
        if (
          s.currentState !== StudentLifecycleState.SUSPENDED &&
          s.currentState !== StudentLifecycleState.INTERRUPTED
        ) {
          return false;
        }
      } else if (milestoneFilter === 'GRADUATED') {
        if (s.currentState !== StudentLifecycleState.GRADUATED) return false;
      }

      if (!q) return true;
      return (
        s.registrationNo.toLowerCase().includes(q) ||
        s.fullNameAr.toLowerCase().includes(q) ||
        s.fullNameEn.toLowerCase().includes(q) ||
        s.programNameAr.toLowerCase().includes(q) ||
        s.programNameEn.toLowerCase().includes(q)
      );
    });
  }, [data, milestoneFilter, milestoneSearch]);

  const getEligibleTransitionsForStudent = useCallback(
    (student: DepartmentGovernanceStudentItem) => {
      if (!actor) return [];
      return LIFECYCLE_TRANSITION_CATALOG.filter(
        (rule) =>
          rule.fromStates.includes(student.currentState) &&
          hasRoleOrBase(actor, rule.allowedRoles)
      );
    },
    [actor]
  );

  const selectedSupStudent = useMemo(
    () => (data?.students ?? []).find((s) => s.id === supTargetStudentId) ?? null,
    [data?.students, supTargetStudentId]
  );

  const selectedSupThesis = useMemo(
    () => (selectedSupStudent ? thesisByStudentId.get(selectedSupStudent.id) ?? null : null),
    [selectedSupStudent, thesisByStudentId]
  );

  const studentSelectOptions: SearchableOption[] = useMemo(
    () =>
      (data?.students ?? []).map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: `${isAr ? LIFECYCLE_LABELS[s.currentState]?.ar : LIFECYCLE_LABELS[s.currentState]?.en}${
          !s.hasPrimarySupervisor &&
          [
            StudentLifecycleState.THESIS_PROPOSAL_PENDING,
            StudentLifecycleState.ACTIVE_RESEARCH,
            StudentLifecycleState.DEFENSE_SCHEDULED,
          ].includes(s.currentState)
            ? isAr
              ? ' · بدون مشرف رئيسي'
              : ' · Missing Primary Supervisor'
            : ''
        }`,
        keywords: `${s.registrationNo} ${s.fullNameAr} ${s.fullNameEn}`,
      })),
    [data?.students, isAr]
  );

  const supervisorSelectOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: '',
        label: isAr ? '-- اختر عضو هيئة التدريس --' : '-- Select Faculty Supervisor --',
      },
      ...(data?.supervisors ?? []).map((sp) => {
        const atCap = sp.activeSupervisedCount >= sp.maxConcurrentSupervisedStudents;
        return {
          value: sp.id,
          label: isAr ? sp.fullNameAr : sp.fullNameEn,
          sublabel: `${isAr ? sp.academicRankAr : sp.academicRankEn} · ${
            isAr
              ? `إشراف: ${sp.activeSupervisedCount}/${sp.maxConcurrentSupervisedStudents}${atCap ? ' (مكتمل النصاب)' : ''}`
              : `Active: ${sp.activeSupervisedCount}/${sp.maxConcurrentSupervisedStudents}${atCap ? ' (At Cap)' : ''}`
          }`,
          keywords: `${sp.fullNameAr} ${sp.fullNameEn} ${sp.academicRankAr} ${sp.academicRankEn}`,
        };
      }),
    ],
    [data?.supervisors, isAr]
  );

  const roomSelectOptions: SearchableOption[] = useMemo(
    () =>
      (data?.rooms ?? []).map((r) => ({
        value: r.id,
        code: r.code,
        label: isAr ? r.nameAr : r.nameEn,
        sublabel: `${isAr ? r.buildingAr : r.buildingEn} · ${
          isAr ? `السعة ${formatNumberEn(r.capacity)}` : `Cap ${formatNumberEn(r.capacity)}`
        }`,
      })),
    [data?.rooms, isAr]
  );

  const filteredTheses = useMemo(() => {
    if (!data) return [];
    const maxPlag = data.academicParams.maxPlagiarismPct;
    const q = thesisSearch.trim().toLowerCase();
    return data.theses.filter((th) => {
      if (thesisFilter === 'READY_FOR_DEFENSE' && !th.isReadyForDefense) return false;
      if (
        thesisFilter === 'MIDTERM_PENDING' &&
        !(th.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && th.midtermEvalStatus !== 'PASSED')
      ) {
        return false;
      }
      if (thesisFilter === 'MISSING_REPORT' && th.reportsCount > 0) return false;
      if (
        thesisFilter === 'PLAGIARISM_ALERT' &&
        (th.plagiarismPct === null || th.plagiarismPct <= maxPlag)
      ) {
        return false;
      }
      if (thesisFilter === 'PROPOSAL_PENDING' && th.proposalApprovedAt !== null) return false;

      if (!q) return true;
      return (
        th.registrationNo.toLowerCase().includes(q) ||
        th.studentNameAr.toLowerCase().includes(q) ||
        th.studentNameEn.toLowerCase().includes(q) ||
        th.titleAr.toLowerCase().includes(q) ||
        th.titleEn.toLowerCase().includes(q)
      );
    });
  }, [data, thesisFilter, thesisSearch]);

  const defenseCandidateTheses = useMemo(() => {
    if (!data) return [];
    return data.theses.filter((th) => {
      if (defenseFilter === 'READY') return th.committeeSummary.isDecree501Complete;
      if (defenseFilter === 'INCOMPLETE') return !th.committeeSummary.isDecree501Complete;
      return true;
    });
  }, [data, defenseFilter]);

  const selectedCommitteeFormThesis = useMemo(
    () => (data?.theses ?? []).find((th) => th.id === committeeFormThesisId) ?? null,
    [committeeFormThesisId, data?.theses]
  );

  const matchingThesisSchedules = useMemo(() => {
    if (!data || !selectedCommitteeFormThesis) return [];
    return data.schedules.filter(
      (sch) =>
        sch.eventType === 'THESIS_VIVA' &&
        sch.status === 'SCHEDULED' &&
        sch.studentId === selectedCommitteeFormThesis.studentId
    );
  }, [data, selectedCommitteeFormThesis]);

  const activeFloorPlanContext = useMemo(() => {
    const rooms = data?.rooms ?? [];
    if (committeeFormOpen && selectedCommitteeFormThesis) {
      const linkedSchedule = committeeFormScheduleId
        ? data?.schedules.find((s) => s.id === committeeFormScheduleId) ?? null
        : null;
      const room =
        rooms.find((r) => r.id === (linkedSchedule?.roomId || committeeFormRoomId)) ||
        rooms[0] ||
        null;
      return {
        sourceLabelAr: 'متزامن مع نموذج لجنة المناقشة الإلكتروني',
        sourceLabelEn: 'Synced with Electronic Defense Committee Form',
        room,
        attendees: linkedSchedule?.expectedAttendees ?? committeeFormAttendees,
        thesis: selectedCommitteeFormThesis,
      };
    }
    if (schedFormOpen) {
      const room = rooms.find((r) => r.id === schedRoomId) || rooms[0] || null;
      const thesis = schedStudentId ? thesisByStudentId.get(schedStudentId) ?? null : null;
      return {
        sourceLabelAr: 'متزامن مع نموذج حجز القاعة',
        sourceLabelEn: 'Synced with Room Booking Form',
        room,
        attendees: schedAttendees,
        thesis,
      };
    }
    const room = rooms.find((r) => r.id === floorPlanInspectRoomId) || rooms[0] || null;
    const thesis =
      (data?.theses ?? []).find((th) => th.id === floorPlanInspectThesisId) ||
      (data?.theses ?? [])[0] ||
      null;
    return {
      sourceLabelAr: 'معاينة المخطط الهندسي لقاعات القسم',
      sourceLabelEn: 'Department Hall Floor Plan Inspector',
      room,
      attendees: floorPlanInspectAttendees,
      thesis,
    };
  }, [
    committeeFormAttendees,
    committeeFormOpen,
    committeeFormRoomId,
    committeeFormScheduleId,
    data?.rooms,
    data?.schedules,
    data?.theses,
    floorPlanInspectAttendees,
    floorPlanInspectRoomId,
    floorPlanInspectThesisId,
    schedAttendees,
    schedFormOpen,
    schedRoomId,
    schedStudentId,
    selectedCommitteeFormThesis,
    thesisByStudentId,
  ]);

  const openTransitionModal = (student: DepartmentGovernanceStudentItem) => {
    const eligible = getEligibleTransitionsForStudent(student);
    setTransitionModalStudent(student);
    setSelectedTransitionRule(eligible[0] ?? null);
    setTransitionDecreeRef('');
    setTransitionNotes('');
  };

  const handleSubmitTransition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!transitionModalStudent || !selectedTransitionRule) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ toState: StudentLifecycleState }>(
      `/api/v1/grad-studies/students/${encodeURIComponent(transitionModalStudent.id)}/transitions`,
      {
        method: 'POST',
        body: JSON.stringify({
          eventName: selectedTransitionRule.eventName,
          decreeRef: transitionDecreeRef.trim() || undefined,
          notes: transitionNotes.trim() || undefined,
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تنفيذ الانتقال اللائحي.' : 'Failed to execute lifecycle transition.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديث حالة الطالب (${transitionModalStudent.registrationNo}) إلى: ${LIFECYCLE_LABELS[res.data.toState]?.ar || res.data.toState}`
        : `Updated student ${transitionModalStudent.registrationNo} to: ${LIFECYCLE_LABELS[res.data.toState]?.en || res.data.toState}`,
    });
    setTransitionModalStudent(null);
    await loadGovernanceData();
    onDataChanged();
  };

  const handleCreateOrUpdateThesisProposal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupStudent) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/students/${encodeURIComponent(selectedSupStudent.id)}/thesis`, {
      method: 'POST',
      body: JSON.stringify({
        titleAr: supTitleAr.trim(),
        titleEn: supTitleEn.trim(),
        supervisorUserId: supPrimaryId || undefined,
        coSupervisorUserId: supCoId || undefined,
        decreeRef: supDecreeRef.trim() || undefined,
        approveProposal: supApproveProposal,
      }),
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر حفظ عنوان الأطروحة والمشرف.' : 'Failed to register thesis & supervisor.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تسجيل وتكليف الإشراف الأكاديمي للطالب ${selectedSupStudent.registrationNo}.`
        : `Thesis proposal & supervisor assignment saved for ${selectedSupStudent.registrationNo}.`,
    });
    setSupTitleAr('');
    setSupTitleEn('');
    setSupPrimaryId('');
    setSupCoId('');
    setSupDecreeRef('');
    await loadGovernanceData();
    onDataChanged();
  };

  const handleAssignSupervisorToExistingThesis = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSupThesis || !supAssignUserId) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch(
      `/api/v1/grad-studies/theses/${encodeURIComponent(selectedSupThesis.id)}/supervisors`,
      {
        method: 'POST',
        body: JSON.stringify({
          supervisorUserId: supAssignUserId,
          roleType: supRoleType,
          decreeRef: supDecreeRef.trim() || undefined,
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تكليف المشرف العلمي.' : 'Failed to assign supervisor.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديث تكليف الإشراف (${supRoleType === 'PRIMARY' ? 'مشرف رئيسي' : 'مشرف مساعد'}) بنجاح.`
        : `Updated ${supRoleType === 'PRIMARY' ? 'Primary Supervisor' : 'Co-Supervisor'} assignment.`,
    });
    setSupAssignUserId('');
    setSupDecreeRef('');
    await loadGovernanceData();
    onDataChanged();
  };

  const handleRemoveSupervisorAssignment = async (thesisId: string, assignmentId: string) => {
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch(
      `/api/v1/grad-studies/theses/${encodeURIComponent(thesisId)}/supervisors/${encodeURIComponent(assignmentId)}`,
      { method: 'DELETE' }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إزالة تكليف المشرف.' : 'Failed to remove supervisor assignment.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr ? 'تمت إزالة تكليف المشرف من الأطروحة.' : 'Supervisor assignment removed.',
    });
    await loadGovernanceData();
    onDataChanged();
  };

  const handleSubmitPeriodicReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportModalThesis) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ warningTriggered: boolean; academicWarningsCount: number }>(
      `/api/v1/grad-studies/theses/${encodeURIComponent(reportModalThesis.id)}/periodic-reports`,
      {
        method: 'POST',
        body: JSON.stringify({
          reportTerm: reportTerm.trim() || undefined,
          completionPct: Number(reportCompletionPct),
          isSatisfactory: reportSatisfactory,
          remarksAr: reportRemarksAr.trim(),
          remarksEn: reportRemarksEn.trim(),
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تسجيل التقرير الدوري.' : 'Failed to submit periodic progress report.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: res.data.warningTriggered
        ? isAr
          ? `تم تسجيل التقرير الدوري غير المرضي وإصدار إنذار أكاديمي (${res.data.academicWarningsCount}/3).`
          : `Unsatisfactory progress report logged; academic warning triggered (${res.data.academicWarningsCount}/3).`
        : isAr
          ? `تم اعتماد التقرير الدوري للرسالة بنجاح (${reportCompletionPct}%).`
          : `Periodic progress report recorded (${reportCompletionPct}% completion).`,
    });
    setReportModalThesis(null);
    setReportRemarksAr('');
    setReportRemarksEn('');
    await loadGovernanceData();
    onDataChanged();
  };

  const handleSubmitPlagiarism = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plagiarismModalThesis) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ plagiarismPct: number; isReadyForDefense: boolean }>(
      `/api/v1/grad-studies/theses/${encodeURIComponent(plagiarismModalThesis.id)}/plagiarism`,
      {
        method: 'POST',
        body: JSON.stringify({
          plagiarismPct: Number(plagiarismPctInput),
          markReadyForDefense: plagiarismMarkReady,
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر توثيق فحص الاستلال العلمي.' : 'Failed to record plagiarism audit.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم توثيق نسبة الاستلال (${res.data.plagiarismPct}%) ${res.data.isReadyForDefense ? '— الرسالة مؤهلة للمناقشة.' : ''}`
        : `Plagiarism check recorded (${res.data.plagiarismPct}%)${res.data.isReadyForDefense ? ' — thesis marked ready for defense.' : ''}.`,
    });
    setPlagiarismModalThesis(null);
    await loadGovernanceData();
    onDataChanged();
  };

  const handleSubmitMidtermEval = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!midtermModalThesis) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{
      midtermEvalStatus: MasterMidtermEvalStatus;
      warningTriggered: boolean;
      academicWarningsCount: number;
    }>(
      `/api/v1/grad-studies/theses/${encodeURIComponent(midtermModalThesis.id)}/midterm-evaluation`,
      {
        method: 'POST',
        body: JSON.stringify({
          status: midtermStatusInput,
          score: midtermScoreInput.trim() === '' ? null : Number(midtermScoreInput),
          evaluationDate: midtermDateInput,
          decreeRef: midtermDecreeInput.trim(),
          remarksAr: midtermRemarksArInput.trim(),
          remarksEn: midtermRemarksEnInput.trim() || undefined,
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr
            ? 'تعذر حفظ تقييم منتصف المدة للماجستير.'
            : "Failed to save Master's mid-term evaluation."),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: res.data.warningTriggered
        ? isAr
          ? `تم تسجيل رسوب تقييم منتصف المدة للرسالة وتوجيه إنذار أكاديمي (${res.data.academicWarningsCount}/3).`
          : `Mid-term evaluation recorded as FAILED; academic warning triggered (${res.data.academicWarningsCount}/3).`
        : isAr
          ? `تم اعتماد تقييم منتصف المدة للماجستير (${MASTERS_MIDTERM_EVAL_LABELS[res.data.midtermEvalStatus]?.ar}).`
          : `Master's mid-term evaluation saved (${MASTERS_MIDTERM_EVAL_LABELS[res.data.midtermEvalStatus]?.en}).`,
    });
    setMidtermModalThesis(null);
    await loadGovernanceData();
    onDataChanged();
  };

  const openScheduleForThesis = (th: DepartmentGovernanceThesisItem) => {
    setActiveSection('defense');
    setSchedFormOpen(true);
    setSchedEventType('THESIS_VIVA');
    setSchedStudentId(th.studentId);
    const primarySup = th.supervisors.find((s) => s.roleType === 'PRIMARY');
    if (primarySup) setSchedLeadFacultyId(primarySup.supervisorUserId);
    setSchedTitleAr(`مناقشة رسالة: ${th.studentNameAr}`);
    setSchedTitleEn(`Thesis Viva Defense: ${th.studentNameEn}`);
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!schedRoomId || !schedTitleAr.trim() || !schedDate) return;
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      body: JSON.stringify({
        eventType: schedEventType,
        termCode: publicData?.activeTerm?.labelAr || undefined,
        titleAr: schedTitleAr.trim(),
        titleEn: schedTitleEn.trim() || undefined,
        roomId: schedRoomId,
        studentId: schedStudentId || undefined,
        leadFacultyUserId: schedLeadFacultyId || undefined,
        eventDate: schedDate,
        startTime: schedStartTime,
        endTime: schedEndTime,
        expectedAttendees: Number(schedAttendees),
        decreeRef: schedDecreeRef.trim() || undefined,
        notes: schedNotes.trim() || undefined,
      }),
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر جدولة القاعة والموعد.' : 'Failed to schedule exam or defense slot.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text: isAr
        ? 'تم حجز القاعة واعتماد الموعد مع التحقق التلقائي من خلو التعارضات.'
        : 'Session scheduled cleanly with zero room/student/faculty conflicts.',
    });
    setSchedFormOpen(false);
    setSchedTitleAr('');
    setSchedTitleEn('');
    setSchedNotes('');
    await loadGovernanceData();
    onDataChanged();
  };

  const handleUpdateScheduleStatus = async (
    scheduleId: string,
    status: 'COMPLETED' | 'CANCELLED'
  ) => {
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch(
      `/api/v1/grad-studies/exam-schedules/${encodeURIComponent(scheduleId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث حالة الموعد.' : 'Failed to update schedule status.'),
      });
      return;
    }

    setFeedback({
      type: 'ok',
      text:
        status === 'COMPLETED'
          ? isAr
            ? 'تم توثيق اكتمال الجلسة المجدولة.'
            : 'Scheduled session marked completed.'
          : isAr
            ? 'تم إلغاء الحجز وتحرير القاعة.'
            : 'Session cancelled and room slot released.',
    });
    await loadGovernanceData();
    onDataChanged();
  };

  const syncFormEmailsFromThesis = (th: DepartmentGovernanceThesisItem) => {
    const emailMap: Record<string, string> = {};
    for (const m of th.defenseCommittee) {
      emailMap[m.id] = m.email || '';
    }
    setCommitteeFormMemberEmails(emailMap);
  };

  const openElectronicCommitteeForm = (th: DepartmentGovernanceThesisItem) => {
    setActiveSection('defense');
    setCommitteeFormOpen(true);
    setCommitteeFormThesisId(th.id);
    setCommitteeFormMode(
      th.isReadyForDefense && th.committeeSummary.isDecree501Complete
        ? 'FORMAL_DEFENSE_ORDER'
        : 'DEPT_NOMINATION_DRAFT'
    );
    syncFormEmailsFromThesis(th);
    const existingViva = (data?.schedules ?? []).find(
      (sch) =>
        sch.eventType === 'THESIS_VIVA' &&
        sch.status === 'SCHEDULED' &&
        sch.studentId === th.studentId
    );
    if (existingViva) {
      setCommitteeFormScheduleId(existingViva.id);
      setCommitteeFormRoomId(existingViva.roomId);
      setCommitteeFormDate(existingViva.eventDate);
      setCommitteeFormStartTime(existingViva.startTime);
      setCommitteeFormEndTime(existingViva.endTime);
      setCommitteeFormAttendees(existingViva.expectedAttendees);
    } else {
      setCommitteeFormScheduleId('');
      if (!committeeFormRoomId && data?.rooms.length) {
        setCommitteeFormRoomId(data.rooms[0].id);
      }
    }
    setCommitteeFormDecreeRef(th.decreeRef || 'DEC-501-VIVA-2026');
    setCommitteeFormCouncilRef('');
  };

  const handleGenerateCommitteeDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCommitteeFormThesis) return;
    setBusy(true);
    setFeedback(null);

    const memberEmails = selectedCommitteeFormThesis.defenseCommittee
      .map((m) => ({
        memberId: m.id,
        email: (committeeFormMemberEmails[m.id] ?? '').trim(),
      }))
      .filter((entry) => entry.email.length > 0);

    const res = await apiFetch<{
      document: DefenseSchedulingDocumentItem;
      dispatchSummary: {
        totalRecipients: number;
        sentCount: number;
        queuedCount: number;
        skippedCount: number;
        failedCount: number;
        studentNotified: boolean;
      };
    }>('/api/v1/grad-studies/department-governance/defense-scheduling-documents', {
      method: 'POST',
      body: JSON.stringify({
        thesisId: selectedCommitteeFormThesis.id,
        documentMode: committeeFormMode,
        scheduleId: committeeFormScheduleId || undefined,
        roomId: committeeFormScheduleId ? undefined : committeeFormRoomId || undefined,
        eventDate: committeeFormScheduleId ? undefined : committeeFormDate || undefined,
        startTime: committeeFormScheduleId ? undefined : committeeFormStartTime || undefined,
        endTime: committeeFormScheduleId ? undefined : committeeFormEndTime || undefined,
        expectedAttendees: committeeFormScheduleId ? undefined : Number(committeeFormAttendees),
        decreeRef: committeeFormDecreeRef.trim() || undefined,
        councilSessionRef: committeeFormCouncilRef.trim() || undefined,
        notesAr: committeeFormNotesAr.trim() || undefined,
        notesEn: committeeFormNotesEn.trim() || undefined,
        memberEmails,
        sendCommitteeEmails: committeeFormSendEmails,
        notifyStudent: committeeFormNotifyStudent,
      }),
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr
            ? 'تعذر إصدار وثيقة لجنة المناقشة الإلكترونية.'
            : 'Failed to generate Electronic Defense Committee Form.'),
      });
      return;
    }

    const ds = res.data.dispatchSummary;
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم إصدار الوثيقة (${res.data.document.serialNo}) بنجاح — إشعارات اللجنة: مرسل ${formatNumberEn(ds.sentCount)} · مجدول بالبوابة ${formatNumberEn(ds.queuedCount)} · متجاوز ${formatNumberEn(ds.skippedCount)}.`
        : `Issued document ${res.data.document.serialNo} — Committee emails: ${formatNumberEn(ds.sentCount)} sent, ${formatNumberEn(ds.queuedCount)} queued in portal, ${formatNumberEn(ds.skippedCount)} skipped.`,
    });
    setPreviewDocModal(res.data.document);
    await loadGovernanceData();
    onDataChanged();
  };

  const handleRedispatchCommitteeEmails = async (doc: DefenseSchedulingDocumentItem) => {
    setBusy(true);
    setFeedback(null);
    const res = await apiFetch<{
      document: DefenseSchedulingDocumentItem;
      dispatchSummary: {
        totalRecipients: number;
        sentCount: number;
        queuedCount: number;
        skippedCount: number;
        failedCount: number;
      };
    }>(
      `/api/v1/grad-studies/department-governance/defense-scheduling-documents/${encodeURIComponent(doc.hash)}/notify`,
      {
        method: 'POST',
        body: JSON.stringify({
          notifyStudent: true,
        }),
      }
    );
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر إعادة إرسال إشعارات اللجنة.' : 'Failed to dispatch committee emails.'),
      });
      return;
    }

    const ds = res.data.dispatchSummary;
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديث سجل إشعارات الوثيقة (${doc.serialNo}): مرسل ${formatNumberEn(ds.sentCount)} · بانتظار SMTP/بوابة ${formatNumberEn(ds.queuedCount)}.`
        : `Dispatched committee notices for ${doc.serialNo}: ${formatNumberEn(ds.sentCount)} sent, ${formatNumberEn(ds.queuedCount)} queued.`,
    });
    if (previewDocModal?.hash === doc.hash) {
      setPreviewDocModal(res.data.document);
    }
    await loadGovernanceData();
    onDataChanged();
  };

  const handleExportDefensePdf = useCallback(
    async (doc: DefenseSchedulingDocumentItem) => {
      setExportingPdfHash(doc.hash);
      setPdfRenderTargetDoc(doc);
      setFeedback(null);

      try {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => resolve());
          });
        });

        const container = pdfExportContainerRef.current;
        if (!container) {
          throw new Error('PDF_CONTAINER_NOT_READY');
        }

        const brand = mergeVisualIdentity(publicData?.visualIdentity);
        const fileName = buildDefensePdfFileName(doc.serialNo, doc.registrationNo);
        const result = await exportElementAsA4Pdf({
          element: container,
          fileName,
          title: `${doc.serialNo} - ${doc.studentNameEn}`,
          subject: 'Official University Defense Scheduling Document',
          author: brand.institutionNameEn,
          creator: `${brand.institutionNameEn} — ${brand.deanshipEn}`,
        });

        setFeedback({
          type: 'ok',
          text: isAr
            ? `تم تصدير وثيقة الجدولة بصيغة PDF بالهوية الرسمية للجامعة (${result.fileName}).`
            : `Exported Defense Scheduling Form PDF with official University branding (${result.fileName}).`,
        });
      } catch {
        setFeedback({
          type: 'err',
          text: isAr
            ? 'تعذر إنشاء ملف PDF للوثيقة. يرجى المحاولة مرة أخرى أو استخدام طباعة A4.'
            : 'Failed to export PDF file. Please retry or use Print A4.',
        });
      } finally {
        setPdfRenderTargetDoc(null);
        setExportingPdfHash(null);
      }
    },
    [isAr, publicData?.visualIdentity]
  );

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 bg-white p-5 animate-pulse space-y-3">
          <div className="h-5 w-64 bg-slate-200 rounded" />
          <div className="h-3.5 w-96 bg-slate-100 rounded" />
        </div>
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-24 rounded-lg border border-slate-200 bg-white animate-pulse" />
          ))}
        </div>
        <div className="h-64 rounded-lg border border-slate-200 bg-white animate-pulse" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-sm text-red-900 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <ShieldAlert className="w-5 h-5 text-red-700 shrink-0" />
          <span>{error}</span>
        </div>
        <button
          type="button"
          onClick={() => loadGovernanceData()}
          className="rounded-md border border-red-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-red-900 hover:bg-red-100 whitespace-nowrap shrink-0"
        >
          {isAr ? 'إعادة المحاولة' : 'Retry'}
        </button>
      </div>
    );
  }

  if (!data) return null;

  const dept = data.department;
  const kpis = data.kpis;
  const maxPlag = data.academicParams.maxPlagiarismPct;

  return (
    <>
    <div className={previewDocModal ? 'no-print space-y-5' : 'space-y-5'}>
      {/* Header Zone */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500 flex flex-wrap items-center gap-1.5">
            <span>{isAr ? dept.collegeNameAr : dept.collegeNameEn}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{dept.code}</span>
            <span aria-hidden="true">·</span>
            <span>{t.decreeBadge}</span>
          </div>
          <h1 className="mt-1 text-xl font-bold text-slate-900 tracking-tight">
            {isAr
              ? `لوحة حوكمة القسم العلمي — ${dept.nameAr}`
              : `Department Governance Dashboard — ${dept.nameEn}`}
          </h1>
          <p className="mt-1 text-xs text-slate-600 max-w-3xl">
            {isAr
              ? 'إشراف رئيس القسم العلمي على المراحل اللائحية للطلبة، تكليفات المشرفين ونصاب الإشراف، تقدم الرسائل والاستلال، وجدولة لجان وقاعات المناقشة.'
              : 'Head of Department oversight for Decree 501 student lifecycle milestones, faculty supervisor assignments, thesis progress audits, and defense committee scheduling.'}
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          {data.availableDepartments.length > 1 && (
            <select
              aria-label={isAr ? 'اختيار القسم العلمي' : 'Select academic department'}
              value={dept.id}
              onChange={(e) => {
                const nextId = e.target.value;
                setSelectedDeptId(nextId);
                loadGovernanceData(nextId);
              }}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
            >
              {data.availableDepartments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} — {isAr ? d.nameAr : d.nameEn}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={() => loadGovernanceData()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث البيانات' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.type === 'ok'
              ? 'border-emerald-300 bg-emerald-50 text-emerald-950'
              : 'border-red-300 bg-red-50 text-red-950'
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss alert'}
            className="p-1 text-slate-500 hover:text-slate-800"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Single-Elevation 4-Column KPI Strip */}
      <div className="rounded-lg border border-slate-200 bg-white grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x rtl:lg:divide-x-reverse divide-slate-200">
        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {isAr ? 'طلبة القسم المسجلون' : 'Department Cohort'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.totalStudents)}
          </div>
          <div className="mt-1 text-[11px] text-slate-600 font-mono tabular-nums">
            {isAr
              ? `مقررات: ${formatNumberEn(kpis.courseworkCount)} · بحث: ${formatNumberEn(kpis.activeResearchCount)} · متخرجون: ${formatNumberEn(kpis.graduatedCount)}`
              : `Coursework: ${formatNumberEn(kpis.courseworkCount)} · Research: ${formatNumberEn(kpis.activeResearchCount)} · Graduated: ${formatNumberEn(kpis.graduatedCount)}`}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {isAr ? 'تكليفات الإشراف العلمي' : 'Supervision Coverage'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.totalTheses)}
          </div>
          <div
            className={`mt-1 text-[11px] font-medium ${
              kpis.studentsNeedingSupervisor > 0 ? 'text-amber-800' : 'text-emerald-800'
            }`}
          >
            {kpis.studentsNeedingSupervisor > 0
              ? isAr
                ? `${formatNumberEn(kpis.studentsNeedingSupervisor)} طالب بانتظار تعيين مشرف رئيسي`
                : `${formatNumberEn(kpis.studentsNeedingSupervisor)} student(s) awaiting primary supervisor`
              : isAr
                ? 'كافة طلبة المرحلة البحثية مكلفون بمشرف'
                : 'All research-stage students supervised'}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {isAr ? 'جاهزية الرسائل والاستلال' : 'Thesis & Plagiarism Readiness'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.defenseReadyThesesCount)}{' '}
            <span className="text-sm font-normal text-slate-500">
              / {formatNumberEn(kpis.totalTheses)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600">
            {isAr
              ? `الحد الأقصى للاستلال: ≤ ${formatNumberEn(maxPlag)}%`
              : `Decree 501 plagiarism ceiling: <= ${formatNumberEn(maxPlag)}%`}
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs font-medium text-slate-500">
            {isAr ? 'لجان ومواعيد المناقشات' : 'Defense Committees & Sessions'}
          </div>
          <div className="mt-1.5 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis.committeeCompleteCount)}
            <span className="text-sm font-normal text-slate-500">
              {' '}
              · {formatNumberEn(kpis.upcomingSchedulesCount)} {isAr ? 'قادم' : 'upcoming'}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-600 font-mono tabular-nums">
            {isAr
              ? `مناقشات مجدولة: ${formatNumberEn(kpis.vivaSchedulesCount)} · شامل/بانتظار: ${formatNumberEn(kpis.comprehensivePendingCount)}`
              : `Viva slots: ${formatNumberEn(kpis.vivaSchedulesCount)} · PhD Comp pending: ${formatNumberEn(kpis.comprehensivePendingCount)}`}
          </div>
        </div>
      </div>

      {/* Fall 2026 Enrollment & Retake Readiness */}
      <FallRetakeReadinessCard onSelectStudentProfile={onOpenStudentProfile} />

      {/* Segmented Workspace Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label={isAr ? 'أقسام لوحة حوكمة القسم العلمي' : 'Department governance sections'}
          className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg overflow-x-auto no-scrollbar max-w-full w-full lg:w-auto"
        >
          {(
            [
              {
                id: 'milestones' as GovernanceSection,
                label: isAr ? 'المراحل اللائحية' : 'Lifecycle Milestones',
                icon: GitBranch,
                count: kpis.totalStudents,
              },
              {
                id: 'supervisors' as GovernanceSection,
                label: isAr ? 'تكليف المشرفين' : 'Supervisor Assignments',
                icon: UserCheck,
                count: kpis.studentsNeedingSupervisor > 0 ? kpis.studentsNeedingSupervisor : data.supervisors.length,
              },
              {
                id: 'theses' as GovernanceSection,
                label: isAr ? 'تقدم الرسائل والتقارير' : 'Thesis Progress',
                icon: BookOpen,
                count: kpis.totalTheses,
              },
              {
                id: 'milestone_queue' as GovernanceSection,
                label: isAr ? 'مراحل البحث والاعتماد' : 'Milestone Queue',
                icon: ClipboardCheck,
                count: kpis.totalTheses * 5,
              },
              {
                id: 'defense' as GovernanceSection,
                label: isAr ? 'لجان وجدولة المناقشات' : 'Defense & Scheduling',
                icon: CalendarClock,
                count: data.schedules.filter((s) => s.status === 'SCHEDULED').length,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeSection === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveSection(tab.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                <span>{tab.label}</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-500">
                  ({formatNumberEn(tab.count)})
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* SECTION 1: STUDENT LIFECYCLE MILESTONES */}
      {activeSection === 'milestones' && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', ar: 'الكل', en: 'All', count: kpis.totalStudents },
                  { id: 'COURSEWORK', ar: 'المقررات', en: 'Coursework', count: kpis.courseworkCount },
                  {
                    id: 'COMPREHENSIVE_EXAM_PENDING',
                    ar: 'الشامل (دكتوراه)',
                    en: 'PhD Comp Exam',
                    count: kpis.comprehensivePendingCount,
                  },
                  {
                    id: 'THESIS_PROPOSAL_PENDING',
                    ar: 'تسجيل العنوان',
                    en: 'Proposal Pending',
                    count: kpis.proposalPendingCount,
                  },
                  {
                    id: 'ACTIVE_RESEARCH',
                    ar: 'إعداد الرسالة',
                    en: 'Active Research',
                    count: kpis.activeResearchCount,
                  },
                  {
                    id: 'DEFENSE_STAGE',
                    ar: 'مرحلة المناقشة',
                    en: 'Defense Stage',
                    count: kpis.defenseStageCount,
                  },
                  {
                    id: 'SUSPENDED_INTERRUPTED',
                    ar: 'إيقاف/انقطاع',
                    en: 'Suspended/Interrupted',
                    count: kpis.suspendedInterruptedCount,
                  },
                  { id: 'GRADUATED', ar: 'متخرجون', en: 'Graduated', count: kpis.graduatedCount },
                ] as Array<{ id: MilestoneStageFilter; ar: string; en: string; count: number }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setMilestoneFilter(f.id)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    milestoneFilter === f.id
                      ? 'border-brand bg-brand-soft text-brand font-semibold'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? f.ar : f.en}{' '}
                  <span className="font-mono tabular-nums text-[11px]">
                    ({formatNumberEn(f.count)})
                  </span>
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="search"
                value={milestoneSearch}
                onChange={(e) => setMilestoneSearch(e.target.value)}
                aria-label={isAr ? 'بحث برقم القيد أو اسم الطالب' : 'Search by registration no. or student name'}
                placeholder={isAr ? 'بحث برقم القيد أو الاسم...' : 'Search reg no or student...'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs text-slate-800"
              />
            </div>
          </div>

          {filteredStudents.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد ملفات طلابية مطابقة للمرحلة أو البحث المحدد في هذا القسم.'
                : 'No department students match the selected lifecycle milestone filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'الطالب والبرنامج' : 'Student & Program'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'المرحلة اللائحية (القرار 501)' : 'Decree 501 Milestone'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'المعدل / الوحدات' : 'GPA / Credits'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'الإشراف والإنذارات' : 'Supervision & Warnings'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'إجراءات الحوكمة' : 'Governance Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredStudents.map((stu) => {
                    const eligibleTransitions = getEligibleTransitionsForStudent(stu);
                    const stateMeta = LIFECYCLE_LABELS[stu.currentState];
                    const trackMeta = DEGREE_TRACK_LABELS[stu.degreeTrack];
                    const linkedThesis = thesisByStudentId.get(stu.id);

                    return (
                      <tr key={stu.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-slate-900">
                            {isAr ? stu.fullNameAr : stu.fullNameEn}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono tabular-nums text-slate-700 font-medium">
                              {stu.registrationNo}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{isAr ? stu.programNameAr : stu.programNameEn}</span>
                            <span aria-hidden="true">·</span>
                            <span>{isAr ? trackMeta?.ar : trackMeta?.en}</span>
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="font-medium text-slate-900">
                            {stateMeta ? (isAr ? stateMeta.ar : stateMeta.en) : stu.currentState}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span>{stu.enrolledTerm}</span>
                            {stu.degreeTrack === 'DOCTORATE' && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span
                                  className={
                                    stu.comprehensiveExamPassed
                                      ? 'text-emerald-800 font-medium'
                                      : 'text-amber-800'
                                  }
                                >
                                  {stu.comprehensiveExamPassed
                                    ? isAr
                                      ? 'اجتاز الشامل'
                                      : 'Comp Exam Passed'
                                    : isAr
                                      ? 'الشامل قيد الإنجاز'
                                      : 'Comp Exam Pending'}
                                </span>
                              </>
                            )}
                            {stu.financialHold && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-red-700 font-medium">
                                  {isAr ? 'حجز مالي' : 'Financial Hold'}
                                </span>
                              </>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top text-end tabular-nums whitespace-nowrap">
                          <div className="font-semibold text-slate-900">
                            {stu.cumulativeGpa === 'MASKED_FINANCIAL_HOLD' ? (
                              <span className="text-slate-500 font-medium">
                                {isAr ? 'محجوب' : 'MASKED'}
                              </span>
                            ) : (
                              <span dir="ltr" className="inline-block font-mono tabular-nums">
                                {`${formatNumberEn(Number(stu.cumulativeGpa), {
                                  minimumFractionDigits: 2,
                                  maximumFractionDigits: 2,
                                })}%`}
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            <span dir="ltr" className="inline-block font-mono tabular-nums">
                              {`${formatNumberEn(stu.earnedCredits)} / ${formatNumberEn(stu.requiredCredits)}`}
                            </span>{' '}
                            {isAr ? 'وحدة' : 'cr'}
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top">
                          <div className="text-slate-700">
                            {linkedThesis ? (
                              linkedThesis.supervisors.length > 0 ? (
                                <span>
                                  {linkedThesis.supervisors
                                    .map((sp) => (isAr ? sp.fullNameAr : sp.fullNameEn))
                                    .join(' · ')}
                                </span>
                              ) : (
                                <span className="text-amber-800 font-medium">
                                  {isAr ? 'أطروحة بدون مشرف' : 'Thesis lacks supervisor'}
                                </span>
                              )
                            ) : (
                              <span className="text-slate-500">
                                {isAr ? 'لا توجد رسالة مسجلة' : 'No thesis yet'}
                              </span>
                            )}
                          </div>
                          {stu.academicWarningsCount > 0 && (
                            <div className="mt-0.5 text-[11px] font-medium text-amber-800 font-mono tabular-nums">
                              {isAr
                                ? `إنذارات أكاديمية: ${formatNumberEn(stu.academicWarningsCount)}/3`
                                : `Academic warnings: ${formatNumberEn(stu.academicWarningsCount)}/3`}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-end">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {canMutateLifecycle && eligibleTransitions.length > 0 && (
                              <button
                                type="button"
                                onClick={() => openTransitionModal(stu)}
                                className="inline-flex items-center gap-1 rounded-md border border-brand bg-brand-soft px-2.5 py-1 text-[11px] font-semibold text-brand hover:bg-emerald-100 whitespace-nowrap shrink-0"
                              >
                                <ArrowLeftRight className="w-3 h-3" aria-hidden="true" />
                                <span>{isAr ? 'ترقية / انتقال' : 'Transition'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenLifecycle(stu.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" aria-hidden="true" />
                              <span>{isAr ? 'المسار' : 'Lifecycle'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenStudentProfile(stu.id)}
                              className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              {isAr ? 'الملف' : 'Profile'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SECTION 2: SUPERVISOR ASSIGNMENTS */}
      {activeSection === 'supervisors' && (
        <div className="space-y-5">
          {kpis.studentsNeedingSupervisor > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                <span>
                  {isAr
                    ? `يوجد ${formatNumberEn(kpis.studentsNeedingSupervisor)} طالب في المرحلة البحثية أو مقترح الرسالة لم يتم تعيين مشرف رئيسي لهم بعد.`
                    : `${formatNumberEn(kpis.studentsNeedingSupervisor)} department student(s) in proposal or active research stages do not have a primary supervisor assigned.`}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  const candidate = data.students.find(
                    (s) =>
                      [
                        StudentLifecycleState.THESIS_PROPOSAL_PENDING,
                        StudentLifecycleState.ACTIVE_RESEARCH,
                        StudentLifecycleState.DEFENSE_SCHEDULED,
                      ].includes(s.currentState) && !s.hasPrimarySupervisor
                  );
                  if (candidate) setSupTargetStudentId(candidate.id);
                }}
                className="rounded-md border border-amber-400 bg-white px-3 py-1 text-[11px] font-semibold text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
              >
                {isAr ? 'تحديد أول طالب شاغر' : 'Select First Unassigned'}
              </button>
            </div>
          )}

          {/* Assignment Workspace */}
          {canManageSupervisors && (
            <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">
                    {isAr ? 'تكليف وتحديث الإشراف الأكاديمي' : 'Assign & Manage Academic Supervisors'}
                  </h2>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {isAr
                      ? `يُطبّق النظام سقف الإشراف المتزامن وفق القرار 501 (${formatNumberEn(data.academicParams.maxConcurrentSupervisedStudents)} طلاب كحد أقصى لكل مشرف).`
                      : `Enforces Decree 501 concurrent supervision cap (${formatNumberEn(data.academicParams.maxConcurrentSupervisedStudents)} active students max per supervisor).`}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'اختيار الطالب في القسم' : 'Select Department Student'}
                  </label>
                  <SearchableSelect
                    options={studentSelectOptions}
                    value={supTargetStudentId}
                    onChange={setSupTargetStudentId}
                    placeholder={isAr ? 'ابحث برقم القيد أو الاسم...' : 'Search by reg no or name...'}
                    ariaLabel={isAr ? 'اختيار الطالب في القسم' : 'Select Department Student'}
                  />
                </div>

                {selectedSupStudent && (
                  <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs space-y-1">
                    <div className="font-semibold text-slate-900">
                      {isAr ? selectedSupStudent.fullNameAr : selectedSupStudent.fullNameEn}{' '}
                      <span className="font-mono text-[11px] text-slate-500">
                        ({selectedSupStudent.registrationNo})
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-600">
                      {isAr
                        ? LIFECYCLE_LABELS[selectedSupStudent.currentState]?.ar
                        : LIFECYCLE_LABELS[selectedSupStudent.currentState]?.en}
                      {' · '}
                      {selectedSupThesis
                        ? isAr
                          ? selectedSupThesis.titleAr
                          : selectedSupThesis.titleEn
                        : isAr
                          ? 'لم يُسجل عنوان رسالة بعد'
                          : 'No thesis proposal registered yet'}
                    </div>
                  </div>
                )}
              </div>

              {selectedSupThesis ? (
                <div className="space-y-4 pt-2 border-t border-slate-200">
                  <div>
                    <div className="text-xs font-semibold text-slate-700 mb-2">
                      {isAr ? 'هيئة الإشراف الحالية على الأطروحة' : 'Current Thesis Supervision Team'}
                    </div>
                    {selectedSupThesis.supervisors.length === 0 ? (
                      <div className="text-xs text-amber-800">
                        {isAr
                          ? 'لا يوجد مشرف مكلف حالياً لهذه الأطروحة.'
                          : 'No supervisors currently assigned to this thesis.'}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                        {selectedSupThesis.supervisors.map((sp) => (
                          <div
                            key={sp.assignmentId}
                            className="px-3.5 py-2 flex items-center justify-between gap-3 text-xs"
                          >
                            <div>
                              <span className="font-semibold text-slate-900">
                                {isAr ? sp.fullNameAr : sp.fullNameEn}
                              </span>{' '}
                              <span className="text-slate-500">
                                · {isAr ? sp.academicRankAr : sp.academicRankEn} ·{' '}
                                {sp.roleType === 'PRIMARY'
                                  ? isAr
                                    ? 'مشرف رئيسي'
                                    : 'Primary Supervisor'
                                  : isAr
                                    ? 'مشرف مساعد'
                                    : 'Co-Supervisor'}
                              </span>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                handleRemoveSupervisorAssignment(selectedSupThesis.id, sp.assignmentId)
                              }
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-red-700 hover:text-red-900 disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                              <span>{isAr ? 'إزالة' : 'Remove'}</span>
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <form
                    onSubmit={handleAssignSupervisorToExistingThesis}
                    className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end"
                  >
                    <div>
                      <label htmlFor="dept-sup-role-type" className="block text-xs font-medium text-slate-700 mb-1">
                        {isAr ? 'نوع التكليف' : 'Assignment Role'}
                      </label>
                      <select
                        id="dept-sup-role-type"
                        value={supRoleType}
                        onChange={(e) =>
                          setSupRoleType(e.target.value as 'PRIMARY' | 'CO_SUPERVISOR')
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                      >
                        <option value="PRIMARY">
                          {isAr ? 'مشرف رئيسي (Primary)' : 'Primary Supervisor'}
                        </option>
                        <option value="CO_SUPERVISOR">
                          {isAr ? 'مشرف مساعد (Co-Supervisor)' : 'Co-Supervisor'}
                        </option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        {isAr ? 'عضو هيئة التدريس' : 'Faculty Member'}
                      </label>
                      <SearchableSelect
                        options={supervisorSelectOptions}
                        value={supAssignUserId}
                        onChange={setSupAssignUserId}
                        placeholder={isAr ? 'اختر المشرف...' : 'Select faculty member...'}
                        ariaLabel={isAr ? 'عضو هيئة التدريس' : 'Faculty Member'}
                      />
                    </div>
                    <div>
                      <button
                        type="submit"
                        disabled={busy || !supAssignUserId}
                        className="w-full btn-brand px-4 py-2 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                      >
                        <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isAr ? 'تثبيت التكليف' : 'Assign Supervisor'}</span>
                      </button>
                    </div>
                  </form>
                </div>
              ) : (
                selectedSupStudent && (
                  <form
                    onSubmit={handleCreateOrUpdateThesisProposal}
                    className="space-y-3 pt-2 border-t border-slate-200"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="dept-sup-title-ar" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'عنوان الرسالة / الأطروحة (بالعربية)' : 'Thesis Title (Arabic)'}
                        </label>
                        <input
                          id="dept-sup-title-ar"
                          type="text"
                          required
                          minLength={5}
                          value={supTitleAr}
                          onChange={(e) => setSupTitleAr(e.target.value)}
                          placeholder={isAr ? 'أدخل عنوان الرسالة المقترح...' : 'Arabic title...'}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sup-title-en" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'عنوان الرسالة (بالإنجليزية)' : 'Thesis Title (English)'}
                        </label>
                        <input
                          id="dept-sup-title-en"
                          type="text"
                          required
                          minLength={5}
                          value={supTitleEn}
                          onChange={(e) => setSupTitleEn(e.target.value)}
                          placeholder="English thesis title..."
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'المشرف الرئيسي' : 'Primary Supervisor'}
                        </label>
                        <SearchableSelect
                          options={supervisorSelectOptions}
                          value={supPrimaryId}
                          onChange={setSupPrimaryId}
                          placeholder={isAr ? 'اختر المشرف الرئيسي...' : 'Select primary...'}
                          ariaLabel={isAr ? 'المشرف الرئيسي' : 'Primary Supervisor'}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'المشرف المساعد (اختياري)' : 'Co-Supervisor (Optional)'}
                        </label>
                        <SearchableSelect
                          options={supervisorSelectOptions}
                          value={supCoId}
                          onChange={setSupCoId}
                          placeholder={isAr ? 'اختياري...' : 'Optional co-supervisor...'}
                          ariaLabel={isAr ? 'المشرف المساعد (اختياري)' : 'Co-Supervisor (Optional)'}
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sup-decree" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'رقم قرار القسم' : 'Department Decree Ref'}
                        </label>
                        <input
                          id="dept-sup-decree"
                          type="text"
                          value={supDecreeRef}
                          onChange={(e) => setSupDecreeRef(e.target.value)}
                          placeholder="DEC-DEPT-SUP-2026"
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 font-mono"
                        />
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={supApproveProposal}
                          onChange={(e) => setSupApproveProposal(e.target.checked)}
                          className="rounded border-slate-300 text-emerald-700"
                        />
                        <span>
                          {isAr
                            ? 'اعتماد المقترح والانتقال لمرحلة البحث النشط (إذا كان الطالب بانتظار تسجيل العنوان)'
                            : 'Approve proposal & advance to Active Research (when Thesis Proposal Pending)'}
                        </span>
                      </label>
                      <button
                        type="submit"
                        disabled={busy}
                        className="btn-brand px-4 py-2 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>
                          {isAr ? 'تسجيل الرسالة وتكليف المشرف' : 'Register Thesis & Supervisor'}
                        </span>
                      </button>
                    </div>
                  </form>
                )
              )}
            </section>
          )}

          {/* Faculty Supervision Capacity Matrix */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900">
                {isAr
                  ? 'نصاب الإشراف العلمي وأعباء أعضاء هيئة التدريس'
                  : 'Faculty Supervision Capacity & Department Load'}
              </h2>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {formatNumberEn(data.supervisors.length)}{' '}
                {isAr ? 'مشرف مؤهل' : 'eligible faculty'}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'عضو هيئة التدريس والدرجة' : 'Faculty & Academic Rank'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'النصاب الإشرافي النشط' : 'Active Supervision Cap'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'ماجستير / دكتوراه' : 'M.Sc. / Ph.D.'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'العبء التدريسي الفعلي' : 'Effective Teaching Load'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'طلبة القسم المسندون' : 'Assigned Department Students'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {data.supervisors.map((sp) => {
                    const ratioPct = Math.min(
                      100,
                      Math.round(
                        (sp.activeSupervisedCount /
                          Math.max(1, sp.maxConcurrentSupervisedStudents)) *
                          100
                      )
                    );
                    const atCap = sp.activeSupervisedCount >= sp.maxConcurrentSupervisedStudents;
                    return (
                      <tr key={sp.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 align-top">
                          <div className="font-semibold text-slate-900">
                            {isAr ? sp.fullNameAr : sp.fullNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? sp.academicRankAr : sp.academicRankEn}
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top w-52">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums mb-1">
                            <span className={atCap ? 'text-amber-800 font-semibold' : 'text-slate-700'}>
                              {formatNumberEn(sp.activeSupervisedCount)} /{' '}
                              {formatNumberEn(sp.maxConcurrentSupervisedStudents)}
                            </span>
                            <span className="text-slate-500">
                              {atCap ? (isAr ? 'مكتمل النصاب' : 'At Cap') : `${ratioPct}%`}
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full ${atCap ? 'bg-amber-600' : 'bg-emerald-600'}`}
                              style={{ width: `${ratioPct}%` }}
                            />
                          </div>
                        </td>
                        <td className="px-4 py-3 align-top text-end font-mono tabular-nums text-slate-700">
                          {formatNumberEn(sp.mastersThesesCount)} /{' '}
                          {formatNumberEn(sp.doctorateThesesCount)}
                        </td>
                        <td className="px-4 py-3 align-top text-end font-mono tabular-nums text-slate-700">
                          {formatNumberEn(sp.effectiveTeachingLoad)} /{' '}
                          {formatNumberEn(sp.maxCoursesPerLecturer)}
                        </td>
                        <td className="px-4 py-3 align-top">
                          {sp.departmentTheses.length === 0 ? (
                            <span className="text-slate-500">
                              {isAr ? 'لا يوجد حالياً' : 'None currently'}
                            </span>
                          ) : (
                            <div className="space-y-1">
                              {sp.departmentTheses.map((dt) => (
                                <div key={`${dt.thesisId}-${dt.roleType}`} className="text-[11px]">
                                  <span className="font-mono text-slate-700">
                                    {dt.registrationNo}
                                  </span>{' '}
                                  <span className="text-slate-900">
                                    {isAr ? dt.studentNameAr : dt.studentNameEn}
                                  </span>{' '}
                                  <span className="text-slate-500">
                                    ({dt.roleType === 'PRIMARY' ? (isAr ? 'رئيسي' : 'Primary') : isAr ? 'مساعد' : 'Co'})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* SECTION 3: THESIS PROGRESS TRACKING */}
      {activeSection === 'theses' && (
        <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3 bg-slate-50/60">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', ar: 'جميع الرسائل', en: 'All Theses' },
                  { id: 'READY_FOR_DEFENSE', ar: 'جاهزة للمناقشة', en: 'Defense Ready' },
                  { id: 'MIDTERM_PENDING', ar: 'منتصف المدة (ماجستير)', en: "Master's Mid-Term Pending" },
                  { id: 'MISSING_REPORT', ar: 'بانتظار تقرير دوري', en: 'Missing Report' },
                  { id: 'PLAGIARISM_ALERT', ar: 'تجاوز الاستلال', en: 'Plagiarism Alert' },
                  { id: 'PROPOSAL_PENDING', ar: 'قيد الاعتماد', en: 'Proposal Pending' },
                ] as Array<{ id: ThesisTrackerFilter; ar: string; en: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setThesisFilter(f.id)}
                  className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                    thesisFilter === f.id
                      ? 'border-brand bg-brand-soft text-brand font-semibold'
                      : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? f.ar : f.en}
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-400 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="search"
                value={thesisSearch}
                onChange={(e) => setThesisSearch(e.target.value)}
                aria-label={isAr ? 'بحث في عناوين الرسائل والطلبة' : 'Search theses or students'}
                placeholder={isAr ? 'بحث في العناوين والطلبة...' : 'Search theses or students...'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs text-slate-800"
              />
            </div>
          </div>

          {filteredTheses.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد رسائل أو أطروحات مطابقة لمعايير التصفية الحالية.'
                : 'No theses match the current progress filter.'}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                  <tr>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'الطالب وعنوان الأطروحة' : 'Student & Thesis Title'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'المشرفون' : 'Supervisors'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                      {isAr ? 'آخر تقرير دوري' : 'Latest Periodic Report'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'الاستلال والجاهزية' : 'Plagiarism & Readiness'}
                    </th>
                    <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                      {isAr ? 'المتابعة والتقييم' : 'Progress Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredTheses.map((th) => {
                    const plagAlert = th.plagiarismPct !== null && th.plagiarismPct > maxPlag;
                    return (
                      <tr key={th.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3 align-top max-w-sm">
                          <div className="font-semibold text-slate-900">
                            {isAr ? th.titleAr : th.titleEn}
                          </div>
                          <div className="mt-0.5 text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-slate-700 font-medium">
                              {th.registrationNo}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{isAr ? th.studentNameAr : th.studentNameEn}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {isAr
                                ? LIFECYCLE_LABELS[th.currentState]?.ar
                                : LIFECYCLE_LABELS[th.currentState]?.en}
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 align-top">
                          {th.supervisors.length === 0 ? (
                            <span className="text-amber-800 font-medium">
                              {isAr ? 'غير مكلف' : 'Unassigned'}
                            </span>
                          ) : (
                            <div className="space-y-0.5">
                              {th.supervisors.map((sp) => (
                                <div key={sp.assignmentId} className="text-[11px] text-slate-700">
                                  <span className="font-medium text-slate-900">
                                    {isAr ? sp.fullNameAr : sp.fullNameEn}
                                  </span>{' '}
                                  <span className="text-slate-500">
                                    ({sp.roleType === 'PRIMARY' ? (isAr ? 'رئيسي' : 'Primary') : isAr ? 'مساعد' : 'Co'})
                                  </span>
                                </div>
                              ))}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top">
                          {th.latestReport ? (
                            <div className="space-y-1">
                              <div className="flex items-center gap-2 font-mono tabular-nums">
                                <span className="font-semibold text-slate-900">
                                  {formatNumberEn(th.latestReport.completionPct)}%
                                </span>
                                <span
                                  className={
                                    th.latestReport.isSatisfactory
                                      ? 'text-emerald-800 font-medium'
                                      : 'text-red-700 font-semibold'
                                  }
                                >
                                  {th.latestReport.isSatisfactory
                                    ? isAr
                                      ? 'مرضٍ'
                                      : 'Satisfactory'
                                    : isAr
                                      ? 'غير مرضٍ (إنذار)'
                                      : 'Unsatisfactory'}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {th.latestReport.reportTerm} ·{' '}
                                {isAr
                                  ? `${formatNumberEn(th.reportsCount)} تقرير`
                                  : `${formatNumberEn(th.reportsCount)} report(s)`}
                              </div>
                            </div>
                          ) : (
                            <span className="text-slate-500">
                              {isAr ? 'لم يُقدّم تقرير بعد' : 'No report yet'}
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-end font-mono tabular-nums">
                          {th.plagiarismPct !== null ? (
                            <div
                              className={`font-semibold ${
                                plagAlert ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {formatNumberEn(th.plagiarismPct)}%
                            </div>
                          ) : (
                            <div className="text-slate-500">—</div>
                          )}
                          <div
                            className={`mt-0.5 text-[11px] font-sans ${
                              th.isReadyForDefense
                                ? 'text-emerald-800 font-medium'
                                : plagAlert
                                  ? 'text-red-700 font-medium'
                                  : 'text-slate-500'
                            }`}
                          >
                            {th.isReadyForDefense
                              ? isAr
                                ? 'مؤهلة للمناقشة'
                                : 'Ready for Viva'
                              : plagAlert
                                ? isAr
                                  ? 'تجاوز الحد المسموح'
                                  : 'Exceeds Limit'
                                : isAr
                                  ? 'قيد الاستكمال'
                                  : 'In Progress'}
                          </div>
                          {th.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                            <div
                              className={`mt-1 text-[11px] font-sans ${
                                th.midtermEvalStatus === 'PASSED'
                                  ? 'text-emerald-800 font-medium'
                                  : th.midtermEvalStatus === 'FAILED'
                                    ? 'text-red-700 font-semibold'
                                    : 'text-amber-800 font-medium'
                              }`}
                            >
                              {isAr ? 'منتصف المدة: ' : 'Mid-Term: '}
                              {isAr
                                ? MASTERS_MIDTERM_EVAL_LABELS[th.midtermEvalStatus ?? 'PENDING']?.ar
                                : MASTERS_MIDTERM_EVAL_LABELS[th.midtermEvalStatus ?? 'PENDING']?.en}
                              {typeof th.midtermEvalScore === 'number'
                                ? ` (${formatNumberEn(th.midtermEvalScore)}%)`
                                : ''}
                            </div>
                          )}
                          {th.verdict && (
                            <div className="mt-0.5 text-[11px] font-sans text-slate-700">
                              {isAr ? VERDICT_LABELS[th.verdict]?.ar : VERDICT_LABELS[th.verdict]?.en}
                            </div>
                          )}
                        </td>

                        <td className="px-4 py-3 align-top text-end">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {canSubmitPeriodicReport && (
                              <button
                                type="button"
                                onClick={() => {
                                  setReportModalThesis(th);
                                  setReportCompletionPct(th.latestReport?.completionPct ?? 50);
                                  setReportSatisfactory(true);
                                  setReportRemarksAr('');
                                  setReportRemarksEn('');
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <FileText className="w-3 h-3 text-brand" />
                                <span>{isAr ? 'تقرير دوري' : 'Log Report'}</span>
                              </button>
                            )}
                            {canRecordMidtermEval &&
                              th.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMidtermModalThesis(th);
                                    setMidtermStatusInput(
                                      th.midtermEvalStatus && th.midtermEvalStatus !== 'PENDING'
                                        ? th.midtermEvalStatus
                                        : 'PASSED'
                                    );
                                    setMidtermScoreInput(
                                      th.midtermEvalScore !== null &&
                                        th.midtermEvalScore !== undefined
                                        ? String(th.midtermEvalScore)
                                        : ''
                                    );
                                    setMidtermDateInput(
                                      th.midtermEvalDate || new Date().toISOString().slice(0, 10)
                                    );
                                    setMidtermDecreeInput(th.midtermEvalDecreeRef || '');
                                    setMidtermRemarksArInput(th.midtermEvalRemarksAr || '');
                                    setMidtermRemarksEnInput(th.midtermEvalRemarksEn || '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap shrink-0"
                                >
                                  <ClipboardCheck className="w-3 h-3 text-amber-800" />
                                  <span>{isAr ? 'منتصف المدة' : 'Mid-Term'}</span>
                                </button>
                              )}
                            {canRecordPlagiarism && (
                              <button
                                type="button"
                                onClick={() => {
                                  setPlagiarismModalThesis(th);
                                  setPlagiarismPctInput(th.plagiarismPct ?? 12);
                                  setPlagiarismMarkReady(true);
                                }}
                                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                <ClipboardCheck className="w-3 h-3 text-brand" />
                                <span>{isAr ? 'الاستلال' : 'Plagiarism'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onOpenLifecycle(th.studentId)}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{isAr ? 'التفاصيل' : 'Details'}</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SECTION 4: DEFENSE COMMITTEE & SCHEDULING */}
      {activeSection === 'milestone_queue' && (
        <ThesisMilestoneReviewQueue
          departmentId={selectedDeptId || undefined}
          onOpenStudentProfile={onOpenStudentProfile}
          onDataChanged={() => {
            loadGovernanceData();
            onDataChanged();
          }}
        />
      )}

      {activeSection === 'defense' && (
        <div className="space-y-5">
          {/* Part A: Defense Committee Roster Oversight */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'متابعة تشكيل لجان المناقشة (القرار 501)'
                    : 'Defense Committee Composition & Viva Readiness'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'يشترط القرار 501 رئيس لجنة + ممتحناً خارجياً واجتياز فحص الاستلال لتأهيل الرسالة لجدولة المناقشة.'
                    : 'Decree 501 requires a Committee Chair, an External Examiner, and plagiarism clearance before Viva scheduling.'}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                    { id: 'READY', ar: 'لجنة مكتملة', en: 'Committee Complete' },
                    { id: 'INCOMPLETE', ar: 'بانتظار التشكيل', en: 'Pending Formation' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setDefenseFilter(f.id)}
                    className={`px-2.5 py-1 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 ${
                      defenseFilter === f.id
                        ? 'border-brand bg-brand-soft text-brand font-semibold'
                        : 'border-slate-200 bg-white text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? f.ar : f.en}
                  </button>
                ))}
              </div>
            </div>

            {defenseCandidateTheses.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد رسائل ضمن نطاق التصفية المحدد حالياً.'
                  : 'No department theses match this committee readiness filter.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {defenseCandidateTheses.map((th) => (
                  <div
                    key={th.id}
                    className="p-4 flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4"
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono tabular-nums font-semibold text-slate-700">
                          {th.registrationNo}
                        </span>
                        <span className="font-bold text-slate-900">
                          {isAr ? th.studentNameAr : th.studentNameEn}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span className="text-slate-600">
                          {isAr
                            ? LIFECYCLE_LABELS[th.currentState]?.ar
                            : LIFECYCLE_LABELS[th.currentState]?.en}
                        </span>
                      </div>
                      <div className="text-xs text-slate-800 font-medium">
                        {isAr ? th.titleAr : th.titleEn}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 text-[11px] pt-1">
                        <span
                          className={
                            th.isReadyForDefense
                              ? 'text-emerald-800 font-medium'
                              : 'text-amber-800 font-medium'
                          }
                        >
                          {th.isReadyForDefense
                            ? isAr
                              ? `اجتاز الاستلال (${formatNumberEn(th.plagiarismPct ?? 0)}%)`
                              : `Plagiarism Cleared (${formatNumberEn(th.plagiarismPct ?? 0)}%)`
                            : isAr
                              ? 'بانتظار اعتماد الاستلال'
                              : 'Plagiarism Audit Pending'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">
                          ·
                        </span>
                        <span
                          className={
                            th.committeeSummary.isDecree501Complete
                              ? 'text-emerald-800 font-semibold'
                              : 'text-slate-600'
                          }
                        >
                          {th.committeeSummary.isDecree501Complete
                            ? isAr
                              ? `لجنة مكتملة (${formatNumberEn(th.committeeSummary.count)} أعضاء)`
                              : `Committee Ready (${formatNumberEn(th.committeeSummary.count)} members)`
                            : isAr
                              ? `بانتظار اعتماد العميد/الإدارة (رئيس: ${th.committeeSummary.hasChair ? 'نعم' : 'لا'} · خارجي: ${th.committeeSummary.hasExternal ? 'نعم' : 'لا'})`
                              : `Awaiting Dean/Director Formation (Chair: ${th.committeeSummary.hasChair ? 'Yes' : 'No'} · External: ${th.committeeSummary.hasExternal ? 'Yes' : 'No'})`}
                        </span>
                        {th.defenseDate && (
                          <>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="font-mono tabular-nums text-slate-700">
                              {th.defenseDate} ({th.defenseVenue || '—'})
                            </span>
                          </>
                        )}
                      </div>

                      {th.defenseCommittee.length > 0 && (
                        <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 pt-1">
                          {th.defenseCommittee.map((m) => (
                            <div
                              key={m.id}
                              className="rounded border border-slate-200 bg-slate-50/70 px-2.5 py-1.5 text-[11px] flex items-center justify-between gap-2"
                            >
                              <div className="truncate">
                                <span className="font-semibold text-slate-900">
                                  {isAr ? m.memberNameAr : m.memberNameEn}
                                </span>{' '}
                                <span className="text-slate-500">
                                  · {isAr ? m.affiliationAr : m.affiliationEn}
                                </span>
                              </div>
                              <span className="text-slate-700 font-medium whitespace-nowrap shrink-0">
                                {isAr
                                  ? COMMITTEE_ROLE_LABELS[m.roleLabel]?.ar
                                  : COMMITTEE_ROLE_LABELS[m.roleLabel]?.en}
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canIssueDefenseDocs && (
                        <button
                          type="button"
                          onClick={() => openElectronicCommitteeForm(th)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>
                            {isAr ? 'النموذج الإلكتروني والإشعارات' : 'Electronic Form & Floor Plan'}
                          </span>
                        </button>
                      )}
                      {canManageSchedules && (
                        <button
                          type="button"
                          onClick={() => openScheduleForThesis(th)}
                          className="inline-flex items-center gap-1 rounded-md border border-brand bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:bg-emerald-100 whitespace-nowrap"
                        >
                          <CalendarClock className="w-3.5 h-3.5" />
                          <span>{isAr ? 'حجز قاعة مناقشة' : 'Schedule Viva Slot'}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenLifecycle(th.studentId)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{isAr ? 'ملف الأطروحة' : 'Open Thesis'}</span>
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Part B: Electronic Defense Committee Form & Architectural Defense Hall Floor Plan */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'نموذج لجنة المناقشة الإلكتروني والمخطط الهندسي للقاعة'
                    : 'Electronic Defense Committee Form & Hall Floor Plan'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                  <span>
                    {isAr
                      ? 'إصدار وثائق جدولة المناقشة الموقعة بتقنية HMAC-SHA256، وإرسال إشعارات البريد الإلكتروني لأعضاء اللجنة، ومعاينة توزيع القاعة.'
                      : 'Issue HMAC-SHA256 verified defense scheduling orders, dispatch committee email notices, and inspect live Viva hall floor plans.'}
                  </span>
                  <span aria-hidden="true" className="text-slate-300">
                    ·
                  </span>
                  <span className="font-mono text-[10px] text-slate-600">
                    {data.smtpStatus?.configured
                      ? isAr
                        ? `بوابة البريد SMTP مفعلة (${data.smtpStatus.fromMasked})`
                        : `SMTP Active (${data.smtpStatus.fromMasked})`
                      : isAr
                        ? 'بوابة الإشعارات: حفظ في طابور البوابة (بانتظار SMTP)'
                        : 'Email Gateway: Portal Dispatch Queue (SMTP optional)'}
                  </span>
                </p>
              </div>
              {canIssueDefenseDocs && (
                <button
                  type="button"
                  onClick={() => setCommitteeFormOpen((prev) => !prev)}
                  className="btn-brand px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>
                    {committeeFormOpen
                      ? isAr
                        ? 'إخفاء النموذج الإلكتروني'
                        : 'Hide Electronic Form'
                      : isAr
                        ? 'فتح النموذج الإلكتروني للجنة'
                        : 'Open Electronic Committee Form'}
                  </span>
                </button>
              )}
            </div>

            {committeeFormOpen && canIssueDefenseDocs && (
              <form
                onSubmit={handleGenerateCommitteeDocument}
                className="border-b border-slate-200 bg-slate-50/40 p-4 space-y-4"
              >
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="dept-com-thesis" className="block text-xs font-medium text-slate-700 mb-1">
                      {isAr ? 'الرسالة العلمية / الطالب الباحث' : 'Candidate Thesis'}
                    </label>
                    <select
                      id="dept-com-thesis"
                      value={committeeFormThesisId}
                      onChange={(e) => {
                        const nextId = e.target.value;
                        setCommitteeFormThesisId(nextId);
                        const found = data.theses.find((tItem) => tItem.id === nextId);
                        if (found) {
                          syncFormEmailsFromThesis(found);
                          setCommitteeFormMode(
                            found.isReadyForDefense && found.committeeSummary.isDecree501Complete
                              ? 'FORMAL_DEFENSE_ORDER'
                              : 'DEPT_NOMINATION_DRAFT'
                          );
                          const existingViva = data.schedules.find(
                            (sch) =>
                              sch.eventType === 'THESIS_VIVA' &&
                              sch.status === 'SCHEDULED' &&
                              sch.studentId === found.studentId
                          );
                          setCommitteeFormScheduleId(existingViva?.id || '');
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      {data.theses.map((th) => (
                        <option key={th.id} value={th.id}>
                          {th.registrationNo} — {isAr ? th.studentNameAr : th.studentNameEn} (
                          {th.committeeSummary.isDecree501Complete
                            ? isAr
                              ? 'لجنة مكتملة'
                              : 'Committee Ready'
                            : isAr
                              ? 'قيد التشكيل'
                              : 'Pending Committee'}
                          )
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="dept-com-mode" className="block text-xs font-medium text-slate-700 mb-1">
                      {isAr ? 'نوع الوثيقة الصادرة' : 'Document Issuance Mode'}
                    </label>
                    <select
                      id="dept-com-mode"
                      value={committeeFormMode}
                      onChange={(e) =>
                        setCommitteeFormMode(e.target.value as DefenseSchedulingDocumentMode)
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                    >
                      <option value="FORMAL_DEFENSE_ORDER">
                        {isAr
                          ? 'قرار جدولة مناقشة رسمي (DEF — يتطلب لجنة + استلال)'
                          : 'Formal Defense Scheduling Order (DEF — Decree 501)'}
                      </option>
                      <option value="DEPT_NOMINATION_DRAFT">
                        {isAr
                          ? 'مذكرة مسودة ترشيح قسم (DOC — قبل تشكيل اللجنة)'
                          : 'Department Nomination Draft Memo (DOC — Watermarked)'}
                      </option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="dept-com-decree-ref" className="block text-xs font-medium text-slate-700 mb-1">
                      {isAr ? 'مرجع القرار / محضر مجلس القسم' : 'Decree & Council Session Ref'}
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        id="dept-com-decree-ref"
                        type="text"
                        value={committeeFormDecreeRef}
                        onChange={(e) => setCommitteeFormDecreeRef(e.target.value)}
                        placeholder="DEC-501-VIVA"
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900"
                      />
                      <input
                        type="text"
                        aria-label={isAr ? 'مرجع جلسة مجلس القسم' : 'Council Session Ref'}
                        value={committeeFormCouncilRef}
                        onChange={(e) => setCommitteeFormCouncilRef(e.target.value)}
                        placeholder={isAr ? 'جلسة #14' : 'Council #14'}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs font-mono text-slate-900"
                      />
                    </div>
                  </div>
                </div>

                {selectedCommitteeFormThesis &&
                  committeeFormMode === 'FORMAL_DEFENSE_ORDER' &&
                  (!selectedCommitteeFormThesis.isReadyForDefense ||
                    !selectedCommitteeFormThesis.committeeSummary.isDecree501Complete) && (
                    <div className="rounded-md border border-amber-300 bg-amber-50 px-3.5 py-2 text-xs text-amber-950 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
                        <span>
                          {isAr
                            ? 'وفق القرار 501، لا يمكن إصدار قرار جدولة رسمي قبل اجتياز الاستلال واعتماد رئيس اللجنة والممتحن الخارجي من العميد. يمكنك التحويل إلى وضع المسودة (DOC).'
                            : 'Decree 501 requires plagiarism clearance and Chair + External Examiner formation before issuing a Formal Order. Switch to Draft Memo mode if pending.'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => setCommitteeFormMode('DEPT_NOMINATION_DRAFT')}
                        className="rounded border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
                      >
                        {isAr ? 'تحويل لمسودة' : 'Use Draft Mode'}
                      </button>
                    </div>
                  )}

                {/* Schedule Link or Inline Viva Room Booking */}
                <div className="rounded-lg border border-slate-200 bg-white p-3.5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {isAr ? 'ربط موعد المناقشة والقاعة' : 'Viva Schedule & Venue Allocation'}
                    </span>
                    <select
                      aria-label={isAr ? 'ربط موعد المناقشة والقاعة' : 'Viva Schedule & Venue Allocation'}
                      value={committeeFormScheduleId}
                      onChange={(e) => setCommitteeFormScheduleId(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
                    >
                      <option value="">
                        {isAr
                          ? '+ حجز موعد وقاعة جديدة الآن ضمن الوثيقة'
                          : '+ Book new Viva slot inline with this form'}
                      </option>
                      {matchingThesisSchedules.map((sch) => (
                        <option key={sch.id} value={sch.id}>
                          {sch.eventDate} ({sch.startTime}–{sch.endTime}) · {sch.roomCode}
                        </option>
                      ))}
                    </select>
                  </div>

                  {!committeeFormScheduleId && (
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                      <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                        <div className="col-span-2 sm:col-span-3">
                          <label htmlFor="dept-com-room" className="block text-[11px] font-medium text-slate-600 mb-1">
                            {isAr ? 'القاعة / المدرج' : 'Room / Hall'}
                          </label>
                          <select
                            id="dept-com-room"
                            value={committeeFormRoomId}
                            onChange={(e) => setCommitteeFormRoomId(e.target.value)}
                            className={`w-full rounded-md border px-2.5 py-1.5 text-xs text-slate-900 ${
                              committeeConflictPreview?.roomOccupied
                                ? 'border-red-400 bg-red-50/40'
                                : 'border-slate-300 bg-white'
                            }`}
                          >
                            {data.rooms.map((rm) => (
                              <option key={rm.id} value={rm.id}>
                                {rm.code} — {isAr ? rm.nameAr : rm.nameEn}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label htmlFor="dept-com-date" className="block text-[11px] font-medium text-slate-600 mb-1">
                            {isAr ? 'التاريخ' : 'Date'}
                          </label>
                          <input
                            id="dept-com-date"
                            type="date"
                            value={committeeFormDate}
                            onChange={(e) => setCommitteeFormDate(e.target.value)}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                          />
                        </div>
                        <div>
                          <label htmlFor="dept-com-start" className="block text-[11px] font-medium text-slate-600 mb-1">
                            {isAr ? 'من' : 'Start'}
                          </label>
                          <input
                            id="dept-com-start"
                            type="time"
                            value={committeeFormStartTime}
                            onChange={(e) => setCommitteeFormStartTime(e.target.value)}
                            className={`w-full rounded-md border px-2.5 py-1.5 text-xs font-mono text-slate-900 ${
                              committeeConflictPreview?.hasConflict
                                ? 'border-red-400 bg-red-50/40'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </div>
                        <div>
                          <label htmlFor="dept-com-end" className="block text-[11px] font-medium text-slate-600 mb-1">
                            {isAr ? 'إلى' : 'End'}
                          </label>
                          <input
                            id="dept-com-end"
                            type="time"
                            value={committeeFormEndTime}
                            onChange={(e) => setCommitteeFormEndTime(e.target.value)}
                            className={`w-full rounded-md border px-2.5 py-1.5 text-xs font-mono text-slate-900 ${
                              committeeConflictPreview?.hasConflict
                                ? 'border-red-400 bg-red-50/40'
                                : 'border-slate-300 bg-white'
                            }`}
                          />
                        </div>
                        <div>
                          <label htmlFor="dept-com-attendees" className="block text-[11px] font-medium text-slate-600 mb-1">
                            {isAr ? 'الحضور المتوقع' : 'Attendees'}
                          </label>
                          <input
                            id="dept-com-attendees"
                            type="number"
                            min={1}
                            max={500}
                            value={committeeFormAttendees}
                            onChange={(e) => setCommitteeFormAttendees(Number(e.target.value))}
                            className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                          />
                        </div>
                      </div>

                      <div className="lg:col-span-5">
                        {committeeFormMode === 'FORMAL_DEFENSE_ORDER' ? (
                          <ScheduleConflictSidePanel
                            preview={committeeConflictPreview}
                            loading={committeeConflictLoading}
                            eventDate={committeeFormDate}
                            startTime={committeeFormStartTime}
                            endTime={committeeFormEndTime}
                            isAr={isAr}
                            onApplySuggestedSlot={(slot) => {
                              setCommitteeFormStartTime(slot.startTime);
                              setCommitteeFormEndTime(slot.endTime);
                            }}
                          />
                        ) : (
                          <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600">
                            {isAr
                              ? 'وضع المسودة الأولية: لن يتم حجز القاعة نهائياً إلا بعد اعتماد التشكيل والتحويل إلى أمر مناقشة رسمي.'
                              : 'Nomination Draft Mode: Hall reservation is locked only upon switching to Formal Defense Order.'}
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>

                {/* Committee Members & Email Dispatch Routing */}
                <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900">
                      {isAr
                        ? 'عناوين البريد الإلكتروني لأعضاء لجنة المناقشة'
                        : 'Defense Committee Member Email Routing'}
                    </span>
                    <span className="text-[11px] text-slate-500">
                      {isAr
                        ? 'تُحفظ العناوين المدخلة على سجل اللجنة وتُرسل الإشعارات آلياً'
                        : 'Provided emails persist on committee records for automated notice dispatch'}
                    </span>
                  </div>
                  {!selectedCommitteeFormThesis ||
                  selectedCommitteeFormThesis.defenseCommittee.length === 0 ? (
                    <div className="p-4 text-xs text-slate-500 text-center">
                      {isAr
                        ? 'لا يوجد أعضاء لجنة مدرجون لهذه الرسالة بعد — في وضع المسودة سيتم توثيق المقترح بانتظار اعتماد العميد.'
                        : 'No defense committee members assigned yet — draft mode records the nomination memo pending Dean approval.'}
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-200">
                      {selectedCommitteeFormThesis.defenseCommittee.map((member) => (
                        <div
                          key={member.id}
                          className="px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900">
                              {isAr ? member.memberNameAr : member.memberNameEn}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {isAr
                                ? COMMITTEE_ROLE_LABELS[member.roleLabel]?.ar
                                : COMMITTEE_ROLE_LABELS[member.roleLabel]?.en}{' '}
                              · {isAr ? member.affiliationAr : member.affiliationEn}
                            </div>
                          </div>
                          <div className="sm:w-72 shrink-0">
                            <input
                              type="email"
                              dir="ltr"
                              value={committeeFormMemberEmails[member.id] ?? ''}
                              onChange={(e) =>
                                setCommitteeFormMemberEmails((prev) => ({
                                  ...prev,
                                  [member.id]: e.target.value,
                                }))
                              }
                              aria-label={isAr ? `البريد الإلكتروني للعضو ${member.memberNameAr}` : `Email for ${member.memberNameEn}`}
                              placeholder="member@university.edu.ly"
                              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono text-slate-900"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Directives & Notification Switches */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="dept-com-notes-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'توجيهات اللجنة والطباعة (عربي)' : 'Session Directives (Arabic)'}
                    </label>
                    <input
                      id="dept-com-notes-ar"
                      type="text"
                      value={committeeFormNotesAr}
                      onChange={(e) => setCommitteeFormNotesAr(e.target.value)}
                      placeholder={
                        isAr
                          ? 'الحضور قبل بدء المناقشة بنصف ساعة واستكمال نموذج التقييم...'
                          : 'Arabic directives...'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="dept-com-notes-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'توجيهات اللجنة (إنجليزي)' : 'Session Directives (English)'}
                    </label>
                    <input
                      id="dept-com-notes-en"
                      type="text"
                      dir="ltr"
                      value={committeeFormNotesEn}
                      onChange={(e) => setCommitteeFormNotesEn(e.target.value)}
                      placeholder="Please convene 30 minutes prior to the scheduled Viva session..."
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={committeeFormSendEmails}
                        onChange={(e) => setCommitteeFormSendEmails(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-700"
                      />
                      <span>
                        {isAr
                          ? 'إرسال إشعارات البريد الإلكتروني لأعضاء اللجنة تلقائياً'
                          : 'Auto-dispatch email notices to committee members'}
                      </span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={committeeFormNotifyStudent}
                        onChange={(e) => setCommitteeFormNotifyStudent(e.target.checked)}
                        className="rounded border-slate-300 text-emerald-700"
                      />
                      <span>
                        {isAr ? 'إشعار الطالب الباحث بالموعد' : 'Notify candidate student'}
                      </span>
                    </label>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setCommitteeFormOpen(false)}
                      className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                    >
                      {isAr ? 'إلغاء' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={
                        busy ||
                        !selectedCommitteeFormThesis ||
                        (committeeFormMode === 'FORMAL_DEFENSE_ORDER' &&
                          !committeeFormScheduleId &&
                          Boolean(committeeConflictPreview?.hasConflict))
                      }
                      className="btn-brand px-4 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      <span>
                        {isAr
                          ? 'إصدار الوثيقة وإرسال الإشعارات'
                          : 'Issue Defense Document & Dispatch Emails'}
                      </span>
                    </button>
                  </div>
                </div>
              </form>
            )}

            {/* Architectural Floor Plan Visualizer */}
            <div className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="font-semibold text-slate-700">
                  {isAr ? activeFloorPlanContext.sourceLabelAr : activeFloorPlanContext.sourceLabelEn}
                </div>

                {!committeeFormOpen && !schedFormOpen && (
                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label={isAr ? 'اختر قاعة للمعاينة' : 'Inspect room floor plan'}
                      value={floorPlanInspectRoomId}
                      onChange={(e) => setFloorPlanInspectRoomId(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
                    >
                      {data.rooms.map((rm) => (
                        <option key={rm.id} value={rm.id}>
                          {rm.code} — {isAr ? rm.nameAr : rm.nameEn}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={isAr ? 'معاينة لجنة رسالة' : 'Preview thesis committee on floor plan'}
                      value={floorPlanInspectThesisId}
                      onChange={(e) => setFloorPlanInspectThesisId(e.target.value)}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs text-slate-800"
                    >
                      {data.theses.map((th) => (
                        <option key={th.id} value={th.id}>
                          {th.registrationNo} — {isAr ? th.studentNameAr : th.studentNameEn}
                        </option>
                      ))}
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-600">
                      <span>{isAr ? 'المقاعد:' : 'Seats:'}</span>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        value={floorPlanInspectAttendees}
                        onChange={(e) => setFloorPlanInspectAttendees(Number(e.target.value))}
                        className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs font-mono text-slate-900"
                      />
                    </label>
                  </div>
                )}
              </div>

              <DefenseHallFloorPlan
                room={activeFloorPlanContext.room}
                expectedAttendees={activeFloorPlanContext.attendees}
                committeeMembers={activeFloorPlanContext.thesis?.defenseCommittee ?? []}
                candidateNameAr={activeFloorPlanContext.thesis?.studentNameAr}
                candidateNameEn={activeFloorPlanContext.thesis?.studentNameEn}
                isAr={isAr}
              />
            </div>
          </section>

          {/* Part C: Issued Defense Scheduling Documents & Automated Committee Email Logs */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'سجل وثائق جدولة المناقشة وإشعارات اللجنة الصادرة'
                    : 'Issued Defense Scheduling Documents & Email Dispatch Log'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'معاينة وطباعة النماذج الصادرة برمز التحقق QR ومتابعة حالة إرسال البريد الإلكتروني لكل عضو لجنة.'
                    : 'Preview and print A4 QR-verified defense scheduling forms and track per-member email dispatch status.'}
                </p>
              </div>
              <div className="text-xs font-mono tabular-nums text-slate-600">
                {formatNumberEn(data.defenseSchedulingDocuments?.length ?? 0)}{' '}
                {isAr ? 'وثيقة' : 'documents'}
              </div>
            </div>

            {!data.defenseSchedulingDocuments || data.defenseSchedulingDocuments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لم تُصدر وثائق جدولة إلكترونية للجنة المناقشة في هذا القسم بعد.'
                  : 'No electronic defense scheduling documents have been issued in this department yet.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {data.defenseSchedulingDocuments.map((doc) => (
                  <div key={doc.hash} className="p-4 space-y-3">
                    <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono tabular-nums font-bold text-slate-900">
                            {doc.serialNo}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span
                            className={
                              doc.isDraftWatermark
                                ? 'text-amber-800 font-semibold'
                                : 'text-emerald-800 font-semibold'
                            }
                          >
                            {doc.isDraftWatermark
                              ? isAr
                                ? 'مسودة ترشيح قسم'
                                : 'Draft Memo'
                              : isAr
                                ? 'قرار جدولة رسمي'
                                : 'Formal Defense Order'}
                          </span>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="font-medium text-slate-900">
                            {isAr ? doc.studentNameAr : doc.studentNameEn} (
                            <span className="font-mono">{doc.registrationNo}</span>)
                          </span>
                        </div>
                        <div className="text-xs text-slate-700">
                          {isAr ? doc.thesisTitleAr : doc.thesisTitleEn}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums flex flex-wrap items-center gap-2">
                          <span>
                            {doc.eventDate
                              ? `${doc.eventDate}${doc.startTime ? ` ${doc.startTime}–${doc.endTime}` : ''}`
                              : isAr
                                ? 'بدون موعد محدد'
                                : 'Date TBD'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {doc.roomCode
                              ? `${doc.roomCode} (${isAr ? doc.roomNameAr : doc.roomNameEn})`
                              : isAr
                                ? 'القاعة غير محددة'
                                : 'Room TBD'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatDateTimeEn(doc.issuedAt)}</span>
                          <span aria-hidden="true">·</span>
                          <span className={doc.signatureVerified ? 'text-emerald-800' : 'text-red-700'}>
                            {doc.signatureVerified
                              ? isAr
                                ? 'HMAC موثق ✓'
                                : 'HMAC Verified ✓'
                              : isAr
                                ? 'توقيع غير متطابق'
                                : 'Signature Mismatch'}
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={exportingPdfHash === doc.hash}
                          onClick={() => handleExportDefensePdf(doc)}
                          className="btn-brand inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap shrink-0"
                        >
                          <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {exportingPdfHash === doc.hash
                              ? isAr
                                ? 'جاري التصدير...'
                                : 'Exporting...'
                              : isAr
                                ? 'تصدير PDF'
                                : 'Export PDF'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewDocModal(doc)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          <Printer className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                          <span>{isAr ? 'معاينة وطباعة A4' : 'Preview & Print A4'}</span>
                        </button>
                        {canIssueDefenseDocs && !doc.isDraftWatermark && !doc.revokedAt && (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => handleRedispatchCommitteeEmails(doc)}
                            className="inline-flex items-center gap-1 rounded-md border border-brand bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                          >
                            <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'إعادة إرسال إشعارات اللجنة' : 'Dispatch Emails'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {doc.dispatchLogs.length > 0 && (
                      <div className="rounded border border-slate-200 bg-slate-50/60 overflow-x-auto">
                        <table className="w-full text-[11px] text-start border-collapse">
                          <thead className="border-b border-slate-200 text-slate-600">
                            <tr>
                              <th scope="col" className="px-3 py-1.5 text-start font-semibold">
                                {isAr ? 'عضو اللجنة' : 'Committee Member'}
                              </th>
                              <th scope="col" className="px-3 py-1.5 text-start font-semibold">
                                {isAr ? 'الصفة' : 'Role'}
                              </th>
                              <th scope="col" className="px-3 py-1.5 text-start font-semibold">
                                {isAr ? 'البريد الإلكتروني' : 'Email'}
                              </th>
                              <th scope="col" className="px-3 py-1.5 text-start font-semibold">
                                {isAr ? 'حالة الإرسال' : 'Delivery Status'}
                              </th>
                              <th scope="col" className="px-3 py-1.5 text-end font-semibold">
                                {isAr ? 'التوقيت' : 'Timestamp'}
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-200 bg-white">
                            {doc.dispatchLogs.map((log) => (
                              <tr key={log.id}>
                                <td className="px-3 py-1.5 font-medium text-slate-900">
                                  {isAr ? log.recipientNameAr : log.recipientNameEn}
                                </td>
                                <td className="px-3 py-1.5 text-slate-600">
                                  {isAr
                                    ? COMMITTEE_ROLE_LABELS[
                                        log.recipientRole as keyof typeof COMMITTEE_ROLE_LABELS
                                      ]?.ar || log.recipientRole
                                    : COMMITTEE_ROLE_LABELS[
                                        log.recipientRole as keyof typeof COMMITTEE_ROLE_LABELS
                                      ]?.en || log.recipientRole}
                                </td>
                                <td className="px-3 py-1.5 font-mono text-slate-700" dir="ltr">
                                  {log.recipientEmailMasked || '—'}
                                </td>
                                <td className="px-3 py-1.5 font-mono">
                                  <span
                                    className={
                                      log.deliveryStatus === 'SENT'
                                        ? 'text-emerald-800 font-semibold'
                                        : log.deliveryStatus === 'QUEUED_PORTAL'
                                          ? 'text-slate-800 font-semibold'
                                          : log.deliveryStatus === 'FAILED'
                                            ? 'text-red-700 font-semibold'
                                            : 'text-amber-800'
                                    }
                                  >
                                    {log.deliveryStatus}
                                  </span>
                                  {log.errorDetail && (
                                    <span className="text-slate-500 ms-1.5">({log.errorDetail})</span>
                                  )}
                                </td>
                                <td className="px-3 py-1.5 text-end font-mono tabular-nums text-slate-500">
                                  {formatDateTimeEn(log.createdAt)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Part B: Department Room & Viva / Exam Scheduling */}
          <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'جدول جلسات المناقشة والامتحانات في القسم'
                    : 'Department Defense & Comprehensive Exam Schedule'}
                </h2>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'كشف تلقائي لتعارض القاعات، الطالب، والمشرف أو رئيس اللجنة في الوقت الفعلي.'
                    : 'Real-time conflict checking across campus rooms, candidates, and presiding faculty.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setRoomsDirectoryOpen((prev) => !prev)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {roomsDirectoryOpen
                      ? isAr
                        ? 'إخفاء إدارة القاعات'
                        : 'Hide Rooms Console'
                      : isAr
                        ? 'دليل وإدارة القاعات'
                        : 'Classrooms & Defense Halls'}
                  </span>
                </button>
                {canManageSchedules && (
                  <button
                    type="button"
                    onClick={() => setSchedFormOpen((prev) => !prev)}
                    className="btn-brand px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {schedFormOpen
                        ? isAr
                          ? 'إخفاء نموذج الحجز'
                          : 'Hide Booking Form'
                        : isAr
                          ? 'جدولة جلسة جديدة'
                          : 'Schedule New Session'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {roomsDirectoryOpen && (
              <div className="border-b border-slate-200 bg-slate-50/40 p-4">
                <CampusRoomsDirectory
                  rooms={data.allRooms ?? data.rooms}
                  schedules={data.schedules}
                  canManageRooms={canManageRooms}
                  isAr={isAr}
                  onRoomMutated={loadGovernanceData}
                  onBookRoom={(roomId) => {
                    setSchedRoomId(roomId);
                    setSchedFormOpen(true);
                  }}
                />
              </div>
            )}

            {schedFormOpen && canManageSchedules && (
              <form
                onSubmit={handleCreateSchedule}
                className="border-b border-slate-200 bg-slate-50/50 p-4"
              >
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                  <div className="lg:col-span-7 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                      <div>
                        <label htmlFor="dept-sched-type" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'نوع الجلسة' : 'Session Type'}
                        </label>
                        <select
                          id="dept-sched-type"
                          value={schedEventType}
                          onChange={(e) =>
                            setSchedEventType(e.target.value as ScheduledSessionEventType)
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                        >
                          <option value="THESIS_VIVA">{SCHEDULE_EVENT_TYPE_LABELS.THESIS_VIVA[isAr ? 'ar' : 'en']}</option>
                          <option value="COMPREHENSIVE_EXAM">
                            {SCHEDULE_EVENT_TYPE_LABELS.COMPREHENSIVE_EXAM[isAr ? 'ar' : 'en']}
                          </option>
                          <option value="COURSE_EXAM">{SCHEDULE_EVENT_TYPE_LABELS.COURSE_EXAM[isAr ? 'ar' : 'en']}</option>
                        </select>
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'القاعة / المدرج' : 'Campus Room / Hall'}
                        </label>
                        <SearchableSelect
                          options={roomSelectOptions}
                          value={schedRoomId}
                          onChange={setSchedRoomId}
                          placeholder={isAr ? 'اختر القاعة...' : 'Select room...'}
                          ariaLabel={isAr ? 'القاعة / المدرج' : 'Campus Room / Hall'}
                        />
                      </div>

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الطالب المعني' : 'Candidate Student'}
                        </label>
                        <SearchableSelect
                          options={[
                            { value: '', label: isAr ? '-- اختياري --' : '-- Optional --' },
                            ...studentSelectOptions,
                          ]}
                          value={schedStudentId}
                          onChange={setSchedStudentId}
                          placeholder={isAr ? 'اختر الطالب...' : 'Select student...'}
                          ariaLabel={isAr ? 'الطالب المعني' : 'Candidate Student'}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="dept-sched-title-ar" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'عنوان الجلسة (بالعربية)' : 'Session Title (Arabic)'}
                        </label>
                        <input
                          id="dept-sched-title-ar"
                          type="text"
                          required
                          value={schedTitleAr}
                          onChange={(e) => setSchedTitleAr(e.target.value)}
                          placeholder={isAr ? 'مناقشة رسالة ماجستير...' : 'Arabic session title...'}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'عضو هيئة التدريس المسؤول / رئيس الجلسة' : 'Presiding Faculty Member'}
                        </label>
                        <SearchableSelect
                          options={supervisorSelectOptions}
                          value={schedLeadFacultyId}
                          onChange={setSchedLeadFacultyId}
                          placeholder={isAr ? 'اختر المشرف أو رئيس الجلسة...' : 'Select presiding faculty...'}
                          ariaLabel={isAr ? 'عضو هيئة التدريس المسؤول / رئيس الجلسة' : 'Presiding Faculty Member'}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
                      <div>
                        <label htmlFor="dept-sched-date" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'التاريخ' : 'Date'}
                        </label>
                        <input
                          id="dept-sched-date"
                          type="date"
                          required
                          value={schedDate}
                          onChange={(e) => setSchedDate(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sched-start" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'من الساعة' : 'Start'}
                        </label>
                        <input
                          id="dept-sched-start"
                          type="time"
                          required
                          value={schedStartTime}
                          onChange={(e) => setSchedStartTime(e.target.value)}
                          className={`w-full rounded-lg border px-3 py-2 text-xs font-mono text-slate-900 ${
                            schedConflictPreview?.hasConflict
                              ? 'border-red-400 bg-red-50/40'
                              : 'border-slate-300 bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sched-end" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'إلى الساعة' : 'End'}
                        </label>
                        <input
                          id="dept-sched-end"
                          type="time"
                          required
                          value={schedEndTime}
                          onChange={(e) => setSchedEndTime(e.target.value)}
                          className={`w-full rounded-lg border px-3 py-2 text-xs font-mono text-slate-900 ${
                            schedConflictPreview?.hasConflict
                              ? 'border-red-400 bg-red-50/40'
                              : 'border-slate-300 bg-white'
                          }`}
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sched-attendees" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الحضور المتوقع' : 'Attendees'}
                        </label>
                        <input
                          id="dept-sched-attendees"
                          type="number"
                          min={1}
                          max={500}
                          value={schedAttendees}
                          onChange={(e) => setSchedAttendees(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                        />
                      </div>
                      <div>
                        <label htmlFor="dept-sched-decree" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'المرجع الإداري' : 'Decree Ref'}
                        </label>
                        <input
                          id="dept-sched-decree"
                          type="text"
                          value={schedDecreeRef}
                          onChange={(e) => setSchedDecreeRef(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setSchedFormOpen(false)}
                        className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={busy || Boolean(schedConflictPreview?.hasConflict)}
                        className="btn-brand px-4 py-1.5 text-xs font-semibold disabled:opacity-50"
                      >
                        {isAr ? 'تأكيد وحجز القاعة' : 'Confirm Room Booking'}
                      </button>
                    </div>
                  </div>

                  <div className="lg:col-span-5">
                    <ScheduleConflictSidePanel
                      preview={schedConflictPreview}
                      loading={schedConflictLoading}
                      eventDate={schedDate}
                      startTime={schedStartTime}
                      endTime={schedEndTime}
                      isAr={isAr}
                      onApplySuggestedSlot={(slot) => {
                        setSchedStartTime(slot.startTime);
                        setSchedEndTime(slot.endTime);
                      }}
                    />
                  </div>
                </div>
              </form>
            )}

            {data.schedules.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد جلسات مناقشة أو امتحانات مجدولة لهذا القسم حالياً.'
                  : 'No defense or exam sessions scheduled for this department yet.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                        {isAr ? 'الجلسة والنوع' : 'Session & Type'}
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                        {isAr ? 'الطالب / المقرر' : 'Candidate / Course'}
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                        {isAr ? 'القاعة والتوقيت' : 'Room & Timing'}
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-start">
                        {isAr ? 'الحالة' : 'Status'}
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-semibold text-end">
                        {isAr ? 'الإجراء' : 'Action'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.schedules.map((sch) => {
                      const statusMeta = SCHEDULE_STATUS_LABELS[sch.status];
                      const typeMeta = SCHEDULE_EVENT_TYPE_LABELS[sch.eventType];
                      return (
                        <tr key={sch.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 align-top">
                            <div className="font-semibold text-slate-900">
                              {isAr ? sch.titleAr : sch.titleEn}
                            </div>
                            <div className="mt-0.5 text-[11px] text-slate-500">
                              {isAr ? typeMeta.ar : typeMeta.en}
                              {sch.leadFacultyNameAr && (
                                <>
                                  {' · '}
                                  {isAr ? sch.leadFacultyNameAr : sch.leadFacultyNameEn}
                                </>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            {sch.studentNameAr ? (
                              <div>
                                <div className="text-slate-900 font-medium">
                                  {isAr ? sch.studentNameAr : sch.studentNameEn}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500">
                                  {sch.studentRegNo}
                                </div>
                              </div>
                            ) : sch.courseCode ? (
                              <span className="font-mono text-slate-700">{sch.courseCode}</span>
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top font-mono tabular-nums">
                            <div className="text-slate-900">
                              {sch.eventDate} · {sch.startTime}–{sch.endTime}
                            </div>
                            <div className="mt-0.5 text-[11px] font-sans text-slate-500">
                              {sch.roomCode} — {isAr ? sch.roomNameAr : sch.roomNameEn}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top">
                            <span className={`font-semibold ${statusMeta.textClass}`}>
                              {isAr ? statusMeta.ar : statusMeta.en}
                            </span>
                          </td>
                          <td className="px-4 py-3 align-top text-end">
                            {canManageSchedules && sch.status === 'SCHEDULED' ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleUpdateScheduleStatus(sch.id, 'COMPLETED')}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3 h-3" />
                                  <span>{isAr ? 'مكتمل' : 'Complete'}</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => handleUpdateScheduleStatus(sch.id, 'CANCELLED')}
                                  className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-900 hover:bg-red-100 disabled:opacity-50"
                                >
                                  <XCircle className="w-3 h-3" />
                                  <span>{isAr ? 'إلغاء' : 'Cancel'}</span>
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-500 text-[11px]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </div>
      )}

      {/* MODAL: Lifecycle Transition */}
      {transitionModalStudent && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-transition-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setTransitionModalStudent(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setTransitionModalStudent(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <div>
                <h3 id="dept-transition-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr ? 'اعتماد انتقال حالة الطالب اللائحية' : 'Approve Lifecycle Milestone Transition'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {transitionModalStudent.registrationNo} ·{' '}
                  {isAr ? transitionModalStudent.fullNameAr : transitionModalStudent.fullNameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTransitionModalStudent(null)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitTransition} className="p-5 space-y-3.5 text-xs">
              <div>
                <label htmlFor="dept-trans-rule" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'الإجراء اللائحي المتاح' : 'Available Decree 501 Transition'}
                </label>
                <select
                  id="dept-trans-rule"
                  value={selectedTransitionRule?.eventName ?? ''}
                  onChange={(e) => {
                    const nextRule =
                      getEligibleTransitionsForStudent(transitionModalStudent).find(
                        (r) => r.eventName === e.target.value
                      ) ?? null;
                    setSelectedTransitionRule(nextRule);
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  {getEligibleTransitionsForStudent(transitionModalStudent).map((r) => (
                    <option key={r.eventName} value={r.eventName}>
                      {isAr ? r.labelAr : r.labelEn}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="dept-trans-decree" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم القرار الإداري / المرجع' : 'Decree / Council Reference'}
                </label>
                <input
                  id="dept-trans-decree"
                  type="text"
                  value={transitionDecreeRef}
                  onChange={(e) => setTransitionDecreeRef(e.target.value)}
                  placeholder="DEC-DEPT-2026-01"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="dept-trans-notes" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات مجلس القسم' : 'Department Notes'}
                </label>
                <textarea
                  id="dept-trans-notes"
                  rows={2}
                  value={transitionNotes}
                  onChange={(e) => setTransitionNotes(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setTransitionModalStudent(null)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy || !selectedTransitionRule}
                  className="btn-brand px-4 py-1.5 font-semibold disabled:opacity-50"
                >
                  {isAr ? 'تنفيذ القرار' : 'Execute Transition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Periodic Progress Report */}
      {reportModalThesis && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-report-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setReportModalThesis(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setReportModalThesis(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <div>
                <h3 id="dept-report-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr ? 'توثيق تقرير التقدم الدوري للرسالة' : 'Log Periodic Thesis Progress Report'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {reportModalThesis.registrationNo} ·{' '}
                  {isAr ? reportModalThesis.studentNameAr : reportModalThesis.studentNameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReportModalThesis(null)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitPeriodicReport} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dept-rep-term" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الفصل الدراسي' : 'Academic Term'}
                  </label>
                  <input
                    id="dept-rep-term"
                    type="text"
                    value={reportTerm}
                    onChange={(e) => setReportTerm(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="dept-rep-pct" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'نسبة الإنجاز (%)' : 'Completion (%)'}
                  </label>
                  <input
                    id="dept-rep-pct"
                    type="number"
                    min={0}
                    max={100}
                    required
                    value={reportCompletionPct}
                    onChange={(e) => setReportCompletionPct(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dept-rep-sat" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'التقييم العلمي للتقدم' : 'Progress Evaluation'}
                </label>
                <select
                  id="dept-rep-sat"
                  value={reportSatisfactory ? 'YES' : 'NO'}
                  onChange={(e) => setReportSatisfactory(e.target.value === 'YES')}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="YES">
                    {isAr ? 'مرضٍ (تقدم منتظم)' : 'Satisfactory (On Track)'}
                  </option>
                  <option value="NO">
                    {isAr
                      ? 'غير مرضٍ (يُصدر إنذاراً أكاديمياً تلقائياً)'
                      : 'Unsatisfactory (Triggers Academic Warning)'}
                  </option>
                </select>
              </div>

              <div>
                <label htmlFor="dept-rep-rem-ar" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات اللجنة / القسم (بالعربية)' : 'Remarks (Arabic)'}
                </label>
                <input
                  id="dept-rep-rem-ar"
                  type="text"
                  required
                  value={reportRemarksAr}
                  onChange={(e) => setReportRemarksAr(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="dept-rep-rem-en" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات اللجنة / القسم (بالإنجليزية)' : 'Remarks (English)'}
                </label>
                <input
                  id="dept-rep-rem-en"
                  type="text"
                  required
                  value={reportRemarksEn}
                  onChange={(e) => setReportRemarksEn(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setReportModalThesis(null)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-brand px-4 py-1.5 font-semibold disabled:opacity-50"
                >
                  {isAr ? 'اعتماد التقرير الدوري' : 'Submit Progress Report'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Plagiarism Audit */}
      {plagiarismModalThesis && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-plagiarism-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setPlagiarismModalThesis(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPlagiarismModalThesis(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <div>
                <h3 id="dept-plagiarism-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr ? 'توثيق فحص الاستلال العلمي' : 'Record Plagiarism Audit'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {plagiarismModalThesis.registrationNo} ·{' '}
                  {isAr ? plagiarismModalThesis.studentNameAr : plagiarismModalThesis.studentNameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlagiarismModalThesis(null)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitPlagiarism} className="p-5 space-y-3.5 text-xs">
              <div>
                <label htmlFor="dept-plag-pct" className="block font-medium text-slate-700 mb-1">
                  {isAr
                    ? `نسبة الاستلال المرصودة (%) — الحد الأقصى ${formatNumberEn(maxPlag)}%`
                    : `Measured Plagiarism (%) — Decree 501 Max ${formatNumberEn(maxPlag)}%`}
                </label>
                <input
                  id="dept-plag-pct"
                  type="number"
                  step="0.1"
                  min={0}
                  max={100}
                  required
                  value={plagiarismPctInput}
                  onChange={(e) => setPlagiarismPctInput(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={plagiarismMarkReady}
                  onChange={(e) => setPlagiarismMarkReady(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700"
                />
                <span>
                  {isAr
                    ? 'تأهيل الرسالة للمناقشة (يُرفض تلقائياً عند تجاوز الحد اللائحي)'
                    : 'Mark thesis ready for defense (auto-blocked above ceiling)'}
                </span>
              </label>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setPlagiarismModalThesis(null)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-brand px-4 py-1.5 font-semibold disabled:opacity-50"
                >
                  {isAr ? 'توثيق النتيجة' : 'Save Audit Result'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Master's Mid-Term Evaluation */}
      {midtermModalThesis && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-midterm-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setMidtermModalThesis(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setMidtermModalThesis(null);
          }}
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <div className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe">
            <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between bg-slate-50">
              <div>
                <h3 id="dept-midterm-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr
                    ? 'تقييم منتصف المدة للماجستير (شرط المناقشة)'
                    : "Record Master's Research Mid-Term Evaluation"}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {midtermModalThesis.registrationNo} ·{' '}
                  {isAr ? midtermModalThesis.studentNameAr : midtermModalThesis.studentNameEn}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMidtermModalThesis(null)}
                aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <form onSubmit={handleSubmitMidtermEval} className="p-5 space-y-3.5 text-xs overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dept-mid-status" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'نتيجة التقييم' : 'Evaluation Outcome'}
                  </label>
                  <select
                    id="dept-mid-status"
                    value={midtermStatusInput}
                    onChange={(e) =>
                      setMidtermStatusInput(
                        e.target.value as 'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED'
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="PASSED">
                      {isAr ? 'مجتاز (مؤهل لمواصلة البحث)' : 'Passed (Cleared)'}
                    </option>
                    <option value="REMEDIATION_REQUIRED">
                      {isAr ? 'يستلزم استكمالاً (يمنع الفايفا)' : 'Remediation Required'}
                    </option>
                    <option value="FAILED">
                      {isAr ? 'غير مجتاز (إنذار أكاديمي تلقائي)' : 'Failed (Academic Warning)'}
                    </option>
                  </select>
                </div>
                <div>
                  <label htmlFor="dept-mid-score" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'الدرجة التقديرية /100 (اختياري)' : 'Score /100 (Optional)'}
                  </label>
                  <input
                    id="dept-mid-score"
                    type="number"
                    step="0.5"
                    min={0}
                    max={100}
                    value={midtermScoreInput}
                    onChange={(e) => setMidtermScoreInput(e.target.value)}
                    placeholder="0 - 100"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="dept-mid-date" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ التقييم' : 'Evaluation Date'}
                  </label>
                  <input
                    id="dept-mid-date"
                    type="date"
                    required
                    value={midtermDateInput}
                    onChange={(e) => setMidtermDateInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label htmlFor="dept-mid-decree" className="block font-medium text-slate-700 mb-1">
                    {isAr ? 'مرجع المحضر / القرار *' : 'Minutes / Decree Ref *'}
                  </label>
                  <input
                    id="dept-mid-decree"
                    type="text"
                    required
                    minLength={3}
                    value={midtermDecreeInput}
                    onChange={(e) => setMidtermDecreeInput(e.target.value)}
                    placeholder="DEC-MID-2026-01"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="dept-mid-rem-ar" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'توصيات اللجنة / المشرف (بالعربية) *' : 'Remarks (Arabic) *'}
                </label>
                <input
                  id="dept-mid-rem-ar"
                  type="text"
                  required
                  minLength={3}
                  value={midtermRemarksArInput}
                  onChange={(e) => setMidtermRemarksArInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div>
                <label htmlFor="dept-mid-rem-en" className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'توصيات اللجنة (بالإنجليزية - اختياري)' : 'Remarks (English - Optional)'}
                </label>
                <input
                  id="dept-mid-rem-en"
                  type="text"
                  value={midtermRemarksEnInput}
                  onChange={(e) => setMidtermRemarksEnInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setMidtermModalThesis(null)}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="btn-brand px-4 py-1.5 font-semibold disabled:opacity-50"
                >
                  {isAr ? 'اعتماد التقييم' : 'Save Evaluation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: Electronic Defense Committee Form A4 Preview & Print */}
      {previewDocModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="dept-defense-preview-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !busy) setPreviewDocModal(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget && !busy) setPreviewDocModal(null);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-900/60 flex items-end sm:items-center justify-center p-0 sm:p-4 overflow-y-auto"
        >
          <div className="w-full max-w-4xl max-h-[92dvh] rounded-t-2xl sm:rounded-lg border border-slate-200 bg-slate-100 shadow-xl flex flex-col overflow-hidden pb-safe">
            <div className="border-b border-slate-200 bg-white px-5 py-3 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div>
                <h3 id="dept-defense-preview-modal-title" className="text-sm font-bold text-slate-900">
                  {isAr
                    ? `نموذج جدولة ولجنة المناقشة الإلكتروني — ${previewDocModal.serialNo}`
                    : `Electronic Defense Committee & Scheduling Form — ${previewDocModal.serialNo}`}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
                  {previewDocModal.registrationNo} ·{' '}
                  {isAr ? previewDocModal.studentNameAr : previewDocModal.studentNameEn}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {canIssueDefenseDocs &&
                  !previewDocModal.isDraftWatermark &&
                  !previewDocModal.revokedAt && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleRedispatchCommitteeEmails(previewDocModal)}
                      className="inline-flex items-center gap-1 rounded-md border border-brand bg-brand-soft px-3 py-1.5 text-xs font-semibold text-brand hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Mail className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{isAr ? 'إعادة إرسال الإشعارات' : 'Resend Notices'}</span>
                    </button>
                  )}
                <button
                  type="button"
                  disabled={exportingPdfHash === previewDocModal.hash}
                  onClick={() => handleExportDefensePdf(previewDocModal)}
                  className="btn-brand px-3.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>
                    {exportingPdfHash === previewDocModal.hash
                      ? isAr
                        ? 'جاري التصدير...'
                        : 'Exporting...'
                      : isAr
                        ? 'تصدير PDF'
                        : 'Export PDF'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Printer className="w-3.5 h-3.5 text-brand" aria-hidden="true" />
                  <span>{isAr ? 'طباعة A4' : 'Print A4'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDocModal(null)}
                  className="rounded p-1.5 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
                  aria-label={isAr ? 'إغلاق المعاينة' : 'Close preview'}
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            <div className="p-4 sm:p-6 overflow-y-auto">
              <DefenseSchedulingFormPrintSheet
                doc={previewDocModal}
                visualIdentity={publicData?.visualIdentity}
                rooms={data.allRooms ?? data.rooms}
                previewMode
              />
            </div>
          </div>
        </div>
      )}
    </div>

    {previewDocModal && (
      <DefenseSchedulingFormPrintSheet
        doc={previewDocModal}
        visualIdentity={publicData?.visualIdentity}
        rooms={data.allRooms ?? data.rooms}
      />
    )}

    {pdfRenderTargetDoc && (
      <div
        className="no-print fixed inset-0 -z-50 overflow-hidden pointer-events-none"
        aria-hidden="true"
      >
        <div className="fixed -left-[9999px] top-0">
          <div ref={pdfExportContainerRef} className="w-[794px] bg-white">
            <DefenseSchedulingFormPrintSheet
              doc={pdfRenderTargetDoc}
              visualIdentity={publicData?.visualIdentity}
              rooms={data.allRooms ?? data.rooms}
              pdfExportMode
            />
          </div>
        </div>
      </div>
    )}
    </>
  );
};
