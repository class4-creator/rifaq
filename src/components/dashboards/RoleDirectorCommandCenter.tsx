import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Clock,
  GitBranch,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { LIFECYCLE_LABELS, ROLE_LABELS } from '../../i18n/translations';
import {
  CommandCenterSummaryResponse,
  GradeStatus,
  RoleCode,
  StudentLifecycleState,
  StudentRecord,
} from '../../types/sis';
import { formatDateEn, formatNumberEn } from '../../utils/numbers';
import { getEffectiveRoleCode, isActiveRoleExpired, isReadOnlyActor } from '../../utils/rbac';
import { LifecycleRolePlaybook, PlaybookWorkspaceTarget } from '../governance/LifecycleRolePlaybook';

export type CommandNavigationOptions = {
  admissionsSubTab?: 'admissions' | 'programs' | 'courses' | 'equivalency' | 'attendance' | 'finance';
  admissionsMode?: 'portalQueue' | 'directAdmit';
  financeSectionTab?: 'catalog' | 'impose' | 'journal';
  studentPortalTab?: 'lifecycle' | 'academics' | 'attendance' | 'requests' | 'inbox';
  studentPortalSection?: 'courseRegistration';
  facultySubTab?: 'courses' | 'grades' | 'attendance' | 'history';
  facultyCourseId?: string;
  gradeStatusFilter?: string;
  studentId?: string;
};

interface RoleDirectorCommandCenterProps {
  students: StudentRecord[];
  refreshNonce: number;
  externalSummary?: CommandCenterSummaryResponse | null;
  externalLoading?: boolean;
  canOpenTab: (tab: PlaybookWorkspaceTarget) => boolean;
  onNavigate: (tab: PlaybookWorkspaceTarget, options?: CommandNavigationOptions) => void;
}

interface ActionLaneItem {
  id: string;
  labelAr: string;
  labelEn: string;
  countText: string;
  detailAr: string;
  detailEn: string;
  tone?: 'default' | 'emerald' | 'amber' | 'red';
  actionLabelAr?: string;
  actionLabelEn?: string;
  onAction?: () => void;
}

interface SpotlightRecordItem {
  id: string;
  title: string;
  subtitle: string;
  statusText: string;
  tone?: 'default' | 'emerald' | 'amber' | 'red';
  actionLabelAr: string;
  actionLabelEn: string;
  onAction: () => void;
}

