import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  CheckCircle2,
  Clock,
  ExternalLink,
  Eye,
  GitBranch,
  Lock,
  Search,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  LIFECYCLE_LABELS,
  LIFECYCLE_TRANSITION_CATALOG,
  ROLE_LABELS,
} from '../../i18n/translations';
import { RoleCode, ScopeLevel, StudentLifecycleState } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { getEffectiveRoleCode } from '../../utils/rbac';

export type PlaybookWorkspaceTarget =
  | 'overview'
  | 'departmentGovernance'
  | 'admissionsCoursesFinance'
  | 'studentPortal'
  | 'facultyPortal'
  | 'gradeConsole'
  | 'lifecycleResearch'
  | 'warningsEngine'
  | 'academicCalendar'
  | 'officialReports'
  | 'graduateArchive'
  | 'qaCenter'
  | 'governanceAudit'
  | 'systemAdmin';

export interface PlaybookRoleLiveMeta {
  code: string;
  nameAr: string;
  nameEn: string;
  permissionCount: number;
  usersCount: number;
  isReadOnly: boolean;
}

interface LifecycleRolePlaybookProps {
  rolesSummary?: PlaybookRoleLiveMeta[];
  externalRoleFocus?: { role: RoleCode; nonce: number } | null;
  canOpenWorkspace?: (tab: PlaybookWorkspaceTarget) => boolean;
  onOpenWorkspace?: (tab: PlaybookWorkspaceTarget) => void;
}

type ActId = 'act0' | 'act1' | 'act2' | 'act3' | 'act4' | 'act5' | 'act6' | 'act7';
type PillarKey = 'ACADEMIC' | 'COMMITTEES' | 'FINANCE' | 'TECH_OVERSIGHT';

interface ActCastDuty {
  role: RoleCode;
  sceneTitleAr: string;
  sceneTitleEn: string;
  tasksAr: string[];
  tasksEn: string[];
}

interface LifecycleActSpec {
  id: ActId;
  order: number;
  code: string;
  shortAr: string;
  shortEn: string;
  titleAr: string;
  titleEn: string;
  dramaCueAr: string;
  dramaCueEn: string;
  decreeGatesAr: string[];
  decreeGatesEn: string[];
  states: StudentLifecycleState[];
  transitionEvents: string[];
  workspaces: Array<{ tab: PlaybookWorkspaceTarget; labelAr: string; labelEn: string }>;
  cast: ActCastDuty[];
  redLinesAr: string[];
  redLinesEn: string[];
}

interface RoleDossierSpec {
  role: RoleCode;
  pillar: PillarKey;
  scopeLevel: ScopeLevel;
  scopeNoteAr: string;
  scopeNoteEn: string;
  archTypeAr: string;
  archTypeEn: string;
  summaryAr: string;
  summaryEn: string;
  isTemporary?: boolean;
  isReadOnly?: boolean;
  primaryPowersAr: string[];
  primaryPowersEn: string[];
  redLinesAr: string[];
  redLinesEn: string[];
}

const SCOPE_LABELS: Record<ScopeLevel, { ar: string; en: string }> = {
  [ScopeLevel.UNIVERSITY]: { ar: 'نطاق الجامعة', en: 'University-Wide' },
  [ScopeLevel.COLLEGE]: { ar: 'نطاق الكلية', en: 'College-Scoped' },
  [ScopeLevel.DEPARTMENT]: { ar: 'نطاق القسم', en: 'Department-Scoped' },
  [ScopeLevel.COURSE]: { ar: 'نطاق المقرر', en: 'Course-Scoped' },
  [ScopeLevel.THESIS]: { ar: 'نطاق الرسالة', en: 'Thesis-Scoped' },
};

const PILLAR_LABELS: Record<PillarKey, { ar: string; en: string }> = {
  ACADEMIC: { ar: 'السلطة الأكاديمية والإدارية', en: 'Academic & Registry Chain' },
  COMMITTEES: { ar: 'اللجان المستقلة والمؤقتة', en: 'Independent Committees' },
  FINANCE: { ar: 'السلطة المالية المستقلة', en: 'Financial Authority' },
  TECH_OVERSIGHT: { ar: 'التقنية والرقابة والطالب', en: 'Tech Admin, QA & Student' },
};

