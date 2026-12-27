import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Database,
  Download,
  Edit3,
  Eye,
  EyeOff,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Palette,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Server,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Unlock,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS, ROLE_LABELS } from '../../i18n/translations';
import {
  DegreeTrack,
  PermissionCategory,
  PermissionDefinition,
  PermissionEffect,
  ProductionReadinessReport,
  PublicAdmissionsConfig,
  RoleCategory,
  RoleCode,
  RoleDefinition,
  ScopeLevel,
  UserPermissionOverride,
} from '../../types/sis';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { downloadBlob } from '../../utils/export';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { canPerformAction } from '../../utils/rbac';
import { DataMigrationConsole } from './DataMigrationConsole';
import { VisualIdentityManager } from './VisualIdentityManager';

interface AcademicParams {
  minCoursePassGrade: number;
  minGraduationGpa: number;
  excellentMin: number;
  veryGoodMin: number;
  goodMin: number;
  maxRetakeCreditsCap: number;
  maxRetakeThresholdScore: number;
  maxTermCreditsLoad: number;
  minTermCreditsLoad: number;
  qrRotationSeconds: number;
  lateGraceMinutes: number;
  lateToAbsentRatio: number;
  absenceWarningPct: number;
  maxAbsencePct: number;
  allowStudentExcusePetitions: boolean;
  maxPlagiarismPct: number;
  maxSuspensionTerms: number;
  maxConsecutiveInterruptedTerms: number;
  maxAcademicWarnings: number;
  maxCoursesPerLecturer: number;
  maxConcurrentSupervisedStudents: number;
  enforceFinancialHoldMasking: boolean;
  requirePrivilegedMfa: boolean;
}

interface OrgData {
  colleges: { id: string; name_ar: string; name_en: string; code: string }[];
  departments: { id: string; college_id: string; name_ar: string; name_en: string; code: string }[];
  programs: {
    id: string;
    department_id: string;
    code: string;
    name_ar: string;
    name_en: string;
    degree_track: DegreeTrack;
    required_credits: number;
    min_course_pass_grade: number;
    min_graduation_gpa: number;
    min_duration_months: number;
    max_duration_months: number;
    max_extension_months: number;
    max_suspension_terms: number;
    max_retake_credits_cap: number;
  }[];
}

interface ScopeTargetOption {
  id: string;
  name_ar: string;
  name_en: string;
  code?: string;
}

interface ScopeTargets {
  colleges: ScopeTargetOption[];
  departments: ScopeTargetOption[];
  courses: ScopeTargetOption[];
  theses: ScopeTargetOption[];
}

interface AdminUserItem {
  id: string;
  email: string;
  nationalId: string;
  phoneNumber?: string;
  isActive?: boolean;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
  hasCustomPassword?: boolean;
  mfaVerifiedCount: number;
  roles: { id: string; roleCode: string; expiresAt: string | null }[];
  scopes: { id: string; scopeLevel: ScopeLevel; targetId: string }[];
  permissionOverrides: UserPermissionOverride[];
  effectivePermissions: string[];
}

interface HealthMetrics {
  status: string;
  startedAt: string;
  uptimeSeconds: number;
  nodeVersion: string;
  platform: string;
  memory: { rssMb: number; heapUsedMb: number; heapTotalMb: number };
  api: { totalRequests: number; serverErrors: number; avgLatencyMs: number };
  database: {
    engine: string;
    sizeKb: number;
    counts: {
      users: number;
      students: number;
      grades: number;
      auditLogs: number;
      mfaDevices: number;
    };
  };
}

const PERMISSION_CATEGORIES: Array<{
  value: PermissionCategory;
  ar: string;
  en: string;
}> = [
  { value: 'ACADEMIC', ar: 'الدرجات والمقررات', en: 'Academic & Grades' },
  { value: 'LIFECYCLE', ar: 'حالة القيد واللائحة', en: 'Lifecycle & Status' },
  { value: 'RESEARCH', ar: 'الأطروحة والمناقشة', en: 'Research & Thesis' },
  { value: 'REGISTRAR', ar: 'المسجل والوثائق', en: 'Registrar & Reports' },
  { value: 'FINANCE', ar: 'الشؤون المالية', en: 'Finance' },
  { value: 'ADMIN', ar: 'الحوكمة والإدارة', en: 'Governance & Admin' },
  { value: 'CUSTOM', ar: 'صلاحيات مخصصة', en: 'Custom Permissions' },
];

const ROLE_CATEGORIES: Array<{
  value: RoleCategory;
  ar: string;
  en: string;
}> = [
  { value: 'ADMIN', ar: 'إدارة النظام', en: 'System Admin' },
  { value: 'GOVERNANCE', ar: 'القيادة والحوكمة', en: 'Governance & Quality' },
  { value: 'ACADEMIC', ar: 'الهيئة الأكاديمية', en: 'Academic & Research' },
  { value: 'REGISTRAR', ar: 'التسجيل والوثائق', en: 'Registrar' },
  { value: 'FINANCE', ar: 'الشؤون المالية', en: 'Finance' },
  { value: 'STUDENT', ar: 'بوابة الطلبة', en: 'Student Portal' },
];

const RESTRICTED_ADMIN_PERMISSIONS = new Set([
  'GRADE_ENTRY_SUBMIT',
  'GRADE_DEPT_APPROVE',
  'GRADE_COLLEGE_LOCK',
  'GRADE_REVIEW_OPEN',
  'GRADE_REVIEW_COMMIT',
  'FINANCE_HOLD_MANAGE',
  'DEFENSE_VERDICT_RECORD',
  'DEFENSE_COMMITTEE_FORM',
  'STUDENT_ADMIT',
  'COURSE_CATALOG_MANAGE',
  'COURSE_REGISTER',
  'LIFECYCLE_TRANSITION',
  'COMPREHENSIVE_EXAM_RECORD',
  'THESIS_PROPOSAL_MANAGE',
  'PERIODIC_REPORT_SUBMIT',
  'PLAGIARISM_CHECK_RECORD',
  'ATTENDANCE_SESSION_MANAGE',
  'ATTENDANCE_EXCUSE_RESOLVE',
  'ATTENDANCE_CHECKIN',
  'ACADEMIC_TERM_MANAGE',
  'ACADEMIC_TERM_CLOSE_OVERRIDE',
  'GRADUATE_ARCHIVE_MANAGE',
  'FACULTY_ADMIN_DUTY_MANAGE',
  'ADVISING_MEETING_LOG',
  'PUBLIC_ADMISSIONS_MANAGE',
  'STUDENT_REQUEST_SUBMIT',
  'STUDENT_REQUEST_RESOLVE',
  'OFFICIAL_REPORT_ISSUE',
  'WHATSAPP_NOTIFY_DISPATCH',
  'QA_REPORTS_GENERATE',
  'QA_EVIDENCE_MANAGE',
  'QA_SURVEY_PUBLISH',
  'STUDENT_DRAFT_REPORT_VIEW',
]);

export type SystemAdminSubTab =
  | 'params'
  | 'branding'
  | 'org'
  | 'users'
  | 'roles'
  | 'permissions'
  | 'import'
  | 'health';

