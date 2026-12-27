import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Award,
  BellRing,
  CalendarClock,
  CheckCircle,
  CheckCircle2,
  ClipboardCheck,
  ExternalLink,
  FileCheck2,
  FilePlus2,
  FileText,
  Lock,
  MessageCircle,
  Plus,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  LIFECYCLE_TRANSITION_CATALOG,
  MASTERS_MIDTERM_EVAL_LABELS,
  ROLE_LABELS,
  UI_TEXT,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  DefenseVerdict,
  DegreeTrack,
  LifecycleTransitionLog,
  MasterMidtermEvalStatus,
  ReportFormType,
  RoleCode,
  StudentLifecycleState,
  StudentRecord,
  ThesisRecord,
} from '../../types/sis';
import { PermissionGate } from '../auth/PermissionGate';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { AdvisingMeetingsSection } from './AdvisingMeetingsSection';
import { ThesisMilestoneAction, ThesisTimeline } from './ThesisTimeline';

const TERMINAL_STATES = new Set<StudentLifecycleState>([
  StudentLifecycleState.GRADUATED,
  StudentLifecycleState.DISMISSED_ACADEMIC,
  StudentLifecycleState.DISMISSED_PLAGIARISM,
  StudentLifecycleState.WITHDRAWN,
]);


interface LifecycleActionPanelProps {
  students: StudentRecord[];
  selectedStudentId: string;
  onSelectStudent: (id: string) => void;
  onDataChanged: () => void;
  onOpenReports?: (studentId: string, preferredForm?: ReportFormType) => void;
  embedded?: boolean;
}

interface NotificationLogItem {
  id: string;
  eventType: string;
  recipientPhoneMasked: string;
  messagePreview: string;
  provider: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  errorDetail: string | null;
  createdAt: string;
}