const LIFECYCLE_ACTS: LifecycleActSpec[] = [
  {
    id: 'act0',
    order: 0,
    code: '00',
    shortAr: 'تهيئة المسرح',
    shortEn: 'Stage Setup',
    titleAr: 'الفصل التمهيدي: تهيئة البنية والهيكلة والصلاحيات',
    titleEn: 'Act 0: Institutional Infrastructure, Parameters & RBAC Governance',
    dramaCueAr:
      'قبل دخول أي طالب أو رصد أي درجة، يبني مدير النظام المسرح الإداري: الكليات والأقسام والبرامج ومعايير اللائحة (501) وحسابات الموظفين والأدوار.',
    dramaCueEn:
      'Before a single applicant arrives, System Admin constructs the stage: colleges, departments, programs, 20 Decree 501 academic rules, staff accounts, MFA, and scoped RBAC.',
    decreeGatesAr: [
      'ضبط 20 معياراً لائحياً ديناميكياً (النجاح 65%، الاستكمال 75%، حد الإعادة 9 وحدات، الاستلال 20%)',
      'تفعيل المصادقة الثنائية (MFA) وإلزاميتها للأدوار الحساسة + سياسة SMTP والهوية البصرية',
      'تفعيل مشغلات SQL لمنع تعديل أو حذف سجل AuditLog وتطبيق التصلب التلقائي لفصل السلطات',
    ],
    decreeGatesEn: [
      '20 dynamic Decree 501 rules (65% pass, 75% graduation/remedial threshold, 9-credit retake cap, 20% plagiarism)',
      'MFA enforcement toggle for privileged roles, SMTP/relay health & dynamic institutional branding',
      'Immutable SQL AuditLog triggers + startup RBAC policy hardening across all roles',
    ],
    states: [],
    transitionEvents: [],
    workspaces: [{ tab: 'systemAdmin', labelAr: 'لوحة إدارة النظام', labelEn: 'System Admin Console' }],
    cast: [
      {
        role: RoleCode.SYSTEM_ADMIN,
        sceneTitleAr: 'مهندس البنية والضوابط التقنية',
        sceneTitleEn: 'Stage Architect & Provisioner',
        tasksAr: [
          'تأسيس الكليات والأقسام العلمية والبرامج الدراسية (ماجستير / دكتوراه) وربط منسقيها',
          'إصدار حسابات المستخدمين وتعيين الأدوار المخصصة والنطاقات وتاريخ الانتهاء expiresAt',
          'تهيئة معايير اللائحة وإعدادات الأمان والمصادقة الثنائية والنسخ الاحتياطي',
        ],
        tasksEn: [
          'Provision Colleges, Departments, Graduate Programs & institutional hierarchy',
          'Create user accounts, assign scoped roles, permission overrides & temporary expiresAt',
          'Configure dynamic academic parameters, MFA policy, SMTP & branding identity',
        ],
      },
    ],
    redLinesAr: [
      'مدير النظام ممنوع بقوة HTTP 403 من رصد الدرجات أو قفلها أو فرض الحجز المالي أو إدارة القبول العام أو إصدار تقارير الجودة.',
    ],
    redLinesEn: [
      'System Admin is blocked (HTTP 403) from entering/locking grades, toggling financial holds, managing public admissions, or issuing QA reports.',
    ],
  },
  {
    id: 'act1',
    order: 1,
    code: '01',
    shortAr: 'القبول والمالية',
    shortEn: 'Admissions & Finance',
    titleAr: 'الفصل الأول: الفصول الدراسية والقبول العام وبوابة الرسوم',
    titleEn: 'Act 1: Academic Calendar, Public Admissions & Financial Clearance',
    dramaCueAr:
      'يُفتح الفصل الدراسي وتُستقبل طلبات الالتحاق عبر البوابة العامة؛ يدقق المسجل والمدير الملفات ويعتمدان القبول المبدئي، بينما يمسك المراقب المالي ببوابة الرسوم.',
    dramaCueEn:
      'The academic term opens and public applications arrive. Director and Registrar vet credentials to grant Provisional Admission while Finance Officer guards tuition clearance.',
    decreeGatesAr: [
      'فتح نوافذ الفصل الأكاديمي (بداية القبول، الإضافة والحذف، رصد الدرجات، المناقشات)',
      'انتقال الطالب من متقدم (APPLICANT) إلى قبول مبدئي (ADMITTED_PROVISIONAL)',
      'تفعيل الحجز المالي يحجب كشف الدرجات والمعدل فوراً (MASKED_FINANCIAL_HOLD) دون تعديل أي درجة',
    ],
    decreeGatesEn: [
      'Term governance windows (admissions, add/drop, grade entry, defense scheduling)',
      'Transition from APPLICANT to ADMITTED_PROVISIONAL via Director approval',
      'Financial Hold instantly masks GPA & transcript values (MASKED_FINANCIAL_HOLD) without mutating grades',
    ],
    states: [StudentLifecycleState.APPLICANT, StudentLifecycleState.ADMITTED_PROVISIONAL],
    transitionEvents: ['APPROVE_ADMISSION'],
    workspaces: [
      { tab: 'academicCalendar', labelAr: 'الفصول والتقويم', labelEn: 'Academic Calendar' },
      { tab: 'admissionsCoursesFinance', labelAr: 'القبول والمقررات والمالية', labelEn: 'Admissions & Finance' },
    ],
    cast: [
      {
        role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        sceneTitleAr: 'قائد الفصول وبوابة القبول العليا',
        sceneTitleEn: 'Term & Admissions Authority',
        tasksAr: [
          'إنشاء الفصول الأكاديمية وفتح أو غلق نوافذ التشغيل وإدارة استثناءات المواعيد',
          'فتح/إغلاق البوابة العامة للقبول ومراجعة طلبات المتقدمين واعتماد القبول المبدئي',
        ],
        tasksEn: [
          'Open/close academic terms, operational windows & exception extensions',
          'Toggle public admissions portal and grant APPROVE_ADMISSION decisions',
        ],
      },
      {
        role: RoleCode.GRAD_REGISTRAR,
        sceneTitleAr: 'أمين السجل وبوابة الملفات',
        sceneTitleEn: 'Registry & Dossier Intake',
        tasksAr: [
          'مراجعة الوثائق الرسمية للمتقدمين وتدقيق الأرقام الوطنية وإدارة طابور البوابة العامة',
          'إتاحة بوابة القبول ومطابقة بيانات القيد الابتدائي على نطاق الكلية',
        ],
        tasksEn: [
          'Verify national IDs, transcripts & intake documents across college queues',
          'Maintain student registry profiles and validate entry eligibility',
        ],
      },
      {
        role: RoleCode.FINANCE_OFFICER,
        sceneTitleAr: 'حارس الخزينة وبوابة الرسوم',
        sceneTitleEn: 'Financial Clearance Gatekeeper',
        tasksAr: [
          'تحديد خطط الرسوم الدراسية وتسجيل الإيصالات والتحقق من السداد المالي',
          'السلطة الحصرية لفرض أو رفع الحجز المالي (financialHold) الذي يحجب المعدل والدرجات تلقائياً',
        ],
        tasksEn: [
          'Manage tuition schedules, issue receipts & reconcile semester fee clearance',
          'Sole authority to impose or lift Financial Hold (auto-masking student GPA/grades)',
        ],
      },
    ],
    redLinesAr: [
      'المراقب المالي ممنوع من أي تعديل أكاديمي أو درجة أو حالة قيد؛ والمدير والمسجل ممنوعان من رفع أو فرض الحجز المالي.',
    ],
    redLinesEn: [
      'Finance Officer has zero academic/grade write access; Director and Registrar cannot set or clear Financial Holds.',
    ],
  },
  {
    id: 'act2',
    order: 2,
    code: '02',
    shortAr: 'التسجيل والخطط',
    shortEn: 'Enrollment & Plans',
    titleAr: 'الفصل الثاني: القيد الاستدراكي والتخصصي والخطط والجدول',
    titleEn: 'Act 2: Remedial/Core Enrollment, Study Plans, Add/Drop & Timetables',
    dramaCueAr:
      'يرسم رئيس القسم الخطة الدراسية وموافقات المقررات والجدول الخالي من التعارض؛ ويسجل الطالب مقرراته إلكترونياً وفق سقوف الوحدات وضابط الإعادة.',
    dramaCueEn:
      'Department Head builds study plans, prerequisites & clash-free schedules; Registrar activates enrollment and Student registers within credit caps and the 9-credit retake ceiling.',
    decreeGatesAr: [
      'تحديد المقررات الاستدراكية (ENROLLED_REMEDIAL — تتطلب 75% دون احتساب بالمعدل) ثم التخصصية (ACTIVE_COURSEWORK)',
      'سقف العبء الفصلي وحد إعادة المقررات (< 75%) بما لا يتجاوز 9 وحدات معتمدة طوال البرنامج',
      'معالجة معادلة المقررات (حفظ السجل القديم) وطلبات إيقاف القيد (SUSPENDED) أو الانقطاع أو الانسحاب',
    ],
    decreeGatesEn: [
      'Remedial placement (75% pass, zero GPA weight) advancing to ACTIVE_COURSEWORK',
      'Per-term credit load caps + cumulative 9-credit limit for retaking passed courses (<75%)',
      'Course equivalency, weekly clash-free timetable check & suspension/withdrawal governance',
    ],
    states: [
      StudentLifecycleState.ENROLLED_REMEDIAL,
      StudentLifecycleState.ACTIVE_COURSEWORK,
      StudentLifecycleState.SUSPENDED,
      StudentLifecycleState.INTERRUPTED,
      StudentLifecycleState.WITHDRAWN,
    ],
    transitionEvents: [
      'ENROLL_REMEDIAL',
      'ACTIVATE_COURSEWORK',
      'APPROVE_SUSPENSION',
      'RESUME_FROM_SUSPENSION',
      'MARK_INTERRUPTED',
      'WITHDRAW',
    ],
    workspaces: [
      { tab: 'departmentGovernance', labelAr: 'حوكمة القسم والجدول', labelEn: 'Department Governance' },
      { tab: 'admissionsCoursesFinance', labelAr: 'المقررات والمعادلة', labelEn: 'Courses & Equivalency' },
      { tab: 'studentPortal', labelAr: 'لوحة الطالب والتسجيل', labelEn: 'Student Portal' },
    ],
    cast: [
      {
        role: RoleCode.HEAD_OF_DEPARTMENT,
        sceneTitleAr: 'مايسترو القسم العلمي والجدول',
        sceneTitleEn: 'Department Chair & Scheduler',
        tasksAr: [
          'إعداد الخطة الدراسية والمتطلبات السابقة ومراجعة المعادلات العلمية',
          'بناء الجدول الأسبوعي الخالي من التعارض وتكليف الأساتذة بالمقررات',
          'النظر في إيقاف القيد أو الانتقال بين الاستدراكي والتخصصي والبت بالطلبات العلمية',
        ],
        tasksEn: [
          'Define program study plans, prerequisites & course equivalencies',
          'Build conflict-free schedules, assign instructors & resolve academic petitions',
          'Approve department suspensions and remedial-to-core progression',
        ],
      },
      {
        role: RoleCode.GRAD_REGISTRAR,
        sceneTitleAr: 'حارس السجل والنوافذ الإدارية',
        sceneTitleEn: 'Enrollment & Registry Custodian',
        tasksAr: [
          'تقييد الطالب بالمقررات الاستدراكية أو التخصصية وتنفيذ الإضافة والحذف والانسحاب',
          'رصد حالات الانقطاع واستئناف القيد بعد الإيقاف وسحب الملف وإخلاء الطرف',
        ],
        tasksEn: [
          'Activate remedial/core enrollment, execute Add/Drop and course withdrawals',
          'Process interruption, resumption after deferral, and permanent file withdrawal',
        ],
      },
      {
        role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        sceneTitleAr: 'المُعتمد الكلي للاستثناءات والخطط',
        sceneTitleEn: 'College Dean Ratifier',
        tasksAr: [
          'اعتماد المعادلات الأكاديمية وطلبات استثناء العبء وإيقاف القيد على مستوى الكلية',
        ],
        tasksEn: [
          'Ratify college-level credit equivalencies, overload exceptions & deferrals',
        ],
      },
      {
        role: RoleCode.GRADUATE_STUDENT,
        sceneTitleAr: 'صاحب المسيرة الأكاديمية',
        sceneTitleEn: 'Self-Service Learner',
        tasksAr: [
          'استعراض خطته الدراسية والجدول الأسبوعي وتسجيل المقررات ضمن نافذة الإضافة والحذف',
          'تقديم الطلبات الإلكترونية (إيقاف قيد، انسحاب من مقرر، استثناء) ومتابعة حالتها',
        ],
        tasksEn: [
          'Inspect study plan & weekly timetable, and self-register during Add/Drop window',
          'Submit digital e-requests (suspension, course drop, special petitions)',
        ],
      },
    ],
    redLinesAr: [
      'المسجل (GRAD_REGISTRAR) ممنوع من إدارة كتالوج المقررات أو الحضور أو رفع الطلبات نيابةً عن الطالب أو الدخول لحوكمة القسم.',
    ],
    redLinesEn: [
      'Registrar cannot create/edit course catalogs, record attendance, submit student petitions, or mutate dept governance.',
    ],
  },
  {
    id: 'act3',
    order: 3,
    code: '03',
    shortAr: 'الحضور الذكي',
    shortEn: 'Smart Attendance',
    titleAr: 'الفصل الثالث: الحضور الذكي والأعذار وحد الحرمان (25%)',
    titleEn: 'Act 3: Smart QR Attendance, Digital Excuses & 15%/25% Barring Engine',
    dramaCueAr:
      'يفتح أستاذ المقرر جلسة حضور بـ QR ورمز 6 أرقام متجدد؛ يسجل الطالب حضوره لحظياً أو يرفع عذراً طبياً، ويراقب النظام نسب الغياب ليطلق الإنذار عند >15% والحرمان التلقائي عند >25%.',
    dramaCueEn:
      'Instructor launches a live rotating QR + 6-digit check-in session. Student checks in or files a documented excuse while the engine flags >15% warning and auto-bars >25% absence.',
    decreeGatesAr: [
      'رمز QR ورمز رقمي متجدد (6 أرقام) + تحويل تلقائي للتأخير المتكرر إلى غياب لائحياً',
      'إنذار حضور مبكر عند تجاوز نسبة الغياب 15% في المقرر',
      'حرمان تلقائي من الامتحان النهائي (barred_25pct) عند تجاوز 25% وإسقاط درجة النهائي إلى صفر (DN)',
    ],
    decreeGatesEn: [
      'Time-boxed rotating QR & 6-digit code check-in + configurable late-to-absent ratio',
      'Automated attendance warning notice when course absence exceeds 15%',
      'Statutory exam barring above 25% absence (forcing final exam score lock to 0 / DN)',
    ],
    states: [StudentLifecycleState.ACTIVE_COURSEWORK],
    transitionEvents: [],
    workspaces: [
      { tab: 'admissionsCoursesFinance', labelAr: 'إدارة جلسات الحضور', labelEn: 'Attendance Sessions' },
      { tab: 'studentPortal', labelAr: 'تسجيل الحضور والملخص', labelEn: 'Student Check-in & Summary' },
      { tab: 'warningsEngine', labelAr: 'محرك الإنذارات', labelEn: 'Warnings Engine' },
    ],
    cast: [
      {
        role: RoleCode.COURSE_INSTRUCTOR,
        sceneTitleAr: 'راصد الجلسات والحضور داخل القاعة',
        sceneTitleEn: 'Classroom Attendance Conductor',
        tasksAr: [
          'إنشاء جلسة المحاضرة وتوليد رمز QR / 6 أرقام المتجدد ورصد الحاضر والمتأخر والغائب',
          'البت الأولي في طلبات الأعذار المرفقة بمستندات للمقررات المسندة إليه فقط',
        ],
        tasksEn: [
          'Open class sessions, rotate QR/6-digit codes & finalize roll call statuses',
          'Review documented absence excuse submissions for assigned courses only',
        ],
      },
      {
        role: RoleCode.GRADUATE_STUDENT,
        sceneTitleAr: 'المسجِّل بالرمز والمستعرض لمؤشر الغياب',
        sceneTitleEn: 'Check-In Participant & Petition Filer',
        tasksAr: [
          'إدخال رمز الحضور الرقمي ضمن النافذة الزمنية المحددة',
          'متابعة مؤشر الحضور الفوري وتنبيهات 15% / 25% ورفع الأعذار الرقمية الرسمية',
        ],
        tasksEn: [
          'Submit 6-digit attendance token during active session window',
          'Track live course attendance meter (15%/25% markers) & upload excuse documents',
        ],
      },
      {
        role: RoleCode.HEAD_OF_DEPARTMENT,
        sceneTitleAr: 'مراجع الحالات الحرجة والاستثناءات',
        sceneTitleEn: 'Departmental Escalation Authority',
        tasksAr: [
          'مراجعة إنذارات الغياب وتدقيق قرارات قبول الأعذار الاستثنائية وحالات الحرمان في قسمه',
        ],
        tasksEn: [
          'Inspect department-wide attendance warning alerts and review critical excuse overrides',
        ],
      },
    ],
    redLinesAr: [
      'لا يملك المسجل أو المراقب المالي أو مراقب الجودة تعديل سجلات الحضور أو قبول الأعذار؛ كما يُحظر أي أستاذ خارج نطاق مقرراته المسندة.',
    ],
    redLinesEn: [
      'Registrar, Finance Officer, and QA Officer are blocked from attendance mutations; Instructors are strictly Course-isolated.',
    ],
  },
  {
    id: 'act4',
    order: 4,
    code: '04',
    shortAr: 'سلسلة الدرجات',
    shortEn: '3-Tier Grading',
    titleAr: 'الفصل الرابع: الرصد الثلاثي للدرجات (Maker-Checker) والمراجعة الموضوعية',
    titleEn: 'Act 4: Three-Tier Grade Certification, HTTP 423 Lock & Two-Key Appeals',
    dramaCueAr:
      'أعلى درجات النزاهة القانونية: يرفع الأستاذ الدرجة (المستوى 1)، يعتمدها رئيس القسم (المستوى 2)، ويقفلها العميد نهائياً (HTTP 423). وإن تظلم طالب، يفتح المدير/العميد باب المراجعة ولا يبت فيها إلا لجنة مستقلة مؤقتة.',
    dramaCueEn:
      'Maker-Checker integrity in action: Instructor enters Tier 1, Dept Head certifies Tier 2, Dean locks Tier 3 (HTTP 423). Any appeal uses Two-Key Separation via a temporary Review Committee.',
    decreeGatesAr: [
      'سلسلة 3 مستويات: DRAFT / SUBMITTED_BY_INSTRUCTOR ← APPROVED_BY_DEPT ← LOCKED_BY_COLLEGE (423)',
      'حاجز منع المصادقة الذاتية (Anti-Self-Approval 403): مستحيل على نفس المستخدم اعتماد أو قفل درجة رصدها',
      'حد النجاح 65% للمقرر والمعدل التراكمي 75% للتخرج + فصل ثنائي لفتح التظلم عن لجنة المراجعة',
    ],
    decreeGatesEn: [
      '3-Tier Chain: Instructor Tier 1 → Dept Head Tier 2 → College Dean HTTP 423 Final Lock',
      'Maker-Checker guard: same User ID blocked (403) from approving/locking own submitted grades',
      '65% minimum passing grade · 75% graduation GPA threshold · Two-Key Objective Review flow',
    ],
    states: [StudentLifecycleState.ACTIVE_COURSEWORK],
    transitionEvents: [],
    workspaces: [{ tab: 'gradeConsole', labelAr: 'منصة رصد واعتماد الدرجات', labelEn: 'Grade Approval Console' }],
    cast: [
      {
        role: RoleCode.COURSE_INSTRUCTOR,
        sceneTitleAr: 'الراصد الأولي (المستوى 1)',
        sceneTitleEn: 'Tier-1 Score Maker',
        tasksAr: [
          'إدخال أعمال الفصل والنهائي (أو صفر تلقائي للمحروم 25%) وحفظ المسودة ثم الإحالة للقسم',
          'يتوقف تعديله تماماً فور الإحالة أو القفل النهائي 423',
        ],
        tasksEn: [
          'Enter coursework & final scores (barred >25% auto-zeroed) and batch-submit to Department',
          'Immediately locked out from edits once submitted or college-locked',
        ],
      },
      {
        role: RoleCode.HEAD_OF_DEPARTMENT,
        sceneTitleAr: 'المدقق والاعتماد الوسيط (المستوى 2)',
        sceneTitleEn: 'Tier-2 Department Checker',
        tasksAr: [
          'مراجعة كشوف المقررات في قسمه والاعتماد الجماعي للمستوى الثاني أو الإرجاع للأستاذ',
        ],
        tasksEn: [
          'Audit course rosters in own department and issue Tier-2 approval or return drafts',
        ],
      },
      {
        role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        sceneTitleAr: 'المقفل النهائي وفاتح باب التظلم (المفتاح 1)',
        sceneTitleEn: 'Tier-3 Final Locker & Appeal Key-1',
        tasksAr: [
          'تنفيذ القفل النهائي للكلية (LOCKED_BY_COLLEGE - 423) ليصبح التعديل المباشر محالاً',
          'فتح المراجعة الموضوعية (UNDER_OBJECTIVE_REVIEW) بناءً على تظلم دون صلاحية تغيير الرقم',
        ],
        tasksEn: [
          'Execute final College Lock (HTTP 423 immutability)',
          'Open Objective Review appeal window without authority to alter the final score',
        ],
      },
      {
        role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        sceneTitleAr: 'مشارك المفتاح الأول للمراجعة الموضوعية',
        sceneTitleEn: 'University Appeal Key-1 Authority',
        tasksAr: [
          'فتح طلب المراجعة الموضوعية على درجة مقفلة (423) وإحالته للجنة المراجعة الموضوعية',
        ],
        tasksEn: [
          'Open objective grade review on locked records and route to committee',
        ],
      },
      {
        role: RoleCode.GRADE_REVIEW_COMMITTEE,
        sceneTitleAr: 'لجنة البت المستقلة المؤقتة (المفتاح 2)',
        sceneTitleEn: 'Independent Appeal Key-2 Committee',
        tasksAr: [
          'مراجعة الدرجات المفتوحة للتظلم فقط والبت النهائي وإعادة القفل (مقيدة بتاريخ انتهاء expiresAt)',
        ],
        tasksEn: [
          'Resolve open appeals & re-lock adjusted scores (strictly bound by expiresAt)',
        ],
      },
    ],
    redLinesAr: [
      'وكيل الجامعة ومدير النظام والمسجل والمراقب المالي ومراقب الجودة ممنوعون كلياً من إدخال أو تعديل أو قفل الدرجات.',
    ],
    redLinesEn: [
      'VP Academic, System Admin, Registrar, Finance Officer, and QA Officer cannot submit, approve, or lock grades.',
    ],
  },
  {
    id: 'act5',
    order: 5,
    code: '05',
    shortAr: 'الشامل والرسالة',
    shortEn: 'Thesis & Research',
    titleAr: 'الفصل الخامس: الامتحان الشامل، تسجيل الرسالة، التقارير الدورية والاستلال',
    titleEn: 'Act 5: PhD Comprehensive Gate, Thesis Proposal, Advising & Plagiarism Check',
    dramaCueAr:
      'يعبر الطالب بوابة المقررات (والامتحان الشامل للدكتوراه) إلى البحث العلمي؛ يتابع المشرف تقاريره الدورية ويفحص نسبة الاستلال (≤ 20%) تحت رقابة القسم والكلية.',
    dramaCueEn:
      'Student clears coursework (plus PhD Comprehensive Exam) to enter Active Research. Academic Supervisor logs advising, periodic reports & plagiarism audits (≤20% ceiling).',
    decreeGatesAr: [
      'اجتياز بوابة الامتحان الشامل لطلبة الدكتوراه (COMPREHENSIVE_EXAM_PENDING) قبل مقترح الرسالة',
      'تسجيل العنوان والمشرف (THESIS_PROPOSAL_PENDING ← ACTIVE_RESEARCH) مع مراعاة سقف الإشراف لعضو هيئة التدريس',
      'قاعدة 3 إنذارات متتالية لعدم التقدم في التقارير الدورية + حد الاستلال اللائحي ≤ 20%',
    ],
    decreeGatesEn: [
      'Mandatory PhD Comprehensive Exam gate before advancing to Thesis Proposal',
      'Thesis & Supervisor registration honoring faculty supervision workload caps',
      '3-warning rule on unsatisfactory/missing periodic reports + 20% plagiarism ceiling',
    ],
    states: [
      StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
      StudentLifecycleState.THESIS_PROPOSAL_PENDING,
      StudentLifecycleState.ACTIVE_RESEARCH,
    ],
    transitionEvents: [
      'ADVANCE_TO_COMPREHENSIVE_EXAM',
      'ADVANCE_TO_THESIS_PROPOSAL',
      'REGISTER_THESIS_AND_SUPERVISOR',
    ],
    workspaces: [
      { tab: 'lifecycleResearch', labelAr: 'المسار والرسائل والأبحاث', labelEn: 'Lifecycle & Research' },
      { tab: 'departmentGovernance', labelAr: 'عبء الإشراف بالقسم', labelEn: 'Dept Supervision Load' },
    ],
    cast: [
      {
        role: RoleCode.HEAD_OF_DEPARTMENT,
        sceneTitleAr: 'راعي الإحالة ومراقب سقف الإشراف',
        sceneTitleEn: 'Proposal Sponsor & Load Enforcer',
        tasksAr: [
          'إحالة طلبة الدكتوراه للامتحان الشامل والترشيح لتسجيل عنوان الرسالة واقتراح المشرف',
          'تثبيت تقارير فحص الاستلال وضمان التزام الأساتذة بنصاب الإشراف القانوني',
        ],
        tasksEn: [
          'Advance PhD candidates to comprehensive exam, nominate supervisors & register proposals',
          'Record verified plagiarism clearance and enforce supervision workload limits',
        ],
      },
      {
        role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        sceneTitleAr: 'معتمد تسجيل الرسائل بالكلية',
        sceneTitleEn: 'College Thesis Ratifier',
        tasksAr: [
          'اعتماد الامتحان الشامل ومقترحات عناوين الرسائل العلمية وتكليف المشرفين على نطاق الكلية',
        ],
        tasksEn: [
          'Approve thesis proposals, supervisor appointments & PhD comprehensive exam progression',
        ],
      },
      {
        role: RoleCode.ACADEMIC_SUPERVISOR,
        sceneTitleAr: 'المشرف العلمي المباشر للرسالة',
        sceneTitleEn: 'Thesis Advisor & Progress Tracker',
        tasksAr: [
          'توثيق جلسات الإشراف الدورية ورفع التقارير الفترية لسير البحث وإجراء فحص الاستلال الأولي',
          'الإشهاد بجاهزية الرسالة لإحالتها إلى مرحلة تشكيل لجنة المناقشة',
        ],
        tasksEn: [
          'Log advising sessions, periodic progress reports & initial plagiarism checks',
          'Certify research readiness on assigned theses only (THESIS scope)',
        ],
      },
      {
        role: RoleCode.GRADUATE_STUDENT,
        sceneTitleAr: 'الباحث ومقدِّم التقارير',
        sceneTitleEn: 'Graduate Researcher',
        tasksAr: [
          'متابعة حالة مقترح الرسالة والتقارير الدورية ونسبة الاستلال وتنبيهات المشرف في لوحته',
        ],
        tasksEn: [
          'Track thesis proposal status, periodic report verdicts & plagiarism compliance in portal',
        ],
      },
    ],
    redLinesAr: [
      'المشرف معزول على الرسائل المسندة إليه فقط ولا يملك تشكيل لجنة المناقشة أو إصدار حكم الإجازة وحده أو دخول الدرجات.',
    ],
    redLinesEn: [
      'Supervisor is strictly Thesis-isolated and cannot form defense committees, issue defense verdicts alone, or mutate course grades.',
    ],
  },
  {
    id: 'act6',
    order: 6,
    code: '06',
    shortAr: 'لجنة المناقشة',
    shortEn: 'Defense & Verdict',
    titleAr: 'الفصل السادس: تشكيل لجنة المناقشة، القاعة والحكم العلمي',
    titleEn: 'Act 6: Defense Committee Formation, Clash-Free Hall & Temporary Verdict Panel',
    dramaCueAr:
      'يشكّل المدير أو العميد لجنة المناقشة ويحجز القاعة بدون تعارض؛ ثم تدخل لجنة المناقشة المؤقتة (بصلاحية منتهية بعد الحدث expiresAt) لإصدار حكمها النهائي.',
    dramaCueEn:
      'Grad Director or Dean forms the Defense Committee and books a clash-free hall. The time-bound Defense Committee enters solely to record the scientific verdict.',
    decreeGatesAr: [
      'فصل التشكيل عن الحكم: من يشكّل اللجنة (المدير/العميد) غير من يصدر الحكم (لجنة المناقشة)',
      'أحكام المناقشة الخمسة: إجازة كما هي · تعديلات طفيفة (مهلة 3 أشهر) · تعديلات جوهرية · رفض · رفض لسرقة علمية',
      'انتهاء تكليف لجنة المناقشة تلقائياً بعد expiresAt مع استجابة HTTP 403 فورية عند انتهاء الصلاحية',
    ],
    decreeGatesEn: [
      'Committee formation (Director/Dean) separated from scientific verdict entry (Defense Committee)',
      '5 verdicts: Approved As Is · Minor Revisions (3-mo window) · Major Revisions (Re-Defense) · Rejected · Plagiarism',
      'Temporary expiresAt enforcement triggers immediate HTTP 403 upon expiration',
    ],
    states: [
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ],
    transitionEvents: [
      'SCHEDULE_DEFENSE',
      'RECORD_MINOR_REVISIONS',
      'RECORD_MAJOR_REVISIONS',
    ],
    workspaces: [
      { tab: 'lifecycleResearch', labelAr: 'إدارة المناقشات والحكم', labelEn: 'Defense & Verdicts' },
      { tab: 'officialReports', labelAr: 'نماذج تشكيل اللجنة والمحاضر', labelEn: 'Defense Forms 04 & 05' },
    ],
    cast: [
      {
        role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        sceneTitleAr: 'مشكّل اللجان ومجدول القاعات الأعلى',
        sceneTitleEn: 'Defense Formation & Scheduling Director',
        tasksAr: [
          'تحديد موعد المناقشة وتشكيل اللجنة وإصدار نموذج (4) والتحقق من خلو القاعة من التعارض',
          'متابعة آجال المناقشة واستكمال التعديلات الطفيفة عند استيفاء متطلباتها دون إصدار حكم المناقشة',
        ],
        tasksEn: [
          'Schedule defenses, appoint committee members, check hall conflicts & issue Form 04',
          'Oversee Viva scheduling timelines and minor-revision workflows without issuing defense verdicts',
        ],
      },
      {
        role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        sceneTitleAr: 'مشارك تشكيل لجنة المناقشة بالكلية',
        sceneTitleEn: 'College Defense Formation Co-Authority',
        tasksAr: [
          'تشكيل لجان المناقشة لرسائل كليته وإصدار قرار التشكيل الإداري',
        ],
        tasksEn: [
          'Form defense committees and confirm schedules for own college theses',
        ],
      },
      {
        role: RoleCode.DEFENSE_COMMITTEE,
        sceneTitleAr: 'هيئة الحكم المؤقتة (THESIS + expiresAt)',
        sceneTitleEn: 'Temporary Adjudication Panel',
        tasksAr: [
          'قراءة الرسالة المسندة فقط وإثبات محضر المناقشة وإقرار الحكم العلمي (نموذج 5)',
          'اعتماد استكمال التعديلات الجوهرية وإعادة المناقشة حصراً عند صدور حكم RESUBMIT_MAJOR_REVISIONS',
        ],
        tasksEn: [
          'Inspect assigned thesis and record official Defense Verdict & Form 05 minutes',
          'Exclusively certify completion of Major Revisions prior to re-defense',
        ],
      },
    ],
    redLinesAr: [
      'وكيل الجامعة ومدير النظام والمشرف العلمي على الرسالة ورئيس القسم ممنوعون من حكم أو عضوية الفايفا (HTTP 409 تضارب مصالح للرئاسة/التحكيم أو 403 فصل مهام)؛ ولا يملك إلا لجنة المناقشة تسجيل الحكم أو اعتماد استكمال التعديلات الجوهرية؛ كما يُرفض أي عضو انتهى تكليفه expiresAt.',
    ],
    redLinesEn: [
      'VP Academic, Grad Director & thesis Supervisors are blocked (409 COI / 403 SoD) from defense committee adjudication or verdicts; only Defense Committee records verdicts and certifies Major Revisions; expired appointments receive 403.',
    ],
  },
  {
    id: 'act7',
    order: 7,
    code: '07',
    shortAr: 'التخرج والأرشفة والرقابة',
    shortEn: 'Graduation, Archive & QA',
    titleAr: 'الفصل السابع: منح الدرجة، الأرشيف SHA-256، الوثائق المؤمنة والرقابة المستقلة',
    titleEn: 'Act 7: Degree Award / Dismissal, Immutable SHA-256 Archive, QR Docs & QA Oversight',
    dramaCueAr:
      'الستار الختامي: ينفرد وكيل الجامعة بمنح الدرجة العلمية (أو الفصل النهائي)، ويؤرشف المسجل ملف الخريج ببصمة SHA-256 ووثائق QR موقعة، بينما يراقب ضابط الجودة وسجل AuditLog كل مشهد بصمت محايد.',
    dramaCueEn:
      'Grand Finale: VP Academic solely confers degrees or final dismissals. Registrar seals the permanent SHA-256 Graduate Archive & QR official certificates, while QA Officer and AuditLog inspect everything read-only.',
    decreeGatesAr: [
      'الحالات النهائية المقفلة (423): متخرج (GRADUATED) · مفصول أكاديمياً · مفصول لسرقة علمية · منسحب',
      'شرط استيفاء معدل ≥ 75% واكتمال الوحدات وسلامة الحجز المالي قبل إتمام التخرج والأرشفة',
      'بصمة SHA-256 غير قابلة للتغيير للأرشيف وتوقيع HMAC-SHA256 لجميع النماذج (1–11) + إعادة الإصدار',
    ],
    decreeGatesEn: [
      'Locked Terminal States (HTTP 423): GRADUATED, DISMISSED_ACADEMIC, DISMISSED_PLAGIARISM, WITHDRAWN',
      'Graduation gate validates ≥75% GPA, full required credits & cleared financial hold',
      'Permanent SHA-256 Graduate Archive hashes + HMAC-SHA256 QR verification across Forms 01–11',
    ],
    states: [
      StudentLifecycleState.GRADUATED,
      StudentLifecycleState.DISMISSED_ACADEMIC,
      StudentLifecycleState.DISMISSED_PLAGIARISM,
    ],
    transitionEvents: [
      'AWARD_DEGREE',
      'TRIGGER_ACADEMIC_DISMISSAL',
      'TRIGGER_PLAGIARISM_DISMISSAL',
    ],
    workspaces: [
      { tab: 'lifecycleResearch', labelAr: 'منح الدرجة والفصل النهائي', labelEn: 'Degree Award & Dismissal' },
      { tab: 'graduateArchive', labelAr: 'أرشيف المتخرجين الدائم', labelEn: 'Graduated Archive' },
      { tab: 'officialReports', labelAr: 'الوثائق الرسمية و QR', labelEn: 'Official Forms & QR' },
      { tab: 'qaCenter', labelAr: 'مركز الجودة والاعتماد', labelEn: 'Quality Assurance Center' },
    ],
    cast: [
      {
        role: RoleCode.UNIVERSITY_VP_ACADEMIC,
        sceneTitleAr: 'الحكم السيادي للقرارات النهائية',
        sceneTitleEn: 'Sovereign Executive Authority',
        tasksAr: [
          'السلطة الحصرية لتنفيذ AWARD_DEGREE (التخرج النهائي) أو TRIGGER_ACADEMIC_DISMISSAL',
          'الاطلاع الشامل على الكشوف الرسمية ومؤشرات الأداء والمخالفات عبر كافة الكليات',
        ],
        tasksEn: [
          'Sole authority to execute AWARD_DEGREE and TRIGGER_ACADEMIC_DISMISSAL transitions',
          'University-wide executive oversight over official rosters, performance & compliance',
        ],
      },
      {
        role: RoleCode.GRAD_REGISTRAR,
        sceneTitleAr: 'حافظ الأرشيف الدائم ومصدر الوثائق الموثقة',
        sceneTitleEn: 'Permanent Archive & Official Docs Issuer',
        tasksAr: [
          'حفظ ملفات المتخرجين في أرشيف SHA-256 الدائم غير القابل للحذف',
          'إصدار الشهادات وكشوف الدرجات والنماذج الموقعة برمز QR ومعالجة طلبات إعادة الإصدار المدفوعة',
        ],
        tasksEn: [
          'Seal graduate records into immutable SHA-256 Permanent Archive',
          'Issue HMAC-QR official transcripts, graduation certificates & paid reissues',
        ],
      },
      {
        role: RoleCode.QUALITY_ASSURANCE_OFFICER,
        sceneTitleAr: 'العين الرقابية المستقلة + مهندس الجودة',
        sceneTitleEn: 'Independent Auditor & QA Strategist',
        tasksAr: [
          'قراءة وتدقيق كافة العمليات وسجل AuditLog واختبارات المطابقة دون أي مساس بسجل أكاديمي أو مالي',
          'إدارة ملفات الأدلة واستبيانات الطلبة وإصدار تقارير الاعتماد (NCQAAA STD-1..STD-8)',
        ],
        tasksEn: [
          'Inspect all operations, AuditLog & Compliance Suite under strict 403 Read-Only guardrails',
          'Author QA evidence items, publish surveys & generate NCQAAA STD-1..8 accreditation packs',
        ],
      },
    ],
    redLinesAr: [
      'بمجرد دخول الطالب إلى GRADUATED أو DISMISSED_* يُقفل ملفه بقوة HTTP 423 من أي تعديل رجعي؛ ويُحظر على مراقب الجودة الكتابة في أي مسار أكاديمي أو مالي.',
    ],
    redLinesEn: [
      'Terminal records (GRADUATED / DISMISSED_*) become HTTP 423 immutable; QA Officer receives 403 QA_READ_ONLY on all academic/finance writes.',
    ],
  },
];

