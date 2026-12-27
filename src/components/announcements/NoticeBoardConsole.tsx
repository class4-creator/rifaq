import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Megaphone,
  Pencil,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { ROLE_LABELS } from '../../i18n/translations';
import {
  type AnnouncementAudience,
  type AnnouncementCategory,
  type AnnouncementItem,
  type AnnouncementManageScopeOption,
  type AnnouncementPriority,
  type AnnouncementsBoardResponse,
  type AnnouncementScopeLevel,
  RoleCode,
} from '../../types/sis';
import { formatNumberEn, toEnglishDigits } from '../../utils/numbers';

interface NoticeBoardConsoleProps {
  onDataChanged?: () => void;
}

const CATEGORY_LABELS: Record<AnnouncementCategory, { ar: string; en: string }> = {
  GENERAL: { ar: 'تعميم عام', en: 'General' },
  DECREE: { ar: 'لائحة / قرار 501', en: 'Decree / Policy' },
  EXAMS: { ar: 'الامتحانات', en: 'Examinations' },
  THESIS_DEFENSE: { ar: 'المناقشات والأطروحات', en: 'Thesis & Defense' },
  DEADLINE: { ar: 'مواعيد نهائية', en: 'Deadlines' },
  ADMISSIONS: { ar: 'القبول والتسجيل', en: 'Admissions' },
};

const PRIORITY_LABELS: Record<AnnouncementPriority, { ar: string; en: string }> = {
  URGENT: { ar: 'عاجل', en: 'Urgent' },
  IMPORTANT: { ar: 'مهم', en: 'Important' },
  NORMAL: { ar: 'اعتيادي', en: 'Standard' },
};

const AUDIENCE_LABELS: Record<AnnouncementAudience, { ar: string; en: string }> = {
  ALL: { ar: 'كافة المنتسبين', en: 'All Members' },
  STUDENTS: { ar: 'طلبة الدراسات العليا', en: 'Graduate Students' },
  FACULTY: { ar: 'أعضاء هيئة التدريس', en: 'Faculty & Supervisors' },
  DEPARTMENT_STAFF: { ar: 'الكادر الإداري والأقسام', en: 'Department & Admin Staff' },
};

const SCOPE_LABELS: Record<AnnouncementScopeLevel, { ar: string; en: string }> = {
  UNIVERSITY: { ar: 'الجامعة', en: 'University' },
  COLLEGE: { ar: 'الكلية', en: 'College' },
  DEPARTMENT: { ar: 'القسم العلمي', en: 'Department' },
};

function scopeOptionKey(opt: {
  scopeLevel: AnnouncementScopeLevel;
  collegeId: string | null;
  departmentId: string | null;
}): string {
  return `${opt.scopeLevel}::${opt.collegeId ?? ''}::${opt.departmentId ?? ''}`;
}

function formatDateDisplay(iso: string | null | undefined, locale: 'ar-LY' | 'en-US'): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return toEnglishDigits(iso);
  const formatted = d.toLocaleDateString(locale === 'ar-LY' ? 'ar-LY' : 'en-GB', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
  return toEnglishDigits(formatted);
}

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toISOString().slice(0, 10);
}

