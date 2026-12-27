import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Ban,
  BookCheck,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Coins,
  Download,
  Eye,
  FileSearch,
  Lock,
  Play,
  RotateCcw,
  Scale,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS, UI_TEXT } from '../../i18n/translations';
import { AuditLogEntry, RoleCode } from '../../types/sis';
import { downloadCsv } from '../../utils/export';
import { formatDateEn, formatNumberEn } from '../../utils/numbers';
import {
  canPerformAction,
  getEffectiveRoleCode,
  isActiveRoleExpired,
  isReadOnlyActor,
} from '../../utils/rbac';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import {
  LifecycleRolePlaybook,
  PlaybookWorkspaceTarget,
} from './LifecycleRolePlaybook';

interface ComplianceResultItem {
  id: string;
  suite: string;
  titleAr: string;
  titleEn: string;
  passed: boolean;
  details: string;
}

interface GovernancePostureSummary {
  totalRoles: number;
  systemRolesCount: number;
  customRolesCount: number;
  readOnlyRolesCount: number;
  totalPermissionsCount: number;
  customPermissionsCount: number;
  activeUsersCount: number;
  suspendedUsersCount: number;
  privilegedUsersCount: number;
  privilegedMfaUsersCount: number;
  activeOverridesCount: number;
  expiringSoonRolesCount: number;
  expiredRolesCount: number;
  auditLogsCount: number;
  immutableTriggersCount: number;
  requirePrivilegedMfa?: boolean;
}

interface GovernanceRoleSummary {
  code: string;
  nameAr: string;
  nameEn: string;
  category: string;
  isSystem: boolean;
  isReadOnly: boolean;
  baseRoleCode: string | null;
  permissionCount: number;
  usersCount: number;
}

interface GovernancePostureData {
  summary: GovernancePostureSummary;
  rolesSummary: GovernanceRoleSummary[];
}

type GovernanceTab = 'matrix' | 'playbook' | 'compliance' | 'audit';
type PillarFilter = 'ALL' | 'ACADEMIC' | 'COMMITTEES' | 'FINANCE' | 'TECH_OVERSIGHT';

interface GovernanceAuditViewProps {
  canOpenWorkspace?: (tab: PlaybookWorkspaceTarget) => boolean;
  onOpenWorkspace?: (tab: PlaybookWorkspaceTarget) => void;
}

interface RoleGovernanceSpec {
  role: string;
  pillar: Exclude<PillarFilter, 'ALL'>;
  scopeAr: string;
  scopeEn: string;
  gradesPowerAr: string;
  gradesPowerEn: string;
  lifecyclePowerAr: string;
  lifecyclePowerEn: string;
  financePowerAr: string;
  financePowerEn: string;
  adminPowerAr: string;
  adminPowerEn: string;
  guardrailAr: string;
  guardrailEn: string;
}