const ROLE_DOSSIERS: RoleDossierSpec[] = [
  {
    role: RoleCode.SYSTEM_ADMIN,
    pillar: 'TECH_OVERSIGHT',
    scopeLevel: ScopeLevel.UNIVERSITY,
    scopeNoteAr: 'نطاق الجامعة · تقني وبنيوي فقط',
    scopeNoteEn: 'University-Wide · Technical Infrastructure Only',
    archTypeAr: 'مهندس البنية والضوابط',
    archTypeEn: 'Technical & RBAC Architect',
    summaryAr:
      'يهيئ الكليات والأقسام والبرامج والحسابات والأدوار ومعايير اللائحة دون أي صلاحية أكاديمية أو مالية.',
    summaryEn:
      'Constructs colleges, departments, programs, user accounts, RBAC policies & system parameters with zero academic or financial mutation powers.',
    primaryPowersAr: [
      'إدارة الهيكلة الأكاديمية (كليات، أقسام، برامج) وحسابات المستخدمين والأدوار المخصصة',
      'تعديل 20 معياراً ديناميكياً للائحة (501) وسياسة MFA وإعدادات SMTP والهوية البصرية',
      'تشغيل النسخ الاحتياطي وتدقيق اختبارات المطابقة وسجل AuditLog',
    ],
    primaryPowersEn: [
      'Manage colleges, departments, programs, users, custom roles & scoped permission overrides',
      'Configure dynamic Decree 501 academic rules, MFA policy, SMTP relay & visual identity',
      'Operate database backups, compliance test suite & audit inspection',
    ],
    redLinesAr: [
      'محظور 403 من رصد/اعتماد/قفل الدرجات أو إسناد المقررات التدريسية أو الحجز المالي أو القبول العام أو حكم المناقشة أو إصدار تقارير الجودة',
    ],
    redLinesEn: [
      'Blocked (403) from grading, teaching course assignments, financial holds, public admissions portal, defense verdicts & QA report authoring',
    ],
  },
  {
    role: RoleCode.UNIVERSITY_VP_ACADEMIC,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.UNIVERSITY,
    scopeNoteAr: 'نطاق الجامعة · قرارات سيادية عليا',
    scopeNoteEn: 'University-Wide · Sovereign Executive Authority',
    archTypeAr: 'الحكم الأعلى والمرجعية النهائية',
    archTypeEn: 'Supreme Academic Arbiter',
    summaryAr:
      'صاحب القلم السيادي لمنح الدرجة العلمية النهائية (التخرج) أو إصدار قرار الفصل الأكاديمي النهائي.',
    summaryEn:
      'Holds exclusive authority to confer degrees (GRADUATED) and trigger final academic dismissals while maintaining university-wide academic oversight.',
    primaryPowersAr: [
      'السلطة الحصرية لتنفيذ انتقال AWARD_DEGREE ومنح الدرجة العلمية وإصدار الفصل الأكاديمي النهائي',
      'الاطلاع على الكشوف الرسمية المجمعة وتقارير أداء الكليات وسجل الحوكمة والتدقيق',
    ],
    primaryPowersEn: [
      'Exclusive authority for AWARD_DEGREE graduation and TRIGGER_ACADEMIC_DISMISSAL decrees',
      'Executive read access across official rosters, faculty analytics & audit governance',
    ],
    redLinesAr: [
      'ممنوع من رصد الدرجات (المستوى 1–3)، الجدولة الميدانية، الأرشفة المباشرة، الحجز المالي، ومن عضوية أو حكم لجان المناقشة (409 تضارب سلطة سيادية)',
    ],
    redLinesEn: [
      'Cannot grade, operate room schedules, manage graduate archives, touch finance holds, or sit on/adjudicate Viva panels (409 Sovereign Authority Conflict)',
    ],
  },
  {
    role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.UNIVERSITY,
    scopeNoteAr: 'نطاق الجامعة · تنسيق العمليات العليا',
    scopeNoteEn: 'University-Wide · Graduate Operations Lead',
    archTypeAr: 'المخرج التنفيذي للعمليات',
    archTypeEn: 'Graduate Operations Director',
    summaryAr:
      'يقود الفصول الدراسية والقبول العام وتشكيل لجان المناقشة وفتح التظلمات الموضوعية على مستوى الجامعة.',
    summaryEn:
      'Steers academic calendar windows, public admissions, thesis defense formation & opening of objective grade reviews across all colleges.',
    primaryPowersAr: [
      'فتح وإغلاق الفصول الأكاديمية ونوافذ التشغيل واعتماد القبول المبدئي للمتقدمين',
      'تشكيل لجان المناقشة وحجز القاعات وفتح المراجعة الموضوعية للدرجات المقفلة (المفتاح 1)',
    ],
    primaryPowersEn: [
      'Manage academic terms & operational windows and grant APPROVE_ADMISSION',
      'Form defense committees, schedule clash-free halls & open objective appeals (Key 1)',
    ],
    redLinesAr: [
      'لا يبت في المراجعة الموضوعية التي يفتحها (Two-Key)، ولا يملك تسجيل أحكام المناقشة أو التعديلات الجوهرية، ولا يُعيّن نفسه في لجان الفايفا (409)، ولا يباشر الحضور أو الإرشاد أو الاستلال الميداني، ولا يمنح الدرجة النهائية',
    ],
    redLinesEn: [
      'Cannot commit appeals they open (Two-Key), record defense verdicts or major revisions, join defense committees (409), run frontline attendance/advising/plagiarism ops, or confer final degrees',
    ],
  },
  {
    role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.COLLEGE,
    scopeNoteAr: 'نطاق الكلية فقط · عزل كليات أفقي',
    scopeNoteEn: 'College-Scoped · Horizontal College Isolation',
    archTypeAr: 'الموثّق النهائي على مستوى الكلية',
    archTypeEn: 'College Certifier & Locker',
    summaryAr:
      'يقفل درجات كليته نهائياً (HTTP 423)، ويعتمد الرسائل وتشكيل اللجان ضمن كليته فقط.',
    summaryEn:
      'Issues final HTTP 423 grade locks, approves college thesis proposals, forms defense panels, and opens appeals strictly within their assigned college.',
    primaryPowersAr: [
      'القفل اللائحي النهائي للدرجات في كليته (LOCKED_BY_COLLEGE) وفتح التظلمات الموضوعية',
      'اعتماد تسجيل الرسائل والمشرفين وتشكيل لجان المناقشة ومعادلة المقررات وإيقاف القيد بالكلية',
    ],
    primaryPowersEn: [
      'Execute statutory Tier-3 Grade Lock (HTTP 423) and open objective grade appeals',
      'Approve college thesis proposals, defense committees, equivalencies & study suspensions',
    ],
    redLinesAr: [
      'ممنوع 403 خارج كليته، وممنوع من قفل درجة رصدها/اعتمدها هو (SoD)، ولا يباشر التسجيل أو الحضور أو الإرشاد أو الاستلال أو الأرشفة الدائمة، ولا يمس التمويل',
    ],
    redLinesEn: [
      '403 outside own college; blocked from self-locking grades (SoD), frontline registration/attendance/advising/plagiarism/archiving ops & finance',
    ],
  },
  {
    role: RoleCode.HEAD_OF_DEPARTMENT,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.DEPARTMENT,
    scopeNoteAr: 'نطاق القسم فقط · عزل أقسام أفقي',
    scopeNoteEn: 'Department-Scoped · Horizontal Dept Isolation',
    archTypeAr: 'قائد الصف الأمامي للقسم',
    archTypeEn: 'Frontline Department Leader',
    summaryAr:
      'يدير الخطط الدراسية وجداول القسم وتكليفات الأساتذة والاعتماد الوسيط للدرجات (المستوى 2) والامتحان الشامل.',
    summaryEn:
      'Owns department study plans, clash-free schedules, teaching assignments, Tier-2 grade approval, PhD Comprehensive routing & plagiarism clearance.',
    primaryPowersAr: [
      'اعتماد المستوى الثاني للدرجات (APPROVED_BY_DEPT) وإدارة حوكمة القسم وجداوله وتكليفاته',
      'إحالة طلبة الدكتوراه للشامل، وترشيح الرسائل والمشرفين، وتثبيت نسب الاستلال، وحسم الطلبات العلمية',
    ],
    primaryPowersEn: [
      'Perform Tier-2 grade approval and govern department study plans, schedules & assignments',
      'Route PhD comprehensive exams, nominate thesis proposals, log plagiarism checks & resolve petitions',
    ],
    redLinesAr: [
      'معزول أفقياً 403 عن أي قسم آخر، وممنوع من القفل النهائي للكلية (Tier 3) أو أرشفة المتخرجين أو حكم المناقشة أو الحجز المالي',
    ],
    redLinesEn: [
      '403 on other departments; blocked from Tier-3 college lock, graduate archiving, defense verdicts & financial holds',
    ],
  },
  {
    role: RoleCode.GRAD_REGISTRAR,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.COLLEGE,
    scopeNoteAr: 'نطاق الكلية · سجل ووثائق فقط',
    scopeNoteEn: 'College-Scoped · Registry & Documents Only',
    archTypeAr: 'حارس السجل والأرشيف والوثائق',
    archTypeEn: 'Custodian of Registry & Official Docs',
    summaryAr:
      'يدير قيود الطلبة، التسجيل والإضافة والحذف، الأرشفة الدائمة SHA-256، وإصدار الوثائق الموقعة برمز QR.',
    summaryEn:
      'Administers enrollment activation, Add/Drop, withdrawals, SHA-256 graduate archiving & HMAC-QR official document issuance.',
    primaryPowersAr: [
      'تقييد المقررات الاستدراكية والتخصصية وتنفيذ الإضافة والحذف والانقطاع وسحب الملف',
      'أرشفة المتخرجين بـ SHA-256 وإصدار النماذج الرسمية الموقعة برمز QR وطلبات إعادة الإصدار',
    ],
    primaryPowersEn: [
      'Execute remedial/core activation, Add/Drop, interruption & permanent file withdrawal',
      'Seal permanent SHA-256 graduate archives and issue QR-signed official transcripts & forms',
    ],
    redLinesAr: [
      'ممنوع تماماً من كتالوج المقررات، الحضور، رصد/اعتماد الدرجات، تقديم طلبات الطلبة، البت في إيقاف القيد أو التمديد أو التظلم الموضوعي، والحوكمة أو الحجز المالي',
    ],
    redLinesEn: [
      'Strictly blocked from course catalog authoring, attendance, grading, student petitions (submission or academic resolution), audit posture & finance',
    ],
  },
  {
    role: RoleCode.COURSE_INSTRUCTOR,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.COURSE,
    scopeNoteAr: 'المقررات المسندة فقط · عزل مقرر',
    scopeNoteEn: 'Assigned Courses Only · Course Isolation',
    archTypeAr: 'الراصد الأكاديمي داخل القاعة',
    archTypeEn: 'Classroom Score & Attendance Maker',
    summaryAr:
      'يدير جلسات الحضور الذكي ومراجعة الأعذار ورصد درجات المقررات المسندة إليه فقط (المستوى 1).',
    summaryEn:
      'Conducts rotating QR attendance sessions, resolves course absence excuses & enters/submits Tier-1 grades strictly for assigned courses.',
    primaryPowersAr: [
      'توليد جلسات الحضور الذكي (QR + 6 أرقام) والبت في أعذار الغياب لمقرراته',
      'رصد درجات أعمال الفصل والنهائي (أو قيد المحروم 25%) وإحالتها جماعياً لرئيس القسم',
    ],
    primaryPowersEn: [
      'Run rotating QR / 6-digit attendance sessions & review excuse certificates for assigned courses',
      'Enter Tier-1 coursework/final scores and submit batches for departmental certification',
    ],
    redLinesAr: [
      'ممنوع 403 خارج مقرراته، وممنوع من تعديل الدرجة بعد إحالتها أو قفلها 423، ولا صلاحية له على المسار أو المالية',
    ],
    redLinesEn: [
      '403 outside assigned courses; blocked from editing submitted/locked grades; zero lifecycle or finance authority',
    ],
  },
  {
    role: RoleCode.GRADE_REVIEW_COMMITTEE,
    pillar: 'COMMITTEES',
    scopeLevel: ScopeLevel.COLLEGE,
    scopeNoteAr: 'نطاق الكلية · لجنة مؤقتة بمدة',
    scopeNoteEn: 'College-Scoped · Temporary Committee',
    archTypeAr: 'المفتاح الثاني للعدالة الموضوعية',
    archTypeEn: 'Key-2 Objective Appeal Arbiter',
    summaryAr:
      'لجنة مستقلة مؤقتة تبت حصراً في الدرجات المقفلة التي فُتح لها تظلم موضوعي وتعيد قفلها.',
    summaryEn:
      'Time-bound independent committee empowered solely to resolve grades placed under Objective Review and re-lock them.',
    isTemporary: true,
    primaryPowersAr: [
      'معاينة الدرجات ذات الحالة UNDER_OBJECTIVE_REVIEW في كليتها وإقرار الدرجة المعدلة وإعادة القفل',
    ],
    primaryPowersEn: [
      'Review grades in UNDER_OBJECTIVE_REVIEW within college scope and commit final adjusted scores',
    ],
    redLinesAr: [
      'لا تملك فتح التظلم بنفسها (Two-Key)، وتتوقف تلقائياً بـ 403 فور انتهاء expiresAt، ولا تمس المسار أو المالية',
    ],
    redLinesEn: [
      'Cannot open appeals itself (Two-Key), auto-expires via expiresAt (403), zero lifecycle or finance powers',
    ],
  },
  {
    role: RoleCode.ACADEMIC_SUPERVISOR,
    pillar: 'ACADEMIC',
    scopeLevel: ScopeLevel.THESIS,
    scopeNoteAr: 'الرسائل المسندة فقط · عزل بحثي',
    scopeNoteEn: 'Assigned Theses Only · Thesis Isolation',
    archTypeAr: 'مرشد البحث العلمي والرسائل',
    archTypeEn: 'Thesis Research Mentor',
    summaryAr:
      'يتابع الطلبة المسندين إليه في مرحلة البحث عبر جلسات الإرشاد والتقارير الدورية وفحص الاستلال.',
    summaryEn:
      'Guides assigned thesis candidates through advising logs, periodic progress reports, and plagiarism checks.',
    primaryPowersAr: [
      'تسجيل جلسات الإرشاد والتقارير الدورية (تراكم 3 إنذارات عند التعثر) ونتائج الاستلال للرسائل المسندة',
    ],
    primaryPowersEn: [
      'Log advising meetings, periodic progress reports (3-warning rule) & initial plagiarism reviews on assigned theses',
    ],
    redLinesAr: [
      'لا يشرف على رسائل غير مسندة، ولا يُجيز الرسالة منفرداً أو يعتمد التعديلات الجوهرية (حصر لجنة المناقشة)، ولا يتدخل في الدرجات أو المالية',
    ],
    redLinesEn: [
      'Blocked from unassigned theses, issuing defense verdicts or certifying major revisions (Defense Committee only), grading & financial holds',
    ],
  },
  {
    role: RoleCode.DEFENSE_COMMITTEE,
    pillar: 'COMMITTEES',
    scopeLevel: ScopeLevel.THESIS,
    scopeNoteAr: 'الرسالة المعينة فقط · لجنة مؤقتة',
    scopeNoteEn: 'Assigned Thesis Only · Temporary Committee',
    archTypeAr: 'هيئة التحكيم العلمي المؤقتة',
    archTypeEn: 'Temporary Defense Jury',
    summaryAr:
      'لجنة محايدة مؤقتة الصلاحية تُعقد للمناقشة وتصدر الحكم العلمي النهائي ومحضر الجلسة واعتماد التعديلات الجوهرية فقط.',
    summaryEn:
      'Impartial, expiring adjudication jury tasked exclusively with recording the Defense Verdict, Form 05 minutes & Major Revisions certification for assigned theses.',
    isTemporary: true,
    primaryPowersAr: [
      'تسجيل حكم المناقشة العلمي (إجازة، تعديل طفيف 3 أشهر، تعديل جوهري، رفض، أو رفض للاستلال) واعتماد استكمال التعديلات الجوهرية',
    ],
    primaryPowersEn: [
      'Record Defense Verdict (Approved As Is, Minor 3m, Major Re-Defense, Rejected, Plagiarism Dismissal) & certify Major Revisions completion',
    ],
    redLinesAr: [
      'لا تُشكل نفسها ولا تمنح الدرجة العلمية (حصر الوكيل)، وتُرفض بـ 403 فور انتهاء تاريخ التكليف expiresAt',
    ],
    redLinesEn: [
      'Cannot self-appoint or confer final degree (VP only); immediately blocked 403 once expiresAt lapses',
    ],
  },
  {
    role: RoleCode.FINANCE_OFFICER,
    pillar: 'FINANCE',
    scopeLevel: ScopeLevel.UNIVERSITY,
    scopeNoteAr: 'نطاق الجامعة · معزول مالياً',
    scopeNoteEn: 'University-Wide · Financial Isolation',
    archTypeAr: 'المراقب المالي وبوابة المقاصة',
    archTypeEn: 'Financial Gatekeeper',
    summaryAr:
      'الجهة الوحيدة لإدارة الرسوم والإيصالات وفرض أو رفع الحجز المالي الذي يحجب كشف الدرجات تلقائياً.',
    summaryEn:
      'Exclusive custodian of tuition billing, payment receipts, reissue fee clearing & Financial Holds that auto-mask GPA and transcript data.',
    primaryPowersAr: [
      'فرض ورفع الحجز المالي (financialHold)، وإدارة خطط الرسوم والإيصالات واعتماد السداد لإعادة الإصدار',
    ],
    primaryPowersEn: [
      'Set/clear student Financial Holds, configure tuition fees, record receipts & confirm reissue payments',
    ],
    redLinesAr: [
      'ممنوع كلياً من أي مسار أكاديمي، درجات، حضور، رسائل علمية، أو تعديل في هيكلة النظام',
    ],
    redLinesEn: [
      'Zero academic, grading, attendance, thesis lifecycle, or system admin mutation authority',
    ],
  },
  {
    role: RoleCode.GRADUATE_STUDENT,
    pillar: 'TECH_OVERSIGHT',
    scopeLevel: ScopeLevel.COURSE,
    scopeNoteAr: 'سجله الشخصي فقط · عزل ذاتي صارم',
    scopeNoteEn: 'Own Record Only · Strict Isolation',
    archTypeAr: 'الطالب صاحب الرحلة الأكاديمية',
    archTypeEn: 'Graduate Learner',
    summaryAr:
      'يستعرض ملفه وخطته ومعدله (ما لم يُحجب مالياً)، ويسجل المقررات والحضور الذكي ويرفع طلباته وأعذاره.',
    summaryEn:
      'Navigates self-service enrollment, live QR attendance check-in, digital excuses, e-requests, thesis tracking & masked/unmasked results.',
    primaryPowersAr: [
      'تسجيل المقررات ضمن النوافذ المعتمدة + تسجيل الحضور الذكي بالرمز ومتابعة عتبات 15% و 25%',
      'تقديم الطلبات الإلكترونية (إيقاف قيد، انسحاب، تظلم) ومعاينة مسودات الوثائق وبطاقة الطالب (STUDENT_DRAFT_REPORT_VIEW)',
    ],
    primaryPowersEn: [
      'Self-register courses within windows, check in via 6-digit attendance code & track 15%/25% bars',
      'File e-requests/excuses, view study plan & preview watermarked student draft docs/QR ID (STUDENT_DRAFT_REPORT_VIEW)',
    ],
    redLinesAr: [
      'معزول كلياً بـ 403 STUDENT_ISOLATION عن أي طالب آخر، ممنوع من إصدار الوثائق الرسمية (OFFICIAL_REPORT_ISSUE — مسودات بعلامة مائية فقط)، وتُحجب درجاته عند الحجز المالي',
    ],
    redLinesEn: [
      'Strict 403 STUDENT_ISOLATION from peers, blocked from OFFICIAL_REPORT_ISSUE (watermarked student drafts only), GPA/grades auto-masked on Financial Hold',
    ],
  },
  {
    role: RoleCode.QUALITY_ASSURANCE_OFFICER,
    pillar: 'TECH_OVERSIGHT',
    scopeLevel: ScopeLevel.UNIVERSITY,
    scopeNoteAr: 'نطاق الجامعة · قراءة صارمة + مساحة الجودة',
    scopeNoteEn: 'University-Wide · Strict Audit Read-Only + QA',
    archTypeAr: 'المدقق المستقل وموثّق الاعتماد',
    archTypeEn: 'Independent QA Auditor',
    summaryAr:
      'يراقب كافة السجلات والاختبارات وسجل AuditLog للقراءة فقط (403 كتابة)، مع صلاحية حصرية لمساحة الجودة (NCQAAA).',
    summaryEn:
      'Monitors every academic, financial & governance record under strict 403 read-only blocks while authoring QA Evidence, Surveys & NCQAAA STD-1..8 reports.',
    isReadOnly: true,
    primaryPowersAr: [
      'الاطلاع غير المقيد لأغراض التدقيق على المسارات والدرجات وسجل AuditLog وتشغيل حزمة المطابقة',
      'إنشاء أدلة الجودة وإدارة استبيانات الرضا وإصدار تقارير الاعتماد الأكاديمي (STD-1..STD-8)',
    ],
    primaryPowersEn: [
      'Audit-inspect all records, immutable AuditLog & compliance test suite without altering operational state',
      'Manage QA evidence repository, publish student/faculty surveys & generate NCQAAA accreditation packs',
    ],
    redLinesAr: [
      'ممنوع بقوة 403 QA_READ_ONLY من تعديل أي طالب أو درجة أو قيد أو رسم مالي أو مستخدم أو معيار نظامي',
    ],
    redLinesEn: [
      'Strictly blocked (403 QA_READ_ONLY) from mutating students, grades, enrollments, finance, users, or system rules',
    ],
  },
];

