import React, { useMemo, useState } from 'react';
import {
  Activity,
  ArrowUpLeft,
  ArrowUpRight,
  Filter,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
} from 'lucide-react';
import { LIFECYCLE_LABELS, ROLE_LABELS, UI_TEXT } from '../../i18n/translations';
import {
  AuditLogEntry,
  Locale,
  RoleCode,
  StudentLifecycleState,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

interface ActivityMeta {
  categoryLabel: string;
  categoryTone: string;
  title: string;
  details: string;
  roleLabel: string;
  formattedTime: string;
  isHighPriority: boolean;
}

const HIGH_PRIORITY_EXACT_ACTIONS = new Set([
  'SET_FINANCIAL_HOLD',
  'AUTO_APPLY_FINANCIAL_HOLD',
  'REVOKE_OFFICIAL_DOCUMENT',
  'EVALUATE_GRADE_BARRED_ABSENCE',
  'REJECT_STUDENT_REQUEST',
  'OPEN_OBJECTIVE_GRADE_REVIEW',
  'COMMIT_OBJECTIVE_REVIEW_DECISION',
  'ACADEMIC_WARNING_FROM_PERIODIC_REPORT',
  'LIFECYCLE_TRIGGER_ACADEMIC_DISMISSAL',
  'LIFECYCLE_TRIGGER_PLAGIARISM_DISMISSAL',
  'LIFECYCLE_WITHDRAW',
  'LIFECYCLE_MARK_INTERRUPTED',
  'LIFECYCLE_APPROVE_SUSPENSION',
  'LIFECYCLE_RECORD_MAJOR_REVISIONS',
  'LIFECYCLE_RECORD_MINOR_REVISIONS',
  'LIFECYCLE_AWARD_DEGREE',
  'RECORD_DEFENSE_VERDICT',
  'DISABLE_PUBLIC_ADMISSIONS',
  'UPDATE_ACADEMIC_PARAMETERS',
  'UPDATE_PERMISSION_POLICY',
  'ADMIN_UPDATE_USER_PERMISSIONS',
  'ADMIN_SUSPEND_USER',
  'ADMIN_REACTIVATE_USER',
  'ADMIN_RESET_USER_PASSWORD',
  'ADMIN_RESET_USER_MFA',
  'ADMIN_DELETE_USER',
  'DELETE_COLLEGE',
  'DELETE_DEPARTMENT',
  'DELETE_ACADEMIC_PROGRAM',
  'DELETE_CUSTOM_PERMISSION',
  'LIFECYCLE_REVERT',
  'REVERT_BATCH_LIFECYCLE_UPDATE',
  'REVOKE_MFA_BACKUP_CODES',
  'REMOVE_MFA_DEVICE',
]);

const HIGH_PRIORITY_ACTION_KEYWORDS = [
  'WARNING',
  'BARRED',
  'DISMISS',
  'REVOKE',
  'REJECT',
  'FAILED',
  'ERROR',
  'DENIED',
  'DELETE',
  'SUSPENSION',
  'INTERRUPTED',
  'PLAGIARISM_DISMISSAL',
];

export function isLowPrioritySuccessfulActivity(entry: AuditLogEntry): boolean {
  const actionUpper = (entry.action || '').toUpperCase();
  if (HIGH_PRIORITY_EXACT_ACTIONS.has(actionUpper)) {
    return false;
  }
  if (actionUpper !== 'CLEAR_FINANCIAL_HOLD' && actionUpper.includes('HOLD')) {
    return false;
  }
  if (HIGH_PRIORITY_ACTION_KEYWORDS.some((kw) => actionUpper.includes(kw))) {
    return false;
  }
  const nv = entry.newValues ?? {};
  if (
    nv.ok === false ||
    nv.isPassed === false ||
    nv.isSatisfactory === false ||
    nv.isBarredFromExam === true
  ) {
    return false;
  }
  if (typeof nv.status === 'string') {
    const statusUpper = nv.status.toUpperCase();
    if (
      statusUpper === 'REJECTED' ||
      statusUpper === 'FAILED' ||
      statusUpper === 'BARRED' ||
      statusUpper === 'REVOKED'
    ) {
      return false;
    }
  }
  if (typeof nv.plagiarismPct === 'number' && nv.plagiarismPct > 15) {
    return false;
  }
  return true;
}

function formatActivityMeta(entry: AuditLogEntry, isAr: boolean): ActivityMeta {
  const action = entry.action;
  let categoryLabel = isAr ? 'الحوكمة والإدارة' : 'Governance & Admin';
  let categoryTone = 'text-slate-700';
  let title = action.replace(/_/g, ' ');

  if (action === 'ADMIT_GRADUATE_STUDENT') {
    categoryLabel = isAr ? 'القبول' : 'Admissions';
    categoryTone = 'text-emerald-800';
    title = isAr ? 'قبول وتسكين طالب دراسات عليا جديد' : 'Admitted new graduate student';
  } else if (action === 'ADMIT_PORTAL_APPLICANT') {
    categoryLabel = isAr ? 'القبول' : 'Admissions';
    categoryTone = 'text-emerald-800';
    title = isAr ? 'اعتماد متقدم من البوابة وتوليد رقم القيد' : 'Enrolled online admission applicant';
  } else if (action === 'REVIEW_ADMISSION_APPLICATION') {
    categoryLabel = isAr ? 'القبول' : 'Admissions';
    categoryTone = 'text-emerald-800';
    title = isAr ? 'مراجعة وتحديث حالة طلب التحاق' : 'Reviewed admission application';
  } else if (
    action === 'ENABLE_PUBLIC_ADMISSIONS' ||
    action === 'DISABLE_PUBLIC_ADMISSIONS' ||
    action === 'UPDATE_PUBLIC_ADMISSIONS_CONFIG'
  ) {
    categoryLabel = isAr ? 'القبول' : 'Admissions';
    categoryTone = action === 'DISABLE_PUBLIC_ADMISSIONS' ? 'text-amber-800' : 'text-emerald-800';
    title =
      action === 'ENABLE_PUBLIC_ADMISSIONS'
        ? isAr
          ? 'تفعيل التقديم الإلكتروني للطلبة الجدد'
          : 'Enabled public online admissions'
        : action === 'DISABLE_PUBLIC_ADMISSIONS'
          ? isAr
            ? 'إيقاف بوابة التقديم الإلكتروني العامة'
            : 'Disabled public online admissions'
          : isAr
            ? 'تحديث إعدادات بوابة القبول الإلكتروني'
            : 'Updated online admissions configuration';
  } else if (action === 'EVALUATE_GRADE' || action === 'EVALUATE_GRADE_BARRED_ABSENCE') {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = action === 'EVALUATE_GRADE_BARRED_ABSENCE' ? 'text-red-700' : 'text-sky-800';
    title =
      action === 'EVALUATE_GRADE_BARRED_ABSENCE'
        ? isAr
          ? 'رصد درجة مع حرمان للغياب (>25%)'
          : 'Recorded barred grade (>25% absence)'
        : isAr
          ? 'رصد وتحديث درجات مقرر'
          : 'Evaluated student course grade';
  } else if (
    action === 'SUBMIT_GRADE_BY_INSTRUCTOR' ||
    action === 'BATCH_SUBMIT_COURSE_GRADES'
  ) {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = 'text-sky-800';
    title = isAr ? 'إحالة درجات المقرر للاعتماد بالقسم' : 'Submitted grades for department approval';
  } else if (
    action === 'APPROVE_GRADE_BY_DEPT' ||
    action === 'BATCH_APPROVE_COURSE_BY_DEPT'
  ) {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = 'text-sky-800';
    title = isAr ? 'اعتماد نتائج المقرر على مستوى القسم' : 'Approved grades at department tier';
  } else if (
    action === 'LOCK_GRADE_BY_COLLEGE' ||
    action === 'BATCH_LOCK_COURSE_BY_COLLEGE'
  ) {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = 'text-sky-800';
    title = isAr ? 'الاعتماد النهائي وقفل الدرجات بالكلية' : 'Locked final grades by college';
  } else if (action === 'OPEN_OBJECTIVE_GRADE_REVIEW') {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = 'text-amber-800';
    title = isAr ? 'فتح مراجعة موضوعية لدرجة مقفلة' : 'Opened objective grade review';
  } else if (action === 'COMMIT_OBJECTIVE_REVIEW_DECISION') {
    categoryLabel = isAr ? 'الدرجات' : 'Grades';
    categoryTone = 'text-sky-800';
    title = isAr ? 'البت في المراجعة الموضوعية وإعادة القفل' : 'Committed objective review decision';
  } else if (action === 'BATCH_LIFECYCLE_UPDATE') {
    categoryLabel = isAr ? 'مسار الطالب' : 'Lifecycle';
    categoryTone = 'text-emerald-800';
    const count =
      typeof entry.newValues?.succeededCount === 'number'
        ? formatNumberEn(entry.newValues.succeededCount)
        : '';
    title = isAr
      ? `تحديث جماعي لحالة القيد${count ? ` (${count} ملفات)` : ''}`
      : `Batch lifecycle update${count ? ` (${count} records)` : ''}`;
  } else if (action === 'REVERT_BATCH_LIFECYCLE_UPDATE') {
    categoryLabel = isAr ? 'مسار الطالب' : 'Lifecycle';
    categoryTone = 'text-amber-800';
    const count =
      typeof entry.oldValues?.revertedCount === 'number'
        ? formatNumberEn(entry.oldValues.revertedCount)
        : '';
    title = isAr
      ? `تراجع واستعادة التحديث الجماعي${count ? ` (${count} ملفات)` : ''}`
      : `Reverted batch lifecycle update${count ? ` (${count} records)` : ''}`;
  } else if (action === 'LIFECYCLE_REVERT') {
    categoryLabel = isAr ? 'مسار الطالب' : 'Lifecycle';
    categoryTone = 'text-amber-800';
    title = isAr ? 'استعادة الحالة اللائحية السابقة لطالب' : 'Reverted student lifecycle state';
  } else if (action.startsWith('LIFECYCLE_')) {
    categoryLabel = isAr ? 'مسار الطالب' : 'Lifecycle';
    categoryTone =
      action.includes('DISMISSAL') || action.includes('INTERRUPTED') || action.includes('WITHDRAW')
        ? 'text-red-700'
        : 'text-emerald-800';
    const evt = action.replace('LIFECYCLE_', '').replace(/_/g, ' ');
    title = isAr ? `تحديث الحالة اللائحية (${evt})` : `Lifecycle transition (${evt})`;
  } else if (action === 'RECORD_COMPREHENSIVE_EXAM') {
    categoryLabel = isAr ? 'مسار الطالب' : 'Lifecycle';
    categoryTone = 'text-emerald-800';
    title = isAr ? 'توثيق اجتياز الامتحان الشامل للدكتوراه' : 'Recorded PhD comprehensive exam pass';
  } else if (
    action === 'SET_FINANCIAL_HOLD' ||
    action === 'CLEAR_FINANCIAL_HOLD' ||
    action === 'AUTO_APPLY_FINANCIAL_HOLD'
  ) {
    categoryLabel = isAr ? 'المالية' : 'Finance';
    categoryTone =
      action === 'SET_FINANCIAL_HOLD' || action === 'AUTO_APPLY_FINANCIAL_HOLD'
        ? 'text-red-700'
        : 'text-emerald-800';
    title =
      action === 'AUTO_APPLY_FINANCIAL_HOLD'
        ? isAr
          ? 'حجز مالي تلقائي للذمم المتأخرة'
          : 'Automated overdue financial hold sweep'
        : action === 'SET_FINANCIAL_HOLD'
          ? isAr
            ? 'فرض حجز مالي على ملف طالب'
            : 'Imposed student financial hold'
          : isAr
            ? 'إفراج ورفع الحجز المالي عن طالب'
            : 'Cleared student financial hold';
  } else if (
    action === 'REGISTER_THESIS_PROPOSAL' ||
    action === 'UPDATE_THESIS_PROPOSAL' ||
    action === 'ASSIGN_THESIS_SUPERVISOR' ||
    action === 'REMOVE_THESIS_SUPERVISOR' ||
    action === 'RECORD_PLAGIARISM_CHECK' ||
    action === 'ADD_DEFENSE_COMMITTEE_MEMBER' ||
    action === 'REMOVE_DEFENSE_COMMITTEE_MEMBER' ||
    action === 'SCHEDULE_VIVA_DEFENSE' ||
    action === 'RECORD_DEFENSE_VERDICT' ||
    action === 'CERTIFY_THESIS_REVISIONS' ||
    action.includes('PROGRESS_REPORT') ||
    action.includes('PERIODIC_REPORT')
  ) {
    categoryLabel = isAr ? 'الرسائل العلمية والفايفا' : 'Thesis & Viva';
    categoryTone =
      action === 'ACADEMIC_WARNING_FROM_PERIODIC_REPORT' ? 'text-amber-800' : 'text-slate-800';
    title =
      action === 'RECORD_DEFENSE_VERDICT'
        ? isAr
          ? 'اعتماد حكم لجنة المناقشة للرسالة (الفايفا)'
          : 'Recorded thesis defense verdict'
        : action === 'SCHEDULE_VIVA_DEFENSE'
          ? isAr
            ? 'تحديد موعد وقاعة جلسة المناقشة (الفايفا)'
            : 'Scheduled Viva defense session'
          : action === 'CERTIFY_THESIS_REVISIONS'
            ? isAr
              ? 'اعتماد استكمال تعديلات ما بعد المناقشة'
              : 'Certified post-viva thesis revisions'
            : action === 'ASSIGN_THESIS_SUPERVISOR'
              ? isAr
                ? 'تكليف / تحديث المشرف العلمي للرسالة'
                : 'Assigned thesis supervisor'
              : action === 'REMOVE_THESIS_SUPERVISOR'
                ? isAr
                  ? 'إزالة مشرف مساعد عن الرسالة'
                  : 'Removed thesis co-supervisor'
                : action === 'REMOVE_DEFENSE_COMMITTEE_MEMBER'
                  ? isAr
                    ? 'إزالة عضو من لجنة المناقشة'
                    : 'Removed defense committee member'
                  : action === 'RECORD_PLAGIARISM_CHECK'
                    ? isAr
                      ? 'تسجيل نتيجة فحص الاستلال العلمي'
                      : 'Recorded thesis plagiarism check'
                    : action === 'ACADEMIC_WARNING_FROM_PERIODIC_REPORT'
                      ? isAr
                        ? 'إنذار أكاديمي من تقرير التقدم الدوري'
                        : 'Academic warning from periodic report'
                      : isAr
                        ? 'تحديث سجل الرسالة العلمية والإشراف'
                        : 'Updated thesis & supervision record';
  } else if (action === 'CREATE_COURSE' || action === 'UPDATE_COURSE_CATALOG') {
    categoryLabel = isAr ? 'المقررات' : 'Catalog';
    categoryTone = 'text-slate-800';
    title =
      action === 'CREATE_COURSE'
        ? isAr
          ? 'إضافة مقرر دراسات عليا جديد'
          : 'Created graduate course'
        : isAr
          ? 'تحديث بيانات المقرر وتعيين الأستاذ'
          : 'Updated course & instructor assignment';
  } else if (action === 'REGISTER_COURSE') {
    categoryLabel = isAr ? 'التسجيل' : 'Enrollment';
    categoryTone = 'text-slate-800';
    title = isAr ? 'تسجيل طالب في مقرر دراسي' : 'Registered student in course';
  } else if (
    action === 'SUBMIT_STUDENT_REQUEST' ||
    action === 'APPROVE_STUDENT_REQUEST' ||
    action === 'REJECT_STUDENT_REQUEST'
  ) {
    categoryLabel = isAr ? 'الطلبات' : 'Requests';
    categoryTone =
      action === 'REJECT_STUDENT_REQUEST' ? 'text-red-700' : 'text-slate-800';
    title =
      action === 'SUBMIT_STUDENT_REQUEST'
        ? isAr
          ? 'تقديم طلب طلابي إلكتروني'
          : 'Submitted student e-request'
        : action === 'APPROVE_STUDENT_REQUEST'
          ? isAr
            ? 'اعتماد طلب طلابي إلكتروني'
            : 'Approved student e-request'
          : isAr
            ? 'رفض طلب طلابي إلكتروني'
            : 'Rejected student e-request';
  } else if (action === 'ISSUE_STUDENT_PROFILE_QR') {
    categoryLabel = isAr ? 'الشهائد والوثائق' : 'Certificates & Docs';
    categoryTone = 'text-emerald-800';
    title = isAr
      ? 'توليد بطاقة QR موقعة تشفيرياً للطالب'
      : 'Generated signed Student Profile QR credential';
  } else if (action.startsWith('ISSUE_OFFICIAL_')) {
    categoryLabel = isAr ? 'الشهائد والوثائق' : 'Certificates & Docs';
    categoryTone = 'text-emerald-800';
    title = isAr ? 'إصدار وتوثيق وثيقة رسمية برمز QR' : 'Issued QR-verified official document';
  } else if (action === 'REVOKE_OFFICIAL_DOCUMENT') {
    categoryLabel = isAr ? 'الشهائد والوثائق' : 'Certificates & Docs';
    categoryTone = 'text-red-700';
    title = isAr ? 'إلغاء صلاحية وثيقة رسمية مصدرة' : 'Revoked official issued document';
  } else if (action === 'UPDATE_ACADEMIC_PARAMETERS' || action === 'UPDATE_VISUAL_IDENTITY') {
    categoryLabel = isAr ? 'إعدادات النظام' : 'System Config';
    categoryTone = 'text-slate-700';
    title =
      action === 'UPDATE_VISUAL_IDENTITY'
        ? isAr
          ? 'تحديث الهوية البصرية للمنظومة'
          : 'Updated visual identity settings'
        : isAr
          ? 'تحديث إعدادات بوابة القبول والمعايير'
          : 'Updated system & admission parameters';
  } else if (action === 'ADMIN_RESET_USER_PASSWORD') {
    categoryLabel = isAr ? 'الحوكمة والأمان' : 'Governance & Security';
    categoryTone = 'text-amber-800';
    title =
      entry.newValues?.resetMode === 'CLEAR_TO_PORTAL'
        ? isAr
          ? 'إعادة حساب مستخدم لاستخدام الرمز الموحد'
          : 'Reverted user account to portal passcode'
        : isAr
          ? 'إعادة تعيين كلمة مرور مستخدم'
          : 'Reset user account password';
  } else if (action === 'ADMIN_RESET_USER_MFA') {
    categoryLabel = isAr ? 'الحوكمة والأمان' : 'Governance & Security';
    categoryTone = 'text-amber-800';
    title = isAr ? 'إعادة ضبط أجهزة المصادقة الثنائية لمستخدم' : 'Reset user MFA devices';
  }

  const nv = entry.newValues ?? {};
  const detailParts: string[] = [];
  if (typeof nv.registrationNo === 'string' && nv.registrationNo) {
    detailParts.push(nv.registrationNo);
  } else if (typeof nv.trackingCode === 'string' && nv.trackingCode) {
    detailParts.push(nv.trackingCode);
  } else if (typeof nv.code === 'string' && nv.code) {
    detailParts.push(nv.code);
  } else if (entry.entityType && entry.entityId) {
    detailParts.push(`${entry.entityType}:${entry.entityId}`);
  }
  if (typeof nv.totalScore === 'number') {
    detailParts.push(`${nv.totalScore}%`);
  }
  if (typeof nv.toState === 'string' && nv.toState in LIFECYCLE_LABELS) {
    const st = nv.toState as StudentLifecycleState;
    detailParts.push(isAr ? LIFECYCLE_LABELS[st].ar : LIFECYCLE_LABELS[st].en);
  } else if (typeof nv.status === 'string' && nv.status) {
    detailParts.push(nv.status);
  }
  if (entry.decreeRef) {
    detailParts.push(entry.decreeRef);
  }

  const formattedTime = formatDateTimeEn(entry.createdAt, isAr, {
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const roleMeta = ROLE_LABELS[entry.roleUsed as RoleCode];
  const roleLabel = roleMeta
    ? isAr
      ? roleMeta.ar
      : roleMeta.en
    : entry.roleUsed;

  return {
    categoryLabel,
    categoryTone,
    title,
    details: detailParts.join(' · '),
    roleLabel,
    formattedTime,
    isHighPriority: !isLowPrioritySuccessfulActivity(entry),
  };
}

interface RecentActivityWidgetProps {
  locale: Locale;
  entries: AuditLogEntry[];
  loading: boolean;
  error: string | null;
  activitySearch: string;
  onActivitySearchChange: (val: string) => void;
  onClearActivitySearch: () => void;
  activityCategoryFilter: string;
  onActivityCategoryChange: (val: string) => void;
  activityCategoryOptions: SearchableOption[];
  hasActiveActivityFilters: boolean;
  onResetActivityFilters: () => void;
  onRefresh: () => void;
  onViewFullAuditLog: () => void;
  embedded?: boolean;
}

export const RecentActivityWidget: React.FC<RecentActivityWidgetProps> = ({
  locale,
  entries,
  loading,
  error,
  activitySearch,
  onActivitySearchChange,
  onClearActivitySearch,
  activityCategoryFilter,
  onActivityCategoryChange,
  activityCategoryOptions,
  hasActiveActivityFilters,
  onResetActivityFilters,
  onRefresh,
  onViewFullAuditLog,
  embedded = false,
}) => {
  const isAr = locale === 'ar-LY';
  const t = UI_TEXT[locale];
  const [filtersOpen, setFiltersOpen] = useState(false);

  const enrichedEntries = useMemo(
    () =>
      entries.map((entry) => ({
        entry,
        meta: formatActivityMeta(entry, isAr),
      })),
    [entries, isAr]
  );

  const showFilterRow = filtersOpen || hasActiveActivityFilters;

  return (
    <section
      className={
        embedded
          ? 'no-print'
          : 'no-print rounded-lg border border-slate-200 bg-white'
      }
    >
      <div className="border-b border-slate-200 px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {embedded ? (
            <p className="text-xs text-slate-500 truncate">
              {t.overview.recentActivitySubtitle}
            </p>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <Activity className="w-4 h-4 text-brand shrink-0" aria-hidden="true" />
              <h2 className="text-sm font-semibold text-slate-900 truncate">
                {t.overview.recentActivityTitle}
              </h2>
              <span aria-hidden="true" className="text-slate-300">
                ·
              </span>
              <span className="text-xs text-slate-500 truncate hidden sm:inline">
                {t.overview.recentActivitySubtitle}
              </span>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              aria-expanded={showFilterRow}
              onClick={() => setFiltersOpen((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                showFilterRow
                  ? 'border-emerald-700 bg-emerald-50 text-emerald-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Filter className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'تصفية' : 'Filter'}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>{isAr ? 'تحديث' : 'Refresh'}</span>
            </button>

            <button
              type="button"
              onClick={onViewFullAuditLog}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <span>{t.overview.viewFullAuditLog}</span>
              {isAr ? (
                <ArrowUpLeft className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              ) : (
                <ArrowUpRight className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {showFilterRow && (
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-center pt-1">
            <div className="relative sm:col-span-6">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-600 absolute top-2.5 start-3 pointer-events-none"
              />
              <input
                type="text"
                value={activitySearch}
                onChange={(e) => onActivitySearchChange(e.target.value)}
                placeholder={t.overview.activitySearchPlaceholder}
                aria-label={t.overview.activitySearchPlaceholder}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs text-slate-900 placeholder:text-slate-500"
              />
              {activitySearch && (
                <button
                  type="button"
                  onClick={onClearActivitySearch}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-2 end-2 text-slate-600 hover:text-slate-900"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="sm:col-span-4">
              <SearchableSelect
                value={activityCategoryFilter}
                onChange={onActivityCategoryChange}
                clearable
                placeholder={t.overview.allActivityCategories}
                searchPlaceholder={isAr ? 'بحث في الفئات...' : 'Search activity categories...'}
                ariaLabel={
                  isAr ? 'تصفية النشاط حسب الفئة' : 'Filter activity by category'
                }
                options={activityCategoryOptions}
              />
            </div>

            <div className="sm:col-span-2 flex sm:justify-end">
              {hasActiveActivityFilters && (
                <button
                  type="button"
                  onClick={onResetActivityFilters}
                  className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 w-full sm:w-auto"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{t.overview.resetActivityFilters}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {loading && entries.length === 0 ? (
        <div className="divide-y divide-slate-200">
          {[0, 1, 2, 3, 4].map((idx) => (
            <div key={idx} className="px-4 py-3 flex items-center justify-between gap-4">
              <div className="space-y-1.5 flex-1">
                <div className="h-3.5 w-56 rounded bg-slate-100" />
                <div className="h-3 w-80 max-w-full rounded bg-slate-100" />
              </div>
              <div className="h-3 w-24 rounded bg-slate-100 shrink-0" />
            </div>
          ))}
        </div>
      ) : error ? (
        <div className="p-6 flex flex-wrap items-center justify-between gap-3 text-xs text-red-800 bg-red-50/50">
          <span>{error}</span>
          <button
            type="button"
            onClick={onRefresh}
            className="rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-50 whitespace-nowrap"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      ) : entries.length === 0 ? (
        <div className="p-6 text-center space-y-2 text-xs text-slate-500">
          <div>
            {hasActiveActivityFilters
              ? t.overview.noFilteredRecentActivity
              : t.overview.noRecentActivity}
          </div>
          {hasActiveActivityFilters && (
            <button
              type="button"
              onClick={onResetActivityFilters}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t.overview.resetActivityFilters}</span>
            </button>
          )}
        </div>
      ) : (
        <ul className={`divide-y divide-slate-200 transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`}>
          {enrichedEntries.map(({ entry, meta }) => (
            <li
              key={entry.id}
              className="px-4 py-2.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 hover:bg-slate-50/70 transition-colors"
            >
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  {meta.isHighPriority && (
                    <ShieldAlert
                      className="w-3.5 h-3.5 text-amber-700 shrink-0"
                      aria-label={isAr ? 'إجراء ذو أولوية عالية' : 'High-priority entry'}
                    />
                  )}
                  <span className={`font-semibold ${meta.categoryTone}`}>
                    {meta.categoryLabel}
                  </span>
                  <span aria-hidden="true" className="text-slate-400">
                    ·
                  </span>
                  <span className="font-medium text-slate-900">{meta.title}</span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-600">
                  <span className="text-slate-700 font-medium">
                    {isAr ? entry.actorNameAr : entry.actorNameEn}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{meta.roleLabel}</span>
                  {meta.details && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {meta.details}
                      </span>
                    </>
                  )}
                </div>
              </div>

              <time
                dateTime={entry.createdAt}
                className="font-mono tabular-nums text-[11px] text-slate-500 whitespace-nowrap shrink-0 self-start sm:self-center"
              >
                {meta.formattedTime}
              </time>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
};