export const SystemAdminDashboard: React.FC<{ initialSubTab?: SystemAdminSubTab }> = ({
  initialSubTab = 'params',
}) => {
  const { locale, actor, token, publicData, apiFetch, refreshPublicStatus, refreshActor } = useAuth();
  const isAr = locale === 'ar-LY';

  const [subTab, setSubTab] = useState<SystemAdminSubTab>(initialSubTab);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // 1. Academic Parameters
  const [params, setParams] = useState<AcademicParams>(() => ({
    minCoursePassGrade: publicData?.academicParams?.minCoursePassGrade ?? 0,
    minGraduationGpa: publicData?.academicParams?.minGraduationGpa ?? 0,
    excellentMin: publicData?.academicParams?.excellentMin ?? 0,
    veryGoodMin: publicData?.academicParams?.veryGoodMin ?? 0,
    goodMin: publicData?.academicParams?.goodMin ?? 0,
    maxRetakeCreditsCap: publicData?.academicParams?.maxRetakeCreditsCap ?? 0,
    maxRetakeThresholdScore: publicData?.academicParams?.maxRetakeThresholdScore ?? 0,
    maxTermCreditsLoad: publicData?.academicParams?.maxTermCreditsLoad ?? 12,
    minTermCreditsLoad: publicData?.academicParams?.minTermCreditsLoad ?? 3,
    qrRotationSeconds: publicData?.academicParams?.qrRotationSeconds ?? 0,
    lateGraceMinutes: publicData?.academicParams?.lateGraceMinutes ?? 0,
    lateToAbsentRatio: publicData?.academicParams?.lateToAbsentRatio ?? 0,
    absenceWarningPct: publicData?.academicParams?.absenceWarningPct ?? 0,
    maxAbsencePct: publicData?.academicParams?.maxAbsencePct ?? 0,
    allowStudentExcusePetitions: publicData?.academicParams?.allowStudentExcusePetitions ?? true,
    maxPlagiarismPct: publicData?.academicParams?.maxPlagiarismPct ?? 0,
    maxSuspensionTerms: publicData?.academicParams?.maxSuspensionTerms ?? 0,
    maxConsecutiveInterruptedTerms: publicData?.academicParams?.maxConsecutiveInterruptedTerms ?? 0,
    maxAcademicWarnings: publicData?.academicParams?.maxAcademicWarnings ?? 0,
    maxCoursesPerLecturer: publicData?.academicParams?.maxCoursesPerLecturer ?? 0,
    maxConcurrentSupervisedStudents: publicData?.academicParams?.maxConcurrentSupervisedStudents ?? 0,
    enforceFinancialHoldMasking: publicData?.academicParams?.enforceFinancialHoldMasking ?? true,
    requirePrivilegedMfa: Boolean(publicData?.academicParams?.requirePrivilegedMfa),
  }));
  const [savingParams, setSavingParams] = useState(false);

  // 2. Organization
  const [org, setOrg] = useState<OrgData>({ colleges: [], departments: [], programs: [] });
  const [newCollege, setNewCollege] = useState({ code: '', nameAr: '', nameEn: '' });
  const [newDept, setNewDept] = useState({ collegeId: '', code: '', nameAr: '', nameEn: '' });
  const [editingCollege, setEditingCollege] = useState<{
    id: string;
    code: string;
    nameAr: string;
    nameEn: string;
  } | null>(null);
  const [editingDepartment, setEditingDepartment] = useState<{
    id: string;
    collegeId: string;
    code: string;
    nameAr: string;
    nameEn: string;
  } | null>(null);
  const [savingOrgEdit, setSavingOrgEdit] = useState(false);
  const [newProg, setNewProg] = useState({
    departmentId: '',
    code: '',
    nameAr: '',
    nameEn: '',
    degreeTrack: DegreeTrack.HIGH_DIPLOMA_MASTERS,
    requiredCredits: 24,
    minDurationMonths: 18,
    maxDurationMonths: 36,
    maxExtensionMonths: 12,
    maxSuspensionTerms: 2,
    maxRetakeCreditsCap: 9,
  });

  // 3. Users, Roles & Fine-Grained Permission Catalog
  const [users, setUsers] = useState<AdminUserItem[]>([]);
  const [rolesCatalog, setRolesCatalog] = useState<RoleDefinition[]>([]);
  const [scopeTargets, setScopeTargets] = useState<ScopeTargets>({
    colleges: [],
    departments: [],
    courses: [],
    theses: [],
  });
  const [rolePermissions, setRolePermissions] = useState<
    { role_code: string; permission_code: string }[]
  >([]);
  const [permissions, setPermissions] = useState<PermissionDefinition[]>([]);
  const [userSearch, setUserSearch] = useState('');
  const [userRoleFilter, setUserRoleFilter] = useState('');
  const [userStatusFilter, setUserStatusFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED'>('ALL');
  const [userOverrideFilter, setUserOverrideFilter] = useState<
    'ALL' | 'OVERRIDES_ONLY' | 'EXPIRING_ROLES'
  >('ALL');

  const [newUser, setNewUser] = useState({
    email: '',
    nationalId: '',
    phoneNumber: '',
    fullNameAr: '',
    fullNameEn: '',
    academicRankAr: '',
    academicRankEn: '',
    roleCode: RoleCode.COURSE_INSTRUCTOR as string,
    secondaryRoleCode: '',
    expiresAt: '',
    scopeLevel: ScopeLevel.UNIVERSITY,
    targetId: 'univ-alrifaq',
    passcode: '',
  });

  // User Role, Scope & Permissions Override Editor state
  const [editingUser, setEditingUser] = useState<AdminUserItem | null>(null);
  const [editUserPasscode, setEditUserPasscode] = useState('');
  const [modalPermSearch, setModalPermSearch] = useState('');
  const [modalPermCat, setModalPermCat] = useState<'ALL' | PermissionCategory>('ALL');
  const [modalOverridesOnly, setModalOverridesOnly] = useState(false);
  const [addRoleCode, setAddRoleCode] = useState<string>(RoleCode.COURSE_INSTRUCTOR);
  const [addRoleExpiresAt, setAddRoleExpiresAt] = useState('');
  const [addScopeLevel, setAddScopeLevel] = useState<ScopeLevel>(ScopeLevel.COLLEGE);
  const [addScopeTargetId, setAddScopeTargetId] = useState('');
  const [savingUser, setSavingUser] = useState(false);
  const [resettingMfaUserId, setResettingMfaUserId] = useState<string | null>(null);
  const [resetPasswordTarget, setResetPasswordTarget] = useState<AdminUserItem | null>(null);
  const [resetPasswordMode, setResetPasswordMode] = useState<'SET_NEW' | 'CLEAR_TO_PORTAL'>(
    'SET_NEW'
  );
  const [resetPasswordValue, setResetPasswordValue] = useState('');
  const [resetPasswordConfirm, setResetPasswordConfirm] = useState('');
  const [showResetPassword, setShowResetPassword] = useState(false);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetPasswordError, setResetPasswordError] = useState<string | null>(null);

  // 3b. Roles Management Tab & Editor state
  const [roleSearch, setRoleSearch] = useState('');
  const [roleCategoryFilter, setRoleCategoryFilter] = useState<'ALL' | RoleCategory>('ALL');
  const [roleCustomOnly, setRoleCustomOnly] = useState(false);
  const [newRole, setNewRole] = useState<{
    code: string;
    nameAr: string;
    nameEn: string;
    descriptionAr: string;
    descriptionEn: string;
    category: RoleCategory;
    baseRoleCode: string;
    cloneFromRoleCode: string;
    isReadOnly: boolean;
  }>({
    code: '',
    nameAr: '',
    nameEn: '',
    descriptionAr: '',
    descriptionEn: '',
    category: 'ACADEMIC',
    baseRoleCode: '',
    cloneFromRoleCode: '',
    isReadOnly: false,
  });
  const [editingRole, setEditingRole] = useState<RoleDefinition | null>(null);
  const [editingRolePermSearch, setEditingRolePermSearch] = useState('');
  const [editingRolePermCat, setEditingRolePermCat] = useState<'ALL' | PermissionCategory>('ALL');
  const [savingRole, setSavingRole] = useState(false);

  // 4. Permissions Catalog Tab state (Create & Manage Custom Permissions + Default Role Policies)
  const [permSearch, setPermSearch] = useState('');
  const [permCategoryFilter, setPermCategoryFilter] = useState<'ALL' | PermissionCategory>('ALL');
  const [permCustomOnly, setPermCustomOnly] = useState(false);
  const [newPermission, setNewPermission] = useState<{
    code: string;
    nameAr: string;
    nameEn: string;
    category: PermissionCategory;
    descriptionAr: string;
    descriptionEn: string;
    defaultRoles: string[];
  }>({
    code: '',
    nameAr: '',
    nameEn: '',
    category: 'CUSTOM',
    descriptionAr: '',
    descriptionEn: '',
    defaultRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR],
  });
  const [editingPermission, setEditingPermission] = useState<PermissionDefinition | null>(null);
  const [savingPermission, setSavingPermission] = useState(false);

  // 5. Health Metrics, Production Readiness & Public Admissions Availability
  const [health, setHealth] = useState<HealthMetrics | null>(null);
  const [readiness, setReadiness] = useState<ProductionReadinessReport | null>(null);
  const [togglingDemoDirectory, setTogglingDemoDirectory] = useState(false);
  const [togglingSecondaryModules, setTogglingSecondaryModules] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [publicAdmissions, setPublicAdmissions] = useState<PublicAdmissionsConfig>(() => ({
    enabled: Boolean(publicData?.publicAdmissions?.enabled),
    intakeTermAr: publicData?.publicAdmissions?.intakeTermAr ?? publicData?.activeTerm?.labelAr ?? '',
    intakeTermEn: publicData?.publicAdmissions?.intakeTermEn ?? publicData?.activeTerm?.labelEn ?? '',
    closedNoticeAr: publicData?.publicAdmissions?.closedNoticeAr ?? '',
    closedNoticeEn: publicData?.publicAdmissions?.closedNoticeEn ?? '',
  }));
  const [savingPublicAdmissions, setSavingPublicAdmissions] = useState(false);

  const canManageSysAdmin = canPerformAction(
    actor,
    [RoleCode.SYSTEM_ADMIN],
    'SYSTEM_ADMIN_MANAGE'
  );
  const canManagePublicAdmissions = canPerformAction(
    actor,
    [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
    'PUBLIC_ADMISSIONS_MANAGE'
  );

  const loadAll = useCallback(async () => {
    if (!canManageSysAdmin) return;
    const [pRes, oRes, hRes, rRes, pubAdmRes] = await Promise.all([
      apiFetch<{ parameters: AcademicParams }>('/api/v1/grad-studies/admin/parameters'),
      apiFetch<OrgData>('/api/v1/grad-studies/admin/organization'),
      apiFetch<HealthMetrics>('/api/v1/grad-studies/admin/health'),
      apiFetch<ProductionReadinessReport>('/api/v1/grad-studies/admin/production-readiness'),
      apiFetch<{ config: PublicAdmissionsConfig }>(
        '/api/v1/grad-studies/admissions/public-settings'
      ),
    ]);
    if (pRes.ok) setParams(pRes.data.parameters);
    if (oRes.ok) {
      setOrg(oRes.data);
      if (oRes.data.colleges.length && !newDept.collegeId) {
        setNewDept((d) => ({ ...d, collegeId: oRes.data.colleges[0].id }));
      }
      if (oRes.data.departments.length && !newProg.departmentId) {
        setNewProg((p) => ({ ...p, departmentId: oRes.data.departments[0].id }));
      }
    }
    if (hRes.ok) setHealth(hRes.data);
    if (rRes.ok) setReadiness(rRes.data);
    if (pubAdmRes.ok) setPublicAdmissions(pubAdmRes.data.config);

    if (canManageSysAdmin) {
      const [uRes, permRes, rolesRes] = await Promise.all([
        apiFetch<{
          scopeTargets?: ScopeTargets;
          rolePermissions?: { role_code: string; permission_code: string }[];
          users: AdminUserItem[];
        }>('/api/v1/grad-studies/admin/users'),
        apiFetch<{ permissions: PermissionDefinition[] }>(
          '/api/v1/grad-studies/admin/permissions'
        ),
        apiFetch<{ roles: RoleDefinition[] }>('/api/v1/grad-studies/admin/roles'),
      ]);
      if (uRes.ok) {
        setUsers(uRes.data.users);
        if (uRes.data.scopeTargets) setScopeTargets(uRes.data.scopeTargets);
        if (uRes.data.rolePermissions) setRolePermissions(uRes.data.rolePermissions);
      }
      if (permRes.ok) {
        setPermissions(permRes.data.permissions);
      }
      if (rolesRes.ok) {
        setRolesCatalog(rolesRes.data.roles);
      }
    }
  }, [apiFetch, canManageSysAdmin, newDept.collegeId, newProg.departmentId]);

  const handleToggleDemoDirectory = async (hideNext: boolean) => {
    setTogglingDemoDirectory(true);
    setFeedback(null);
    const res = await apiFetch<{ hidePublicDemoDirectory: boolean; source: string }>(
      '/api/v1/grad-studies/admin/production-settings',
      {
        method: 'PUT',
        body: JSON.stringify({ hidePublicDemoDirectory: hideNext }),
      }
    );
    setTogglingDemoDirectory(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث إعداد شاشة الدخول.' : 'Failed to update login directory policy.'),
      });
      return;
    }
    await Promise.all([loadAll(), refreshPublicStatus()]);
    setFeedback({
      type: 'ok',
      text: hideNext
        ? isAr
          ? 'تم إخفاء دليل الحسابات الإرشادية من شاشة الدخول (وضع الإنتاج المشدد).'
          : 'Public demo account directory hidden from sign-in screen (strict production mode).'
        : isAr
          ? 'تمت استعادة عرض دليل الحسابات على شاشة الدخول.'
          : 'Public demo account directory re-enabled on sign-in screen.',
    });
  };

  const handleToggleSecondaryModules = async (enableNext: boolean) => {
    setTogglingSecondaryModules(true);
    setFeedback(null);
    const res = await apiFetch<{ secondaryModulesEnabled: boolean }>(
      '/api/v1/grad-studies/admin/production-settings',
      {
        method: 'PUT',
        body: JSON.stringify({ secondaryModulesEnabled: enableNext }),
      }
    );
    setTogglingSecondaryModules(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث إعداد الوحدات الإضافية.' : 'Failed to update secondary modules setting.'),
      });
      return;
    }
    await Promise.all([loadAll(), refreshPublicStatus()]);
    setFeedback({
      type: 'ok',
      text: enableNext
        ? isAr
          ? 'تم إظهار الوحدات الإضافية (الجودة، الأرشيف، الإنذارات، المسار، الإعلانات والاستبيانات).'
          : 'Secondary modules enabled (QA Center, Alumni Archive, Warnings, Lifecycle, Notices & Surveys).'
        : isAr
          ? 'تم تفعيل الوضع المبسط وإخفاء الوحدات الإضافية من القائمة الرئيسية.'
          : 'Minimal mode enabled — secondary modules hidden from navigation.',
    });
  };

  const handleDownloadDbBackup = async () => {
    if (!token) return;
    setDownloadingBackup(true);
    setFeedback(null);
    try {
      const res = await fetch('/api/v1/grad-studies/admin/database/backup', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        setFeedback({
          type: 'err',
          text:
            (isAr ? errJson.messageAr : errJson.messageEn) ||
            errJson.messageEn ||
            errJson.error ||
            (isAr ? 'تعذر تحميل نسخة قاعدة البيانات.' : 'Failed to download database backup.'),
        });
        return;
      }
      const blob = await res.blob();
      const stamp = new Date().toISOString().slice(0, 10);
      downloadBlob(blob, `alrifaq-sis-backup-${stamp}.db`);
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم تنزيل نسخة احتياطية متسقة من قاعدة البيانات بنجاح.'
          : 'Consistent SQLite database snapshot downloaded successfully.',
      });
    } catch {
      setFeedback({
        type: 'err',
        text: isAr ? 'تعذر الاتصال بالخادم لتنزيل النسخة الاحتياطية.' : 'Failed to connect for backup download.',
      });
    } finally {
      setDownloadingBackup(false);
    }
  };

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  const getScopeOptions = useCallback(
    (level: ScopeLevel): Array<{ id: string; label: string }> => {
      if (level === ScopeLevel.UNIVERSITY) {
        return [
          {
            id: 'univ-alrifaq',
            label: isAr
              ? 'جامعة الرفاق الأهلية (univ-alrifaq)'
              : 'Al-Rifaq University (univ-alrifaq)',
          },
        ];
      }
      if (level === ScopeLevel.COLLEGE) {
        return scopeTargets.colleges.map((c) => ({
          id: c.id,
          label: `${isAr ? c.name_ar : c.name_en} (${c.code || c.id})`,
        }));
      }
      if (level === ScopeLevel.DEPARTMENT) {
        return scopeTargets.departments.map((d) => ({
          id: d.id,
          label: `${isAr ? d.name_ar : d.name_en} (${d.code || d.id})`,
        }));
      }
      if (level === ScopeLevel.COURSE) {
        return scopeTargets.courses.map((c) => ({
          id: c.id,
          label: `${c.code ? `${c.code} — ` : ''}${isAr ? c.name_ar : c.name_en}`,
        }));
      }
      return scopeTargets.theses.map((t) => ({
        id: t.id,
        label: `${isAr ? t.name_ar : t.name_en} (${t.id})`,
      }));
    },
    [isAr, scopeTargets]
  );

  const resolveScopeTargetLabel = useCallback(
    (level: ScopeLevel, targetId: string): string => {
      const match = getScopeOptions(level).find((o) => o.id === targetId);
      return match ? match.label : targetId;
    },
    [getScopeOptions]
  );

  const categoryLabel = useCallback(
    (cat: string): string => {
      const found = PERMISSION_CATEGORIES.find((c) => c.value === cat);
      if (!found) return cat;
      return isAr ? found.ar : found.en;
    },
    [isAr]
  );

  const getRoleLabel = useCallback(
    (code: string): string => {
      const meta = rolesCatalog.find((r) => r.code === code);
      if (meta) return isAr ? meta.nameAr : meta.nameEn;
      const staticLbl = ROLE_LABELS[code as RoleCode];
      if (staticLbl) return isAr ? staticLbl.ar : staticLbl.en;
      return code;
    },
    [isAr, rolesCatalog]
  );

  const isReadOnlyRoleCode = useCallback(
    (code: string): boolean => {
      if (code === RoleCode.QUALITY_ASSURANCE_OFFICER) return true;
      const meta = rolesCatalog.find((r) => r.code === code);
      return Boolean(meta?.isReadOnly || meta?.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER);
    },
    [rolesCatalog]
  );

  const roleCategoryLabel = useCallback(
    (cat: string): string => {
      const found = ROLE_CATEGORIES.find((c) => c.value === cat);
      if (!found) return cat;
      return isAr ? found.ar : found.en;
    },
    [isAr]
  );

  // Inherited permissions set for the user currently open in the editor modal
  const modalInheritedPerms = useMemo(() => {
    if (!editingUser) return new Set<string>();
    const nowMs = Date.now();
    const activeRoleCodes = new Set(
      editingUser.roles
        .filter((r) => !r.expiresAt || new Date(r.expiresAt).getTime() > nowMs)
        .map((r) => r.roleCode)
    );
    const inherited = new Set<string>();
    for (const rp of rolePermissions) {
      if (activeRoleCodes.has(rp.role_code)) {
        inherited.add(rp.permission_code);
      }
    }
    return inherited;
  }, [editingUser, rolePermissions]);

  const modalStats = useMemo(() => {
    if (!editingUser) {
      return { inherited: 0, allowOverrides: 0, denyOverrides: 0, effective: 0 };
    }
    const nowMs = Date.now();
    const eff = new Set(modalInheritedPerms);
    let allowCount = 0;
    let denyCount = 0;
    const isQa = editingUser.roles.some((r) => isReadOnlyRoleCode(r.roleCode));
    const isSysAdminUser =
      editingUser.id === actor?.userId ||
      editingUser.roles.some(
        (r) =>
          r.roleCode === RoleCode.SYSTEM_ADMIN ||
          rolesCatalog.find((rd) => rd.code === r.roleCode)?.baseRoleCode ===
            RoleCode.SYSTEM_ADMIN
      );
    for (const ov of editingUser.permissionOverrides) {
      const valid = !ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs;
      if (!valid) continue;
      if (ov.effect === 'DENY') {
        denyCount += 1;
        eff.delete(ov.permissionCode);
      } else if (ov.effect === 'ALLOW') {
        allowCount += 1;
        const blockedForQa =
          isQa &&
          ov.permissionCode !== 'AUDIT_COMPLIANCE_VIEW' &&
          !ov.permissionCode.startsWith('QA_');
        const blockedForSysAdmin =
          isSysAdminUser && RESTRICTED_ADMIN_PERMISSIONS.has(ov.permissionCode);
        if (!blockedForQa && !blockedForSysAdmin) {
          eff.add(ov.permissionCode);
        }
      }
    }
    return {
      inherited: modalInheritedPerms.size,
      allowOverrides: allowCount,
      denyOverrides: denyCount,
      effective: eff.size,
    };
  }, [actor?.userId, editingUser, isReadOnlyRoleCode, modalInheritedPerms, rolesCatalog]);

  const filteredUsers = useMemo(() => {
    const q = userSearch.trim().toLowerCase();
    return users.filter((u) => {
      const active = u.isActive !== false;
      if (userStatusFilter === 'ACTIVE' && !active) return false;
      if (userStatusFilter === 'SUSPENDED' && active) return false;
      if (userRoleFilter && !u.roles.some((r) => r.roleCode === userRoleFilter)) {
        return false;
      }
      if (
        userOverrideFilter === 'OVERRIDES_ONLY' &&
        (u.permissionOverrides || []).length === 0
      ) {
        return false;
      }
      if (
        userOverrideFilter === 'EXPIRING_ROLES' &&
        !u.roles.some((r) => Boolean(r.expiresAt))
      ) {
        return false;
      }
      if (!q) return true;
      return (
        u.fullNameAr.toLowerCase().includes(q) ||
        u.fullNameEn.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.nationalId.toLowerCase().includes(q) ||
        (u.phoneNumber || '').toLowerCase().includes(q) ||
        u.roles.some((r) => {
          const roleMeta = rolesCatalog.find((rc) => rc.code === r.roleCode);
          const staticLbl = ROLE_LABELS[r.roleCode as RoleCode];
          return (
            r.roleCode.toLowerCase().includes(q) ||
            (roleMeta?.nameAr || staticLbl?.ar || '').toLowerCase().includes(q) ||
            (roleMeta?.nameEn || staticLbl?.en || '').toLowerCase().includes(q)
          );
        })
      );
    });
  }, [rolesCatalog, userOverrideFilter, userRoleFilter, userSearch, userStatusFilter, users]);

  const collegeOptions: SearchableOption[] = useMemo(
    () =>
      org.colleges.map((c) => ({
        value: c.id,
        code: c.code,
        label: isAr ? c.name_ar : c.name_en,
        keywords: `${c.name_ar} ${c.name_en} ${c.code}`,
      })),
    [isAr, org.colleges]
  );

  const departmentOptions: SearchableOption[] = useMemo(
    () =>
      org.departments.map((d) => ({
        value: d.id,
        code: d.code,
        label: isAr ? d.name_ar : d.name_en,
        keywords: `${d.name_ar} ${d.name_en} ${d.code}`,
      })),
    [isAr, org.departments]
  );

  const degreeTrackOptions: SearchableOption[] = useMemo(
    () => [
      {
        value: DegreeTrack.HIGH_DIPLOMA_MASTERS,
        code: 'MSc / Dip',
        label: isAr
          ? DEGREE_TRACK_LABELS.HIGH_DIPLOMA_MASTERS.ar
          : DEGREE_TRACK_LABELS.HIGH_DIPLOMA_MASTERS.en,
      },
      {
        value: DegreeTrack.DOCTORATE,
        code: 'PhD',
        label: isAr ? DEGREE_TRACK_LABELS.DOCTORATE.ar : DEGREE_TRACK_LABELS.DOCTORATE.en,
      },
    ],
    [isAr]
  );

  const allRoleCodesList = useMemo(
    () =>
      rolesCatalog.length > 0
        ? rolesCatalog.map((r) => r.code)
        : (Object.values(RoleCode) as string[]),
    [rolesCatalog]
  );

  const roleSelectOptions: SearchableOption[] = useMemo(() => {
    if (rolesCatalog.length > 0) {
      return rolesCatalog.map((r) => ({
        value: r.code,
        code: r.code,
        label: isAr ? r.nameAr : r.nameEn,
        keywords: `${r.nameAr} ${r.nameEn} ${r.code}`,
      }));
    }
    return Object.values(RoleCode).map((rc) => ({
      value: rc,
      code: rc,
      label: isAr ? ROLE_LABELS[rc].ar : ROLE_LABELS[rc].en,
      keywords: `${ROLE_LABELS[rc].ar} ${ROLE_LABELS[rc].en} ${rc}`,
    }));
  }, [isAr, rolesCatalog]);

  const roleFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل الأدوار الوظيفية' : 'All Roles' },
      ...roleSelectOptions,
    ],
    [isAr, roleSelectOptions]
  );

  const userStatusFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: 'ALL', label: isAr ? 'جميع الحالات' : 'All Statuses' },
      { value: 'ACTIVE', label: isAr ? 'نشط فقط' : 'Active Only' },
      { value: 'SUSPENDED', label: isAr ? 'موقوف فقط' : 'Suspended Only' },
    ],
    [isAr]
  );

  const roleCategorySelectOptions: SearchableOption[] = useMemo(
    () =>
      ROLE_CATEGORIES.map((c) => ({
        value: c.value,
        code: c.value,
        label: isAr ? c.ar : c.en,
        keywords: `${c.ar} ${c.en} ${c.value}`,
      })),
    [isAr]
  );

  const roleCategoryFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: 'ALL', label: isAr ? 'كل التصنيفات' : 'All Categories' },
      ...roleCategorySelectOptions,
    ],
    [isAr, roleCategorySelectOptions]
  );

  const optionalRoleSelectOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'بدون (اختياري)' : 'None (Optional)' },
      ...roleSelectOptions,
    ],
    [isAr, roleSelectOptions]
  );

  const filteredRolesCatalog = useMemo(() => {
    const q = roleSearch.trim().toLowerCase();
    return rolesCatalog.filter((r) => {
      if (roleCategoryFilter !== 'ALL' && r.category !== roleCategoryFilter) return false;
      if (roleCustomOnly && r.isSystem) return false;
      if (!q) return true;
      return (
        r.code.toLowerCase().includes(q) ||
        r.nameAr.toLowerCase().includes(q) ||
        r.nameEn.toLowerCase().includes(q) ||
        (r.descriptionAr || '').toLowerCase().includes(q) ||
        (r.descriptionEn || '').toLowerCase().includes(q)
      );
    });
  }, [roleCategoryFilter, roleCustomOnly, roleSearch, rolesCatalog]);

  const filteredRoleEditorPermissions = useMemo(() => {
    if (!editingRole) return [];
    const q = editingRolePermSearch.trim().toLowerCase();
    return permissions.filter((p) => {
      if (editingRolePermCat !== 'ALL' && p.category !== editingRolePermCat) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q)
      );
    });
  }, [editingRole, editingRolePermCat, editingRolePermSearch, permissions]);

  const userOverrideFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: 'ALL', label: isAr ? 'كل الحسابات' : 'All Accounts' },
      {
        value: 'OVERRIDES_ONLY',
        label: isAr ? 'تحتوي تعديلات صلاحيات فردية' : 'With Permission Overrides',
      },
      {
        value: 'EXPIRING_ROLES',
        label: isAr ? 'أدوار مؤقتة بموعد انتهاء' : 'With Temporary / Expiring Roles',
      },
    ],
    [isAr]
  );

  const scopeLevelOptions: SearchableOption[] = useMemo(
    () =>
      Object.values(ScopeLevel).map((sl) => ({
        value: sl,
        code: sl,
        label: `Scope: ${sl}`,
      })),
    []
  );

  const categorySelectOptions: SearchableOption[] = useMemo(
    () =>
      PERMISSION_CATEGORIES.map((c) => ({
        value: c.value,
        code: c.value,
        label: isAr ? c.ar : c.en,
        keywords: `${c.ar} ${c.en} ${c.value}`,
      })),
    [isAr]
  );

  const categoryFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: 'ALL', label: isAr ? 'كل التصنيفات' : 'All Categories' },
      ...categorySelectOptions,
    ],
    [categorySelectOptions, isAr]
  );

  const filteredModalPermissions = useMemo(() => {
    if (!editingUser) return [];
    const q = modalPermSearch.trim().toLowerCase();
    const overrideCodes = new Set(editingUser.permissionOverrides.map((o) => o.permissionCode));
    return permissions.filter((p) => {
      if (modalPermCat !== 'ALL' && p.category !== modalPermCat) return false;
      if (modalOverridesOnly && !overrideCodes.has(p.code)) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q)
      );
    });
  }, [editingUser, modalOverridesOnly, modalPermCat, modalPermSearch, permissions]);

  const filteredCatalogPermissions = useMemo(() => {
    const q = permSearch.trim().toLowerCase();
    return permissions.filter((p) => {
      if (permCategoryFilter !== 'ALL' && p.category !== permCategoryFilter) return false;
      if (permCustomOnly && p.isSystem) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.nameAr.toLowerCase().includes(q) ||
        p.nameEn.toLowerCase().includes(q) ||
        p.descriptionAr.toLowerCase().includes(q) ||
        p.descriptionEn.toLowerCase().includes(q)
      );
    });
  }, [permCategoryFilter, permCustomOnly, permSearch, permissions]);

  if (!actor || !canManageSysAdmin) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        {isAr
          ? 'لوحة الإدارة العليا متاحة فقط لصلاحية مدير النظام (SYSTEM_ADMIN). قم بتبديل الحساب إلى مدير النظام لتنفيذ الإعدادات.'
          : 'The System Administration Console requires the SYSTEM_ADMIN role. Switch to System Administrator to manage parameters, organization, users, permissions, and system health.'}
      </div>
    );
  }

  const saveParameters = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingParams(true);
    try {
      const res = await apiFetch('/api/v1/grad-studies/admin/parameters', {
        method: 'PUT',
        body: JSON.stringify(params),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to save parameters' });
        return;
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تم حفظ كافة قواعد المنظومة والمعايير الأكاديمية وتحديث كافة البرامج بنجاح.'
          : 'All university rules and Decree 501 parameters updated across all programs.',
      });
      loadAll();
    } finally {
      setSavingParams(false);
    }
  };

  const resetParametersToDefaults = async () => {
    setFeedback(null);
    setSavingParams(true);
    try {
      const res = await apiFetch<{ parameters: AcademicParams }>(
        '/api/v1/grad-studies/admin/parameters/reset',
        { method: 'POST' }
      );
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to reset parameters' });
        return;
      }
      setParams(res.data.parameters);
      setFeedback({
        type: 'ok',
        text: isAr
          ? 'تمت استعادة القيم الافتراضية اللائحية للقرار رقم (501) بنجاح.'
          : 'System rules reset to Decree No. 501 regulatory defaults.',
      });
      loadAll();
    } finally {
      setSavingParams(false);
    }
  };

  const savePublicAdmissionsSettings = async (overrideEnabled?: boolean) => {
    setSavingPublicAdmissions(true);
    setFeedback(null);
    try {
      const nextEnabled =
        overrideEnabled !== undefined ? overrideEnabled : publicAdmissions.enabled;
      const res = await apiFetch<{ config: PublicAdmissionsConfig }>(
        '/api/v1/grad-studies/admissions/public-settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: nextEnabled,
            intakeTermAr: publicAdmissions.intakeTermAr,
            intakeTermEn: publicAdmissions.intakeTermEn,
            closedNoticeAr: publicAdmissions.closedNoticeAr,
            closedNoticeEn: publicAdmissions.closedNoticeEn,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || 'Failed to update public admissions policy',
        });
        return;
      }
      setPublicAdmissions(res.data.config);
      await refreshPublicStatus();
      setFeedback({
        type: 'ok',
        text: res.data.config.enabled
          ? isAr
            ? 'تم تفعيل بوابة القبول الإلكتروني للطلبة الجدد وإتاحتها للجمهور على صفحة الدخول.'
            : 'Online admission application is now publicly available on the university portal.'
          : isAr
            ? 'تم إغلاق التقديم الإلكتروني العام للطلبة الجدد ولن يظهر للجمهور.'
            : 'Public online admission application has been closed for external applicants.',
      });
    } finally {
      setSavingPublicAdmissions(false);
    }
  };

  const createCollege = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/grad-studies/admin/colleges', {
      method: 'POST',
      body: JSON.stringify(newCollege),
    });
    if (res.ok) {
      setNewCollege({ code: '', nameAr: '', nameEn: '' });
      setFeedback({ type: 'ok', text: isAr ? 'تمت إضافة الكلية.' : 'College created.' });
      loadAll();
      refreshPublicStatus();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Error' });
    }
  };

  const createDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/grad-studies/admin/departments', {
      method: 'POST',
      body: JSON.stringify(newDept),
    });
    if (res.ok) {
      setNewDept((d) => ({ ...d, code: '', nameAr: '', nameEn: '' }));
      setFeedback({ type: 'ok', text: isAr ? 'تمت إضافة القسم العلمي.' : 'Department created.' });
      loadAll();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Error' });
    }
  };

  const createProgram = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await apiFetch('/api/v1/grad-studies/admin/programs', {
      method: 'POST',
      body: JSON.stringify(newProg),
    });
    if (res.ok) {
      setNewProg((p) => ({ ...p, code: '', nameAr: '', nameEn: '' }));
      setFeedback({ type: 'ok', text: isAr ? 'تمت إضافة البرنامج الأكاديمي.' : 'Program created.' });
      loadAll();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Error' });
    }
  };

  const deleteOrgItem = async (type: 'colleges' | 'departments' | 'programs', id: string) => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/admin/${type}/${id}`, { method: 'DELETE' });
    if (res.ok) {
      setFeedback({ type: 'ok', text: isAr ? 'تم الحذف بنجاح.' : 'Record deleted.' });
      loadAll();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Cannot delete referenced record' });
    }
  };

  const saveEditCollege = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingCollege || savingOrgEdit) return;
    setFeedback(null);
    setSavingOrgEdit(true);
    try {
      const res = await apiFetch(`/api/v1/grad-studies/admin/colleges/${editingCollege.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          code: editingCollege.code.trim(),
          nameAr: editingCollege.nameAr.trim(),
          nameEn: editingCollege.nameEn.trim(),
        }),
      });
      if (res.ok) {
        setEditingCollege(null);
        setFeedback({ type: 'ok', text: isAr ? 'تم تحديث بيانات الكلية.' : 'College updated.' });
        loadAll();
        refreshPublicStatus();
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Error updating college' });
      }
    } finally {
      setSavingOrgEdit(false);
    }
  };

  const saveEditDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingDepartment || savingOrgEdit) return;
    setFeedback(null);
    setSavingOrgEdit(true);
    try {
      const res = await apiFetch(`/api/v1/grad-studies/admin/departments/${editingDepartment.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          collegeId: editingDepartment.collegeId,
          code: editingDepartment.code.trim(),
          nameAr: editingDepartment.nameAr.trim(),
          nameEn: editingDepartment.nameEn.trim(),
        }),
      });
      if (res.ok) {
        setEditingDepartment(null);
        setFeedback({ type: 'ok', text: isAr ? 'تم تحديث بيانات القسم العلمي.' : 'Department updated.' });
        loadAll();
        refreshPublicStatus();
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Error updating department' });
      }
    } finally {
      setSavingOrgEdit(false);
    }
  };

  const createUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const roleCodes = newUser.secondaryRoleCode
      ? Array.from(new Set([newUser.roleCode, newUser.secondaryRoleCode]))
      : [newUser.roleCode];
    const rolesPayload = roleCodes.map((rc) => ({
      roleCode: rc,
      expiresAt: newUser.expiresAt.trim() ? newUser.expiresAt.trim() : null,
    }));
    const res = await apiFetch('/api/v1/grad-studies/admin/users', {
      method: 'POST',
      body: JSON.stringify({
        email: newUser.email,
        nationalId: newUser.nationalId,
        phoneNumber: newUser.phoneNumber,
        fullNameAr: newUser.fullNameAr,
        fullNameEn: newUser.fullNameEn,
        academicRankAr: newUser.academicRankAr,
        academicRankEn: newUser.academicRankEn,
        roles: rolesPayload,
        scopeLevel: newUser.scopeLevel,
        targetId: newUser.targetId,
        passcode: newUser.passcode,
      }),
    });
    if (res.ok) {
      setNewUser((u) => ({
        ...u,
        email: '',
        nationalId: '',
        phoneNumber: '',
        fullNameAr: '',
        fullNameEn: '',
        secondaryRoleCode: '',
        expiresAt: '',
        passcode: '',
      }));
      setFeedback({
        type: 'ok',
        text: isAr ? 'تم إنشاء الحساب وتعيين الصلاحية والنطاق.' : 'User created & role assigned.',
      });
      loadAll();
      refreshPublicStatus();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create user' });
    }
  };

  const openUserPermissionsModal = (user: AdminUserItem) => {
    setFeedback(null);
    setEditUserPasscode('');
    setModalPermSearch('');
    setModalPermCat('ALL');
    setModalOverridesOnly(false);
    setAddRoleCode(user.roles[0]?.roleCode || RoleCode.COURSE_INSTRUCTOR);
    setAddRoleExpiresAt('');
    const defaultCol = scopeTargets.colleges[0]?.id || 'col-eng';
    setAddScopeLevel(ScopeLevel.COLLEGE);
    setAddScopeTargetId(defaultCol);
    // Deep clone arrays so cancelling discards edits cleanly
    setEditingUser({
      ...user,
      roles: user.roles.map((r) => ({ ...r })),
      scopes: user.scopes.map((s) => ({ ...s })),
      permissionOverrides: (user.permissionOverrides || []).map((o) => ({ ...o })),
    });
  };

  const setUserPermissionEffect = (
    permissionCode: string,
    nextMode: 'INHERIT' | PermissionEffect
  ) => {
    setEditingUser((prev) => {
      if (!prev) return null;
      const filtered = prev.permissionOverrides.filter((o) => o.permissionCode !== permissionCode);
      if (nextMode === 'INHERIT') {
        return { ...prev, permissionOverrides: filtered };
      }
      const existing = prev.permissionOverrides.find((o) => o.permissionCode === permissionCode);
      const updatedOverride: UserPermissionOverride = {
        id: existing?.id || `uov-${permissionCode}`,
        permissionCode,
        effect: nextMode,
        expiresAt: existing?.expiresAt ?? null,
        notes: existing?.notes ?? null,
      };
      return { ...prev, permissionOverrides: [...filtered, updatedOverride] };
    });
  };

  const updateUserOverrideMeta = (
    permissionCode: string,
    patch: Partial<Pick<UserPermissionOverride, 'notes' | 'expiresAt'>>
  ) => {
    setEditingUser((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        permissionOverrides: prev.permissionOverrides.map((o) =>
          o.permissionCode === permissionCode ? { ...o, ...patch } : o
        ),
      };
    });
  };

  const addRoleToEditingUser = () => {
    setEditingUser((prev) => {
      if (!prev) return null;
      if (prev.roles.some((r) => r.roleCode === addRoleCode)) return prev;
      return {
        ...prev,
        roles: [
          ...prev.roles,
          {
            id: `role-${Date.now()}`,
            roleCode: addRoleCode,
            expiresAt: addRoleExpiresAt.trim() ? addRoleExpiresAt.trim() : null,
          },
        ],
      };
    });
    setAddRoleExpiresAt('');
  };

  const addScopeToEditingUser = () => {
    const targetId =
      addScopeTargetId ||
      getScopeOptions(addScopeLevel)[0]?.id ||
      'univ-alrifaq';
    setEditingUser((prev) => {
      if (!prev) return null;
      if (prev.scopes.some((s) => s.scopeLevel === addScopeLevel && s.targetId === targetId)) {
        return prev;
      }
      return {
        ...prev,
        scopes: [
          ...prev.scopes,
          {
            id: `scope-${Date.now()}`,
            scopeLevel: addScopeLevel,
            targetId,
          },
        ],
      };
    });
  };

  const updateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;
    setSavingUser(true);
    setFeedback(null);
    try {
      const res = await apiFetch(`/api/v1/grad-studies/admin/users/${editingUser.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          email: editingUser.email,
          nationalId: editingUser.nationalId,
          phoneNumber: editingUser.phoneNumber ?? '',
          isActive: editingUser.isActive !== false,
          fullNameAr: editingUser.fullNameAr,
          fullNameEn: editingUser.fullNameEn,
          academicRankAr: editingUser.academicRankAr,
          academicRankEn: editingUser.academicRankEn,
          roles: editingUser.roles.map((r) => ({
            roleCode: r.roleCode,
            expiresAt: r.expiresAt || null,
          })),
          scopes: editingUser.scopes.map((s) => ({
            scopeLevel: s.scopeLevel,
            targetId: s.targetId,
          })),
          overrides: editingUser.permissionOverrides.map((o) => ({
            permissionCode: o.permissionCode,
            effect: o.effect,
            expiresAt: o.expiresAt || null,
            notes: o.notes || null,
          })),
          ...(editUserPasscode.trim() ? { passcode: editUserPasscode.trim() } : {}),
        }),
      });
      if (res.ok) {
        const editedSelf = editingUser.id === actor.userId;
        setEditingUser(null);
        setFeedback({
          type: 'ok',
          text: isAr
            ? 'تم حفظ بيانات المستخدم والأدوار والنطاقات والتعديلات الفردية وتوثيقها بسجل المراقبة.'
            : 'User profile, status, roles, scopes, and permission overrides updated and logged.',
        });
        await Promise.all([loadAll(), refreshPublicStatus()]);
        if (editedSelf) await refreshActor();
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Update failed' });
      }
    } finally {
      setSavingUser(false);
    }
  };

  const toggleUserActive = async (user: AdminUserItem) => {
    setFeedback(null);
    const nextActive = user.isActive === false;
    const res = await apiFetch(`/api/v1/grad-studies/admin/users/${user.id}`, {
      method: 'PUT',
      body: JSON.stringify({ isActive: nextActive }),
    });
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: nextActive
          ? isAr
            ? `تم إعادة تفعيل حساب (${user.fullNameAr}).`
            : `Reactivated user account (${user.fullNameEn}).`
          : isAr
            ? `تم إيقاف/تعليق حساب (${user.fullNameAr}).`
            : `Suspended user account (${user.fullNameEn}).`,
      });
      await Promise.all([loadAll(), refreshPublicStatus()]);
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update account status' });
    }
  };

  const resetUserMfa = async (userId: string) => {
    setFeedback(null);
    setResettingMfaUserId(userId);
    try {
      const res = await apiFetch<{ clearedDevicesCount: number }>(
        `/api/v1/grad-studies/admin/users/${userId}/reset-mfa`,
        { method: 'POST' }
      );
      if (res.ok) {
        setEditingUser((prev) =>
          prev && prev.id === userId ? { ...prev, mfaVerifiedCount: 0 } : prev
        );
        setFeedback({
          type: 'ok',
          text: isAr
            ? `تمت إعادة ضبط أجهزة المصادقة الثنائية (${res.data.clearedDevicesCount}) لهذا الحساب.`
            : `Cleared ${res.data.clearedDevicesCount} MFA device(s) for this account.`,
        });
        await Promise.all([loadAll(), refreshPublicStatus()]);
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to reset MFA' });
      }
    } finally {
      setResettingMfaUserId(null);
    }
  };

  const openResetPasswordModal = (user: AdminUserItem) => {
    setResetPasswordError(null);
    setResetPasswordMode('SET_NEW');
    setResetPasswordValue('');
    setResetPasswordConfirm('');
    setShowResetPassword(false);
    setResetPasswordTarget(user);
  };

  const closeResetPasswordModal = () => {
    if (resettingPassword) return;
    setResetPasswordTarget(null);
    setResetPasswordValue('');
    setResetPasswordConfirm('');
    setResetPasswordError(null);
    setShowResetPassword(false);
  };

  const submitResetUserPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordTarget) return;
    setResetPasswordError(null);

    const trimmedPw = resetPasswordValue.trim();
    const trimmedConfirm = resetPasswordConfirm.trim();
    if (resetPasswordMode === 'SET_NEW') {
      if (trimmedPw.length < 6) {
        setResetPasswordError(
          isAr
            ? 'يجب أن لا تقل كلمة المرور الجديدة عن 6 أحرف.'
            : 'New password must be at least 6 characters.'
        );
        return;
      }
      if (trimmedPw.length > 128) {
        setResetPasswordError(
          isAr
            ? 'كلمة المرور طويلة جداً (الحد الأقصى 128 حرفاً).'
            : 'Password exceeds maximum length of 128 characters.'
        );
        return;
      }
      if (trimmedPw !== trimmedConfirm) {
        setResetPasswordError(
          isAr
            ? 'كلمتا المرور غير متطابقتين.'
            : 'New password and confirmation do not match.'
        );
        return;
      }
    }

    setResettingPassword(true);
    try {
      const res = await apiFetch<{
        reset: boolean;
        hasCustomPassword: boolean;
        messageAr?: string;
        messageEn?: string;
      }>(`/api/v1/grad-studies/admin/users/${resetPasswordTarget.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify(
          resetPasswordMode === 'CLEAR_TO_PORTAL'
            ? { mode: 'CLEAR_TO_PORTAL' }
            : { mode: 'SET_NEW', newPassword: trimmedPw }
        ),
      });

      if (res.ok) {
        const nextHasCustom = Boolean(res.data?.hasCustomPassword);
        const targetId = resetPasswordTarget.id;
        setUsers((prev) =>
          prev.map((u) => (u.id === targetId ? { ...u, hasCustomPassword: nextHasCustom } : u))
        );
        setEditingUser((prev) =>
          prev && prev.id === targetId ? { ...prev, hasCustomPassword: nextHasCustom } : prev
        );
        setFeedback({
          type: 'ok',
          text:
            (isAr ? res.data?.messageAr : res.data?.messageEn) ||
            (isAr
              ? 'تمت إعادة تعيين كلمة مرور المستخدم بنجاح.'
              : 'User password has been reset successfully.'),
        });
        setResetPasswordTarget(null);
        setResetPasswordValue('');
        setResetPasswordConfirm('');
        setShowResetPassword(false);
        await Promise.all([loadAll(), refreshPublicStatus()]);
      } else {
        setResetPasswordError(
          res.errorMessage ||
            (isAr ? 'فشل إعادة تعيين كلمة المرور.' : 'Failed to reset user password.')
        );
      }
    } finally {
      setResettingPassword(false);
    }
  };

  const deleteUser = async (userId: string) => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/admin/users/${userId}`, { method: 'DELETE' });
    if (res.ok) {
      setFeedback({ type: 'ok', text: isAr ? 'تم حذف الحساب.' : 'User deleted.' });
      loadAll();
      refreshPublicStatus();
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Delete failed' });
    }
  };

  const createCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingRole(true);
    try {
      const res = await apiFetch<{ role: RoleDefinition }>('/api/v1/grad-studies/admin/roles', {
        method: 'POST',
        body: JSON.stringify({
          code: newRole.code,
          nameAr: newRole.nameAr,
          nameEn: newRole.nameEn,
          descriptionAr: newRole.descriptionAr,
          descriptionEn: newRole.descriptionEn,
          category: newRole.category,
          baseRoleCode: newRole.baseRoleCode || null,
          cloneFromRoleCode: newRole.cloneFromRoleCode || null,
          isReadOnly: newRole.isReadOnly,
        }),
      });
      if (res.ok) {
        setNewRole({
          code: '',
          nameAr: '',
          nameEn: '',
          descriptionAr: '',
          descriptionEn: '',
          category: 'ACADEMIC',
          baseRoleCode: '',
          cloneFromRoleCode: '',
          isReadOnly: false,
        });
        setFeedback({
          type: 'ok',
          text: isAr
            ? `تم إنشاء الدور الوظيفي الجديد (${res.data.role.code}).`
            : `Custom role (${res.data.role.code}) created successfully.`,
        });
        await Promise.all([loadAll(), refreshPublicStatus()]);
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create role' });
      }
    } finally {
      setSavingRole(false);
    }
  };

  const openRoleEditor = (role: RoleDefinition) => {
    setFeedback(null);
    setEditingRolePermSearch('');
    setEditingRolePermCat('ALL');
    setEditingRole({
      ...role,
      descriptionAr: role.descriptionAr || '',
      descriptionEn: role.descriptionEn || '',
      permissionCodes: [...(role.permissionCodes || [])],
      usersCount: role.usersCount ?? 0,
    });
  };

  const toggleEditingRolePerm = (permCode: string) => {
    setEditingRole((prev) => {
      if (!prev) return null;
      const currentPerms = prev.permissionCodes || [];
      const exists = currentPerms.includes(permCode);
      return {
        ...prev,
        permissionCodes: exists
          ? currentPerms.filter((p) => p !== permCode)
          : [...currentPerms, permCode],
      };
    });
  };

  const bulkToggleEditingRoleFilteredPerms = (enable: boolean) => {
    setEditingRole((prev) => {
      if (!prev) return null;
      const isSysRole = prev.code === RoleCode.SYSTEM_ADMIN;
      const isSysDerived = isSysRole || prev.baseRoleCode === RoleCode.SYSTEM_ADMIN;
      const readOnlyLocked = prev.isReadOnly || prev.code === RoleCode.QUALITY_ASSURANCE_OFFICER;
      const filteredCodes = filteredRoleEditorPermissions
        .filter((p) => {
          if (isSysRole && p.code === 'SYSTEM_ADMIN_MANAGE') return false;
          if (isSysDerived && RESTRICTED_ADMIN_PERMISSIONS.has(p.code)) return false;
          if (readOnlyLocked && p.code !== 'AUDIT_COMPLIANCE_VIEW' && !p.code.startsWith('QA_')) {
            return false;
          }
          return true;
        })
        .map((p) => p.code);
      const nextSet = new Set(prev.permissionCodes || []);
      for (const code of filteredCodes) {
        if (enable) nextSet.add(code);
        else nextSet.delete(code);
      }
      return { ...prev, permissionCodes: Array.from(nextSet) };
    });
  };

  const saveEditedRole = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRole) return;
    setFeedback(null);
    setSavingRole(true);
    try {
      const res = await apiFetch<{ role: RoleDefinition }>(
        `/api/v1/grad-studies/admin/roles/${editingRole.code}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            nameAr: editingRole.nameAr,
            nameEn: editingRole.nameEn,
            descriptionAr: editingRole.descriptionAr,
            descriptionEn: editingRole.descriptionEn,
            category: editingRole.category,
            baseRoleCode: editingRole.isSystem ? editingRole.baseRoleCode : editingRole.baseRoleCode || null,
            isReadOnly: editingRole.isReadOnly,
            permissionCodes: editingRole.permissionCodes,
          }),
        }
      );
      if (res.ok) {
        const savedCode = editingRole.code;
        setEditingRole(null);
        setFeedback({
          type: 'ok',
          text: isAr
            ? `تم تحديث الدور الوظيفي (${savedCode}) ومصفوفة صلاحياته.`
            : `Role (${savedCode}) and its permission policy updated.`,
        });
        await Promise.all([loadAll(), refreshPublicStatus(), refreshActor()]);
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update role' });
      }
    } finally {
      setSavingRole(false);
    }
  };

  const deleteCustomRole = async (code: string) => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/admin/roles/${code}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: isAr ? `تم حذف الدور المخصص (${code}).` : `Custom role (${code}) deleted.`,
      });
      await Promise.all([loadAll(), refreshPublicStatus()]);
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to delete role' });
    }
  };

  const createCustomPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSavingPermission(true);
    try {
      const res = await apiFetch<{ permission: PermissionDefinition }>(
        '/api/v1/grad-studies/admin/permissions',
        {
          method: 'POST',
          body: JSON.stringify(newPermission),
        }
      );
      if (res.ok) {
        setNewPermission({
          code: '',
          nameAr: '',
          nameEn: '',
          category: 'CUSTOM',
          descriptionAr: '',
          descriptionEn: '',
          defaultRoles: [RoleCode.UNIVERSITY_GRAD_DIRECTOR],
        });
        setFeedback({
          type: 'ok',
          text: isAr
            ? `تم إنشاء الصلاحية الجديدة (${res.data.permission.code}) وربطها بالأدوار المحددة.`
            : `Custom permission (${res.data.permission.code}) created and mapped to selected roles.`,
        });
        await Promise.all([loadAll(), refreshActor()]);
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to create permission' });
      }
    } finally {
      setSavingPermission(false);
    }
  };

  const saveEditedPermission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPermission) return;
    setFeedback(null);
    setSavingPermission(true);
    try {
      const res = await apiFetch(`/api/v1/grad-studies/admin/permissions/${editingPermission.code}`, {
        method: 'PUT',
        body: JSON.stringify({
          nameAr: editingPermission.nameAr,
          nameEn: editingPermission.nameEn,
          category: editingPermission.category,
          descriptionAr: editingPermission.descriptionAr,
          descriptionEn: editingPermission.descriptionEn,
          defaultRoles: editingPermission.defaultRoles,
        }),
      });
      if (res.ok) {
        const updatedCode = editingPermission.code;
        setEditingPermission(null);
        setFeedback({
          type: 'ok',
          text: isAr
            ? `تم تحديث سياسة الأدوار وبيانات الصلاحية (${updatedCode}).`
            : `Permission policy (${updatedCode}) updated.`,
        });
        await Promise.all([loadAll(), refreshActor()]);
      } else {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update permission' });
      }
    } finally {
      setSavingPermission(false);
    }
  };

  const deleteCustomPermission = async (code: string) => {
    setFeedback(null);
    const res = await apiFetch(`/api/v1/grad-studies/admin/permissions/${code}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      setFeedback({
        type: 'ok',
        text: isAr ? `تم حذف الصلاحية المخصصة (${code}).` : `Custom permission (${code}) deleted.`,
      });
      await Promise.all([loadAll(), refreshActor()]);
    } else {
      setFeedback({ type: 'err', text: res.errorMessage || 'Failed to delete permission' });
    }
  };

  const toggleNewPermRole = (role: string) => {
    setNewPermission((prev) => ({
      ...prev,
      defaultRoles: prev.defaultRoles.includes(role)
        ? prev.defaultRoles.filter((r) => r !== role)
        : [...prev.defaultRoles, role],
    }));
  };

  const toggleEditPermRole = (role: string) => {
    setEditingPermission((prev) => {
      if (!prev) return null;
      return {
        ...prev,
        defaultRoles: prev.defaultRoles.includes(role)
          ? prev.defaultRoles.filter((r) => r !== role)
          : [...prev.defaultRoles, role],
      };
    });
  };

  const newUserScopeOptions = getScopeOptions(newUser.scopeLevel);
  const addScopeOptions = getScopeOptions(addScopeLevel);
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const resetPasswordModal = resetPasswordTarget ? (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="admin-reset-pw-title"
    >
      <form
        onSubmit={submitResetUserPassword}
        className="w-full max-w-md rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white p-5 shadow-xl space-y-4 max-h-[92dvh] overflow-y-auto pb-safe"
      >
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
          <div>
            <h3
              id="admin-reset-pw-title"
              className="text-sm font-semibold text-slate-900 flex items-center gap-2"
            >
              <KeyRound className="w-4 h-4 text-emerald-800 shrink-0" />
              <span>
                {isAr ? 'إعادة تعيين كلمة مرور المستخدم' : 'Reset User Password'}
              </span>
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              {isAr ? resetPasswordTarget.fullNameAr : resetPasswordTarget.fullNameEn} ·{' '}
              <span className="font-mono">{resetPasswordTarget.email}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={closeResetPasswordModal}
            disabled={resettingPassword}
            aria-label={isAr ? 'إغلاق' : 'Close'}
            className="text-slate-500 hover:text-slate-800 p-1 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-700 flex items-center justify-between gap-2">
          <span>{isAr ? 'حالة كلمة المرور الحالية:' : 'Current credential mode:'}</span>
          <span className="font-medium text-slate-900">
            {resetPasswordTarget.hasCustomPassword
              ? isAr
                ? 'كلمة مرور خاصة بالمستخدم'
                : 'Custom User Password'
              : isAr
                ? 'رمز الدخول الموحد للمنظومة'
                : 'Shared Portal Passcode'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setResetPasswordMode('SET_NEW');
              setResetPasswordError(null);
            }}
            className={`rounded-lg border px-3 py-2 text-xs font-medium text-start transition-colors ${
              resetPasswordMode === 'SET_NEW'
                ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div>{isAr ? 'تعيين كلمة مرور جديدة' : 'Set New Password'}</div>
            <div className="text-[11px] font-normal text-slate-600 mt-0.5">
              {isAr ? 'كلمة مرور مستقلة للحساب' : 'Dedicated user credential'}
            </div>
          </button>
          <button
            type="button"
            disabled={!resetPasswordTarget.hasCustomPassword}
            onClick={() => {
              setResetPasswordMode('CLEAR_TO_PORTAL');
              setResetPasswordError(null);
            }}
            className={`rounded-lg border px-3 py-2 text-xs font-medium text-start transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
              resetPasswordMode === 'CLEAR_TO_PORTAL'
                ? 'border-amber-600 bg-amber-50 text-amber-900'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            <div>{isAr ? 'العودة للرمز الموحد' : 'Use Portal Passcode'}</div>
            <div className="text-[11px] font-normal text-slate-600 mt-0.5">
              {isAr ? 'إلغاء كلمة المرور الخاصة' : 'Clear custom password'}
            </div>
          </button>
        </div>

        {resetPasswordMode === 'SET_NEW' ? (
          <div className="space-y-3">
            <div>
              <label htmlFor="sys-reset-pw-new" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'كلمة المرور الجديدة (6 أحرف فأكثر)' : 'New Password (6+ characters)'}
              </label>
              <div className="relative">
                <input
                  id="sys-reset-pw-new"
                  type={showResetPassword ? 'text' : 'password'}
                  required
                  minLength={6}
                  maxLength={128}
                  dir="ltr"
                  autoComplete="new-password"
                  value={resetPasswordValue}
                  onChange={(e) => setResetPasswordValue(e.target.value)}
                  placeholder={isAr ? 'أدخل كلمة المرور الجديدة...' : 'Enter new password...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 pe-9 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => setShowResetPassword((s) => !s)}
                  aria-label={
                    showResetPassword
                      ? isAr
                        ? 'إخفاء كلمة المرور'
                        : 'Hide password'
                      : isAr
                        ? 'إظهار كلمة المرور'
                        : 'Show password'
                  }
                  className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                >
                  {showResetPassword ? (
                    <EyeOff className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>
            <div>
              <label htmlFor="sys-reset-pw-confirm" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'تأكيد كلمة المرور الجديدة' : 'Confirm New Password'}
              </label>
              <input
                id="sys-reset-pw-confirm"
                type={showResetPassword ? 'text' : 'password'}
                required
                minLength={6}
                maxLength={128}
                dir="ltr"
                autoComplete="new-password"
                value={resetPasswordConfirm}
                onChange={(e) => setResetPasswordConfirm(e.target.value)}
                placeholder={isAr ? 'أعد إدخال كلمة المرور...' : 'Re-enter new password...'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>
        ) : (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs text-amber-900">
            {isAr
              ? 'سيتم مسح كلمة المرور المخصصة لهذا المستخدم، وسيتعين عليه تسجيل الدخول باستخدام رمز الدخول الموحد للمنظومة.'
              : 'This clears the user’s custom password so they will sign in using the configured shared portal passcode.'}
          </div>
        )}

        {resetPasswordError && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            {resetPasswordError}
          </div>
        )}

        <p className="text-[11px] text-slate-500">
          {isAr
            ? 'يتم تشفير كلمة المرور فوراً وتوثيق العملية في سجل المراقبة دون حفظ نص كلمة المرور.'
            : 'Credentials are salted & hashed immediately and the reset event is recorded in the immutable audit trail.'}
        </p>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={closeResetPasswordModal}
            disabled={resettingPassword}
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={resettingPassword}
            className="rounded-lg bg-emerald-800 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            <KeyRound className="w-3.5 h-3.5 shrink-0" />
            <span>
              {resettingPassword
                ? isAr
                  ? 'جاري التنفيذ...'
                  : 'Resetting...'
                : resetPasswordMode === 'CLEAR_TO_PORTAL'
                  ? isAr
                    ? 'إلغاء كلمة المرور الخاصة'
                    : 'Revert to Portal Passcode'
                  : isAr
                    ? 'حفظ كلمة المرور الجديدة'
                    : 'Reset Password'}
            </span>
          </button>
        </div>
      </form>
    </div>
  ) : null;

  // Full Page: User Governance, Roles, Scopes & Fine-Grained Permission Overrides
  if (editingUser) {
    return (
      <>
      <form onSubmit={updateUser} className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى قائمة المستخدمين' : 'Back to Users & Permissions'}</span>
            </button>
            <h2 className="text-xl font-semibold text-slate-900 pt-1">
              {isAr
                ? `إدارة أدوار وصلاحيات المستخدم: ${editingUser.fullNameAr}`
                : `User Governance & Permissions: ${editingUser.fullNameEn}`}
            </h2>
            <p className="text-xs font-mono text-slate-500">
              {editingUser.email} · {editingUser.nationalId} ·{' '}
              {editingUser.isActive === false ? (
                <span className="text-red-700 font-semibold">
                  {isAr ? 'موقوف' : 'Suspended'}
                </span>
              ) : (
                <span className="text-emerald-800 font-semibold">
                  {isAr ? 'نشط' : 'Active'}
                </span>
              )}{' '}
              ·{' '}
              {editingUser.hasCustomPassword
                ? isAr
                  ? 'كلمة مرور خاصة'
                  : 'Custom Password'
                : isAr
                  ? 'رمز المنظومة الموحد'
                  : 'Portal Passcode'}{' '}
              ·{' '}
              {editingUser.mfaVerifiedCount > 0
                ? isAr
                  ? `${editingUser.mfaVerifiedCount} أجهزة MFA مفعلة`
                  : `${editingUser.mfaVerifiedCount} MFA active`
                : isAr
                  ? 'بدون MFA'
                  : 'No MFA'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditingUser(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={savingUser}
              className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span>
                {savingUser
                  ? isAr
                    ? 'جاري الحفظ...'
                    : 'Saving...'
                  : isAr
                    ? 'حفظ الأدوار والصلاحيات'
                    : 'Save Roles & Permissions'}
              </span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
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
              aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
              className="text-slate-500 hover:text-slate-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {/* Separation of Powers Guardrail Note */}
        {(editingUser.id === actor.userId ||
          editingUser.roles.some(
            (r) =>
              r.roleCode === RoleCode.SYSTEM_ADMIN ||
              rolesCatalog.find((rd) => rd.code === r.roleCode)?.baseRoleCode ===
                RoleCode.SYSTEM_ADMIN
          ) ||
          editingUser.roles.some((r) => isReadOnlyRoleCode(r.roleCode))) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              {editingUser.id === actor.userId ||
              editingUser.roles.some(
                (r) =>
                  r.roleCode === RoleCode.SYSTEM_ADMIN ||
                  rolesCatalog.find((rd) => rd.code === r.roleCode)?.baseRoleCode ===
                    RoleCode.SYSTEM_ADMIN
              )
                ? isAr
                  ? 'قاعدة فصل السلطات: لا يسمح بمنح حسابات مدير النظام (أو الأدوار المشتقة منه) صلاحيات استثنائية أكاديمية أو مالية أو للدرجات أو للحضور أو للجان، ولا تعليق الحساب النشط.'
                  : 'Separation of Powers: System Administrator accounts (and derived roles) cannot be granted academic, grading, financial hold, attendance, or verdict overrides, nor can you suspend self.'
                : isAr
                  ? 'قاعدة فصل السلطات: الحساب مقيد بدور قراءة فقط ولا تُفعّل له استثناءات التعديل خارج نطاق الجودة.'
                  : 'Separation of Powers: User holds a read-only governance role; non-QA write permission overrides are blocked.'}
            </div>
          </div>
        )}

        {/* Section A: User Identity, Account Status & MFA Security */}
        <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr
                ? 'البيانات الأساسية وحالة الحساب والمصادقة الثنائية'
                : 'Identity, Contact, Account Status & MFA'}
            </h3>
            <div className="flex flex-wrap items-center gap-3">
              <label
                className={`inline-flex items-center gap-2 text-xs font-medium ${
                  editingUser.id === actor.userId
                    ? 'text-slate-600 cursor-not-allowed'
                    : 'text-slate-800 cursor-pointer'
                }`}
              >
                <input
                  type="checkbox"
                  disabled={editingUser.id === actor.userId}
                  checked={editingUser.isActive !== false}
                  onChange={(e) =>
                    setEditingUser((u) => (u ? { ...u, isActive: e.target.checked } : null))
                  }
                  className="rounded border-slate-300"
                />
                <span>
                  {editingUser.isActive !== false
                    ? isAr
                      ? 'الحساب نشط (مسموح بالدخول)'
                      : 'Account Active'
                    : isAr
                      ? 'الحساب موقوف / معلق'
                      : 'Account Suspended'}
                </span>
              </label>

              <button
                type="button"
                onClick={() => openResetPasswordModal(editingUser)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                <span>{isAr ? 'إعادة تعيين كلمة المرور' : 'Reset Password'}</span>
              </button>

              <button
                type="button"
                disabled={
                  editingUser.mfaVerifiedCount === 0 || resettingMfaUserId === editingUser.id
                }
                onClick={() => resetUserMfa(editingUser.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Shield className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {resettingMfaUserId === editingUser.id
                    ? isAr
                      ? 'جاري إعادة الضبط...'
                      : 'Resetting MFA...'
                    : isAr
                      ? `إعادة ضبط MFA (${editingUser.mfaVerifiedCount})`
                      : `Reset MFA Devices (${editingUser.mfaVerifiedCount})`}
                </span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label htmlFor="sys-edit-user-email" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'البريد الإلكتروني الجامعي' : 'University Email'}
              </label>
              <input
                id="sys-edit-user-email"
                type="email"
                required
                dir="ltr"
                value={editingUser.email}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, email: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-nid" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'الرقم الوطني' : 'National ID'}
              </label>
              <input
                id="sys-edit-user-nid"
                type="text"
                required
                dir="ltr"
                value={editingUser.nationalId}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, nationalId: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-phone" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'رقم الهاتف (اختياري)' : 'Phone Number (optional)'}
              </label>
              <input
                id="sys-edit-user-phone"
                type="text"
                dir="ltr"
                value={editingUser.phoneNumber || ''}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, phoneNumber: e.target.value } : null))
                }
                placeholder="+218 91 ..."
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-passcode" className="block text-[11px] text-slate-600 mb-1">
                {isAr
                  ? 'رمز دخول جديد (اختياري، 6+ أحرف)'
                  : 'New Passcode (optional, 6+ chars)'}
              </label>
              <input
                id="sys-edit-user-passcode"
                type="password"
                dir="ltr"
                minLength={6}
                value={editUserPasscode}
                onChange={(e) => setEditUserPasscode(e.target.value)}
                placeholder={isAr ? 'اتركه فارغاً للإبقاء...' : 'Leave blank to keep...'}
                autoComplete="new-password"
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-name-ar" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'الاسم بالعربية' : 'Full Name (AR)'}
              </label>
              <input
                id="sys-edit-user-name-ar"
                type="text"
                required
                value={editingUser.fullNameAr}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, fullNameAr: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-name-en" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'الاسم بالإنجليزية' : 'Full Name (EN)'}
              </label>
              <input
                id="sys-edit-user-name-en"
                type="text"
                required
                value={editingUser.fullNameEn}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, fullNameEn: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-rank-ar" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'الصفة بالعربية' : 'Rank (AR)'}
              </label>
              <input
                id="sys-edit-user-rank-ar"
                type="text"
                value={editingUser.academicRankAr}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, academicRankAr: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="sys-edit-user-rank-en" className="block text-[11px] text-slate-600 mb-1">
                {isAr ? 'الصفة بالإنجليزية' : 'Rank (EN)'}
              </label>
              <input
                id="sys-edit-user-rank-en"
                type="text"
                value={editingUser.academicRankEn}
                onChange={(e) =>
                  setEditingUser((u) => (u ? { ...u, academicRankEn: e.target.value } : null))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
          </div>
        </div>

        {/* Section B & C: Multi-Role Assignment & Scopes */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Roles */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'الأدوار الوظيفية والتكليفات المؤقتة' : 'Assigned Roles & Expiration'}
            </h3>
            <div className="space-y-2">
              {editingUser.roles.map((r, idx) => (
                <div
                  key={`${r.roleCode}-${idx}`}
                  className="flex flex-wrap items-center gap-2 border border-slate-200 rounded-md p-2.5 bg-slate-50/50 text-xs"
                >
                  <span className="font-medium text-slate-800 flex-1 min-w-[140px]">
                    {getRoleLabel(r.roleCode)}{' '}
                    <span className="font-mono text-[11px] text-slate-600">({r.roleCode})</span>
                  </span>
                  <input
                    type="date"
                    aria-label={isAr ? `تاريخ انتهاء الدور ${getRoleLabel(r.roleCode)}` : `Expiration date for ${getRoleLabel(r.roleCode)}`}
                    value={r.expiresAt ? r.expiresAt.slice(0, 10) : ''}
                    onChange={(e) => {
                      const val = e.target.value || null;
                      setEditingUser((prev) => {
                        if (!prev) return null;
                        return {
                          ...prev,
                          roles: prev.roles.map((item, i) =>
                            i === idx ? { ...item, expiresAt: val } : item
                          ),
                        };
                      });
                    }}
                    className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-mono"
                    title={isAr ? 'تاريخ انتهاء الصلاحية المؤقتة' : 'Optional expiry date'}
                  />
                  {editingUser.roles.length > 1 && (
                    <button
                      type="button"
                      aria-label={isAr ? `إزالة الدور ${getRoleLabel(r.roleCode)}` : `Remove role ${getRoleLabel(r.roleCode)}`}
                      title={isAr ? 'إزالة الدور' : 'Remove role'}
                      onClick={() =>
                        setEditingUser((prev) =>
                          prev
                            ? {
                                ...prev,
                                roles: prev.roles.filter((_, i) => i !== idx),
                              }
                            : null
                        )
                      }
                      className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0"
                    >
                      <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200">
              <SearchableSelect
                value={addRoleCode}
                onChange={(val) => setAddRoleCode(val)}
                options={roleSelectOptions}
                minWidth={250}
                className="flex-1 min-w-[160px]"
                searchPlaceholder={isAr ? 'ابحث باسم الدور...' : 'Search role...'}
                ariaLabel={isAr ? 'الدور الوظيفي المراد إضافته' : 'Role to assign'}
              />
              <input
                type="date"
                value={addRoleExpiresAt}
                onChange={(e) => setAddRoleExpiresAt(e.target.value)}
                aria-label={isAr ? 'تاريخ انتهاء التكليف المؤقت (اختياري)' : 'Optional role expiration date'}
                className="rounded border border-slate-300 px-2 py-1.5 text-xs font-mono"
              />
              <button
                type="button"
                onClick={addRoleToEditingUser}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'إضافة دور' : 'Add Role'}</span>
              </button>
            </div>
          </div>

          {/* Scopes */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-3">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'النطاقات الإدارية الهرمية' : 'Hierarchical Data Scopes'}
            </h3>
            <div className="space-y-2">
              {editingUser.scopes.map((s, idx) => (
                <div
                  key={`${s.scopeLevel}-${s.targetId}-${idx}`}
                  className="flex items-center justify-between gap-2 border border-slate-200 rounded-md p-2.5 bg-slate-50/50 text-xs"
                >
                  <div className="truncate">
                    <span className="font-mono text-slate-500">{s.scopeLevel}</span> ·{' '}
                    <span className="font-medium text-slate-800">
                      {resolveScopeTargetLabel(s.scopeLevel, s.targetId)}
                    </span>
                  </div>
                  {editingUser.scopes.length > 1 && (
                    <button
                      type="button"
                      aria-label={isAr ? 'إزالة النطاق' : 'Remove scope'}
                      title={isAr ? 'إزالة النطاق' : 'Remove scope'}
                      onClick={() =>
                        setEditingUser((prev) =>
                          prev
                            ? {
                                ...prev,
                                scopes: prev.scopes.filter((_, i) => i !== idx),
                              }
                            : null
                        )
                      }
                      className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0"
                    >
                      <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200">
              <SearchableSelect
                value={addScopeLevel}
                onChange={(val) => {
                  const lvl = val as ScopeLevel;
                  setAddScopeLevel(lvl);
                  setAddScopeTargetId(getScopeOptions(lvl)[0]?.id || 'univ-alrifaq');
                }}
                options={scopeLevelOptions}
                minWidth={170}
                className="w-36"
                ariaLabel={isAr ? 'مستوى النطاق الإداري' : 'Scope level'}
              />
              <SearchableSelect
                value={addScopeTargetId || addScopeOptions[0]?.id || ''}
                onChange={setAddScopeTargetId}
                options={addScopeOptions.map((opt) => ({
                  value: opt.id,
                  label: opt.label,
                }))}
                minWidth={240}
                className="flex-1 min-w-[150px]"
                searchPlaceholder={isAr ? 'ابحث في النطاق...' : 'Search scope target...'}
                ariaLabel={isAr ? 'الجهة المستهدفة للنطاق' : 'Scope target entity'}
              />
              <button
                type="button"
                onClick={addScopeToEditingUser}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'إضافة نطاق' : 'Add Scope'}</span>
              </button>
            </div>
          </div>
        </div>

        {/* Section D: Full-Height Fine-Grained Per-User Permission Overrides */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'تعديل الصلاحيات الفردية للمستخدم (منح استثنائي أو سحب/حجب)'
                    : 'Per-User Permission Overrides (Explicit ALLOW / DENY)'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'تشمل جميع صلاحيات النظام والصلاحيات المخصصة المنشأة حديثاً.'
                    : 'Applies on top of role inheritance across built-in and newly created custom permissions.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-4 text-xs font-mono tabular-nums">
                <span className="text-slate-600">
                  {isAr ? 'موروثة:' : 'Inherited:'} <strong>{modalStats.inherited}</strong>
                </span>
                <span className="text-emerald-700">
                  {isAr ? 'منح:' : 'Allow:'} <strong>+{modalStats.allowOverrides}</strong>
                </span>
                <span className="text-red-700">
                  {isAr ? 'حجب:' : 'Deny:'} <strong>-{modalStats.denyOverrides}</strong>
                </span>
                <span className="text-slate-900 border-s border-slate-300 ps-3">
                  {isAr ? 'الإجمالي الفعال:' : 'Effective:'} <strong>{modalStats.effective}</strong>
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={modalPermSearch}
                  onChange={(e) => setModalPermSearch(e.target.value)}
                  aria-label={isAr ? 'تصفية برمز أو اسم الصلاحية' : 'Filter permission code or name'}
                  placeholder={
                    isAr ? 'تصفية برمز أو اسم الصلاحية...' : 'Filter permission code or name...'
                  }
                  className="w-full rounded border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                />
                {modalPermSearch && (
                  <button
                    type="button"
                    onClick={() => setModalPermSearch('')}
                    aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                    className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                  >
                    <X aria-hidden="true" className="w-3 h-3" />
                  </button>
                )}
              </div>
              <SearchableSelect
                value={modalPermCat}
                onChange={(val) =>
                  setModalPermCat((val || 'ALL') as 'ALL' | PermissionCategory)
                }
                ariaLabel={isAr ? 'تصفية حسب تصنيف الصلاحية' : 'Filter by permission category'}
                options={categoryFilterOptions}
                clearable
                clearValue="ALL"
                className="w-48"
              />
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none px-2">
                <input
                  type="checkbox"
                  checked={modalOverridesOnly}
                  onChange={(e) => setModalOverridesOnly(e.target.checked)}
                  className="rounded border-slate-300"
                />
                <span>{isAr ? 'المعدّلة فقط' : 'Overrides Only'}</span>
              </label>
            </div>
          </div>

          <div className="divide-y divide-slate-200">
            {(() => {
              const userHasSysAdminRole =
                editingUser.id === actor.userId ||
                editingUser.roles.some(
                  (r) =>
                    r.roleCode === RoleCode.SYSTEM_ADMIN ||
                    rolesCatalog.find((rd) => rd.code === r.roleCode)?.baseRoleCode ===
                      RoleCode.SYSTEM_ADMIN
                );
              const userHasReadOnlyRole = editingUser.roles.some((r) =>
                isReadOnlyRoleCode(r.roleCode)
              );

              return filteredModalPermissions.map((perm) => {
                const isInherited = modalInheritedPerms.has(perm.code);
                const ov = editingUser.permissionOverrides.find(
                  (o) => o.permissionCode === perm.code
                );
                const currentMode: 'INHERIT' | PermissionEffect = ov ? ov.effect : 'INHERIT';
                const blockedAllowForSysAdmin =
                  userHasSysAdminRole && RESTRICTED_ADMIN_PERMISSIONS.has(perm.code);
                const blockedAllowForReadOnly =
                  userHasReadOnlyRole &&
                  perm.code !== 'AUDIT_COMPLIANCE_VIEW' &&
                  !perm.code.startsWith('QA_');
                const allowBlockedBySod = blockedAllowForSysAdmin || blockedAllowForReadOnly;
                const effectivelyAllowed =
                  (currentMode === 'ALLOW' && !allowBlockedBySod) ||
                  (currentMode === 'INHERIT' && isInherited);

                return (
                  <div key={perm.code} className="px-5 py-3.5 space-y-2 hover:bg-slate-50/70">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold text-slate-900">
                            {perm.code}
                          </span>
                          <span className="text-[11px] text-slate-500">
                            · {categoryLabel(perm.category)}
                            {!perm.isSystem && (
                              <span className="text-emerald-700 font-medium">
                                {' '}
                                · {isAr ? 'مخصصة' : 'Custom'}
                              </span>
                            )}
                          </span>
                        </div>
                        <div className="text-xs text-slate-800 mt-0.5">
                          {isAr ? perm.nameAr : perm.nameEn}
                        </div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px]">
                          {effectivelyAllowed ? (
                            <CheckCircle2
                              aria-hidden="true"
                              className="w-3.5 h-3.5 text-emerald-700 shrink-0"
                            />
                          ) : (
                            <Lock
                              aria-hidden="true"
                              className="w-3.5 h-3.5 text-slate-500 shrink-0"
                            />
                          )}
                          <span
                            className={
                              currentMode === 'ALLOW'
                                ? allowBlockedBySod
                                  ? 'text-amber-800 font-medium'
                                  : 'text-emerald-800 font-medium'
                                : currentMode === 'DENY'
                                  ? 'text-red-700 font-medium'
                                  : isInherited
                                    ? 'text-slate-700'
                                    : 'text-slate-600'
                            }
                          >
                            {currentMode === 'ALLOW'
                              ? allowBlockedBySod
                                ? isAr
                                  ? 'محجوب بقاعدة فصل السلطات (غير قابل للتفعيل)'
                                  : 'Blocked by Separation of Powers'
                                : isAr
                                  ? 'ممنوحة استثنائياً لهذا المستخدم (ALLOW)'
                                  : 'Explicitly granted via override (ALLOW)'
                              : currentMode === 'DENY'
                                ? isAr
                                  ? 'مسحوبة ومقيدة لهذا المستخدم (DENY)'
                                  : 'Explicitly revoked via override (DENY)'
                                : isInherited
                                  ? isAr
                                    ? 'موروثة افتراضياً من الدور'
                                    : 'Inherited from active role'
                                  : isAr
                                    ? 'غير مدرجة في الدور الحالي'
                                    : 'Not included in active role'}
                          </span>
                        </div>
                      </div>

                      {/* 3-way segmented control */}
                      <div className="inline-flex rounded-md border border-slate-300 bg-slate-100 p-0.5 shrink-0">
                        {(
                          [
                            {
                              id: 'INHERIT',
                              ar: 'افتراضي الدور',
                              en: 'Role Default',
                              activeCls: 'bg-white text-slate-900 shadow-sm',
                            },
                            {
                              id: 'ALLOW',
                              ar: 'منح (ALLOW)',
                              en: 'Grant',
                              activeCls: 'bg-emerald-800 text-white shadow-sm',
                            },
                            {
                              id: 'DENY',
                              ar: 'حجب (DENY)',
                              en: 'Revoke',
                              activeCls: 'bg-red-700 text-white shadow-sm',
                            },
                          ] as const
                        ).map((opt) => {
                          const isDisabledOpt = opt.id === 'ALLOW' && allowBlockedBySod;
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              disabled={isDisabledOpt}
                              title={
                                isDisabledOpt
                                  ? isAr
                                    ? 'مقيد بقاعدة فصل السلطات لهذا الدور'
                                    : 'Blocked by Separation of Powers policy for this role'
                                  : undefined
                              }
                              onClick={() => setUserPermissionEffect(perm.code, opt.id)}
                              className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                                isDisabledOpt
                                  ? 'opacity-45 cursor-not-allowed text-slate-500'
                                  : currentMode === opt.id
                                    ? opt.activeCls
                                    : 'text-slate-600 hover:text-slate-900'
                              }`}
                            >
                              {isAr ? opt.ar : opt.en}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {ov && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1.5">
                        <input
                          type="text"
                          value={ov.notes || ''}
                          onChange={(e) =>
                            updateUserOverrideMeta(perm.code, {
                              notes: e.target.value || null,
                            })
                          }
                          aria-label={isAr ? `مبرر الاستثناء للصلاحية ${perm.code}` : `Override reason for ${perm.code}`}
                          placeholder={
                            isAr
                              ? 'مبرر المنح أو السحب (اختياري)...'
                              : 'Reason / decree note (optional)...'
                          }
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px]"
                        />
                        <input
                          type="date"
                          value={ov.expiresAt ? ov.expiresAt.slice(0, 10) : ''}
                          onChange={(e) =>
                            updateUserOverrideMeta(perm.code, {
                              expiresAt: e.target.value || null,
                            })
                          }
                          aria-label={isAr ? `تاريخ انتهاء الاستثناء للصلاحية ${perm.code}` : `Override expiration for ${perm.code}`}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-mono"
                          title={isAr ? 'تاريخ انتهاء التعديل الفردي' : 'Optional expiry date'}
                        />
                      </div>
                    )}
                  </div>
                );
              });
            })()}
            {filteredModalPermissions.length === 0 && (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد صلاحيات مطابقة لمعايير البحث الحالية.'
                  : 'No permissions match the current filter.'}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={() => setEditingUser(null)}
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={savingUser}
            className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
          >
            <Save className="w-3.5 h-3.5 shrink-0" />
            <span>
              {savingUser
                ? isAr
                  ? 'جاري الحفظ...'
                  : 'Saving...'
                : isAr
                  ? 'حفظ الأدوار والصلاحيات'
                  : 'Save Roles & Permissions'}
            </span>
          </button>
        </div>
      </form>
      {resetPasswordModal}
      </>
    );
  }

  // Full Page: Role Policy Editor (Metadata + Category Bulk-Toggle Permission Matrix)
  if (editingRole) {
    const isSysRole = editingRole.code === RoleCode.SYSTEM_ADMIN;
    const isSysDerived = isSysRole || editingRole.baseRoleCode === RoleCode.SYSTEM_ADMIN;
    const readOnlyLocked =
      editingRole.isReadOnly || editingRole.code === RoleCode.QUALITY_ASSURANCE_OFFICER;

    return (
      <form onSubmit={saveEditedRole} className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setEditingRole(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى قائمة الأدوار' : 'Back to Roles & Policies'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <ShieldCheck className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {isAr
                  ? `تحرير سياسة الدور: ${editingRole.nameAr}`
                  : `Role Policy Editor: ${editingRole.nameEn}`}
              </h2>
            </div>
            <p className="text-xs font-mono text-slate-500">
              {editingRole.code}
              {' · '}
              {editingRole.isSystem
                ? isAr
                  ? 'دور لائحي أساسي'
                  : 'Built-in Role'
                : isAr
                  ? 'دور مخصص'
                  : 'Custom Role'}
              {readOnlyLocked && ` · ${isAr ? 'قراءة فقط' : 'Read-Only'}`}
              {' · '}
              {editingRole.usersCount} {isAr ? 'مستخدم' : 'user(s)'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditingRole(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={savingRole}
              className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span>
                {savingRole
                  ? isAr
                    ? 'جاري الحفظ...'
                    : 'Saving...'
                  : isAr
                    ? 'حفظ سياسة الدور'
                    : 'Save Role Policy'}
              </span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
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
              aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
              className="text-slate-500 hover:text-slate-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        {(isSysDerived || readOnlyLocked) && (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div>
              {readOnlyLocked
                ? isAr
                  ? 'قاعدة فصل السلطات: الدور مقيد بوضع القراءة فقط ولا يمكن منحه إلا صلاحيات المراجعة وضمان الجودة (AUDIT_COMPLIANCE_VIEW / QA_*).'
                  : 'Separation of Powers: Read-only roles are restricted to audit and quality-assurance inspection permissions only.'
                : isAr
                  ? 'قاعدة فصل السلطات: دور مدير النظام أو الأدوار المشتقة منه لا تقبل صلاحيات رصد الدرجات أو الحجز المالي أو قرارات المناقشة، كما تبقى صلاحية SYSTEM_ADMIN_MANAGE مقفلة لضمان عدم قفل النظام.'
                  : 'Separation of Powers: SYSTEM_ADMIN and SYSTEM_ADMIN-derived roles cannot hold academic grading, finance hold, or defense verdict write permissions.'}
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Role Metadata Card */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'بيانات الدور الوظيفي' : 'Role Metadata & Hierarchy'}
            </h3>
            <div className="space-y-3">
              <div>
                <label htmlFor="sys-edit-role-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الاسم بالعربية' : 'Role Name (Arabic)'}
                </label>
                <input
                  id="sys-edit-role-name-ar"
                  type="text"
                  required
                  value={editingRole.nameAr}
                  onChange={(e) =>
                    setEditingRole((r) => (r ? { ...r, nameAr: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sys-edit-role-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الاسم بالإنجليزية' : 'Role Name (English)'}
                </label>
                <input
                  id="sys-edit-role-name-en"
                  type="text"
                  required
                  dir="ltr"
                  value={editingRole.nameEn}
                  onChange={(e) =>
                    setEditingRole((r) => (r ? { ...r, nameEn: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'التصنيف' : 'Category'}
                </label>
                <SearchableSelect
                  value={editingRole.category}
                  onChange={(val) =>
                    setEditingRole((r) => (r ? { ...r, category: val as RoleCategory } : null))
                  }
                  options={roleCategorySelectOptions}
                  ariaLabel={isAr ? 'تصنيف الدور الوظيفي' : 'Role category'}
                />
              </div>
              <div>
                <label htmlFor="sys-edit-role-desc-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الوصف بالعربية' : 'Description (Arabic)'}
                </label>
                <input
                  id="sys-edit-role-desc-ar"
                  type="text"
                  value={editingRole.descriptionAr || ''}
                  onChange={(e) =>
                    setEditingRole((r) => (r ? { ...r, descriptionAr: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sys-edit-role-desc-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الوصف بالإنجليزية' : 'Description (English)'}
                </label>
                <input
                  id="sys-edit-role-desc-en"
                  type="text"
                  dir="ltr"
                  value={editingRole.descriptionEn || ''}
                  onChange={(e) =>
                    setEditingRole((r) => (r ? { ...r, descriptionEn: e.target.value } : null))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              {!editingRole.isSystem && (
                <>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'الدور المرجعي الاختياري (Base Role)' : 'Optional Base Role'}
                    </label>
                    <SearchableSelect
                      value={editingRole.baseRoleCode || ''}
                      onChange={(val) =>
                        setEditingRole((r) =>
                          r
                            ? {
                                ...r,
                                baseRoleCode: val || null,
                                isReadOnly:
                                  val === RoleCode.QUALITY_ASSURANCE_OFFICER ? true : r.isReadOnly,
                              }
                            : null
                        )
                      }
                      options={optionalRoleSelectOptions.filter(
                        (opt) => opt.value !== editingRole.code
                      )}
                      clearable
                      clearValue=""
                      ariaLabel={isAr ? 'الدور المرجعي الاختياري' : 'Optional Base Role'}
                    />
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                    <input
                      type="checkbox"
                      disabled={editingRole.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER}
                      checked={editingRole.isReadOnly}
                      onChange={(e) =>
                        setEditingRole((r) =>
                          r ? { ...r, isReadOnly: e.target.checked } : null
                        )
                      }
                      className="rounded border-slate-300"
                    />
                    <span>
                      {isAr
                        ? 'تقييد الدور بوضع القراءة فقط (Read-Only Governance)'
                        : 'Enforce strictly read-only mode'}
                    </span>
                  </label>
                </>
              )}
            </div>
          </div>

          {/* Role Permission Matrix Card */}
          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr ? 'مصفوفة الصلاحيات الممنوحة للدور' : 'Role Permission Matrix'}
                  </h3>
                  <p className="text-xs font-mono tabular-nums text-slate-500 mt-0.5">
                    {(editingRole.permissionCodes || []).length} / {permissions.length}{' '}
                    {isAr ? 'صلاحية مفعلة' : 'permissions enabled'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => bulkToggleEditingRoleFilteredPerms(true)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {isAr ? 'تحديد المعروض' : 'Select Shown'}
                  </button>
                  <button
                    type="button"
                    onClick={() => bulkToggleEditingRoleFilteredPerms(false)}
                    className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء المعروض' : 'Clear Shown'}
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[180px]">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={editingRolePermSearch}
                    onChange={(e) => setEditingRolePermSearch(e.target.value)}
                    aria-label={isAr ? 'تصفية برمز أو اسم الصلاحية' : 'Filter permission code or name'}
                    placeholder={
                      isAr ? 'تصفية برمز أو اسم الصلاحية...' : 'Filter permission code or name...'
                    }
                    className="w-full rounded border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {editingRolePermSearch && (
                    <button
                      type="button"
                      onClick={() => setEditingRolePermSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={editingRolePermCat}
                  onChange={(val) =>
                    setEditingRolePermCat((val || 'ALL') as 'ALL' | PermissionCategory)
                  }
                  ariaLabel={isAr ? 'تصفية حسب تصنيف الصلاحية' : 'Filter by permission category'}
                  options={categoryFilterOptions}
                  clearable
                  clearValue="ALL"
                  className="w-48"
                />
              </div>
            </div>

            <div className="divide-y divide-slate-200 max-h-[560px] overflow-y-auto">
              {filteredRoleEditorPermissions.map((perm) => {
                const checked = (editingRole.permissionCodes || []).includes(perm.code);
                const lockedBySysAdminSelf = isSysRole && perm.code === 'SYSTEM_ADMIN_MANAGE';
                const lockedBySod =
                  isSysDerived && RESTRICTED_ADMIN_PERMISSIONS.has(perm.code);
                const lockedByReadOnly =
                  readOnlyLocked &&
                  perm.code !== 'AUDIT_COMPLIANCE_VIEW' &&
                  !perm.code.startsWith('QA_');
                const isDisabled = lockedBySysAdminSelf || lockedBySod || lockedByReadOnly;

                return (
                  <label
                    key={perm.code}
                    className={`flex items-start gap-3 px-5 py-3 text-xs ${
                      isDisabled
                        ? 'bg-slate-50/80 text-slate-600 cursor-not-allowed'
                        : checked
                          ? 'bg-emerald-50/50 text-slate-900 cursor-pointer hover:bg-emerald-50/80'
                          : 'bg-white text-slate-700 cursor-pointer hover:bg-slate-50'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={isDisabled}
                      checked={checked}
                      onChange={() => toggleEditingRolePerm(perm.code)}
                      aria-label={isAr ? perm.nameAr : perm.nameEn}
                      className="mt-0.5 rounded border-slate-300"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold">{perm.code}</span>
                        <span className="text-[11px] text-slate-500">
                          · {categoryLabel(perm.category)}
                        </span>
                      </div>
                      <div className="mt-0.5">{isAr ? perm.nameAr : perm.nameEn}</div>
                    </div>
                  </label>
                );
              })}
              {filteredRoleEditorPermissions.length === 0 && (
                <div className="p-8 text-center text-xs text-slate-500">
                  {isAr
                    ? 'لا توجد صلاحيات مطابقة للبحث.'
                    : 'No permissions match the current filter.'}
                </div>
              )}
            </div>
          </div>
        </div>
      </form>
    );
  }

  // Full Page: Edit Permission Policy & Role Authorization Matrix
  if (editingPermission) {
    return (
      <form onSubmit={saveEditedPermission} className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setEditingPermission(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى كتالوج الصلاحيات' : 'Back to Permissions Catalog'}</span>
            </button>
            <div className="flex items-center gap-2 pt-1">
              <KeyRound className="w-5 h-5 text-brand shrink-0" />
              <h2 className="text-xl font-semibold text-slate-900">
                {isAr ? 'إدارة سياسة الصلاحية والأدوار' : 'Edit Permission Policy & Role Matrix'}
              </h2>
            </div>
            <p className="text-xs font-mono text-slate-500">
              {editingPermission.code}
              {' · '}
              {editingPermission.isSystem
                ? isAr
                  ? 'صلاحية نظام أساسية'
                  : 'Built-in Policy'
                : isAr
                  ? 'صلاحية مخصصة'
                  : 'Custom Permission'}
              {' · '}
              {categoryLabel(editingPermission.category)}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setEditingPermission(null)}
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              {isAr ? 'إلغاء' : 'Cancel'}
            </button>
            <button
              type="submit"
              disabled={savingPermission}
              className="btn-brand inline-flex items-center gap-1.5 px-5 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'حفظ التغييرات' : 'Save Policy'}</span>
            </button>
          </div>
        </div>

        {feedback && (
          <div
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
              aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
              className="text-slate-500 hover:text-slate-800 shrink-0"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Metadata Summary or Editor */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'تعريف الصلاحية وبياناتها' : 'Permission Metadata & Scope'}
            </h3>
            {!editingPermission.isSystem ? (
              <div className="space-y-3">
                <div>
                  <label htmlFor="sys-edit-perm-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية' : 'Name (AR)'}
                  </label>
                  <input
                    id="sys-edit-perm-name-ar"
                    type="text"
                    required
                    value={editingPermission.nameAr}
                    onChange={(e) =>
                      setEditingPermission((p) => (p ? { ...p, nameAr: e.target.value } : null))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="sys-edit-perm-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالإنجليزية' : 'Name (EN)'}
                  </label>
                  <input
                    id="sys-edit-perm-name-en"
                    type="text"
                    required
                    value={editingPermission.nameEn}
                    onChange={(e) =>
                      setEditingPermission((p) => (p ? { ...p, nameEn: e.target.value } : null))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="sys-edit-perm-desc-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الوصف بالعربية' : 'Description (AR)'}
                  </label>
                  <input
                    id="sys-edit-perm-desc-ar"
                    type="text"
                    value={editingPermission.descriptionAr}
                    onChange={(e) =>
                      setEditingPermission((p) =>
                        p ? { ...p, descriptionAr: e.target.value } : null
                      )
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'التصنيف' : 'Category'}
                  </label>
                  <SearchableSelect
                    value={editingPermission.category}
                    onChange={(val) =>
                      setEditingPermission((p) =>
                        p ? { ...p, category: val as PermissionCategory } : null
                      )
                    }
                    options={categorySelectOptions}
                    ariaLabel={isAr ? 'التصنيف الوظيفي للصلاحية' : 'Permission category'}
                  />
                </div>
              </div>
            ) : (
              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-slate-500">{isAr ? 'الاسم الرسمي' : 'Official Title'}</div>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {isAr ? editingPermission.nameAr : editingPermission.nameEn}
                  </div>
                </div>
                {(editingPermission.descriptionAr || editingPermission.descriptionEn) && (
                  <div>
                    <div className="text-slate-500">{isAr ? 'الوصف' : 'Description'}</div>
                    <div className="mt-0.5 text-slate-700 leading-relaxed">
                      {isAr ? editingPermission.descriptionAr : editingPermission.descriptionEn}
                    </div>
                  </div>
                )}
                <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                  <span className="text-slate-500">
                    {isAr ? 'تعديلات فردية نشطة' : 'Users with Explicit Overrides'}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900">
                    {editingPermission.overrideUsersCount ?? 0}
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Role Authorization Matrix */}
          <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-6 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'الأدوار الافتراضية المخولة بهذه الصلاحية'
                  : 'Default Roles Authorized for This Permission'}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'يُستثنى مراقب الجودة من صلاحيات التعديل تطبيقاً لمبدأ فصل السلطات.'
                  : 'Quality Assurance Officer remains locked to read-only compliance under Separation of Powers.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {allRoleCodesList.map((rc) => {
                const isQaLock =
                  isReadOnlyRoleCode(rc) &&
                  editingPermission.code !== 'AUDIT_COMPLIANCE_VIEW' &&
                  !editingPermission.code.startsWith('QA_');
                const isSysLock =
                  editingPermission.code === 'SYSTEM_ADMIN_MANAGE' &&
                  rc === RoleCode.SYSTEM_ADMIN;
                const checked = editingPermission.defaultRoles.includes(rc);
                return (
                  <label
                    key={rc}
                    className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs ${
                      isQaLock || isSysLock
                        ? 'border-slate-200 bg-slate-50 text-slate-600 cursor-not-allowed'
                        : checked
                          ? 'border-emerald-700 bg-emerald-50/70 text-slate-900 cursor-pointer'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer'
                    }`}
                  >
                    <input
                      type="checkbox"
                      disabled={isQaLock || isSysLock}
                      checked={checked}
                      onChange={() => toggleEditPermRole(rc)}
                      aria-label={getRoleLabel(rc)}
                      className="rounded border-slate-300"
                    />
                    <span className="truncate">{getRoleLabel(rc)}</span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </form>
    );
  }

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div>
          <h2 className="text-xl font-semibold text-slate-900">
            {isAr ? 'إدارة المنظومة والإعدادات' : 'System Administration'}
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'إدارة قواعد القرار 501، المستخدمين والأدوار، الهيكل الأكاديمي، والهوية البصرية'
              : 'Manage Decree 501 parameters, users & roles, academic structure, and visual identity'}
          </p>
        </div>

        <div
          role="tablist"
          aria-label={isAr ? 'أقسام إدارة النظام' : 'System administration sections'}
          className="flex items-center gap-1 border-b border-slate-200 overflow-x-auto no-scrollbar max-w-full"
        >
          {(
            [
              { id: 'params', icon: SlidersHorizontal, ar: 'قواعد النظام', en: 'Rules' },
              { id: 'users', icon: Users, ar: 'المستخدمون', en: 'Users' },
              { id: 'roles', icon: ShieldCheck, ar: 'الأدوار', en: 'Roles' },
              { id: 'permissions', icon: KeyRound, ar: 'الصلاحيات', en: 'Permissions' },
              { id: 'org', icon: Building2, ar: 'الهيكل والبرامج', en: 'Structure' },
              { id: 'branding', icon: Palette, ar: 'الهوية البصرية والشعار', en: 'Branding & Logo' },
              { id: 'import', icon: FileSpreadsheet, ar: 'ترحيل البيانات', en: 'Data Migration' },
              { id: 'health', icon: Activity, ar: 'صحة النظام والإنتاج', en: 'Health & Go-Live' },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(tab.id)}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3.5 py-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-emerald-800 text-emerald-900 font-semibold'
                    : 'border-transparent text-slate-600 hover:text-slate-900 hover:border-slate-300'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? tab.ar : tab.en}</span>
              </button>
            );
          })}
        </div>
      </div>

      {feedback && (
        <div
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
            aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
            className="text-slate-500 hover:text-slate-800 shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* 1. Academic Parameters & Public Online Admissions Control */}
      {subTab === 'params' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-brand shrink-0" />
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr
                      ? 'تفعيل التقديم الإلكتروني للطلبة الجدد (بوابة القبول العامة)'
                      : 'Public Online Admission Application Availability'}
                  </h3>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  {isAr
                    ? 'تُتاح استمارة التقديم الإلكتروني للطلبة الجدد للجمهور على صفحة الدخول فقط عند تفعيلها من مدير الدراسات العليا أو المسجل العام (فصل السلطات).'
                    : 'Online admission application is publicly available to prospective students only when enabled by the Graduate Studies Director or General Registrar (Separation of Powers).'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <span
                  className={`text-xs font-semibold ${
                    publicAdmissions.enabled ? 'text-emerald-800' : 'text-amber-800'
                  }`}
                >
                  {publicAdmissions.enabled
                    ? isAr
                      ? 'الحالة: متاح للجمهور'
                      : 'Status: Publicly Enabled'
                    : isAr
                      ? 'الحالة: مغلق حالياً'
                      : 'Status: Currently Closed'}
                </span>
                {canManagePublicAdmissions ? (
                  <button
                    type="button"
                    disabled={savingPublicAdmissions}
                    onClick={() => savePublicAdmissionsSettings(!publicAdmissions.enabled)}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50 ${
                      publicAdmissions.enabled
                        ? 'border border-red-300 bg-red-50 text-red-900 hover:bg-red-100'
                        : 'btn-brand'
                    }`}
                  >
                    {publicAdmissions.enabled ? (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>
                          {isAr ? 'إغلاق التقديم العام' : 'Disable Public Application'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Unlock className="w-3.5 h-3.5" />
                        <span>
                          {isAr ? 'تفعيل التقديم العام للطلبة' : 'Enable Public Application'}
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-600">
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-700" />
                    <span>
                      {isAr
                        ? 'عرض فقط — التعديل محصور بمدير الدراسات أو المسجل العام'
                        : 'Read-Only — Managed by Director or Registrar'}
                    </span>
                  </span>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label htmlFor="sys-pub-term-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'فصل القبول المعلن (عربي)' : 'Active Intake Term (Arabic)'}
                </label>
                <input
                  id="sys-pub-term-ar"
                  type="text"
                  disabled={!canManagePublicAdmissions}
                  value={publicAdmissions.intakeTermAr}
                  onChange={(e) =>
                    setPublicAdmissions((p) => ({ ...p, intakeTermAr: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>
              <div>
                <label htmlFor="sys-pub-term-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'فصل القبول المعلن (إنجليزي)' : 'Active Intake Term (English)'}
                </label>
                <input
                  id="sys-pub-term-en"
                  type="text"
                  dir="ltr"
                  disabled={!canManagePublicAdmissions}
                  value={publicAdmissions.intakeTermEn}
                  onChange={(e) =>
                    setPublicAdmissions((p) => ({ ...p, intakeTermEn: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>
              <div>
                <label htmlFor="sys-pub-notice-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رسالة الإغلاق للجمهور (عربي)' : 'Closed Portal Notice (Arabic)'}
                </label>
                <input
                  id="sys-pub-notice-ar"
                  type="text"
                  disabled={!canManagePublicAdmissions}
                  value={publicAdmissions.closedNoticeAr}
                  onChange={(e) =>
                    setPublicAdmissions((p) => ({ ...p, closedNoticeAr: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>
              <div>
                <label htmlFor="sys-pub-notice-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رسالة الإغلاق للجمهور (إنجليزي)' : 'Closed Portal Notice (English)'}
                </label>
                <input
                  id="sys-pub-notice-en"
                  type="text"
                  dir="ltr"
                  disabled={!canManagePublicAdmissions}
                  value={publicAdmissions.closedNoticeEn}
                  onChange={(e) =>
                    setPublicAdmissions((p) => ({ ...p, closedNoticeEn: e.target.value }))
                  }
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs disabled:bg-slate-50 disabled:text-slate-600"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100 text-[11px] text-slate-500">
              <div>
                {publicAdmissions.updatedAt
                  ? isAr
                    ? `آخر تعديل بواسطة: ${publicAdmissions.updatedByNameAr || '—'} · ${formatDateTimeEn(
                        publicAdmissions.updatedAt,
                        true
                      )}`
                    : `Last updated by: ${publicAdmissions.updatedByNameEn || '—'} · ${formatDateTimeEn(
                        publicAdmissions.updatedAt,
                        false
                      )}`
                  : isAr
                    ? 'الوضع الافتراضي: مغلق حتى يتم تفعيله من مدير الدراسات العليا أو المسجل العام.'
                    : 'Default state: closed until enabled by Graduate Studies Director or General Registrar.'}
              </div>
              {canManagePublicAdmissions && (
                <button
                  type="button"
                  disabled={savingPublicAdmissions}
                  onClick={() => savePublicAdmissionsSettings()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حفظ نصوص البوابة' : 'Save Portal Notice & Term'}</span>
                </button>
              )}
            </div>
          </div>

          <form onSubmit={saveParameters} className="space-y-6">
            {/* Rule Group 1: Grading, Passing & Retake Rules */}
            <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? '1. قواعد الدرجات والتقديرات وإعادة المقررات'
                    : '1. Grading Thresholds, Classification & Course Retake Rules'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'تحدد عتبات النجاح ومعدل التخرج وتقديرات (ممتاز / جيد جداً / جيد) وسقف إعادة المقررات.'
                    : 'Controls course passing, graduation GPA, grade bands (Excellent / Very Good / Good), and retake eligibility.'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {(
                  [
                    {
                      key: 'minCoursePassGrade',
                      label: isAr ? 'الحد الأدنى للنجاح بالمقرر (%)' : 'Min Course Pass Grade (%)',
                      step: '0.5',
                      min: 50,
                      max: 100,
                    },
                    {
                      key: 'minGraduationGpa',
                      label: isAr ? 'الحد الأدنى لمعدل التخرج (%)' : 'Min Graduation GPA (%)',
                      step: '0.5',
                      min: 50,
                      max: 100,
                    },
                    {
                      key: 'excellentMin',
                      label: isAr ? 'سقف تقدير ممتاز (%)' : 'Excellent Grade Min (%)',
                      step: '0.5',
                      min: 70,
                      max: 100,
                    },
                    {
                      key: 'veryGoodMin',
                      label: isAr ? 'سقف تقدير جيد جداً (%)' : 'Very Good Grade Min (%)',
                      step: '0.5',
                      min: 60,
                      max: 95,
                    },
                    {
                      key: 'goodMin',
                      label: isAr ? 'سقف تقدير جيد (%)' : 'Good Grade Min (%)',
                      step: '0.5',
                      min: 50,
                      max: 90,
                    },
                    {
                      key: 'maxRetakeCreditsCap',
                      label: isAr ? 'سقف وحدات الإعادة المسموحة' : 'Max Retake Credits Cap',
                      step: '1',
                      min: 0,
                      max: 30,
                    },
                    {
                      key: 'maxRetakeThresholdScore',
                      label: isAr ? 'سقف منع الإعادة للدرجة (%)' : 'Retake Forbidden Above (%)',
                      step: '0.5',
                      min: 50,
                      max: 100,
                    },
                    {
                      key: 'maxTermCreditsLoad',
                      label: isAr ? 'الحد الأقصى للعبء الفصلي (وحدة)' : 'Max Term Credits Load',
                      step: '1',
                      min: 3,
                      max: 24,
                    },
                    {
                      key: 'minTermCreditsLoad',
                      label: isAr ? 'الحد الأدنى للعبء الفصلي (وحدة)' : 'Min Term Credits Load',
                      step: '1',
                      min: 0,
                      max: 12,
                    },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label htmlFor={`sys-param-${field.key}`} className="block text-xs font-medium text-slate-700 mb-1.5">
                      {field.label}
                    </label>
                    <input
                      id={`sys-param-${field.key}`}
                      type="number"
                      step={field.step}
                      min={field.min}
                      max={field.max}
                      value={params[field.key]}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Rule Group 2: Smart Attendance & Exam Barring Rules */}
            <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? '2. قواعد الحضور الذكي والغياب والحرمان من الامتحان'
                    : '2. Smart Attendance, QR Rotation & Exam Barring Rules'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'تضبط تدوير رمز الحضور، مهلة التأخير ومعامل تحويله لغياب، ونسب الإنذار والحرمان والالتماسات.'
                    : 'Governs QR rotation cadence, late-arrival grace window, late-to-absent ratio, barring limits, and excuse petitions.'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
                {(
                  [
                    {
                      key: 'qrRotationSeconds',
                      label: isAr ? 'مدة صلاحية رمز QR (ثانية)' : 'QR Rotation Interval (sec)',
                      step: '5',
                      min: 10,
                      max: 300,
                    },
                    {
                      key: 'lateGraceMinutes',
                      label: isAr ? 'فترة السماح للتأخير (دقيقة)' : 'Late Grace Window (min)',
                      step: '1',
                      min: 0,
                      max: 60,
                    },
                    {
                      key: 'lateToAbsentRatio',
                      label: isAr ? 'عدد التأخيرات = غياب واحد' : 'Late-to-Absent Ratio',
                      step: '1',
                      min: 1,
                      max: 10,
                    },
                    {
                      key: 'absenceWarningPct',
                      label: isAr ? 'عتبة التنبيه المبكر (%)' : 'Early Absence Warning (%)',
                      step: '1',
                      min: 5,
                      max: 50,
                    },
                    {
                      key: 'maxAbsencePct',
                      label: isAr ? 'نسبة الحرمان من الامتحان (%)' : 'Exam Barring Limit (%)',
                      step: '0.5',
                      min: 5,
                      max: 100,
                    },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label htmlFor={`sys-param-${field.key}`} className="block text-xs font-medium text-slate-700 mb-1.5">
                      {field.label}
                    </label>
                    <input
                      id={`sys-param-${field.key}`}
                      type="number"
                      step={field.step}
                      min={field.min}
                      max={field.max}
                      value={params[field.key]}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                ))}
              </div>
              <div className="pt-2 border-t border-slate-100">
                <label className="inline-flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={params.allowStudentExcusePetitions}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        allowStudentExcusePetitions: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300"
                  />
                  <span>
                    {isAr
                      ? 'السماح للطلبة برفع طلبات الأعذار الإلكترونية والمستندات عبر بوابة الطالب'
                      : 'Allow students to submit digital absence excuse petitions through the Student Portal'}
                  </span>
                </label>
              </div>
            </div>

            {/* Rule Group 3: Research Integrity, Academic Standing & Financial Holds */}
            <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
              <div className="border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? '3. قواعد البحث العلمي وحالة القيد والحجز المالي'
                    : '3. Research Integrity, Academic Standing & Financial Hold Rules'}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'تضبط سقف الاقتباس بالرسائل العلمية، حدود إيقاف القيد والانقطاع والإنذارات، وأعباء التدريس والإشراف.'
                    : 'Configures thesis plagiarism limits, suspension & interruption caps, warning dismissal limits, faculty load caps, and financial masking.'}
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {(
                  [
                    {
                      key: 'maxPlagiarismPct',
                      label: isAr ? 'الحد الأقصى لنسبة الاقتباس (%)' : 'Max Thesis Plagiarism (%)',
                      step: '0.5',
                      min: 0,
                      max: 50,
                    },
                    {
                      key: 'maxSuspensionTerms',
                      label: isAr ? 'الحد الأقصى لإيقاف القيد (فصول)' : 'Max Suspension Terms',
                      step: '1',
                      min: 1,
                      max: 10,
                    },
                    {
                      key: 'maxConsecutiveInterruptedTerms',
                      label: isAr
                        ? 'حد الانقطاع المتصل للشطب (فصول)'
                        : 'Max Consecutive Interrupted Terms',
                      step: '1',
                      min: 1,
                      max: 10,
                    },
                    {
                      key: 'maxAcademicWarnings',
                      label: isAr ? 'الحد الأقصى للإنذارات الأكاديمية' : 'Max Academic Warnings',
                      step: '1',
                      min: 1,
                      max: 10,
                    },
                    {
                      key: 'maxCoursesPerLecturer',
                      label: isAr
                        ? 'الحد الأقصى للمقررات لكل أستاذ'
                        : 'Max Graduate Courses per Lecturer',
                      step: '1',
                      min: 1,
                      max: 10,
                    },
                    {
                      key: 'maxConcurrentSupervisedStudents',
                      label: isAr
                        ? 'الحد الأقصى للطلبة المشرف عليهم بالتزامن'
                        : 'Max Concurrent Supervised Students',
                      step: '1',
                      min: 1,
                      max: 20,
                    },
                  ] as const
                ).map((field) => (
                  <div key={field.key}>
                    <label htmlFor={`sys-param-${field.key}`} className="block text-xs font-medium text-slate-700 mb-1.5">
                      {field.label}
                    </label>
                    <input
                      id={`sys-param-${field.key}`}
                      type="number"
                      step={field.step}
                      min={field.min}
                      max={field.max}
                      value={params[field.key]}
                      onChange={(e) =>
                        setParams((prev) => ({ ...prev, [field.key]: Number(e.target.value) }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                ))}
              </div>
              <div className="pt-2 border-t border-slate-100 space-y-2.5">
                <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={params.enforceFinancialHoldMasking}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        enforceFinancialHoldMasking: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300"
                  />
                  <span>
                    {isAr
                      ? 'تفعيل حجب النتائج والوثائق الرسمية تلقائياً عند وجود قيد مالي نشط (Financial Hold Masking)'
                      : 'Enforce automatic grade and transcript masking for students with active financial holds'}
                  </span>
                </label>

                <label className="flex items-center gap-2.5 text-xs text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={params.requirePrivilegedMfa}
                    onChange={(e) =>
                      setParams((prev) => ({
                        ...prev,
                        requirePrivilegedMfa: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300"
                  />
                  <span>
                    {isAr
                      ? 'إلزام تفعيل المصادقة الثنائية (MFA) قبل تنفيذ الصلاحيات السيادية (إدارة النظام، اعتماد/قفل الدرجات، الحجز المالي، القبول، تشكيل/حكم الفايفا، انتقالات القيد، الأرشفة، وتجاوز الفصل)'
                      : 'Require verified MFA enrollment before sovereign mutations (SysAdmin, Admission, Dept/College Grade Lock, Appeal Verdict, Finance Hold, Committee Formation, Defense Verdict, Lifecycle Transitions, Archive & Term Override)'}
                  </span>
                </label>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-6 py-4">
              <button
                type="button"
                disabled={savingParams}
                onClick={resetParametersToDefaults}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isAr ? 'استعادة القيم الافتراضية (القرار 501)' : 'Reset to Decree 501 Defaults'}
                </span>
              </button>

              <button
                type="submit"
                disabled={savingParams}
                className="btn-brand inline-flex items-center gap-2 px-5 py-2 text-sm font-medium disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Save className="w-4 h-4 shrink-0" />
                <span>
                  {savingParams
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'حفظ قواعد ومعايير المنظومة'
                      : 'Save System Rules & Parameters'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 1b. University Visual Identity & Branding */}
      {subTab === 'branding' && <VisualIdentityManager onFeedback={setFeedback} />}

      {/* 2. Colleges, Departments, Programs */}
      {subTab === 'org' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Colleges */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'الكليات الجامعية' : 'Colleges'}
            </h3>
            <form onSubmit={createCollege} className="space-y-2 border-b border-slate-200 pb-4">
              <input
                type="text"
                required
                value={newCollege.code}
                onChange={(e) => setNewCollege((c) => ({ ...c, code: e.target.value }))}
                aria-label={isAr ? 'رمز الكلية' : 'College code'}
                placeholder={isAr ? 'الرمز (مثال: MED-01)' : 'Code (e.g. MED-01)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                required
                value={newCollege.nameAr}
                onChange={(e) => setNewCollege((c) => ({ ...c, nameAr: e.target.value }))}
                aria-label={isAr ? 'اسم الكلية بالعربية' : 'College Name (Arabic)'}
                placeholder={isAr ? 'اسم الكلية بالعربية' : 'College Name (Arabic)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                value={newCollege.nameEn}
                onChange={(e) => setNewCollege((c) => ({ ...c, nameEn: e.target.value }))}
                aria-label={isAr ? 'اسم الكلية بالإنجليزية' : 'College Name (English)'}
                placeholder={isAr ? 'اسم الكلية بالإنجليزية' : 'College Name (English)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'إضافة كلية' : 'Add College'}</span>
              </button>
            </form>
            <div className="space-y-2">
              {org.colleges.map((c) =>
                editingCollege?.id === c.id ? (
                  <form
                    key={c.id}
                    onSubmit={saveEditCollege}
                    className="border border-emerald-300 bg-emerald-50/40 rounded p-2.5 space-y-2 text-xs"
                  >
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={editingCollege.code}
                      onChange={(e) =>
                        setEditingCollege((prev) => (prev ? { ...prev, code: e.target.value } : null))
                      }
                      aria-label={isAr ? 'رمز الكلية' : 'College code'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={editingCollege.nameAr}
                      onChange={(e) =>
                        setEditingCollege((prev) => (prev ? { ...prev, nameAr: e.target.value } : null))
                      }
                      aria-label={isAr ? 'اسم الكلية بالعربية' : 'College Name (Arabic)'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={editingCollege.nameEn}
                      onChange={(e) =>
                        setEditingCollege((prev) => (prev ? { ...prev, nameEn: e.target.value } : null))
                      }
                      aria-label={isAr ? 'اسم الكلية بالإنجليزية' : 'College Name (English)'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingCollege(null)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={savingOrgEdit}
                        className="btn-brand px-2.5 py-1 text-[11px] disabled:opacity-50"
                      >
                        {isAr ? 'حفظ' : 'Save'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div key={c.id} className="flex items-center justify-between border border-slate-200 rounded p-2.5 text-xs">
                    <div>
                      <div className="font-medium text-slate-900">{isAr ? c.name_ar : c.name_en}</div>
                      <div className="font-mono text-slate-500">{c.code}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingCollege({
                            id: c.id,
                            code: c.code,
                            nameAr: c.name_ar,
                            nameEn: c.name_en,
                          })
                        }
                        aria-label={isAr ? `تعديل الكلية ${c.name_ar}` : `Edit college ${c.name_en}`}
                        title={isAr ? 'تعديل الكلية' : 'Edit College'}
                        className="text-slate-700 hover:bg-slate-100 p-1 rounded"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteOrgItem('colleges', c.id)}
                        aria-label={isAr ? `حذف الكلية ${c.name_ar}` : `Delete college ${c.name_en}`}
                        title={isAr ? 'حذف الكلية' : 'Delete College'}
                        className="text-red-700 hover:bg-red-50 p-1 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Departments */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900">
              {isAr ? 'الأقسام العلمية' : 'Departments'}
            </h3>
            <form onSubmit={createDepartment} className="space-y-2 border-b border-slate-200 pb-4">
              <SearchableSelect
                value={newDept.collegeId}
                onChange={(val) => setNewDept((d) => ({ ...d, collegeId: val }))}
                options={collegeOptions}
                placeholder={isAr ? 'اختر الكلية...' : 'Select college...'}
                searchPlaceholder={isAr ? 'ابحث باسم أو رمز الكلية...' : 'Search college...'}
                ariaLabel={isAr ? 'الكلية التابعة للقسم' : 'Parent college'}
              />
              <input
                type="text"
                required
                value={newDept.code}
                onChange={(e) => setNewDept((d) => ({ ...d, code: e.target.value }))}
                aria-label={isAr ? 'رمز القسم العلمي' : 'Department code'}
                placeholder={isAr ? 'رمز القسم' : 'Dept Code'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                required
                value={newDept.nameAr}
                onChange={(e) => setNewDept((d) => ({ ...d, nameAr: e.target.value }))}
                aria-label={isAr ? 'اسم القسم بالعربية' : 'Department Name (Arabic)'}
                placeholder={isAr ? 'اسم القسم بالعربية' : 'Dept Name (Arabic)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                value={newDept.nameEn}
                onChange={(e) => setNewDept((d) => ({ ...d, nameEn: e.target.value }))}
                aria-label={isAr ? 'اسم القسم بالإنجليزية' : 'Department Name (English)'}
                placeholder={isAr ? 'اسم القسم بالإنجليزية' : 'Dept Name (English)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? 'إضافة قسم' : 'Add Department'}</span>
              </button>
            </form>
            <div className="space-y-2">
              {org.departments.map((d) =>
                editingDepartment?.id === d.id ? (
                  <form
                    key={d.id}
                    onSubmit={saveEditDepartment}
                    className="border border-emerald-300 bg-emerald-50/40 rounded p-2.5 space-y-2 text-xs"
                  >
                    <select
                      value={editingDepartment.collegeId}
                      onChange={(e) =>
                        setEditingDepartment((prev) =>
                          prev ? { ...prev, collegeId: e.target.value } : null
                        )
                      }
                      aria-label={isAr ? 'الكلية التابعة' : 'Parent college'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1"
                    >
                      {org.colleges.map((col) => (
                        <option key={col.id} value={col.id}>
                          {isAr ? col.name_ar : col.name_en}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={editingDepartment.code}
                      onChange={(e) =>
                        setEditingDepartment((prev) => (prev ? { ...prev, code: e.target.value } : null))
                      }
                      aria-label={isAr ? 'رمز القسم العلمي' : 'Department code'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1 font-mono"
                    />
                    <input
                      type="text"
                      required
                      value={editingDepartment.nameAr}
                      onChange={(e) =>
                        setEditingDepartment((prev) => (prev ? { ...prev, nameAr: e.target.value } : null))
                      }
                      aria-label={isAr ? 'اسم القسم بالعربية' : 'Department Name (Arabic)'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <input
                      type="text"
                      required
                      dir="ltr"
                      value={editingDepartment.nameEn}
                      onChange={(e) =>
                        setEditingDepartment((prev) => (prev ? { ...prev, nameEn: e.target.value } : null))
                      }
                      aria-label={isAr ? 'اسم القسم بالإنجليزية' : 'Department Name (English)'}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1"
                    />
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingDepartment(null)}
                        className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] text-slate-700"
                      >
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                      <button
                        type="submit"
                        disabled={savingOrgEdit}
                        className="btn-brand px-2.5 py-1 text-[11px] disabled:opacity-50"
                      >
                        {isAr ? 'حفظ' : 'Save'}
                      </button>
                    </div>
                  </form>
                ) : (
                  <div key={d.id} className="flex items-center justify-between border border-slate-200 rounded p-2.5 text-xs">
                    <div>
                      <div className="font-medium text-slate-900">{isAr ? d.name_ar : d.name_en}</div>
                      <div className="font-mono text-slate-500">{d.code}</div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          setEditingDepartment({
                            id: d.id,
                            collegeId: d.college_id,
                            code: d.code,
                            nameAr: d.name_ar,
                            nameEn: d.name_en,
                          })
                        }
                        aria-label={isAr ? `تعديل القسم ${d.name_ar}` : `Edit department ${d.name_en}`}
                        title={isAr ? 'تعديل القسم' : 'Edit Department'}
                        className="text-slate-700 hover:bg-slate-100 p-1 rounded"
                      >
                        <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteOrgItem('departments', d.id)}
                        aria-label={isAr ? `حذف القسم ${d.name_ar}` : `Delete department ${d.name_en}`}
                        title={isAr ? 'حذف القسم' : 'Delete Department'}
                        className="text-red-700 hover:bg-red-50 p-1 rounded"
                      >
                        <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )
              )}
            </div>
          </div>

          {/* Academic Programs */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'البرامج الأكاديمية' : 'Academic Programs'}
              </h3>
              <p className="text-[11px] text-slate-600">
                {isAr
                  ? 'الدرجات، مدة الدراسة، وحدود الوحدات'
                  : 'Degrees, Study Duration, and Credit Limits'}
              </p>
            </div>
            <form onSubmit={createProgram} className="space-y-2 border-b border-slate-200 pb-4">
              <SearchableSelect
                value={newProg.departmentId}
                onChange={(val) => setNewProg((p) => ({ ...p, departmentId: val }))}
                options={departmentOptions}
                placeholder={isAr ? 'اختر القسم العلمي...' : 'Select department...'}
                searchPlaceholder={isAr ? 'ابحث باسم أو رمز القسم...' : 'Search department...'}
                ariaLabel={isAr ? 'القسم العلمي' : 'Department'}
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  dir="ltr"
                  value={newProg.code}
                  onChange={(e) => setNewProg((p) => ({ ...p, code: e.target.value.toUpperCase() }))}
                  placeholder="MSC-AI-501"
                  aria-label={isAr ? 'رمز البرنامج' : 'Program code'}
                  className="rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono placeholder:text-slate-500"
                />
                <SearchableSelect
                  value={newProg.degreeTrack}
                  onChange={(val) => {
                    const track = val as DegreeTrack;
                    const isPhd = track === DegreeTrack.DOCTORATE;
                    setNewProg((p) => ({
                      ...p,
                      degreeTrack: track,
                      requiredCredits: isPhd ? 18 : 24,
                      minDurationMonths: isPhd ? 24 : 18,
                      maxDurationMonths: isPhd ? 48 : 36,
                    }));
                  }}
                  options={degreeTrackOptions}
                  ariaLabel={isAr ? 'الدرجة العلمية' : 'Degree Track'}
                />
              </div>
              <div className="grid grid-cols-2 gap-2 text-[11px]">
                <label className="block">
                  <span className="text-slate-600">{isAr ? 'الوحدات المطلوبة' : 'Req. Credits'}</span>
                  <input
                    type="number"
                    min={6}
                    max={90}
                    value={newProg.requiredCredits}
                    onChange={(e) => setNewProg((p) => ({ ...p, requiredCredits: Number(e.target.value) }))}
                    className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-600">{isAr ? 'سقف الإعادة' : 'Retake Cap'}</span>
                  <input
                    type="number"
                    min={0}
                    max={30}
                    value={newProg.maxRetakeCreditsCap}
                    onChange={(e) => setNewProg((p) => ({ ...p, maxRetakeCreditsCap: Number(e.target.value) }))}
                    className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-600">{isAr ? 'أدنى مدة (شهر)' : 'Min Dur (mo)'}</span>
                  <input
                    type="number"
                    min={6}
                    max={72}
                    value={newProg.minDurationMonths}
                    onChange={(e) => setNewProg((p) => ({ ...p, minDurationMonths: Number(e.target.value) }))}
                    className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-600">{isAr ? 'أقصى مدة (شهر)' : 'Max Dur (mo)'}</span>
                  <input
                    type="number"
                    min={6}
                    max={120}
                    value={newProg.maxDurationMonths}
                    onChange={(e) => setNewProg((p) => ({ ...p, maxDurationMonths: Number(e.target.value) }))}
                    className="mt-0.5 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs font-mono tabular-nums"
                  />
                </label>
              </div>
              <input
                type="text"
                required
                value={newProg.nameAr}
                onChange={(e) => setNewProg((p) => ({ ...p, nameAr: e.target.value }))}
                placeholder={isAr ? 'اسم البرنامج بالعربية' : 'Program Name (Arabic)'}
                aria-label={isAr ? 'اسم البرنامج بالعربية' : 'Program Name (Arabic)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs placeholder:text-slate-500"
              />
              <input
                type="text"
                required
                dir="ltr"
                value={newProg.nameEn}
                onChange={(e) => setNewProg((p) => ({ ...p, nameEn: e.target.value }))}
                placeholder={isAr ? 'اسم البرنامج بالإنجليزية' : 'Program Name (English)'}
                aria-label={isAr ? 'اسم البرنامج بالإنجليزية' : 'Program Name (English)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs placeholder:text-slate-500"
              />
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white whitespace-nowrap shrink-0"
              >
                <Plus aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? 'إضافة برنامج' : 'Add Program'}</span>
              </button>
            </form>
            <div className="space-y-2">
              {org.programs.map((p) => (
                <div key={p.id} className="flex items-center justify-between gap-2 border border-slate-200 rounded p-2.5 text-xs">
                  <div className="min-w-0">
                    <div className="font-medium text-slate-900 truncate">{isAr ? p.name_ar : p.name_en}</div>
                    <div className="font-mono tabular-nums text-[11px] text-slate-600">
                      {p.code} · {p.min_duration_months}–{p.max_duration_months}m (+{p.max_extension_months}m) · {p.required_credits} cr
                    </div>
                  </div>
                  <button
                    type="button"
                    aria-label={isAr ? `حذف البرنامج ${p.code}` : `Delete program ${p.code}`}
                    onClick={() => deleteOrgItem('programs', p.id)}
                    className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0"
                  >
                    <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 3. User Accounts, Roles, Scopes & Individual Permission Overrides */}
      {subTab === 'users' && (
        <div className="space-y-6">
          <form onSubmit={createUser} className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-800 shrink-0" />
              <span>{isAr ? 'إنشاء حساب مستخدم وتعيين الدور والنطاق' : 'Create User Account & Assign RBAC Role'}</span>
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input
                type="email"
                required
                dir="ltr"
                value={newUser.email}
                onChange={(e) => setNewUser((u) => ({ ...u, email: e.target.value }))}
                aria-label={isAr ? 'البريد الإلكتروني الجامعي' : 'University email'}
                placeholder="email@alrifaq.edu.ly"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                required
                dir="ltr"
                value={newUser.nationalId}
                onChange={(e) => setNewUser((u) => ({ ...u, nationalId: e.target.value }))}
                aria-label={isAr ? 'الرقم الوطني' : 'National ID'}
                placeholder={isAr ? 'الرقم الوطني' : 'National ID'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                required
                value={newUser.fullNameAr}
                onChange={(e) => setNewUser((u) => ({ ...u, fullNameAr: e.target.value }))}
                aria-label={isAr ? 'الاسم الكامل بالعربية' : 'Full Name (Arabic)'}
                placeholder={isAr ? 'الاسم الكامل بالعربية' : 'Full Name (Arabic)'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                required
                dir="ltr"
                value={newUser.fullNameEn}
                onChange={(e) => setNewUser((u) => ({ ...u, fullNameEn: e.target.value }))}
                aria-label={isAr ? 'الاسم الكامل بالإنجليزية' : 'Full Name (English)'}
                placeholder={isAr ? 'الاسم الكامل بالإنجليزية' : 'Full Name (English)'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                dir="ltr"
                value={newUser.phoneNumber}
                onChange={(e) => setNewUser((u) => ({ ...u, phoneNumber: e.target.value }))}
                aria-label={isAr ? 'رقم الهاتف (اختياري)' : 'Phone Number (optional)'}
                placeholder={isAr ? 'رقم الهاتف (اختياري)' : 'Phone Number (optional)'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <input
                type="text"
                value={newUser.academicRankAr}
                onChange={(e) => setNewUser((u) => ({ ...u, academicRankAr: e.target.value }))}
                aria-label={isAr ? 'الصفة الأكاديمية بالعربية' : 'Academic Rank (Arabic)'}
                placeholder={isAr ? 'الصفة الأكاديمية (عربي)' : 'Academic Rank (AR)'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                dir="ltr"
                value={newUser.academicRankEn}
                onChange={(e) => setNewUser((u) => ({ ...u, academicRankEn: e.target.value }))}
                aria-label={isAr ? 'الصفة الأكاديمية بالإنجليزية' : 'Academic Rank (English)'}
                placeholder={isAr ? 'الصفة الأكاديمية (إنجليزي)' : 'Academic Rank (EN)'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="password"
                dir="ltr"
                minLength={6}
                value={newUser.passcode}
                onChange={(e) => setNewUser((u) => ({ ...u, passcode: e.target.value }))}
                aria-label={isAr ? 'رمز دخول خاص للمستخدم (اختياري)' : 'Custom user passcode (optional)'}
                placeholder={
                  isAr ? 'رمز دخول خاص (اختياري، 6+ أحرف)' : 'Custom passcode (optional, 6+ chars)'
                }
                autoComplete="new-password"
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
              />
              <SearchableSelect
                value={newUser.roleCode}
                onChange={(val) => setNewUser((u) => ({ ...u, roleCode: val }))}
                options={roleSelectOptions}
                minWidth={260}
                searchPlaceholder={isAr ? 'الدور الأساسي...' : 'Primary role...'}
                ariaLabel={isAr ? 'الدور الوظيفي الأساسي' : 'Primary functional role'}
              />
              <SearchableSelect
                value={newUser.secondaryRoleCode}
                onChange={(val) => setNewUser((u) => ({ ...u, secondaryRoleCode: val }))}
                options={optionalRoleSelectOptions}
                clearable
                clearValue=""
                minWidth={260}
                placeholder={isAr ? 'دور إضافي (اختياري)...' : 'Secondary role (optional)...'}
                searchPlaceholder={isAr ? 'ابحث عن دور إضافي...' : 'Search secondary role...'}
                ariaLabel={isAr ? 'دور وظيفي إضافي (اختياري)' : 'Secondary role (optional)'}
              />
              <SearchableSelect
                value={newUser.scopeLevel}
                onChange={(val) => {
                  const nextLevel = val as ScopeLevel;
                  const nextOpts = getScopeOptions(nextLevel);
                  setNewUser((u) => ({
                    ...u,
                    scopeLevel: nextLevel,
                    targetId: nextOpts[0]?.id || (nextLevel === ScopeLevel.UNIVERSITY ? 'univ-alrifaq' : ''),
                  }));
                }}
                options={scopeLevelOptions}
                ariaLabel={isAr ? 'مستوى النطاق الإداري' : 'Administrative scope level'}
              />
              {newUserScopeOptions.length > 0 ? (
                <SearchableSelect
                  value={newUser.targetId}
                  onChange={(val) => setNewUser((u) => ({ ...u, targetId: val }))}
                  options={newUserScopeOptions.map((opt) => ({
                    value: opt.id,
                    label: opt.label,
                  }))}
                  minWidth={260}
                  searchPlaceholder={isAr ? 'ابحث في نطاق التعيين...' : 'Search scope target...'}
                  ariaLabel={isAr ? 'الجهة المستهدفة للنطاق' : 'Target administrative unit'}
                />
              ) : (
                <input
                  type="text"
                  value={newUser.targetId}
                  onChange={(e) => setNewUser((u) => ({ ...u, targetId: e.target.value }))}
                  aria-label={isAr ? 'معرف النطاق' : 'Scope Target ID'}
                  placeholder="targetId"
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              )}
              <div className="sm:col-span-2 lg:col-span-4 flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex items-center gap-2 text-xs text-slate-600">
                  <label htmlFor="sys-new-user-expires">{isAr ? 'تاريخ انتهاء التكليف (اختياري):' : 'Optional role expiry:'}</label>
                  <input
                    id="sys-new-user-expires"
                    type="date"
                    value={newUser.expiresAt}
                    onChange={(e) => setNewUser((u) => ({ ...u, expiresAt: e.target.value }))}
                    className="rounded border border-slate-300 px-2.5 py-1 text-xs font-mono"
                  />
                </div>
                <button
                  type="submit"
                  className="rounded-lg bg-emerald-800 px-4 py-1.5 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
                >
                  {isAr ? 'إنشاء الحساب' : 'Create User'}
                </button>
              </div>
            </div>
          </form>

          {/* Users Search & Matrix Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
              <div className="text-xs font-semibold text-slate-800 font-mono tabular-nums">
                {isAr
                  ? `قائمة المستخدمين ومصفوفة الصلاحيات (${filteredUsers.length} / ${users.length})`
                  : `University Accounts (${filteredUsers.length} / ${users.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-52 sm:w-60">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute start-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => setUserSearch(e.target.value)}
                    aria-label={isAr ? 'بحث في الحسابات بالاسم أو البريد أو الدور' : 'Search user accounts by name, email, or role'}
                    placeholder={isAr ? 'بحث بالاسم، البريد، الدور...' : 'Search name, email, role...'}
                    className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  />
                  {userSearch && (
                    <button
                      type="button"
                      onClick={() => setUserSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={userStatusFilter}
                  onChange={(val) =>
                    setUserStatusFilter((val || 'ALL') as 'ALL' | 'ACTIVE' | 'SUSPENDED')
                  }
                  ariaLabel={isAr ? 'تصفية حسب حالة الحساب' : 'Filter by account status'}
                  options={userStatusFilterOptions}
                  minWidth={150}
                  className="w-36"
                />
                <SearchableSelect
                  value={userRoleFilter}
                  onChange={setUserRoleFilter}
                  ariaLabel={isAr ? 'تصفية حسب الدور الوظيفي' : 'Filter by assigned role'}
                  options={roleFilterOptions}
                  clearable
                  minWidth={240}
                  className="w-44"
                  placeholder={isAr ? 'تصفية بالدور...' : 'Filter by role...'}
                />
                <SearchableSelect
                  value={userOverrideFilter}
                  onChange={(val) =>
                    setUserOverrideFilter(val as 'ALL' | 'OVERRIDES_ONLY' | 'EXPIRING_ROLES')
                  }
                  ariaLabel={isAr ? 'تصفية حسب الصلاحيات الاستثنائية' : 'Filter by overrides or expiring roles'}
                  options={userOverrideFilterOptions}
                  minWidth={220}
                  className="w-44"
                />
                {(userSearch ||
                  userRoleFilter ||
                  userStatusFilter !== 'ALL' ||
                  userOverrideFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserSearch('');
                      setUserRoleFilter('');
                      setUserStatusFilter('ALL');
                      setUserOverrideFilter('ALL');
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RotateCcw aria-hidden="true" className="w-3 h-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'المستخدم' : 'User'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'البريد / الرقم الوطني' : 'Email / NID'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الأدوار المعينة' : 'Assigned Roles'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'النطاق الإداري' : 'Scope'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الصلاحيات الفعالة' : 'Effective Permissions'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">MFA</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'إدارة' : 'Manage'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {isAr
                          ? 'لا توجد حسابات مطابقة لمعايير البحث والتصفية الحالية.'
                          : 'No user accounts match the current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => {
                      const allowCount = (u.permissionOverrides || []).filter(
                        (o) => o.effect === 'ALLOW'
                      ).length;
                      const denyCount = (u.permissionOverrides || []).filter(
                        (o) => o.effect === 'DENY'
                      ).length;
                      const isActiveAccount = u.isActive !== false;
                      const isSelf = u.id === actor.userId;
                      return (
                        <tr
                          key={u.id}
                          className={`hover:bg-slate-50/70 align-top ${
                            !isActiveAccount ? 'bg-red-50/30' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900">
                              {isAr ? u.fullNameAr : u.fullNameEn}
                            </div>
                            <div className="text-slate-500">
                              {isAr ? u.academicRankAr : u.academicRankEn}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`font-medium ${
                                isActiveAccount ? 'text-emerald-800' : 'text-red-700'
                              }`}
                            >
                              {isActiveAccount
                                ? isAr
                                  ? 'نشط'
                                  : 'Active'
                                : isAr
                                  ? 'موقوف'
                                  : 'Suspended'}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-600">
                            <div>{u.email}</div>
                            <div className="text-[11px] text-slate-600">
                              {u.nationalId}
                              {u.phoneNumber ? ` · ${u.phoneNumber}` : ''}
                            </div>
                            <div className="text-[11px] font-sans text-slate-500 mt-0.5">
                              {u.hasCustomPassword
                                ? isAr
                                  ? 'كلمة مرور مخصصة'
                                  : 'Custom password'
                                : isAr
                                  ? 'رمز المنظومة الموحد'
                                  : 'Portal passcode'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 space-y-1">
                            {u.roles.map((r) => (
                              <div key={r.id}>
                                <span className="font-medium text-slate-800">
                                  {getRoleLabel(r.roleCode)}
                                </span>
                                {r.expiresAt && (
                                  <span className="block font-mono text-[11px] text-amber-700">
                                    exp: {r.expiresAt.slice(0, 10)}
                                  </span>
                                )}
                              </div>
                            ))}
                          </td>
                          <td className="py-2.5 px-3 text-slate-600 space-y-0.5">
                            {u.scopes.map((s) => (
                              <div key={s.id} className="text-[11px]">
                                <span className="font-mono text-slate-500">{s.scopeLevel}</span> ·{' '}
                                <span className="text-slate-800">
                                  {resolveScopeTargetLabel(s.scopeLevel, s.targetId)}
                                </span>
                              </div>
                            ))}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-mono tabular-nums font-medium text-slate-900">
                              {(u.effectivePermissions || []).length}{' '}
                              {isAr ? 'صلاحية فعالة' : 'active'}
                            </div>
                            {(allowCount > 0 || denyCount > 0) && (
                              <div className="mt-0.5 text-[11px] font-mono tabular-nums text-slate-600">
                                {allowCount > 0 && (
                                  <span className="text-emerald-700 font-medium">
                                    +{allowCount} {isAr ? 'منح' : 'ALLOW'}
                                  </span>
                                )}
                                {allowCount > 0 && denyCount > 0 && ' · '}
                                {denyCount > 0 && (
                                  <span className="text-red-700 font-medium">
                                    -{denyCount} {isAr ? 'حجب' : 'DENY'}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center font-mono whitespace-nowrap">
                            {u.mfaVerifiedCount > 0 ? `${u.mfaVerifiedCount} active` : '—'}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openUserPermissionsModal(u)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                              >
                                <Edit3 className="w-3 h-3 shrink-0" />
                                <span>{isAr ? 'تعديل الحساب' : 'Edit User'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openResetPasswordModal(u)}
                                aria-label={
                                  isAr
                                    ? `إعادة تعيين كلمة مرور ${u.fullNameAr}`
                                    : `Reset password for ${u.fullNameEn}`
                                }
                                title={
                                  isAr ? 'إعادة تعيين كلمة المرور' : 'Reset User Password'
                                }
                                className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                              >
                                <KeyRound className="w-3 h-3 shrink-0" />
                                <span>{isAr ? 'كلمة المرور' : 'Reset PW'}</span>
                              </button>
                              <button
                                type="button"
                                disabled={isSelf}
                                onClick={() => toggleUserActive(u)}
                                aria-label={
                                  isSelf
                                    ? isAr
                                      ? 'لا يمكن إيقاف حسابك الحالي'
                                      : 'Cannot suspend current account'
                                    : isActiveAccount
                                      ? isAr
                                        ? `إيقاف الحساب ${isAr ? u.fullNameAr : u.fullNameEn}`
                                        : `Suspend account ${u.fullNameEn}`
                                      : isAr
                                        ? `إعادة تفعيل الحساب ${u.fullNameAr}`
                                        : `Reactivate account ${u.fullNameEn}`
                                }
                                title={
                                  isSelf
                                    ? isAr
                                      ? 'لا يمكن إيقاف حسابك الحالي'
                                      : 'Cannot suspend current account'
                                    : isActiveAccount
                                      ? isAr
                                        ? 'إيقاف الحساب مؤقتاً'
                                        : 'Suspend Account'
                                      : isAr
                                        ? 'إعادة تفعيل الحساب'
                                        : 'Reactivate Account'
                                }
                                className={`p-1 rounded shrink-0 disabled:opacity-35 ${
                                  isActiveAccount
                                    ? 'text-amber-700 hover:bg-amber-50'
                                    : 'text-emerald-700 hover:bg-emerald-50'
                                }`}
                              >
                                {isActiveAccount ? (
                                  <PauseCircle aria-hidden="true" className="w-3.5 h-3.5" />
                                ) : (
                                  <PlayCircle aria-hidden="true" className="w-3.5 h-3.5" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isSelf}
                                onClick={() => deleteUser(u.id)}
                                className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0 disabled:opacity-35"
                                aria-label={isAr ? `حذف المستخدم ${u.fullNameAr}` : `Delete user ${u.fullNameEn}`}
                                title={isAr ? 'حذف المستخدم' : 'Delete User'}
                              >
                                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                              </button>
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

        </div>
      )}

      {/* 3b. Roles & Policies Management Tab */}
      {subTab === 'roles' && (
        <div className="space-y-6">
          {/* Create Custom Role Card */}
          <form
            onSubmit={createCustomRole}
            className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0" />
                <span>
                  {isAr
                    ? 'إنشاء دور وظيفي مخصص وتحديد صلاحياته المبدئية'
                    : 'Create Custom Functional Role & Baseline Permissions'}
                </span>
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                ^[A-Z][A-Z0-9_]&#123;2,48&#125;$
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label htmlFor="sys-new-role-code" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رمز الدور البرمجي (Code)' : 'Role Code'}
                </label>
                <input
                  id="sys-new-role-code"
                  type="text"
                  required
                  dir="ltr"
                  value={newRole.code}
                  onChange={(e) =>
                    setNewRole((r) => ({
                      ...r,
                      code: e.target.value.toUpperCase().replace(/[\s-]+/g, '_'),
                    }))
                  }
                  placeholder="THESIS_ARCHIVIST"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label htmlFor="sys-new-role-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'اسم الدور بالعربية' : 'Role Name (Arabic)'}
                </label>
                <input
                  id="sys-new-role-name-ar"
                  type="text"
                  required
                  value={newRole.nameAr}
                  onChange={(e) => setNewRole((r) => ({ ...r, nameAr: e.target.value }))}
                  placeholder={isAr ? 'مثال: أمين أرشيف الأطروحات' : 'Arabic role title'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sys-new-role-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'اسم الدور بالإنجليزية' : 'Role Name (English)'}
                </label>
                <input
                  id="sys-new-role-name-en"
                  type="text"
                  required
                  dir="ltr"
                  value={newRole.nameEn}
                  onChange={(e) => setNewRole((r) => ({ ...r, nameEn: e.target.value }))}
                  placeholder="Thesis Archivist"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'التصنيف الإداري' : 'Category'}
                </label>
                <SearchableSelect
                  value={newRole.category}
                  onChange={(val) => setNewRole((r) => ({ ...r, category: val as RoleCategory }))}
                  options={roleCategorySelectOptions}
                  ariaLabel={isAr ? 'التصنيف الإداري للدور' : 'Role administrative category'}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'نسخ الصلاحيات من دور حالي (اختياري)' : 'Clone Permissions From (optional)'}
                </label>
                <SearchableSelect
                  value={newRole.cloneFromRoleCode}
                  onChange={(val) => setNewRole((r) => ({ ...r, cloneFromRoleCode: val }))}
                  options={optionalRoleSelectOptions}
                  clearable
                  clearValue=""
                  ariaLabel={isAr ? 'نسخ الصلاحيات من دور حالي' : 'Clone permissions from role'}
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الدور المرجعي للحوكمة (اختياري)' : 'Governance Base Role (optional)'}
                </label>
                <SearchableSelect
                  value={newRole.baseRoleCode}
                  onChange={(val) =>
                    setNewRole((r) => ({
                      ...r,
                      baseRoleCode: val,
                      isReadOnly:
                        val === RoleCode.QUALITY_ASSURANCE_OFFICER ? true : r.isReadOnly,
                    }))
                  }
                  options={optionalRoleSelectOptions}
                  clearable
                  clearValue=""
                  ariaLabel={isAr ? 'الدور المرجعي للحوكمة' : 'Governance Base Role'}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={newRole.descriptionAr}
                onChange={(e) => setNewRole((r) => ({ ...r, descriptionAr: e.target.value }))}
                aria-label={isAr ? 'وصف الدور بالعربية (اختياري)' : 'Role description (Arabic, optional)'}
                placeholder={isAr ? 'وصف الدور بالعربية (اختياري)' : 'Description (Arabic, optional)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                dir="ltr"
                value={newRole.descriptionEn}
                onChange={(e) => setNewRole((r) => ({ ...r, descriptionEn: e.target.value }))}
                aria-label={isAr ? 'وصف الدور بالإنجليزية (اختياري)' : 'Role description (English, optional)'}
                placeholder={isAr ? 'وصف الدور بالإنجليزية (اختياري)' : 'Description (English, optional)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  disabled={newRole.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER}
                  checked={newRole.isReadOnly}
                  onChange={(e) => setNewRole((r) => ({ ...r, isReadOnly: e.target.checked }))}
                  className="rounded border-slate-300"
                />
                <span>
                  {isAr
                    ? 'تقييد الدور بوضع القراءة فقط (Read-Only Governance)'
                    : 'Restrict role to strictly read-only inspection'}
                </span>
              </label>

              <button
                type="submit"
                disabled={savingRole}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-5 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {savingRole
                    ? isAr
                      ? 'جاري الإنشاء...'
                      : 'Creating...'
                    : isAr
                      ? 'إنشاء الدور الوظيفي'
                      : 'Create Custom Role'}
                </span>
              </button>
            </div>
          </form>

          {/* Roles Directory Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
              <div className="text-xs font-semibold text-slate-800 font-mono tabular-nums">
                {isAr
                  ? `دليل الأدوار الوظيفية والسياسات (${filteredRolesCatalog.length} / ${rolesCatalog.length})`
                  : `System & Custom Roles Directory (${filteredRolesCatalog.length} / ${rolesCatalog.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={roleSearch}
                    onChange={(e) => setRoleSearch(e.target.value)}
                    aria-label={isAr ? 'بحث برمز أو اسم الدور' : 'Search role code or name'}
                    placeholder={isAr ? 'بحث برمز أو اسم الدور...' : 'Search role code or name...'}
                    className="w-full rounded border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {roleSearch && (
                    <button
                      type="button"
                      onClick={() => setRoleSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={roleCategoryFilter}
                  onChange={(val) =>
                    setRoleCategoryFilter((val || 'ALL') as 'ALL' | RoleCategory)
                  }
                  ariaLabel={isAr ? 'تصفية حسب تصنيف الدور' : 'Filter by role category'}
                  options={roleCategoryFilterOptions}
                  clearable
                  clearValue="ALL"
                  className="w-44"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none px-1">
                  <input
                    type="checkbox"
                    checked={roleCustomOnly}
                    onChange={(e) => setRoleCustomOnly(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{isAr ? 'المخصصة فقط' : 'Custom Only'}</span>
                </label>
                {(roleSearch || roleCategoryFilter !== 'ALL' || roleCustomOnly) && (
                  <button
                    type="button"
                    onClick={() => {
                      setRoleSearch('');
                      setRoleCategoryFilter('ALL');
                      setRoleCustomOnly(false);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RotateCcw aria-hidden="true" className="w-3 h-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الرمز والنوع' : 'Code & Origin'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'المسمى والوصف' : 'Title & Description'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'المستخدمون' : 'Users'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'الصلاحيات' : 'Permissions'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'إدارة' : 'Manage'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRolesCatalog.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {isAr
                          ? 'لا توجد أدوار مطابقة لمعايير التصفية الحالية.'
                          : 'No roles match the current filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredRolesCatalog.map((role) => (
                      <tr key={role.code} className="hover:bg-slate-50/70 align-top">
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-900">{role.code}</div>
                          <div className="mt-0.5 text-[11px] text-slate-500">
                            {role.isSystem ? (
                              <span>{isAr ? 'دور لائحي أساسي' : 'Built-in'}</span>
                            ) : (
                              <span className="text-emerald-800 font-medium">
                                {isAr ? 'دور مخصص' : 'Custom'}
                              </span>
                            )}
                            {role.isReadOnly && (
                              <span className="text-amber-800">
                                {' '}
                                · {isAr ? 'قراءة فقط' : 'Read-Only'}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 max-w-sm">
                          <div className="font-medium text-slate-900">
                            {isAr ? role.nameAr : role.nameEn}
                          </div>
                          {(isAr ? role.descriptionAr : role.descriptionEn) && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {isAr ? role.descriptionAr : role.descriptionEn}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {roleCategoryLabel(role.category)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-800">
                          {role.usersCount ?? 0}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-800">
                          {(role.permissionCodes || []).length}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openRoleEditor(role)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                            >
                              <Edit3 className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'تحرير السياسة' : 'Edit Policy'}</span>
                            </button>
                            {!role.isSystem && (
                              <button
                                type="button"
                                disabled={(role.usersCount ?? 0) > 0}
                                onClick={() => deleteCustomRole(role.code)}
                                aria-label={isAr ? `حذف الدور المخصص ${role.code}` : `Delete custom role ${role.code}`}
                                title={
                                  (role.usersCount ?? 0) > 0
                                    ? isAr
                                      ? 'لا يمكن حذف دور مرتبط بمستخدمين'
                                      : 'Cannot delete role with assigned users'
                                    : isAr
                                      ? 'حذف الدور المخصص'
                                      : 'Delete Custom Role'
                                }
                                className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0 disabled:opacity-35"
                              >
                                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* 4. Permissions Catalog & Create Custom Permissions Tab */}
      {subTab === 'permissions' && (
        <div className="space-y-6">
          {/* Create New Custom Permission Card */}
          <form
            onSubmit={createCustomPermission}
            className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'إنشاء صلاحية جديدة في النظام وربطها بالأدوار'
                  : 'Create New Custom Permission & Map Default Roles'}
              </h3>
              <span className="text-[11px] font-mono text-slate-500">
                ^[A-Z][A-Z0-9_]&#123;2,48&#125;$
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="sys-new-perm-code" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رمز الصلاحية البرمجي (Code)' : 'Permission Code'}
                </label>
                <input
                  id="sys-new-perm-code"
                  type="text"
                  required
                  value={newPermission.code}
                  onChange={(e) =>
                    setNewPermission((p) => ({
                      ...p,
                      code: e.target.value.toUpperCase().replace(/[\s-]+/g, '_'),
                    }))
                  }
                  placeholder="THESIS_EXTERNAL_SEAL"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'التصنيف الوظيفي' : 'Category'}
                </label>
                <SearchableSelect
                  value={newPermission.category}
                  onChange={(val) =>
                    setNewPermission((p) => ({
                      ...p,
                      category: val as PermissionCategory,
                    }))
                  }
                  options={categorySelectOptions}
                  ariaLabel={isAr ? 'التصنيف الوظيفي للصلاحية' : 'Permission category'}
                />
              </div>
              <div>
                <label htmlFor="sys-new-perm-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'اسم الصلاحية بالعربية' : 'Name (Arabic)'}
                </label>
                <input
                  id="sys-new-perm-name-ar"
                  type="text"
                  required
                  value={newPermission.nameAr}
                  onChange={(e) => setNewPermission((p) => ({ ...p, nameAr: e.target.value }))}
                  placeholder={isAr ? 'مثال: اعتماد الختم الخارجي للرسالة' : 'Arabic display name'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div>
                <label htmlFor="sys-new-perm-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'اسم الصلاحية بالإنجليزية' : 'Name (English)'}
                </label>
                <input
                  id="sys-new-perm-name-en"
                  type="text"
                  required
                  value={newPermission.nameEn}
                  onChange={(e) => setNewPermission((p) => ({ ...p, nameEn: e.target.value }))}
                  placeholder="Thesis External Seal Approval"
                  className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={newPermission.descriptionAr}
                onChange={(e) => setNewPermission((p) => ({ ...p, descriptionAr: e.target.value }))}
                aria-label={isAr ? 'وصف نطاق الصلاحية بالعربية (اختياري)' : 'Permission description (Arabic, optional)'}
                placeholder={isAr ? 'وصف نطاق الصلاحية بالعربية (اختياري)' : 'Description (Arabic, optional)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
              <input
                type="text"
                value={newPermission.descriptionEn}
                onChange={(e) => setNewPermission((p) => ({ ...p, descriptionEn: e.target.value }))}
                aria-label={isAr ? 'وصف نطاق الصلاحية بالإنجليزية (اختياري)' : 'Permission description (English, optional)'}
                placeholder={isAr ? 'وصف نطاق الصلاحية بالإنجليزية (اختياري)' : 'Description (English, optional)'}
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>

            <div className="space-y-2 border-t border-slate-200 pt-3">
              <div className="text-xs font-medium text-slate-700">
                {isAr
                  ? 'الأدوار المخولة افتراضياً بهذه الصلاحية الجديدة:'
                  : 'Default Roles Assigned This Permission:'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                {allRoleCodesList.map((rc) => {
                  const isQa = isReadOnlyRoleCode(rc);
                  const checked = newPermission.defaultRoles.includes(rc);
                  return (
                    <label
                      key={rc}
                      className={`flex items-center gap-2 rounded border px-2.5 py-1.5 text-xs ${
                        isQa
                          ? 'border-slate-200 bg-slate-50 text-slate-600 cursor-not-allowed'
                          : checked
                            ? 'border-emerald-700 bg-emerald-50/70 text-slate-900 cursor-pointer'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer'
                      }`}
                    >
                      <input
                        type="checkbox"
                        disabled={isQa}
                        checked={checked}
                        onChange={() => toggleNewPermRole(rc)}
                        aria-label={getRoleLabel(rc)}
                        className="rounded border-slate-300"
                      />
                      <span className="truncate">{getRoleLabel(rc)}</span>
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingPermission}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-5 py-2 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {savingPermission
                    ? isAr
                      ? 'جاري الإنشاء...'
                      : 'Creating...'
                    : isAr
                      ? 'إنشاء الصلاحية الجديدة'
                      : 'Create New Permission'}
                </span>
              </button>
            </div>
          </form>

          {/* Permissions Directory Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 bg-slate-50/70">
              <div className="text-xs font-semibold text-slate-800">
                {isAr
                  ? `كتالوج الصلاحيات المعتمدة والمخصصة (${filteredCatalogPermissions.length})`
                  : `Built-in & Custom Permissions Catalog (${filteredCatalogPermissions.length})`}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative w-56">
                  <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute start-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={permSearch}
                    onChange={(e) => setPermSearch(e.target.value)}
                    aria-label={isAr ? 'بحث في الصلاحيات بالرمز أو الاسم' : 'Search permissions by code or name'}
                    placeholder={isAr ? 'بحث بالرمز أو الاسم...' : 'Search code or name...'}
                    className="w-full rounded border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                  />
                  {permSearch && (
                    <button
                      type="button"
                      onClick={() => setPermSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute end-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={permCategoryFilter}
                  onChange={(val) =>
                    setPermCategoryFilter((val || 'ALL') as 'ALL' | PermissionCategory)
                  }
                  ariaLabel={isAr ? 'تصفية حسب تصنيف الصلاحية' : 'Filter by permission category'}
                  options={categoryFilterOptions}
                  clearable
                  clearValue="ALL"
                  className="w-48"
                />
                <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none px-1">
                  <input
                    type="checkbox"
                    checked={permCustomOnly}
                    onChange={(e) => setPermCustomOnly(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>{isAr ? 'المخصصة فقط' : 'Custom Only'}</span>
                </label>
                {(permSearch || permCategoryFilter !== 'ALL' || permCustomOnly) && (
                  <button
                    type="button"
                    onClick={() => {
                      setPermSearch('');
                      setPermCategoryFilter('ALL');
                      setPermCustomOnly(false);
                    }}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RotateCcw aria-hidden="true" className="w-3 h-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الرمز والنوع' : 'Code & Origin'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الاسم والوصف' : 'Title & Description'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الأدوار الافتراضية' : 'Default Roles'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'استثناءات المستخدمين' : 'User Overrides'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'إدارة' : 'Manage'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredCatalogPermissions.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {isAr
                          ? 'لا توجد صلاحيات مطابقة لمعايير التصفية الحالية.'
                          : 'No permissions match the current search filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredCatalogPermissions.map((perm) => (
                      <tr key={perm.code} className="hover:bg-slate-50/70 align-top">
                        <td className="py-2.5 px-3">
                          <div className="font-mono font-semibold text-slate-900">{perm.code}</div>
                          <div className="mt-0.5 flex items-center gap-1 text-[11px]">
                            {perm.isSystem ? (
                              <>
                                <ShieldCheck className="w-3 h-3 text-slate-500 shrink-0" />
                                <span className="text-slate-500">
                                  {isAr ? 'صلاحية نظام لائحية' : 'Built-in Policy'}
                                </span>
                              </>
                            ) : (
                              <>
                                <KeyRound className="w-3 h-3 text-emerald-700 shrink-0" aria-hidden="true" />
                                <span className="text-emerald-800 font-medium">
                                  {isAr ? 'صلاحية مخصصة' : 'Custom Permission'}
                                </span>
                              </>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 max-w-xs">
                          <div className="font-medium text-slate-900">
                            {isAr ? perm.nameAr : perm.nameEn}
                          </div>
                          {(isAr ? perm.descriptionAr : perm.descriptionEn) && (
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {isAr ? perm.descriptionAr : perm.descriptionEn}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                          {categoryLabel(perm.category)}
                        </td>
                        <td className="py-2.5 px-3 text-slate-700 max-w-sm">
                          {perm.defaultRoles.length === 0 ? (
                            <span className="text-slate-600">
                              {isAr ? 'تُمنح فردياً فقط' : 'Direct user grants only'}
                            </span>
                          ) : (
                            <span>
                              {perm.defaultRoles.map((rc) => getRoleLabel(rc)).join(' · ')}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-700">
                          {perm.overrideUsersCount ?? 0}
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingPermission({
                                  ...perm,
                                  defaultRoles: [...perm.defaultRoles],
                                })
                              }
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                            >
                              <Edit3 aria-hidden="true" className="w-3 h-3 shrink-0" />
                              <span>{isAr ? 'تعديل الأدوار' : 'Edit Policy'}</span>
                            </button>
                            {!perm.isSystem && (
                              <button
                                type="button"
                                onClick={() => deleteCustomPermission(perm.code)}
                                className="text-red-700 hover:bg-red-50 p-1 rounded shrink-0"
                                aria-label={isAr ? `حذف الصلاحية المخصصة ${perm.code}` : `Delete custom permission ${perm.code}`}
                                title={isAr ? 'حذف الصلاحية المخصصة' : 'Delete Custom Permission'}
                              >
                                <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

        </div>
      )}

      {/* 5. Data Migration Console (CSV/JSON/XLSX, Mapping, Validation & Audit Trail) */}
      {subTab === 'import' && (
        <DataMigrationConsole
          onFeedback={setFeedback}
          onDataImported={async () => {
            await Promise.all([loadAll(), refreshPublicStatus()]);
          }}
        />
      )}

      {/* 6. System Health, Runtime Performance & Production Go-Live Readiness */}
      {subTab === 'health' && (health || readiness) && (
        <div className="space-y-6">
          {health && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500 flex items-center gap-1.5">
                  <Server className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  <span>{isAr ? 'حالة الخادم ووقت التشغيل' : 'Server Status & Uptime'}</span>
                </p>
                <p className="mt-2 text-xl font-semibold font-mono text-emerald-800">
                  {health.status} · {health.uptimeSeconds}s
                </p>
                <p className="mt-1 text-xs font-mono text-slate-500">
                  {health.nodeVersion} · {health.platform}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {isAr ? 'استهلاك الذاكرة (Heap / RSS)' : 'Memory Footprint'}
                </p>
                <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {health.memory.heapUsedMb} / {health.memory.rssMb} MB
                </p>
                <p className="mt-1 text-xs font-mono text-slate-500">
                  Heap Total: {health.memory.heapTotalMb} MB
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">
                  {isAr ? 'أداء واجهات API' : 'API Throughput & Latency'}
                </p>
                <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {health.api.avgLatencyMs} ms
                </p>
                <p className="mt-1 text-xs font-mono text-slate-500">
                  Requests: {health.api.totalRequests} · 5xx: {health.api.serverErrors}
                </p>
              </div>

              <div className="rounded-lg border border-slate-200 bg-white p-4">
                <p className="text-xs text-slate-500">{isAr ? 'قاعدة البيانات' : 'Database Engine'}</p>
                <p className="mt-2 text-xl font-semibold font-mono tabular-nums text-slate-900">
                  {health.database.sizeKb} KB
                </p>
                <p className="mt-1 text-xs font-mono text-slate-500">
                  {health.database.engine} · MFA Active: {health.database.counts.mfaDevices}
                </p>
              </div>
            </div>
          )}

          {readiness && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <ShieldCheck className="w-4 h-4 text-emerald-800 shrink-0" />
                    <span>
                      {isAr
                        ? 'قائمة التحقق من الجاهزية للانتقال إلى الإنتاج (Production Go-Live)'
                        : 'Production Readiness & Go-Live Checklist'}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isAr
                      ? `اجتاز النظام ${formatNumberEn(readiness.passedCount)} من أصل ${formatNumberEn(readiness.totalChecks)} معياراً · البيئة الحالية: ${readiness.nodeEnv}`
                      : `${formatNumberEn(readiness.passedCount)} of ${formatNumberEn(readiness.totalChecks)} checks passing · Runtime mode: ${readiness.nodeEnv}`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={downloadingBackup}
                    onClick={() => void handleDownloadDbBackup()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-800 bg-emerald-800 px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {downloadingBackup ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isAr ? 'تنزيل نسخة قاعدة البيانات (.db)' : 'Download DB Snapshot (.db)'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadAll()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>{isAr ? 'إعادة الفحص' : 'Re-Check'}</span>
                  </button>
                </div>
              </div>

              {/* Quick Production Go-Live Controls */}
              <div className="px-5 py-3.5 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <Database className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      {isAr
                        ? 'خصوصية شاشة تسجيل الدخول (إخفاء دليل الحسابات الإرشادية)'
                        : 'Login Screen Privacy (Hide Demo Role Directory)'}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {readiness.hidePublicDemoDirectorySource === 'env'
                        ? isAr
                          ? 'مضبوط من متغير البيئة SIS_HIDE_DEMO_DIRECTORY.'
                          : 'Controlled by server environment variable SIS_HIDE_DEMO_DIRECTORY.'
                        : isAr
                          ? 'عند التفعيل في الإنتاج، لا تُعرض أسماء أو إيميلات الموظفين للعموم في شاشة الدخول.'
                          : 'When enabled for production launch, staff emails and role lists are omitted from the public sign-in screen.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={
                    togglingDemoDirectory || readiness.hidePublicDemoDirectorySource === 'env'
                  }
                  onClick={() =>
                    void handleToggleDemoDirectory(!readiness.hidePublicDemoDirectory)
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    readiness.hidePublicDemoDirectory
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {togglingDemoDirectory ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : readiness.hidePublicDemoDirectory ? (
                    <EyeOff className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {readiness.hidePublicDemoDirectory
                      ? isAr
                        ? 'الدليل مخفي (وضع الإنتاج)'
                        : 'Directory Hidden (Production)'
                      : isAr
                        ? 'تفعيل الإخفاء للإنتاج'
                        : 'Hide for Production'}
                  </span>
                </button>
              </div>

              {/* Minimal Mode / Secondary Modules Toggle */}
              <div className="px-5 py-3.5 bg-slate-50/40 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <SlidersHorizontal className="w-4 h-4 text-slate-600 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">
                      {isAr
                        ? 'الوضع المبسط (إظهار أو إخفاء الوحدات الإضافية)'
                        : 'Minimal Mode (Show or Hide Secondary Modules)'}
                    </div>
                    <p className="text-[11px] text-slate-600 mt-0.5">
                      {isAr
                        ? 'يتحكم في إظهار ضمان الجودة، أرشيف المتخرجين، تقارير الأداء، الإنذارات، مسار الأطروحة، لوحة الإعلانات، والاستبيانات.'
                        : 'Controls visibility of QA Center, Graduate Archive, Faculty Reports, Warnings, Thesis Lifecycle, Notice Board, and Surveys.'}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={togglingSecondaryModules}
                  onClick={() =>
                    void handleToggleSecondaryModules(!readiness.secondaryModulesEnabled)
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium whitespace-nowrap shrink-0 disabled:opacity-50 ${
                    readiness.secondaryModulesEnabled
                      ? 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                      : 'border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  {togglingSecondaryModules ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : readiness.secondaryModulesEnabled ? (
                    <Eye className="w-3.5 h-3.5" />
                  ) : (
                    <EyeOff className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {readiness.secondaryModulesEnabled
                      ? isAr
                        ? 'الوحدات الإضافية ظاهرة'
                        : 'Secondary Modules Shown'
                      : isAr
                        ? 'الوضع المبسط (مخفية)'
                        : 'Minimal Mode (Hidden)'}
                  </span>
                </button>
              </div>

              {/* Checklist Rows */}
              <div className="divide-y divide-slate-200">
                {readiness.checks.map((item) => {
                  const statusColor =
                    item.status === 'PASS'
                      ? 'text-emerald-800'
                      : item.status === 'FAIL'
                        ? 'text-red-700'
                        : 'text-amber-700';
                  const StatusIcon =
                    item.status === 'PASS'
                      ? CheckCircle2
                      : item.status === 'FAIL'
                        ? ShieldAlert
                        : AlertTriangle;

                  return (
                    <div
                      key={item.id}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/50"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-2">
                          <StatusIcon className={`w-4 h-4 shrink-0 ${statusColor}`} />
                          <span>{isAr ? item.labelAr : item.labelEn}</span>
                        </div>
                        <p className="text-[11px] text-slate-600 mt-0.5 ps-6">
                          {isAr ? item.detailAr : item.detailEn}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 ps-6 sm:ps-0 shrink-0">
                        <span className={`text-[11px] font-semibold font-mono ${statusColor}`}>
                          {item.status === 'PASS'
                            ? isAr
                              ? 'جاهز'
                              : 'READY'
                            : item.status === 'FAIL'
                              ? isAr
                                ? 'مطلوب إصلاحه'
                                : 'BLOCKER'
                              : isAr
                                ? 'توصية للإنتاج'
                                : 'RECOMMENDED'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
      {resetPasswordModal}
    </div>
  );
};
