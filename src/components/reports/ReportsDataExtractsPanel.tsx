import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarRange,
  CheckCircle2,
  Database,
  Download,
  FileDown,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  ROLE_LABELS,
} from '../../i18n/translations';
import {
  AuditLogEntry,
  RoleCode,
  StudentLifecycleState,
  StudentRegistryExtractItem,
} from '../../types/sis';
import { downloadCsv } from '../../utils/export';
import { formatDateEn, formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { exportOfficialDocumentsToA4Pdf } from '../../utils/officialPdfExport';
import { BrandMark } from '../ui/BrandMark';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

type ExtractDatasetMode = 'student_registry' | 'audit_logs';
type DatePresetKey = 'ALL' | '7D' | '30D' | 'YTD';

const AUDIT_CATEGORIES: Array<{
  value: string;
  labelAr: string;
  labelEn: string;
  requiresCompliance?: boolean;
}> = [
  { value: '', labelAr: 'كل الفئات', labelEn: 'All Categories' },
  { value: 'OFFICIAL_FORMS', labelAr: 'الوثائق والشهادات الرسمية', labelEn: 'Official Documents & Forms' },
  { value: 'GRADES', labelAr: 'الدرجات والمراجعة الموضوعية', labelEn: 'Grades & Objective Reviews' },
  { value: 'LIFECYCLE', labelAr: 'حالات القيد والتقدم الأكاديمي', labelEn: 'Student Lifecycle' },
  { value: 'THESIS', labelAr: 'الرسائل والمشرفون والمناقشات', labelEn: 'Theses & Defenses' },
  { value: 'ADMISSIONS', labelAr: 'القبول والتسجيل', labelEn: 'Admissions' },
  { value: 'FINANCE', labelAr: 'الحجوزات والرسوم المالية', labelEn: 'Finance & Holds' },
  { value: 'ATTENDANCE', labelAr: 'الحضور والغياب والأعذار', labelEn: 'Attendance & Excuses' },
  { value: 'REQUESTS', labelAr: 'الطلبات الإلكترونية', labelEn: 'Student Requests' },
  { value: 'CATALOG', labelAr: 'المقررات والتسجيل', labelEn: 'Courses & Enrollments' },
  { value: 'ARCHIVE', labelAr: 'أرشيف الخريجين', labelEn: 'Graduate Archive' },
  {
    value: 'ACADEMIC_TERMS',
    labelAr: 'الفصول والتقويم الجامعي',
    labelEn: 'Academic Terms',
    requiresCompliance: true,
  },
  {
    value: 'GOVERNANCE',
    labelAr: 'الحوكمة والأدوار والأمان',
    labelEn: 'Governance & Security',
    requiresCompliance: true,
  },
];

function toIsoDateLocal(d: Date): string {
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export const ReportsDataExtractsPanel: React.FC = () => {
  const { actor, locale, apiFetch, visualIdentity, publicData } = useAuth();
  const isAr = locale === 'ar-LY';

  const [dataset, setDataset] = useState<ExtractDatasetMode>('student_registry');
  const [dateFrom, setDateFrom] = useState<string>('');
  const [dateTo, setDateTo] = useState<string>('');
  const [searchQ, setSearchQ] = useState<string>('');

  // Student Registry Extract filters & data
  const [studentDateBasis, setStudentDateBasis] = useState<'activity' | 'enrollment'>('activity');
  const [studentStateFilter, setStudentStateFilter] = useState<string>('ALL');
  const [studentRows, setStudentRows] = useState<StudentRegistryExtractItem[]>([]);
  const [totalScopedStudents, setTotalScopedStudents] = useState<number>(0);
  const [studentsLoading, setStudentsLoading] = useState<boolean>(false);
  const [studentsError, setStudentsError] = useState<string>('');

  // Audit Log Extract filters & data
  const [auditCategory, setAuditCategory] = useState<string>('');
  const [auditRoleFilter, setAuditRoleFilter] = useState<string>('');
  const [auditRows, setAuditRows] = useState<AuditLogEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState<boolean>(false);
  const [auditError, setAuditError] = useState<string>('');

  // Export state
  const [exportFeedback, setExportFeedback] = useState<string>('');
  const [pdfBusy, setPdfBusy] = useState<boolean>(false);
  const [pdfRenderDataset, setPdfRenderDataset] = useState<ExtractDatasetMode | null>(null);
  const pdfSheetRef = useRef<HTMLDivElement | null>(null);

  const hasComplianceView = Boolean(
    actor?.effectivePermissions?.includes('AUDIT_COMPLIANCE_VIEW')
  );

  const invalidDateOrder = Boolean(dateFrom && dateTo && dateFrom > dateTo);

  const loadStudentExtract = useCallback(async () => {
    if (!actor || invalidDateOrder) return;
    setStudentsLoading(true);
    setStudentsError('');
    const params = new URLSearchParams();
    params.set('dateField', studentDateBasis);
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (studentStateFilter && studentStateFilter !== 'ALL') {
      params.set('state', studentStateFilter);
    }
    if (searchQ.trim()) params.set('q', searchQ.trim());

    const res = await apiFetch<{
      students: StudentRegistryExtractItem[];
      totalScoped: number;
    }>(`/api/v1/grad-studies/reports/student-registry-extract?${params.toString()}`);

    setStudentsLoading(false);
    if (!res.ok) {
      setStudentsError(
        res.errorMessage ||
          (isAr
            ? 'تعذر تحميل مستخلص سجل الطلبة.'
            : 'Failed to load student registry extract.')
      );
      return;
    }
    setStudentRows(res.data.students ?? []);
    setTotalScopedStudents(res.data.totalScoped ?? 0);
  }, [
    actor,
    apiFetch,
    dateFrom,
    dateTo,
    invalidDateOrder,
    isAr,
    searchQ,
    studentDateBasis,
    studentStateFilter,
  ]);

  const loadAuditExtract = useCallback(async () => {
    if (!actor || invalidDateOrder) return;
    setAuditLoading(true);
    setAuditError('');
    const params = new URLSearchParams();
    params.set('limit', '120');
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);
    if (auditCategory) params.set('category', auditCategory);
    if (auditRoleFilter) params.set('role', auditRoleFilter);
    if (searchQ.trim()) params.set('q', searchQ.trim());

    const res = await apiFetch<{ logs: AuditLogEntry[] }>(
      `/api/v1/grad-studies/audit-logs?${params.toString()}`
    );

    setAuditLoading(false);
    if (!res.ok) {
      setAuditError(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل مستخلص سجلات التدقيق.' : 'Failed to load audit logs extract.')
      );
      return;
    }
    setAuditRows(res.data.logs ?? []);
  }, [
    actor,
    apiFetch,
    auditCategory,
    auditRoleFilter,
    dateFrom,
    dateTo,
    invalidDateOrder,
    isAr,
    searchQ,
  ]);

  useEffect(() => {
    if (dataset === 'student_registry') {
      void loadStudentExtract();
    } else {
      void loadAuditExtract();
    }
  }, [dataset, loadAuditExtract, loadStudentExtract]);

  const activePreset: DatePresetKey | null = useMemo(() => {
    if (!dateFrom && !dateTo) return 'ALL';
    const today = new Date();
    const todayStr = toIsoDateLocal(today);
    if (dateTo !== todayStr) return null;

    const sevenAgo = new Date(today);
    sevenAgo.setDate(today.getDate() - 7);
    if (dateFrom === toIsoDateLocal(sevenAgo)) return '7D';

    const thirtyAgo = new Date(today);
    thirtyAgo.setDate(today.getDate() - 30);
    if (dateFrom === toIsoDateLocal(thirtyAgo)) return '30D';

    const yearStart = `${today.getFullYear()}-01-01`;
    if (dateFrom === yearStart) return 'YTD';

    return null;
  }, [dateFrom, dateTo]);

  const applyPreset = (preset: DatePresetKey) => {
    const today = new Date();
    const todayStr = toIsoDateLocal(today);
    if (preset === 'ALL') {
      setDateFrom('');
      setDateTo('');
      return;
    }
    if (preset === '7D') {
      const start = new Date(today);
      start.setDate(today.getDate() - 7);
      setDateFrom(toIsoDateLocal(start));
      setDateTo(todayStr);
      return;
    }
    if (preset === '30D') {
      const start = new Date(today);
      start.setDate(today.getDate() - 30);
      setDateFrom(toIsoDateLocal(start));
      setDateTo(todayStr);
      return;
    }
    setDateFrom(`${today.getFullYear()}-01-01`);
    setDateTo(todayStr);
  };

  const auditCategoryOptions = useMemo(
    () => AUDIT_CATEGORIES.filter((c) => !c.requiresCompliance || hasComplianceView),
    [hasComplianceView]
  );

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

  const hasFilters = Boolean(
    dateFrom ||
      dateTo ||
      searchQ.trim() ||
      (dataset === 'student_registry'
        ? studentStateFilter !== 'ALL' || studentDateBasis !== 'activity'
        : auditCategory || auditRoleFilter)
  );

  const resetFilters = () => {
    setDateFrom('');
    setDateTo('');
    setSearchQ('');
    setStudentStateFilter('ALL');
    setStudentDateBasis('activity');
    setAuditCategory('');
    setAuditRoleFilter('');
  };

  const buildExtractFileSuffix = () => {
    const fromPart = dateFrom || 'start';
    const toPart = dateTo || toIsoDateLocal(new Date());
    return `${fromPart}_to_${toPart}`;
  };

  const dateRangeLabel = useMemo(() => {
    if (!dateFrom && !dateTo) {
      return isAr ? 'كافة التواريخ' : 'All Dates';
    }
    if (dateFrom && dateTo) {
      return `${dateFrom} → ${dateTo}`;
    }
    if (dateFrom) {
      return isAr ? `من ${dateFrom}` : `From ${dateFrom}`;
    }
    return isAr ? `حتى ${dateTo}` : `Through ${dateTo}`;
  }, [dateFrom, dateTo, isAr]);

  const handleExportCsv = () => {
    setExportFeedback('');
    const suffix = buildExtractFileSuffix();

    if (dataset === 'student_registry') {
      if (studentRows.length === 0) return;
      const headers = [
        'Registration No',
        'National ID',
        'Full Name (AR)',
        'Full Name (EN)',
        'College (AR)',
        'College (EN)',
        'Department (AR)',
        'Department (EN)',
        'Program (AR)',
        'Program (EN)',
        'Degree Track',
        'Lifecycle State',
        'Cumulative GPA (%)',
        'Earned Credits',
        'Required Credits',
        'Academic Warnings',
        'Comprehensive Exam Passed',
        'Financial Hold',
        'Enrolled Term',
        'Enrollment Date',
        'Last Activity At',
      ];
      const rows = studentRows.map((s) => [
        s.registrationNo,
        s.nationalId,
        s.fullNameAr,
        s.fullNameEn,
        s.collegeNameAr,
        s.collegeNameEn,
        s.departmentNameAr,
        s.departmentNameEn,
        s.programNameAr,
        s.programNameEn,
        s.degreeTrack,
        s.currentState,
        typeof s.cumulativeGpa === 'number' ? s.cumulativeGpa.toFixed(2) : 'MASKED_FINANCIAL_HOLD',
        s.earnedCredits,
        s.requiredCredits,
        s.academicWarningsCount,
        s.comprehensiveExamPassed ? 'YES' : 'NO',
        s.financialHold ? 'HOLD' : 'CLEAR',
        s.enrolledTerm,
        s.enrolledDate,
        s.lastActivityAt,
      ]);
      const fileName = `student-registry-extract_${suffix}.csv`;
      downloadCsv(headers, rows, fileName, { englishDigits: true });
      setExportFeedback(
        isAr
          ? `تم تصدير مستخلص سجل الطلبة بصيغة CSV (${fileName} · ${formatNumberEn(studentRows.length)} سجل).`
          : `Student registry extract exported as CSV (${fileName} · ${formatNumberEn(studentRows.length)} record(s)).`
      );
      return;
    }

    if (auditRows.length === 0) return;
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
    const rows = auditRows.map((l) => [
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
    const fileName = `audit-logs-extract_${suffix}.csv`;
    downloadCsv(headers, rows, fileName, { englishDigits: true });
    setExportFeedback(
      isAr
        ? `تم تصدير مستخلص سجلات التدقيق بصيغة CSV (${fileName} · ${formatNumberEn(auditRows.length)} سجل).`
        : `Audit logs extract exported as CSV (${fileName} · ${formatNumberEn(auditRows.length)} record(s)).`
    );
  };

  const handleExportPdf = async () => {
    const activeCount = dataset === 'student_registry' ? studentRows.length : auditRows.length;
    if (activeCount === 0 || pdfBusy) return;
    setExportFeedback('');
    setPdfBusy(true);
    setPdfRenderDataset(dataset);

    try {
      await new Promise<void>((resolve) => {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => resolve());
        });
      });

      const sheetEl = pdfSheetRef.current;
      if (!sheetEl) {
        throw new Error('EXTRACT_PDF_SHEET_MISSING');
      }

      const suffix = buildExtractFileSuffix();
      const baseName =
        dataset === 'student_registry'
          ? `student-registry-extract_${suffix}.pdf`
          : `audit-logs-extract_${suffix}.pdf`;

      const result = await exportOfficialDocumentsToA4Pdf({
        elements: [sheetEl],
        fileName: baseName,
        title:
          dataset === 'student_registry'
            ? `Student Registry Extract (${dateRangeLabel})`
            : `Audit Logs Extract (${dateRangeLabel})`,
        subject:
          dataset === 'student_registry'
            ? 'Official Graduate Student Registry Extract'
            : 'Official Immutable Audit Trail Extract',
        author: visualIdentity.institutionNameEn,
        creator: `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`,
        includePageNumbers: true,
      });

      setExportFeedback(
        isAr
          ? `تم توليد وتنزيل مستخلص PDF الرسمي (${result.fileName} · ${formatNumberEn(result.pageCount)} صفحة).`
          : `Official PDF extract downloaded (${result.fileName} · ${formatNumberEn(result.pageCount)} page(s)).`
      );
    } catch {
      const msg = isAr
        ? 'تعذر إنشاء ملف PDF للمستخلص. يرجى إعادة المحاولة.'
        : 'Failed to export extract as PDF. Please retry.';
      if (dataset === 'student_registry') setStudentsError(msg);
      else setAuditError(msg);
    } finally {
      setPdfRenderDataset(null);
      setPdfBusy(false);
    }
  };

  const currentLoading = dataset === 'student_registry' ? studentsLoading : auditLoading;
  const currentError = dataset === 'student_registry' ? studentsError : auditError;
  const currentCount = dataset === 'student_registry' ? studentRows.length : auditRows.length;

  return (
    <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      {/* Section Header & Dataset Switcher */}
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Database className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? 'مستخلصات سجل الطلبة وسجلات التدقيق المحددة بالتاريخ'
                : 'Audit Logs & Student Registry Extracts'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isAr
              ? 'تصفية السجلات بنطاق زمني دقيق وتصدير مستخلصات رسمية بصيغة CSV أو PDF وفق نطاق الصلاحيات.'
              : 'Filter records by date range and export official scoped extracts as CSV or formatted A4 PDF.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <div
            role="tablist"
            aria-label={isAr ? 'نوع المستخلص' : 'Extract dataset'}
            className="inline-flex items-center rounded-lg bg-slate-100 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={dataset === 'student_registry'}
              onClick={() => {
                setExportFeedback('');
                setDataset('student_registry');
              }}
              className={`min-h-[36px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                dataset === 'student_registry'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'مستخلص سجل الطلبة' : 'Student Registry'}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={dataset === 'audit_logs'}
              onClick={() => {
                setExportFeedback('');
                setDataset('audit_logs');
              }}
              className={`min-h-[36px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                dataset === 'audit_logs'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'سجلات التدقيق' : 'Audit Logs'}</span>
            </button>
          </div>

          <button
            type="button"
            disabled={currentLoading}
            onClick={() =>
              dataset === 'student_registry' ? void loadStudentExtract() : void loadAuditExtract()
            }
            className="min-h-[38px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${currentLoading ? 'animate-spin' : ''}`} />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Filter Toolbar: Date Range, Presets, Dataset Filters & Export Actions */}
      <div className="px-5 py-3.5 bg-slate-50/75 border-b border-slate-200 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
          <div className="md:col-span-4">
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'البحث النصي' : 'Search Query'}
            </label>
            <div className="relative">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              />
              <input
                type="text"
                value={searchQ}
                onChange={(e) => setSearchQ(e.target.value)}
                placeholder={
                  dataset === 'student_registry'
                    ? isAr
                      ? 'رقم القيد، الاسم، البرنامج، الرقم الوطني...'
                      : 'Reg. no, name, national ID, program...'
                    : isAr
                      ? 'الإجراء، المنفذ، الكيان، رقم القرار...'
                      : 'Action, actor, entity, decree ref...'
                }
                aria-label={isAr ? 'البحث في المستخلص' : 'Search extract'}
                className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white ps-8 pe-8 py-1.5 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
              {searchQ && (
                <button
                  type="button"
                  onClick={() => setSearchQ('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'من تاريخ' : 'From Date'}
            </label>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              aria-label={isAr ? 'من تاريخ' : 'From Date'}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-800"
            />
          </div>

          <div className="md:col-span-2">
            <label className="block text-[11px] font-medium text-slate-700 mb-1">
              {isAr ? 'إلى تاريخ' : 'To Date'}
            </label>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              aria-label={isAr ? 'إلى تاريخ' : 'To Date'}
              className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono tabular-nums text-slate-800"
            />
          </div>

          {dataset === 'student_registry' ? (
            <>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع التاريخ' : 'Date Basis'}
                </label>
                <select
                  value={studentDateBasis}
                  onChange={(e) =>
                    setStudentDateBasis(e.target.value as 'activity' | 'enrollment')
                  }
                  aria-label={isAr ? 'مرجع التاريخ' : 'Date Basis'}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="activity">
                    {isAr ? 'آخر نشاط / تحديث' : 'Last Activity'}
                  </option>
                  <option value="enrollment">
                    {isAr ? 'تاريخ القيد / الالتحاق' : 'Enrollment Date'}
                  </option>
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الحالة الأكاديمية' : 'Lifecycle State'}
                </label>
                <select
                  value={studentStateFilter}
                  onChange={(e) => setStudentStateFilter(e.target.value)}
                  aria-label={isAr ? 'الحالة الأكاديمية' : 'Lifecycle State'}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  <option value="ALL">{isAr ? 'كل الحالات' : 'All States'}</option>
                  {Object.values(StudentLifecycleState).map((st) => (
                    <option key={st} value={st}>
                      {isAr ? LIFECYCLE_LABELS[st]?.ar || st : LIFECYCLE_LABELS[st]?.en || st}
                    </option>
                  ))}
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'فئة النشاط' : 'Activity Category'}
                </label>
                <select
                  value={auditCategory}
                  onChange={(e) => setAuditCategory(e.target.value)}
                  aria-label={isAr ? 'فئة النشاط' : 'Activity Category'}
                  className="w-full min-h-[38px] rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-800"
                >
                  {auditCategoryOptions.map((cat) => (
                    <option key={cat.value} value={cat.value}>
                      {isAr ? cat.labelAr : cat.labelEn}
                    </option>
                  ))}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الدور المستخدم' : 'Actor Role'}
                </label>
                <SearchableSelect
                  value={auditRoleFilter}
                  onChange={setAuditRoleFilter}
                  options={roleFilterOptions}
                  clearable
                  size="sm"
                  ariaLabel={isAr ? 'تصفية حسب الدور' : 'Filter by role'}
                  placeholder={isAr ? 'كل الأدوار' : 'All Roles'}
                  searchPlaceholder={isAr ? 'ابحث باسم الدور...' : 'Search role...'}
                />
              </div>
            </>
          )}
        </div>

        {/* Quick Date Presets & Direct Export Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <CalendarRange className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'نطاق سريع:' : 'Quick Range:'}</span>
            </span>
            <div className="inline-flex items-center rounded-md border border-slate-200 bg-white p-0.5">
              {(
                [
                  { id: 'ALL', ar: 'الكل', en: 'All' },
                  { id: '7D', ar: '7 أيام', en: '7D' },
                  { id: '30D', ar: '30 يوماً', en: '30D' },
                  { id: 'YTD', ar: 'هذا العام', en: 'YTD' },
                ] as Array<{ id: DatePresetKey; ar: string; en: string }>
              ).map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => applyPreset(preset.id)}
                  className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 ${
                    activePreset === preset.id
                      ? 'bg-emerald-800 text-white'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                  }`}
                >
                  {isAr ? preset.ar : preset.en}
                </button>
              ))}
            </div>

            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-3 h-3" />
                <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
              </button>
            )}

            <span className="text-[11px] text-slate-500 font-mono tabular-nums">
              {formatNumberEn(currentCount)}{' '}
              {dataset === 'student_registry' && totalScopedStudents > currentCount
                ? `/ ${formatNumberEn(totalScopedStudents)} `
                : ''}
              {isAr ? 'سجل' : 'records'} · {dateRangeLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={currentCount === 0 || currentLoading || invalidDateOrder}
              onClick={handleExportCsv}
              className="min-h-[38px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
            </button>
            <button
              type="button"
              disabled={currentCount === 0 || currentLoading || pdfBusy || invalidDateOrder}
              onClick={() => void handleExportPdf()}
              className="min-h-[38px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-45 whitespace-nowrap shrink-0"
            >
              {pdfBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {pdfBusy
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                    ? 'تصدير PDF'
                    : 'Export PDF'}
              </span>
            </button>
          </div>
        </div>

        {invalidDateOrder && (
          <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
            {isAr
              ? 'تاريخ البداية ("من تاريخ") يجب أن يسبق أو يساوي تاريخ النهاية ("إلى تاريخ").'
              : 'Start date ("From Date") must be on or before end date ("To Date").'}
          </div>
        )}

        {exportFeedback && (
          <div className="rounded-md border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-medium text-emerald-900 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{exportFeedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setExportFeedback('')}
              aria-label={isAr ? 'إغلاق' : 'Dismiss'}
              className="rounded p-0.5 text-emerald-800 hover:bg-emerald-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Extract Preview Table */}
      {currentLoading ? (
        <div className="p-5 space-y-2.5">
          {[0, 1, 2, 3].map((idx) => (
            <div key={idx} className="h-9 rounded bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : currentError ? (
        <div className="p-5 flex items-center justify-between gap-3 text-xs text-red-800 bg-red-50/40">
          <span>{currentError}</span>
          <button
            type="button"
            onClick={() =>
              dataset === 'student_registry' ? void loadStudentExtract() : void loadAuditExtract()
            }
            className="rounded border border-red-300 bg-white px-3 py-1.5 font-medium whitespace-nowrap"
          >
            {isAr ? 'إعادة المحاولة' : 'Retry'}
          </button>
        </div>
      ) : currentCount === 0 ? (
        <div className="p-8 text-center space-y-2.5 text-xs text-slate-500">
          <p>
            {dataset === 'student_registry'
              ? isAr
                ? 'لا توجد سجلات طلبة مطابقة لنطاق التاريخ أو عوامل التصفية المحددة.'
                : 'No student registry records match the selected date range or filters.'
              : isAr
                ? 'لا توجد سجلات تدقيق مطابقة لنطاق التاريخ أو عوامل التصفية المحددة.'
                : 'No audit log records match the selected date range or filters.'}
          </p>
          {hasFilters && (
            <button
              type="button"
              onClick={resetFilters}
              className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{isAr ? 'إعادة ضبط التصفية' : 'Reset Filters'}</span>
            </button>
          )}
        </div>
      ) : dataset === 'student_registry' ? (
        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-xs text-start border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th scope="col" className="py-2.5 px-4 text-start font-medium whitespace-nowrap">
                  {isAr ? 'رقم القيد' : 'Reg. No'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium">
                  {isAr ? 'الطالب / الرقم الوطني' : 'Student / National ID'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium">
                  {isAr ? 'البرنامج والكلية' : 'Program & College'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium whitespace-nowrap">
                  {isAr ? 'الحالة اللائحية' : 'Lifecycle State'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-end font-medium whitespace-nowrap">
                  {isAr ? 'المعدل / الوحدات' : 'GPA / Credits'}
                </th>
                <th scope="col" className="py-2.5 px-4 text-end font-medium whitespace-nowrap">
                  {studentDateBasis === 'enrollment'
                    ? isAr
                      ? 'تاريخ القيد'
                      : 'Enrollment Date'
                    : isAr
                      ? 'آخر نشاط'
                      : 'Last Activity'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {studentRows.map((s) => (
                <tr key={s.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                    {s.registrationNo}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">
                      {isAr ? s.fullNameAr : s.fullNameEn}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500">
                      {s.nationalId}
                      {s.financialHold ? (isAr ? ' · حجز مالي' : ' · Financial Hold') : ''}
                    </div>
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="text-slate-800 font-medium">
                      {isAr ? s.programNameAr : s.programNameEn}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {isAr ? s.collegeNameAr : s.collegeNameEn} ·{' '}
                      {isAr ? s.departmentNameAr : s.departmentNameEn}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 whitespace-nowrap">
                    <div className="font-medium text-slate-800">
                      {isAr
                        ? LIFECYCLE_LABELS[s.currentState as StudentLifecycleState]?.ar ||
                          s.currentState
                        : LIFECYCLE_LABELS[s.currentState as StudentLifecycleState]?.en ||
                          s.currentState}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {isAr
                        ? DEGREE_TRACK_LABELS[s.degreeTrack as keyof typeof DEGREE_TRACK_LABELS]?.ar ||
                          s.degreeTrack
                        : DEGREE_TRACK_LABELS[s.degreeTrack as keyof typeof DEGREE_TRACK_LABELS]?.en ||
                          s.degreeTrack}
                    </div>
                  </td>
                  <td className="py-2.5 px-3 text-end font-mono tabular-nums whitespace-nowrap">
                    <div className="font-semibold text-slate-900">
                      {typeof s.cumulativeGpa === 'number' ? (
                        <span dir="ltr" className="inline-block font-mono tabular-nums">
                          {`${s.cumulativeGpa.toFixed(2)}%`}
                        </span>
                      ) : isAr ? (
                        'محجوب'
                      ) : (
                        'Masked'
                      )}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {formatNumberEn(s.earnedCredits)} / {formatNumberEn(s.requiredCredits)}{' '}
                      {isAr ? 'وحدة' : 'cr'}
                    </div>
                  </td>
                  <td className="py-2.5 px-4 text-end font-mono tabular-nums whitespace-nowrap">
                    <div className="text-slate-800">
                      {studentDateBasis === 'enrollment'
                        ? s.enrolledDate
                        : formatDateEn(s.lastActivityAt, isAr)}
                    </div>
                    <div className="text-[10px] text-slate-500">{s.enrolledTerm}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="overflow-x-auto max-h-[420px]">
          <table className="w-full text-xs text-start border-collapse">
            <thead className="sticky top-0 z-10 bg-slate-50 border-b border-slate-200 text-slate-600">
              <tr>
                <th scope="col" className="py-2.5 px-4 text-start font-medium whitespace-nowrap">
                  {isAr ? 'الطابع الزمني' : 'Timestamp'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium">
                  {isAr ? 'المنفذ والدور' : 'Actor & Role'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium whitespace-nowrap">
                  {isAr ? 'الإجراء' : 'Action'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start font-medium">
                  {isAr ? 'الكيان' : 'Entity'}
                </th>
                <th scope="col" className="py-2.5 px-4 text-start font-medium whitespace-nowrap">
                  {isAr ? 'المرجع / القرار' : 'Decree Ref'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {auditRows.map((log) => (
                <tr key={log.id} className="hover:bg-slate-50/70">
                  <td className="py-2.5 px-4 font-mono tabular-nums text-[11px] text-slate-600 whitespace-nowrap">
                    {formatDateTimeEn(log.createdAt, isAr)}
                  </td>
                  <td className="py-2.5 px-3">
                    <div className="font-medium text-slate-900">
                      {isAr ? log.actorNameAr : log.actorNameEn}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500">{log.roleUsed}</div>
                  </td>
                  <td className="py-2.5 px-3 font-mono font-medium text-slate-900 whitespace-nowrap">
                    {log.action}
                  </td>
                  <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600">
                    {log.entityType} · {log.entityId.slice(0, 14)}
                  </td>
                  <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                    {log.decreeRef || '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Off-Screen A4 Sheet for Direct PDF Export of Student Registry or Audit Logs Extract */}
      {pdfRenderDataset && (
        <div
          className="no-print fixed inset-0 -z-50 overflow-hidden pointer-events-none"
          aria-hidden="true"
        >
          <div className="fixed -left-[9999px] top-0">
            <div
              ref={pdfSheetRef}
              dir={isAr ? 'rtl' : 'ltr'}
              className="w-[794px] bg-white p-8 text-slate-900 space-y-5"
            >
              {/* Institutional Letterhead */}
              <div className="flex items-center justify-between border-b-2 border-slate-900 pb-4">
                <div className="space-y-1 text-xs">
                  <p className="font-bold text-sm">
                    {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
                  </p>
                  <p className="font-bold" style={{ color: visualIdentity.primaryColor }}>
                    {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn} —{' '}
                    {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                  </p>
                  <p className="text-[11px] text-slate-600">
                    {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
                  </p>
                </div>

                <div className="flex flex-col items-center">
                  <BrandMark identity={visualIdentity} size={52} doubleSealRing />
                  <span className="text-[10px] font-mono text-slate-600 mt-1">
                    {visualIdentity.sealMonogram}
                  </span>
                </div>
              </div>

              {/* Extract Title & Active Filter Summary */}
              <div className="space-y-2">
                <div className="text-center">
                  <h2 className="text-base font-bold text-slate-900">
                    {pdfRenderDataset === 'student_registry'
                      ? isAr
                        ? 'مستخلص رسمي من سجل طلبة الدراسات العليا'
                        : 'Official Graduate Student Registry Extract'
                      : isAr
                        ? 'مستخلص رسمي من سجل التدقيق والمراقبة النظامية'
                        : 'Official Immutable Audit Trail Extract'}
                  </h2>
                </div>

                <div className="grid grid-cols-3 gap-3 border border-slate-300 bg-slate-50 p-3 text-[11px]">
                  <div>
                    <span className="text-slate-500">
                      {isAr ? 'النطاق الزمني: ' : 'Date Range: '}
                    </span>
                    <strong className="font-mono tabular-nums">{dateRangeLabel}</strong>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {isAr ? 'عدد السجلات: ' : 'Total Records: '}
                    </span>
                    <strong className="font-mono tabular-nums">
                      {formatNumberEn(
                        pdfRenderDataset === 'student_registry'
                          ? studentRows.length
                          : auditRows.length
                      )}
                    </strong>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {isAr ? 'تاريخ التوليد: ' : 'Generated: '}
                    </span>
                    <strong className="font-mono tabular-nums">
                      {new Date().toISOString().slice(0, 16).replace('T', ' ')}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Tabular Extract Content */}
              {pdfRenderDataset === 'student_registry' ? (
                <table className="w-full border border-slate-400 border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'رقم القيد' : 'Reg. No'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'الاسم الكامل' : 'Full Name'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'البرنامج والقسم' : 'Program & Dept'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'الحالة' : 'State'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-center">
                        {isAr ? 'المعدل' : 'GPA'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-center">
                        {isAr ? 'الوحدات' : 'Credits'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-center">
                        {isAr ? 'التاريخ' : 'Date'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {studentRows.map((s) => (
                      <tr key={s.id}>
                        <td className="border border-slate-400 p-1.5 font-mono font-semibold">
                          {s.registrationNo}
                        </td>
                        <td className="border border-slate-400 p-1.5">
                          <div>{isAr ? s.fullNameAr : s.fullNameEn}</div>
                          <div className="font-mono text-[9px] text-slate-600">{s.nationalId}</div>
                        </td>
                        <td className="border border-slate-400 p-1.5">
                          <div>{isAr ? s.programNameAr : s.programNameEn}</div>
                          <div className="text-[9px] text-slate-600">
                            {isAr ? s.departmentNameAr : s.departmentNameEn}
                          </div>
                        </td>
                        <td className="border border-slate-400 p-1.5">
                          {isAr
                            ? LIFECYCLE_LABELS[s.currentState as StudentLifecycleState]?.ar ||
                              s.currentState
                            : LIFECYCLE_LABELS[s.currentState as StudentLifecycleState]?.en ||
                              s.currentState}
                        </td>
                        <td className="border border-slate-400 p-1.5 text-center whitespace-nowrap">
                          {typeof s.cumulativeGpa === 'number' ? (
                            <span dir="ltr" className="inline-block font-mono tabular-nums">
                              {`${s.cumulativeGpa.toFixed(2)}%`}
                            </span>
                          ) : isAr ? (
                            'محجوب'
                          ) : (
                            'Masked'
                          )}
                        </td>
                        <td className="border border-slate-400 p-1.5 text-center font-mono">
                          {s.earnedCredits}/{s.requiredCredits}
                        </td>
                        <td className="border border-slate-400 p-1.5 text-center font-mono">
                          {studentDateBasis === 'enrollment'
                            ? s.enrolledDate
                            : s.lastActivityAt.slice(0, 10)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <table className="w-full border border-slate-400 border-collapse text-[10px]">
                  <thead>
                    <tr className="bg-slate-100">
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'التاريخ والوقت' : 'Timestamp'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'المنفذ والدور' : 'Actor & Role'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'الإجراء' : 'Action'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'الكيان' : 'Entity'}
                      </th>
                      <th className="border border-slate-400 p-1.5 text-start">
                        {isAr ? 'المرجع' : 'Decree Ref'}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {auditRows.map((log) => (
                      <tr key={log.id}>
                        <td className="border border-slate-400 p-1.5 font-mono whitespace-nowrap">
                          {log.createdAt.slice(0, 19).replace('T', ' ')}
                        </td>
                        <td className="border border-slate-400 p-1.5">
                          <div>{isAr ? log.actorNameAr : log.actorNameEn}</div>
                          <div className="font-mono text-[9px] text-slate-600">{log.roleUsed}</div>
                        </td>
                        <td className="border border-slate-400 p-1.5 font-mono font-semibold">
                          {log.action}
                        </td>
                        <td className="border border-slate-400 p-1.5 font-mono">
                          {log.entityType} · {log.entityId.slice(0, 14)}
                        </td>
                        <td className="border border-slate-400 p-1.5 font-mono">
                          {log.decreeRef || '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}

              <div className="pt-3 border-t border-slate-300 flex items-center justify-between text-[9px] font-mono text-slate-500">
                <span>
                  {isAr ? 'مصدر عبر نظام الدراسات العليا' : 'Generated by Graduate Studies SIS'} ·{' '}
                  {actor?.email}
                </span>
                <span>{dateRangeLabel}</span>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