export const NoticeBoardConsole: React.FC<NoticeBoardConsoleProps> = ({ onDataChanged }) => {
  const { apiFetch, locale } = useAuth();
  const isAr = locale === 'ar-LY';

  const [board, setBoard] = useState<AnnouncementsBoardResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [statusMsg, setStatusMsg] = useState<string>('');

  // Filters
  const [search, setSearch] = useState<string>('');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [scopeFilter, setScopeFilter] = useState<string>('');
  const [unreadOnly, setUnreadOnly] = useState<boolean>(false);
  const [showArchived, setShowArchived] = useState<boolean>(false);

  // Composer / Edit state
  const [composerOpen, setComposerOpen] = useState<boolean>(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [selectedScopeKey, setSelectedScopeKey] = useState<string>('');
  const [category, setCategory] = useState<AnnouncementCategory>('GENERAL');
  const [priority, setPriority] = useState<AnnouncementPriority>('NORMAL');
  const [targetAudience, setTargetAudience] = useState<AnnouncementAudience>('ALL');
  const [decreeRef, setDecreeRef] = useState<string>('');
  const [expiresDate, setExpiresDate] = useState<string>('');
  const [isPinned, setIsPinned] = useState<boolean>(false);
  const [titleAr, setTitleAr] = useState<string>('');
  const [titleEn, setTitleEn] = useState<string>('');
  const [bodyAr, setBodyAr] = useState<string>('');
  const [bodyEn, setBodyEn] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  // Per-item action states
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const fetchBoard = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    const params = new URLSearchParams();
    if (categoryFilter) params.set('category', categoryFilter);
    if (scopeFilter) params.set('scopeLevel', scopeFilter);
    if (search.trim()) params.set('search', search.trim());
    if (unreadOnly) params.set('unreadOnly', 'true');
    if (showArchived) params.set('includeArchived', 'true');

    const qs = params.toString();
    const res = await apiFetch<AnnouncementsBoardResponse>(
      `/api/v1/grad-studies/announcements${qs ? `?${qs}` : ''}`
    );
    if (!res.ok) {
      setErrorMsg(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل لوحة الإعلانات.' : 'Failed to load notice board.')
      );
      setLoading(false);
      return;
    }
    setBoard(res.data);
    setLoading(false);
  }, [apiFetch, categoryFilter, isAr, scopeFilter, search, showArchived, unreadOnly]);

  useEffect(() => {
    void fetchBoard();
  }, [fetchBoard]);

  const scopeOptionMap = useMemo(() => {
    const map = new Map<string, AnnouncementManageScopeOption>();
    for (const opt of board?.scopeOptions ?? []) {
      map.set(scopeOptionKey(opt), opt);
    }
    return map;
  }, [board?.scopeOptions]);

  const openCreateComposer = () => {
    const firstOpt = board?.scopeOptions?.[0];
    setEditingId(null);
    setSelectedScopeKey(firstOpt ? scopeOptionKey(firstOpt) : '');
    setCategory('GENERAL');
    setPriority('NORMAL');
    setTargetAudience('ALL');
    setDecreeRef('');
    setExpiresDate('');
    setIsPinned(false);
    setTitleAr('');
    setTitleEn('');
    setBodyAr('');
    setBodyEn('');
    setErrorMsg('');
    setStatusMsg('');
    setComposerOpen(true);
  };

  const openEditComposer = (item: AnnouncementItem) => {
    setEditingId(item.id);
    setSelectedScopeKey(
      scopeOptionKey({
        scopeLevel: item.scopeLevel,
        collegeId: item.targetCollegeId,
        departmentId: item.targetDepartmentId,
      })
    );
    setCategory(item.category);
    setPriority(item.priority);
    setTargetAudience(item.targetAudience);
    setDecreeRef(item.decreeRef ?? '');
    setExpiresDate(toDateInputValue(item.expiresAt));
    setIsPinned(item.isPinned);
    setTitleAr(item.titleAr);
    setTitleEn(item.titleEn);
    setBodyAr(item.bodyAr);
    setBodyEn(item.bodyEn);
    setErrorMsg('');
    setStatusMsg('');
    setComposerOpen(true);
  };

  const handleSaveAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!titleAr.trim() || !bodyAr.trim()) {
      setErrorMsg(
        isAr
          ? 'يرجى إدخال العنوان والنص العربي للإعلان.'
          : 'Please enter the Arabic title and body.'
      );
      return;
    }
    const chosenScope = scopeOptionMap.get(selectedScopeKey) ?? board?.scopeOptions?.[0];
    if (!chosenScope) {
      setErrorMsg(
        isAr
          ? 'لا يوجد نطاق إداري متاح للنشر.'
          : 'No publishing scope is available for your role.'
      );
      return;
    }

    setSaving(true);
    setErrorMsg('');
    setStatusMsg('');

    const payload = {
      titleAr: titleAr.trim(),
      titleEn: titleEn.trim() || titleAr.trim(),
      bodyAr: bodyAr.trim(),
      bodyEn: bodyEn.trim() || bodyAr.trim(),
      category,
      priority,
      scopeLevel: chosenScope.scopeLevel,
      targetCollegeId: chosenScope.collegeId,
      targetDepartmentId: chosenScope.departmentId,
      targetAudience,
      decreeRef: decreeRef.trim() || null,
      expiresAt: expiresDate ? `${expiresDate}T23:59:59.000Z` : null,
      isPinned,
    };

    const res = editingId
      ? await apiFetch<{ announcement: AnnouncementItem }>(
          `/api/v1/grad-studies/announcements/${editingId}`,
          { method: 'PATCH', body: JSON.stringify(payload) }
        )
      : await apiFetch<{ announcement: AnnouncementItem }>(
          '/api/v1/grad-studies/announcements',
          { method: 'POST', body: JSON.stringify(payload) }
        );

    setSaving(false);
    if (!res.ok) {
      setErrorMsg(
        res.errorMessage ||
          (isAr ? 'تعذر حفظ الإعلان.' : 'Failed to save announcement.')
      );
      return;
    }

    setComposerOpen(false);
    setEditingId(null);
    setStatusMsg(
      editingId
        ? isAr
          ? 'تم تحديث الإعلان وحفظه في السجل.'
          : 'Announcement updated.'
        : isAr
          ? 'تم نشر الإعلان في لوحة الإعلانات.'
          : 'Announcement published to the Notice Board.'
    );
    await fetchBoard();
    onDataChanged?.();
  };

  const handleAcknowledge = async (id: string) => {
    setBusyId(id);
    setErrorMsg('');
    const res = await apiFetch<{
      announcementId: string;
      isAcknowledged: boolean;
      acknowledgementsCount: number;
    }>(`/api/v1/grad-studies/announcements/${id}/acknowledge`, { method: 'POST' });
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(
        res.errorMessage ||
          (isAr ? 'تعذر تسجيل تأكيد الاطلاع.' : 'Failed to acknowledge announcement.')
      );
      return;
    }
    await fetchBoard();
    onDataChanged?.();
  };

  const handleQuickPatch = async (
    id: string,
    patch: { isPinned?: boolean; isArchived?: boolean },
    successAr: string,
    successEn: string
  ) => {
    setBusyId(id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await apiFetch<{ announcement: AnnouncementItem }>(
      `/api/v1/grad-studies/announcements/${id}`,
      { method: 'PATCH', body: JSON.stringify(patch) }
    );
    setBusyId(null);
    if (!res.ok) {
      setErrorMsg(
        res.errorMessage || (isAr ? 'تعذر تحديث الإعلان.' : 'Failed to update announcement.')
      );
      return;
    }
    setStatusMsg(isAr ? successAr : successEn);
    await fetchBoard();
    onDataChanged?.();
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setErrorMsg('');
    setStatusMsg('');
    const res = await apiFetch<{ deleted: boolean }>(
      `/api/v1/grad-studies/announcements/${id}`,
      { method: 'DELETE' }
    );
    setBusyId(null);
    setConfirmDeleteId(null);
    if (!res.ok) {
      setErrorMsg(
        res.errorMessage || (isAr ? 'تعذر حذف الإعلان.' : 'Failed to delete announcement.')
      );
      return;
    }
    setStatusMsg(isAr ? 'تم حذف الإعلان نهائياً.' : 'Announcement deleted.');
    await fetchBoard();
    onDataChanged?.();
  };

  const renderScopeDescription = (item: AnnouncementItem): string => {
    if (item.scopeLevel === 'UNIVERSITY') {
      return isAr ? 'على مستوى الجامعة' : 'University-Wide';
    }
    if (item.scopeLevel === 'COLLEGE') {
      const colName = isAr ? item.targetCollegeNameAr : item.targetCollegeNameEn;
      return isAr ? `الكلية: ${colName ?? ''}` : `College: ${colName ?? ''}`;
    }
    const deptName = isAr ? item.targetDepartmentNameAr : item.targetDepartmentNameEn;
    return isAr ? `القسم: ${deptName ?? ''}` : `Department: ${deptName ?? ''}`;
  };

  const kpis = board?.kpis;
  const items = board?.announcements ?? [];

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-brand shrink-0" aria-hidden="true" />
            <h1 className="text-xl font-semibold text-slate-900">
              {isAr ? 'لوحة الإعلانات والتعميمات الأكاديمية' : 'Academic Notice & Announcements Board'}
            </h1>
          </div>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'إدارة ونشر التعميمات الرسمية ومواعيد الامتحانات ولجان المناقشة على مستوى الجامعة والكلية والقسم العلمي مع تأكيد الاطلاع.'
              : 'Official university circulars, college deadlines, and department thesis & exam notices with scoped visibility and read acknowledgements.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void fetchBoard()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            <span>{isAr ? 'تحديث' : 'Refresh'}</span>
          </button>
          {board?.canPublish && (
            <button
              type="button"
              onClick={openCreateComposer}
              className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'إصدار إعلان جديد' : 'Publish Notice'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Feedback banners */}
      {errorMsg && (
        <div
          role="alert"
          className="rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-900 flex items-center justify-between gap-3"
        >
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="text-red-700 hover:text-red-900 shrink-0"
            aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss error'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusMsg && (
        <div
          role="status"
          className="rounded-lg border border-emerald-300 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3"
        >
          <span className="inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span>{statusMsg}</span>
          </span>
          <button
            type="button"
            onClick={() => setStatusMsg('')}
            className="text-emerald-700 hover:text-emerald-900 shrink-0"
            aria-label={isAr ? 'إغلاق الرسالة' : 'Dismiss message'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Single-elevation 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 rounded-lg border border-slate-200 bg-white divide-y sm:divide-y-0 sm:divide-x rtl:sm:divide-x-reverse divide-slate-200">
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'الإعلانات السارية' : 'Active Notices'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis?.activeCount ?? 0)}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'عاجل ومهم' : 'Urgent & Important'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-amber-700">
            {formatNumberEn(kpis?.urgentImportantCount ?? 0)}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'تعميمات مثبتة' : 'Pinned Circulars'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {formatNumberEn(kpis?.pinnedCount ?? 0)}
          </p>
        </div>
        <div className="px-4 py-3.5">
          <p className="text-xs font-medium text-slate-500">
            {isAr ? 'بانتظار تأكيد الاطلاع' : 'Unread / Unacknowledged'}
          </p>
          <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-emerald-700">
            {formatNumberEn(kpis?.unreadCount ?? 0)}
          </p>
        </div>
      </div>

      {/* Collapsible Publish / Edit Form */}
      {composerOpen && board?.canPublish && (
        <section className="rounded-lg border border-slate-300 bg-white p-5 space-y-4">
          <div className="flex items-center justify-between gap-3 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {editingId
                  ? isAr
                    ? 'تعديل الإعلان'
                    : 'Edit Announcement'
                  : isAr
                    ? 'إصدار إعلان / تعميم جديد'
                    : 'Publish New Announcement'}
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isAr
                  ? 'يخضع النشر لحدود النطاق الإداري المخصص لدورك في المنظومة.'
                  : 'Publishing scope is strictly bounded by your active administrative jurisdiction.'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setComposerOpen(false);
                setEditingId(null);
              }}
              className="rounded-md border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-700"
              aria-label={isAr ? 'إغلاق النموذج' : 'Close form'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <form onSubmit={(e) => void handleSaveAnnouncement(e)} className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label htmlFor="notice-scope-select" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'النطاق الإداري' : 'Target Scope'}
                </label>
                <select
                  id="notice-scope-select"
                  value={selectedScopeKey}
                  onChange={(e) => setSelectedScopeKey(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                  required
                >
                  {(board?.scopeOptions ?? []).map((opt) => {
                    const key = scopeOptionKey(opt);
                    return (
                      <option key={key} value={key}>
                        {isAr ? opt.labelAr : opt.labelEn}
                      </option>
                    );
                  })}
                </select>
              </div>

              <div>
                <label htmlFor="notice-category-select" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'التصنيف' : 'Category'}
                </label>
                <select
                  id="notice-category-select"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as AnnouncementCategory)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                >
                  {(Object.keys(CATEGORY_LABELS) as AnnouncementCategory[]).map((cat) => (
                    <option key={cat} value={cat}>
                      {isAr ? CATEGORY_LABELS[cat].ar : CATEGORY_LABELS[cat].en}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="notice-priority-select" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'مستوى الأهمية' : 'Priority'}
                </label>
                <select
                  id="notice-priority-select"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as AnnouncementPriority)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                >
                  {(Object.keys(PRIORITY_LABELS) as AnnouncementPriority[]).map((prio) => (
                    <option key={prio} value={prio}>
                      {isAr ? PRIORITY_LABELS[prio].ar : PRIORITY_LABELS[prio].en}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="notice-audience-select" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الفئة المستهدفة' : 'Target Audience'}
                </label>
                <select
                  id="notice-audience-select"
                  value={targetAudience}
                  onChange={(e) => setTargetAudience(e.target.value as AnnouncementAudience)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                >
                  {(Object.keys(AUDIENCE_LABELS) as AnnouncementAudience[]).map((aud) => (
                    <option key={aud} value={aud}>
                      {isAr ? AUDIENCE_LABELS[aud].ar : AUDIENCE_LABELS[aud].en}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end">
              <div>
                <label htmlFor="notice-decree-ref" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم الإشارة / القرار (اختياري)' : 'Decree / Circular Ref (Optional)'}
                </label>
                <input
                  id="notice-decree-ref"
                  type="text"
                  maxLength={120}
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  placeholder={isAr ? 'مثال: ق-501/2026-19' : 'e.g., DEC-501/2026-19'}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>

              <div>
                <label htmlFor="notice-expires-date" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'تاريخ انتهاء العرض (اختياري)' : 'Expiration Date (Optional)'}
                </label>
                <input
                  id="notice-expires-date"
                  type="date"
                  value={expiresDate}
                  onChange={(e) => setExpiresDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>

              <label className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={isPinned}
                  onChange={(e) => setIsPinned(e.target.checked)}
                  className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
                />
                <span>{isAr ? 'تثبيت الإعلان في أعلى اللوحة' : 'Pin notice to top of board'}</span>
              </label>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <label htmlFor="notice-title-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'عنوان الإعلان (بالعربية) *' : 'Title (Arabic) *'}
                </label>
                <input
                  id="notice-title-ar"
                  type="text"
                  required
                  maxLength={200}
                  dir="rtl"
                  value={titleAr}
                  onChange={(e) => setTitleAr(e.target.value)}
                  placeholder={
                    isAr ? 'أدخل عنوان الإعلان باللغة العربية...' : 'Arabic announcement title...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>
              <div>
                <label htmlFor="notice-title-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'عنوان الإعلان (بالإنجليزية — اختياري)' : 'Title (English — optional)'}
                </label>
                <input
                  id="notice-title-en"
                  type="text"
                  maxLength={200}
                  dir="ltr"
                  value={titleEn}
                  onChange={(e) => setTitleEn(e.target.value)}
                  placeholder="English announcement title (optional)..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              <div>
                <label htmlFor="notice-body-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'نص الإعلان (بالعربية) *' : 'Notice Content (Arabic) *'}
                </label>
                <textarea
                  id="notice-body-ar"
                  required
                  rows={4}
                  maxLength={4000}
                  dir="rtl"
                  value={bodyAr}
                  onChange={(e) => setBodyAr(e.target.value)}
                  placeholder={
                    isAr ? 'اكتب تفاصيل التعميم أو الإعلان...' : 'Write Arabic notice details...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>
              <div>
                <label htmlFor="notice-body-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'نص الإعلان (بالإنجليزية — اختياري)' : 'Notice Content (English — optional)'}
                </label>
                <textarea
                  id="notice-body-en"
                  rows={4}
                  maxLength={4000}
                  dir="ltr"
                  value={bodyEn}
                  onChange={(e) => setBodyEn(e.target.value)}
                  placeholder="Write English notice details (optional)..."
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => {
                  setComposerOpen(false);
                  setEditingId(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="btn-brand px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
              >
                {saving
                  ? isAr
                    ? 'جاري الحفظ...'
                    : 'Saving...'
                  : editingId
                    ? isAr
                      ? 'حفظ التعديلات'
                      : 'Save Changes'
                    : isAr
                      ? 'نشر الإعلان الآن'
                      : 'Publish Notice'}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Filter Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label={
              isAr
                ? 'بحث في العنوان أو المحتوى أو رقم القرار'
                : 'Search title, content, or decree reference'
            }
            placeholder={
              isAr
                ? 'بحث في العنوان أو المحتوى أو رقم القرار...'
                : 'Search title, content, or decree ref...'
            }
            className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
          />
        </div>

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label={isAr ? 'تصفية حسب التصنيف' : 'Filter by category'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
        >
          <option value="">{isAr ? 'جميع التصنيفات' : 'All Categories'}</option>
          {(Object.keys(CATEGORY_LABELS) as AnnouncementCategory[]).map((cat) => (
            <option key={cat} value={cat}>
              {isAr ? CATEGORY_LABELS[cat].ar : CATEGORY_LABELS[cat].en}
            </option>
          ))}
        </select>

        <select
          value={scopeFilter}
          onChange={(e) => setScopeFilter(e.target.value)}
          aria-label={isAr ? 'تصفية حسب النطاق' : 'Filter by scope'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
        >
          <option value="">{isAr ? 'كافة النطاقات' : 'All Scopes'}</option>
          {(Object.keys(SCOPE_LABELS) as AnnouncementScopeLevel[]).map((sc) => (
            <option key={sc} value={sc}>
              {isAr ? SCOPE_LABELS[sc].ar : SCOPE_LABELS[sc].en}
            </option>
          ))}
        </select>

        <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={unreadOnly}
            onChange={(e) => setUnreadOnly(e.target.checked)}
            className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
          />
          <span>{isAr ? 'غير مقروء فقط' : 'Unread only'}</span>
        </label>

        {(board?.canPublish || board?.isReadOnly) && (
          <label className="inline-flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={showArchived}
              onChange={(e) => setShowArchived(e.target.checked)}
              className="rounded border-slate-300 text-emerald-700 focus:ring-emerald-700"
            />
            <span>{isAr ? 'إظهار المؤرشفة' : 'Show archived'}</span>
          </label>
        )}
      </div>

      {/* Announcements List */}
      <div className="rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
        {loading && !board ? (
          <div className="p-5 space-y-4">
            {[1, 2, 3].map((idx) => (
              <div key={idx} className="animate-pulse space-y-2">
                <div className="h-3 w-48 bg-slate-200 rounded" />
                <div className="h-4 w-3/4 bg-slate-200 rounded" />
                <div className="h-3 w-full bg-slate-100 rounded" />
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-800">
              {isAr
                ? 'لا توجد إعلانات مطابقة لمعايير البحث الحالية.'
                : 'No announcements match the current filter criteria.'}
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              {isAr
                ? 'تظهر هنا التعميمات الجامعية وإعلانات الكلية والقسم العلمي الموجهة لدورك الأكاديمي ونطاقك.'
                : 'University circulars and college or department announcements scoped to your role appear here.'}
            </p>
            {board?.canPublish && !composerOpen && (
              <button
                type="button"
                onClick={openCreateComposer}
                className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isAr ? 'إصدار أول إعلان' : 'Publish First Notice'}</span>
              </button>
            )}
          </div>
        ) : (
          items.map((item) => {
            const titlePrimary = isAr ? item.titleAr : item.titleEn;
            const bodyPrimary = isAr ? item.bodyAr : item.bodyEn;
            const roleMeta = ROLE_LABELS[item.createdByRole as RoleCode];
            const roleLabel = roleMeta
              ? isAr
                ? roleMeta.ar
                : roleMeta.en
              : item.createdByRole;

            const priorityClass =
              item.priority === 'URGENT'
                ? 'text-red-700 font-semibold'
                : item.priority === 'IMPORTANT'
                  ? 'text-amber-700 font-semibold'
                  : 'text-slate-600 font-medium';

            return (
              <article
                key={item.id}
                className={`p-5 transition-colors ${
                  item.isArchived ? 'bg-slate-50/70 opacity-80' : 'hover:bg-slate-50/50'
                }`}
              >
                {/* Unboxed metadata header line */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                    <span className={priorityClass}>
                      {isAr ? PRIORITY_LABELS[item.priority].ar : PRIORITY_LABELS[item.priority].en}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">
                      {isAr ? CATEGORY_LABELS[item.category].ar : CATEGORY_LABELS[item.category].en}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="text-slate-700">{renderScopeDescription(item)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {isAr
                        ? AUDIENCE_LABELS[item.targetAudience].ar
                        : AUDIENCE_LABELS[item.targetAudience].en}
                    </span>
                    {item.isPinned && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                          <Pin className="w-3 h-3" aria-hidden="true" />
                          <span>{isAr ? 'مثبت' : 'Pinned'}</span>
                        </span>
                      </>
                    )}
                    {item.isArchived && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-slate-600">
                          {isAr ? 'مؤرشف' : 'Archived'}
                        </span>
                      </>
                    )}
                    {item.isExpired && !item.isArchived && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-red-700">
                          {isAr ? 'منتهي الصلاحية' : 'Expired'}
                        </span>
                      </>
                    )}
                  </div>

                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {formatDateDisplay(item.publishAt, locale)}
                  </span>
                </div>

                {/* Title & Body */}
                <h3 className="mt-2 text-sm font-semibold text-slate-900 leading-snug">
                  {titlePrimary}
                </h3>
                <p className="mt-1.5 text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                  {bodyPrimary}
                </p>

                {/* Footer metadata + Actions */}
                <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                    <span>
                      {isAr ? 'الجهة المصدرة:' : 'Issued by:'}{' '}
                      <strong className="font-medium text-slate-700">
                        {isAr ? item.createdByNameAr : item.createdByNameEn}
                      </strong>{' '}
                      ({roleLabel})
                    </span>
                    {item.decreeRef && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-slate-600">
                          {isAr ? 'المرجع:' : 'Ref:'} {toEnglishDigits(item.decreeRef)}
                        </span>
                      </>
                    )}
                    {item.expiresAt && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {isAr ? 'ينتهي في:' : 'Expires:'}{' '}
                          {formatDateDisplay(item.expiresAt, locale)}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {isAr ? 'تأكيدات الاطلاع:' : 'Acknowledged:'}{' '}
                      {formatNumberEn(item.acknowledgementsCount)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {!board?.isReadOnly && (
                      item.isAcknowledged ? (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700 px-2 py-1">
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isAr ? 'تم تأكيد الاطلاع' : 'Acknowledged'}</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => void handleAcknowledge(item.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-700 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Check className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isAr ? 'تأكيد الاطلاع' : 'Acknowledge'}</span>
                        </button>
                      )
                    )}

                    {item.canEdit && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() =>
                            void handleQuickPatch(
                              item.id,
                              { isPinned: !item.isPinned },
                              item.isPinned ? 'تم إلغاء تثبيت الإعلان.' : 'تم تثبيت الإعلان.',
                              item.isPinned ? 'Announcement unpinned.' : 'Announcement pinned.'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {item.isPinned ? (
                            <PinOff className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Pin className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>
                            {item.isPinned
                              ? isAr
                                ? 'إلغاء التثبيت'
                                : 'Unpin'
                              : isAr
                                ? 'تثبيت'
                                : 'Pin'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() => openEditComposer(item)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          <Pencil className="w-3 h-3" aria-hidden="true" />
                          <span>{isAr ? 'تعديل' : 'Edit'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyId === item.id}
                          onClick={() =>
                            void handleQuickPatch(
                              item.id,
                              { isArchived: !item.isArchived },
                              item.isArchived ? 'تمت استعادة الإعلان.' : 'تمت أرشفة الإعلان.',
                              item.isArchived ? 'Announcement restored.' : 'Announcement archived.'
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          {item.isArchived ? (
                            <ArchiveRestore className="w-3 h-3" aria-hidden="true" />
                          ) : (
                            <Archive className="w-3 h-3" aria-hidden="true" />
                          )}
                          <span>
                            {item.isArchived
                              ? isAr
                                ? 'استعادة'
                                : 'Restore'
                              : isAr
                                ? 'أرشفة'
                                : 'Archive'}
                          </span>
                        </button>

                        {confirmDeleteId === item.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              onClick={() => void handleDelete(item.id)}
                              className="rounded-md border border-red-700 bg-red-700 px-2 py-1 text-[11px] font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
                            >
                              {isAr ? 'تأكيد الحذف' : 'Confirm Delete'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                            >
                              {isAr ? 'تراجع' : 'Cancel'}
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            onClick={() => setConfirmDeleteId(item.id)}
                            className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                          >
                            <Trash2 className="w-3 h-3" aria-hidden="true" />
                            <span>{isAr ? 'حذف' : 'Delete'}</span>
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