const ROLE_GOVERNANCE_SPECS: RoleGovernanceSpec[] = [
  {
    role: RoleCode.UNIVERSITY_VP_ACADEMIC,
    pillar: 'ACADEMIC',
    scopeAr: 'نطاق الجامعة',
    scopeEn: 'University',
    gradesPowerAr: 'قراءة وكشوف رسمية',
    gradesPowerEn: 'Read & Official Rosters',
    lifecyclePowerAr: 'تخرج / قرارات عليا',
    lifecyclePowerEn: 'Graduation / Executive',
    financePowerAr: 'مقروء فقط (محجوب مالياً)',
    financePowerEn: 'Denied (Financial Isolation)',
    adminPowerAr: 'ممنوع (تقني فقط)',
    adminPowerEn: 'Denied (Tech Admin Only)',
    guardrailAr: 'لا يتدخل في الرصد الأولي أو الحجز المالي أو حكم المناقشة',
    guardrailEn: 'Blocked from course grade entry, financial holds & defense verdicts',
  },
  {
    role: RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    pillar: 'ACADEMIC',
    scopeAr: 'نطاق الجامعة',
    scopeEn: 'University',
    gradesPowerAr: 'فتح مراجعة موضوعية',
    gradesPowerEn: 'Open Objective Review',
    lifecyclePowerAr: 'اعتماد مسار / رسائل / لجان / قبول عام',
    lifecyclePowerEn: 'Lifecycle / Theses / Committees / Public Portal',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'عرض الهيكلة والمعايير',
    adminPowerEn: 'Read Org & Parameters',
    guardrailAr: 'يفتح التظلم ولا يبت فيه، ولا يصدر حكم المناقشة منفرداً',
    guardrailEn: 'Two-key appeal (opens only); separated from defense verdict & tech admin',
  },
  {
    role: RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    pillar: 'ACADEMIC',
    scopeAr: 'نطاق الكلية فقط',
    scopeEn: 'College Scoped',
    gradesPowerAr: 'قفل نهائي (423) وفتح مراجعة',
    gradesPowerEn: 'Final Lock (423) & Open Appeal',
    lifecyclePowerAr: 'اعتماد حالات ورسائل الكلية',
    lifecyclePowerEn: 'College Lifecycle & Committees',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'عزل كليات + منع القفل إذا كان راصداً أو منسقاً',
    guardrailEn: 'College isolated + Maker-Checker anti-self-lock',
  },
  {
    role: RoleCode.HEAD_OF_DEPARTMENT,
    pillar: 'ACADEMIC',
    scopeAr: 'نطاق القسم فقط',
    scopeEn: 'Department Scoped',
    gradesPowerAr: 'اعتماد المستوى الثاني (القسم)',
    gradesPowerEn: 'Tier-2 Dept. Approval',
    lifecyclePowerAr: 'قيادة القسم / إيقاف القيد / الاستلال / الشامل',
    lifecyclePowerEn: 'Dept Governance / Suspensions / PhD Gate / Theses',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'جدولة وتكليف القسم فقط',
    adminPowerEn: 'Dept Scheduling & Duties',
    guardrailAr: 'عزل أفقي (403 على قسم آخر) + فصل السلطات عن القفل واللجان',
    guardrailEn: 'Horizontal dept isolation (403) + SoD isolated from college lock & defense verdicts',
  },
  {
    role: RoleCode.GRAD_REGISTRAR,
    pillar: 'ACADEMIC',
    scopeAr: 'نطاق الكلية فقط',
    scopeEn: 'College Scoped',
    gradesPowerAr: 'قراءة + كشوف رسمية',
    gradesPowerEn: 'Read & Official Transcripts',
    lifecyclePowerAr: 'تسجيل مقررات / قيد / إتاحة القبول العام',
    lifecyclePowerEn: 'Enrollments / Registry / Public Portal',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'إداري تسجيل — ممنوع من الدرجات أو المقررات أو الحضور أو لوحة الحوكمة',
    guardrailEn: 'Registry-only: zero grades, courses, attendance, or audit-posture rights',
  },
  {
    role: RoleCode.COURSE_INSTRUCTOR,
    pillar: 'ACADEMIC',
    scopeAr: 'المقررات المسندة فقط',
    scopeEn: 'Assigned Courses Only',
    gradesPowerAr: 'رصد وإحالة جماعية (المستوى 1)',
    gradesPowerEn: 'Tier-1 Score Entry & Submit',
    lifecyclePowerAr: 'ممنوع',
    lifecyclePowerEn: 'Denied',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'عزل مقرر + يتوقف تعديله فور الإحالة والقفل (423)',
    guardrailEn: 'Course scoped + blocked once submitted or locked (423)',
  },
  {
    role: RoleCode.ACADEMIC_SUPERVISOR,
    pillar: 'ACADEMIC',
    scopeAr: 'الرسائل المسندة فقط',
    scopeEn: 'Assigned Theses Only',
    gradesPowerAr: 'ممنوع',
    gradesPowerEn: 'Denied',
    lifecyclePowerAr: 'تقارير دورية وفحص استلال',
    lifecyclePowerEn: 'Periodic Reports & Plagiarism',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'لا يجيز الرسالة منفرداً (يحيلها للجنة المناقشة)',
    guardrailEn: 'Cannot issue defense verdict alone',
  },
  {
    role: RoleCode.GRADE_REVIEW_COMMITTEE,
    pillar: 'COMMITTEES',
    scopeAr: 'نطاق الكلية (مؤقت)',
    scopeEn: 'College (Temporary)',
    gradesPowerAr: 'البت في المراجعة الموضوعية فقط',
    gradesPowerEn: 'Commit Objective Review Only',
    lifecyclePowerAr: 'ممنوع',
    lifecyclePowerEn: 'Denied',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'فصل ثنائي (لا يفتح التظلم) + تاريخ انتهاء expiresAt',
    guardrailEn: 'Two-key appeal + temporary expiresAt enforced',
  },
  {
    role: RoleCode.DEFENSE_COMMITTEE,
    pillar: 'COMMITTEES',
    scopeAr: 'الرسالة المعينة (مؤقت)',
    scopeEn: 'Assigned Thesis (Temporary)',
    gradesPowerAr: 'ممنوع',
    gradesPowerEn: 'Denied',
    lifecyclePowerAr: 'إقرار حكم المناقشة فقط',
    lifecyclePowerEn: 'Record Defense Verdict Only',
    financePowerAr: 'ممنوع',
    financePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'رفض تلقائي 403 عند انتهاء صلاحية العضوية (expiresAt)',
    guardrailEn: 'Auto-blocked 403 when appointment expiresAt lapses',
  },
  {
    role: RoleCode.FINANCE_OFFICER,
    pillar: 'FINANCE',
    scopeAr: 'نطاق الجامعة (مالي)',
    scopeEn: 'University (Finance)',
    gradesPowerAr: 'ممنوع (عزل مالي عن الدرجات)',
    financePowerAr: 'سلطة حصرية: فرض/رفع الحجز المالي',
    financePowerEn: 'Exclusive: Set/Clear Financial Hold',
    gradesPowerEn: 'Denied (Finance/Grade Split)',
    lifecyclePowerAr: 'ممنوع',
    lifecyclePowerEn: 'Denied',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'الحجز يحجب المعدل تلقائياً دون مساس بسجلات الدرجات',
    guardrailEn: 'Financial hold masks GPA; zero academic mutation rights',
  },
  {
    role: RoleCode.SYSTEM_ADMIN,
    pillar: 'TECH_OVERSIGHT',
    scopeAr: 'نطاق الجامعة (تقني)',
    scopeEn: 'University (Technical)',
    gradesPowerAr: 'محظور (403 فصل السلطات)',
    gradesPowerEn: 'Blocked (403 SoD Guard)',
    lifecyclePowerAr: 'محظور (403 فصل السلطات)',
    lifecyclePowerEn: 'Blocked (403 SoD Guard)',
    financePowerAr: 'محظور (403 فصل السلطات)',
    financePowerEn: 'Blocked (403 SoD Guard)',
    adminPowerAr: 'حصرية: الهيكلة، المستخدمون، المعايير (دون الجودة أو القبول العام)',
    adminPowerEn: 'Exclusive: Org, Users, Params (No QA Reports/Public Portal)',
    guardrailAr: 'السلطة التقنية مفصولة عن الدرجات والمالية واللجان وتقارير الجودة والقبول العام',
    guardrailEn: 'Tech admin strictly separated from grades, finance, verdicts, QA reports & admissions',
  },
  {
    role: RoleCode.QUALITY_ASSURANCE_OFFICER,
    pillar: 'TECH_OVERSIGHT',
    scopeAr: 'نطاق الجامعة (رقابي + ملفات الجودة)',
    scopeEn: 'University (Audit & QA Workspace)',
    gradesPowerAr: 'قراءة وتدقيق فقط (403 كتابة)',
    gradesPowerEn: 'Read-Only Audit (403 Writes)',
    lifecyclePowerAr: 'قراءة ومراقبة فقط',
    lifecyclePowerEn: 'Read-Only Monitoring',
    financePowerAr: 'قراءة الحالة فقط',
    financePowerEn: 'Read Status Only',
    adminPowerAr: 'أدلة واستبيانات وتقارير الجودة فقط',
    adminPowerEn: 'QA Evidence, Surveys & NCQAAA Reports Only',
    guardrailAr: 'حظر صارم 403 QA_READ_ONLY على كافة السجلات الأكاديمية والمالية والإدارية؛ الكتابة محصورة في الأدلة والاستبيانات',
    guardrailEn: 'Strict 403 QA_READ_ONLY on all academic, grade, finance & admin routes; writes scoped to QA Evidence & Surveys only',
  },
  {
    role: RoleCode.GRADUATE_STUDENT,
    pillar: 'TECH_OVERSIGHT',
    scopeAr: 'ملفه الشخصي فقط',
    scopeEn: 'Own Record Only',
    gradesPowerAr: 'عرض درجاته (محجوب عند الحجز)',
    gradesPowerEn: 'View Own Grades (Masked on Hold)',
    lifecyclePowerAr: 'تسجيل مقرر + تقديم طلبات إلكترونية',
    lifecyclePowerEn: 'Course Reg + Submit E-Requests',
    financePowerAr: 'ممنوع (عرض الحالة فقط)',
    financePowerEn: 'Denied (View Hold Notice)',
    adminPowerAr: 'ممنوع',
    adminPowerEn: 'Denied',
    guardrailAr: 'عزل كامل 403 STUDENT_ISOLATION عن ملفات الطلبة الآخرين',
    guardrailEn: 'Strict 403 STUDENT_ISOLATION from other student records',
  },
];