export const RoleDirectorCommandCenter: React.FC<RoleDirectorCommandCenterProps> = ({
  students,
  refreshNonce,
  externalSummary,
  externalLoading,
  canOpenTab,
  onNavigate,
}) => {
  const { actor, locale, token, apiFetch, publicData } = useAuth();
  const isAr = locale === 'ar-LY';

  const effectiveRole = useMemo(
    () => (getEffectiveRoleCode(actor) as RoleCode) || RoleCode.GRADUATE_STUDENT,
    [actor]
  );

  const [playbookOpen, setPlaybookOpen] = useState(false);
  const [internalLoadingQueues, setInternalLoadingQueues] = useState(false);
  const [internalSummary, setInternalSummary] = useState<CommandCenterSummaryResponse | null>(null);

  const useExternal = externalSummary !== undefined;
  const summary = useExternal ? externalSummary : internalSummary;
  const loadingQueues = useExternal ? Boolean(externalLoading) : internalLoadingQueues;

  useEffect(() => {
    if (!playbookOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPlaybookOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [playbookOpen]);

  const loadRoleQueues = useCallback(async () => {
    if (useExternal || !actor || isActiveRoleExpired(actor)) return;
    setInternalLoadingQueues(true);
    try {
      const res = await apiFetch<CommandCenterSummaryResponse>(
        '/api/v1/grad-studies/command-center/summary'
      );
      if (res.ok && res.data) {
        setInternalSummary(res.data);
      }
    } finally {
      setInternalLoadingQueues(false);
    }
  }, [actor, apiFetch, useExternal]);

  useEffect(() => {
    if (useExternal) return;
    void loadRoleQueues();
  }, [loadRoleQueues, refreshNonce, useExternal]);

  useEffect(() => {
    if (useExternal || !actor || !token || isActiveRoleExpired(actor)) return;
    const controller = new AbortController();
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;

    const scheduleRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void loadRoleQueues();
      }, 300);
    };

    const connectStream = async () => {
      try {
        const res = await fetch('/api/v1/grad-studies/events/stream', {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!res.ok || !res.body) return;
        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() ?? '';
          for (const frame of frames) {
            if (frame.includes('event: workflow_update')) {
              scheduleRefresh();
            }
          }
        }
      } catch {
        // Silent fallback: manual & refreshNonce polling remain active
      }
    };

    void connectStream();

    return () => {
      controller.abort();
      if (refreshTimer) clearTimeout(refreshTimer);
    };
  }, [actor, loadRoleQueues, token, useExternal]);

  const activeRoleRecord = useMemo(
    () => (actor?.roles ?? []).find((r) => r.roleCode === actor?.activeRole),
    [actor]
  );

  const gradeCounts = summary?.gradeCounts ?? {
    draft: 0,
    submitted: 0,
    deptApproved: 0,
    underReview: 0,
    locked: 0,
    total: 0,
  };
  const pendingApplicationsCount = summary?.pendingApplicationsCount ?? 0;
  const pendingApplicationsSpotlight = summary?.pendingApplicationsSpotlight ?? [];
  const pendingRequestsCount = summary?.pendingRequestsCount ?? 0;
  const pendingRequestsSpotlight = summary?.pendingRequestsSpotlight ?? [];
  const pendingExcusesCount = summary?.pendingExcusesCount ?? 0;
  const pendingExcusesSpotlight = summary?.pendingExcusesSpotlight ?? [];
  const attendanceCoursesCount = summary?.attendanceCoursesCount ?? 0;
  const reissuesNeedFinanceCount = summary?.reissues?.needFinanceCount ?? 0;
  const reissuesPaidReadyCount = summary?.reissues?.paidReadyCount ?? 0;
  const reissuesPaidSpotlight = summary?.reissues?.paidSpotlight ?? [];
  const underReviewSpotlight = summary?.underReviewSpotlight ?? [];
  const tuitionStats = summary?.tuitionStats ?? null;
  const pendingTransfersCount = summary?.pendingTransfersCount ?? 0;
  const archiveCount = summary?.archiveCount ?? 0;
  const postureSummary = summary?.postureSummary ?? null;
  const pendingGradeOverridesCount = summary?.pendingGradeOverridesCount ?? 0;
  const pendingGradeOverridesSpotlight = summary?.pendingGradeOverridesSpotlight ?? [];

  const { lanes, spotlights, sceneSubtitleAr, sceneSubtitleEn } = useMemo<{
    lanes: ActionLaneItem[];
    spotlights: SpotlightRecordItem[];
    sceneSubtitleAr: string;
    sceneSubtitleEn: string;
  }>(() => {
    const heldStudents = students.filter((s) => s.financialHold);
    const graduatedStudents = students.filter(
      (s) => s.currentState === StudentLifecycleState.GRADUATED
    );

    switch (effectiveRole) {
      case RoleCode.SYSTEM_ADMIN:
        return {
          sceneSubtitleAr:
            'مسرحك: تأسيس الكليات والأقسام والبرامج، إدارة المستخدمين والأدوار، وضبط معايير القرار 501 دون تدخل أكاديمي أو مالي.',
          sceneSubtitleEn:
            'Stage Mandate: Configure colleges, departments, programs, users/RBAC & Decree 501 rules with strict SoD separation from grades and finance.',
          lanes: [
            {
              id: 'mfa',
              labelAr: 'تغطية المصادقة الثنائية (MFA)',
              labelEn: 'Privileged MFA Coverage',
              countText: postureSummary
                ? `${formatNumberEn(postureSummary.privilegedMfaUsersCount)}/${formatNumberEn(postureSummary.privilegedUsersCount)}`
                : '—',
              detailAr: 'حسابات الأدوار الحساسة المحمية بالمصادقة الثنائية',
              detailEn: 'Privileged staff protected by MFA',
              tone: 'emerald',
              actionLabelAr: 'لوحة إدارة النظام',
              actionLabelEn: 'System Admin',
              onAction: () => canOpenTab('systemAdmin') && onNavigate('systemAdmin'),
            },
            {
              id: 'roles',
              labelAr: 'الأدوار والصلاحيات والتكليفات',
              labelEn: 'Roles & Expiring Mandates',
              countText: postureSummary ? formatNumberEn(postureSummary.totalRoles) : '13',
              detailAr: postureSummary
                ? `${formatNumberEn(postureSummary.expiringSoonRolesCount)} تنتهي قريباً · ${formatNumberEn(postureSummary.expiredRolesCount)} منتهية`
                : 'إدارة الصلاحيات واللجان المؤقتة',
              detailEn: postureSummary
                ? `${formatNumberEn(postureSummary.expiringSoonRolesCount)} expiring · ${formatNumberEn(postureSummary.expiredRolesCount)} expired`
                : 'Manage scoped roles & committee expiry',
              tone:
                postureSummary && postureSummary.expiredRolesCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'الحوكمة والتدقيق',
              actionLabelEn: 'Governance & Audit',
              onAction: () => canOpenTab('governanceAudit') && onNavigate('governanceAudit'),
            },
            {
              id: 'params',
              labelAr: 'المعايير الديناميكية والهيكلة',
              labelEn: 'Academic Rules & Audit Ledger',
              countText: postureSummary ? formatNumberEn(postureSummary.auditLogsCount) : '—',
              detailAr: `النجاح ${publicData?.academicParams?.minCoursePassGrade ?? 65}% · التخرج ${publicData?.academicParams?.minGraduationGpa ?? 75}% · الاستلال ≤${publicData?.academicParams?.maxPlagiarismPct ?? 20}%`,
              detailEn: `Pass ${publicData?.academicParams?.minCoursePassGrade ?? 65}% · Grad ${publicData?.academicParams?.minGraduationGpa ?? 75}% · Plagiarism ≤${publicData?.academicParams?.maxPlagiarismPct ?? 20}%`,
              actionLabelAr: 'تعديل المعايير',
              actionLabelEn: 'Configure Rules',
              onAction: () => canOpenTab('systemAdmin') && onNavigate('systemAdmin'),
            },
          ],
          spotlights: [],
        };

      case RoleCode.UNIVERSITY_VP_ACADEMIC: {
        const readyToAward = students.filter(
          (s) =>
            s.currentState === StudentLifecycleState.DEFENSE_SCHEDULED ||
            s.currentState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS
        );
        return {
          sceneSubtitleAr:
            'مسرحك: السلطة الحصرية لمنح الدرجة العلمية النهائية (التخرج) وإصدار قرارات الفصل الأكاديمي النهائي ومراقبة الأداء العام للجامعة.',
          sceneSubtitleEn:
            'Stage Mandate: Sovereign authority to execute AWARD_DEGREE graduations, final academic dismissals & inspect university-wide academic analytics.',
          lanes: [
            {
              id: 'award',
              labelAr: 'مرشحون بانتظار قرار منح الدرجة',
              labelEn: 'Candidates Ready for Degree Award',
              countText: formatNumberEn(readyToAward.length),
              detailAr: 'في مرحلة المناقشة أو تعديلات ما بعد المناقشة',
              detailEn: 'In scheduled defense or post-defense minor revisions',
              tone: readyToAward.length > 0 ? 'emerald' : 'default',
              actionLabelAr: 'المسار والمناقشات',
              actionLabelEn: 'Open Lifecycle',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: readyToAward[0]?.id }),
            },
            {
              id: 'graduated',
              labelAr: 'إجمالي المتخرجين المعتمدين',
              labelEn: 'Graduated & Archive Ready',
              countText: formatNumberEn(graduatedStudents.length),
              detailAr: `${formatNumberEn(archiveCount)} مؤرشف بـ SHA-256`,
              detailEn: `${formatNumberEn(archiveCount)} sealed in SHA-256 Archive`,
              actionLabelAr: 'أرشيف المتخرجين',
              actionLabelEn: 'Graduate Archive',
              onAction: () => canOpenTab('graduateArchive') && onNavigate('graduateArchive'),
            },
            {
              id: 'locked',
              labelAr: 'الدرجات المقفلة لائحياً (423)',
              labelEn: 'Locked Grades (HTTP 423)',
              countText: formatNumberEn(gradeCounts.locked),
              detailAr: 'كشوف معتمدة ومقفلة على مستوى الكليات',
              detailEn: 'Certified across colleges for official transcripts',
              actionLabelAr: 'النماذج الرسمية',
              actionLabelEn: 'Official Reports',
              onAction: () => canOpenTab('officialReports') && onNavigate('officialReports'),
            },
          ],
          spotlights: readyToAward.slice(0, 4).map((s) => ({
            id: s.id,
            title: `${isAr ? s.fullNameAr : s.fullNameEn} · ${s.registrationNo}`,
            subtitle: `${isAr ? s.programNameAr : s.programNameEn}`,
            statusText: isAr
              ? LIFECYCLE_LABELS[s.currentState]?.ar || s.currentState
              : LIFECYCLE_LABELS[s.currentState]?.en || s.currentState,
            tone: 'emerald',
            actionLabelAr: 'مراجعة ومنح الدرجة',
            actionLabelEn: 'Review Award',
            onAction: () =>
              onNavigate('lifecycleResearch', { studentId: s.id }),
          })),
        };
      }

      case RoleCode.UNIVERSITY_GRAD_DIRECTOR: {
        const defenseCandidates = students.filter(
          (s) =>
            s.currentState === StudentLifecycleState.ACTIVE_RESEARCH ||
            s.currentState === StudentLifecycleState.DEFENSE_SCHEDULED ||
            s.currentState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS ||
            s.currentState === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS
        );
        return {
          sceneSubtitleAr:
            'مسرحك: قيادة الفصول الدراسية ونوافذ التسجيل، البت في القبول المبدئي من البوابة العامة، تشكيل لجان المناقشة، وفتح التظلمات الموضوعية.',
          sceneSubtitleEn:
            'Stage Mandate: Govern term windows, grant Provisional Admission from portal intake, appoint Defense Committees & open Two-Key Objective Appeals.',
          lanes: [
            {
              id: 'admissions',
              labelAr: 'طلبات القبول العام قيد المراجعة',
              labelEn: 'Portal Admissions Pending',
              countText: formatNumberEn(pendingApplicationsCount),
              detailAr: 'طلبات مقدمة أو قيد الفرز العلمي',
              detailEn: 'Submitted, screening, or interview queue',
              tone: pendingApplicationsCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'مراجعة القبول',
              actionLabelEn: 'Admissions Queue',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', {
                  admissionsSubTab: 'admissions',
                  admissionsMode: 'portalQueue',
                }),
            },
            {
              id: 'defenses',
              labelAr: 'ملفات البحث وجدولة الفايفا',
              labelEn: 'Research & Defense Scheduling',
              countText: formatNumberEn(defenseCandidates.length),
              detailAr: 'جاهزة لتشكيل اللجان وحجز القاعات',
              detailEn: 'Active research & viva panels',
              tone: 'emerald',
              actionLabelAr: 'المسار والرسائل',
              actionLabelEn: 'Defense Console',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: defenseCandidates[0]?.id }),
            },
            {
              id: 'appeals',
              labelAr: 'الدرجات المقفلة والتظلمات',
              labelEn: 'Locked Grades & Open Appeals',
              countText: formatNumberEn(gradeCounts.locked),
              detailAr: `${formatNumberEn(gradeCounts.underReview)} قيد المراجعة الموضوعية حالياً`,
              detailEn: `${formatNumberEn(gradeCounts.underReview)} currently under review`,
              actionLabelAr: 'منصة الدرجات',
              actionLabelEn: 'Grade Console',
              onAction: () =>
                canOpenTab('gradeConsole') &&
                onNavigate('gradeConsole', { gradeStatusFilter: GradeStatus.LOCKED_BY_COLLEGE }),
            },
          ],
          spotlights: pendingApplicationsSpotlight.map((app) => ({
            id: app.id,
            title: `${isAr ? app.fullNameAr : app.fullNameEn} · ${app.trackingCode}`,
            subtitle: `${isAr ? app.programNameAr : app.programNameEn}`,
            statusText: app.status,
            tone: 'amber',
            actionLabelAr: 'فرز وقبول',
            actionLabelEn: 'Review',
            onAction: () =>
              onNavigate('admissionsCoursesFinance', {
                admissionsSubTab: 'admissions',
                admissionsMode: 'portalQueue',
              }),
          })),
        };
      }

      case RoleCode.COLLEGE_DEAN_GRAD_CHAIR: {
        const proposalOrDefense = students.filter(
          (s) =>
            s.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING ||
            s.currentState === StudentLifecycleState.ACTIVE_RESEARCH
        );
        return {
          sceneSubtitleAr:
            'مسرحك: الموثّق النهائي لدرجات الكلية (القفل القانوني 423)، فاتح باب التظلم الموضوعي (المفتاح 1)، ومعتمد المعادلات والرسائل ولجان الكلية.',
          sceneSubtitleEn:
            'Stage Mandate: Issue Tier-3 HTTP 423 Grade Locks, open Objective Appeals (Key-1), ratify credit transfers, thesis proposals & college defense panels.',
          lanes: [
            {
              id: 'lockQueue',
              labelAr: 'درجات بانتظار قفل العميد (المستوى 3)',
              labelEn: 'Grades Awaiting Tier-3 Lock',
              countText: formatNumberEn(gradeCounts.deptApproved),
              detailAr: 'معتمدة من الأقسام وجاهزة للقفل النهائي 423',
              detailEn: 'Approved by department chairs & ready for 423 lock',
              tone: gradeCounts.deptApproved > 0 ? 'amber' : 'default',
              actionLabelAr: 'قفل الدرجات',
              actionLabelEn: 'Lock Grades',
              onAction: () =>
                canOpenTab('gradeConsole') &&
                onNavigate('gradeConsole', { gradeStatusFilter: GradeStatus.APPROVED_BY_DEPT }),
            },
            {
              id: 'equivalency',
              labelAr: 'طلبات معادلة المقررات المعلقة',
              labelEn: 'Credit Transfers Pending',
              countText: formatNumberEn(pendingTransfersCount),
              detailAr: 'بانتظار الاعتماد الكلي بالكلية',
              detailEn: 'Awaiting college equivalency evaluation',
              actionLabelAr: 'المعادلات',
              actionLabelEn: 'Equivalency',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', { admissionsSubTab: 'equivalency' }),
            },
            {
              id: 'proposals',
              labelAr: 'مقترحات الرسائل والأبحاث بالكلية',
              labelEn: 'College Theses & Committees',
              countText: formatNumberEn(proposalOrDefense.length),
              detailAr: 'تسجيل الرسائل وتشكيل لجان المناقشة',
              detailEn: 'Proposal ratification & defense scheduling',
              tone: 'emerald',
              actionLabelAr: 'متابعة الرسائل',
              actionLabelEn: 'Thesis Lifecycle',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: proposalOrDefense[0]?.id }),
            },
          ],
          spotlights: [],
        };
      }

      case RoleCode.HEAD_OF_DEPARTMENT: {
        const gateStudents = students.filter(
          (s) =>
            s.currentState === StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING ||
            s.currentState === StudentLifecycleState.THESIS_PROPOSAL_PENDING
        );
        return {
          sceneSubtitleAr:
            'مسرحك: قائد القسم العلمي؛ تبني الخطط والجداول والتكليفات، تعتمد الدرجات (المستوى 2)، وتحيل الدكتوراه للشامل وتفصل بالطلبات العلمية.',
          sceneSubtitleEn:
            'Stage Mandate: Lead study plans, clash-free timetables & teaching duties; issue Tier-2 grade approvals, PhD comprehensive routing & petitions.',
          lanes: [
            {
              id: 'deptApprove',
              labelAr: 'اعتماد الدرجات وطلبات التعديل',
              labelEn: 'Grade Approvals & Overrides',
              countText: formatNumberEn(gradeCounts.submitted + pendingGradeOverridesCount),
              detailAr:
                pendingGradeOverridesCount > 0
                  ? `${formatNumberEn(gradeCounts.submitted)} كشف محال · ${formatNumberEn(pendingGradeOverridesCount)} طلب تعديل درجة معتمدة`
                  : 'محالة من أساتذة المقررات وتنتظر توقيعك',
              detailEn:
                pendingGradeOverridesCount > 0
                  ? `${formatNumberEn(gradeCounts.submitted)} submitted · ${formatNumberEn(pendingGradeOverridesCount)} grade override requests`
                  : 'Submitted by instructors for Tier-2 certification',
              tone:
                gradeCounts.submitted + pendingGradeOverridesCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'مراجعة الدرجات',
              actionLabelEn: 'Review Grades',
              onAction: () =>
                canOpenTab('gradeConsole') &&
                onNavigate('gradeConsole', {
                  gradeStatusFilter:
                    pendingGradeOverridesCount > 0 && gradeCounts.submitted === 0
                      ? 'ALL'
                      : GradeStatus.SUBMITTED_BY_INSTRUCTOR,
                }),
            },
            {
              id: 'petitions',
              labelAr: 'طلبات الطلبة وأعذار الغياب المعلقة',
              labelEn: 'Pending E-Requests & Excuses',
              countText: formatNumberEn(pendingRequestsCount + pendingExcusesCount),
              detailAr: `${formatNumberEn(pendingRequestsCount)} طلب قيد · ${formatNumberEn(pendingExcusesCount)} عذر حضور`,
              detailEn: `${formatNumberEn(pendingRequestsCount)} student requests · ${formatNumberEn(pendingExcusesCount)} excuses`,
              tone: pendingRequestsCount + pendingExcusesCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'حوكمة القسم',
              actionLabelEn: 'Dept Governance',
              onAction: () =>
                canOpenTab('departmentGovernance') && onNavigate('departmentGovernance'),
            },
            {
              id: 'gates',
              labelAr: 'بوابة الشامل ومقترحات الرسائل',
              labelEn: 'PhD Comprehensive & Proposals',
              countText: formatNumberEn(gateStudents.length),
              detailAr: 'باحثون جاهزون لإحالة الشامل أو مقترح الرسالة',
              detailEn: 'Candidates at Comprehensive Exam or Proposal gate',
              tone: 'emerald',
              actionLabelAr: 'المسار والرسائل',
              actionLabelEn: 'Lifecycle',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: gateStudents[0]?.id }),
            },
          ],
          spotlights: [
            ...pendingGradeOverridesSpotlight.map((ov) => ({
              id: `ov-${ov.id}`,
              title: `${ov.courseCode} · ${isAr ? ov.studentNameAr : ov.studentNameEn}`,
              subtitle: isAr
                ? `طلب تعديل درجة معتمدة من: ${ov.requestedByNameAr}`
                : `Grade Override Requested by: ${ov.requestedByNameEn}`,
              statusText: isAr ? 'طلب تعديل درجة' : 'Grade Override',
              tone: 'amber' as const,
              actionLabelAr: 'مراجعة الطلب',
              actionLabelEn: 'Review Override',
              onAction: () => canOpenTab('gradeConsole') && onNavigate('gradeConsole'),
            })),
            ...pendingRequestsSpotlight.map((r) => ({
              id: r.id,
              title: `${isAr ? r.studentNameAr : r.studentNameEn} · ${r.registrationNo}`,
              subtitle: r.requestType,
              statusText: isAr ? 'قيد المراجعة' : 'Pending',
              tone: 'amber' as const,
              actionLabelAr: 'عرض الملف والبت',
              actionLabelEn: 'Open Student',
              onAction: () =>
                onNavigate('studentPortal', { studentId: r.studentId, studentPortalTab: 'requests' }),
            })),
          ],
        };
      }

      case RoleCode.GRAD_REGISTRAR: {
        const provisionalAdmits = students.filter(
          (s) => s.currentState === StudentLifecycleState.ADMITTED_PROVISIONAL
        );
        const unarchivedGraduates = Math.max(0, graduatedStudents.length - archiveCount);
        return {
          sceneSubtitleAr:
            'مسرحك: أمين السجل؛ تفعّل القيود الاستدراكية والتخصصية والإضافة والحذف، تختم أرشيف المتخرجين ببصمة SHA-256، وتصدر النماذج الموثقة برمز QR.',
          sceneSubtitleEn:
            'Stage Mandate: Activate remedial/core enrollments & Add/Drop, seal SHA-256 Graduate Archives & issue HMAC-QR official transcripts and reissues.',
          lanes: [
            {
              id: 'intake',
              labelAr: 'قبول مبدئي بانتظار التقييد',
              labelEn: 'Provisional Admits to Enroll',
              countText: formatNumberEn(provisionalAdmits.length),
              detailAr: `${formatNumberEn(pendingApplicationsCount)} طلب قبول عام`,
              detailEn: `${formatNumberEn(pendingApplicationsCount)} online applications`,
              tone: provisionalAdmits.length > 0 ? 'amber' : 'default',
              actionLabelAr: 'بوابة القبول والقيد',
              actionLabelEn: 'Admissions & Registry',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', { admissionsSubTab: 'admissions' }),
            },
            {
              id: 'reissues',
              labelAr: 'إعادة إصدار وثائق مدفوعة وجاهزة',
              labelEn: 'Paid Reissues Ready to Issue',
              countText: formatNumberEn(reissuesPaidReadyCount),
              detailAr: 'استخرجها فوراً برمز QR الرسمي',
              detailEn: 'Confirmed paid by Finance & ready for QR signing',
              tone: reissuesPaidReadyCount > 0 ? 'emerald' : 'default',
              actionLabelAr: 'الوثائق الرسمية',
              actionLabelEn: 'Official Reports',
              onAction: () => canOpenTab('officialReports') && onNavigate('officialReports'),
            },
            {
              id: 'archiveGap',
              labelAr: 'خريجون جاهزون للأرشفة الدائمة',
              labelEn: 'Graduates Pending SHA-256 Archive',
              countText: formatNumberEn(unarchivedGraduates),
              detailAr: `${formatNumberEn(archiveCount)} مؤرشف من أصل ${formatNumberEn(graduatedStudents.length)} متخرج`,
              detailEn: `${formatNumberEn(archiveCount)} of ${formatNumberEn(graduatedStudents.length)} archived`,
              actionLabelAr: 'أرشيف المتخرجين',
              actionLabelEn: 'Graduate Archive',
              onAction: () => canOpenTab('graduateArchive') && onNavigate('graduateArchive'),
            },
          ],
          spotlights: reissuesPaidSpotlight.map((item) => ({
            id: item.id,
            title: `${isAr ? item.studentNameAr : item.studentNameEn} · ${item.registrationNo}`,
            subtitle: `${item.reissueType} · ${formatNumberEn(item.copyCount)} ${isAr ? 'نسخ' : 'copies'}`,
            statusText: isAr ? 'مدفوع وجاهز' : 'Paid · Ready',
            tone: 'emerald',
            actionLabelAr: 'إصدار الوثيقة',
            actionLabelEn: 'Issue QR Doc',
            onAction: () => onNavigate('officialReports', { studentId: item.studentId }),
          })),
        };
      }

      case RoleCode.COURSE_INSTRUCTOR:
        return {
          sceneSubtitleAr:
            'مسرحك: قاعة المحاضرة؛ تفتح جلسات الحضور الذكي (QR و6 أرقام)، تبت في أعذار الغياب لمقرراتك، وترصد درجات المستوى الأول ثم تحيلها للقسم.',
          sceneSubtitleEn:
            'Stage Mandate: Launch rotating QR/6-digit attendance sessions, resolve course absence excuses & enter/submit Tier-1 grades for assigned courses.',
          lanes: [
            {
              id: 'draftGrades',
              labelAr: 'درجات مسودة بانتظار الرصد والإحالة',
              labelEn: 'Draft Grades Awaiting Tier-1 Submit',
              countText: formatNumberEn(gradeCounts.draft),
              detailAr: `${formatNumberEn(gradeCounts.submitted)} محالة للقسم · ${formatNumberEn(gradeCounts.locked)} مقفلة`,
              detailEn: `${formatNumberEn(gradeCounts.submitted)} submitted · ${formatNumberEn(gradeCounts.locked)} locked`,
              tone: gradeCounts.draft > 0 ? 'amber' : 'emerald',
              actionLabelAr: 'رصد الدرجات (البوابة)',
              actionLabelEn: 'Input Grades',
              onAction: () => {
                if (canOpenTab('facultyPortal')) {
                  onNavigate('facultyPortal', { facultySubTab: 'grades' });
                } else if (canOpenTab('gradeConsole')) {
                  onNavigate('gradeConsole', { gradeStatusFilter: GradeStatus.DRAFT });
                }
              },
            },
            {
              id: 'excuses',
              labelAr: 'أعذار حضور معلقة بمقرراتك',
              labelEn: 'Pending Course Excuses',
              countText: formatNumberEn(pendingExcusesCount),
              detailAr: `${formatNumberEn(attendanceCoursesCount)} مقررات حضور ذكي مسندة إليك`,
              detailEn: `${formatNumberEn(attendanceCoursesCount)} attendance courses assigned`,
              tone: pendingExcusesCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'إدارة الحضور (البوابة)',
              actionLabelEn: 'Manage Attendance',
              onAction: () => {
                if (canOpenTab('facultyPortal')) {
                  onNavigate('facultyPortal', { facultySubTab: 'attendance' });
                } else if (canOpenTab('admissionsCoursesFinance')) {
                  onNavigate('admissionsCoursesFinance', { admissionsSubTab: 'attendance' });
                }
              },
            },
            {
              id: 'rosters',
              labelAr: 'بوابة المقررات المسندة وكشوف النتائج',
              labelEn: 'Assigned Courses & Rosters',
              countText: formatNumberEn(gradeCounts.total),
              detailAr: 'استعراض كافة المقررات والجدول الأسبوعي من بوابة التدريس',
              detailEn: 'Open Faculty Portal for courses, grades & attendance',
              actionLabelAr: 'بوابة عضو التدريس',
              actionLabelEn: 'Faculty Portal',
              onAction: () => {
                if (canOpenTab('facultyPortal')) {
                  onNavigate('facultyPortal', { facultySubTab: 'courses' });
                } else if (canOpenTab('officialReports')) {
                  onNavigate('officialReports');
                }
              },
            },
          ],
          spotlights: pendingExcusesSpotlight.map((ex) => ({
            id: ex.id,
            title: `${isAr ? ex.studentNameAr : ex.studentNameEn}`,
            subtitle: ex.courseCode,
            statusText: isAr ? 'عذر بانتظار البت' : 'Pending Excuse',
            tone: 'amber',
            actionLabelAr: 'مراجعة العذر',
            actionLabelEn: 'Review Excuse',
            onAction: () => {
              if (canOpenTab('facultyPortal')) {
                onNavigate('facultyPortal', { facultySubTab: 'attendance' });
              } else {
                onNavigate('admissionsCoursesFinance', { admissionsSubTab: 'attendance' });
              }
            },
          })),
        };

      case RoleCode.GRADE_REVIEW_COMMITTEE: {
        return {
          sceneSubtitleAr:
            'مسرحك: المفتاح الثاني للعدالة الموضوعية؛ تراجع الدرجات المقفلة التي فُتح لها تظلم موضوعي وتبت فيها وتعيد قفلها قبل انتهاء مدة تكليف اللجنة.',
          sceneSubtitleEn:
            'Stage Mandate: Key-2 Objective Appeal Jury; inspect grades placed UNDER_OBJECTIVE_REVIEW, record committee score verdict & re-lock before mandate expiry.',
          lanes: [
            {
              id: 'appeals',
              labelAr: 'تظلمات موضوعية مفتوحة للبت',
              labelEn: 'Open Objective Reviews',
              countText: formatNumberEn(gradeCounts.underReview),
              detailAr: 'سجلات في حالة UNDER_OBJECTIVE_REVIEW تنتظر قراركم',
              detailEn: 'Records in UNDER_OBJECTIVE_REVIEW awaiting verdict',
              tone: gradeCounts.underReview > 0 ? 'amber' : 'emerald',
              actionLabelAr: 'فتح منصة المراجعة',
              actionLabelEn: 'Resolve Appeals',
              onAction: () =>
                canOpenTab('gradeConsole') &&
                onNavigate('gradeConsole', {
                  gradeStatusFilter: GradeStatus.UNDER_OBJECTIVE_REVIEW,
                }),
            },
            {
              id: 'mandate',
              labelAr: 'صلاحية تكليف اللجنة المؤقتة',
              labelEn: 'Committee Mandate Expiry',
              countText: activeRoleRecord?.expiresAt
                ? formatDateEn(activeRoleRecord.expiresAt, isAr)
                : isAr
                  ? 'مفتوح'
                  : 'Active',
              detailAr: 'فصل ثنائي: اللجنة لا تفتح التظلم بنفسها (يفتحه العميد/المدير)',
              detailEn: 'Two-Key SoD: Appeals are opened externally by Dean/Director',
            },
          ],
          spotlights: underReviewSpotlight.map((g) => ({
            id: g.gradeId,
            title: `${isAr ? g.studentNameAr : g.studentNameEn} · ${g.courseCode}`,
            subtitle: `${isAr ? g.courseTitleAr : g.courseTitleEn} · ${g.termCode}`,
            statusText: `${isAr ? 'الدرجة الحالية' : 'Score'}: ${g.totalScore ?? '—'}`,
            tone: 'amber',
            actionLabelAr: 'البت في التظلم',
            actionLabelEn: 'Commit Verdict',
            onAction: () =>
              onNavigate('gradeConsole', {
                gradeStatusFilter: GradeStatus.UNDER_OBJECTIVE_REVIEW,
              }),
          })),
        };
      }

      case RoleCode.ACADEMIC_SUPERVISOR: {
        const activeResearchList = students.filter((s) =>
          [
            StudentLifecycleState.THESIS_PROPOSAL_PENDING,
            StudentLifecycleState.ACTIVE_RESEARCH,
            StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
            StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
          ].includes(s.currentState)
        );
        return {
          sceneSubtitleAr:
            'مسرحك: الإشراف العلمي على الباحثين المسندين؛ توثق جلسات الإرشاد، ترفع التقارير الدورية، وتفحص نسبة الاستلال (≤ 20%) حتى التجهيز للمناقشة.',
          sceneSubtitleEn:
            'Stage Mandate: Mentor assigned theses; log advising sessions, submit periodic progress reports & run plagiarism gates (≤20%) up to defense readiness.',
          lanes: [
            {
              id: 'theses',
              labelAr: 'الرسائل العلمية المسندة إليك',
              labelEn: 'Assigned Thesis Candidates',
              countText: formatNumberEn(activeResearchList.length),
              detailAr: 'ملفات نشطة في نطاق THESIS المخصص لك',
              detailEn: 'Researchers actively isolated under your THESIS scope',
              tone: activeResearchList.length > 0 ? 'emerald' : 'default',
              actionLabelAr: 'لوحة الإشراف والرسائل',
              actionLabelEn: 'Thesis Workspace',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: activeResearchList[0]?.id }),
            },
            {
              id: 'revisions',
              labelAr: 'تعديلات طفيفة قيد المتابعة',
              labelEn: 'Minor Revisions Pending',
              countText: formatNumberEn(
                students.filter(
                  (s) => s.currentState === StudentLifecycleState.DEFENSE_MINOR_REVISIONS
                ).length
              ),
              detailAr: 'متابعة التعديلات الطفيفة (أما الجوهرية فللجنة المناقشة)',
              detailEn: 'Verify minor revisions (major revisions belong to Defense Committee)',
              actionLabelAr: 'متابعة التعديلات',
              actionLabelEn: 'Verify Revisions',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: activeResearchList[0]?.id }),
            },
          ],
          spotlights: activeResearchList.slice(0, 5).map((s) => ({
            id: s.id,
            title: `${isAr ? s.fullNameAr : s.fullNameEn} · ${s.registrationNo}`,
            subtitle: `${isAr ? s.programNameAr : s.programNameEn}`,
            statusText: isAr
              ? LIFECYCLE_LABELS[s.currentState]?.ar || s.currentState
              : LIFECYCLE_LABELS[s.currentState]?.en || s.currentState,
            tone: 'emerald',
            actionLabelAr: 'متابعة الرسالة والإرشاد',
            actionLabelEn: 'Open Thesis & Advising',
            onAction: () => onNavigate('lifecycleResearch', { studentId: s.id }),
          })),
        };
      }

      case RoleCode.DEFENSE_COMMITTEE: {
        const scheduledDefenses = students.filter((s) =>
          [
            StudentLifecycleState.DEFENSE_SCHEDULED,
            StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
            StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
          ].includes(s.currentState)
        );
        return {
          sceneSubtitleAr:
            'مسرحك: هيئة التحكيم العلمي المؤقتة؛ تفحص الرسائل المعينة لكم وتثبت الحكم العلمي النهائي ومحضر المناقشة (نموذج 5) قبل انتهاء صلاحية العضوية.',
          sceneSubtitleEn:
            'Stage Mandate: Temporary Defense Jury; review assigned scheduled theses and issue the official Defense Verdict & Form 05 minutes prior to mandate expiry.',
          lanes: [
            {
              id: 'vivaQueue',
              labelAr: 'مناقشات معينة بانتظار الحكم',
              labelEn: 'Assigned Defenses Awaiting Verdict',
              countText: formatNumberEn(scheduledDefenses.length),
              detailAr: 'رسائل في مرحلة المناقشة أو التعديلات المعينة للجنة',
              detailEn: 'Theses in scheduled Viva or committee revision review',
              tone: scheduledDefenses.length > 0 ? 'amber' : 'emerald',
              actionLabelAr: 'منصة قرار المناقشة',
              actionLabelEn: 'Enter Defense Verdict',
              onAction: () =>
                canOpenTab('lifecycleResearch') &&
                onNavigate('lifecycleResearch', { studentId: scheduledDefenses[0]?.id }),
            },
            {
              id: 'expiry',
              labelAr: 'انتهاء صلاحية تكليف اللجنة',
              labelEn: 'Temporary Mandate Expiry',
              countText: activeRoleRecord?.expiresAt
                ? formatDateEn(activeRoleRecord.expiresAt, isAr)
                : isAr
                  ? 'ساري'
                  : 'Active',
              detailAr: 'تُرفض أي محاولة تعديل تلقائياً بـ HTTP 403 فور انتهاء المدة',
              detailEn: 'Automatically locked (HTTP 403) when expiresAt lapses',
            },
          ],
          spotlights: scheduledDefenses.slice(0, 5).map((s) => ({
            id: s.id,
            title: `${isAr ? s.fullNameAr : s.fullNameEn} · ${s.registrationNo}`,
            subtitle: `${isAr ? s.programNameAr : s.programNameEn}`,
            statusText: isAr
              ? LIFECYCLE_LABELS[s.currentState]?.ar || s.currentState
              : LIFECYCLE_LABELS[s.currentState]?.en || s.currentState,
            tone: 'amber',
            actionLabelAr: 'فتح محضر المناقشة',
            actionLabelEn: 'Record Verdict',
            onAction: () => onNavigate('lifecycleResearch', { studentId: s.id }),
          })),
        };
      }

      case RoleCode.FINANCE_OFFICER: {
        return {
          sceneSubtitleAr:
            'مسرحك: حارس الخزينة وبوابة المقاصة؛ تدير لوائح الرسوم وتفرض الاستحقاقات وتوثّق الإيصالات، وتملك حصراً فرض أو رفع الحجز المالي وإجازة طلبات إعادة إصدار الوثائق.',
          sceneSubtitleEn:
            'Stage Mandate: Exclusive authority over statutory fee catalogs, fee imposition, payment receipts, Financial Holds (GPA masking) & document reissue clearance.',
          lanes: [
            {
              id: 'holds',
              labelAr: 'طلبة تحت الحجز المالي',
              labelEn: 'Active Financial Holds',
              countText: formatNumberEn(heldStudents.length),
              detailAr: 'تحجب درجاتهم ومعدلاتهم تلقائياً حتى رفع الحجز',
              detailEn: 'Grades & GPA auto-masked until Finance clears hold',
              tone: heldStudents.length > 0 ? 'red' : 'emerald',
              actionLabelAr: 'إدارة وفرض الرسوم والحجز',
              actionLabelEn: 'Manage & Impose Fees',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', {
                  admissionsSubTab: 'finance',
                  financeSectionTab: 'impose',
                }),
            },
            {
              id: 'tuitionDue',
              labelAr: 'ذمم مالية مستحقة بالنظام',
              labelEn: 'Students With Tuition Balance',
              countText: tuitionStats
                ? formatNumberEn(tuitionStats.pendingStudentsCount)
                : '—',
              detailAr: tuitionStats
                ? `${formatNumberEn(tuitionStats.totalOutstanding)} د.ل رصيد مستحق`
                : 'جاري احتساب أرصدة الرسوم',
              detailEn: tuitionStats
                ? `${formatNumberEn(tuitionStats.totalOutstanding)} LYD outstanding due`
                : 'Loading tuition balances',
              actionLabelAr: 'الذمم وفرض الرسوم',
              actionLabelEn: 'Impose Fees & Balances',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', {
                  admissionsSubTab: 'finance',
                  financeSectionTab: 'impose',
                }),
            },
            {
              id: 'reissueFees',
              labelAr: 'تحديد الرسوم والخدمات وإعادة الإصدار',
              labelEn: 'Fee Pricing & Reissues',
              countText: formatNumberEn(reissuesNeedFinanceCount),
              detailAr: 'لوائح البرامج ورسوم الخدمات وطلبات إعادة الإصدار',
              detailEn: 'Tuition schedules, service fees & reissue clearance',
              tone: reissuesNeedFinanceCount > 0 ? 'amber' : 'default',
              actionLabelAr: 'إدارة الرسوم والخدمات',
              actionLabelEn: 'Manage Fee Catalog',
              onAction: () =>
                canOpenTab('admissionsCoursesFinance') &&
                onNavigate('admissionsCoursesFinance', {
                  admissionsSubTab: 'finance',
                  financeSectionTab: 'catalog',
                }),
            },
          ],
          spotlights: heldStudents.slice(0, 4).map((s) => ({
            id: s.id,
            title: `${isAr ? s.fullNameAr : s.fullNameEn} · ${s.registrationNo}`,
            subtitle: `${isAr ? s.programNameAr : s.programNameEn}`,
            statusText: isAr ? 'حجز مالي نشط' : 'Financial Hold Active',
            tone: 'red',
            actionLabelAr: 'إدارة الوضع المالي',
            actionLabelEn: 'Manage Hold',
            onAction: () =>
              onNavigate('admissionsCoursesFinance', {
                admissionsSubTab: 'finance',
                financeSectionTab: 'impose',
              }),
          })),
        };
      }

      case RoleCode.GRADUATE_STUDENT: {
        const me = students[0];
        return {
          sceneSubtitleAr:
            'مسرحك: بوابتك الشخصية للخطة الدراسية، تسجيل المقررات، تسجيل الحضور الذكي بالرمز ومتابعة نسب الغياب، رفع الطلبات والأعذار، وبطاقة QR.',
          sceneSubtitleEn:
            'Stage Mandate: Self-service academic hub for study plan, course registration, 6-digit QR attendance check-in, digital excuses, e-requests & QR ID.',
          lanes: [
            {
              id: 'stage',
              labelAr: 'حالتك الأكاديمية الحالية',
              labelEn: 'Current Academic Stage',
              countText: me
                ? isAr
                  ? LIFECYCLE_LABELS[me.currentState]?.ar || me.currentState
                  : LIFECYCLE_LABELS[me.currentState]?.en || me.currentState
                : '—',
              detailAr: me?.financialHold
                ? 'حجز مالي نشط (الدرجات محجوبة)'
                : 'سجل مالي سليم',
              detailEn: me?.financialHold
                ? 'Financial Hold Active (GPA Masked)'
                : 'Financial Status Clear',
              tone: me?.financialHold ? 'red' : 'emerald',
              actionLabelAr: 'ملفي ومساري',
              actionLabelEn: 'My Dossier',
              onAction: () => onNavigate('studentPortal', { studentPortalTab: 'lifecycle' }),
            },
            {
              id: 'attendance',
              labelAr: 'الحضور الذكي والأعذار',
              labelEn: 'Smart Attendance & Excuses',
              countText: isAr ? '15% / 25%' : '15% / 25%',
              detailAr: 'تسجيل الحضور بالرمز الرقمي ومتابعة تنبيهات الغياب',
              detailEn: 'Check in with 6-digit code & monitor absence alerts',
              actionLabelAr: 'تسجيل الحضور',
              actionLabelEn: 'Open Attendance',
              onAction: () => onNavigate('studentPortal', { studentPortalTab: 'attendance' }),
            },
            {
              id: 'requests',
              labelAr: 'التسجيل والطلبات الإلكترونية',
              labelEn: 'Registration & E-Requests',
              countText: formatNumberEn(pendingRequestsCount),
              detailAr: 'طلبات قيد قيد الانتظار وإعادة إصدار الوثائق',
              detailEn: 'Pending requests & course self-registration',
              actionLabelAr: 'فتح الطلبات',
              actionLabelEn: 'My Requests',
              onAction: () => onNavigate('studentPortal', { studentPortalTab: 'requests' }),
            },
          ],
          spotlights: [],
        };
      }

      case RoleCode.QUALITY_ASSURANCE_OFFICER:
      default:
        return {
          sceneSubtitleAr:
            'مسرحك: العين الرقابية المستقلة (قراءة فقط 403 على كافة السجلات التشغيلية)؛ تدير ملفات الأدلة والاستبيانات وتصدر تقارير الاعتماد NCQAAA (STD-1..8).',
          sceneSubtitleEn:
            'Stage Mandate: Independent 403 Read-Only Auditor across academic/finance records, empowered exclusively inside QA Evidence, Surveys & NCQAAA packs.',
          lanes: [
            {
              id: 'qaCenter',
              labelAr: 'مركز الاعتماد والجودة (STD-1..8)',
              labelEn: 'NCQAAA Accreditation Workspace',
              countText: '8',
              detailAr: 'معايير الاعتماد، ملفات الأدلة، واستبيانات التغذية الراجعة',
              detailEn: 'Standards evidence packs, surveys & compliance reports',
              tone: 'emerald',
              actionLabelAr: 'مركز ضمان الجودة',
              actionLabelEn: 'Open QA Center',
              onAction: () => canOpenTab('qaCenter') && onNavigate('qaCenter'),
            },
            {
              id: 'audit',
              labelAr: 'سجل التدقيق واختبارات المطابقة',
              labelEn: 'Immutable AuditLog & SoD Suite',
              countText: postureSummary ? formatNumberEn(postureSummary.auditLogsCount) : '—',
              detailAr: `${formatNumberEn(gradeCounts.locked)} درجة مقفلة · 21 اختبار مطابقة`,
              detailEn: `${formatNumberEn(gradeCounts.locked)} locked grades · 21 compliance checks`,
              actionLabelAr: 'الحوكمة والتدقيق',
              actionLabelEn: 'Governance & Audit',
              onAction: () => canOpenTab('governanceAudit') && onNavigate('governanceAudit'),
            },
            {
              id: 'warnings',
              labelAr: 'رقابة الإنذارات والحضور',
              labelEn: 'Warnings & Attendance Oversight',
              countText: formatNumberEn(students.length),
              detailAr: 'متابعة التزام الأقسام بعتبات 15% و25% والإنذارات الأكاديمية',
              detailEn: 'Inspect department adherence to 15%/25% & academic alerts',
              actionLabelAr: 'محرك الإنذارات',
              actionLabelEn: 'Warnings Engine',
              onAction: () => canOpenTab('warningsEngine') && onNavigate('warningsEngine'),
            },
          ],
          spotlights: [],
        };
    }
  }, [
    activeRoleRecord?.expiresAt,
    archiveCount,
    attendanceCoursesCount,
    canOpenTab,
    effectiveRole,
    gradeCounts.deptApproved,
    gradeCounts.draft,
    gradeCounts.locked,
    gradeCounts.submitted,
    gradeCounts.total,
    gradeCounts.underReview,
    isAr,
    onNavigate,
    pendingApplicationsCount,
    pendingApplicationsSpotlight,
    pendingExcusesCount,
    pendingExcusesSpotlight,
    pendingGradeOverridesCount,
    pendingGradeOverridesSpotlight,
    pendingRequestsCount,
    pendingRequestsSpotlight,
    pendingTransfersCount,
    postureSummary,
    publicData?.academicParams?.maxPlagiarismPct,
    publicData?.academicParams?.minCoursePassGrade,
    publicData?.academicParams?.minGraduationGpa,
    reissuesNeedFinanceCount,
    reissuesPaidReadyCount,
    reissuesPaidSpotlight,
    students,
    tuitionStats,
    underReviewSpotlight,
  ]);

  if (!actor) return null;

  const DirectionArrow = isAr ? ArrowLeft : ArrowRight;

  return (
    <>
      <section
        aria-label={isAr ? 'مركز توجيه الدور والمهام الحية' : 'Role Stage Command Center'}
        className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden"
      >
        {/* Role Stage Mandate Header */}
        <div className="border-b border-slate-200 px-4 py-3.5 sm:px-5 sm:py-4 flex flex-wrap items-start justify-between gap-3 sm:gap-4">
          <div className="space-y-1 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-800">
              <span>{isAr ? 'مسرح الدور النشط' : 'Active Role Stage'}</span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="font-semibold text-slate-900">
                {isAr
                  ? actor.activeRoleMeta?.nameAr || ROLE_LABELS[effectiveRole]?.ar || actor.activeRole
                  : actor.activeRoleMeta?.nameEn || ROLE_LABELS[effectiveRole]?.en || actor.activeRole}
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="font-mono text-[11px] text-slate-600">{actor.activeRole}</span>
              {isReadOnlyActor(actor) && (
                <>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <span className="text-amber-800 font-semibold">
                    {isAr ? 'وضع قراءة فقط (403)' : 'Read-Only Mode'}
                  </span>
                </>
              )}
              {activeRoleRecord?.expiresAt && (
                <>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] text-amber-800">
                    <Clock className="w-3 h-3" aria-hidden="true" />
                    <span>
                      {isAr ? 'ينتهي التكليف:' : 'Expires:'}{' '}
                      {formatDateEn(activeRoleRecord.expiresAt, isAr)}
                    </span>
                  </span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr ? sceneSubtitleAr : sceneSubtitleEn}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPlaybookOpen(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <GitBranch className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
              <span>
                {isAr ? 'خريطة الأدوار (أ ← ي)' : 'A–Z Cast Playbook'}
              </span>
            </button>
          </div>
        </div>

        {/* Guided Priority Next-Action Bar */}
        {(() => {
          const redLane = lanes.find((l) => l.tone === 'red' && l.onAction && l.actionLabelAr);
          const amberLane = lanes.find((l) => l.tone === 'amber' && l.onAction && l.actionLabelAr);
          const priorityLane = redLane ?? amberLane;
          if (!priorityLane) {
            return (
              <div className="border-b border-slate-200 bg-emerald-50/50 px-4 sm:px-5 py-2 flex items-center justify-between gap-2 text-[11px] text-emerald-900">
                <span className="font-medium">
                  {isAr
                    ? 'سير العمل منتظم — لا توجد مهام عاجلة معلّقة حالياً.'
                    : 'Workflow clear — no urgent items currently awaiting your action.'}
                </span>
              </div>
            );
          }
          const isRed = priorityLane.tone === 'red';
          return (
            <div
              className={`border-b px-4 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
                isRed
                  ? 'border-red-200 bg-red-50/70 text-red-950'
                  : 'border-amber-200 bg-amber-50/70 text-amber-950'
              }`}
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0">
                <span className="font-semibold">
                  {isAr ? 'أولوية التنفيذ الآن:' : 'Top Priority Next:'}
                </span>
                <span className="truncate">
                  {isAr ? priorityLane.labelAr : priorityLane.labelEn}
                </span>
                <span className="font-mono tabular-nums font-bold">
                  ({priorityLane.countText})
                </span>
              </div>
              <button
                type="button"
                onClick={priorityLane.onAction}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-[11px] font-semibold text-white whitespace-nowrap shrink-0 transition-colors ${
                  isRed
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-amber-700 hover:bg-amber-800'
                }`}
              >
                <span>{isAr ? priorityLane.actionLabelAr : priorityLane.actionLabelEn}</span>
                <DirectionArrow className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              </button>
            </div>
          );
        })()}

        {/* Live Role Action Lanes (Hairline Divided) */}
        <div
          className={`grid grid-cols-1 ${
            lanes.length === 2 ? 'md:grid-cols-2' : 'md:grid-cols-3'
          } divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-slate-200`}
        >
          {lanes.map((lane) => {
            const countColor =
              lane.tone === 'red'
                ? 'text-red-700'
                : lane.tone === 'amber'
                  ? 'text-amber-800'
                  : lane.tone === 'emerald'
                    ? 'text-emerald-800'
                    : 'text-slate-900';
            return (
              <div key={lane.id} className="p-4 flex flex-col justify-between gap-3">
                <div className="space-y-1">
                  <div className="text-xs font-medium text-slate-600">
                    {isAr ? lane.labelAr : lane.labelEn}
                  </div>
                  <div className={`text-2xl font-semibold font-mono tabular-nums ${countColor}`}>
                    {loadingQueues && lane.countText === '—' ? '...' : lane.countText}
                  </div>
                  <div className="text-[11px] text-slate-500 leading-snug">
                    {isAr ? lane.detailAr : lane.detailEn}
                  </div>
                </div>

                {lane.onAction && lane.actionLabelAr && (
                  <div>
                    <button
                      type="button"
                      onClick={lane.onAction}
                      className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-800 hover:text-emerald-950 hover:underline whitespace-nowrap"
                    >
                      <span>{isAr ? lane.actionLabelAr : lane.actionLabelEn}</span>
                      <DirectionArrow className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Immediate Action Spotlight Records (When Specific Queues Require Direct Entry) */}
        {spotlights.length > 0 && (
          <div className="border-t border-slate-200 bg-slate-50/70 px-5 py-3.5 space-y-2.5">
            <div className="text-[11px] font-semibold text-slate-700">
              {isAr
                ? 'عناصر بانتظار تنفيذك المباشر الآن'
                : 'Items Ready for Your Direct Action'}
            </div>
            <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
              {spotlights.map((sp) => (
                <div
                  key={sp.id}
                  className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{sp.title}</div>
                    <div className="text-[11px] text-slate-500 truncate">
                      {sp.subtitle} ·{' '}
                      <span
                        className={
                          sp.tone === 'red'
                            ? 'text-red-700 font-medium'
                            : sp.tone === 'amber'
                              ? 'text-amber-800 font-medium'
                              : sp.tone === 'emerald'
                                ? 'text-emerald-800 font-medium'
                                : 'text-slate-700 font-medium'
                        }
                      >
                        {sp.statusText}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={sp.onAction}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <span>{isAr ? sp.actionLabelAr : sp.actionLabelEn}</span>
                    <DirectionArrow className="w-3 h-3 text-emerald-800 shrink-0" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Accessible Modal Drawer for Universal A-to-Z Role Playbook (Available to ALL 13 Roles) */}
      {playbookOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={
            isAr
              ? 'خريطة تنسيق الأدوار ودورة حياة النظام من الألف إلى الياء'
              : 'A–Z Lifecycle & Role Choreography Playbook'
          }
          onClick={(e) => {
            if (e.target === e.currentTarget) setPlaybookOpen(false);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-6 overflow-y-auto"
        >
          <div className="w-full max-w-6xl rounded-t-2xl sm:rounded-xl border border-slate-200 bg-slate-50 shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-[90vh] flex flex-col pb-safe">
            <div className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3.5 sm:px-5">
              <div className="flex items-center gap-2 min-w-0">
                <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                <span className="text-sm font-semibold text-slate-900 truncate">
                  {isAr
                    ? 'دليل المخرج لتنسيق الأدوار ودورة الحياة (من الألف إلى الياء)'
                    : 'Director’s A–Z Cast & Lifecycle Playbook'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPlaybookOpen(false)}
                aria-label={isAr ? 'إغلاق الدليل' : 'Close playbook'}
                className="rounded-md p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-900 min-w-[38px] min-h-[38px] inline-flex items-center justify-center shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="p-4 sm:p-5 overflow-y-auto flex-1">
              <LifecycleRolePlaybook
                canOpenWorkspace={canOpenTab}
                onOpenWorkspace={(tab) => {
                  setPlaybookOpen(false);
                  onNavigate(tab);
                }}
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
};