export const LifecycleActionPanel: React.FC<LifecycleActionPanelProps> = ({
  students,
  selectedStudentId,
  onSelectStudent,
  onDataChanged,
  onOpenReports,
  embedded = false,
}) => {
  const { locale, actor, publicData, apiFetch } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [transitions, setTransitions] = useState<LifecycleTransitionLog[]>([]);
  const [thesis, setThesis] = useState<ThesisRecord | null>(null);
  const thesisOpsRef = useRef<HTMLDivElement | null>(null);
  const [decreeRef, setDecreeRef] = useState('');
  const [notes, setNotes] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Built-in Portal Inbox & Free WhatsApp Direct Link state
  const [notifEventType, setNotifEventType] = useState<string>('DEFENSE_SCHEDULED');
  const [notifPhone, setNotifPhone] = useState<string>('');
  const [notifLogs, setNotifLogs] = useState<NotificationLogItem[]>([]);
  const [callmebotConfigured, setCallmebotConfigured] = useState<boolean>(false);
  const [lastWhatsappShareUrl, setLastWhatsappShareUrl] = useState<string | null>(null);
  const [notifBusy, setNotifBusy] = useState<boolean>(false);

  // Interactive Thesis, Supervision, Periodic Report, Plagiarism, Committee, Viva & Revisions state
  const [supervisors, setSupervisors] = useState<
    Array<{
      id: string;
      fullNameAr: string;
      fullNameEn: string;
      academicRankAr: string;
      academicRankEn: string;
      roles?: string[];
      taughtCoursesCount?: number;
      activeSupervisedCount?: number;
      mastersThesesCount?: number;
      doctorateThesesCount?: number;
      maxCoursesPerLecturer?: number;
      maxConcurrentSupervisedStudents?: number;
    }>
  >([]);
  const [workloadLimits, setWorkloadLimits] = useState<{
    maxCoursesPerLecturer: number;
    maxConcurrentSupervisedStudents: number;
  }>({
    maxCoursesPerLecturer: publicData?.academicParams?.maxCoursesPerLecturer ?? 2,
    maxConcurrentSupervisedStudents: publicData?.academicParams?.maxConcurrentSupervisedStudents ?? 5,
  });
  const [activeThesisPanel, setActiveThesisPanel] = useState<
    | 'none'
    | 'proposal'
    | 'supervisors'
    | 'periodic'
    | 'midtermEval'
    | 'plagiarism'
    | 'committee'
    | 'scheduleViva'
    | 'verdict'
    | 'revisions'
  >('none');
  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [supervisorUserId, setSupervisorUserId] = useState('');
  const [coSupervisorUserId, setCoSupervisorUserId] = useState('');
  const [assignRoleType, setAssignRoleType] = useState<'PRIMARY' | 'CO_SUPERVISOR'>('CO_SUPERVISOR');
  const [assignSupervisorId, setAssignSupervisorId] = useState('');
  const [approveProposal, setApproveProposal] = useState(true);

  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [reportTerm, setReportTerm] = useState(publicData?.activeTerm?.labelAr || '');
  const [completionPct, setCompletionPct] = useState(0);
  const [isSatisfactory, setIsSatisfactory] = useState(true);
  const [remarksAr, setRemarksAr] = useState('');
  const [remarksEn, setRemarksEn] = useState('');

  const [midtermEvalStatusInput, setMidtermEvalStatusInput] = useState<
    'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED'
  >('PASSED');
  const [midtermEvalScoreInput, setMidtermEvalScoreInput] = useState('');
  const [midtermEvalDateInput, setMidtermEvalDateInput] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [midtermEvalDecreeRefInput, setMidtermEvalDecreeRefInput] = useState('');
  const [midtermEvalRemarksArInput, setMidtermEvalRemarksArInput] = useState('');
  const [midtermEvalRemarksEnInput, setMidtermEvalRemarksEnInput] = useState('');

  const [plagiarismPct, setPlagiarismPct] = useState(0);
  const [markReadyForDefense, setMarkReadyForDefense] = useState(true);

  const [committeeMemberUserId, setCommitteeMemberUserId] = useState('');
  const [memberNameAr, setMemberNameAr] = useState('');
  const [memberNameEn, setMemberNameEn] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [affiliationAr, setAffiliationAr] = useState('');
  const [affiliationEn, setAffiliationEn] = useState('');
  const [roleLabel, setRoleLabel] = useState<
    'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR'
  >('EXTERNAL_EXAMINER');
  const [committeeExpiresAt, setCommitteeExpiresAt] = useState('');

  const [defenseVenue, setDefenseVenue] = useState('');
  const [defenseNotes, setDefenseNotes] = useState('');
  const [verdictChoice, setVerdictChoice] = useState<DefenseVerdict>(DefenseVerdict.APPROVED_AS_IS);
  const [defenseDate, setDefenseDate] = useState('');
  const [revisionSignoffNotes, setRevisionSignoffNotes] = useState('');
  const [transitionSearch, setTransitionSearch] = useState('');
  const [clearanceRefInput, setClearanceRefInput] = useState('');
  const [clearanceNotesInput, setClearanceNotesInput] = useState('');
  const [clearanceBusy, setClearanceBusy] = useState(false);

  const student = students.find((s) => s.id === selectedStudentId) || students[0];

  useEffect(() => {
    setClearanceRefInput(student?.clearanceDecreeRef || '');
    setClearanceNotesInput(student?.clearanceNotes || '');
  }, [student?.id, student?.clearanceDecreeRef, student?.clearanceNotes]);

  const studentOptions: SearchableOption[] = useMemo(
    () =>
      students.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: `${isAr ? s.departmentNameAr : s.departmentNameEn} · ${
          isAr
            ? LIFECYCLE_LABELS[s.currentState]?.ar
            : LIFECYCLE_LABELS[s.currentState]?.en
        }`,
        group: isAr
          ? DEGREE_TRACK_LABELS[s.degreeTrack]?.ar
          : DEGREE_TRACK_LABELS[s.degreeTrack]?.en,
        keywords: `${s.fullNameAr} ${s.fullNameEn} ${s.nationalId} ${s.currentState}`,
      })),
    [isAr, students]
  );

  const supervisorOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: '',
        label: isAr ? '-- بدون اختيار / اختر المشرف العلمي --' : '-- Select Academic Supervisor --',
      },
      ...supervisors.map((sp) => {
        const rank = isAr ? sp.academicRankAr : sp.academicRankEn;
        const maxCourses = sp.maxCoursesPerLecturer ?? workloadLimits.maxCoursesPerLecturer;
        const maxConcurrent =
          sp.maxConcurrentSupervisedStudents ?? workloadLimits.maxConcurrentSupervisedStudents;
        const activeSup = sp.activeSupervisedCount ?? 0;
        const atSupCap = activeSup >= maxConcurrent;

        const statsParts: string[] = [
          isAr
            ? `إشراف نشط: ${activeSup}/${maxConcurrent}${atSupCap ? ' (مكتمل)' : ''}`
            : `Active: ${activeSup}/${maxConcurrent}${atSupCap ? ' (At Cap)' : ''}`,
        ];
        if (sp.taughtCoursesCount) {
          statsParts.push(
            isAr
              ? `مقررات: ${sp.taughtCoursesCount}/${maxCourses}`
              : `Courses: ${sp.taughtCoursesCount}/${maxCourses}`
          );
        }
        if (sp.mastersThesesCount) {
          statsParts.push(
            isAr ? `${sp.mastersThesesCount} ماجستير` : `${sp.mastersThesesCount} M.Sc.`
          );
        }
        if (sp.doctorateThesesCount) {
          statsParts.push(
            isAr ? `${sp.doctorateThesesCount} دكتوراه` : `${sp.doctorateThesesCount} Ph.D.`
          );
        }
        return {
          value: sp.id,
          label: isAr ? sp.fullNameAr : sp.fullNameEn,
          sublabel: `${rank} · ${statsParts.join(' · ')}`,
          keywords: `${sp.fullNameAr} ${sp.fullNameEn} ${sp.academicRankAr} ${sp.academicRankEn} ${statsParts.join(' ')}`,
        };
      }),
    ],
    [isAr, supervisors, workloadLimits.maxConcurrentSupervisedStudents, workloadLimits.maxCoursesPerLecturer]
  );

  const satisfactoryOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: 'YES',
        label: isAr ? 'تقييم: مرضٍ (مستمر)' : 'Evaluation: Satisfactory',
      },
      {
        value: 'NO',
        label: isAr ? 'تقييم: غير مرضٍ (إنذار أكاديمي)' : 'Evaluation: Unsatisfactory (Warning)',
      },
    ],
    [isAr]
  );

  const committeeRoleOptions: SearchableOption[] = useMemo(
    () => [
      { value: 'CHAIR', code: 'CHAIR', label: isAr ? 'رئيس اللجنة' : 'Committee Chair' },
      {
        value: 'INTERNAL_EXAMINER',
        code: 'INTERNAL',
        label: isAr ? 'ممتحن داخلي' : 'Internal Examiner',
      },
      {
        value: 'EXTERNAL_EXAMINER',
        code: 'EXTERNAL',
        label: isAr ? 'ممتحن خارجي' : 'External Examiner',
      },
      { value: 'SUPERVISOR', code: 'SUPERVISOR', label: isAr ? 'المشرف العلمي' : 'Supervisor' },
    ],
    [isAr]
  );

  const verdictOptions: SearchableOption[] = useMemo(
    () =>
      Object.values(DefenseVerdict).map((v) => ({
        value: v,
        code: v,
        label: isAr ? VERDICT_LABELS[v].ar : VERDICT_LABELS[v].en,
        keywords: `${VERDICT_LABELS[v].ar} ${VERDICT_LABELS[v].en}`,
      })),
    [isAr]
  );

  const notifEventOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: 'DEFENSE_SCHEDULED',
        code: 'DEFENSE',
        label: isAr ? 'اعتماد موعد المناقشة وتشكيل اللجنة' : 'Approved Defense Scheduling',
      },
      {
        value: 'ACADEMIC_WARNING',
        code: 'WARNING',
        label: isAr ? 'إنذار أكاديمي (القرار 501)' : 'Academic Warning (Decree 501)',
      },
      {
        value: 'COMPREHENSIVE_EXAM_PASSED',
        code: 'PHD_EXAM',
        label: isAr ? 'اجتياز الامتحان الشامل (دكتوراه)' : 'Comprehensive Exam Cleared (PhD)',
      },
      {
        value: 'DEGREE_AWARDED',
        code: 'GRADUATED',
        label: isAr ? 'اعتماد التخرج ومنح الدرجة' : 'Degree Awarded (Graduated)',
      },
      {
        value: 'FINANCIAL_HOLD_UPDATED',
        code: 'FINANCE',
        label: isAr ? 'تحديث الحالة المالية' : 'Financial Hold Update',
      },
    ],
    [isAr]
  );

  const filteredTransitions = useMemo(() => {
    const q = transitionSearch.trim().toLowerCase();
    if (!q) return transitions;
    return transitions.filter((tr) =>
      [
        tr.toState,
        tr.fromState,
        tr.notes,
        tr.decreeRef,
        tr.actorNameAr,
        tr.actorNameEn,
        LIFECYCLE_LABELS[tr.toState]?.ar,
        LIFECYCLE_LABELS[tr.toState]?.en,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [transitionSearch, transitions]);

  const loadLifecycle = useCallback(async () => {
    if (!selectedStudentId || !actor || !students.some((s) => s.id === selectedStudentId)) return;
    const [res, logsRes, supRes, termsRes] = await Promise.all([
      apiFetch<{
        transitions: LifecycleTransitionLog[];
        thesis: ThesisRecord | null;
      }>(`/api/v1/grad-studies/students/${selectedStudentId}/lifecycle`),
      embedded
        ? Promise.resolve(null)
        : apiFetch<{
            callmebotConfigured: boolean;
            logs: NotificationLogItem[];
          }>(`/api/v1/internal/notifications/logs/${selectedStudentId}`),
      apiFetch<{
        limits?: {
          maxCoursesPerLecturer: number;
          maxConcurrentSupervisedStudents: number;
        };
        supervisors: Array<{
          id: string;
          fullNameAr: string;
          fullNameEn: string;
          academicRankAr: string;
          academicRankEn: string;
          roles?: string[];
          taughtCoursesCount?: number;
          activeSupervisedCount?: number;
          mastersThesesCount?: number;
          doctorateThesesCount?: number;
          maxCoursesPerLecturer?: number;
          maxConcurrentSupervisedStudents?: number;
        }>;
      }>('/api/v1/grad-studies/supervisors'),
      apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
    ]);
    if (res.ok) {
      setTransitions(res.data.transitions);
      setThesis(res.data.thesis);
      if (res.data.thesis) {
        setTitleAr(res.data.thesis.titleAr);
        setTitleEn(res.data.thesis.titleEn);
        if (typeof res.data.thesis.plagiarismPct === 'number') {
          setPlagiarismPct(res.data.thesis.plagiarismPct);
        }
        if (res.data.thesis.defenseDate) {
          setDefenseDate(res.data.thesis.defenseDate);
        }
        if (res.data.thesis.defenseVenue) {
          setDefenseVenue(res.data.thesis.defenseVenue);
        }
        if (res.data.thesis.defenseNotes) {
          setDefenseNotes(res.data.thesis.defenseNotes);
        } else {
          setDefenseNotes('');
        }
        const mStatus = res.data.thesis.midtermEvalStatus;
        if (mStatus && mStatus !== 'PENDING') {
          setMidtermEvalStatusInput(mStatus);
        } else {
          setMidtermEvalStatusInput('PASSED');
        }
        setMidtermEvalScoreInput(
          res.data.thesis.midtermEvalScore !== null &&
            res.data.thesis.midtermEvalScore !== undefined
            ? String(res.data.thesis.midtermEvalScore)
            : ''
        );
        setMidtermEvalDateInput(
          res.data.thesis.midtermEvalDate || new Date().toISOString().slice(0, 10)
        );
        setMidtermEvalDecreeRefInput(res.data.thesis.midtermEvalDecreeRef || '');
        setMidtermEvalRemarksArInput(res.data.thesis.midtermEvalRemarksAr || '');
        setMidtermEvalRemarksEnInput(res.data.thesis.midtermEvalRemarksEn || '');
      } else {
        setTitleAr('');
        setTitleEn('');
        setDefenseNotes('');
        setMidtermEvalStatusInput('PASSED');
        setMidtermEvalScoreInput('');
        setMidtermEvalDecreeRefInput('');
        setMidtermEvalRemarksArInput('');
        setMidtermEvalRemarksEnInput('');
      }
    }
    if (logsRes && logsRes.ok) {
      setCallmebotConfigured(logsRes.data.callmebotConfigured);
      setNotifLogs(logsRes.data.logs);
    }
    if (supRes.ok) {
      setSupervisors(supRes.data.supervisors);
      if (supRes.data.limits) {
        setWorkloadLimits(supRes.data.limits);
      }
      if (supRes.data.supervisors.length && !supervisorUserId) {
        setSupervisorUserId(supRes.data.supervisors[0].id);
      }
      if (supRes.data.supervisors.length > 1 && !assignSupervisorId) {
        setAssignSupervisorId(supRes.data.supervisors[1].id);
      } else if (supRes.data.supervisors.length && !assignSupervisorId) {
        setAssignSupervisorId(supRes.data.supervisors[0].id);
      }
    }
    if (termsRes.ok) {
      const list = termsRes.data.terms ?? [];
      setGovernedTerms(list);
      if (termsRes.data.currentTerm?.labelAr) {
        setReportTerm((prev) =>
          list.some((tm) => tm.labelAr === prev) ? prev : termsRes.data.currentTerm!.labelAr
        );
      }
    }
  }, [actor, apiFetch, assignSupervisorId, embedded, selectedStudentId, students, supervisorUserId]);

  useEffect(() => {
    loadLifecycle();
  }, [loadLifecycle]);

  if (!actor) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        {t.auth.notSignedInPrompt}
      </div>
    );
  }

  if (!student) {
    return null;
  }

  const isTerminal = TERMINAL_STATES.has(student.currentState);
  const availableTransitions = LIFECYCLE_TRANSITION_CATALOG.filter((tr) =>
    tr.fromStates.includes(student.currentState)
  );

  const canJumpToPanel = (panel: ThesisMilestoneAction): boolean => {
    if (!actor || actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER || isTerminal) {
      return false;
    }
    const perms = actor.effectivePermissions ?? [];
    switch (panel) {
      case 'proposal':
      case 'supervisors':
        return (
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ].includes(actor.activeRole) && perms.includes('THESIS_PROPOSAL_MANAGE')
        );
      case 'midtermEval':
        return (
          [
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          ].includes(actor.activeRole) && perms.includes('MASTERS_MIDTERM_EVAL_RECORD')
        );
      case 'plagiarism':
        return (
          [
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ].includes(actor.activeRole) && perms.includes('PLAGIARISM_CHECK_RECORD')
        );
      case 'committee':
      case 'scheduleViva':
        return (
          [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR].includes(
            actor.activeRole
          ) && perms.includes('DEFENSE_COMMITTEE_FORM')
        );
      case 'verdict':
        return (
          [RoleCode.DEFENSE_COMMITTEE].includes(actor.activeRole) &&
          perms.includes('DEFENSE_VERDICT_RECORD')
        );
      case 'revisions':
        return [
          RoleCode.ACADEMIC_SUPERVISOR,
          RoleCode.DEFENSE_COMMITTEE,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
        ].includes(actor.activeRole);
    }
  };

  const handleJumpToPanel = (panel: ThesisMilestoneAction) => {
    setActiveThesisPanel(panel);
    thesisOpsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const executeTransition = async (eventName: string) => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/students/${student.id}/transitions`, {
      method: 'POST',
      body: JSON.stringify({ eventName, decreeRef, notes }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Transition rejected' });
      return;
    }
    setNotes('');
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم تنفيذ الانتقال وتوثيقه في سجل التدقيق.' : 'Lifecycle transition committed.',
    });
    await loadLifecycle();
    onDataChanged();
  };

  const toggleComprehensiveExam = async () => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/students/${student.id}/comprehensive-exam`, {
      method: 'POST',
      body: JSON.stringify({ passed: !student.comprehensiveExamPassed, decreeRef }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم تحديث حالة الامتحان الشامل.' : 'Comprehensive exam status updated.',
    });
    onDataChanged();
  };

  const toggleFinancialHold = async () => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/students/${student.id}/financial-hold`, {
      method: 'POST',
      body: JSON.stringify({ financialHold: !student.financialHold }),
    });
    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed' });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم تحديث الحالة المالية للطالب.' : 'Student financial hold status updated.',
    });
    onDataChanged();
  };

  const handleUpdateGraduationClearance = async (cleared: boolean) => {
    if (!student) return;
    if (cleared && !clearanceRefInput.trim()) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال مرجع إخلاء الطرف / رقم القرار لإتمام الاعتماد.'
          : 'Please enter a clearance reference / decree number first.',
      });
      return;
    }
    setClearanceBusy(true);
    setFeedback(null);
    const res = await apiFetch(
      `/api/v1/grad-studies/students/${encodeURIComponent(student.id)}/graduation-clearance`,
      {
        method: 'POST',
        body: JSON.stringify({
          cleared,
          decreeRef: clearanceRefInput.trim() || undefined,
          notes: clearanceNotesInput.trim() || undefined,
        }),
      }
    );
    setClearanceBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث حالة إخلاء الطرف للتخرج.' : 'Failed to update graduation clearance.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: cleared
        ? isAr
          ? 'تم اعتماد إخلاء الطرف الإداري والمالي للخريج بنجاح.'
          : 'Graduation clearance confirmed successfully.'
        : isAr
          ? 'تم تعليق اعتماد إخلاء الطرف للخريج.'
          : 'Graduation clearance revoked.',
    });
    onDataChanged();
  };

  const triggerWhatsAppLifecycleAlert = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setLastWhatsappShareUrl(null);
    setNotifBusy(true);
    const cleanedPhone = notifPhone.trim();
    const res = await apiFetch<{
      status: 'SENT' | 'SKIPPED' | 'FAILED';
      provider: string;
      recipientPhoneMasked: string;
      whatsappShareUrl?: string;
      error?: string;
    }>('/api/v1/internal/notifications/lifecycle', {
      method: 'POST',
      body: JSON.stringify({
        studentId: student.id,
        eventType: notifEventType,
        phoneNumber: cleanedPhone && cleanedPhone !== '+218' ? cleanedPhone : undefined,
        decreeRef: decreeRef.trim() || undefined,
        notes: notes.trim() || undefined,
      }),
    });
    setNotifBusy(false);

    if (!res.ok) {
      setFeedback({ type: 'err', text: res.errorMessage || 'Notification dispatch failed' });
      await loadLifecycle();
      return;
    }

    if (res.data.whatsappShareUrl) {
      setLastWhatsappShareUrl(res.data.whatsappShareUrl);
    }

    setFeedback({
      type: 'ok',
      text:
        res.data.provider === 'callmebot_free'
          ? isAr
            ? `تم تسليم الإشعار في بوابة الطالب وإرساله تلقائياً عبر واتساب إلى (${res.data.recipientPhoneMasked}).`
            : `Notification delivered to Student Portal Inbox & pushed via WhatsApp to (${res.data.recipientPhoneMasked}).`
          : isAr
            ? 'تم تسليم الإشعار فوراً إلى صندوق إشعارات الطالب داخل البوابة. يمكنك أيضاً فتح رابط واتساب المجاني أدناه للمراسلة المباشرة.'
            : 'Notification delivered immediately to the Student Portal Inbox. Use the free WhatsApp direct link below if you also want to message on WhatsApp.',
    });
    await loadLifecycle();
  };

  const roleStageQueue = useMemo(() => {
    const effRole = actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole;
    if (!effRole) return [];
    const targetStates = new Set<StudentLifecycleState>();
    if (effRole === RoleCode.DEFENSE_COMMITTEE) {
      targetStates.add(StudentLifecycleState.DEFENSE_SCHEDULED);
      targetStates.add(StudentLifecycleState.DEFENSE_MINOR_REVISIONS);
      targetStates.add(StudentLifecycleState.DEFENSE_MAJOR_REVISIONS);
    } else if (effRole === RoleCode.UNIVERSITY_VP_ACADEMIC) {
      targetStates.add(StudentLifecycleState.DEFENSE_SCHEDULED);
      targetStates.add(StudentLifecycleState.DEFENSE_MINOR_REVISIONS);
    } else if (effRole === RoleCode.ACADEMIC_SUPERVISOR) {
      targetStates.add(StudentLifecycleState.THESIS_PROPOSAL_PENDING);
      targetStates.add(StudentLifecycleState.ACTIVE_RESEARCH);
      targetStates.add(StudentLifecycleState.DEFENSE_MINOR_REVISIONS);
      targetStates.add(StudentLifecycleState.DEFENSE_MAJOR_REVISIONS);
    } else if (effRole === RoleCode.HEAD_OF_DEPARTMENT) {
      targetStates.add(StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING);
      targetStates.add(StudentLifecycleState.THESIS_PROPOSAL_PENDING);
      targetStates.add(StudentLifecycleState.ACTIVE_RESEARCH);
    } else if (
      effRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR ||
      effRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR
    ) {
      targetStates.add(StudentLifecycleState.THESIS_PROPOSAL_PENDING);
      targetStates.add(StudentLifecycleState.ACTIVE_RESEARCH);
      targetStates.add(StudentLifecycleState.DEFENSE_SCHEDULED);
    }
    if (targetStates.size === 0) return [];
    return students.filter((s) => targetStates.has(s.currentState)).slice(0, 8);
  }, [actor?.activeRole, actor?.activeRoleMeta?.baseRoleCode, students]);

  return (
    <div className="space-y-6">
      {!embedded && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">{t.lifecycle.title}</h2>
            <p className="text-xs text-slate-600 mt-1">{t.lifecycle.subtitle}</p>
          </div>

          <SearchableSelect
            value={student.id}
            onChange={onSelectStudent}
            options={studentOptions}
            size="md"
            showGroupFilters
            minWidth={320}
            className="w-full sm:w-auto sm:min-w-[340px]"
            searchPlaceholder={
              isAr ? 'ابحث برقم القيد أو اسم الباحث...' : 'Search reg. no or researcher...'
            }
            ariaLabel={isAr ? 'اختيار الطالب الباحث' : 'Select Researcher'}
          />
        </div>
      )}

      {!embedded && roleStageQueue.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white px-4 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-slate-800">
              {isAr
                ? 'طابور الباحثين الجاهزين لإجراء دورك النشط'
                : 'Actionable Researchers for Your Active Role'}
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500">
              {roleStageQueue.length}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {roleStageQueue.map((item) => {
              const isCurrent = item.id === student.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectStudent(item.id)}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs transition-colors whitespace-nowrap shrink-0 ${
                    isCurrent
                      ? 'border-emerald-800 bg-emerald-800 text-white font-medium'
                      : 'border-slate-200 bg-slate-50 text-slate-800 hover:bg-slate-100'
                  }`}
                >
                  <span>{isAr ? item.fullNameAr : item.fullNameEn}</span>
                  <span className={`font-mono text-[10px] ${isCurrent ? 'text-emerald-100' : 'text-slate-500'}`}>
                    · {isAr ? LIFECYCLE_LABELS[item.currentState]?.ar : LIFECYCLE_LABELS[item.currentState]?.en}
                  </span>
                </button>
              );
            })}
          </div>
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

      {/* Current State Summary & Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 rounded-lg border border-slate-200 bg-white p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
            <div>
              <p className="text-xs text-slate-500">{t.lifecycle.currentState}</p>
              <p className="mt-1 text-lg font-semibold text-slate-900 flex items-center gap-2">
                {isTerminal && <Lock className="w-4 h-4 text-red-700" />}
                <span>
                  {isAr
                    ? LIFECYCLE_LABELS[student.currentState]?.ar
                    : LIFECYCLE_LABELS[student.currentState]?.en}
                </span>
              </p>
              <p className="mt-1 text-xs text-slate-500 font-mono">
                {student.currentState} ·{' '}
                {isAr
                  ? DEGREE_TRACK_LABELS[student.degreeTrack]?.ar
                  : DEGREE_TRACK_LABELS[student.degreeTrack]?.en}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {student.degreeTrack === DegreeTrack.DOCTORATE && (
                <PermissionGate
                  allowedRoles={[
                    RoleCode.HEAD_OF_DEPARTMENT,
                    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                  ]}
                  requiredPermission="COMPREHENSIVE_EXAM_RECORD"
                >
                  <button
                    type="button"
                    onClick={toggleComprehensiveExam}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      student.comprehensiveExamPassed
                        ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                        : 'border-amber-300 bg-amber-50 text-amber-900'
                    }`}
                  >
                    {t.lifecycle.comprehensiveExam}:{' '}
                    {student.comprehensiveExamPassed ? t.lifecycle.passed : t.lifecycle.pending}
                  </button>
                </PermissionGate>
              )}

              <PermissionGate
                allowedRoles={[RoleCode.FINANCE_OFFICER]}
                requiredPermission="FINANCE_HOLD_MANAGE"
              >
                <button
                  type="button"
                  onClick={toggleFinancialHold}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  {t.lifecycle.toggleFinancialHold} (
                  {student.financialHold ? t.overview.hold : t.overview.clear})
                </button>
              </PermissionGate>
            </div>
          </div>

          {isTerminal ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 rounded-lg border border-red-200 bg-red-50 p-4 text-xs font-medium text-red-900">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{t.lifecycle.terminalLocked}</span>
              </div>

              {student.currentState === StudentLifecycleState.GRADUATED && (
                <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-slate-900">
                      <ShieldCheck
                        className={`w-4 h-4 shrink-0 ${
                          student.clearanceCompleted ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      />
                      <span>
                        {isAr
                          ? 'إخلاء الطرف الإداري النهائي للتخرج (شرط طباعة الإفادة وكشف الدرجات)'
                          : 'Final Graduation Clearance (Required for Final Attestation & Graduate Transcript)'}
                      </span>
                    </div>
                    <span
                      className={`font-semibold ${
                        student.clearanceCompleted ? 'text-emerald-800' : 'text-amber-800'
                      }`}
                    >
                      {student.clearanceCompleted
                        ? isAr
                          ? `مكتمل (${student.clearanceDecreeRef || 'معتمد'})`
                          : `Cleared (${student.clearanceDecreeRef || 'Confirmed'})`
                        : isAr
                          ? 'بانتظار إخلاء الطرف'
                          : 'Pending Clearance'}
                    </span>
                  </div>

                  <PermissionGate
                    allowedRoles={[
                      RoleCode.GRAD_REGISTRAR,
                      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                      RoleCode.UNIVERSITY_VP_ACADEMIC,
                    ]}
                    requiredPermission="GRADUATION_CLEARANCE_MANAGE"
                  >
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                      <div className="md:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'مرجع نموذج إخلاء الطرف *' : 'Clearance Ref No *'}
                        </label>
                        <input
                          type="text"
                          value={clearanceRefInput}
                          onChange={(e) => setClearanceRefInput(e.target.value)}
                          placeholder={isAr ? 'مثال: CLR-2026-104' : 'e.g. CLR-2026-104'}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-5">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'ملاحظات إخلاء الطرف' : 'Clearance Notes'}
                        </label>
                        <input
                          type="text"
                          value={clearanceNotesInput}
                          onChange={(e) => setClearanceNotesInput(e.target.value)}
                          placeholder={
                            isAr
                              ? 'خلو طرف المكتبة والمعامل والخزينة'
                              : 'Library, Lab & Treasury cleared'
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3">
                        {!student.clearanceCompleted ? (
                          <button
                            type="button"
                            disabled={clearanceBusy}
                            onClick={() => void handleUpdateGraduationClearance(true)}
                            className="w-full rounded-lg border border-emerald-700 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                          >
                            {clearanceBusy
                              ? isAr
                                ? 'جاري الاعتماد...'
                                : 'Saving...'
                              : isAr
                                ? 'اعتماد إخلاء الطرف'
                                : 'Confirm Clearance'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={clearanceBusy}
                            onClick={() => void handleUpdateGraduationClearance(false)}
                            className="w-full rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap"
                          >
                            {clearanceBusy
                              ? isAr
                                ? 'جاري التحديث...'
                                : 'Updating...'
                              : isAr
                                ? 'تعليق إخلاء الطرف'
                                : 'Revoke Clearance'}
                          </button>
                        )}
                      </div>
                    </div>
                  </PermissionGate>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-slate-900">
                {t.lifecycle.availableTransitions}
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <input
                  type="text"
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  aria-label={t.lifecycle.decreeRefPlaceholder}
                  placeholder={t.lifecycle.decreeRefPlaceholder}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  aria-label={t.lifecycle.notesPlaceholder}
                  placeholder={t.lifecycle.notesPlaceholder}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {availableTransitions.map((tr) => (
                  <PermissionGate
                    key={tr.eventName}
                    allowedRoles={tr.allowedRoles}
                    requiredPermission="LIFECYCLE_TRANSITION"
                    fallback={
                      <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs text-slate-500">
                        <div className="font-medium">{isAr ? tr.labelAr : tr.labelEn}</div>
                        <div className="text-[11px] mt-0.5">
                          {isAr ? 'يتطلب: ' : 'Requires: '}
                          {tr.allowedRoles
                            .map((r) => (isAr ? ROLE_LABELS[r]?.ar : ROLE_LABELS[r]?.en))
                            .join(' / ')}
                        </div>
                      </div>
                    }
                  >
                    <button
                      type="button"
                      onClick={() => executeTransition(tr.eventName)}
                      className="flex items-center justify-between gap-2 rounded-lg border border-emerald-700 bg-emerald-800 px-3.5 py-2.5 text-xs font-medium text-white hover:bg-emerald-900 text-start"
                    >
                      <span>{isAr ? tr.labelAr : tr.labelEn}</span>
                      <ArrowLeftRight className="w-3.5 h-3.5 shrink-0" />
                    </button>
                  </PermissionGate>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Transition Timeline */}
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">{t.lifecycle.transitionHistory}</h3>
            {transitions.length > 0 && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {filteredTransitions.length}/{transitions.length}
              </span>
            )}
          </div>
          {transitions.length > 2 && (
            <div className="relative">
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
              <input
                type="text"
                value={transitionSearch}
                onChange={(e) => setTransitionSearch(e.target.value)}
                aria-label={isAr ? 'تصفية سجل الانتقالات' : 'Filter transition timeline'}
                placeholder={isAr ? 'تصفية السجل بالقرار أو الحالة...' : 'Filter timeline...'}
                className="w-full rounded-lg border border-slate-300 bg-slate-50 ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500 focus:bg-white focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
              {transitionSearch && (
                <button
                  type="button"
                  onClick={() => setTransitionSearch('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3 h-3" />
                </button>
              )}
            </div>
          )}
          {transitions.length === 0 ? (
            <p className="text-xs text-slate-500">
              {isAr ? 'لا توجد انتقالات مسجلة بعد.' : 'No state transitions recorded yet.'}
            </p>
          ) : filteredTransitions.length === 0 ? (
            <p className="text-xs text-slate-500">
              {isAr ? 'لا توجد انتقالات مطابقة للبحث.' : 'No matching transitions found.'}
            </p>
          ) : (
            <div className="space-y-3 max-h-72 overflow-y-auto">
              {filteredTransitions.map((tr) => (
                <div key={tr.id} className="border-b border-slate-100 pb-3 last:border-0 text-xs">
                  <div className="font-semibold text-slate-900">
                    {isAr
                      ? LIFECYCLE_LABELS[tr.toState]?.ar
                      : LIFECYCLE_LABELS[tr.toState]?.en}
                  </div>
                  <div className="text-slate-500 font-mono text-[11px] mt-0.5">
                    {tr.fromState} → {tr.toState}
                  </div>
                  {tr.notes && <p className="text-slate-700 mt-1">{tr.notes}</p>}
                  <div className="text-[11px] text-slate-500 mt-1 font-mono">
                    {isAr ? tr.actorNameAr : tr.actorNameEn} · {tr.decreeRef || '-'}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Thesis Timeline (Proposal -> Defense -> Revisions -> Final Approval) */}
      <ThesisTimeline
        student={student}
        thesis={thesis}
        transitions={transitions}
        locale={locale}
        isTerminal={isTerminal}
        canJumpToPanel={canJumpToPanel}
        onJumpToPanel={handleJumpToPanel}
        onOpenReports={onOpenReports}
      />

      {/* Thesis, Supervision, Periodic Reports, Viva & Completion */}
      <div ref={thesisOpsRef} className="rounded-lg border border-slate-200 bg-white p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-emerald-800" />
              <span>
                {isAr
                  ? 'الإشراف ومراحل الأطروحة حتى استكمالها والمناقشة (الفايفا)'
                  : 'Supervision, Thesis Progression Stages & Viva Defense'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-500 mt-0.5">
              {isAr
                ? 'متابعة مراحل البحث من اعتماد المقترح وتكليف المشرفين حتى فحص الاستلال، لجنة المناقشة (الفايفا)، واستكمال التعديلات.'
                : 'End-to-end thesis progression from proposal & supervision through plagiarism gate, Viva scheduling, defense verdict, and revisions completion.'}
            </p>
          </div>

          {!isTerminal && (
            <div className="flex flex-wrap items-center gap-2">
              <PermissionGate
                allowedRoles={[
                  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                  RoleCode.HEAD_OF_DEPARTMENT,
                ]}
                requiredPermission="THESIS_PROPOSAL_MANAGE"
              >
                <button
                  type="button"
                  onClick={() =>
                    setActiveThesisPanel(activeThesisPanel === 'proposal' ? 'none' : 'proposal')
                  }
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <FilePlus2 className="w-3.5 h-3.5 text-emerald-800" />
                  <span>
                    {thesis
                      ? isAr
                        ? 'تحديث العنوان والمقترح'
                        : 'Edit Proposal'
                      : isAr
                        ? 'تسجيل عنوان الرسالة'
                        : 'Register Proposal'}
                  </span>
                </button>

                {thesis && (
                  <button
                    type="button"
                    onClick={() =>
                      setActiveThesisPanel(
                        activeThesisPanel === 'supervisors' ? 'none' : 'supervisors'
                      )
                    }
                    className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Users className="w-3.5 h-3.5 text-emerald-800" />
                    <span>{isAr ? 'الإشراف العلمي' : 'Supervisors'}</span>
                  </button>
                )}
              </PermissionGate>

              {thesis && (
                <>
                  <PermissionGate
                    allowedRoles={[
                      RoleCode.ACADEMIC_SUPERVISOR,
                      RoleCode.HEAD_OF_DEPARTMENT,
                    ]}
                    requiredPermission="PERIODIC_REPORT_SUBMIT"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveThesisPanel(
                          activeThesisPanel === 'periodic' ? 'none' : 'periodic'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{isAr ? 'تقرير دوري' : 'Periodic Report'}</span>
                    </button>
                  </PermissionGate>

                  {student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                    <PermissionGate
                      allowedRoles={[
                        RoleCode.ACADEMIC_SUPERVISOR,
                        RoleCode.HEAD_OF_DEPARTMENT,
                        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                      ]}
                      requiredPermission="MASTERS_MIDTERM_EVAL_RECORD"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setActiveThesisPanel(
                            activeThesisPanel === 'midtermEval' ? 'none' : 'midtermEval'
                          )
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                      >
                        <ClipboardCheck className="w-3.5 h-3.5 text-amber-800" />
                        <span>{isAr ? 'تقييم منتصف المدة' : 'Mid-Term Eval'}</span>
                      </button>
                    </PermissionGate>
                  )}

                  <PermissionGate
                    allowedRoles={[
                      RoleCode.ACADEMIC_SUPERVISOR,
                      RoleCode.HEAD_OF_DEPARTMENT,
                    ]}
                    requiredPermission="PLAGIARISM_CHECK_RECORD"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveThesisPanel(
                          activeThesisPanel === 'plagiarism' ? 'none' : 'plagiarism'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{isAr ? 'فحص الاستلال (≤20%)' : 'Plagiarism Gate'}</span>
                    </button>
                  </PermissionGate>

                  <PermissionGate
                    allowedRoles={[
                      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                    ]}
                    requiredPermission="DEFENSE_COMMITTEE_FORM"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveThesisPanel(
                          activeThesisPanel === 'committee' ? 'none' : 'committee'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{isAr ? 'عضو لجنة الفايفا' : 'Add Examiner'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        setActiveThesisPanel(
                          activeThesisPanel === 'scheduleViva' ? 'none' : 'scheduleViva'
                        )
                      }
                      className="inline-flex items-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                    >
                      <CalendarClock className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{isAr ? 'جدولة الفايفا' : 'Schedule Viva'}</span>
                    </button>
                  </PermissionGate>

                  <PermissionGate
                    allowedRoles={[RoleCode.DEFENSE_COMMITTEE]}
                    requiredPermission="DEFENSE_VERDICT_RECORD"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setActiveThesisPanel(activeThesisPanel === 'verdict' ? 'none' : 'verdict')
                      }
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-800 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                    >
                      <Award className="w-3.5 h-3.5" />
                      <span>{isAr ? 'قرار الفايفا' : 'Viva Verdict'}</span>
                    </button>
                  </PermissionGate>

                  {(thesis.verdict === DefenseVerdict.APPROVED_MINOR_REVISIONS ||
                    thesis.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS ||
                    student.currentState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS ||
                    student.currentState === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS) &&
                    !thesis.revisionsCompletedAt && (() => {
                      const isMajorRevisions =
                        thesis.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS ||
                        student.currentState === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS;
                      return (
                        <PermissionGate
                          allowedRoles={
                            isMajorRevisions
                              ? [RoleCode.DEFENSE_COMMITTEE]
                              : [
                                  RoleCode.ACADEMIC_SUPERVISOR,
                                  RoleCode.DEFENSE_COMMITTEE,
                                  RoleCode.HEAD_OF_DEPARTMENT,
                                  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                                  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                                  RoleCode.UNIVERSITY_VP_ACADEMIC,
                                ]
                          }
                          requiredPermission={
                            isMajorRevisions ? 'DEFENSE_VERDICT_RECORD' : undefined
                          }
                        >
                          <button
                            type="button"
                            onClick={() =>
                              setActiveThesisPanel(
                                activeThesisPanel === 'revisions' ? 'none' : 'revisions'
                              )
                            }
                            className="inline-flex items-center gap-1 rounded-md border border-amber-400 bg-amber-50 px-2.5 py-1.5 text-xs font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5 text-amber-800" />
                            <span>{isAr ? 'اعتماد التعديلات' : 'Certify Revisions'}</span>
                          </button>
                        </PermissionGate>
                      );
                    })()}
                </>
              )}
            </div>
          )}
        </div>

        {/* 6-Stage Thesis & Viva Milestone Stepper */}
        {(() => {
          const isMastersTrack = student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS;
          const hasProposal = Boolean(thesis?.proposalApprovedAt || thesis);
          const hasPeriodic = (thesis?.periodicReports ?? []).some((pr) => pr.isSatisfactory);
          const midtermCleared = !isMastersTrack || thesis?.midtermEvalStatus === 'PASSED';
          const stage2Done = hasPeriodic && midtermCleared;
          const plagiarismCleared =
            Boolean(thesis?.isReadyForDefense) &&
            typeof thesis?.plagiarismPct === 'number' &&
            thesis.plagiarismPct <= 20;
          const hasChair = (thesis?.defenseCommittee || []).some((m) => m.roleLabel === 'CHAIR');
          const hasExternal = (thesis?.defenseCommittee || []).some(
            (m) => m.roleLabel === 'EXTERNAL_EXAMINER'
          );
          const committeeReady =
            (thesis?.defenseCommittee.length ?? 0) >= 2 && hasChair && hasExternal;
          const vivaScheduled = Boolean(
            thesis?.defenseDate ||
              student.currentState === StudentLifecycleState.DEFENSE_SCHEDULED
          );
          const verdictRecorded = Boolean(thesis?.verdict);
          const revisionsDone =
            student.currentState === StudentLifecycleState.GRADUATED ||
            thesis?.verdict === DefenseVerdict.APPROVED_AS_IS ||
            Boolean(thesis?.revisionsCompletedAt);

          const stages = [
            {
              step: 1,
              titleAr: 'المقترح والإشراف',
              titleEn: 'Proposal & Supervision',
              done: Boolean(thesis?.proposalApprovedAt),
              active: hasProposal && !thesis?.proposalApprovedAt,
            },
            {
              step: 2,
              titleAr: isMastersTrack ? 'التقارير ومنتصف المدة' : 'التقارير الدورية',
              titleEn: isMastersTrack ? 'Progress & Mid-Term' : 'Periodic Progress',
              done: stage2Done,
              active: Boolean(thesis?.proposalApprovedAt) && !stage2Done,
            },
            {
              step: 3,
              titleAr: 'فحص الاستلال (≤20%)',
              titleEn: 'Plagiarism Gate',
              done: plagiarismCleared,
              active: stage2Done && !plagiarismCleared,
            },
            {
              step: 4,
              titleAr: 'لجنة المناقشة',
              titleEn: 'Viva Committee',
              done: committeeReady,
              active: plagiarismCleared && !committeeReady,
            },
            {
              step: 5,
              titleAr: 'جدولة وجلسة الفايفا',
              titleEn: 'Viva & Verdict',
              done: verdictRecorded,
              active: committeeReady && (vivaScheduled || !verdictRecorded),
            },
            {
              step: 6,
              titleAr: 'الاستكمال والتخرج',
              titleEn: 'Completion & Degree',
              done: student.currentState === StudentLifecycleState.GRADUATED || revisionsDone,
              active: verdictRecorded && !revisionsDone,
            },
          ];

          return (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {stages.map((st) => (
                <div
                  key={st.step}
                  className={`rounded-md border px-3 py-2 text-xs ${
                    st.done
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                      : st.active
                        ? 'border-slate-900 bg-white text-slate-900'
                        : 'border-slate-200 bg-slate-50/60 text-slate-500'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 font-mono text-[11px]">
                    <span>0{st.step}</span>
                    {st.done ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <span className="text-[10px]">
                        {st.active
                          ? isAr
                            ? 'جاري'
                            : 'Active'
                          : isAr
                            ? 'قيد الانتظار'
                            : 'Pending'}
                      </span>
                    )}
                  </div>
                  <div className="font-semibold mt-1 truncate">
                    {isAr ? st.titleAr : st.titleEn}
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* Interactive Collapsible Forms */}
        {activeThesisPanel === 'proposal' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(`/api/v1/grad-studies/students/${student.id}/thesis`, {
                method: 'POST',
                body: JSON.stringify({
                  titleAr,
                  titleEn,
                  supervisorUserId: supervisorUserId || undefined,
                  coSupervisorUserId: coSupervisorUserId || undefined,
                  decreeRef,
                  approveProposal,
                }),
              });
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Failed to save proposal' });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: isAr
                  ? 'تم تسجيل عنوان الرسالة وهيئة الإشراف بنجاح.'
                  : 'Thesis proposal & supervision saved.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={titleAr}
                onChange={(e) => setTitleAr(e.target.value)}
                aria-label={isAr ? 'عنوان الرسالة بالعربية' : 'Arabic thesis title'}
                placeholder={isAr ? 'عنوان الرسالة / الأطروحة بالعربية...' : 'Arabic thesis title...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="text"
                required
                value={titleEn}
                onChange={(e) => setTitleEn(e.target.value)}
                aria-label={isAr ? 'عنوان الرسالة بالإنجليزية' : 'English thesis title'}
                placeholder={isAr ? 'عنوان الرسالة بالإنجليزية...' : 'English thesis title...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  {isAr
                    ? `المشرف العلمي الرئيسي (حد أقصى ${workloadLimits.maxConcurrentSupervisedStudents} طلبة بالتزامن)`
                    : `Primary Supervisor (Max ${workloadLimits.maxConcurrentSupervisedStudents} active students)`}
                </label>
                <SearchableSelect
                  value={supervisorUserId}
                  onChange={setSupervisorUserId}
                  options={supervisorOptions}
                  clearable
                  ariaLabel={isAr ? 'المشرف العلمي الرئيسي' : 'Primary Supervisor'}
                  placeholder={isAr ? '-- اختر المشرف الرئيسي --' : '-- Select Primary Supervisor --'}
                  searchPlaceholder={isAr ? 'ابحث باسم المشرف...' : 'Search supervisor...'}
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 mb-1">
                  {isAr ? 'المشرف المساعد (اختياري)' : 'Co-Supervisor (Optional)'}
                </label>
                <SearchableSelect
                  value={coSupervisorUserId}
                  onChange={setCoSupervisorUserId}
                  options={supervisorOptions}
                  clearable
                  ariaLabel={isAr ? 'المشرف المساعد' : 'Co-Supervisor'}
                  placeholder={isAr ? '-- بدون مشرف مساعد --' : '-- No Co-Supervisor --'}
                  searchPlaceholder={isAr ? 'ابحث باسم المشرف المساعد...' : 'Search co-supervisor...'}
                />
              </div>
              <label className="md:col-span-2 flex items-center gap-2 text-slate-700 px-1">
                <input
                  type="checkbox"
                  checked={approveProposal}
                  onChange={(e) => setApproveProposal(e.target.checked)}
                />
                <span>
                  {isAr
                    ? 'اعتماد المقترح وتفعيل مرحلة البحث (إذا كان بانتظار التسجيل)'
                    : 'Approve proposal & activate research phase'}
                </span>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-1.5 font-medium text-white hover:bg-emerald-900"
              >
                {isAr ? 'حفظ العنوان والمشرفين' : 'Save Thesis Proposal'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'supervisors' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!assignSupervisorId) return;
              setFeedback(null);
              const res = await apiFetch(
                `/api/v1/grad-studies/theses/${thesis.id}/supervisors`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    supervisorUserId: assignSupervisorId,
                    roleType: assignRoleType,
                    decreeRef,
                  }),
                }
              );
              if (!res.ok) {
                setFeedback({
                  type: 'err',
                  text: res.errorMessage || 'Failed to update supervisor assignment',
                });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: isAr ? 'تم تحديث هيئة الإشراف العلمي بنجاح.' : 'Thesis supervision updated.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end"
          >
            <div>
              <label htmlFor="lifecycle-sup-role" className="block text-slate-600 mb-1">
                {isAr ? 'الصفة الإشرافية' : 'Supervision Role'}
              </label>
              <select
                id="lifecycle-sup-role"
                value={assignRoleType}
                onChange={(e) => setAssignRoleType(e.target.value as 'PRIMARY' | 'CO_SUPERVISOR')}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              >
                <option value="PRIMARY">{isAr ? 'مشرف رئيسي (استبدال/تعيين)' : 'Primary Supervisor'}</option>
                <option value="CO_SUPERVISOR">{isAr ? 'مشرف مساعد (إضافة)' : 'Co-Supervisor (Add)'}</option>
              </select>
            </div>
            <div>
              <label className="block text-slate-600 mb-1">
                {isAr
                  ? `عضو هيئة التدريس (الحد المتزامن: ${workloadLimits.maxConcurrentSupervisedStudents})`
                  : `Faculty Member (Concurrent Cap: ${workloadLimits.maxConcurrentSupervisedStudents})`}
              </label>
              <SearchableSelect
                value={assignSupervisorId}
                onChange={setAssignSupervisorId}
                options={supervisorOptions}
                ariaLabel={isAr ? 'عضو هيئة التدريس' : 'Faculty Member'}
                searchPlaceholder={isAr ? 'ابحث باسم الأستاذ...' : 'Search faculty...'}
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={!assignSupervisorId}
                className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                {isAr ? 'اعتماد التكليف' : 'Assign'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'periodic' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch<{ warningTriggered: boolean; academicWarningsCount: number }>(
                `/api/v1/grad-studies/theses/${thesis.id}/periodic-reports`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    reportTerm,
                    completionPct,
                    isSatisfactory,
                    remarksAr,
                    remarksEn,
                  }),
                }
              );
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Failed to submit report' });
                return;
              }
              setActiveThesisPanel('none');
              setRemarksAr('');
              setRemarksEn('');
              setFeedback({
                type: 'ok',
                text: res.data.warningTriggered
                  ? isAr
                    ? `تم تسجيل تقرير غير مرضٍ وتوجيه إنذار أكاديمي (${res.data.academicWarningsCount}/3).`
                    : `Unsatisfactory report recorded; academic warning issued (${res.data.academicWarningsCount}/3).`
                  : isAr
                    ? 'تم حفظ التقرير الدوري لمتابعة البحث.'
                    : 'Periodic progress report submitted.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {governedTerms.length > 0 ? (
                <select
                  value={reportTerm}
                  onChange={(e) => setReportTerm(e.target.value)}
                  aria-label={isAr ? 'الفصل الدراسي للتقرير الدوري' : 'Periodic report term'}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  {governedTerms
                    .filter((tm) => tm.status !== 'ARCHIVED')
                    .map((tm) => {
                      const w = tm.windows.find((win) => win.windowType === 'PERIODIC_REPORT');
                      return (
                        <option key={tm.id} value={tm.labelAr}>
                          {isAr ? tm.labelAr : tm.labelEn} ({tm.code}){' '}
                          {w ? (w.isOpen ? '✓' : '✕') : ''}
                        </option>
                      );
                    })}
                </select>
              ) : (
                <input
                  type="text"
                  required
                  value={reportTerm}
                  onChange={(e) => setReportTerm(e.target.value)}
                  aria-label={isAr ? 'الفصل الدراسي للتقرير الدوري' : 'Periodic report term'}
                  placeholder={isAr ? 'الفصل الدراسي' : 'Report Term'}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              )}
              <div className="flex items-center gap-2">
                <label htmlFor="lifecycle-periodic-pct" className="text-slate-600 whitespace-nowrap">
                  {isAr ? 'نسبة الإنجاز %:' : 'Completion %:'}
                </label>
                <input
                  id="lifecycle-periodic-pct"
                  type="number"
                  min={0}
                  max={100}
                  required
                  value={completionPct}
                  onChange={(e) => setCompletionPct(Number(e.target.value))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
              <SearchableSelect
                value={isSatisfactory ? 'YES' : 'NO'}
                onChange={(val) => setIsSatisfactory(val === 'YES')}
                options={satisfactoryOptions}
                ariaLabel={isAr ? 'تقييم التقرير الدوري' : 'Periodic report assessment'}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                required
                value={remarksAr}
                onChange={(e) => setRemarksAr(e.target.value)}
                aria-label={isAr ? 'ملاحظات المشرف بالعربية' : 'Supervisor remarks (Arabic)'}
                placeholder={isAr ? 'ملاحظات المشرف بالعربية...' : 'Supervisor remarks (Arabic)...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="text"
                value={remarksEn}
                onChange={(e) => setRemarksEn(e.target.value)}
                aria-label={isAr ? 'ملاحظات المشرف بالإنجليزية' : 'Supervisor remarks (English)'}
                placeholder={isAr ? 'ملاحظات بالإنجليزية (اختياري)...' : 'Supervisor remarks (English)...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-1.5 font-medium text-white"
              >
                {isAr ? 'اعتماد التقرير الدوري' : 'Submit Report'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'midtermEval' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch<{
                midtermEvalStatus: MasterMidtermEvalStatus;
                warningTriggered: boolean;
                academicWarningsCount: number;
              }>(`/api/v1/grad-studies/theses/${thesis.id}/midterm-evaluation`, {
                method: 'POST',
                body: JSON.stringify({
                  status: midtermEvalStatusInput,
                  score: midtermEvalScoreInput.trim() === '' ? null : Number(midtermEvalScoreInput),
                  evaluationDate: midtermEvalDateInput,
                  decreeRef: midtermEvalDecreeRefInput.trim(),
                  remarksAr: midtermEvalRemarksArInput.trim(),
                  remarksEn: midtermEvalRemarksEnInput.trim() || undefined,
                }),
              });
              if (!res.ok) {
                setFeedback({
                  type: 'err',
                  text:
                    res.errorMessage ||
                    (isAr
                      ? 'تعذر حفظ تقييم منتصف المدة للماجستير.'
                      : "Failed to record Master's mid-term evaluation."),
                });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: res.data.warningTriggered
                  ? isAr
                    ? `تم توثيق رسوب تقييم منتصف المدة وتوجيه إنذار أكاديمي (${res.data.academicWarningsCount}/3).`
                    : `Mid-term evaluation recorded as FAILED; academic warning issued (${res.data.academicWarningsCount}/3).`
                  : isAr
                    ? `تم توثيق تقييم منتصف المدة للماجستير (${MASTERS_MIDTERM_EVAL_LABELS[res.data.midtermEvalStatus]?.ar}).`
                    : `Master's mid-term evaluation saved (${MASTERS_MIDTERM_EVAL_LABELS[res.data.midtermEvalStatus]?.en}).`,
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-amber-300 bg-amber-50/40 p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200 pb-2">
              <span className="font-semibold text-slate-900">
                {isAr
                  ? 'تقييم منتصف المدة للرسالة العلمية (ماجستير — شرط المناقشة)'
                  : "Master's Research Mid-Term Evaluation (Viva Pre-Requisite)"}
              </span>
              {midtermEvalStatusInput === 'FAILED' && (
                <span className="text-[11px] font-medium text-red-700">
                  {isAr
                    ? 'تنبيه: اختيار (غير مجتاز) يُصدر إنذاراً أكاديمياً تلقائياً.'
                    : 'Note: FAILED automatically records 1 academic warning.'}
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="lifecycle-midterm-status" className="block text-slate-700 mb-1">
                  {isAr ? 'النتيجة اللائحية' : 'Evaluation Outcome'}
                </label>
                <select
                  id="lifecycle-midterm-status"
                  value={midtermEvalStatusInput}
                  onChange={(e) =>
                    setMidtermEvalStatusInput(
                      e.target.value as 'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED'
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                >
                  <option value="PASSED">
                    {isAr ? 'مجتاز (مؤهل لمواصلة البحث والمناقشة)' : 'Passed (Cleared to Proceed)'}
                  </option>
                  <option value="REMEDIATION_REQUIRED">
                    {isAr ? 'يستلزم استكمالاً (حجز المناقشة حتى الاستيفاء)' : 'Remediation Required (Blocks Viva)'}
                  </option>
                  <option value="FAILED">
                    {isAr ? 'غير مجتاز (إنذار أكاديمي وإعادة التقييم)' : 'Failed (Issues Academic Warning)'}
                  </option>
                </select>
              </div>
              <div>
                <label htmlFor="lifecycle-midterm-score" className="block text-slate-700 mb-1">
                  {isAr ? 'الدرجة التقديرية /100 (اختياري)' : 'Score /100 (Optional)'}
                </label>
                <input
                  id="lifecycle-midterm-score"
                  type="number"
                  min={0}
                  max={100}
                  step="0.5"
                  value={midtermEvalScoreInput}
                  onChange={(e) => setMidtermEvalScoreInput(e.target.value)}
                  placeholder="0 - 100"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="lifecycle-midterm-date" className="block text-slate-700 mb-1">
                  {isAr ? 'تاريخ التقييم' : 'Evaluation Date'}
                </label>
                <input
                  id="lifecycle-midterm-date"
                  type="date"
                  required
                  value={midtermEvalDateInput}
                  onChange={(e) => setMidtermEvalDateInput(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="lifecycle-midterm-decree" className="block text-slate-700 mb-1">
                  {isAr ? 'رقم المحضر / القرار *' : 'Committee Minutes / Decree Ref *'}
                </label>
                <input
                  id="lifecycle-midterm-decree"
                  type="text"
                  required
                  minLength={3}
                  value={midtermEvalDecreeRefInput}
                  onChange={(e) => setMidtermEvalDecreeRefInput(e.target.value)}
                  placeholder="DEC-MID-2026-01"
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <input
                type="text"
                required
                minLength={3}
                value={midtermEvalRemarksArInput}
                onChange={(e) => setMidtermEvalRemarksArInput(e.target.value)}
                aria-label={isAr ? 'توصيات اللجنة والمشرف بالعربية' : 'Evaluation remarks (Arabic)'}
                placeholder={isAr ? 'توصيات لجنة تقييم منتصف المدة بالعربية *...' : 'Evaluation remarks (Arabic) *...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="text"
                value={midtermEvalRemarksEnInput}
                onChange={(e) => setMidtermEvalRemarksEnInput(e.target.value)}
                aria-label={isAr ? 'توصيات اللجنة بالإنجليزية (اختياري)' : 'Evaluation remarks (English)'}
                placeholder={isAr ? 'ملاحظات بالإنجليزية (اختياري)...' : 'Evaluation remarks (English)...'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-1.5 font-medium text-white hover:bg-emerald-900"
              >
                {isAr ? 'حفظ تقييم منتصف المدة' : 'Save Mid-Term Evaluation'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'plagiarism' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(`/api/v1/grad-studies/theses/${thesis.id}/plagiarism`, {
                method: 'POST',
                body: JSON.stringify({ plagiarismPct, markReadyForDefense }),
              });
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Plagiarism check rejected' });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: isAr
                  ? 'تم توثيق نسبة الاستلال وحالة التأهيل للمناقشة.'
                  : 'Plagiarism audit & defense readiness recorded.',
              });
              await loadLifecycle();
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2">
                <span className="font-medium text-slate-700">
                  {isAr
                    ? `نسبة الاستلال % (الحد الأقصى ${publicData?.academicParams?.maxPlagiarismPct ?? 20}%):`
                    : `Plagiarism % (Max ${publicData?.academicParams?.maxPlagiarismPct ?? 20}%):`}
                </span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step="0.1"
                  required
                  value={plagiarismPct}
                  onChange={(e) => setPlagiarismPct(Number(e.target.value))}
                  className="w-24 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={markReadyForDefense}
                  onChange={(e) => setMarkReadyForDefense(e.target.checked)}
                />
                <span>{isAr ? 'تأهيل الرسالة للمناقشة' : 'Mark Ready for Defense'}</span>
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-1.5 font-medium text-white"
              >
                {isAr ? 'توثيق الفحص' : 'Record Check'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'committee' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(
                `/api/v1/grad-studies/theses/${thesis.id}/defense-committee`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    userId: committeeMemberUserId || undefined,
                    memberNameAr,
                    memberNameEn,
                    email: memberEmail.trim() || undefined,
                    affiliationAr,
                    affiliationEn,
                    roleLabel,
                    expiresAt: committeeExpiresAt || null,
                  }),
                }
              );
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Failed to add member' });
                return;
              }
              setActiveThesisPanel('none');
              setCommitteeMemberUserId('');
              setMemberNameAr('');
              setMemberNameEn('');
              setMemberEmail('');
              setFeedback({
                type: 'ok',
                text: isAr ? 'تمت إضافة عضو لجنة المناقشة والحكم.' : 'Defense committee member added.',
              });
              await loadLifecycle();
            }}
            className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
          >
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                {isAr
                  ? 'ربط بعضو هيئة تدريس من الجامعة (اختياري — يفعل فحص تضارب المصالح تلقائياً)'
                  : 'Link Internal Faculty Account (Optional — enforces COI & authority guardrails)'}
              </label>
              <SearchableSelect
                value={committeeMemberUserId}
                onChange={(val) => {
                  setCommitteeMemberUserId(val);
                  const sp = supervisors.find((s) => s.id === val);
                  if (sp) {
                    setMemberNameAr(sp.fullNameAr);
                    setMemberNameEn(sp.fullNameEn);
                    setMemberEmail('');
                  }
                }}
                options={supervisorOptions}
                clearable
                ariaLabel={isAr ? 'ربط بعضو هيئة تدريس داخلي' : 'Link internal faculty account'}
                placeholder={
                  isAr
                    ? '-- ممتحن خارجي أو اختر أستاذاً من الكادر الداخلي --'
                    : '-- External examiner or pick internal faculty --'
                }
                searchPlaceholder={isAr ? 'ابحث باسم العضو...' : 'Search faculty...'}
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <input
                type="text"
                required
                value={memberNameAr}
                onChange={(e) => setMemberNameAr(e.target.value)}
                aria-label={isAr ? 'اسم العضو بالعربية' : 'Member Name (Arabic)'}
                placeholder={isAr ? 'اسم العضو بالعربية (أ.د. ...)' : 'Member Name (Arabic)'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="text"
                required
                value={memberNameEn}
                onChange={(e) => setMemberNameEn(e.target.value)}
                aria-label={isAr ? 'اسم العضو بالإنجليزية' : 'Member Name (English)'}
                placeholder={isAr ? 'الاسم بالإنجليزية (Prof. ...)' : 'Member Name (English)'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="email"
                dir="ltr"
                required={!committeeMemberUserId}
                value={memberEmail}
                onChange={(e) => setMemberEmail(e.target.value)}
                aria-label={isAr ? 'البريد الإلكتروني الرسمي للعضو' : 'Member Official Email'}
                placeholder={
                  committeeMemberUserId
                    ? isAr
                      ? 'البريد الإلكتروني (اختياري للعضو الداخلي)'
                      : 'Email (optional for linked internal faculty)'
                    : isAr
                      ? 'البريد الإلكتروني للعضو الخارجي *'
                      : 'External Examiner Official Email *'
                }
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
              />
              <SearchableSelect
                value={roleLabel}
                ariaLabel={isAr ? 'الصفة في لجنة المناقشة' : 'Defense committee role'}
                onChange={(val) =>
                  setRoleLabel(
                    val as 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR'
                  )
                }
                options={committeeRoleOptions}
              />
              <input
                type="text"
                value={affiliationAr}
                onChange={(e) => setAffiliationAr(e.target.value)}
                aria-label={isAr ? 'الجهة أو الجامعة بالعربية' : 'Affiliation (Arabic)'}
                placeholder={isAr ? 'الجهة / الجامعة (عربي)' : 'Affiliation (Arabic)'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="text"
                value={affiliationEn}
                onChange={(e) => setAffiliationEn(e.target.value)}
                aria-label={isAr ? 'الجهة أو الجامعة بالإنجليزية' : 'Affiliation (English)'}
                placeholder={isAr ? 'الجهة / الجامعة (إنجليزي)' : 'Affiliation (English)'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
              <input
                type="date"
                value={committeeExpiresAt}
                onChange={(e) => setCommitteeExpiresAt(e.target.value)}
                aria-label={isAr ? 'تاريخ انتهاء صلاحية العضوية' : 'Committee membership expiry date'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-1.5 font-medium text-white"
              >
                {isAr ? 'إضافة للجنة' : 'Add Member'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'scheduleViva' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(
                `/api/v1/grad-studies/theses/${thesis.id}/schedule-viva`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    defenseDate,
                    defenseVenue,
                    decreeRef,
                  }),
                }
              );
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Failed to schedule Viva' });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: isAr
                  ? 'تم اعتماد موعد وقاعة جلسة المناقشة (الفايفا) وتحديث حالة الطالب.'
                  : 'Viva defense session scheduled.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 text-xs"
          >
            <div className="flex flex-wrap items-center gap-4 text-[11px] text-slate-700 border-b border-emerald-200 pb-2">
              <span>
                {isAr ? 'شروط القرار 501 للفايفا:' : 'Decree 501 Viva Gates:'}
              </span>
              <span
                className={
                  thesis.isReadyForDefense &&
                  (thesis.plagiarismPct ?? 100) <= (publicData?.academicParams?.maxPlagiarismPct ?? 20)
                    ? 'text-emerald-800 font-semibold'
                    : 'text-red-700 font-semibold'
                }
              >
                {thesis.isReadyForDefense &&
                (thesis.plagiarismPct ?? 100) <= (publicData?.academicParams?.maxPlagiarismPct ?? 20)
                  ? '☑'
                  : '☐'}{' '}
                {isAr
                  ? `استلال ≤ ${publicData?.academicParams?.maxPlagiarismPct ?? 20}% وتأهيل`
                  : `Plagiarism <= ${publicData?.academicParams?.maxPlagiarismPct ?? 20}% & Ready`}
              </span>
              <span
                className={
                  thesis.defenseCommittee.some((m) => m.roleLabel === 'CHAIR')
                    ? 'text-emerald-800 font-semibold'
                    : 'text-red-700 font-semibold'
                }
              >
                {thesis.defenseCommittee.some((m) => m.roleLabel === 'CHAIR') ? '☑' : '☐'}{' '}
                {isAr ? 'رئيس لجنة' : 'Committee Chair'}
              </span>
              <span
                className={
                  thesis.defenseCommittee.some((m) => m.roleLabel === 'EXTERNAL_EXAMINER')
                    ? 'text-emerald-800 font-semibold'
                    : 'text-red-700 font-semibold'
                }
              >
                {thesis.defenseCommittee.some((m) => m.roleLabel === 'EXTERNAL_EXAMINER') ? '☑' : '☐'}{' '}
                {isAr ? 'ممتحن خارجي' : 'External Examiner'}
              </span>
              <span
                className={
                  thesis.periodicReports.some((pr) => pr.isSatisfactory)
                    ? 'text-emerald-800 font-semibold'
                    : 'text-red-700 font-semibold'
                }
              >
                {thesis.periodicReports.some((pr) => pr.isSatisfactory) ? '☑' : '☐'}{' '}
                {isAr ? 'تقرير دوري مرضٍ' : 'Satisfactory Report'}
              </span>
              {student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                <span
                  className={
                    thesis.midtermEvalStatus === 'PASSED'
                      ? 'text-emerald-800 font-semibold'
                      : 'text-red-700 font-semibold'
                  }
                >
                  {thesis.midtermEvalStatus === 'PASSED' ? '☑' : '☐'}{' '}
                  {isAr ? 'تقييم منتصف المدة (ماجستير)' : "Master's Mid-Term Eval"}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label htmlFor="lifecycle-viva-date" className="block text-slate-600 mb-1">
                  {isAr ? 'تاريخ جلسة الفايفا' : 'Viva Date'}
                </label>
                <input
                  id="lifecycle-viva-date"
                  type="date"
                  required
                  value={defenseDate}
                  onChange={(e) => setDefenseDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="lifecycle-viva-venue" className="block text-slate-600 mb-1">
                  {isAr ? 'قاعة / مكان المناقشة' : 'Viva Hall / Venue'}
                </label>
                <input
                  id="lifecycle-viva-venue"
                  type="text"
                  required
                  minLength={3}
                  value={defenseVenue}
                  onChange={(e) => setDefenseVenue(e.target.value)}
                  placeholder={isAr ? 'اسم القاعة أو المدرج...' : 'Defense hall or venue...'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActiveThesisPanel('none')}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                >
                  {isAr ? 'تأكيد موعد الفايفا' : 'Schedule Viva'}
                </button>
              </div>
            </div>
          </form>
        )}

        {activeThesisPanel === 'verdict' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(`/api/v1/grad-studies/theses/${thesis.id}/verdict`, {
                method: 'POST',
                body: JSON.stringify({
                  verdict: verdictChoice,
                  defenseDate,
                  defenseNotes: defenseNotes.trim() || undefined,
                  decreeRef,
                }),
              });
              if (!res.ok) {
                setFeedback({ type: 'err', text: res.errorMessage || 'Failed to record verdict' });
                return;
              }
              setActiveThesisPanel('none');
              setFeedback({
                type: 'ok',
                text: isAr
                  ? 'تم اعتماد توصية لجنة المناقشة والحكم في المحضر الرسمي.'
                  : 'Defense committee verdict recorded.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-4 space-y-3 text-xs"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label className="block text-slate-600 mb-1">
                  {isAr ? 'توصية لجنة المناقشة' : 'Committee Verdict'}
                </label>
                <SearchableSelect
                  value={verdictChoice}
                  onChange={(val) => setVerdictChoice(val as DefenseVerdict)}
                  options={verdictOptions}
                  ariaLabel={isAr ? 'توصية لجنة المناقشة' : 'Committee Verdict'}
                  minWidth={280}
                />
              </div>
              <div>
                <label htmlFor="lifecycle-verdict-date" className="block text-slate-600 mb-1">
                  {isAr ? 'تاريخ المناقشة' : 'Defense Date'}
                </label>
                <input
                  id="lifecycle-verdict-date"
                  type="date"
                  required
                  value={defenseDate}
                  onChange={(e) => setDefenseDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label htmlFor="lifecycle-verdict-decree" className="block text-slate-600 mb-1">
                  {isAr ? 'رقم محضر اللجنة' : 'Verdict Decree Ref'}
                </label>
                <input
                  id="lifecycle-verdict-decree"
                  type="text"
                  required
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
                />
              </div>
            </div>
            <div>
              <label htmlFor="lifecycle-verdict-notes" className="block text-slate-600 mb-1">
                {isAr
                  ? 'ملاحظات اللجنة والتعديلات المطلوبة (اختياري)'
                  : 'Committee Deliberation Notes / Required Revisions (Optional)'}
              </label>
              <textarea
                id="lifecycle-verdict-notes"
                rows={2}
                value={defenseNotes}
                onChange={(e) => setDefenseNotes(e.target.value)}
                placeholder={
                  isAr
                    ? 'اكتب توصيات اللجنة أو نطاق التعديلات الطفيفة / الجوهرية...'
                    : 'Summary of defense remarks or revision scope...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900"
              >
                {isAr ? 'تثبيت قرار الفايفا' : 'Commit Verdict'}
              </button>
            </div>
          </form>
        )}

        {activeThesisPanel === 'revisions' && thesis && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setFeedback(null);
              const res = await apiFetch(
                `/api/v1/grad-studies/theses/${thesis.id}/complete-revisions`,
                {
                  method: 'POST',
                  body: JSON.stringify({
                    decreeRef,
                    notes: revisionSignoffNotes.trim() || undefined,
                  }),
                }
              );
              if (!res.ok) {
                setFeedback({
                  type: 'err',
                  text: res.errorMessage || 'Failed to certify revision completion',
                });
                return;
              }
              setActiveThesisPanel('none');
              setRevisionSignoffNotes('');
              setFeedback({
                type: 'ok',
                text: isAr
                  ? 'تم اعتماد استكمال تعديلات ما بعد المناقشة بنجاح.'
                  : 'Post-Viva thesis revisions certified complete.',
              });
              await loadLifecycle();
              onDataChanged();
            }}
            className="rounded-lg border border-amber-300 bg-amber-50/50 p-4 grid grid-cols-1 md:grid-cols-3 gap-3 text-xs items-end"
          >
            <div>
              <label htmlFor="lifecycle-revisions-ref" className="block text-slate-700 mb-1">
                {isAr ? 'مرجع محضر استكمال التعديلات' : 'Revisions Sign-off Ref'}
              </label>
              <input
                id="lifecycle-revisions-ref"
                type="text"
                required
                value={decreeRef}
                onChange={(e) => setDecreeRef(e.target.value)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono"
              />
            </div>
            <div>
              <label htmlFor="lifecycle-revisions-notes" className="block text-slate-700 mb-1">
                {isAr ? 'تأكيد المشرف / اللجنة' : 'Verification Notes'}
              </label>
              <input
                id="lifecycle-revisions-notes"
                type="text"
                value={revisionSignoffNotes}
                onChange={(e) => setRevisionSignoffNotes(e.target.value)}
                placeholder={
                  isAr
                    ? 'تمت مراجعة النسخة النهائية وإيداعها...'
                    : 'All required corrections verified...'
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveThesisPanel('none')}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
              >
                {isAr ? 'اعتماد الاستكمال' : 'Certify Completion'}
              </button>
            </div>
          </form>
        )}

        {!thesis ? (
          <p className="text-xs text-slate-500">{t.lifecycle.noThesis}</p>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <div className="space-y-2.5 text-xs">
                <p className="font-semibold text-slate-900 text-sm">
                  {isAr ? thesis.titleAr : thesis.titleEn}
                </p>
                <p className="text-slate-600">{isAr ? thesis.titleEn : thesis.titleAr}</p>
                <div className="pt-2 space-y-1 font-mono text-slate-700">
                  <div>
                    {isAr ? 'نسبة الاستلال:' : 'Plagiarism Check:'}{' '}
                    <span
                      className={`font-semibold ${
                        typeof thesis.plagiarismPct === 'number' &&
                        thesis.plagiarismPct > (publicData?.academicParams?.maxPlagiarismPct ?? 20)
                          ? 'text-red-700'
                          : 'text-slate-900'
                      }`}
                    >
                      {thesis.plagiarismPct ?? '-'}%
                    </span>
                  </div>
                  <div>
                    {isAr ? 'جاهزية المناقشة:' : 'Ready for Defense:'}{' '}
                    <span className="font-semibold">
                      {thesis.isReadyForDefense ? (isAr ? 'نعم' : 'Yes') : isAr ? 'لا' : 'No'}
                    </span>
                  </div>
                  {thesis.defenseDate && (
                    <div>
                      {isAr ? 'موعد الفايفا:' : 'Viva Date:'}{' '}
                      <span className="font-semibold">{thesis.defenseDate}</span>
                    </div>
                  )}
                  {thesis.defenseVenue && (
                    <div className="font-sans">
                      {isAr ? 'القاعة / المكان:' : 'Viva Venue:'}{' '}
                      <span className="font-medium text-slate-900">{thesis.defenseVenue}</span>
                    </div>
                  )}
                  {thesis.verdict && (
                    <div className="text-emerald-800 font-semibold font-sans pt-0.5">
                      {isAr ? VERDICT_LABELS[thesis.verdict]?.ar : VERDICT_LABELS[thesis.verdict]?.en}
                    </div>
                  )}
                  {thesis.revisionsCompletedAt && (
                    <div className="text-emerald-900 font-sans text-[11px] bg-emerald-50 border border-emerald-200 rounded px-2 py-1">
                      {isAr
                        ? `تم اعتماد استكمال التعديلات (${thesis.revisionsDecreeRef || '—'})`
                        : `Revisions certified (${thesis.revisionsDecreeRef || '—'})`}
                    </div>
                  )}
                  {thesis.defenseNotes && (
                    <div className="font-sans text-[11px] text-slate-600 border-t border-slate-100 pt-1">
                      <span className="font-semibold">{isAr ? 'ملاحظات اللجنة: ' : 'Notes: '}</span>
                      {thesis.defenseNotes}
                    </div>
                  )}
                  {student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && (
                    <div
                      className={`font-sans text-[11px] rounded border px-2.5 py-2 mt-1.5 space-y-1 ${
                        thesis.midtermEvalStatus === 'PASSED'
                          ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                          : thesis.midtermEvalStatus === 'FAILED'
                            ? 'border-red-200 bg-red-50 text-red-950'
                            : 'border-amber-200 bg-amber-50/70 text-amber-950'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                        <span>{isAr ? 'تقييم منتصف المدة (ماجستير):' : "Master's Mid-Term Eval:"}</span>
                        <span>
                          {isAr
                            ? MASTERS_MIDTERM_EVAL_LABELS[thesis.midtermEvalStatus ?? 'PENDING']?.ar
                            : MASTERS_MIDTERM_EVAL_LABELS[thesis.midtermEvalStatus ?? 'PENDING']?.en}
                          {typeof thesis.midtermEvalScore === 'number'
                            ? ` (${thesis.midtermEvalScore}%)`
                            : ''}
                        </span>
                      </div>
                      {(thesis.midtermEvalDate || thesis.midtermEvalDecreeRef) && (
                        <div className="font-mono text-[10px] text-slate-600">
                          {thesis.midtermEvalDate || ''}
                          {thesis.midtermEvalDecreeRef ? ` · ${thesis.midtermEvalDecreeRef}` : ''}
                        </div>
                      )}
                      {(thesis.midtermEvalRemarksAr || thesis.midtermEvalRemarksEn) && (
                        <div className="text-[11px] text-slate-700">
                          {isAr
                            ? thesis.midtermEvalRemarksAr
                            : thesis.midtermEvalRemarksEn || thesis.midtermEvalRemarksAr}
                        </div>
                      )}
                    </div>
                  )}
                </div>

                <div className="pt-2 border-t border-slate-100">
                  <p className="font-medium text-slate-700 mb-1.5">
                    {isAr ? 'هيئة الإشراف العلمي:' : 'Supervision Panel:'}
                  </p>
                  {thesis.supervisors.length === 0 ? (
                    <span className="text-slate-500">—</span>
                  ) : (
                    <div className="space-y-1.5">
                      {thesis.supervisors.map((sp) => (
                        <div
                          key={sp.id}
                          className="flex items-center justify-between gap-2 rounded border border-slate-200 px-2.5 py-1.5 text-slate-700"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">
                              {isAr ? sp.nameAr : sp.nameEn}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {sp.roleType === 'PRIMARY'
                                ? isAr
                                  ? 'مشرف رئيسي'
                                  : 'Primary Supervisor'
                                : isAr
                                  ? 'مشرف مساعد'
                                  : 'Co-Supervisor'}{' '}
                              · {isAr ? sp.academicRankAr : sp.academicRankEn}
                            </div>
                          </div>
                          {sp.roleType === 'CO_SUPERVISOR' && !isTerminal && (
                            <PermissionGate
                              allowedRoles={[
                                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                                RoleCode.HEAD_OF_DEPARTMENT,
                              ]}
                              requiredPermission="THESIS_PROPOSAL_MANAGE"
                            >
                              <button
                                type="button"
                                title={isAr ? 'إزالة المشرف المساعد' : 'Remove co-supervisor'}
                                aria-label={isAr ? 'إزالة المشرف المساعد' : 'Remove co-supervisor'}
                                onClick={async () => {
                                  setFeedback(null);
                                  const res = await apiFetch(
                                    `/api/v1/grad-studies/theses/${thesis.id}/supervisors/${sp.id}`,
                                    { method: 'DELETE' }
                                  );
                                  if (!res.ok) {
                                    setFeedback({
                                      type: 'err',
                                      text: res.errorMessage || 'Failed to remove co-supervisor',
                                    });
                                    return;
                                  }
                                  setFeedback({
                                    type: 'ok',
                                    text: isAr ? 'تمت إزالة المشرف المساعد.' : 'Co-supervisor removed.',
                                  });
                                  await loadLifecycle();
                                }}
                                className="text-slate-600 hover:text-red-700 shrink-0"
                              >
                                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                              </button>
                            </PermissionGate>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-800">{t.lifecycle.periodicReports}</h4>
                {thesis.periodicReports.length === 0 ? (
                  <p className="text-xs text-slate-500">—</p>
                ) : (
                  <div className="space-y-2">
                    {thesis.periodicReports.map((pr) => (
                      <div key={pr.id} className="rounded border border-slate-200 p-2.5 text-xs">
                        <div className="flex items-center justify-between font-medium">
                          <span>{pr.reportTerm}</span>
                          <span
                            className={`font-mono ${
                              pr.isSatisfactory ? 'text-emerald-800' : 'text-red-700'
                            }`}
                          >
                            {pr.completionPct}% ·{' '}
                            {pr.isSatisfactory
                              ? isAr
                                ? 'مرضٍ'
                                : 'Satisfactory'
                              : isAr
                                ? 'غير مرضٍ'
                                : 'Unsatisfactory'}
                          </span>
                        </div>
                        <p className="text-slate-600 mt-1">{isAr ? pr.remarksAr : pr.remarksEn}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-2">
                <h4 className="text-xs font-semibold text-slate-800">{t.lifecycle.defenseCommittee}</h4>
                {thesis.defenseCommittee.length === 0 ? (
                  <p className="text-xs text-slate-500">—</p>
                ) : (
                  <div className="space-y-2">
                    {thesis.defenseCommittee.map((dc) => (
                      <div
                        key={dc.id}
                        className="rounded border border-slate-200 p-2.5 text-xs flex items-start justify-between gap-2"
                      >
                        <div>
                          <div className="font-medium text-slate-900 flex items-center gap-1.5">
                            <CheckCircle className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                            <span>{isAr ? dc.memberNameAr : dc.memberNameEn}</span>
                          </div>
                          <div className="text-slate-500 mt-0.5">
                            {dc.roleLabel} · {isAr ? dc.affiliationAr : dc.affiliationEn}
                            {dc.expiresAt && ` · ${dc.expiresAt}`}
                          </div>
                        </div>
                        {!thesis.verdict && !isTerminal && (
                          <PermissionGate
                            allowedRoles={[
                              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                            ]}
                            requiredPermission="DEFENSE_COMMITTEE_FORM"
                          >
                            <button
                              type="button"
                              title={isAr ? 'إزالة عضو اللجنة' : 'Remove committee member'}
                              aria-label={isAr ? 'إزالة عضو اللجنة' : 'Remove committee member'}
                              onClick={async () => {
                                setFeedback(null);
                                const res = await apiFetch(
                                  `/api/v1/grad-studies/theses/${thesis.id}/defense-committee/${dc.id}`,
                                  { method: 'DELETE' }
                                );
                                if (!res.ok) {
                                  setFeedback({
                                    type: 'err',
                                    text: res.errorMessage || 'Failed to remove member',
                                  });
                                  return;
                                }
                                setFeedback({
                                  type: 'ok',
                                  text: isAr ? 'تمت إزالة عضو اللجنة.' : 'Committee member removed.',
                                });
                                await loadLifecycle();
                              }}
                              className="text-slate-600 hover:text-red-700 shrink-0"
                            >
                              <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                            </button>
                          </PermissionGate>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {onOpenReports && (
              <div className="border-t border-slate-200 pt-3 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-slate-500 font-medium">
                    {isAr
                      ? 'الوثائق والنماذج الرسمية المرتبطة بالرسالة والفايفا:'
                      : 'Direct Statutory Forms & Graduation Certificate:'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'thesis_proposal_form')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج 02 (المقترح)' : 'Form 02: Proposal'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'defense_committee_formation')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج 04 (لجنة الفايفا)' : 'Form 04: Viva Panel'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'defense_verdict_minutes')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج 05 (محضر الفايفا)' : 'Form 05: Minutes'}</span>
                    </button>
                    {(() => {
                      const canPrintGradCert =
                        student.currentState === StudentLifecycleState.GRADUATED &&
                        !student.financialHold &&
                        Boolean(student.clearanceCompleted) &&
                        (student.feeBalanceDue ?? 0) <= 0.009;
                      return (
                        <button
                          type="button"
                          disabled={!canPrintGradCert}
                          onClick={() => onOpenReports(student.id, 'graduation_certificate')}
                          title={
                            !canPrintGradCert
                              ? isAr
                                ? 'يتطلب أن تكون حالة الطالب خريج مع إتمام المتطلبات، اعتماد النتائج، سداد الرسوم كاملة، وإخلاء الطرف'
                                : 'Requires Graduated status, completed requirements, approved grades, full fee payment, and clearance'
                              : undefined
                          }
                          className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                        >
                          <Award className="w-3 h-3 text-emerald-800" />
                          <span>{isAr ? 'شهادة التخرج المعتمدة' : 'Graduation Certificate'}</span>
                        </button>
                      );
                    })()}
                  </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2">
                  <span className="text-slate-500 font-medium">
                    {isAr
                      ? 'نماذج شؤون القيد والمقررات:'
                      : 'Registration & Enrollment Forms:'}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'suspension_request_form')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج إيقاف القيد' : 'Suspension Form'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'course_withdrawal_form')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج الانسحاب' : 'Withdrawal Form'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'incomplete_course_form')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج غير مكمل في مقرر' : 'Incomplete Course Form'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenReports(student.id, 'file_withdrawal_form')}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <FileCheck2 className="w-3 h-3 text-emerald-800" />
                      <span>{isAr ? 'نموذج سحب ملف' : 'File Withdrawal Form'}</span>
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {!embedded && (
        <>
          {/* Academic Advisor & Supervisor Meeting Logs (Decree 501 Compliance Dates) */}
          <AdvisingMeetingsSection
            student={student}
            advisors={supervisors}
            onDataChanged={onDataChanged}
          />

          {/* Built-in Portal Inbox & Free WhatsApp Direct Link Service */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <BellRing className="w-4 h-4 text-emerald-800" />
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'إشعارات المسار الأكاديمي (البوابة الداخلية + واتساب المجاني)'
                    : 'Lifecycle Notifications (Built-in Portal Inbox & Free WhatsApp Link)'}
                </h3>
              </div>
              <span className="text-xs font-medium text-emerald-800">
                {callmebotConfigured
                  ? isAr
                    ? 'صندوق البوابة + الإرسال التلقائي نشط'
                    : 'Built-in Inbox + Auto-Push Ready'
                  : isAr
                    ? 'صندوق البوابة المدمج + رابط واتساب المجاني جاهز'
                    : 'Built-in Portal Inbox & Free WhatsApp Link Ready'}
              </span>
            </div>

            <PermissionGate
              allowedRoles={[
                RoleCode.UNIVERSITY_VP_ACADEMIC,
                RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                RoleCode.HEAD_OF_DEPARTMENT,
                RoleCode.GRAD_REGISTRAR,
                RoleCode.ACADEMIC_SUPERVISOR,
              ]}
              requiredPermission="WHATSAPP_NOTIFY_DISPATCH"
            >
              <form onSubmit={triggerWhatsAppLifecycleAlert} className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <SearchableSelect
                  value={notifEventType}
                  onChange={setNotifEventType}
                  options={notifEventOptions}
                  minWidth={260}
                  ariaLabel={isAr ? 'نوع الإشعار الرسمي' : 'Official Notification Event Type'}
                />

                <input
                  type="tel"
                  dir="ltr"
                  value={notifPhone}
                  onChange={(e) => setNotifPhone(e.target.value)}
                  aria-label={isAr ? 'رقم هاتف واتساب للطالب (اختياري)' : 'Student WhatsApp Phone Number (optional)'}
                  placeholder={isAr ? '+218912345678 (اختياري لواتساب)' : '+218912345678 (optional WhatsApp)'}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                />

                <button
                  type="submit"
                  disabled={notifBusy}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                >
                  <BellRing className="w-4 h-4" />
                  <span>
                    {isAr ? 'تسليم إشعار رسمي للطالب' : 'Deliver Official Notification'}
                  </span>
                </button>
              </form>

              {lastWhatsappShareUrl && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-2.5 text-xs">
                  <span className="text-emerald-950 font-medium">
                    {isAr
                      ? 'تم حفظ الإشعار في بوابة الطالب. يمكنك فتح محادثة واتساب مباشرة بالرسالة الجاهزة مجاناً:'
                      : 'Delivered to student portal inbox. Send via WhatsApp App/Web with zero API keys:'}
                  </span>
                  <a
                    href={lastWhatsappShareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-md bg-emerald-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>{isAr ? 'فتح في واتساب مجاناً' : 'Open Free WhatsApp'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </PermissionGate>

            {notifLogs.length > 0 && (
              <div className="border-t border-slate-200 pt-3">
                <h4 className="text-xs font-semibold text-slate-800 mb-2">
                  {isAr ? 'سجل إشعارات الطالب' : 'Recent Notification Dispatches'}
                </h4>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-lg text-xs">
                  {notifLogs.slice(0, 5).map((log) => (
                    <div key={log.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                      <div className="space-y-0.5">
                        <span className="font-mono font-semibold text-slate-900">{log.eventType}</span>
                        <span className="text-slate-500 font-mono ms-2">
                          {log.provider === 'builtin_portal_inbox'
                            ? isAr
                              ? 'صندوق البوابة المدمج'
                              : 'Built-in Inbox'
                            : log.recipientPhoneMasked}
                        </span>
                        <p className="text-slate-600 line-clamp-1">{log.messagePreview}</p>
                      </div>
                      <div className="text-end font-mono tabular-nums">
                        <span
                          className={
                            log.status === 'SENT'
                              ? 'text-emerald-700 font-semibold'
                              : log.status === 'SKIPPED'
                                ? 'text-amber-700'
                                : 'text-red-700'
                          }
                        >
                          {log.status}
                        </span>
                        <div className="text-[11px] text-slate-500">{log.createdAt}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
};
