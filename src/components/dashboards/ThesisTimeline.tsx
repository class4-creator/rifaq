import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  BookOpenCheck,
  CalendarClock,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  FileCheck2,
  GraduationCap,
  ShieldAlert,
} from 'lucide-react';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  MASTERS_MIDTERM_EVAL_LABELS,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  DefenseVerdict,
  DegreeTrack,
  LifecycleTransitionLog,
  MasterMidtermEvalStatus,
  ReportFormType,
  StudentLifecycleState,
  StudentRecord,
  ThesisRecord,
} from '../../types/sis';

export type ThesisMilestoneAction =
  | 'proposal'
  | 'supervisors'
  | 'midtermEval'
  | 'plagiarism'
  | 'committee'
  | 'scheduleViva'
  | 'verdict'
  | 'revisions';

type MilestoneStatus = 'completed' | 'in_progress' | 'attention' | 'pending';

interface MilestoneNode {
  id: 'proposal' | 'defense' | 'revisions' | 'finalApproval';
  index: string;
  labelAr: string;
  labelEn: string;
  status: MilestoneStatus;
  statusTextAr: string;
  statusTextEn: string;
  date: string | null;
  decreeRef: string | null;
  headlineAr: string;
  headlineEn: string;
  detailAr: string;
  detailEn: string;
  metaItems: Array<{ labelAr: string; labelEn: string; value: string }>;
  suggestedPanel?: ThesisMilestoneAction;
  suggestedPanelLabelAr?: string;
  suggestedPanelLabelEn?: string;
  reportForm?: ReportFormType;
  reportFormLabelAr?: string;
  reportFormLabelEn?: string;
}

interface ThesisTimelineProps {
  student: StudentRecord;
  thesis: ThesisRecord | null;
  transitions: LifecycleTransitionLog[];
  locale: 'ar-LY' | 'en-US';
  isTerminal: boolean;
  canJumpToPanel?: (panel: ThesisMilestoneAction) => boolean;
  onJumpToPanel?: (panel: ThesisMilestoneAction) => void;
  onOpenReports?: (studentId: string, preferredForm?: ReportFormType) => void;
}

function formatDateShort(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 10);
}