export const GovernanceAuditView: React.FC<GovernanceAuditViewProps> = ({
  canOpenWorkspace,
  onOpenWorkspace,
}) => {
  const { locale, actor, apiFetch, publicData } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [subTab, setSubTab] = useState<GovernanceTab>('matrix');
  const [externalRoleFocus, setExternalRoleFocus] = useState<{
    role: RoleCode;
    nonce: number;
  } | null>(null);
  const [pillarFilter, setPillarFilter] = useState<PillarFilter>('ALL');
  const [matrixSearch, setMatrixSearch] = useState('');

  const [posture, setPosture] = useState<GovernancePostureData | null>(null);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [searchQ, setSearchQ] = useState('');
  const [roleFilter, setRoleFilter] = useState('');
  const [entityFilter, setEntityFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [testResults, setTestResults] = useState<{
    passedCount: number;
    totalCount: number;
    results: ComplianceResultItem[];
  } | null>(null);
  const [testError, setTestError] = useState('');
  const [runningTests, setRunningTests] = useState(false);

  const loadPosture = useCallback(async () => {
    if (!actor) return;
    const res = await apiFetch<GovernancePostureData>('/api/v1/grad-studies/governance/posture');
    if (res.ok) {
      setPosture(res.data);
    }
  }, [actor, apiFetch]);

  const loadLogs = useCallback(async () => {
    if (!actor) return;
    const params = new URLSearchParams();
    if (searchQ.trim()) params.set('q', searchQ.trim());
    if (roleFilter) params.set('role', roleFilter);
    if (entityFilter) params.set('entityType', entityFilter);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);

    const qs = params.toString();
    const res = await apiFetch<{ logs: AuditLogEntry[] }>(
      `/api/v1/grad-studies/audit-logs${qs ? `?${qs}` : ''}`
    );
    if (res.ok) {
      setLogs(res.data.logs);
    }
  }, [actor, apiFetch, dateFrom, dateTo, entityFilter, roleFilter, searchQ]);

  useEffect(() => {
    loadPosture();
  }, [loadPosture]);

  useEffect(() => {
    loadLogs();
  }, [loadLogs]);

  const handleRunTests = async () => {
    setTestError('');
    setRunningTests(true);
    const res = await apiFetch<{
      passedCount: number;
      totalCount: number;
      results: ComplianceResultItem[];
    }>('/api/v1/grad-studies/compliance-tests/run', { method: 'POST' });
    setRunningTests(false);
    if (!res.ok) {
      setTestError(res.errorMessage || 'Unauthorized to run compliance suite');
      return;
    }
    setTestResults(res.data);
    setSubTab('compliance');
  };

  const canRunComplianceSuite = canPerformAction(
    actor,
    [
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.SYSTEM_ADMIN,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ],
    'AUDIT_COMPLIANCE_VIEW',
    { allowQaWorkspaceMutation: true }
  );

  const activeRoleRecord = useMemo(() => {
    if (!actor) return undefined;
    return (actor.roles ?? []).find((r) => r.roleCode === actor.activeRole);
  }, [actor]);

  const activeOverridesSummary = useMemo(() => {
    if (!actor?.permissionOverrides) return { allow: 0, deny: 0 };
    const nowMs = Date.now();
    let allow = 0;
    let deny = 0;
    for (const ov of actor.permissionOverrides) {
      if (ov.expiresAt && new Date(ov.expiresAt).getTime() <= nowMs) continue;
      if (ov.effect === 'ALLOW') allow += 1;
      else if (ov.effect === 'DENY') deny += 1;
    }
    return { allow, deny };
  }, [actor]);

  const activeRoleSpec = useMemo(() => {
    if (!actor) return undefined;
    const direct = ROLE_GOVERNANCE_SPECS.find((s) => s.role === actor.activeRole);
    if (direct) return direct;
    const effectiveCode = getEffectiveRoleCode(actor);
    const derived = ROLE_GOVERNANCE_SPECS.find((s) => s.role === effectiveCode);
    if (derived) return derived;
    return undefined;
  }, [actor]);

  const mergedMatrixRows = useMemo(() => {
    const summaryMap = new Map<string, GovernanceRoleSummary>(
      (posture?.rolesSummary ?? []).map((r) => [r.code, r])
    );

    const rows = ROLE_GOVERNANCE_SPECS.map((spec) => {
      const live = summaryMap.get(spec.role);
      const staticLbl = ROLE_LABELS[spec.role as RoleCode];
      return {
        ...spec,
        nameAr: live?.nameAr || staticLbl?.ar || spec.role,
        nameEn: live?.nameEn || staticLbl?.en || spec.role,
        isSystem: live ? live.isSystem : true,
        isReadOnly: live ? live.isReadOnly : spec.role === RoleCode.QUALITY_ASSURANCE_OFFICER,
        baseRoleCode: live?.baseRoleCode ?? null,
        permissionCount: live?.permissionCount ?? null,
        usersCount: live?.usersCount ?? null,
      };
    });

    const specSet = new Set(ROLE_GOVERNANCE_SPECS.map((s) => s.role));
    for (const live of posture?.rolesSummary ?? []) {
      if (specSet.has(live.code)) continue;
      const baseSpec = live.baseRoleCode
        ? ROLE_GOVERNANCE_SPECS.find((s) => s.role === live.baseRoleCode)
        : undefined;
      const pillar: Exclude<PillarFilter, 'ALL'> = baseSpec
        ? baseSpec.pillar
        : live.category === 'FINANCE'
          ? 'FINANCE'
          : live.category === 'ADMIN' || live.category === 'GOVERNANCE'
            ? 'TECH_OVERSIGHT'
            : 'ACADEMIC';

      rows.push({
        role: live.code,
        pillar,
        nameAr: live.nameAr,
        nameEn: live.nameEn,
        isSystem: live.isSystem,
        isReadOnly: live.isReadOnly,
        baseRoleCode: live.baseRoleCode,
        permissionCount: live.permissionCount,
        usersCount: live.usersCount,
        scopeAr: baseSpec ? baseSpec.scopeAr : 'حسب النطاق المخصص',
        scopeEn: baseSpec ? baseSpec.scopeEn : 'Assigned Scope',
        gradesPowerAr: live.isReadOnly
          ? 'قراءة فقط (403 كتابة)'
          : baseSpec
            ? baseSpec.gradesPowerAr
            : 'وفق مصفوفة الصلاحيات الممنوحة',
        gradesPowerEn: live.isReadOnly
          ? 'Read-Only (403 Writes)'
          : baseSpec
            ? baseSpec.gradesPowerEn
            : 'By explicit role permissions',
        lifecyclePowerAr: baseSpec ? baseSpec.lifecyclePowerAr : 'وفق الصلاحيات الممنوحة',
        lifecyclePowerEn: baseSpec ? baseSpec.lifecyclePowerEn : 'By explicit permissions',
        financePowerAr: baseSpec ? baseSpec.financePowerAr : 'وفق الصلاحيات الممنوحة',
        financePowerEn: baseSpec ? baseSpec.financePowerEn : 'By explicit permissions',
        adminPowerAr: baseSpec ? baseSpec.adminPowerAr : 'وفق الصلاحيات الممنوحة',
        adminPowerEn: baseSpec ? baseSpec.adminPowerEn : 'By explicit permissions',
        guardrailAr: live.isReadOnly
          ? 'دور مخصص مقيد بالقراءة فقط (403)'
          : live.baseRoleCode
            ? `دور مخصص مشتق من ${live.baseRoleCode} ويرث قيوده الوقائية`
            : 'دور مخصص مستقل يخضع للعزل الأفقي ومصفوفة الصلاحيات الصريحة',
        guardrailEn: live.isReadOnly
          ? 'Custom read-only role strictly blocked from mutations (403)'
          : live.baseRoleCode
            ? `Custom role inheriting scope & guardrails from ${live.baseRoleCode}`
            : 'Standalone custom role governed by explicit permissions & scopes',
      });
    }

    return rows;
  }, [posture?.rolesSummary]);
  const roleFilterOptions: SearchableOption[] = useMemo(() => {
    const map = new Map<string, SearchableOption>();
    Object.values(RoleCode).forEach((rc) => {
      map.set(rc, {
        value: rc,
        code: rc,
        label: isAr ? ROLE_LABELS[rc]?.ar || rc : ROLE_LABELS[rc]?.en || rc,
        keywords: `${ROLE_LABELS[rc]?.ar || ''} ${ROLE_LABELS[rc]?.en || ''} ${rc}`,
      });
    });
    (publicData?.rolesCatalog ?? []).forEach((r) => {
      map.set(r.code, {
        value: r.code,
        code: r.code,
        label: isAr ? r.nameAr : r.nameEn,
        keywords: `${r.nameAr} ${r.nameEn} ${r.code}`,
      });
    });
    return [{ value: '', label: isAr ? 'كل الأدوار' : 'All Roles' }, ...Array.from(map.values())];
  }, [isAr, publicData?.rolesCatalog]);

  const entityFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل الكيانات' : 'All Entities' },
      ...[
        'AcademicTerm',
        'GraduateArchive',
        'Grade',
        'Course',
        'Student',
        'CourseEnrollment',
        'Thesis',
        'DocumentVerification',
        'SystemConfig',
        'User',
        'Role',
        'Permission',
        'RolePermission',
        'UserPermissionOverride',
        'College',
        'Department',
        'AcademicProgram',
        'MfaDevice',
      ].map((ent) => ({
        value: ent,
        code: ent,
        label: ent,
      })),
    ],
    [isAr]
  );

  const filteredSpecs = useMemo(() => {
    const q = matrixSearch.trim().toLowerCase();
    return mergedMatrixRows.filter((s) => {
      if (pillarFilter !== 'ALL' && s.pillar !== pillarFilter) return false;
      if (!q) return true;
      return [
        s.role,
        s.nameAr,
        s.nameEn,
        s.baseRoleCode,
        s.scopeAr,
        s.scopeEn,
        s.gradesPowerAr,
        s.gradesPowerEn,
        s.lifecyclePowerAr,
        s.lifecyclePowerEn,
        s.financePowerAr,
        s.financePowerEn,
        s.adminPowerAr,
        s.adminPowerEn,
        s.guardrailAr,
        s.guardrailEn,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [matrixSearch, mergedMatrixRows, pillarFilter]);

  const hasAuditFilters = Boolean(searchQ || roleFilter || entityFilter || dateFrom || dateTo);
  const resetAuditFilters = () => {
    setSearchQ('');
    setRoleFilter('');
    setEntityFilter('');
    setDateFrom('');
    setDateTo('');
  };

  const handleExportAuditCsv = () => {
    const headers = [
      'Timestamp',
      'Actor (AR)',
      'Actor (EN)',
      'Role Used',
      'Action',
      'Entity Type',
      'Entity ID',
      'Decree Ref',
      'Old Values',
      'New Values',
    ];
    const rows = logs.map((l) => [
      l.createdAt,
      l.actorNameAr,
      l.actorNameEn,
      l.roleUsed,
      l.action,
      l.entityType,
      l.entityId,
      l.decreeRef || '',
      l.oldValues ? JSON.stringify(l.oldValues) : '',
      l.newValues ? JSON.stringify(l.newValues) : '',
    ]);
    downloadCsv(headers, rows, `alrifaq_audit_logs_${new Date().toISOString().slice(0, 10)}.csv`);
  };

  if (!actor) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-sm text-slate-600">
        {t.auth.notSignedInPrompt}
      </div>
    );
  }

  const pillars = [
    {
      id: 'ACADEMIC' as const,
      icon: BookCheck,
      titleAr: '1. السلطة الأكاديمية والعلمية',
      titleEn: '01. Academic & Grading Chain',
      rolesAr: 'أستاذ المقرر ← منسق القسم ← عميد الكلية ← وكيل الجامعة',
      rolesEn: 'Instructor → Dept Chair → College Dean → VP Academic',
      descAr:
        'سلسلة اعتماد ثلاثية للدرجات تنتهي بالقفل القانوني (423)، مع منع المصادقة الذاتية لأي مستخدم عبر أكثر من مرحلة.',
      descEn:
        'Three-tier grade certification culminating in statutory HTTP 423 locking, with Maker-Checker anti-self-approval across tiers.',
    },
    {
      id: 'COMMITTEES' as const,
      icon: Scale,
      titleAr: '2. اللجان المستقلة والمؤقتة',
      titleEn: '02. Independent & Temporary Committees',
      rolesAr: 'لجنة المراجعة الموضوعية · لجنة المناقشة والحكم',
      rolesEn: 'Objective Grade Review · Defense Committee',
      descAr:
        'صلاحيات مقيدة بمدة زمنية (expiresAt) ومفصولة عن الجهة التي تفتح التظلم أو تشكل اللجنة (Two-Key Separation).',
      descEn:
        'Time-bound appointments (expiresAt) separated from the official who opens appeals or forms the committee.',
    },
    {
      id: 'FINANCE' as const,
      icon: Coins,
      titleAr: '3. السلطة المالية المستقلة',
      titleEn: '03. Independent Financial Authority',
      rolesAr: 'المراقب المالي (FINANCE_OFFICER) حصراً',
      rolesEn: 'Finance Officer Exclusively',
      descAr:
        'الجهة الوحيدة المخولة بفرض أو رفع الحجز المالي الذي يحجب المعدل تلقائياً، ومحظورة كلياً من أي تعديل أكاديمي.',
      descEn:
        'Sole authority to impose or clear financial holds (auto-masking GPA) with zero access to alter academic records.',
    },
    {
      id: 'TECH_OVERSIGHT' as const,
      icon: Server,
      titleAr: '4. السلطة التقنية والرقابة المستقلة',
      titleEn: '04. Technical Admin & QA Oversight',
      rolesAr: 'مدير النظام (تقني فقط) · مراقب الجودة (قراءة فقط)',
      rolesEn: 'System Admin (Tech Only) · QA Officer (Read-Only)',
      descAr:
        'مدير النظام يدير الهيكلة والمستخدمين دون صلاحية على الدرجات أو المالية؛ ومراقب الجودة محظور من أي كتابة (403).',
      descEn:
        'System Admin manages infrastructure and accounts with zero grade/finance power; QA Officer is strictly read-only (403).',
    },
  ];

  const totalMatrixCount = mergedMatrixRows.length;
  const totalComplianceCount = testResults ? testResults.totalCount : 14;
  const activeRoleExpired = isActiveRoleExpired(actor);
  const activeRoleIsReadOnly = isReadOnlyActor(actor);

  const openRolePlaybook = (role?: string) => {
    const builtInValues = new Set<string>(Object.values(RoleCode));
    const targetRole =
      role && builtInValues.has(role)
        ? (role as RoleCode)
        : (getEffectiveRoleCode(actor) as RoleCode);
    if (targetRole && builtInValues.has(targetRole)) {
      setExternalRoleFocus({ role: targetRole, nonce: Date.now() });
    }
    setSubTab('playbook');
  };

  const tabItems: Array<{ id: GovernanceTab; label: string }> = [
    {
      id: 'matrix',
      label: isAr
        ? `فصل السلطات ومصفوفة الصلاحيات (${formatNumberEn(totalMatrixCount)})`
        : `Separation of Powers & RBAC Matrix (${formatNumberEn(totalMatrixCount)})`,
    },
    {
      id: 'playbook',
      label: isAr
        ? 'سيناريو الأدوار ودورة الحياة (أ ← ي)'
        : 'A–Z Lifecycle & Role Playbook',
    },
    {
      id: 'compliance',
      label: isAr
        ? `اختبارات المطابقة وفصل السلطات (${formatNumberEn(totalComplianceCount)})`
        : `Live Compliance & SoD Suite (${formatNumberEn(totalComplianceCount)})`,
    },
    {
      id: 'audit',
      label: isAr
        ? `سجل التدقيق غير القابل للتعديل (${formatNumberEn(logs.length)})`
        : `Immutable AuditLog (${formatNumberEn(logs.length)})`,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Live Suite Trigger */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">{t.audit.title}</h2>
          <p className="text-xs text-slate-600 mt-1">{t.audit.subtitle}</p>
        </div>

        <button
          type="button"
          disabled={runningTests || !canRunComplianceSuite}
          title={
            !canRunComplianceSuite
              ? isAr
                ? 'تشغيل اختبارات المطابقة متاح فقط لأدوار الحوكمة والرقابة النشطة'
                : 'Running compliance suite requires active governance oversight authority'
              : undefined
          }
          onClick={handleRunTests}
          className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Play className="w-3.5 h-3.5" />
          <span>{t.audit.runComplianceSuite}</span>
        </button>
      </div>

      {testError && (
        <div
          role="alert"
          className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900"
        >
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
          <span>{testError}</span>
        </div>
      )}

      {/* Live Governance Posture Strip */}
      {posture && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              {isAr ? 'الأدوار والسياسات النشطة' : 'Active Roles & Policies'}
            </div>
            <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatNumberEn(posture.summary.totalRoles)}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              {formatNumberEn(posture.summary.systemRolesCount)} {isAr ? 'نظامي' : 'built-in'} ·{' '}
              {formatNumberEn(posture.summary.customRolesCount)} {isAr ? 'مخصص' : 'custom'} ·{' '}
              {formatNumberEn(posture.summary.readOnlyRolesCount)} {isAr ? 'قراءة فقط' : 'read-only'}
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              {isAr ? 'تغطية المصادقة الثنائية (MFA)' : 'Privileged Staff MFA Coverage'}
            </div>
            <div className="text-2xl font-semibold text-emerald-800 font-mono tabular-nums">
              {formatNumberEn(posture.summary.privilegedMfaUsersCount)} /{' '}
              {formatNumberEn(posture.summary.privilegedUsersCount)}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              {formatNumberEn(posture.summary.activeUsersCount)} {isAr ? 'حساب نشط' : 'active'} ·{' '}
              {formatNumberEn(posture.summary.suspendedUsersCount)} {isAr ? 'موقوف' : 'suspended'} ·{' '}
              <span
                className={
                  posture.summary.requirePrivilegedMfa
                    ? 'text-emerald-800 font-semibold'
                    : 'text-slate-600'
                }
              >
                {posture.summary.requirePrivilegedMfa
                  ? isAr
                    ? 'MFA إلزامي'
                    : 'MFA Enforced'
                  : isAr
                    ? 'MFA استشاري'
                    : 'MFA Advisory'}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              {isAr ? 'الاستثناءات والأدوار المؤقتة' : 'Overrides & Expiring Appointments'}
            </div>
            <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatNumberEn(posture.summary.activeOverridesCount)}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              <span className={posture.summary.expiringSoonRolesCount > 0 ? 'text-amber-800 font-medium' : ''}>
                {formatNumberEn(posture.summary.expiringSoonRolesCount)}{' '}
                {isAr ? 'تنتهي خلال 14 يوماً' : 'expiring ≤14d'}
              </span>{' '}
              ·{' '}
              <span className={posture.summary.expiredRolesCount > 0 ? 'text-red-700 font-medium' : ''}>
                {formatNumberEn(posture.summary.expiredRolesCount)} {isAr ? 'منتهية' : 'expired'}
              </span>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600">
              {isAr ? 'سجل التدقيق والصلاحيات' : 'Immutable Ledger & Permissions'}
            </div>
            <div className="text-2xl font-semibold text-slate-900 font-mono tabular-nums">
              {formatNumberEn(posture.summary.auditLogsCount)}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              {formatNumberEn(posture.summary.immutableTriggersCount)}{' '}
              {isAr ? 'مشغلات حماية SQL' : 'SQL triggers'} ·{' '}
              {formatNumberEn(posture.summary.totalPermissionsCount)}{' '}
              {isAr ? 'صلاحية' : 'permissions'}
            </div>
          </div>
        </div>
      )}

      {/* Active Session Authority Profile */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-3.5">
          <div className="space-y-1">
            <div className="text-xs font-medium text-emerald-800">
              {isAr ? 'نطاق السلطة النشطة للجلسة الحالية' : 'Active Session Authority & Boundaries'}
            </div>
            <div className="text-base font-semibold text-slate-900">
              {isAr ? actor.fullNameAr : actor.fullNameEn}{' '}
              <span aria-hidden="true" className="text-slate-600 font-normal">
                ·
              </span>{' '}
              <span className="text-emerald-800">
                {isAr
                  ? actor.activeRoleMeta?.nameAr || ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                  : actor.activeRoleMeta?.nameEn || ROLE_LABELS[actor.activeRole]?.en || actor.activeRole}
              </span>
              {actor.activeRoleMeta?.baseRoleCode && (
                <span className="text-xs font-normal text-slate-600">
                  {' '}
                  · {isAr ? 'مشتق من' : 'Derived from'}{' '}
                  <span className="font-mono">{actor.activeRoleMeta.baseRoleCode}</span>
                </span>
              )}
              {activeRoleIsReadOnly && (
                <span className="text-xs font-medium text-amber-800">
                  {' '}
                  · {isAr ? 'وضع قراءة فقط' : 'Read-Only Locked'}
                </span>
              )}
              {activeRoleExpired && (
                <span className="text-xs font-semibold text-red-700">
                  {' '}
                  · {isAr ? 'انتهت صلاحية التكليف' : 'Role Expired'}
                </span>
              )}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2 text-xs text-slate-600 font-mono tabular-nums text-end">
            <div>
              {activeRoleSpec
                ? isAr
                  ? activeRoleSpec.scopeAr
                  : activeRoleSpec.scopeEn
                : isAr
                  ? 'نطاق مخصص'
                  : 'Custom Scope'}{' '}
              · {actor.activeRole}
            </div>
            <div className="text-[11px] text-slate-500">
              {formatNumberEn((actor.effectivePermissions ?? []).length)}{' '}
              {isAr ? 'صلاحية فعالة' : 'effective permissions'} · +
              {formatNumberEn(activeOverridesSummary.allow)} ALLOW · -
              {formatNumberEn(activeOverridesSummary.deny)} DENY
            </div>
            <button
              type="button"
              onClick={() => openRolePlaybook(actor.activeRole)}
              className="font-sans inline-flex items-center gap-1.5 rounded-md border border-emerald-300 bg-emerald-50/70 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <span>
                {isAr
                  ? 'دوري في دورة الحياة (أ ← ي)'
                  : 'Trace My Role in A–Z Playbook'}
              </span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div>
            <div className="text-slate-500">{isAr ? 'صلاحية الدرجات' : 'Grade Authority'}</div>
            <div className="mt-1 font-medium text-slate-900">
              {activeRoleSpec
                ? isAr
                  ? activeRoleSpec.gradesPowerAr
                  : activeRoleSpec.gradesPowerEn
                : activeRoleIsReadOnly
                  ? isAr
                    ? 'قراءة وتدقيق فقط'
                    : 'Read-Only Audit'
                  : isAr
                    ? 'حسب الصلاحيات الفعالة'
                    : 'By Active Permissions'}
            </div>
          </div>
          <div>
            <div className="text-slate-500">
              {isAr ? 'المسار والرسائل' : 'Lifecycle & Theses'}
            </div>
            <div className="mt-1 font-medium text-slate-900">
              {activeRoleSpec
                ? isAr
                  ? activeRoleSpec.lifecyclePowerAr
                  : activeRoleSpec.lifecyclePowerEn
                : isAr
                  ? 'حسب الصلاحيات الفعالة'
                  : 'By Active Permissions'}
            </div>
          </div>
          <div>
            <div className="text-slate-500">{isAr ? 'السلطة المالية' : 'Financial Hold'}</div>
            <div className="mt-1 font-medium text-slate-900">
              {activeRoleSpec
                ? isAr
                  ? activeRoleSpec.financePowerAr
                  : activeRoleSpec.financePowerEn
                : isAr
                  ? 'حسب الصلاحيات الفعالة'
                  : 'By Active Permissions'}
            </div>
          </div>
          <div>
            <div className="text-slate-500">{isAr ? 'الضابط الوقائي' : 'Statutory Guardrail'}</div>
            <div className="mt-1 font-medium text-amber-900">
              {activeRoleSpec
                ? isAr
                  ? activeRoleSpec.guardrailAr
                  : activeRoleSpec.guardrailEn
                : isAr
                  ? 'مقيد بنطاق الصلاحيات الممنوحة وعزل الأدوار'
                  : 'Constrained by explicit role permissions & active-role isolation'}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-[11px] text-slate-600">
          <div className="truncate">
            <span className="font-medium text-slate-700">
              {isAr ? 'النطاقات الإدارية للجلسة:' : 'Session Scopes:'}
            </span>{' '}
            {(actor.scopes ?? []).length > 0
              ? actor.scopes
                  .map(
                    (s) =>
                      `${s.scopeLevel}: ${(isAr ? s.targetNameAr : s.targetNameEn) || s.targetId}`
                  )
                  .join(' · ')
              : isAr
                ? 'لا توجد نطاقات معينة'
                : 'No scopes assigned'}
          </div>
          <div className="font-mono tabular-nums shrink-0">
            {isAr ? 'انتهاء التكليف النشط:' : 'Active Role Expiry:'}{' '}
            <span className={activeRoleExpired ? 'text-red-700 font-semibold' : 'text-slate-800'}>
              {activeRoleRecord?.expiresAt
                ? formatDateEn(activeRoleRecord.expiresAt, isAr)
                : isAr
                  ? 'دائم (غير مقيد بتاريخ)'
                  : 'Perpetual'}
            </span>
          </div>
        </div>
      </div>

      {/* Segmented Sub-Tab Navigation */}
      <div role="tablist" aria-label={isAr ? 'أقسام الحوكمة والتدقيق' : 'Governance and audit sections'} className="flex items-center gap-1 p-1 rounded-lg bg-slate-200/70 overflow-x-auto no-scrollbar max-w-full w-full sm:w-fit">
        {tabItems.map((tab) => {
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setSubTab(tab.id)}
              className={`px-3.5 py-2 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                active
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-700 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* TAB 1: Separation of Powers & 13-Role RBAC Matrix */}
      {subTab === 'matrix' && (
        <div className="space-y-6">
          {/* 4 Constitutional Governance Pillars */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {pillars.map((pillar) => {
              const Icon = pillar.icon;
              return (
                <div
                  key={pillar.id}
                  className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex items-center gap-2 text-emerald-800">
                    <Icon className="w-4 h-4 shrink-0" />
                    <h3 className="text-xs font-semibold text-slate-900">
                      {isAr ? pillar.titleAr : pillar.titleEn}
                    </h3>
                  </div>
                  <div className="text-[11px] font-medium text-emerald-800">
                    {isAr ? pillar.rolesAr : pillar.rolesEn}
                  </div>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    {isAr ? pillar.descAr : pillar.descEn}
                  </p>
                </div>
              );
            })}
          </div>

          {/* Maker-Checker & Immutability Guardrails */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr
                ? 'آليات فرض فصل السلطات ومنع تعارض المصالح (Enforcement Rules)'
                : 'Enforced Segregation of Duties & Statutory Locks'}
            </h3>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1 text-xs">
              <div className="flex items-start gap-2.5 border-t border-slate-100 pt-3">
                <Lock className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">
                    {isAr
                      ? 'منع المصادقة الذاتية للدرجات (Maker-Checker SoD)'
                      : 'Anti-Self-Approval in Grade Certification (403 SoD)'}
                  </div>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">
                    {isAr
                      ? 'يرفض الخادم أي محاولة من نفس المستخدم لاعتماد درجة أحالها أو لقفل درجة اعتمدها على مستوى القسم (HTTP 403 SEGREGATION_OF_DUTIES_VIOLATION).'
                      : 'Backend rejects any attempt by the same user ID to approve a grade they submitted or lock a grade they approved at the department tier (HTTP 403).'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 border-t border-slate-100 pt-3">
                <Ban className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">
                    {isAr
                      ? 'عزل مدير النظام التقني عن القرارات الأكاديمية والمالية'
                      : 'Technical Admin Isolated from Grades & Financial Holds'}
                  </div>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">
                    {isAr
                      ? 'حساب SYSTEM_ADMIN مقتصر على الهيكلة والمستخدمين وصحة الخادم؛ وممنوع بـ 403 من رصد أو قفل الدرجات أو تغيير الحجز المالي أو إقرار نتائج المناقشة.'
                      : 'SYSTEM_ADMIN is restricted to org setup, user provisioning, and parameters; blocked (403) from grade mutations, financial holds, and verdicts.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 border-t border-slate-100 pt-3">
                <Scale className="w-4 h-4 text-emerald-800 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">
                    {isAr
                      ? 'فصل التظلم الثنائي (فتح المراجعة vs قرار اللجنة)'
                      : 'Two-Key Objective Review Appeal'}
                  </div>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">
                    {isAr
                      ? 'يفتح العميد أو مدير الدراسات العليا طلب المراجعة للدرجة المقفلة (423)، بينما تنفرد لجنة المراجعة الموضوعية (بصلاحية مؤقتة) بالبت وإعادة القفل.'
                      : 'Dean or Grad Director opens an appeal on a locked grade; only the independent Grade Review Committee can commit the adjusted score.'}
                  </p>
                </div>
              </div>

              <div className="flex items-start gap-2.5 border-t border-slate-100 pt-3">
                <Eye className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-semibold text-slate-900">
                    {isAr
                      ? 'رقابة الجودة غير القابلة للتعديل + مشغلات AuditLog'
                      : 'Strict QA Read-Only + Immutable SQL Audit Triggers'}
                  </div>
                  <p className="text-slate-600 mt-0.5 leading-relaxed">
                    {isAr
                      ? 'مراقب الجودة مقيد بـ 403 QA_READ_ONLY على كل تعديل، كما تمنع مشغلات SQLite تعديل أو حذف أي سجل تدقيق تاريخي.'
                      : 'Quality Assurance Officer receives 403 QA_READ_ONLY on all mutations, and SQLite triggers block UPDATE/DELETE on audit_logs.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* 13-Role RBAC & Scope Matrix Table */}
          <div className="rounded-lg border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 p-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t.audit.rbacMatrixTitle}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? `تفصيل الصلاحيات ونطاق العزل الهرمي والقيود القانونية عبر ${formatNumberEn(totalMatrixCount)} دوراً وظيفياً`
                    : `Granular authority boundaries, hierarchical scope isolation, and guardrails across all ${formatNumberEn(totalMatrixCount)} roles`}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative w-60">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                  <input
                    type="text"
                    value={matrixSearch}
                    onChange={(e) => setMatrixSearch(e.target.value)}
                    placeholder={
                      isAr ? 'بحث بالدور، الصلاحية، الضابط...' : 'Search role, authority, guardrail...'
                    }
                    aria-label={isAr ? 'بحث بالدور، الصلاحية، الضابط' : 'Search role, authority, guardrail'}
                    className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  />
                  {matrixSearch && (
                    <button
                      type="button"
                      onClick={() => setMatrixSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>

                <div role="group" aria-label={isAr ? 'تصفية حسب الركيزة' : 'Filter by governance pillar'} className="flex flex-wrap items-center gap-1 p-1 rounded-md bg-slate-100">
                  {(
                    [
                      {
                        id: 'ALL',
                        ar: `الكل (${formatNumberEn(totalMatrixCount)})`,
                        en: `All (${formatNumberEn(totalMatrixCount)})`,
                      },
                      { id: 'ACADEMIC', ar: 'الأكاديمي', en: 'Academic' },
                      { id: 'COMMITTEES', ar: 'اللجان', en: 'Committees' },
                      { id: 'FINANCE', ar: 'المالية', en: 'Finance' },
                      { id: 'TECH_OVERSIGHT', ar: 'التقني والرقابة', en: 'Tech & Oversight' },
                    ] as const
                  ).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      aria-pressed={pillarFilter === f.id}
                      onClick={() => setPillarFilter(f.id)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                        pillarFilter === f.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-700 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? f.ar : f.en}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'الدور الوظيفي' : 'Role'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'النطاق الإداري' : 'Scope'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'الدرجات والنتائج' : 'Grades'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'المسار والرسائل' : 'Lifecycle & Thesis'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'المالية' : 'Finance'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'إدارة النظام' : 'System Admin'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start">
                      {isAr ? 'ضابط فصل السلطات' : 'SoD Guardrail'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredSpecs.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        <div className="space-y-2">
                          <div>
                            {isAr
                              ? 'لا توجد أدوار مطابقة لبحثك في مصفوفة الصلاحيات.'
                              : 'No roles match the current search or pillar filter.'}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setPillarFilter('ALL');
                              setMatrixSearch('');
                            }}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{isAr ? 'عرض كافة الأدوار' : 'Reset Filter'}</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredSpecs.map((spec) => {
                      const isCurrent = actor.activeRole === spec.role;
                      return (
                        <tr
                          key={spec.role}
                          className={isCurrent ? 'bg-emerald-50/70' : 'hover:bg-slate-50/70'}
                        >
                          <td className="py-3 px-3">
                            <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                              {Object.values(RoleCode).includes(spec.role as RoleCode) ? (
                                <button
                                  type="button"
                                  onClick={() => openRolePlaybook(spec.role)}
                                  className="hover:text-emerald-800 hover:underline text-start"
                                >
                                  {isAr ? spec.nameAr : spec.nameEn}
                                </button>
                              ) : (
                                <span>{isAr ? spec.nameAr : spec.nameEn}</span>
                              )}
                              {!spec.isSystem && (
                                <span className="text-[11px] font-medium text-slate-600">
                                  · {isAr ? 'مخصص' : 'Custom'}
                                </span>
                              )}
                              {spec.isReadOnly && (
                                <span className="text-[11px] font-medium text-amber-800">
                                  · {isAr ? 'قراءة فقط' : 'Read-Only'}
                                </span>
                              )}
                              {isCurrent && (
                                <span className="text-[11px] font-medium text-emerald-800">
                                  · {isAr ? 'أنت' : 'Active'}
                                </span>
                              )}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500 mt-0.5 tabular-nums">
                              {spec.role}
                              {spec.permissionCount !== null && spec.usersCount !== null && (
                                <span>
                                  {' '}
                                  · {formatNumberEn(spec.permissionCount)}{' '}
                                  {isAr ? 'صلاحية' : 'perms'} ·{' '}
                                  {formatNumberEn(spec.usersCount)} {isAr ? 'مستخدم' : 'users'}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-medium text-slate-800 whitespace-nowrap">
                            {isAr ? spec.scopeAr : spec.scopeEn}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {isAr ? spec.gradesPowerAr : spec.gradesPowerEn}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {isAr ? spec.lifecyclePowerAr : spec.lifecyclePowerEn}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {isAr ? spec.financePowerAr : spec.financePowerEn}
                          </td>
                          <td className="py-3 px-3 text-slate-700">
                            {isAr ? spec.adminPowerAr : spec.adminPowerEn}
                          </td>
                          <td className="py-3 px-3 text-slate-600 max-w-xs">
                            <span className="inline-flex items-start gap-1.5">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                              <span>{isAr ? spec.guardrailAr : spec.guardrailEn}</span>
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 1B: Interactive A-to-Z Lifecycle & Role Choreography Playbook */}
      {subTab === 'playbook' && (
        <LifecycleRolePlaybook
          rolesSummary={posture?.rolesSummary}
          externalRoleFocus={externalRoleFocus}
          canOpenWorkspace={canOpenWorkspace}
          onOpenWorkspace={onOpenWorkspace}
        />
      )}

      {/* TAB 2: Live Compliance & Separation of Powers Test Suite */}
      {subTab === 'compliance' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          {!testResults ? (
            <div className="py-8 text-center space-y-3">
              <FileSearch aria-hidden="true" className="w-8 h-8 text-slate-500 mx-auto" />
              <div className="text-sm font-medium text-slate-900">
                {isAr
                  ? 'لم يتم تشغيل اختبارات المطابقة وفصل السلطات في هذه الجلسة بعد'
                  : 'Compliance & Separation of Powers suite has not been run yet'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {isAr
                  ? 'انقر على زر التشغيل للتحقق المباشر من قواعد القرار (501)، العزل الأفقي، انتهاء صلاحية اللجان، ومنع المصادقة الذاتية على قاعدة بيانات معزولة.'
                  : 'Run the live verification suite to test Decree 501 rules, horizontal dept isolation, temporary committee expiry, and Maker-Checker SoD in an isolated database.'}
              </p>
              <button
                type="button"
                disabled={runningTests}
                onClick={handleRunTests}
                className="inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{t.audit.runComplianceSuite}</span>
              </button>
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-800" />
                  <span>{t.audit.complianceResults}</span>
                </h3>
                <span className="font-mono tabular-nums text-xs font-semibold text-emerald-800">
                  {testResults.passedCount} / {testResults.totalCount} PASSED
                </span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {testResults.results.map((r) => (
                  <div
                    key={r.id}
                    className={`rounded-lg border p-3.5 text-xs ${
                      r.passed
                        ? 'border-emerald-200 bg-emerald-50/50'
                        : 'border-red-200 bg-red-50/60'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      {r.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      )}
                      <div className="min-w-0">
                        <div className="text-[11px] font-mono text-slate-500">
                          {r.id} · {r.suite}
                        </div>
                        <div className="font-semibold text-slate-900 mt-0.5">
                          {isAr ? r.titleAr : r.titleEn}
                        </div>
                        <div className="font-mono text-[11px] text-slate-600 mt-1 break-words">
                          {r.details}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: Immutable AuditLog with Advanced Search */}
      {subTab === 'audit' && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <div className="border-b border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">{t.audit.auditTableTitle}</h3>
              <div className="flex flex-wrap items-center gap-2.5">
                {hasAuditFilters && (
                  <button
                    type="button"
                    onClick={resetAuditFilters}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isAr ? 'إعادة ضبط التصفية' : 'Reset Filters'}</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={logs.length === 0}
                  onClick={handleExportAuditCsv}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-45 whitespace-nowrap"
                >
                  <Download className="w-3 h-3" />
                  <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                </button>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatNumberEn(logs.length)} {isAr ? 'سجل' : 'records'}
                </span>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 items-center">
              <div className="relative lg:col-span-2">
                <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder={
                    isAr
                      ? 'بحث بالإجراء، المنفذ، الكيان، رقم القرار...'
                      : 'Search action, actor, decreeRef...'
                  }
                  aria-label={
                    isAr
                      ? 'بحث بالإجراء، المنفذ، الكيان، رقم القرار'
                      : 'Search action, actor, decreeRef'
                  }
                  className="w-full rounded-lg border border-slate-300 ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
                {searchQ && (
                  <button
                    type="button"
                    onClick={() => setSearchQ('')}
                    aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                    className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                  >
                    <X aria-hidden="true" className="w-3 h-3" />
                  </button>
                )}
              </div>
              <SearchableSelect
                value={roleFilter}
                onChange={setRoleFilter}
                options={roleFilterOptions}
                clearable
                ariaLabel={isAr ? 'تصفية حسب الدور' : 'Filter by role'}
                placeholder={isAr ? 'كل الأدوار' : 'All Roles'}
                searchPlaceholder={isAr ? 'ابحث باسم الدور...' : 'Search role...'}
              />
              <SearchableSelect
                value={entityFilter}
                onChange={setEntityFilter}
                options={entityFilterOptions}
                clearable
                ariaLabel={isAr ? 'تصفية حسب الكيان' : 'Filter by entity'}
                placeholder={isAr ? 'كل الكيانات' : 'All Entities'}
                searchPlaceholder={isAr ? 'ابحث بنوع الكيان...' : 'Search entity...'}
              />
              <div className="flex gap-1.5">
                <input
                  type="date"
                  value={dateFrom}
                  onChange={(e) => setDateFrom(e.target.value)}
                  aria-label={isAr ? 'من تاريخ' : 'From date'}
                  className="w-1/2 rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-mono"
                  title={isAr ? 'من تاريخ' : 'From date'}
                />
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  aria-label={isAr ? 'إلى تاريخ' : 'To date'}
                  className="w-1/2 rounded-lg border border-slate-300 px-2 py-1.5 text-[11px] font-mono"
                  title={isAr ? 'إلى تاريخ' : 'To date'}
                />
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.timestamp}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.actorRole}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.action}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.entity}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.decreeRef}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{t.audit.diff}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-8 text-center text-slate-500">
                      {isAr
                        ? 'لا توجد سجلات تدقيق مطابقة لعوامل التصفية.'
                        : 'No audit records match the current filters.'}
                    </td>
                  </tr>
                ) : (
                  logs.map((l) => {
                    const hasDiff = Boolean(l.oldValues || l.newValues);
                    const isExpanded = expandedLogId === l.id;
                    return (
                      <React.Fragment key={l.id}>
                        <tr className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap">
                            {l.createdAt.slice(0, 19).replace('T', ' ')}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">
                              {isAr ? l.actorNameAr : l.actorNameEn}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">{l.roleUsed}</div>
                          </td>
                          <td className="py-2.5 px-3 font-mono font-medium text-slate-900">
                            {l.action}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">
                            {l.entityType} · {l.entityId.slice(0, 12)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">
                            {l.decreeRef || '—'}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 max-w-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="truncate">
                                {l.oldValues ? `-${JSON.stringify(l.oldValues)} ` : ''}
                                {l.newValues ? `+${JSON.stringify(l.newValues)}` : ''}
                                {!hasDiff ? '—' : ''}
                              </span>
                              {hasDiff && (
                                <button
                                  type="button"
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedLogId(isExpanded ? null : l.id)
                                  }
                                  className="inline-flex items-center gap-0.5 rounded border border-slate-300 bg-white px-1.5 py-0.5 text-[10px] font-sans font-medium text-slate-700 hover:bg-slate-50 shrink-0"
                                >
                                  {isExpanded ? (
                                    <>
                                      <ChevronUp className="w-3 h-3" />
                                      <span>{isAr ? 'إخفاء' : 'Hide'}</span>
                                    </>
                                  ) : (
                                    <>
                                      <ChevronDown className="w-3 h-3" />
                                      <span>{isAr ? 'التفاصيل' : 'Inspect'}</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                        {isExpanded && (
                          <tr className="bg-slate-50/90">
                            <td colSpan={6} className="px-4 py-3">
                              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] font-mono">
                                <div className="rounded border border-slate-200 bg-white p-2.5">
                                  <div className="text-[10px] font-sans font-semibold text-slate-600 mb-1">
                                    {isAr ? 'القيم السابقة (Old Values)' : 'Previous State (oldValues)'}
                                  </div>
                                  <pre className="whitespace-pre-wrap break-words text-slate-700 max-h-48 overflow-y-auto">
                                    {l.oldValues
                                      ? JSON.stringify(l.oldValues, null, 2)
                                      : 'null'}
                                  </pre>
                                </div>
                                <div className="rounded border border-emerald-200 bg-white p-2.5">
                                  <div className="text-[10px] font-sans font-semibold text-emerald-800 mb-1">
                                    {isAr ? 'القيم الجديدة (New Values)' : 'Updated State (newValues)'}
                                  </div>
                                  <pre className="whitespace-pre-wrap break-words text-slate-900 max-h-48 overflow-y-auto">
                                    {l.newValues
                                      ? JSON.stringify(l.newValues, null, 2)
                                      : 'null'}
                                  </pre>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