export const LifecycleRolePlaybook: React.FC<LifecycleRolePlaybookProps> = ({
  rolesSummary = [],
  externalRoleFocus,
  canOpenWorkspace,
  onOpenWorkspace,
}) => {
  const { locale, actor } = useAuth();
  const isAr = locale === 'ar-LY';

  const effectiveActiveRole = useMemo(
    () => (getEffectiveRoleCode(actor) as RoleCode) || RoleCode.SYSTEM_ADMIN,
    [actor]
  );

  const [lens, setLens] = useState<'acts' | 'roles'>('acts');
  const [selectedActId, setSelectedActId] = useState<ActId>(() => {
    const firstAct = LIFECYCLE_ACTS.find((a) =>
      a.cast.some((c) => c.role === effectiveActiveRole)
    );
    return firstAct ? firstAct.id : 'act0';
  });
  const [selectedRole, setSelectedRole] = useState<RoleCode>(() => {
    const exists = ROLE_DOSSIERS.some((d) => d.role === effectiveActiveRole);
    return exists ? effectiveActiveRole : RoleCode.SYSTEM_ADMIN;
  });
  const [pillarFilter, setPillarFilter] = useState<'ALL' | PillarKey>('ALL');
  const [roleSearch, setRoleSearch] = useState('');

  useEffect(() => {
    if (!externalRoleFocus) return;
    if (ROLE_DOSSIERS.some((d) => d.role === externalRoleFocus.role)) {
      setSelectedRole(externalRoleFocus.role);
      setLens('roles');
      setPillarFilter('ALL');
      setRoleSearch('');
    }
  }, [externalRoleFocus]);

  const roleLiveMap = useMemo(() => {
    const map = new Map<string, PlaybookRoleLiveMeta>();
    for (const r of rolesSummary) {
      map.set(r.code, r);
    }
    return map;
  }, [rolesSummary]);

  const activeAct = useMemo(
    () => LIFECYCLE_ACTS.find((a) => a.id === selectedActId) ?? LIFECYCLE_ACTS[0],
    [selectedActId]
  );

  const activeActTransitions = useMemo(() => {
    const set = new Set(activeAct.transitionEvents);
    return LIFECYCLE_TRANSITION_CATALOG.filter((tr) => set.has(tr.eventName));
  }, [activeAct]);

  const activeDossier = useMemo(
    () => ROLE_DOSSIERS.find((d) => d.role === selectedRole) ?? ROLE_DOSSIERS[0],
    [selectedRole]
  );

  const activeDossierActs = useMemo(
    () => LIFECYCLE_ACTS.filter((a) => a.cast.some((c) => c.role === activeDossier.role)),
    [activeDossier.role]
  );

  const activeDossierTransitions = useMemo(
    () => LIFECYCLE_TRANSITION_CATALOG.filter((tr) => tr.allowedRoles.includes(activeDossier.role)),
    [activeDossier.role]
  );

  const filteredRoles = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    return ROLE_DOSSIERS.filter((d) => {
      if (pillarFilter !== 'ALL' && d.pillar !== pillarFilter) return false;
      if (!q) return true;
      const lbl = ROLE_LABELS[d.role];
      return [
        d.role,
        lbl?.ar,
        lbl?.en,
        d.archTypeAr,
        d.archTypeEn,
        d.summaryAr,
        d.summaryEn,
        d.scopeNoteAr,
        d.scopeNoteEn,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [pillarFilter, roleSearch]);

  const DirectionArrow = isAr ? ArrowLeft : ArrowRight;

  const inspectRoleFromAct = (role: RoleCode) => {
    setSelectedRole(role);
    setPillarFilter('ALL');
    setRoleSearch('');
    setLens('roles');
  };

  const inspectActFromRole = (actId: ActId) => {
    setSelectedActId(actId);
    setLens('acts');
  };

  const actorActsCount = useMemo(
    () => LIFECYCLE_ACTS.filter((a) => a.cast.some((c) => c.role === effectiveActiveRole)).length,
    [effectiveActiveRole]
  );

  const activeActorParticipatesInCurrentAct = useMemo(
    () => activeAct.cast.some((c) => c.role === effectiveActiveRole),
    [activeAct.cast, effectiveActiveRole]
  );

  const visibleWorkspaces = useMemo(
    () =>
      activeAct.workspaces.filter((w) => !canOpenWorkspace || canOpenWorkspace(w.tab)),
    [activeAct.workspaces, canOpenWorkspace]
  );

  return (
    <div className="space-y-5">
      {/* Unified Header & View Lens Switcher */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 max-w-3xl">
            <h3 className="text-base font-semibold text-slate-900">
              {isAr
                ? 'سيناريو تنسيق الأدوار ودورة حياة النظام من الألف إلى الياء (اللائحة 501)'
                : 'A–Z System Lifecycle & Role Choreography Playbook (Decree 501)'}
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              {isAr
                ? 'خارطة تفاعلية توضح تسلسل المراحل الثماني من تأسيس المنظومة حتى التخرج والأرشفة، مع تحديد مهام كل من الأدوار الثلاثة عشر، نطاقه الجغرافي/الإداري، والخطوط الحمراء المانعة لتضارب المصالح.'
                : 'Interactive blueprint tracing all 8 operational acts from stage setup to SHA-256 graduation archival—mapping all 13 built-in roles, scopes, statutory gates, and Separation of Powers red lines.'}
            </p>
          </div>

          <div
            role="group"
            aria-label={isAr ? 'زاوية العرض' : 'Playbook perspective'}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-100 p-1 shrink-0"
          >
            <button
              type="button"
              aria-pressed={lens === 'acts'}
              onClick={() => setLens('acts')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                lens === 'acts'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isAr
                  ? `حسب فصول المسرحية (${formatNumberEn(LIFECYCLE_ACTS.length)})`
                  : `By Lifecycle Act (${formatNumberEn(LIFECYCLE_ACTS.length)})`}
              </span>
            </button>
            <button
              type="button"
              aria-pressed={lens === 'roles'}
              onClick={() => setLens('roles')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                lens === 'roles'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5" aria-hidden="true" />
              <span>
                {isAr
                  ? `حسب بطاقات الأدوار (${formatNumberEn(ROLE_DOSSIERS.length)})`
                  : `By Role Dossier (${formatNumberEn(ROLE_DOSSIERS.length)})`}
              </span>
            </button>
          </div>
        </div>

        {/* Active Actor Context Strip (Clean Flat Metadata) */}
        {actor && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-700">
              <UserCheck className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
              <span className="font-medium text-slate-900">
                {isAr
                  ? ROLE_LABELS[effectiveActiveRole]?.ar || actor.activeRole
                  : ROLE_LABELS[effectiveActiveRole]?.en || actor.activeRole}
              </span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="font-mono text-[11px] text-slate-600">{actor.activeRole}</span>
              <span aria-hidden="true" className="text-slate-400">
                ·
              </span>
              <span className="text-emerald-800 font-medium font-mono tabular-nums">
                {isAr
                  ? `يشارك في ${formatNumberEn(actorActsCount)} من أصل ${formatNumberEn(LIFECYCLE_ACTS.length)} فصول`
                  : `Active in ${formatNumberEn(actorActsCount)} of ${formatNumberEn(LIFECYCLE_ACTS.length)} Acts`}
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                if (ROLE_DOSSIERS.some((d) => d.role === effectiveActiveRole)) {
                  setSelectedRole(effectiveActiveRole);
                  setPillarFilter('ALL');
                  setRoleSearch('');
                  setLens('roles');
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50/70 px-3 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <span>{isAr ? 'التركيز على دوري النشط' : 'Inspect My Active Role'}</span>
            </button>
          </div>
        )}
      </div>

      {/* LENS 1: 8-ACT A-TO-Z LIFECYCLE TIMELINE */}
      {lens === 'acts' && (
        <div className="space-y-5">
          {/* Interactive Act Stepper Strip */}
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
              {LIFECYCLE_ACTS.map((act) => {
                const isSelected = act.id === activeAct.id;
                const actorInAct = act.cast.some((c) => c.role === effectiveActiveRole);
                return (
                  <button
                    key={act.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedActId(act.id)}
                    className={`text-start rounded-md border p-2.5 transition-colors flex flex-col justify-between gap-1.5 ${
                      isSelected
                        ? 'border-emerald-800 bg-emerald-800 text-white'
                        : 'border-slate-200 bg-slate-50/60 text-slate-900 hover:bg-slate-100'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 text-[11px] font-mono tabular-nums">
                      <span className={isSelected ? 'text-emerald-100 font-semibold' : 'text-slate-500 font-semibold'}>
                        {isAr ? `فصل ${act.code}` : `ACT ${act.code}`}
                      </span>
                      {actorInAct && (
                        <span
                          className={`text-[10px] font-sans font-semibold ${
                            isSelected ? 'text-emerald-200' : 'text-emerald-800'
                          }`}
                        >
                          {isAr ? 'دورك' : 'You'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-semibold leading-snug">
                      {isAr ? act.shortAr : act.shortEn}
                    </div>
                    <div
                      className={`text-[10px] font-mono tabular-nums ${
                        isSelected ? 'text-emerald-100' : 'text-slate-500'
                      }`}
                    >
                      {formatNumberEn(act.cast.length)}{' '}
                      {isAr ? 'أدوار' : act.cast.length === 1 ? 'role' : 'roles'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Selected Act Stage Canvas */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {/* Act Banner Header */}
            <div className="border-b border-slate-200 p-5 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="space-y-1 max-w-3xl">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-mono tabular-nums text-emerald-800 font-semibold">
                    <span>{isAr ? `الفصل ${activeAct.code}` : `ACT ${activeAct.code}`}</span>
                    <span aria-hidden="true" className="text-slate-400">
                      ·
                    </span>
                    <span className="font-sans">
                      {formatNumberEn(activeAct.cast.length)}{' '}
                      {isAr ? 'لاعبين مشاركين' : 'participating roles'}
                    </span>
                    {activeActorParticipatesInCurrentAct && (
                      <>
                        <span aria-hidden="true" className="text-slate-400">
                          ·
                        </span>
                        <span className="font-sans text-emerald-800">
                          {isAr ? 'دورك الحالي ينفذ مهاماً هنا' : 'Your active role acts here'}
                        </span>
                      </>
                    )}
                  </div>
                  <h4 className="text-base font-semibold text-slate-900">
                    {isAr ? activeAct.titleAr : activeAct.titleEn}
                  </h4>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {isAr ? activeAct.dramaCueAr : activeAct.dramaCueEn}
                  </p>
                </div>

                {onOpenWorkspace && visibleWorkspaces.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {visibleWorkspaces.map((ws) => (
                      <button
                        key={ws.tab}
                        type="button"
                        onClick={() => onOpenWorkspace(ws.tab)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                      >
                        <ExternalLink className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
                        <span>{isAr ? ws.labelAr : ws.labelEn}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Decree 501 Gates & Thresholds */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 pt-2 border-t border-slate-100">
                {(isAr ? activeAct.decreeGatesAr : activeAct.decreeGatesEn).map((gate, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-xs text-slate-700">
                    <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" aria-hidden="true" />
                    <span className="leading-relaxed">{gate}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Cast Breakdown Grid (Hairline Divided) */}
            <div className="p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {isAr
                    ? 'توزيع المهام على اللاعبين في هذا الفصل (انقر على أي دور لعرض بطاقته الكاملة)'
                    : 'Cast Responsibilities in This Act (Click any role to inspect full dossier)'}
                </h5>
              </div>

              <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                {activeAct.cast.map((member) => {
                  const dossier = ROLE_DOSSIERS.find((d) => d.role === member.role);
                  const roleLabel = ROLE_LABELS[member.role];
                  const isMyRole = member.role === effectiveActiveRole;
                  return (
                    <div
                      key={member.role}
                      className={`p-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start ${
                        isMyRole ? 'bg-emerald-50/50' : 'bg-white'
                      }`}
                    >
                      <div className="lg:col-span-4 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => inspectRoleFromAct(member.role)}
                            className="text-sm font-semibold text-emerald-900 hover:underline text-start"
                          >
                            {isAr ? roleLabel?.ar || member.role : roleLabel?.en || member.role}
                          </button>
                          {isMyRole && (
                            <span className="text-[11px] font-semibold text-emerald-800">
                              · {isAr ? 'دورك الحالي' : 'Active'}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] font-mono text-slate-500">
                          {member.role}
                          {dossier && (
                            <>
                              {' '}
                              ·{' '}
                              {isAr
                                ? SCOPE_LABELS[dossier.scopeLevel].ar
                                : SCOPE_LABELS[dossier.scopeLevel].en}
                            </>
                          )}
                          {dossier?.isTemporary && (
                            <span className="text-amber-800 font-sans font-medium">
                              {' '}
                              · {isAr ? 'مؤقت (expiresAt)' : 'Temporary'}
                            </span>
                          )}
                          {dossier?.isReadOnly && (
                            <span className="text-amber-800 font-sans font-medium">
                              {' '}
                              · {isAr ? 'قراءة فقط' : 'Read-Only'}
                            </span>
                          )}
                        </div>
                        <div className="text-xs font-medium text-slate-800 pt-0.5">
                          {isAr ? member.sceneTitleAr : member.sceneTitleEn}
                        </div>
                      </div>

                      <div className="lg:col-span-8">
                        <ul className="space-y-1.5 text-xs text-slate-700">
                          {(isAr ? member.tasksAr : member.tasksEn).map((task, tIdx) => (
                            <li key={tIdx} className="flex items-start gap-2">
                              <CheckCircle2
                                className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5"
                                aria-hidden="true"
                              />
                              <span className="leading-relaxed">{task}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Lifecycle States & Backend Transitions + SoD Red Lines */}
            <div className="border-t border-slate-200 bg-slate-50/70 p-5 grid grid-cols-1 lg:grid-cols-2 gap-5">
              {/* States & Transitions */}
              <div className="space-y-3">
                <h5 className="text-xs font-semibold text-slate-800">
                  {isAr
                    ? 'حالات الطالب والانتقالات المفعّلة في هذا الفصل'
                    : 'Student Lifecycle States & Authorized Transitions'}
                </h5>

                {activeAct.states.length === 0 ? (
                  <p className="text-xs text-slate-600">
                    {isAr
                      ? 'فصل تحضيري للبنية المؤسسية وقواعد النظام ولا ينقل حالة طالب فردية.'
                      : 'Institutional setup stage prior to individual student lifecycle transitions.'}
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    <div className="text-xs text-slate-700 leading-relaxed">
                      <span className="font-medium text-slate-900">
                        {isAr ? 'الحالات المشمولة:' : 'States in Act:'}{' '}
                      </span>
                      {activeAct.states
                        .map((st) =>
                          isAr ? LIFECYCLE_LABELS[st]?.ar || st : LIFECYCLE_LABELS[st]?.en || st
                        )
                        .join(' · ')}
                    </div>

                    {activeActTransitions.length > 0 && (
                      <div className="divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
                        {activeActTransitions.map((tr) => (
                          <div key={tr.eventName} className="p-2.5 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {isAr ? tr.labelAr : tr.labelEn}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                {tr.eventName}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                              <span className="font-medium">
                                {tr.fromStates
                                  .map((s) =>
                                    isAr ? LIFECYCLE_LABELS[s]?.ar || s : LIFECYCLE_LABELS[s]?.en || s
                                  )
                                  .join(' / ')}
                              </span>
                              <DirectionArrow className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                              <span className="font-semibold text-emerald-800">
                                {isAr
                                  ? LIFECYCLE_LABELS[tr.nextState]?.ar || tr.nextState
                                  : LIFECYCLE_LABELS[tr.nextState]?.en || tr.nextState}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {isAr ? 'المخوّلون:' : 'Authorized:'}{' '}
                              {tr.allowedRoles
                                .map((rc) => (isAr ? ROLE_LABELS[rc]?.ar || rc : ROLE_LABELS[rc]?.en || rc))
                                .join(' · ')}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* SoD Red Lines */}
              <div className="space-y-3">
                <h5 className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                  <Ban className="w-3.5 h-3.5 text-red-700 shrink-0" aria-hidden="true" />
                  <span>
                    {isAr
                      ? 'الخطوط الحمراء وفصل السلطات (HTTP 403 / 423)'
                      : 'Separation of Powers Red Lines (HTTP 403 / 423)'}
                  </span>
                </h5>
                <div className="rounded-md border border-red-200 bg-white p-3.5 space-y-2">
                  {(isAr ? activeAct.redLinesAr : activeAct.redLinesEn).map((line, i) => (
                    <div key={i} className="flex items-start gap-2 text-xs text-slate-800">
                      <Lock className="w-3.5 h-3.5 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
                      <span className="leading-relaxed">{line}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* LENS 2: 13-ROLE SPOTLIGHT & PERMISSION/RED-LINE EXPLORER */}
      {lens === 'roles' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Role Cast Directory */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 p-3.5 space-y-2.5">
              <div className="relative">
                <Search
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                />
                <input
                  type="text"
                  value={roleSearch}
                  onChange={(e) => setRoleSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم الدور أو الكود...' : 'Search role title or code...'}
                  aria-label={isAr ? 'ابحث باسم الدور أو الكود' : 'Search role title or code'}
                  className="w-full rounded-md border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
                {roleSearch && (
                  <button
                    type="button"
                    onClick={() => setRoleSearch('')}
                    aria-label={isAr ? 'مسح البحث' : 'Clear role search'}
                    className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                  >
                    <X className="w-3 h-3" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
                {(
                  [
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                    { id: 'ACADEMIC', ar: 'الأكاديمي', en: 'Academic' },
                    { id: 'COMMITTEES', ar: 'اللجان', en: 'Committees' },
                    { id: 'FINANCE', ar: 'المالية', en: 'Finance' },
                    { id: 'TECH_OVERSIGHT', ar: 'التقني والرقابة', en: 'Tech & QA' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={pillarFilter === p.id}
                    onClick={() => setPillarFilter(p.id)}
                    className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                      pillarFilter === p.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-700 hover:text-slate-900'
                    }`}
                  >
                    {isAr ? p.ar : p.en}
                  </button>
                ))}
              </div>
            </div>

            <div className="divide-y divide-slate-200 max-h-[600px] overflow-y-auto">
              {filteredRoles.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {isAr ? 'لا توجد أدوار مطابقة لبحثك.' : 'No roles match your current filter.'}
                </div>
              ) : (
                filteredRoles.map((d) => {
                  const lbl = ROLE_LABELS[d.role];
                  const live = roleLiveMap.get(d.role);
                  const isSelected = d.role === activeDossier.role;
                  const isMyRole = d.role === effectiveActiveRole;
                  const actsCount = LIFECYCLE_ACTS.filter((a) =>
                    a.cast.some((c) => c.role === d.role)
                  ).length;

                  return (
                    <button
                      key={d.role}
                      type="button"
                      onClick={() => setSelectedRole(d.role)}
                      className={`w-full text-start p-3.5 transition-colors flex flex-col gap-1 ${
                        isSelected
                          ? 'bg-emerald-50/80'
                          : 'bg-white hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-slate-900">
                          {isAr ? live?.nameAr || lbl?.ar || d.role : live?.nameEn || lbl?.en || d.role}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-emerald-800">
                          {formatNumberEn(actsCount)} {isAr ? 'فصول' : 'acts'}
                          {isMyRole ? ` · ${isAr ? 'أنت' : 'Active'}` : ''}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-600">
                        {isAr ? d.archTypeAr : d.archTypeEn}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 tabular-nums">
                        {d.role} ·{' '}
                        {isAr ? SCOPE_LABELS[d.scopeLevel].ar : SCOPE_LABELS[d.scopeLevel].en}
                        {d.isTemporary ? ` · ${isAr ? 'مؤقت' : 'Temporary'}` : ''}
                        {d.isReadOnly ? ` · ${isAr ? 'قراءة فقط' : 'Read-Only'}` : ''}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Selected Role Dossier Detail */}
          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
            {(() => {
              const live = roleLiveMap.get(activeDossier.role);
              const lbl = ROLE_LABELS[activeDossier.role];
              const isMyRole = activeDossier.role === effectiveActiveRole;

              return (
                <>
                  <div className="border-b border-slate-200 p-5 space-y-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-emerald-800">
                          <span>
                            {isAr
                              ? PILLAR_LABELS[activeDossier.pillar].ar
                              : PILLAR_LABELS[activeDossier.pillar].en}
                          </span>
                          <span aria-hidden="true" className="text-slate-400">
                            ·
                          </span>
                          <span>
                            {isAr ? activeDossier.archTypeAr : activeDossier.archTypeEn}
                          </span>
                          {isMyRole && (
                            <>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span className="font-semibold">
                                {isAr ? 'دور جلستك الحالية' : 'Your Active Role'}
                              </span>
                            </>
                          )}
                        </div>
                        <h4 className="text-lg font-semibold text-slate-900">
                          {isAr
                            ? live?.nameAr || lbl?.ar || activeDossier.role
                            : live?.nameEn || lbl?.en || activeDossier.role}
                        </h4>
                        <div className="text-xs font-mono text-slate-600 tabular-nums">
                          {activeDossier.role} ·{' '}
                          {isAr ? activeDossier.scopeNoteAr : activeDossier.scopeNoteEn}
                          {live && (
                            <>
                              {' '}
                              · {formatNumberEn(live.permissionCount)}{' '}
                              {isAr ? 'صلاحية' : 'perms'} · {formatNumberEn(live.usersCount)}{' '}
                              {isAr ? 'مستخدم' : 'users'}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-medium">
                        {activeDossier.isTemporary && (
                          <span className="inline-flex items-center gap-1 text-amber-800">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'صلاحية مؤقتة بانتهاء expiresAt' : 'Expiring Mandate'}</span>
                          </span>
                        )}
                        {activeDossier.isReadOnly && (
                          <span className="inline-flex items-center gap-1 text-amber-800">
                            <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'مقيد بالقراءة 403' : 'Strict 403 Read-Only'}</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-slate-700 leading-relaxed pt-1">
                      {isAr ? activeDossier.summaryAr : activeDossier.summaryEn}
                    </p>
                  </div>

                  {/* Acts Played by This Role */}
                  <div className="border-b border-slate-200 p-5 space-y-2.5">
                    <div className="text-xs font-semibold text-slate-800">
                      {isAr
                        ? 'فصول دورة الحياة التي ينشط فيها هذا الدور (اضغط للانتقال للمشهد)'
                        : 'Lifecycle Acts Where This Role Acts (Click to jump to scene)'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {activeDossierActs.map((act) => (
                        <button
                          key={act.id}
                          type="button"
                          onClick={() => inspectActFromRole(act.id)}
                          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 hover:bg-emerald-50 hover:border-emerald-300 hover:text-emerald-900 whitespace-nowrap shrink-0"
                        >
                          <span className="font-mono text-[11px] text-emerald-800 font-semibold">
                            {act.code}
                          </span>
                          <span>{isAr ? act.shortAr : act.shortEn}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Powers & Red Lines */}
                  <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x rtl:md:divide-x-reverse divide-slate-200 border-b border-slate-200">
                    <div className="p-5 space-y-2.5">
                      <h5 className="text-xs font-semibold text-emerald-900 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
                        <span>{isAr ? 'الصلاحيات والمهام التنفيذية' : 'Authorized Operations'}</span>
                      </h5>
                      <ul className="space-y-2 text-xs text-slate-700">
                        {(isAr
                          ? activeDossier.primaryPowersAr
                          : activeDossier.primaryPowersEn
                        ).map((p, idx) => (
                          <li key={idx} className="leading-relaxed">
                            · {p}
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="p-5 space-y-2.5 bg-red-50/20">
                      <h5 className="text-xs font-semibold text-red-900 flex items-center gap-1.5">
                        <Ban className="w-3.5 h-3.5 text-red-700 shrink-0" aria-hidden="true" />
                        <span>
                          {isAr ? 'المحظورات والخطوط الحمراء (403 SoD)' : 'Forbidden Red Lines (403 SoD)'}
                        </span>
                      </h5>
                      <ul className="space-y-2 text-xs text-slate-800">
                        {(isAr ? activeDossier.redLinesAr : activeDossier.redLinesEn).map(
                          (rl, idx) => (
                            <li key={idx} className="leading-relaxed">
                              · {rl}
                            </li>
                          )
                        )}
                      </ul>
                    </div>
                  </div>

                  {/* Lifecycle State Transitions Owned by This Role */}
                  <div className="p-5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <h5 className="text-xs font-semibold text-slate-800">
                        {isAr
                          ? 'انتقالات دورة حياة الطالب المخوّلة لهذا الدور'
                          : 'Authorized Student Lifecycle Transitions'}
                      </h5>
                      <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                        {formatNumberEn(activeDossierTransitions.length)}{' '}
                        {isAr ? 'انتقال' : 'transitions'}
                      </span>
                    </div>

                    {activeDossierTransitions.length === 0 ? (
                      <p className="text-xs text-slate-500">
                        {isAr
                          ? 'لا ينفذ هذا الدور انتقالات مباشرة لحالة القيد العامة؛ مهامه محصورة في السجلات التشغيلية أو الرقابية أعلاه.'
                          : 'This role does not directly trigger top-level StudentLifecycleState transitions; its duties are operational or oversight-scoped above.'}
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-200 rounded-md border border-slate-200">
                        {activeDossierTransitions.map((tr) => (
                          <div key={tr.eventName} className="p-3 text-xs space-y-1">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-semibold text-slate-900">
                                {isAr ? tr.labelAr : tr.labelEn}
                              </span>
                              <span className="font-mono text-[10px] text-slate-500">
                                {tr.eventName}
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                              <span>
                                {tr.fromStates
                                  .map((s) =>
                                    isAr ? LIFECYCLE_LABELS[s]?.ar || s : LIFECYCLE_LABELS[s]?.en || s
                                  )
                                  .join(' / ')}
                              </span>
                              <DirectionArrow className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                              <span className="font-semibold text-emerald-800">
                                {isAr
                                  ? LIFECYCLE_LABELS[tr.nextState]?.ar || tr.nextState
                                  : LIFECYCLE_LABELS[tr.nextState]?.en || tr.nextState}
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </>
              );
            })()}
          </div>
        </div>
      )}
    </div>
  );
};
