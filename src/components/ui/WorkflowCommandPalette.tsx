import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Award,
  BookCheck,
  BookOpen,
  CalendarRange,
  ClipboardCheck,
  Coins,
  FileSpreadsheet,
  GitBranch,
  GraduationCap,
  HelpCircle,
  Languages,
  Layers,
  LayoutDashboard,
  Megaphone,
  Receipt,
  Search,
  Settings,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  X,
  AlertTriangle,
  Archive,
} from 'lucide-react';
import { LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  CommandCenterSummaryResponse,
  GradeStatus,
  RoleCode,
  StudentRecord,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import type { PlaybookWorkspaceTarget } from '../governance/LifecycleRolePlaybook';
import type { CommandNavigationOptions } from '../dashboards/RoleDirectorCommandCenter';

export type CommandPaletteWorkspaceTarget =
  | PlaybookWorkspaceTarget
  | 'facultyManagement'
  | 'noticeBoard';

export interface CommandPaletteAction {
  id: string;
  group: 'recommended' | 'navigate' | 'students' | 'utility';
  title: string;
  subtitle: string;
  keywords: string;
  badgeCount?: number;
  icon: React.ComponentType<{ className?: string }>;
  onSelect: () => void;
}

interface WorkflowCommandPaletteProps {
  open: boolean;
  onClose: () => void;
  isAr: boolean;
  activeRole: RoleCode | null;
  students: StudentRecord[];
  summary: CommandCenterSummaryResponse | null;
  canOpenTab: (tab: CommandPaletteWorkspaceTarget) => boolean;
  onNavigate: (tab: CommandPaletteWorkspaceTarget, options?: CommandNavigationOptions) => void;
  onOpenRoleSwitcher: () => void;
  onOpenQuickHelp: () => void;
  onToggleLocale: () => void;
}

export const WorkflowCommandPalette: React.FC<WorkflowCommandPaletteProps> = ({
  open,
  onClose,
  isAr,
  activeRole,
  students,
  summary,
  canOpenTab,
  onNavigate,
  onOpenRoleSwitcher,
  onOpenQuickHelp,
  onToggleLocale,
}) => {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const actions = useMemo<CommandPaletteAction[]>(() => {
    const items: CommandPaletteAction[] = [];
    const go = (tab: CommandPaletteWorkspaceTarget, options?: CommandNavigationOptions) => () => {
      onNavigate(tab, options);
      onClose();
    };

    const gradeCounts = summary?.gradeCounts;
    const pendingApps = summary?.pendingApplicationsCount ?? 0;
    const pendingReqs = summary?.pendingRequestsCount ?? 0;
    const pendingExcuses = summary?.pendingExcusesCount ?? 0;
    const pendingOverrides = summary?.pendingGradeOverridesCount ?? 0;
    const pendingTransfers = summary?.pendingTransfersCount ?? 0;
    const reissuesNeedFinance = summary?.reissues?.needFinanceCount ?? 0;
    const reissuesPaidReady = summary?.reissues?.paidReadyCount ?? 0;
    const dueStudents = summary?.tuitionStats?.pendingStudentsCount ?? 0;

    // Smart direct shortcuts to pending work (appear at top when non-zero)
    if (
      activeRole === RoleCode.FINANCE_OFFICER &&
      canOpenTab('admissionsCoursesFinance')
    ) {
      items.push({
        id: 'fin-catalog',
        group: dueStudents === 0 && reissuesNeedFinance === 0 ? 'recommended' : 'navigate',
        title: isAr ? 'إدارة الرسوم الدراسية ورسوم الخدمات' : 'Tuition & Service Fee Pricing',
        subtitle: isAr
          ? 'جداول البرامج، رسوم الوثائق والخدمات، والطباعة A4'
          : 'Program schedules, document/service fees & A4 tariff print',
        keywords: 'finance tuition fee catalog service pricing رسوم مالية تسعير خدمات وثائق',
        icon: Coins,
        onSelect: go('admissionsCoursesFinance', {
          admissionsSubTab: 'finance',
          financeSectionTab: 'catalog',
        }),
      });
      items.push({
        id: 'fin-impose',
        group: dueStudents > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'فرض الرسوم وأرصدة الطلبة والحجز المالي' : 'Impose Fees, Balances & Holds',
        subtitle: isAr
          ? 'فرض رسوم فردية أو جماعية، تسجيل السداد، وإدارة الحجز'
          : 'Single/batch fee imposition, receipts & financial holds',
        keywords: 'impose fee balance hold payment receipt فرض رسوم سداد إيصال حجز مالي ذمم',
        badgeCount: dueStudents > 0 ? dueStudents : undefined,
        icon: Receipt,
        onSelect: go('admissionsCoursesFinance', {
          admissionsSubTab: 'finance',
          financeSectionTab: 'impose',
        }),
      });
      items.push({
        id: 'fin-journal',
        group: 'navigate',
        title: isAr ? 'دفتر القيود المالية وسجل التدقيق' : 'Financial Ledger Journal & Audit',
        subtitle: isAr
          ? 'القيود المدينة والدائنة، الإعفاءات، وعكس القيود'
          : 'Debit/credit entries, waivers, reversals & audit history',
        keywords: 'ledger journal audit waiver reversal دفتر القيود تدقيق إعفاء',
        icon: FileSpreadsheet,
        onSelect: go('admissionsCoursesFinance', {
          admissionsSubTab: 'finance',
          financeSectionTab: 'journal',
        }),
      });
    }

    if (canOpenTab('gradeConsole')) {
      const pendingGradeAction =
        activeRole === RoleCode.HEAD_OF_DEPARTMENT
          ? (gradeCounts?.submitted ?? 0) + pendingOverrides
          : activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR
            ? gradeCounts?.deptApproved ?? 0
            : activeRole === RoleCode.GRADE_REVIEW_COMMITTEE
              ? gradeCounts?.underReview ?? 0
              : activeRole === RoleCode.COURSE_INSTRUCTOR
                ? gradeCounts?.draft ?? 0
                : 0;

      const filterStatus =
        activeRole === RoleCode.HEAD_OF_DEPARTMENT
          ? GradeStatus.SUBMITTED_BY_INSTRUCTOR
          : activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR
            ? GradeStatus.APPROVED_BY_DEPT
            : activeRole === RoleCode.GRADE_REVIEW_COMMITTEE
              ? GradeStatus.UNDER_OBJECTIVE_REVIEW
              : activeRole === RoleCode.COURSE_INSTRUCTOR
                ? GradeStatus.DRAFT
                : undefined;

      items.push({
        id: 'nav-grades',
        group: pendingGradeAction > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'منصة اعتماد الدرجات والنتائج' : 'Grade Approval Console',
        subtitle: isAr
          ? pendingGradeAction > 0
            ? `${formatNumberEn(pendingGradeAction)} سجل بانتظار إجراءك المباشر`
            : 'رصد واعتماد وقفل الدرجات والمراجعات الموضوعية'
          : pendingGradeAction > 0
            ? `${formatNumberEn(pendingGradeAction)} record(s) awaiting your action`
            : 'Submit, approve, lock & review course grades',
        keywords: 'grades score approve lock appeal درجات نتائج اعتماد قفل تظلم',
        badgeCount: pendingGradeAction > 0 ? pendingGradeAction : undefined,
        icon: BookCheck,
        onSelect: go('gradeConsole', filterStatus ? { gradeStatusFilter: filterStatus } : undefined),
      });
    }

    if (canOpenTab('departmentGovernance')) {
      const totalDept = pendingReqs + pendingExcuses + pendingOverrides;
      items.push({
        id: 'nav-dept-gov',
        group: totalDept > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'لوحة حوكمة القسم العلمي' : 'Department Governance Dashboard',
        subtitle: isAr
          ? 'الطلبات، أعذار الغياب، الإشراف، والمناقشات'
          : 'Petitions, excuses, supervision & defense routing',
        keywords: 'department hod governance petitions excuses قسم رئيس القسم طلبات أعذار',
        badgeCount: totalDept > 0 ? totalDept : undefined,
        icon: Layers,
        onSelect: go('departmentGovernance'),
      });
    }

    if (canOpenTab('admissionsCoursesFinance') && activeRole !== RoleCode.FINANCE_OFFICER) {
      items.push({
        id: 'nav-admissions-queue',
        group: pendingApps > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'بوابة طلبات القبول العام' : 'Portal Admissions Queue',
        subtitle: isAr ? 'فرز المتقدمين والقبول المبدئي وتقييد الطلبة' : 'Review applicants & grant admission',
        keywords: 'admissions applicants portal queue قبول طلبات متقدمين قيد',
        badgeCount: pendingApps > 0 ? pendingApps : undefined,
        icon: UserPlus,
        onSelect: go('admissionsCoursesFinance', {
          admissionsSubTab: 'admissions',
          admissionsMode: 'portalQueue',
        }),
      });
      items.push({
        id: 'nav-courses-catalog',
        group: 'navigate',
        title: isAr ? 'دليل المقررات والخطط الدراسية' : 'Course Catalog & Study Plans',
        subtitle: isAr ? 'إدارة المقررات، المتطلبات السابقة، والأرشفة' : 'Courses, prerequisites & archiving',
        keywords: 'courses catalog study plan curriculum مقررات خطة دراسية متطلبات أرشيف',
        icon: BookOpen,
        onSelect: go('admissionsCoursesFinance', { admissionsSubTab: 'courses' }),
      });
      items.push({
        id: 'nav-equivalency',
        group: pendingTransfers > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'معادلة المقررات المنقولة' : 'Credit Transfer Equivalency',
        subtitle: isAr ? 'تقييم واعتماد المقررات المعادلة (المادة 17)' : 'Evaluate transfer credits (Art. 17)',
        keywords: 'transfer equivalency credits معادلة مقررات منقولة',
        badgeCount: pendingTransfers > 0 ? pendingTransfers : undefined,
        icon: Layers,
        onSelect: go('admissionsCoursesFinance', { admissionsSubTab: 'equivalency' }),
      });
      items.push({
        id: 'nav-attendance',
        group: 'navigate',
        title: isAr ? 'الحضور الذكي وضوابط الغياب (25%)' : 'Smart Attendance & Absence Rules',
        subtitle: isAr ? 'جلسات QR وأعذار الغياب والحرمان التلقائي' : 'QR sessions, excuses & 25% barring',
        keywords: 'attendance qr excuse absence حضور غياب عذر حرمان',
        icon: ClipboardCheck,
        onSelect: go('admissionsCoursesFinance', { admissionsSubTab: 'attendance' }),
      });
    }

    if (canOpenTab('officialReports')) {
      items.push({
        id: 'nav-reports',
        group: reissuesPaidReady > 0 ? 'recommended' : 'navigate',
        title: isAr ? 'التقارير والإفادات الرسمية (QR)' : 'Official Reports & QR Certificates',
        subtitle: isAr
          ? 'كشف الدرجات، إفادات القيد والتخرج، التحقق الإلكتروني'
          : 'Transcripts, attestations, reissues & QR verification',
        keywords: 'reports certificates transcript qr pdf تقارير إفادات شهادة كشف درجات طباعة',
        badgeCount: reissuesPaidReady > 0 ? reissuesPaidReady : undefined,
        icon: FileSpreadsheet,
        onSelect: go('officialReports'),
      });
    }

    if (canOpenTab('overview')) {
      items.push({
        id: 'nav-overview',
        group: 'navigate',
        title: isAr ? 'لوحة القيادة الرئيسية' : 'Overview Command Center',
        subtitle: isAr ? 'الملخص التنفيذي، سجل الطلبة، والمهام الحية' : 'KPIs, student registry & live queues',
        keywords: 'overview home dashboard الرئيسية لوحة القيادة',
        icon: LayoutDashboard,
        onSelect: go('overview'),
      });
    }

    if (canOpenTab('lifecycleResearch')) {
      items.push({
        id: 'nav-lifecycle',
        group: 'navigate',
        title: isAr ? 'المسار البحثي والرسائل والمناقشات' : 'Lifecycle, Theses & Defenses',
        subtitle: isAr ? 'الإشراف، الشامل، الاستلال، ولجان المناقشة' : 'Supervision, comps, plagiarism & viva',
        keywords: 'thesis defense viva supervision comprehensive رسالة مناقشة إشراف شامل بحث',
        icon: GitBranch,
        onSelect: go('lifecycleResearch'),
      });
    }

    if (canOpenTab('facultyPortal')) {
      items.push({
        id: 'nav-faculty-portal',
        group: 'navigate',
        title: isAr ? 'بوابة عضو هيئة التدريس' : 'Faculty Teaching Portal',
        subtitle: isAr ? 'المقررات المسندة، الرصد، وجلسات الحضور' : 'Assigned courses, grades & QR attendance',
        keywords: 'faculty instructor teaching courses تدريس أستاذ مقررات',
        icon: GraduationCap,
        onSelect: go('facultyPortal'),
      });
    }

    if (canOpenTab('studentPortal')) {
      items.push({
        id: 'nav-student-portal',
        group: 'navigate',
        title: isAr ? 'ملف الطالب والخدمات الذاتية' : 'Student Portal & Dossier',
        subtitle: isAr ? 'التسجيل، كشف الدرجات، الحضور، والطلبات' : 'Registration, transcript, attendance & requests',
        keywords: 'student portal profile dossier طالب ملف تسجيل',
        icon: Users,
        onSelect: go('studentPortal'),
      });
    }

    if (canOpenTab('warningsEngine')) {
      items.push({
        id: 'nav-warnings',
        group: 'navigate',
        title: isAr ? 'الإنذارات والنصح والإرشاد للطلبة المتعثرين' : 'Warnings & Struggling-Student Advising',
        subtitle: isAr ? 'رصد المخاطر وتقديم خطط النصح والتوجيه الأكاديمي' : 'Risk alerts, tailored advising plans & follow-up logs',
        keywords: 'warnings alerts risk advising struggling counseling guidance إنذارات تنبيه مخاطر فصل نصح متعثرين إرشاد توجيه',
        icon: AlertTriangle,
        onSelect: go('warningsEngine'),
      });
    }

    if (canOpenTab('academicCalendar')) {
      items.push({
        id: 'nav-calendar',
        group: 'navigate',
        title: isAr ? 'التقويم الأكاديمي والفصول الدراسية' : 'Academic Calendar & Terms',
        subtitle: isAr ? 'نوافذ التسجيل والإضافة والحذف والامتحانات' : 'Term windows, add/drop & exams',
        keywords: 'calendar term semester تقويم فصل دراسي',
        icon: CalendarRange,
        onSelect: go('academicCalendar'),
      });
    }

    if (canOpenTab('graduateArchive')) {
      items.push({
        id: 'nav-archive',
        group: 'navigate',
        title: isAr ? 'أرشيف الخريجين الموثق (SHA-256)' : 'Sealed Graduate Archive',
        subtitle: isAr ? 'حفظ واسترجاع ملفات الخريجين الدائمة' : 'Permanent hashed graduate dossiers',
        keywords: 'archive graduate أرشيف خريجين',
        icon: Archive,
        onSelect: go('graduateArchive'),
      });
    }

    if (canOpenTab('facultyManagement')) {
      items.push({
        id: 'nav-fac-mgmt',
        group: 'navigate',
        title: isAr ? 'إدارة أعضاء هيئة التدريس' : 'Faculty Members Management',
        subtitle: isAr ? 'التكليفات، الأنصبة التدريسية، والمهام الإدارية' : 'Directory, workload caps & duties',
        keywords: 'faculty members professors إدارة أساتذة هيئة تدريس',
        icon: Award,
        onSelect: go('facultyManagement'),
      });
    }

    if (canOpenTab('qaCenter')) {
      items.push({
        id: 'nav-qa',
        group: 'navigate',
        title: isAr ? 'مركز ضمان الجودة والاعتماد (NCQAAA)' : 'QA & Accreditation Center',
        subtitle: isAr ? 'ملفات الأدلة والاستبيانات وتقارير المعايير' : 'Evidence, surveys & standards reports',
        keywords: 'qa quality accreditation جودة اعتماد استبيانات',
        icon: ClipboardCheck,
        onSelect: go('qaCenter'),
      });
    }

    if (canOpenTab('governanceAudit')) {
      items.push({
        id: 'nav-audit',
        group: 'navigate',
        title: isAr ? 'الحوكمة وسجل التدقيق غير القابل للتعديل' : 'Governance & Immutable Audit Log',
        subtitle: isAr ? 'مراجعة العمليات الحساسة ومصفوفة الصلاحيات' : 'Audit trail & compliance checks',
        keywords: 'audit log governance security تدقيق حوكمة صلاحيات',
        icon: ShieldCheck,
        onSelect: go('governanceAudit'),
      });
    }

    if (canOpenTab('systemAdmin')) {
      items.push({
        id: 'nav-sysadmin',
        group: 'navigate',
        title: isAr ? 'إدارة النظام والإعدادات والنسخ الاحتياطي' : 'System Admin & Backups',
        subtitle: isAr ? 'المستخدمون، الأدوار، المعايير، الهوية البصرية، واستيراد Excel' : 'Users, roles, rules, branding & Excel import',
        keywords: 'admin settings backup import excel identity نظام إعدادات نسخ احتياطي استيراد هوية',
        icon: Settings,
        onSelect: go('systemAdmin'),
      });
    }

    if (canOpenTab('noticeBoard')) {
      items.push({
        id: 'nav-notices',
        group: 'navigate',
        title: isAr ? 'لوحة الإعلانات والتعميمات الرسمية' : 'Notice Board & Circulars',
        subtitle: isAr ? 'الإعلانات الموجهة والإقرارات' : 'Official circulars & acknowledgements',
        keywords: 'announcements notices circulars إعلانات تعميمات',
        icon: Megaphone,
        onSelect: go('noticeBoard'),
      });
    }

    // Student quick jumps (only when searching or capped list)
    for (const stu of students.slice(0, 60)) {
      const stageLabel = isAr
        ? LIFECYCLE_LABELS[stu.currentState]?.ar || stu.currentState
        : LIFECYCLE_LABELS[stu.currentState]?.en || stu.currentState;
      items.push({
        id: `stu-${stu.id}`,
        group: 'students',
        title: `${isAr ? stu.fullNameAr : stu.fullNameEn} · ${stu.registrationNo}`,
        subtitle: `${isAr ? stu.programNameAr : stu.programNameEn} — ${stageLabel}`,
        keywords: `${stu.fullNameAr} ${stu.fullNameEn} ${stu.registrationNo} ${stu.programNameAr} ${stu.programNameEn}`.toLowerCase(),
        icon: GraduationCap,
        onSelect: () => {
          if (canOpenTab('studentPortal')) {
            onNavigate('studentPortal', { studentId: stu.id, studentPortalTab: 'lifecycle' });
          } else if (canOpenTab('lifecycleResearch')) {
            onNavigate('lifecycleResearch', { studentId: stu.id });
          }
          onClose();
        },
      });
    }

    // Utility commands
    items.push(
      {
        id: 'util-switch-role',
        group: 'utility',
        title: isAr ? 'تبديل الدور / الحساب النشط' : 'Switch Role / Account',
        subtitle: isAr ? 'التنقل بين الأدوار المصرح بها' : 'Change your active authorized role',
        keywords: 'switch role account تبديل دور حساب',
        icon: UserCheck,
        onSelect: () => {
          onOpenRoleSwitcher();
          onClose();
        },
      },
      {
        id: 'util-lang',
        group: 'utility',
        title: isAr ? 'تغيير اللغة إلى English' : 'Switch Language to العربية',
        subtitle: isAr ? 'تبديل اتجاه وواجهة النظام فوراً' : 'Toggle interface language & RTL/LTR',
        keywords: 'language english arabic لغة عربي انجليزي',
        icon: Languages,
        onSelect: () => {
          onToggleLocale();
          onClose();
        },
      },
      {
        id: 'util-help',
        group: 'utility',
        title: isAr ? 'فتح المساعدة السريعة لهذه الشاشة' : 'Open Contextual Quick Help',
        subtitle: isAr ? 'إرشادات فورية وخطوات العمل المعتمدة' : 'Step-by-step guidance for this page',
        keywords: 'help manual guide مساعدة دليل شرح',
        icon: HelpCircle,
        onSelect: () => {
          onOpenQuickHelp();
          onClose();
        },
      }
    );

    return items;
  }, [
    activeRole,
    canOpenTab,
    isAr,
    onClose,
    onNavigate,
    onOpenQuickHelp,
    onOpenRoleSwitcher,
    onToggleLocale,
    students,
    summary,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Show recommended + first 10 navigate + utility (hide huge student list until typing)
      const rec = actions.filter((a) => a.group === 'recommended');
      const nav = actions.filter((a) => a.group === 'navigate').slice(0, 8);
      const util = actions.filter((a) => a.group === 'utility');
      return [...rec, ...nav, ...util];
    }
    return actions
      .filter(
        (a) =>
          a.title.toLowerCase().includes(q) ||
          a.subtitle.toLowerCase().includes(q) ||
          a.keywords.toLowerCase().includes(q)
      )
      .slice(0, 18);
  }, [actions, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (filtered.length ? (prev + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          filtered.length ? (prev - 1 + filtered.length) % filtered.length : 0
        );
      } else if (e.key === 'Enter') {
        const picked = filtered[activeIndex];
        if (picked) {
          e.preventDefault();
          picked.onSelect();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeIndex, filtered, onClose, open]);

  if (!open) return null;

  const DirArrow = isAr ? ArrowLeft : ArrowRight;
  const groupLabels: Record<CommandPaletteAction['group'], string> = {
    recommended: isAr ? 'الأولوية المقترحة الآن' : 'Priority Actions Now',
    navigate: isAr ? 'الشاشات والمسارات المباشرة' : 'Workspaces & Quick Jumps',
    students: isAr ? 'ملفات الطلبة المطابقة' : 'Matching Students',
    utility: isAr ? 'أدوات سريعة' : 'Quick Utilities',
  };

  let lastGroup: CommandPaletteAction['group'] | null = null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={isAr ? 'البحث السريع وتنفيذ الأوامر' : 'Quick Jump Command Palette'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="no-print fixed inset-0 z-[70] bg-slate-900/50 backdrop-blur-[2px] flex items-start justify-center pt-[8vh] sm:pt-[12vh] px-3 sm:px-4"
    >
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden flex flex-col max-h-[76dvh]"
      >
        <div className="flex items-center gap-2.5 border-b border-slate-200 px-4 py-3">
          <Search className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isAr
                ? 'انتقل إلى أي شاشة، إجراء مالي/أكاديمي، أو ابحث باسم طالب أو رقم قيد...'
                : 'Jump to any screen, finance/academic action, or search student name / ID...'
            }
            className="flex-1 bg-transparent text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div ref={listRef} className="overflow-y-auto p-2 space-y-1 flex-1">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              {isAr
                ? 'لا توجد نتائج مطابقة لعبارة البحث.'
                : 'No matching actions or students found.'}
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const isSelected = idx === activeIndex;
              const showHeader = item.group !== lastGroup;
              lastGroup = item.group;
              return (
                <React.Fragment key={item.id}>
                  {showHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold text-slate-500 uppercase tracking-wide">
                      {groupLabels[item.group]}
                    </div>
                  )}
                  <button
                    type="button"
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={item.onSelect}
                    className={`w-full flex items-center gap-3 rounded-lg px-3 py-2 text-start transition-colors ${
                      isSelected ? 'bg-emerald-50 text-emerald-950' : 'text-slate-800 hover:bg-slate-50'
                    }`}
                  >
                    <div
                      className={`w-8 h-8 rounded-md border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'border-emerald-300 bg-white text-emerald-800'
                          : 'border-slate-200 bg-slate-50 text-slate-600'
                      }`}
                    >
                      <Icon className="w-4 h-4" aria-hidden="true" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold truncate">{item.title}</div>
                      <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                    </div>
                    {typeof item.badgeCount === 'number' && item.badgeCount > 0 && (
                      <span className="font-mono tabular-nums text-[11px] font-bold text-amber-800 bg-amber-100 rounded px-1.5 py-0.5 shrink-0">
                        {formatNumberEn(item.badgeCount)}
                      </span>
                    )}
                    <DirArrow
                      className={`w-3.5 h-3.5 shrink-0 transition-opacity ${
                        isSelected ? 'opacity-100 text-emerald-800' : 'opacity-0'
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-4 py-2 flex items-center justify-between text-[10px] text-slate-500">
          <span>
            {isAr
              ? 'استخدم الأسهم ↑↓ للتنقل و Enter للفتح الفوري'
              : 'Use ↑↓ arrows to navigate and Enter to open'}
          </span>
          <span className="font-mono">ESC</span>
        </div>
      </div>
    </div>
  );
};