export const ThesisTimeline: React.FC<ThesisTimelineProps> = ({
  student,
  thesis,
  transitions,
  locale,
  isTerminal,
  canJumpToPanel,
  onJumpToPanel,
  onOpenReports,
}) => {
  const isAr = locale === 'ar-LY';

  const milestones = useMemo<MilestoneNode[]>(() => {
    const findTransition = (
      predicate: (tr: LifecycleTransitionLog) => boolean
    ): LifecycleTransitionLog | undefined => {
      // transitions come newest-first or chronological; search all matches and pick newest
      const matches = transitions.filter(predicate);
      if (matches.length === 0) return undefined;
      return matches[0];
    };

    const proposalTr = findTransition(
      (tr) =>
        tr.eventName === 'REGISTER_THESIS_AND_SUPERVISOR' ||
        tr.toState === StudentLifecycleState.ACTIVE_RESEARCH ||
        tr.toState === StudentLifecycleState.THESIS_PROPOSAL_PENDING
    );
    const defenseTr = findTransition(
      (tr) =>
        tr.eventName === 'SCHEDULE_DEFENSE' ||
        tr.toState === StudentLifecycleState.DEFENSE_SCHEDULED
    );
    const revisionTr = findTransition(
      (tr) =>
        tr.eventName === 'RECORD_MINOR_REVISIONS' ||
        tr.toState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS ||
        tr.toState === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS
    );
    const gradTr = findTransition(
      (tr) =>
        tr.eventName === 'AWARD_DEGREE' ||
        tr.toState === StudentLifecycleState.GRADUATED
    );

    const phdBlocked =
      student.degreeTrack === DegreeTrack.DOCTORATE && !student.comprehensiveExamPassed;

    // 1. Proposal
    const proposalApproved = Boolean(thesis?.proposalApprovedAt);
    const proposalDraft = Boolean(thesis && !thesis.proposalApprovedAt);
    const proposalStatus: MilestoneStatus = proposalApproved
      ? 'completed'
      : proposalDraft ||
          student.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING ||
          student.currentState === StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING
        ? 'in_progress'
        : phdBlocked && !thesis
          ? 'attention'
          : 'pending';

    const primarySup = thesis?.supervisors.find((s) => s.roleType === 'PRIMARY');
    const proposalDate =
      formatDateShort(thesis?.proposalApprovedAt) ?? formatDateShort(proposalTr?.createdAt);

    const proposalNode: MilestoneNode = {
      id: 'proposal',
      index: '01',
      labelAr: 'المقترح',
      labelEn: 'Proposal',
      status: proposalStatus,
      statusTextAr: proposalApproved
        ? 'معتمد'
        : proposalDraft
          ? 'قيد التسجيل'
          : phdBlocked
            ? 'بانتظار الامتحان الشامل'
            : student.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING
              ? 'قيد الاعتماد'
              : 'لم يبدأ',
      statusTextEn: proposalApproved
        ? 'Approved'
        : proposalDraft
          ? 'Drafted'
          : phdBlocked
            ? 'Awaiting PhD Exam'
            : student.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING
              ? 'Pending Approval'
              : 'Upcoming',
      date: proposalDate,
      decreeRef: thesis?.decreeRef || proposalTr?.decreeRef || null,
      headlineAr: thesis
        ? thesis.titleAr
        : phdBlocked
          ? 'يتطلب اجتياز الامتحان الشامل للدكتوراه قبل تسجيل المقترح'
          : 'بانتظار تسجيل عنوان الرسالة وتكليف المشرف العلمي',
      headlineEn: thesis
        ? thesis.titleEn
        : phdBlocked
          ? 'Ph.D. Comprehensive Exam clearance is required before registering a dissertation proposal'
          : 'Awaiting thesis title registration and primary supervisor assignment',
      detailAr: thesis
        ? primarySup
          ? `المشرف الرئيسي: ${primarySup.nameAr} · إجمالي المشرفين: ${thesis.supervisors.length} · التقارير الدورية: ${thesis.periodicReports.length}`
          : `تم تسجيل عنوان البحث (${thesis.periodicReports.length} تقارير متابعة)`
        : 'بموجب لائحة الدراسات العليا (قرار 501)، يُعتمد المقترح بقرار مجلس الكلية بعد استيفاء متطلبات المرحلة التمهيدية.',
      detailEn: thesis
        ? primarySup
          ? `Primary Supervisor: ${primarySup.nameEn} · Panel Size: ${thesis.supervisors.length} · Periodic Reports: ${thesis.periodicReports.length}`
          : `Research title recorded (${thesis.periodicReports.length} periodic reports logged)`
        : 'Under Graduate Decree 501, the thesis proposal and supervision panel are approved by the College Graduate Council.',
      metaItems: [
        {
          labelAr: 'هيئة الإشراف',
          labelEn: 'Supervisors',
          value: thesis ? String(thesis.supervisors.length) : '0',
        },
        {
          labelAr: 'التقارير الدورية',
          labelEn: 'Periodic Reports',
          value: thesis ? String(thesis.periodicReports.length) : '0',
        },
      ],
      suggestedPanel: !isTerminal ? 'proposal' : undefined,
      suggestedPanelLabelAr: thesis ? 'تحديث المقترح والإشراف' : 'تسجيل مقترح الرسالة',
      suggestedPanelLabelEn: thesis ? 'Edit Proposal' : 'Register Proposal',
      reportForm: thesis ? 'thesis_proposal_form' : undefined,
      reportFormLabelAr: 'نموذج 02 (المقترح)',
      reportFormLabelEn: 'Form 02: Proposal',
    };

    // 2. Defense (Viva) + Master's Mid-Term Evaluation Gate
    const isMasters = student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS;
    const midtermStatus: MasterMidtermEvalStatus = thesis?.midtermEvalStatus ?? 'PENDING';
    const midtermPassed = !isMasters || midtermStatus === 'PASSED';
    const hasVerdict = Boolean(thesis?.verdict);
    const isRejected = thesis?.verdict === DefenseVerdict.REJECTED;
    const isDefenseScheduled = Boolean(
      thesis?.defenseDate || student.currentState === StudentLifecycleState.DEFENSE_SCHEDULED
    );
    const plagiarismCleared =
      Boolean(thesis?.isReadyForDefense) &&
      typeof thesis?.plagiarismPct === 'number' &&
      thesis.plagiarismPct <= 20;
    const committeeCount = thesis?.defenseCommittee.length ?? 0;

    const defenseStatus: MilestoneStatus = isRejected
      ? 'attention'
      : hasVerdict
        ? 'completed'
        : isMasters &&
            thesis &&
            (midtermStatus === 'FAILED' || midtermStatus === 'REMEDIATION_REQUIRED')
          ? 'attention'
          : isDefenseScheduled || (plagiarismCleared && committeeCount > 0 && midtermPassed)
            ? 'in_progress'
            : 'pending';

    const defenseDate =
      formatDateShort(thesis?.defenseDate) ?? formatDateShort(defenseTr?.createdAt);

    const midtermLabel = MASTERS_MIDTERM_EVAL_LABELS[midtermStatus];
    const defenseMetaItems: Array<{ labelAr: string; labelEn: string; value: string }> = [
      ...(isMasters
        ? [
            {
              labelAr: 'منتصف المدة',
              labelEn: "Mid-Term Eval",
              value:
                midtermStatus === 'PASSED'
                  ? thesis?.midtermEvalScore !== null && thesis?.midtermEvalScore !== undefined
                    ? `✓ ${thesis.midtermEvalScore}%`
                    : '✓'
                  : isAr
                    ? midtermLabel.ar
                    : midtermLabel.en,
            },
          ]
        : []),
      {
        labelAr: 'نسبة الاستلال',
        labelEn: 'Plagiarism',
        value: typeof thesis?.plagiarismPct === 'number' ? `${thesis.plagiarismPct}%` : '—',
      },
      {
        labelAr: 'لجنة الفايفا',
        labelEn: 'Committee',
        value: String(committeeCount),
      },
    ];

    const defenseNode: MilestoneNode = {
      id: 'defense',
      index: '02',
      labelAr: 'المناقشة',
      labelEn: 'Defense',
      status: defenseStatus,
      statusTextAr: isRejected
        ? 'مرفوضة'
        : hasVerdict
          ? 'مكتملة'
          : isDefenseScheduled
            ? 'مجدولة'
            : isMasters && thesis && !midtermPassed
              ? midtermStatus === 'FAILED'
                ? 'تعثر منتصف المدة'
                : midtermStatus === 'REMEDIATION_REQUIRED'
                  ? 'استكمال منتصف المدة'
                  : 'بانتظار منتصف المدة'
              : committeeCount > 0 || plagiarismCleared
                ? 'قيد التجهيز'
                : 'قيد الانتظار',
      statusTextEn: isRejected
        ? 'Rejected'
        : hasVerdict
          ? 'Completed'
          : isDefenseScheduled
            ? 'Scheduled'
            : isMasters && thesis && !midtermPassed
              ? midtermStatus === 'FAILED'
                ? 'Mid-Term Failed'
                : midtermStatus === 'REMEDIATION_REQUIRED'
                  ? 'Mid-Term Remediation'
                  : 'Awaiting Mid-Term'
              : committeeCount > 0 || plagiarismCleared
                ? 'Preparing'
                : 'Upcoming',
      date: defenseDate,
      decreeRef: defenseTr?.decreeRef || (hasVerdict ? thesis?.decreeRef || null : null),
      headlineAr: hasVerdict && thesis?.verdict
        ? VERDICT_LABELS[thesis.verdict].ar
        : isDefenseScheduled
          ? `جلسة الفايفا مجدولة بتاريخ ${thesis?.defenseDate || '—'}`
          : isMasters && thesis && !midtermPassed
            ? `يتطلب اجتياز تقييم منتصف المدة للماجستير (${midtermLabel.ar}) قبل جدولة الفايفا`
            : 'بانتظار استيفاء فحص الاستلال (≤20%) وتشكيل لجنة المناقشة',
      headlineEn: hasVerdict && thesis?.verdict
        ? VERDICT_LABELS[thesis.verdict].en
        : isDefenseScheduled
          ? `Viva defense scheduled for ${thesis?.defenseDate || '—'}`
          : isMasters && thesis && !midtermPassed
            ? `Master's mid-term evaluation (${midtermLabel.en}) must be passed before Viva scheduling`
            : 'Awaiting plagiarism clearance (≤20%) and Viva defense committee formation',
      detailAr: [
        isMasters ? `منتصف المدة: ${midtermLabel.ar}` : null,
        thesis?.defenseVenue ? `القاعة: ${thesis.defenseVenue}` : null,
        typeof thesis?.plagiarismPct === 'number' ? `الاستلال: ${thesis.plagiarismPct}%` : null,
        `أعضاء اللجنة: ${committeeCount}`,
      ]
        .filter(Boolean)
        .join(' · '),
      detailEn: [
        isMasters ? `Mid-Term Eval: ${midtermLabel.en}` : null,
        thesis?.defenseVenue ? `Venue: ${thesis.defenseVenue}` : null,
        typeof thesis?.plagiarismPct === 'number' ? `Similarity: ${thesis.plagiarismPct}%` : null,
        `Committee Members: ${committeeCount}`,
      ]
        .filter(Boolean)
        .join(' · '),
      metaItems: defenseMetaItems,
      suggestedPanel:
        !isTerminal && thesis
          ? hasVerdict
            ? 'verdict'
            : !midtermPassed
              ? 'midtermEval'
              : committeeCount >= 2 && plagiarismCleared
                ? 'scheduleViva'
                : plagiarismCleared
                  ? 'committee'
                  : 'plagiarism'
          : undefined,
      suggestedPanelLabelAr: hasVerdict
        ? 'تحديث قرار الفايفا'
        : !midtermPassed
          ? 'تسجيل تقييم منتصف المدة'
          : committeeCount >= 2 && plagiarismCleared
            ? 'جدولة الفايفا'
            : plagiarismCleared
              ? 'إضافة عضو لجنة'
              : 'توثيق فحص الاستلال',
      suggestedPanelLabelEn: hasVerdict
        ? 'Update Verdict'
        : !midtermPassed
          ? 'Record Mid-Term Eval'
          : committeeCount >= 2 && plagiarismCleared
            ? 'Schedule Viva'
            : plagiarismCleared
              ? 'Add Examiner'
              : 'Record Plagiarism',
      reportForm: thesis
        ? hasVerdict
          ? 'defense_verdict_minutes'
          : 'defense_committee_formation'
        : undefined,
      reportFormLabelAr: hasVerdict ? 'نموذج 05 (محضر الفايفا)' : 'نموذج 04 (لجنة الفايفا)',
      reportFormLabelEn: hasVerdict ? 'Form 05: Minutes' : 'Form 04: Viva Panel',
    };

    // 3. Revisions
    const requiresRevisions =
      thesis?.verdict === DefenseVerdict.APPROVED_MINOR_REVISIONS ||
      thesis?.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS ||
      student.currentState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS ||
      student.currentState === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS;
    const approvedAsIs = thesis?.verdict === DefenseVerdict.APPROVED_AS_IS;
    const revisionsDone =
      Boolean(thesis?.revisionsCompletedAt) ||
      approvedAsIs ||
      student.currentState === StudentLifecycleState.GRADUATED;

    const revisionsStatus: MilestoneStatus = isRejected
      ? 'attention'
      : revisionsDone
        ? 'completed'
        : requiresRevisions
          ? 'in_progress'
          : 'pending';

    const revisionsDate =
      formatDateShort(thesis?.revisionsCompletedAt) ??
      (approvedAsIs ? formatDateShort(thesis?.defenseDate) : formatDateShort(revisionTr?.createdAt));

    const revisionsNode: MilestoneNode = {
      id: 'revisions',
      index: '03',
      labelAr: 'التعديلات',
      labelEn: 'Revisions',
      status: revisionsStatus,
      statusTextAr: isRejected
        ? 'متوقف'
        : thesis?.revisionsCompletedAt
          ? 'معتمدة'
          : approvedAsIs
            ? 'معفاة (مقبولة كما هي)'
            : student.currentState === StudentLifecycleState.GRADUATED
              ? 'مكتملة'
              : requiresRevisions
                ? 'قيد التنفيذ'
                : 'قيد الانتظار',
      statusTextEn: isRejected
        ? 'Halted'
        : thesis?.revisionsCompletedAt
          ? 'Certified'
          : approvedAsIs
            ? 'Exempt (As-Is)'
            : student.currentState === StudentLifecycleState.GRADUATED
              ? 'Completed'
              : requiresRevisions
                ? 'In Progress'
                : 'Upcoming',
      date: revisionsDate,
      decreeRef: thesis?.revisionsDecreeRef || revisionTr?.decreeRef || null,
      headlineAr: thesis?.revisionsCompletedAt
        ? 'تم اعتماد استكمال تعديلات ما بعد المناقشة وإيداع النسخة النهائية'
        : approvedAsIs
          ? 'أُجيزت الأطروحة كما هي دون الحاجة إلى تعديلات لاحقة'
          : requiresRevisions
            ? thesis?.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS
              ? 'مطلوب استيفاء التعديلات الجوهرية وإعادة العرض'
              : 'مطلوب استيفاء التعديلات الطفيفة واعتماد المشرف (خلال 3 أشهر)'
            : 'تُفعّل هذه المرحلة عند صدور قرار لجنة المناقشة بتعديلات طفيفة أو جوهرية',
      headlineEn: thesis?.revisionsCompletedAt
        ? 'Post-Viva revisions certified complete and final archive copy verified'
        : approvedAsIs
          ? 'Thesis approved as-is with no post-defense revisions required'
          : requiresRevisions
            ? thesis?.verdict === DefenseVerdict.RESUBMIT_MAJOR_REVISIONS
              ? 'Major revisions required prior to re-submission'
              : 'Minor revisions in progress awaiting supervisor sign-off (within 3 months)'
            : 'Activated after Viva verdict if minor or major revisions are required',
      detailAr:
        thesis?.defenseNotes ||
        (thesis?.revisionsDecreeRef
          ? `مرجع اعتماد التعديلات: ${thesis.revisionsDecreeRef}`
          : 'تُوثق مصادقة المشرف أو رئيس اللجنة على استيفاء الملاحظات في السجل الأكاديمي.'),
      detailEn:
        thesis?.defenseNotes ||
        (thesis?.revisionsDecreeRef
          ? `Revisions sign-off reference: ${thesis.revisionsDecreeRef}`
          : 'Supervisor or Chair sign-off verifies all committee remarks before degree conferral.'),
      metaItems: [
        {
          labelAr: 'مرجع التعديلات',
          labelEn: 'Sign-off Ref',
          value: thesis?.revisionsDecreeRef || '—',
        },
      ],
      suggestedPanel:
        !isTerminal && thesis && requiresRevisions && !thesis.revisionsCompletedAt
          ? 'revisions'
          : undefined,
      suggestedPanelLabelAr: 'اعتماد استكمال التعديلات',
      suggestedPanelLabelEn: 'Certify Revisions',
    };

    // 4. Final Approval (Graduation / Degree Conferral)
    const graduated = student.currentState === StudentLifecycleState.GRADUATED;
    const dismissed =
      student.currentState === StudentLifecycleState.DISMISSED_ACADEMIC ||
      student.currentState === StudentLifecycleState.DISMISSED_PLAGIARISM ||
      student.currentState === StudentLifecycleState.WITHDRAWN;
    const readyForDegree =
      !graduated &&
      !dismissed &&
      hasVerdict &&
      !isRejected &&
      (approvedAsIs || Boolean(thesis?.revisionsCompletedAt));

    const finalStatus: MilestoneStatus = graduated
      ? 'completed'
      : dismissed || isRejected
        ? 'attention'
        : readyForDegree
          ? 'in_progress'
          : 'pending';

    const finalNode: MilestoneNode = {
      id: 'finalApproval',
      index: '04',
      labelAr: 'الاعتماد النهائي',
      labelEn: 'Final Approval',
      status: finalStatus,
      statusTextAr: graduated
        ? 'ممنوحة (تخرج)'
        : dismissed || isRejected
          ? 'موقوف / مرفوض'
          : readyForDegree
            ? 'جاهز للاعتماد'
            : 'قيد الانتظار',
      statusTextEn: graduated
        ? 'Conferred'
        : dismissed || isRejected
          ? 'Terminated'
          : readyForDegree
            ? 'Ready for Award'
            : 'Upcoming',
      date: formatDateShort(gradTr?.createdAt),
      decreeRef: gradTr?.decreeRef || null,
      headlineAr: graduated
        ? 'تم اعتماد منح الدرجة العلمية وإغلاق الملف الأكاديمي نهائياً'
        : readyForDegree
          ? 'استوفت الأطروحة كافة الشروط وجاهزة لقرار نائب الرئيس للشؤون العلمية بمنح الدرجة'
          : dismissed
            ? `الحالة النهائية: ${LIFECYCLE_LABELS[student.currentState]?.ar}`
            : 'بانتظار استكمال المناقشة والتعديلات لصدور قرار منح الدرجة العلمية',
      headlineEn: graduated
        ? 'Academic degree officially conferred and graduate record finalized'
        : readyForDegree
          ? 'All thesis gates satisfied; ready for VP Academic degree award transition'
          : dismissed
            ? `Final standing: ${LIFECYCLE_LABELS[student.currentState]?.en}`
            : 'Awaiting completion of Defense and Revisions for final VP Academic approval',
      detailAr: graduated
        ? `المعدل التراكمي: ${
            typeof student.cumulativeGpa === 'number' ? student.cumulativeGpa.toFixed(2) : 'محجوب'
          } · الساعات المكتسبة: ${student.earnedCredits}/${student.requiredCredits}`
        : `الحالة الحالية: ${LIFECYCLE_LABELS[student.currentState]?.ar} (${DEGREE_TRACK_LABELS[student.degreeTrack]?.ar})`,
      detailEn: graduated
        ? `Cumulative GPA: ${
            typeof student.cumulativeGpa === 'number' ? student.cumulativeGpa.toFixed(2) : 'Held'
          } · Earned Credits: ${student.earnedCredits}/${student.requiredCredits}`
        : `Current Standing: ${LIFECYCLE_LABELS[student.currentState]?.en} (${DEGREE_TRACK_LABELS[student.degreeTrack]?.en})`,
      metaItems: [
        {
          labelAr: 'الساعات المكتسبة',
          labelEn: 'Credits',
          value: `${student.earnedCredits}/${student.requiredCredits}`,
        },
        {
          labelAr: 'الإنذارات الأكاديمية',
          labelEn: 'Warnings',
          value: `${student.academicWarningsCount}/3`,
        },
      ],
      reportForm: graduated ? 'graduation_certificate' : undefined,
      reportFormLabelAr: 'شهادة التخرج المعتمدة',
      reportFormLabelEn: 'Graduation Certificate',
    };

    return [proposalNode, defenseNode, revisionsNode, finalNode];
  }, [isTerminal, student, thesis, transitions]);

  // Auto-focus the most relevant active/recent milestone whenever the student changes
  const defaultFocusId = useMemo<MilestoneNode['id']>(() => {
    const active = milestones.find((m) => m.status === 'in_progress' || m.status === 'attention');
    if (active) return active.id;
    const completedList = milestones.filter((m) => m.status === 'completed');
    if (completedList.length > 0) return completedList[completedList.length - 1].id;
    return 'proposal';
  }, [milestones]);

  const [focusedId, setFocusedId] = useState<MilestoneNode['id']>(defaultFocusId);

  useEffect(() => {
    setFocusedId(defaultFocusId);
  }, [student.id, defaultFocusId]);

  const focusedNode = milestones.find((m) => m.id === focusedId) || milestones[0];
  const completedCount = milestones.filter((m) => m.status === 'completed').length;
  const inProgressCount = milestones.filter((m) => m.status === 'in_progress').length;
  const progressPct = Math.round((completedCount / milestones.length) * 100);
  const progressWidthClass =
    (['w-0', 'w-1/4', 'w-2/4', 'w-3/4', 'w-full'] as const)[completedCount] ?? 'w-0';

  const renderNodeIcon = (id: MilestoneNode['id'], status: MilestoneStatus) => {
    if (status === 'completed') {
      return <CheckCircle2 className="w-4 h-4" />;
    }
    if (status === 'attention') {
      return <ShieldAlert className="w-4 h-4" />;
    }
    if (status === 'in_progress') {
      return <Clock className="w-4 h-4" />;
    }
    switch (id) {
      case 'proposal':
        return <BookOpenCheck className="w-4 h-4" />;
      case 'defense':
        return <CalendarClock className="w-4 h-4" />;
      case 'revisions':
        return <ClipboardCheck className="w-4 h-4" />;
      case 'finalApproval':
        return <GraduationCap className="w-4 h-4" />;
    }
  };

  const nodeCircleClasses = (status: MilestoneStatus, isFocused: boolean) => {
    const focusRing = isFocused ? 'ring-2 ring-offset-2 ring-slate-900' : '';
    switch (status) {
      case 'completed':
        return `border-emerald-800 bg-emerald-800 text-white ${focusRing}`;
      case 'in_progress':
        return `border-amber-600 bg-amber-50 text-amber-900 ${focusRing}`;
      case 'attention':
        return `border-red-700 bg-red-50 text-red-800 ${focusRing}`;
      default:
        return `border-slate-300 bg-white text-slate-600 ${focusRing}`;
    }
  };

  const statusTextColor = (status: MilestoneStatus) => {
    switch (status) {
      case 'completed':
        return 'text-emerald-800';
      case 'in_progress':
        return 'text-amber-800';
      case 'attention':
        return 'text-red-700';
      default:
        return 'text-slate-500';
    }
  };

  return (
    <section
      aria-label={isAr ? 'الخط الزمني لمسار الأطروحة' : 'Thesis Timeline'}
      className="rounded-lg border border-slate-200 bg-white p-5 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <div className="flex items-center gap-2">
            <BookOpenCheck className="w-4 h-4 text-emerald-800 shrink-0" />
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'الخط الزمني لمسار الأطروحة' : 'Thesis Timeline'}
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate-600">
            <span>{isAr ? student.fullNameAr : student.fullNameEn}</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            <span className="font-mono tabular-nums text-slate-500">{student.registrationNo}</span>
            <span className="mx-1.5 text-slate-300" aria-hidden="true">
              ·
            </span>
            <span>
              {isAr
                ? DEGREE_TRACK_LABELS[student.degreeTrack]?.ar
                : DEGREE_TRACK_LABELS[student.degreeTrack]?.en}
            </span>
          </p>
        </div>

        <div className="text-end">
          <div className="text-xs text-slate-500">
            {isAr ? 'نسبة إكمال مراحل الأطروحة' : 'Completed Milestones'}
          </div>
          <div className="mt-0.5 flex items-baseline justify-end gap-2">
            <span className="text-lg font-semibold font-mono tabular-nums text-emerald-800">
              {progressPct}%
            </span>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              ({completedCount}/{milestones.length})
            </span>
          </div>
        </div>
      </div>

      {/* Visual Completion Progress Bar */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <span>
            {isAr
              ? `تم إنجاز ${completedCount} من أصل ${milestones.length} مراحل رئيسية`
              : `${completedCount} of ${milestones.length} thesis milestones completed`}
            {inProgressCount > 0 && (
              <>
                <span className="mx-1.5 text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="text-amber-800 font-medium">
                  {isAr ? `${inProgressCount} مرحلة جارية` : `${inProgressCount} in progress`}
                </span>
              </>
            )}
          </span>
          <span className="font-mono tabular-nums font-medium text-slate-800">
            {progressPct}% {isAr ? 'مكتمل' : 'Complete'}
          </span>
        </div>

        <div
          className="relative w-full h-2.5 rounded-full bg-slate-100 border border-slate-200 overflow-hidden"
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuetext={
            isAr
              ? `${progressPct}% (${completedCount} من ${milestones.length} مراحل مكتملة)`
              : `${progressPct}% (${completedCount} of ${milestones.length} milestones completed)`
          }
          aria-label={isAr ? 'نسبة إكمال مراحل الأطروحة' : 'Thesis milestone completion progress'}
        >
          <div
            className={`h-full rounded-full bg-emerald-800 transition-all duration-300 ${progressWidthClass}`}
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 grid grid-cols-4"
          >
            <span className="border-e border-white/60" />
            <span className="border-e border-white/60" />
            <span className="border-e border-white/60" />
            <span />
          </div>
        </div>

        <div className="grid grid-cols-4 text-[11px] text-slate-500">
          {milestones.map((m) => (
            <div key={m.id} className="truncate text-center">
              <span className={m.status === 'completed' ? 'font-medium text-emerald-800' : ''}>
                {isAr ? m.labelAr : m.labelEn}
              </span>
            </div>
          ))}
        </div>
      </div>

      {/* 4-Milestone Visual Track (Horizontal Grid on Desktop, Vertical Spine on Mobile) */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 relative">
        {milestones.map((node, idx) => {
          const isFocused = node.id === focusedNode.id;
          const isLast = idx === milestones.length - 1;
          const nextCompletedOrActive =
            !isLast &&
            (milestones[idx + 1].status === 'completed' ||
              milestones[idx + 1].status === 'in_progress');
          const lineDone = node.status === 'completed' && nextCompletedOrActive;

          return (
            <div key={node.id} className="relative flex md:block">
              {/* Desktop Horizontal Connector Segment */}
              {!isLast && (
                <div
                  aria-hidden="true"
                  className={`hidden md:block absolute top-7 h-0.5 start-7 -end-3 pointer-events-none ${
                    lineDone ? 'bg-emerald-700' : 'bg-slate-200'
                  }`}
                />
              )}

              {/* Mobile Vertical Connector Segment */}
              {!isLast && (
                <div
                  aria-hidden="true"
                  className={`md:hidden absolute top-11 bottom-[-12px] start-7 w-0.5 pointer-events-none ${
                    lineDone ? 'bg-emerald-700' : 'bg-slate-200'
                  }`}
                />
              )}

              <button
                type="button"
                onClick={() => setFocusedId(node.id)}
                aria-pressed={isFocused}
                className={`relative z-10 w-full text-start rounded-lg border px-3.5 py-3 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800 ${
                  isFocused
                    ? 'border-slate-900 bg-slate-50/80'
                    : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div
                    className={`w-8 h-8 rounded-full border-2 flex items-center justify-center shrink-0 transition-transform ${nodeCircleClasses(
                      node.status,
                      isFocused
                    )}`}
                  >
                    {renderNodeIcon(node.id, node.status)}
                  </div>

                  <span className="font-mono tabular-nums text-[11px] text-slate-600">
                    {node.index}
                  </span>
                </div>

                <div className="mt-3 space-y-1">
                  <div className="text-sm font-semibold text-slate-900 truncate">
                    {isAr ? node.labelAr : node.labelEn}
                  </div>
                  <div className={`text-xs font-medium ${statusTextColor(node.status)}`}>
                    {isAr ? node.statusTextAr : node.statusTextEn}
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-slate-500 truncate">
                    {node.date || (isAr ? 'بانتظار التاريخ' : 'Date pending')}
                  </div>
                </div>
              </button>
            </div>
          );
        })}
      </div>

      {/* Focused Milestone Detail Strip */}
      <div className="border-t border-slate-200 pt-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="font-mono tabular-nums font-semibold text-slate-700">
              {focusedNode.index}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-slate-800">
              {isAr ? focusedNode.labelAr : focusedNode.labelEn}
            </span>
            <span aria-hidden="true">·</span>
            <span className={`font-medium ${statusTextColor(focusedNode.status)}`}>
              {isAr ? focusedNode.statusTextAr : focusedNode.statusTextEn}
            </span>
            {focusedNode.date && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums text-slate-600">{focusedNode.date}</span>
              </>
            )}
            {focusedNode.decreeRef && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono text-slate-600">{focusedNode.decreeRef}</span>
              </>
            )}
          </div>

          <p className="text-sm font-semibold text-slate-900">
            {isAr ? focusedNode.headlineAr : focusedNode.headlineEn}
          </p>
          <p className="text-xs text-slate-600">
            {isAr ? focusedNode.detailAr : focusedNode.detailEn}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {focusedNode.metaItems.map((meta) => (
            <div
              key={meta.labelEn}
              className="border-s border-slate-200 ps-3 text-xs whitespace-nowrap"
            >
              <div className="text-[11px] text-slate-500">
                {isAr ? meta.labelAr : meta.labelEn}
              </div>
              <div className="font-mono tabular-nums font-semibold text-slate-900">
                {meta.value}
              </div>
            </div>
          ))}

          {focusedNode.suggestedPanel &&
            onJumpToPanel &&
            (!canJumpToPanel || canJumpToPanel(focusedNode.suggestedPanel)) && (
              <button
                type="button"
                onClick={() => onJumpToPanel(focusedNode.suggestedPanel!)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
              >
                <span>
                  {isAr ? focusedNode.suggestedPanelLabelAr : focusedNode.suggestedPanelLabelEn}
                </span>
              </button>
            )}

          {focusedNode.reportForm && onOpenReports && (
            <button
              type="button"
              onClick={() => onOpenReports(student.id, focusedNode.reportForm)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              {focusedNode.reportForm === 'graduation_certificate' ? (
                <Award className="w-3.5 h-3.5 text-emerald-800" />
              ) : (
                <FileCheck2 className="w-3.5 h-3.5 text-emerald-800" />
              )}
              <span>
                {isAr ? focusedNode.reportFormLabelAr : focusedNode.reportFormLabelEn}
              </span>
            </button>
          )}
        </div>
      </div>
    </section>
  );
};
