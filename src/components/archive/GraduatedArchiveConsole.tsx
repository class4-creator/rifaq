import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Download,
  FileCheck2,
  FolderArchive,
  GitBranch,
  Lock,
  MapPin,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  COMMITTEE_ROLE_LABELS,
  DEGREE_TRACK_LABELS,
  GRADE_STATUS_LABELS,
  LIFECYCLE_LABELS,
  REPORT_FORM_LABELS,
  ROLE_LABELS,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  ArchiveBatchResult,
  ArchiveWorkspaceResponse,
  DegreeTrack,
  GraduatedArchiveDossier,
  GraduatedArchiveSummary,
  PendingArchiveStudent,
  ReportFormType,
  RoleCode,
} from '../../types/sis';
import { downloadJson } from '../../utils/export';
import { formatDateEn, formatDateTimeEn, formatNumberEn, toEnglishDigits } from '../../utils/numbers';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from '../reports/PrintPreviewModal';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import {
  ArchiveDossierPrintSheet,
  ArchivePrintSectionId,
  DEFAULT_ARCHIVE_PRINT_SECTIONS,
} from './ArchiveDossierPrintSheet';

interface GraduatedArchiveConsoleProps {
  onDataChanged?: () => void;
}

type ArchiveSubTab = 'vault' | 'pending';
type DossierDetailTab = 'transcript' | 'thesis' | 'documents' | 'timeline';

export const GraduatedArchiveConsole: React.FC<GraduatedArchiveConsoleProps> = ({
  onDataChanged,
}) => {
  const { locale, actor, publicData, visualIdentity, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const canManageArchive =
    Boolean(actor) &&
    actor?.activeRole !== RoleCode.QUALITY_ASSURANCE_OFFICER &&
    actor?.activeRoleMeta?.isReadOnly !== true &&
    (actor?.effectivePermissions ?? []).includes('GRADUATE_ARCHIVE_MANAGE');

  const [subTab, setSubTab] = useState<ArchiveSubTab>('vault');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [workspace, setWorkspace] = useState<ArchiveWorkspaceResponse | null>(null);

  // Filters
  const [searchQ, setSearchQ] = useState('');
  const [collegeFilter, setCollegeFilter] = useState('');
  const [programFilter, setProgramFilter] = useState('');
  const [trackFilter, setTrackFilter] = useState('');

  // Active Dossier Reader
  const [activeDossier, setActiveDossier] = useState<GraduatedArchiveDossier | null>(null);
  const [dossierLoading, setDossierLoading] = useState(false);
  const [dossierError, setDossierError] = useState('');
  const [dossierTab, setDossierTab] = useState<DossierDetailTab>('transcript');

  // Location editor inside Dossier Reader
  const [editingLocation, setEditingLocation] = useState(false);
  const [locBoxCode, setLocBoxCode] = useState('');
  const [locShelf, setLocShelf] = useState('');
  const [locNotes, setLocNotes] = useState('');
  const [locSaving, setLocSaving] = useState(false);
  const [locFeedback, setLocFeedback] = useState('');

  // Print preview for Archive Dossier
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printModeActive, setPrintModeActive] = useState(false);
  const [printSections, setPrintSections] = useState<Record<ArchivePrintSectionId, boolean>>(
    DEFAULT_ARCHIVE_PRINT_SECTIONS
  );

  // Pending Archival Selection & Modal
  const [selectedPendingIds, setSelectedPendingIds] = useState<string[]>([]);
  const [archiveModalTarget, setArchiveModalTarget] = useState<{
    mode: 'single' | 'batch';
    student?: PendingArchiveStudent;
    studentIds: string[];
  } | null>(null);
  const [modalBoxCode, setModalBoxCode] = useState('');
  const [modalLocation, setModalLocation] = useState('');
  const [modalNotes, setModalNotes] = useState('');
  const [archivingBusy, setArchivingBusy] = useState(false);
  const [archiveActionError, setArchiveActionError] = useState('');
  const [archiveBanner, setArchiveBanner] = useState<{
    messageAr: string;
    messageEn: string;
    createdArchiveId?: string;
    batchResult?: ArchiveBatchResult;
  } | null>(null);

  const loadWorkspace = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    setError('');
    const params = new URLSearchParams();
    if (searchQ.trim()) params.set('q', searchQ.trim());
    if (collegeFilter) params.set('collegeId', collegeFilter);
    if (programFilter) params.set('programId', programFilter);
    if (trackFilter) params.set('degreeTrack', trackFilter);

    const qs = params.toString();
    const res = await apiFetch<ArchiveWorkspaceResponse>(
      `/api/v1/grad-studies/archive${qs ? `?${qs}` : ''}`
    );
    setLoading(false);
    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل سجل الأرشيف الدائم.' : 'Failed to load permanent graduate archive.')
      );
      return;
    }
    setWorkspace(res.data);
  }, [actor, apiFetch, collegeFilter, isAr, programFilter, searchQ, trackFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadWorkspace();
    }, 160);
    return () => window.clearTimeout(timer);
  }, [loadWorkspace]);

  const openDossier = async (archiveId: string) => {
    setDossierLoading(true);
    setDossierError('');
    setEditingLocation(false);
    setLocFeedback('');
    const res = await apiFetch<{ dossier: GraduatedArchiveDossier }>(
      `/api/v1/grad-studies/archive/${encodeURIComponent(archiveId)}`
    );
    setDossierLoading(false);
    if (!res.ok) {
      setDossierError(
        res.errorMessage ||
          (isAr ? 'تعذر فتح الملف المؤرشف.' : 'Failed to load archived graduate dossier.')
      );
      return;
    }
    setActiveDossier(res.data.dossier);
    setDossierTab('transcript');
    setLocBoxCode(res.data.dossier.archiveBoxCode || '');
    setLocShelf(res.data.dossier.archiveLocation || '');
    setLocNotes(res.data.dossier.archiveNotes || '');
  };

  const openArchiveConfirmModal = (
    mode: 'single' | 'batch',
    student?: PendingArchiveStudent
  ) => {
    const studentIds =
      mode === 'single' && student ? [student.studentId] : [...selectedPendingIds];
    if (studentIds.length === 0) return;

    const year = new Date().getFullYear();
    const defaultBox =
      mode === 'single' && student
        ? `BOX-${student.collegeId.replace('col-', '').toUpperCase()}-${year}`
        : `BOX-GRAD-BATCH-${year}`;

    setArchiveActionError('');
    setModalBoxCode(defaultBox);
    setModalLocation(
      isAr
        ? 'أرشيف عمادة الدراسات العليا — الخزانة الدائمة'
        : 'Graduate Deanship Permanent Archive Vault'
    );
    setModalNotes(
      isAr
        ? 'تجميد وحفظ السجل الأكاديمي الكامل بعد اعتماد التخرج النهائي وفق القرار 501.'
        : 'Permanent sealed academic dossier preserved after final graduation conferral under Decree 501.'
    );
    setArchiveModalTarget({ mode, student, studentIds });
  };

  const handleConfirmArchive = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!archiveModalTarget) return;
    setArchivingBusy(true);
    setArchiveActionError('');

    if (archiveModalTarget.mode === 'single') {
      const targetId = archiveModalTarget.studentIds[0];
      const res = await apiFetch<{ dossier: GraduatedArchiveDossier }>(
        '/api/v1/grad-studies/archive',
        {
          method: 'POST',
          body: JSON.stringify({
            studentId: targetId,
            archiveBoxCode: modalBoxCode.trim() || undefined,
            archiveLocation: modalLocation.trim() || undefined,
            archiveNotes: modalNotes.trim() || undefined,
          }),
        }
      );
      setArchivingBusy(false);
      if (!res.ok) {
        setArchiveActionError(
          res.errorMessage ||
            (isAr ? 'تعذر أرشفة ملف الخريج.' : 'Failed to archive graduated student record.')
        );
        return;
      }
      const created = res.data.dossier;
      setArchiveModalTarget(null);
      setSelectedPendingIds((prev) => prev.filter((id) => id !== targetId));
      setArchiveBanner({
        messageAr: `تمت أرشفة الملف الدائم للخريج (${created.fullNameAr}) وحفظ سجله الأكاديمي الكامل بالمرجع ${created.archiveRef}.`,
        messageEn: `Permanent dossier archived for ${created.fullNameEn} under reference ${created.archiveRef}.`,
        createdArchiveId: created.id,
      });
      setSubTab('vault');
      await loadWorkspace();
      onDataChanged?.();
    } else {
      const res = await apiFetch<ArchiveBatchResult>('/api/v1/grad-studies/archive/batch', {
        method: 'POST',
        body: JSON.stringify({
          studentIds: archiveModalTarget.studentIds,
          archiveBoxCode: modalBoxCode.trim() || undefined,
          archiveLocation: modalLocation.trim() || undefined,
          archiveNotes: modalNotes.trim() || undefined,
        }),
      });
      setArchivingBusy(false);
      if (!res.ok) {
        setArchiveActionError(
          res.errorMessage ||
            (isAr ? 'تعذر تنفيذ الأرشفة الجماعية.' : 'Batch archival operation failed.')
        );
        return;
      }
      setArchiveModalTarget(null);
      setSelectedPendingIds([]);
      setArchiveBanner({
        messageAr: `تمت معالجة الأرشفة الجماعية: تم حفظ ${formatNumberEn(res.data.summary.succeededCount)} من أصل ${formatNumberEn(res.data.summary.total)} ملفات متخرجين بشكل دائم.`,
        messageEn: `Batch archival completed: ${formatNumberEn(res.data.summary.succeededCount)} of ${formatNumberEn(res.data.summary.total)} graduate file(s) permanently sealed.`,
        batchResult: res.data,
      });
      if (res.data.summary.succeededCount > 0) {
        setSubTab('vault');
      }
      await loadWorkspace();
      onDataChanged?.();
    }
  };

  const handleSavePhysicalLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDossier) return;
    setLocSaving(true);
    setLocFeedback('');
    const res = await apiFetch<{ dossier: GraduatedArchiveDossier }>(
      `/api/v1/grad-studies/archive/${encodeURIComponent(activeDossier.id)}/location`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          archiveBoxCode: locBoxCode.trim() || null,
          archiveLocation: locShelf.trim() || null,
          archiveNotes: locNotes.trim() || null,
        }),
      }
    );
    setLocSaving(false);
    if (!res.ok) {
      setLocFeedback(
        res.errorMessage ||
          (isAr ? 'تعذر تحديث مرجع الحفظ الورقي.' : 'Failed to update storage locator.')
      );
      return;
    }
    setActiveDossier(res.data.dossier);
    setEditingLocation(false);
    setLocFeedback(
      isAr
        ? 'تم تحديث بيانات الصندوق وموقع الحفظ الورقي دون المساس بالسجل الأكاديمي المختوم.'
        : 'Physical storage reference updated; sealed academic snapshot remains unchanged.'
    );
    loadWorkspace();
    onDataChanged?.();
  };

  const handleExportDossierJson = (dossier: GraduatedArchiveDossier) => {
    const bundle = {
      archiveRef: dossier.archiveRef,
      snapshotSha256: dossier.snapshotSha256,
      integrityVerified: dossier.integrityVerified,
      archivedAt: dossier.archivedAt,
      archivedBy: {
        nameAr: dossier.archivedByNameAr,
        nameEn: dossier.archivedByNameEn,
        role: dossier.archivedByRole,
      },
      physicalStorage: {
        archiveBoxCode: dossier.archiveBoxCode,
        archiveLocation: dossier.archiveLocation,
        archiveNotes: dossier.archiveNotes,
      },
      academicSnapshot: dossier.snapshot,
    };
    downloadJson(bundle, `${dossier.archiveRef}_${dossier.registrationNo}.json`);
  };

  const collegeOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'جميع الكليات' : 'All Colleges' },
      ...(publicData?.colleges ?? []).map((c) => ({
        value: c.id,
        code: c.code,
        label: isAr ? c.name_ar : c.name_en,
      })),
    ],
    [isAr, publicData?.colleges]
  );

  const programOptions: SearchableOption[] = useMemo(() => {
    const map = new Map<
      string,
      { id: string; code: string; nameAr: string; nameEn: string; collegeId: string }
    >();
    for (const r of workspace?.archivedRecords ?? []) {
      if (!collegeFilter || r.collegeId === collegeFilter) {
        map.set(r.programId, {
          id: r.programId,
          code: r.degreeTrack === DegreeTrack.DOCTORATE ? 'PhD' : 'MSc',
          nameAr: r.programNameAr,
          nameEn: r.programNameEn,
          collegeId: r.collegeId,
        });
      }
    }
    for (const p of workspace?.pendingGraduated ?? []) {
      if (!collegeFilter || p.collegeId === collegeFilter) {
        map.set(p.programId, {
          id: p.programId,
          code: p.degreeTrack === DegreeTrack.DOCTORATE ? 'PhD' : 'MSc',
          nameAr: p.programNameAr,
          nameEn: p.programNameEn,
          collegeId: p.collegeId,
        });
      }
    }
    return [
      { value: '', label: isAr ? 'جميع البرامج العلمية' : 'All Academic Programs' },
      ...Array.from(map.values()).map((p) => ({
        value: p.id,
        code: p.code,
        label: isAr ? p.nameAr : p.nameEn,
      })),
    ];
  }, [collegeFilter, isAr, workspace?.archivedRecords, workspace?.pendingGraduated]);

  const trackOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل المسارات' : 'All Degree Tracks' },
      {
        value: DegreeTrack.HIGH_DIPLOMA_MASTERS,
        label: DEGREE_TRACK_LABELS[DegreeTrack.HIGH_DIPLOMA_MASTERS][isAr ? 'ar' : 'en'],
      },
      {
        value: DegreeTrack.DOCTORATE,
        label: DEGREE_TRACK_LABELS[DegreeTrack.DOCTORATE][isAr ? 'ar' : 'en'],
      },
    ],
    [isAr]
  );

  const printSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة الرسمية ومرجع الأرشيف',
        labelEn: 'Institutional Letterhead & Archive Ref',
        descriptionAr: 'شعار الجامعة وعمادة الدراسات العليا ورقم المرجع الدائم',
        descriptionEn: 'University crest, Deanship header, and permanent archive reference',
      },
      {
        id: 'seal',
        labelAr: 'بيانات الختم الرقمي SHA-256 والحفظ الورقي',
        labelEn: 'SHA-256 Integrity Seal & Storage Reference',
        descriptionAr: 'بصمة التحقق الرقمي وتاريخ الأرشفة ورقم الصندوق والرف',
        descriptionEn: 'SHA-256 digest, archival timestamp, and physical box/shelf location',
      },
      {
        id: 'identity',
        labelAr: 'البيانات الشخصية والتخرج والمعدل التراكمي',
        labelEn: 'Graduate Identity, GPA & Conferral Decree',
        descriptionAr: 'الاسم، رقم القيد، الرقم الوطني، التقدير العام، وقرار منح الدرجة',
        descriptionEn: 'Name, IDs, program, final GPA, earned credits & conferral decree',
      },
      {
        id: 'coursework',
        labelAr: 'كشف الدرجات والمقررات الكامل',
        labelEn: 'Complete Coursework Transcript',
        descriptionAr: 'كافة المقررات التخصصية والاستدراكية وتفاصيل الدرجات',
        descriptionEn: 'All core and remedial coursework records with itemized grades',
      },
      {
        id: 'thesis',
        labelAr: 'الأطروحة والإشراف ولجنة المناقشة',
        labelEn: 'Thesis, Supervisors & Defense Committee',
        descriptionAr: 'عنوان الرسالة، المشرفون، نسبة الاستلال، وقرار لجنة المناقشة',
        descriptionEn: 'Thesis title, supervision roster, plagiarism %, and defense verdict',
      },
      {
        id: 'documents',
        labelAr: 'سجل الشهادات والوثائق المصدرة',
        labelEn: 'Issued Official Certificates & Documents',
        descriptionAr: 'شهادات التخرج وكشوف الدرجات المصدرة وأرقامها التسلسلية',
        descriptionEn: 'Issued certificates and transcripts with serial numbers',
      },
      {
        id: 'transitions',
        labelAr: 'التسلسل الزمني لمسار الطالب',
        labelEn: 'Lifecycle Transition Chronology',
        descriptionAr: 'تاريخ التحولات اللائحية من القيد حتى التخرج',
        descriptionEn: 'Full chronological record of lifecycle transitions through graduation',
      },
      {
        id: 'signoff',
        labelAr: 'التوقيعات والأختام الرسمية',
        labelEn: 'Registrar & Deanship Sign-Off',
        descriptionAr: 'خانات اعتماد أمين الأرشيف والمسجل العام وعمادة الدراسات العليا',
        descriptionEn: 'Official signature blocks for archivist, registrar, and deanship',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    []
  );

  const hasFilters = Boolean(searchQ.trim() || collegeFilter || programFilter || trackFilter);
  const resetFilters = () => {
    setSearchQ('');
    setCollegeFilter('');
    setProgramFilter('');
    setTrackFilter('');
  };

  const pendingList = workspace?.pendingGraduated ?? [];
  const archivedList = workspace?.archivedRecords ?? [];
  const allPendingSelected =
    pendingList.length > 0 &&
    pendingList.every((p) => selectedPendingIds.includes(p.studentId));

  // =========================================================================
  // Full Permanent Dossier Reader View
  // =========================================================================
  if (activeDossier) {
    const snap = activeDossier.snapshot;
    const stu = snap.student;
    const BackIcon = isAr ? ArrowRight : ArrowLeft;
    const trackLbl = isAr
      ? DEGREE_TRACK_LABELS[stu.degreeTrack]?.ar || stu.degreeTrack
      : DEGREE_TRACK_LABELS[stu.degreeTrack]?.en || stu.degreeTrack;

    return (
      <div className="space-y-5">
        {/* Print-only Full A4 Archive Dossier */}
        {printModeActive && (
          <ArchiveDossierPrintSheet
            dossier={activeDossier}
            isAr={isAr}
            visualIdentity={visualIdentity}
            actorName={actor ? (isAr ? actor.fullNameAr : actor.fullNameEn) : '—'}
            actorRoleLabel={
              actor
                ? isAr
                  ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                  : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
                : '—'
            }
            generatedAtIso={new Date().toISOString()}
            includedSections={printSections}
            previewMode={false}
          />
        )}

        {/* Top Bar Contract */}
        <div className="no-print flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setActiveDossier(null)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <BackIcon className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى سجل الأرشيف' : 'Back to Archive Vault'}</span>
            </button>
            <div className="min-w-0">
              <div className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <span>{isAr ? 'أرشيف المتخرجين الدائم' : 'Permanent Graduate Archive'}</span>
                <span>/</span>
                <span className="font-mono font-semibold text-slate-700">
                  {activeDossier.archiveRef}
                </span>
              </div>
              <h2 className="text-lg font-bold text-slate-900 truncate">
                {isAr ? stu.fullNameAr : stu.fullNameEn}
              </h2>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => handleExportDossierJson(activeDossier)}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'تصدير الحزمة الدائمة (JSON)' : 'Export Dossier (JSON)'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setPrintModeActive(true);
                setPrintPreviewOpen(true);
              }}
              className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'طباعة السجل الأرشيفي (A4)' : 'Print Archive Dossier (A4)'}</span>
            </button>
          </div>
        </div>

        {/* Cryptographic Integrity & Permanent Seal Banner */}
        <section
          className={`no-print rounded-lg border p-4 space-y-3 ${
            activeDossier.integrityVerified
              ? 'border-emerald-200 bg-emerald-50/60'
              : 'border-red-300 bg-red-50'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {activeDossier.integrityVerified ? (
                <ShieldCheck className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
              ) : (
                <ShieldAlert className="w-5 h-5 text-red-700 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-slate-900">
                  <span>
                    {activeDossier.integrityVerified
                      ? isAr
                        ? 'سجل دائم محفوظ ومطابق للتوقيع الرقمي (SHA-256)'
                        : 'Permanent Record — SHA-256 Cryptographic Integrity Verified'
                      : isAr
                        ? 'تحذير: فشل التحقق من مطابقة البصمة الرقمية للسجل'
                        : 'Warning: Stored SHA-256 Checksum Mismatch'}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-emerald-800">
                    · {activeDossier.archiveRef}
                  </span>
                </div>
                <p className="text-[11px] text-slate-600">
                  {isAr
                    ? `تم حفظ اللقطة الأكاديمية الكاملة بتاريخ ${formatDateTimeEn(activeDossier.archivedAt, true)} بواسطة ${activeDossier.archivedByNameAr}`
                    : `Complete academic snapshot sealed on ${formatDateTimeEn(activeDossier.archivedAt, false)} by ${activeDossier.archivedByNameEn}`}
                  {' · '}
                  {isAr
                    ? ROLE_LABELS[activeDossier.archivedByRole as RoleCode]?.ar ||
                      activeDossier.archivedByRole
                    : ROLE_LABELS[activeDossier.archivedByRole as RoleCode]?.en ||
                      activeDossier.archivedByRole}
                </p>
              </div>
            </div>

            {canManageArchive && (
              <button
                type="button"
                onClick={() => setEditingLocation((prev) => !prev)}
                className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <MapPin className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {editingLocation
                    ? isAr
                      ? 'إلغاء تعديل الموقع'
                      : 'Cancel Locator Edit'
                    : isAr
                      ? 'تحديث موقع الحفظ الورقي'
                      : 'Update Storage Locator'}
                </span>
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 border-t border-slate-200/80 pt-3 text-xs">
            <div>
              <div className="text-[11px] text-slate-500">
                {isAr ? 'رمز الصندوق / الحافظة الورقية' : 'Physical Box / Folder Code'}
              </div>
              <div className="font-mono font-semibold text-slate-900">
                {activeDossier.archiveBoxCode || (isAr ? 'غير محدد' : 'Not Assigned')}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">
                {isAr ? 'موقع الحفظ في الأرشيف الجامعي' : 'Vault / Shelf Location'}
              </div>
              <div className="text-slate-800">
                {activeDossier.archiveLocation || (isAr ? 'أرشيف إلكتروني فقط' : 'Digital Vault Only')}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">
                {isAr ? 'البصمة الرقمية (SHA-256 Digest)' : 'Immutable SHA-256 Digest'}
              </div>
              <div className="font-mono text-[11px] text-slate-700 truncate" title={activeDossier.snapshotSha256}>
                {activeDossier.snapshotSha256}
              </div>
            </div>
          </div>

          {activeDossier.archiveNotes && (
            <div className="text-[11px] text-slate-700 border-t border-slate-200/70 pt-2">
              <span className="font-semibold">{isAr ? 'ملاحظات الأرشفة: ' : 'Archival Notes: '}</span>
              {activeDossier.archiveNotes}
            </div>
          )}

          {locFeedback && (
            <div className="rounded border border-emerald-300 bg-white px-3 py-2 text-xs text-emerald-900">
              {locFeedback}
            </div>
          )}

          {editingLocation && canManageArchive && (
            <form
              onSubmit={handleSavePhysicalLocation}
              className="rounded-md border border-slate-300 bg-white p-3.5 space-y-3"
            >
              <div className="text-xs font-semibold text-slate-900">
                {isAr
                  ? 'تحديث بيانات الحفظ الفيزيائي فقط (السجل الأكاديمي والبصمة مقفلان ولا يتأثران)'
                  : 'Update Physical Filing Reference Only (Academic Snapshot Remains Immutable)'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="archive-loc-box" className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'رمز الصندوق / المجلد' : 'Archive Box Code'}
                  </label>
                  <input
                    id="archive-loc-box"
                    type="text"
                    value={locBoxCode}
                    onChange={(e) => setLocBoxCode(e.target.value)}
                    placeholder={isAr ? 'رمز الصندوق / الحافظة' : 'Box / Folder Code'}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="archive-loc-shelf" className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'موقع الرف / الخزانة' : 'Shelf / Vault Location'}
                  </label>
                  <input
                    id="archive-loc-shelf"
                    type="text"
                    value={locShelf}
                    onChange={(e) => setLocShelf(e.target.value)}
                    placeholder={isAr ? 'خزانة B — رف 04' : 'Cabinet B — Shelf 04'}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="archive-loc-notes" className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isAr ? 'ملاحظات أمين الأرشيف' : 'Archivist Notes'}
                </label>
                <input
                  id="archive-loc-notes"
                  type="text"
                  value={locNotes}
                  onChange={(e) => setLocNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="submit"
                  disabled={locSaving}
                  className="btn-brand px-3.5 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                >
                  {locSaving
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'حفظ مرجع التخزين'
                      : 'Save Locator'}
                </button>
              </div>
            </form>
          )}
        </section>

        {/* Identity & Graduation Summary Strip */}
        <section className="no-print rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="space-y-1">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'الهوية الجامعية والرقم الوطني' : 'Student Identity & IDs'}
            </div>
            <div className="font-bold text-slate-900">{isAr ? stu.fullNameAr : stu.fullNameEn}</div>
            <div className="text-slate-600">{isAr ? stu.fullNameEn : stu.fullNameAr}</div>
            <div className="font-mono tabular-nums text-[11px] text-slate-700 pt-0.5">
              {toEnglishDigits(stu.registrationNo)} · {toEnglishDigits(stu.nationalId)}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'الكلية والقسم والبرنامج' : 'College, Department & Program'}
            </div>
            <div className="font-semibold text-slate-900">
              {isAr ? stu.programNameAr : stu.programNameEn}
            </div>
            <div className="text-slate-600">
              {isAr ? stu.collegeNameAr : stu.collegeNameEn} ·{' '}
              {isAr ? stu.departmentNameAr : stu.departmentNameEn}
            </div>
            <div className="text-[11px] text-slate-500">{trackLbl}</div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'التحصيل الأكاديمي عند التخرج' : 'Final Academic Standing'}
            </div>
            <div className="font-mono tabular-nums text-base font-bold text-slate-900">
              {formatNumberEn(stu.cumulativeGpa, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
              })}
              % <span className="text-xs font-semibold text-emerald-800">({stu.gpaLetterGrade})</span>
            </div>
            <div className="text-slate-700">
              {isAr ? stu.appreciationAr : stu.appreciationEn} ·{' '}
              <span className="font-mono tabular-nums">
                {formatNumberEn(stu.earnedCredits)}/{formatNumberEn(stu.requiredCredits)}{' '}
                {isAr ? 'وحدة' : 'cr.'}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              {stu.financialHold
                ? isAr
                  ? 'حجز مالي مسجل'
                  : 'Financial Hold Flagged'
                : isAr
                  ? 'براءة ذمة مالية كاملة'
                  : 'Financially Cleared'}
            </div>
          </div>

          <div className="space-y-1">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'بيانات التخرج والاعتماد' : 'Graduation & Conferral'}
            </div>
            <div className="font-mono tabular-nums font-semibold text-slate-900">
              {stu.graduationDecreeRef || '—'}
            </div>
            <div className="text-slate-700">
              {isAr ? 'تاريخ التخرج: ' : 'Graduated: '}
              <span className="font-mono tabular-nums">
                {formatDateEn(stu.graduationDate, isAr)}
              </span>
            </div>
            <div className="text-[11px] text-slate-500">
              {isAr ? 'فصل القيد: ' : 'Enrolled: '}
              <span className="font-mono">{toEnglishDigits(stu.enrolledTerm)}</span>
            </div>
          </div>
        </section>

        {/* Sub-navigation for Complete Archived Snapshot */}
        <div className="no-print flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
          {(
            [
              {
                id: 'transcript',
                icon: BookOpen,
                labelAr: `السجل الأكاديمي والدرجات (${formatNumberEn(snap.coursework.grades.length)})`,
                labelEn: `Full Transcript (${formatNumberEn(snap.coursework.grades.length)})`,
              },
              {
                id: 'thesis',
                icon: Award,
                labelAr: 'الرسالة العلمية والمناقشة',
                labelEn: 'Thesis & Viva Defense',
              },
              {
                id: 'documents',
                icon: FileCheck2,
                labelAr: `الشهائد والوثائق والحضور (${formatNumberEn(snap.issuedDocuments.length)})`,
                labelEn: `Certificates, Requests & Attendance (${formatNumberEn(snap.issuedDocuments.length)})`,
              },
              {
                id: 'timeline',
                icon: GitBranch,
                labelAr: `سجل المسار الكامل (${formatNumberEn(snap.transitions.length)})`,
                labelEn: `Lifecycle Chronology (${formatNumberEn(snap.transitions.length)})`,
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = dossierTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setDossierTab(item.id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{isAr ? item.labelAr : item.labelEn}</span>
              </button>
            );
          })}
        </div>

        {/* Dossier Tab: Full Saved Transcript */}
        {dossierTab === 'transcript' && (
          <section className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
              <div className="text-xs font-bold text-slate-900">
                {isAr
                  ? 'كشف المقررات والدرجات المحفوظ دائماً'
                  : 'Permanently Saved Coursework & Grade Ledger'}
              </div>
              <div className="text-[11px] font-mono tabular-nums text-slate-600">
                {isAr
                  ? `أساسي: ${formatNumberEn(snap.coursework.coreCoursesCount)} · استدراكي: ${formatNumberEn(snap.coursework.remedialCoursesCount)} · مقفل لائحياً: ${formatNumberEn(snap.coursework.lockedCoursesCount)}`
                  : `Core: ${formatNumberEn(snap.coursework.coreCoursesCount)} · Remedial: ${formatNumberEn(snap.coursework.remedialCoursesCount)} · College-Locked: ${formatNumberEn(snap.coursework.lockedCoursesCount)}`}
              </div>
            </div>
            {snap.coursework.grades.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد مقررات دراسية مسجلة في هذا الملف.'
                  : 'No coursework enrollments stored in this archive.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-600">
                      <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                        {isAr ? 'المقرر الدراسي' : 'Course'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                        {isAr ? 'الفصل / المحاولة' : 'Term / Attempt'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'الوحدات' : 'Cr.'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'الغياب' : 'Abs.'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'النصفي' : 'Mid'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'النشاط' : 'Act'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'النهائي' : 'Final'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                        {isAr ? 'المجموع' : 'Total'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                        {isAr ? 'التقدير' : 'Grade'}
                      </th>
                      <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                        {isAr ? 'الاعتماد والمرجع' : 'Certification'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {snap.coursework.grades.map((g) => (
                      <tr key={g.gradeId} className="hover:bg-slate-50/80">
                        <td className="py-2.5 px-3">
                          <div className="font-semibold text-slate-900">
                            <span className="font-mono">{g.courseCode}</span> ·{' '}
                            {isAr ? g.courseTitleAr : g.courseTitleEn}
                          </div>
                          {g.isRemedial && (
                            <div className="text-[11px] text-amber-800">
                              {isAr ? 'مقرر استدراكي خارج المعدل' : 'Remedial (Excluded from GPA)'}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-700">
                          {toEnglishDigits(g.termCode)} · #{formatNumberEn(g.attemptNumber)}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-800">
                          {formatNumberEn(g.credits)}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-700">
                          {formatNumberEn(g.absencePercentage, { maximumFractionDigits: 1 })}%
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-700">
                          {typeof g.midtermScore === 'number' ? formatNumberEn(g.midtermScore) : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-700">
                          {typeof g.researchActivity === 'number'
                            ? formatNumberEn(g.researchActivity)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-700">
                          {typeof g.finalExamScore === 'number'
                            ? formatNumberEn(g.finalExamScore)
                            : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums font-bold text-slate-900">
                          {typeof g.totalScore === 'number' ? `${formatNumberEn(g.totalScore)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="font-mono font-semibold text-slate-900">
                            {g.letterGrade || '—'}
                          </span>{' '}
                          · {isAr ? g.gradeLabelAr : g.gradeLabelEn}
                        </td>
                        <td className="py-2.5 px-3 text-[11px] text-slate-700">
                          <div>{isAr ? GRADE_STATUS_LABELS[g.status]?.ar : GRADE_STATUS_LABELS[g.status]?.en}</div>
                          {g.decreeRef && (
                            <div className="font-mono text-slate-500">{g.decreeRef}</div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Dossier Tab: Thesis & Viva */}
        {dossierTab === 'thesis' && (
          <section className="no-print rounded-lg border border-slate-200 bg-white p-5 space-y-4 text-xs">
            {snap.thesis ? (
              <>
                <div className="border-b border-slate-200 pb-3 space-y-1">
                  <div className="text-[11px] text-slate-500">
                    {isAr ? 'عنوان الرسالة العلمية المعتمد' : 'Approved Thesis / Dissertation Title'}
                  </div>
                  <div className="text-sm font-bold text-slate-900">
                    {isAr ? snap.thesis.titleAr : snap.thesis.titleEn}
                  </div>
                  <div className="text-slate-600">
                    {isAr ? snap.thesis.titleEn : snap.thesis.titleAr}
                  </div>
                </div>

                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 border-b border-slate-200 pb-3">
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'نسبة الاستلال (الحد 20%)' : 'Plagiarism Screening'}
                    </div>
                    <div className="font-mono tabular-nums font-bold text-slate-900">
                      {snap.thesis.plagiarismPct !== null
                        ? `${formatNumberEn(snap.thesis.plagiarismPct)}%`
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'تاريخ المناقشة العلنية' : 'Viva Defense Date'}
                    </div>
                    <div className="font-mono tabular-nums font-semibold text-slate-900">
                      {snap.thesis.defenseDate ? formatDateEn(snap.thesis.defenseDate, isAr) : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'قرار لجنة المناقشة والحكم' : 'Defense Verdict'}
                    </div>
                    <div className="font-bold text-emerald-800">
                      {snap.thesis.verdict
                        ? isAr
                          ? VERDICT_LABELS[snap.thesis.verdict]?.ar
                          : VERDICT_LABELS[snap.thesis.verdict]?.en
                        : '—'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'القرار الإداري' : 'Decree Reference'}
                    </div>
                    <div className="font-mono font-semibold text-slate-900">
                      {snap.thesis.decreeRef || '—'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900">
                      {isAr ? 'هيئة الإشراف العلمي' : 'Academic Supervision'}
                    </h4>
                    {snap.thesis.supervisors.length === 0 ? (
                      <p className="text-slate-500">{isAr ? 'لا يوجد مشرفون مسجلون.' : 'None recorded.'}</p>
                    ) : (
                      <ul className="divide-y divide-slate-200 rounded border border-slate-200">
                        {snap.thesis.supervisors.map((sp) => (
                          <li key={sp.id} className="px-3 py-2 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900">
                                {isAr ? sp.nameAr : sp.nameEn}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isAr ? sp.academicRankAr : sp.academicRankEn}
                              </div>
                            </div>
                            <span className="font-mono text-[11px] text-slate-700">{sp.roleType}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="font-bold text-slate-900">
                      {isAr ? 'لجنة المناقشة والحكم' : 'Viva Defense Committee'}
                    </h4>
                    {snap.thesis.defenseCommittee.length === 0 ? (
                      <p className="text-slate-500">
                        {isAr ? 'لم يتم حفظ أعضاء لجنة في السجل.' : 'No committee members stored.'}
                      </p>
                    ) : (
                      <ul className="divide-y divide-slate-200 rounded border border-slate-200">
                        {snap.thesis.defenseCommittee.map((dc) => (
                          <li key={dc.id} className="px-3 py-2 flex items-center justify-between gap-2">
                            <div>
                              <div className="font-semibold text-slate-900">
                                {isAr ? dc.memberNameAr : dc.memberNameEn}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isAr ? dc.affiliationAr : dc.affiliationEn}
                              </div>
                            </div>
                            <span className="text-[11px] font-medium text-slate-700">
                              {isAr
                                ? COMMITTEE_ROLE_LABELS[dc.roleLabel].ar
                                : COMMITTEE_ROLE_LABELS[dc.roleLabel].en}
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </>
            ) : (
              <div className="py-8 text-center text-slate-500">
                {isAr
                  ? 'لا توجد بيانات أطروحة مرتبطة بهذا السجل المؤرشف.'
                  : 'No thesis record was associated with this graduated file.'}
              </div>
            )}
          </section>
        )}

        {/* Dossier Tab: Issued Certificates, Attendance & Requests */}
        {dossierTab === 'documents' && (
          <div className="no-print space-y-4">
            <section className="rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-900">
                {isAr
                  ? 'الشهائد والوثائق الرسمية الموثقة في السجل'
                  : 'Issued Official Certificates & Transcripts Snapshot'}
              </div>
              {snap.issuedDocuments.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {isAr ? 'لم تُصدر وثائق إلكترونية قبل الأرشفة.' : 'No issued electronic documents.'}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-start border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-600">
                        <th scope="col" className="py-2 px-3 text-start">{isAr ? 'الرقم التسلسلي' : 'Serial'}</th>
                        <th scope="col" className="py-2 px-3 text-start">{isAr ? 'نوع الوثيقة' : 'Form Type'}</th>
                        <th scope="col" className="py-2 px-3 text-start">{isAr ? 'المرجع' : 'Decree Ref'}</th>
                        <th scope="col" className="py-2 px-3 text-start">{isAr ? 'المُصدر والتاريخ' : 'Issued By & Date'}</th>
                        <th scope="col" className="py-2 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {snap.issuedDocuments.map((doc) => {
                        const lbl = REPORT_FORM_LABELS[doc.formType as ReportFormType];
                        return (
                          <tr key={doc.hash}>
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-900">
                              {doc.serialNo || doc.hash.slice(0, 14)}
                            </td>
                            <td className="py-2.5 px-3 text-slate-800">
                              {lbl ? (isAr ? lbl.ar : lbl.en) : doc.formType}
                            </td>
                            <td className="py-2.5 px-3 font-mono text-slate-700">
                              {doc.decreeRef || '—'}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              {isAr ? doc.issuedByNameAr : doc.issuedByNameEn} ·{' '}
                              <span className="font-mono tabular-nums">
                                {formatDateTimeEn(doc.issuedAt, isAr)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3">
                              {doc.revokedAt ? (
                                <span className="text-red-700 font-medium">
                                  {isAr ? 'ملغاة' : 'Revoked'}
                                </span>
                              ) : doc.isDraftWatermark ? (
                                <span className="text-amber-700 font-medium">
                                  {isAr ? 'مسودة' : 'Draft'}
                                </span>
                              ) : (
                                <span className="text-emerald-700 font-semibold">
                                  {isAr ? 'معتمدة ونافذة' : 'Valid & Official'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="rounded-lg border border-slate-200 bg-white p-4 grid grid-cols-2 md:grid-cols-4 gap-4 text-xs">
              <div>
                <div className="text-[11px] text-slate-500">
                  {isAr ? 'جلسات الحضور المسجلة' : 'Recorded Attendance Sessions'}
                </div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900">
                  {formatNumberEn(snap.attendanceSummary.totalSessionsRecorded)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {isAr ? 'الحضور / التأخير' : 'Present / Late'}
                </div>
                <div className="font-mono tabular-nums text-base font-bold text-emerald-800">
                  {formatNumberEn(snap.attendanceSummary.presentCount)} /{' '}
                  {formatNumberEn(snap.attendanceSummary.lateCount)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {isAr ? 'غياب بعذر / بدون عذر' : 'Excused / Absent'}
                </div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900">
                  {formatNumberEn(snap.attendanceSummary.excusedCount)} /{' '}
                  {formatNumberEn(snap.attendanceSummary.absentCount)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">
                  {isAr ? 'طلبات الأعذار والطلبات الإلكترونية' : 'Excuses Approved / E-Requests'}
                </div>
                <div className="font-mono tabular-nums text-base font-bold text-slate-900">
                  {formatNumberEn(snap.attendanceSummary.excusePetitionsApproved)} /{' '}
                  {formatNumberEn(snap.requests.length)}
                </div>
              </div>
            </section>
          </div>
        )}

        {/* Dossier Tab: Full Lifecycle Chronology */}
        {dossierTab === 'timeline' && (
          <section className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 text-xs font-bold text-slate-900">
              {isAr
                ? 'سجل التحولات اللائحية الكامل المحفوظ من القبول حتى التخرج'
                : 'Complete Preserved Lifecycle Transition Chronology'}
            </div>
            {snap.transitions.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                {isAr ? 'لا توجد تحولات مسجلة.' : 'No transitions recorded.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200">
                {snap.transitions.map((tr) => (
                  <div key={tr.id} className="px-4 py-3 flex flex-wrap items-start justify-between gap-3 text-xs">
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-900">
                        {isAr ? LIFECYCLE_LABELS[tr.fromState]?.ar : LIFECYCLE_LABELS[tr.fromState]?.en}
                        {' → '}
                        {isAr ? LIFECYCLE_LABELS[tr.toState]?.ar : LIFECYCLE_LABELS[tr.toState]?.en}
                      </div>
                      {tr.notes && <div className="text-slate-600">{tr.notes}</div>}
                      <div className="text-[11px] text-slate-500">
                        {isAr ? tr.actorNameAr : tr.actorNameEn} ·{' '}
                        {isAr
                          ? ROLE_LABELS[tr.actorRole as RoleCode]?.ar || tr.actorRole
                          : ROLE_LABELS[tr.actorRole as RoleCode]?.en || tr.actorRole}
                      </div>
                    </div>
                    <div className="text-end font-mono tabular-nums text-[11px] space-y-0.5 shrink-0">
                      <div className="font-semibold text-slate-800">{tr.decreeRef || '—'}</div>
                      <div className="text-slate-500">{formatDateTimeEn(tr.createdAt, isAr)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Print Preview Modal */}
        {actor && (
          <PrintPreviewModal
            isOpen={printPreviewOpen}
            onClose={() => {
              setPrintPreviewOpen(false);
              setPrintModeActive(false);
            }}
            onPrint={() => {
              setPrintModeActive(true);
              window.requestAnimationFrame(() => {
                window.requestAnimationFrame(() => {
                  window.print();
                });
              });
            }}
            title={
              isAr
                ? `معاينة طباعة السجل الأرشيفي الدائم (${activeDossier.archiveRef})`
                : `Print Preview — Permanent Archive Dossier (${activeDossier.archiveRef})`
            }
            subtitle={
              isAr
                ? `${stu.fullNameAr} · ${toEnglishDigits(stu.registrationNo)}`
                : `${stu.fullNameEn} · ${toEnglishDigits(stu.registrationNo)}`
            }
            isAr={isAr}
            sections={printSectionOptions}
            includedSections={printSections}
            onToggleSection={(id) =>
              setPrintSections((prev) => ({
                ...prev,
                [id as ArchivePrintSectionId]: prev[id as ArchivePrintSectionId] === false,
              }))
            }
            onSelectAll={() => setPrintSections(DEFAULT_ARCHIVE_PRINT_SECTIONS)}
            onResetDefault={() => setPrintSections(DEFAULT_ARCHIVE_PRINT_SECTIONS)}
            pageSummaryText={`${activeDossier.archiveRef} · A4`}
          >
            <ArchiveDossierPrintSheet
              dossier={activeDossier}
              isAr={isAr}
              visualIdentity={visualIdentity}
              actorName={isAr ? actor.fullNameAr : actor.fullNameEn}
              actorRoleLabel={
                isAr
                  ? ROLE_LABELS[actor.activeRole]?.ar || actor.activeRole
                  : ROLE_LABELS[actor.activeRole]?.en || actor.activeRole
              }
              generatedAtIso={new Date().toISOString()}
              includedSections={printSections}
              previewMode={true}
            />
          </PrintPreviewModal>
        )}
      </div>
    );
  }

  // =========================================================================
  // Main Archive Workspace (Vault + Pending Archival Queue)
  // =========================================================================
  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-slate-900">
            {isAr
              ? 'أرشيف ملفات الطلبة المتخرجين الدائم'
              : 'Permanent Graduate Student Archive Vault'}
          </h2>
          <p className="text-xs text-slate-500">
            {isAr
              ? 'تجميد وحفظ السجلات الأكاديمية الكاملة للخريجين (المقررات، الدرجات، الأطروحة، المسار، الشهائد) بختم SHA-256 للرجوع إليها مستقبلاً في أي وقت'
              : 'Permanently seal and retrieve complete graduated academic dossiers (transcripts, thesis, viva, lifecycle, certificates) with immutable SHA-256 verification'}
          </p>
        </div>

        <button
          type="button"
          onClick={loadWorkspace}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 shrink-0 ${loading ? 'animate-spin' : ''}`} />
          <span>{isAr ? 'تحديث الأرشيف' : 'Refresh Vault'}</span>
        </button>
      </div>

      {/* Read-Only Governance Notice for QA / Admin */}
      {!canManageArchive && (
        <div className="no-print rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-700 flex items-center gap-2">
          <Lock className="w-4 h-4 text-slate-500 shrink-0" />
          <span>
            {isAr
              ? 'وضع الاطلاع والتدقيق (قراءة فقط): يمكنك البحث، فحص سلامة التوقيع الرقمي SHA-256، طباعة ونسخ الملفات المؤرشفة دون صلاحية إنشاء أرشفة جديدة.'
              : 'Audit Read-Only Mode: you may search records, verify SHA-256 integrity, print A4 dossiers, and export JSON bundles without archival write permissions.'}
          </span>
        </div>
      )}

      {/* Executive 4-KPI Bar (Single-Elevation Bordered Grid) */}
      <div className="no-print grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            {isAr ? 'إجمالي المتخرجين بالنطاق' : 'Total Graduated (Scoped)'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {workspace ? formatNumberEn(workspace.stats.totalGraduated) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {isAr ? 'حالة تخرج نهائي (GRADUATED)' : 'Terminal GRADUATED standing'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            {isAr ? 'ملفات محفوظة دائماً' : 'Permanently Archived'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-emerald-700">
            {workspace ? formatNumberEn(workspace.stats.archivedCount) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {isAr ? 'سجلات مكتملة ومقفلة بالأرشيف' : 'Immutable sealed academic dossiers'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            {isAr ? 'بانتظار الأرشفة الدائمة' : 'Pending Permanent Archival'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-amber-700">
            {workspace ? formatNumberEn(workspace.stats.pendingCount) : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {isAr ? 'متخرجون جاهزون للحفظ الدائم' : 'Graduates awaiting archival seal'}
          </div>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3.5">
          <div className="text-[11px] font-medium text-slate-500">
            {isAr ? 'سلامة التحقق الرقمي SHA-256' : 'SHA-256 Integrity Verified'}
          </div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900">
            {workspace
              ? `${formatNumberEn(workspace.stats.integrityVerifiedCount)}/${formatNumberEn(workspace.stats.archivedCount)}`
              : '—'}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {isAr
              ? `${formatNumberEn(workspace?.stats.certificatesIssuedCount ?? 0)} وثيقة موثقة محفوظة`
              : `${formatNumberEn(workspace?.stats.certificatesIssuedCount ?? 0)} verified docs preserved`}
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {archiveBanner && (
        <div className="no-print rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-emerald-950">
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{isAr ? archiveBanner.messageAr : archiveBanner.messageEn}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {archiveBanner.createdArchiveId && (
              <button
                type="button"
                onClick={() => openDossier(archiveBanner.createdArchiveId!)}
                className="rounded-md border border-emerald-600 bg-white px-2.5 py-1 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
              >
                {isAr ? 'عرض السجل المحفوظ' : 'Open Sealed Dossier'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setArchiveBanner(null)}
              className="text-emerald-700 hover:text-emerald-900 p-1"
              aria-label={isAr ? 'إغلاق' : 'Dismiss'}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {(error || dossierError) && (
        <div className="no-print rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-900 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 text-red-700 shrink-0" />
          <span>{error || dossierError}</span>
        </div>
      )}

      {/* Workspace Tabs + Search & Filter Bar */}
      <div className="no-print rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSubTab('vault')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                subTab === 'vault'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <FolderArchive className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? `سجل الأرشيف الدائم (${formatNumberEn(archivedList.length)})`
                  : `Permanent Archive Vault (${formatNumberEn(archivedList.length)})`}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('pending')}
              className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold border whitespace-nowrap shrink-0 transition-colors ${
                subTab === 'pending'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? `المتخرجون بانتظار الأرشفة (${formatNumberEn(pendingList.length)})`
                  : `Pending Archival Queue (${formatNumberEn(pendingList.length)})`}
              </span>
            </button>
          </div>

          {subTab === 'pending' && canManageArchive && selectedPendingIds.length > 0 && (
            <button
              type="button"
              onClick={() => openArchiveConfirmModal('batch')}
              className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold whitespace-nowrap shrink-0"
            >
              <Archive className="w-3.5 h-3.5 shrink-0" />
              <span>
                {isAr
                  ? `أرشفة المحدد جماعياً (${formatNumberEn(selectedPendingIds.length)})`
                  : `Batch Archive (${formatNumberEn(selectedPendingIds.length)})`}
              </span>
            </button>
          )}
        </div>

        {/* Search & Filters */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-center">
          <div className="md:col-span-5 relative">
            <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
            <input
              type="text"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
              placeholder={
                isAr
                  ? 'بحث بالاسم، رقم القيد، الرقم الوطني، مرجع الأرشيف، أو رمز الصندوق...'
                  : 'Search name, reg. no, national ID, archive ref, or box code...'
              }
              aria-label={
                isAr
                  ? 'بحث بالاسم، رقم القيد، الرقم الوطني، مرجع الأرشيف، أو رمز الصندوق'
                  : 'Search name, reg. no, national ID, archive ref, or box code'
              }
              className="w-full rounded-md border border-slate-300 bg-white ps-8 pe-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500 focus:border-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
            />
          </div>

          <div className="md:col-span-2">
            <SearchableSelect
              value={collegeFilter}
              onChange={(val) => {
                setCollegeFilter(val);
                setProgramFilter('');
              }}
              options={collegeOptions}
              ariaLabel={isAr ? 'تصفية حسب الكلية' : 'Filter by college'}
              placeholder={isAr ? 'الكلية' : 'College'}
            />
          </div>

          <div className="md:col-span-3">
            <SearchableSelect
              value={programFilter}
              onChange={setProgramFilter}
              options={programOptions}
              ariaLabel={isAr ? 'تصفية حسب البرنامج العلمي' : 'Filter by program'}
              placeholder={isAr ? 'البرنامج العلمي' : 'Program'}
            />
          </div>

          <div className="md:col-span-2 flex items-center gap-2">
            <div className="flex-1 min-w-0">
              <SearchableSelect
                value={trackFilter}
                onChange={setTrackFilter}
                options={trackOptions}
                ariaLabel={isAr ? 'تصفية حسب المسار' : 'Filter by track'}
                placeholder={isAr ? 'المسار' : 'Track'}
              />
            </div>
            {hasFilters && (
              <button
                type="button"
                onClick={resetFilters}
                aria-label={isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}
                title={isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}
                className="rounded-md border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-50 shrink-0"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="divide-y divide-slate-200">
            {[0, 1, 2].map((i) => (
              <div key={i} className="h-12 px-4 flex items-center justify-between animate-pulse">
                <div className="h-3 w-48 rounded bg-slate-200" />
                <div className="h-3 w-32 rounded bg-slate-200" />
                <div className="h-3 w-24 rounded bg-slate-200" />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Sub-tab 1: Permanent Archive Vault */}
      {!loading && subTab === 'vault' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          {archivedList.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <FolderArchive className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-800">
                {hasFilters
                  ? isAr
                    ? 'لا توجد ملفات مؤرشفة تطابق معايير البحث الحالية'
                    : 'No archived graduate dossiers match your current filters'
                  : isAr
                    ? 'لا توجد ملفات محفوظة في الأرشيف الدائم بعد'
                    : 'No graduate records permanently archived yet'}
              </div>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {hasFilters
                  ? isAr
                    ? 'جرب تعديل عبارة البحث أو مسح الفلاتر لاستعراض جميع الملفات.'
                    : 'Try adjusting your search query or clearing active filters.'
                  : isAr
                    ? 'انتقل إلى قائمة المتخرجين بانتظار الأرشفة لتجميد وحفظ السجلات الأكاديمية الكاملة بشكل دائم.'
                    : 'Switch to the Pending Archival Queue to permanently seal graduated student academic dossiers.'}
              </p>
              <div className="pt-2 flex justify-center gap-2">
                {hasFilters ? (
                  <button
                    type="button"
                    onClick={resetFilters}
                    className="rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    {isAr ? 'مسح الفلاتر' : 'Reset Filters'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setSubTab('pending')}
                    className="btn-brand px-3.5 py-1.5 text-xs font-medium"
                  >
                    {isAr ? 'عرض المتخرجين بانتظار الأرشفة' : 'Open Pending Queue'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'مرجع الأرشيف' : 'Archive Ref'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'الخريج ورقم القيد' : 'Graduate & IDs'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'البرنامج والكلية' : 'Program & College'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                      {isAr ? 'المعدل / الوحدات' : 'GPA / Credits'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'الحفظ الورقي والتاريخ' : 'Storage & Archived'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'سلامة الختم' : 'Integrity'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                      {isAr ? 'السجل الدائم' : 'Dossier'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {archivedList.map((rec: GraduatedArchiveSummary) => (
                    <tr
                      key={rec.id}
                      onClick={() => openDossier(rec.id)}
                      onKeyDown={(e) => {
                        if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault();
                          openDossier(rec.id);
                        }
                      }}
                      className="hover:bg-slate-50 cursor-pointer transition-colors"
                    >
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-mono font-bold text-slate-900">{rec.archiveRef}</div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500">
                          {rec.graduationDecreeRef || '—'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-semibold text-slate-900">
                          {isAr ? rec.fullNameAr : rec.fullNameEn}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500">
                          {toEnglishDigits(rec.registrationNo)} · {toEnglishDigits(rec.nationalId)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-medium text-slate-900">
                          {isAr ? rec.programNameAr : rec.programNameEn}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {isAr ? rec.collegeNameAr : rec.collegeNameEn} ·{' '}
                          {isAr ? rec.departmentNameAr : rec.departmentNameEn}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top text-end font-mono tabular-nums">
                        <div className="font-bold text-slate-900">
                          {formatNumberEn(rec.cumulativeGpa, {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                          %
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {formatNumberEn(rec.earnedCredits)}/{formatNumberEn(rec.requiredCredits)}{' '}
                          {isAr ? 'و' : 'cr'} · {formatNumberEn(rec.coursesCount)}{' '}
                          {isAr ? 'مقرر' : 'crs'}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <div className="font-mono text-[11px] text-slate-800">
                          {rec.archiveBoxCode || (isAr ? 'رقمي فقط' : 'Digital Only')}
                        </div>
                        <div className="font-mono tabular-nums text-[11px] text-slate-500">
                          {formatDateEn(rec.archivedAt, isAr)}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 align-top">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${
                            rec.integrityVerified ? 'text-emerald-700' : 'text-red-700'
                          }`}
                        >
                          <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {rec.integrityVerified
                              ? isAr
                                ? 'سليم SHA-256'
                                : 'SHA-256 Valid'
                              : isAr
                                ? 'تعارض'
                                : 'Mismatch'}
                          </span>
                        </span>
                      </td>
                      <td className="py-2.5 px-3 align-top text-end">
                        <button
                          type="button"
                          disabled={dossierLoading}
                          onClick={(e) => {
                            e.stopPropagation();
                            openDossier(rec.id);
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                        >
                          {isAr ? 'فتح السجل الدائم' : 'Open Dossier'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Sub-tab 2: Pending Archival Queue */}
      {!loading && subTab === 'pending' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          {pendingList.length === 0 ? (
            <div className="p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-700 mx-auto" aria-hidden="true" />
              <div className="text-sm font-semibold text-slate-900">
                {hasFilters
                  ? isAr
                    ? 'لا يوجد متخرجون بانتظار الأرشفة ضمن الفلاتر المحددة'
                    : 'No pending graduated files match current filters'
                  : isAr
                    ? 'تمت أرشفة جميع ملفات الطلبة المتخرجين في هذا النطاق بنجاح'
                    : 'All graduated student records in this scope are permanently archived'}
              </div>
              <p className="text-xs text-slate-500">
                {isAr
                  ? 'أي طالب تتم ترقيته لاحقاً إلى حالة (متخرج وممنوح الدرجة GRADUATED) سيظهر هنا تلقائياً للحفظ الدائم.'
                  : 'Any student later conferred terminal GRADUATED status will appear here for permanent archival.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-[11px] text-slate-600">
                    {canManageArchive && (
                      <th scope="col" className="py-2.5 px-3 w-8">
                        <input
                          type="checkbox"
                          checked={allPendingSelected}
                          onChange={(e) =>
                            setSelectedPendingIds(
                              e.target.checked ? pendingList.map((p) => p.studentId) : []
                            )
                          }
                          aria-label={isAr ? 'تحديد الكل' : 'Select All'}
                          className="rounded border-slate-300"
                        />
                      </th>
                    )}
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'الخريج ورقم القيد' : 'Graduate & IDs'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'البرنامج والكلية' : 'Program & College'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                      {isAr ? 'المعدل / الوحدات' : 'GPA / Credits'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-semibold">
                      {isAr ? 'جاهزية السجل والدرجات' : 'Academic Completeness'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-end font-semibold">
                      {isAr ? 'إجراء الأرشفة' : 'Archive Action'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {pendingList.map((p) => {
                    const checked = selectedPendingIds.includes(p.studentId);
                    return (
                      <tr key={p.studentId} className="hover:bg-slate-50/80">
                        {canManageArchive && (
                          <td className="py-2.5 px-3 align-top">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) =>
                                setSelectedPendingIds((prev) =>
                                  e.target.checked
                                    ? [...prev, p.studentId]
                                    : prev.filter((id) => id !== p.studentId)
                                )
                              }
                              aria-label={isAr ? p.fullNameAr : p.fullNameEn}
                              className="rounded border-slate-300 mt-0.5"
                            />
                          </td>
                        )}
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-semibold text-slate-900">
                            {isAr ? p.fullNameAr : p.fullNameEn}
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-500">
                            {toEnglishDigits(p.registrationNo)} · {toEnglishDigits(p.nationalId)}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top">
                          <div className="font-medium text-slate-900">
                            {isAr ? p.programNameAr : p.programNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? p.collegeNameAr : p.collegeNameEn} ·{' '}
                            {isAr ? p.departmentNameAr : p.departmentNameEn}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-end font-mono tabular-nums">
                          <div className="font-bold text-slate-900">
                            {formatNumberEn(p.cumulativeGpa, {
                              minimumFractionDigits: 2,
                              maximumFractionDigits: 2,
                            })}
                            %
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {formatNumberEn(p.earnedCredits)}/{formatNumberEn(p.requiredCredits)}{' '}
                            {isAr ? 'وحدة' : 'cr'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-[11px] space-y-0.5">
                          <div className="text-slate-700">
                            {isAr ? 'المقررات المقفلة: ' : 'Locked Grades: '}
                            <span className="font-mono tabular-nums font-semibold">
                              {formatNumberEn(p.lockedCoursesCount)}/
                              {formatNumberEn(p.totalCoursesCount)}
                            </span>
                            {p.graduationCertSerialNo ? (
                              <>
                                {' · '}
                                <span className="font-mono text-emerald-700">
                                  {p.graduationCertSerialNo}
                                </span>
                              </>
                            ) : null}
                          </div>
                          <div className="text-slate-500 truncate max-w-xs">
                            {p.thesisTitleAr || p.thesisTitleEn
                              ? isAr
                                ? p.thesisTitleAr
                                : p.thesisTitleEn
                              : isAr
                                ? 'بدون أطروحة مسجلة'
                                : 'No thesis recorded'}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 align-top text-end">
                          {canManageArchive ? (
                            <button
                              type="button"
                              onClick={() => openArchiveConfirmModal('single', p)}
                              className="btn-brand inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium whitespace-nowrap"
                            >
                              <Archive className="w-3.5 h-3.5 shrink-0" />
                              <span>{isAr ? 'أرشفة وحفظ دائم' : 'Archive Permanently'}</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-slate-600">
                              {isAr ? 'قراءة فقط' : 'Read-Only'}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Archive Seal Confirmation Modal */}
      {archiveModalTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="archive-seal-modal-title"
          onClick={(e) => {
            if (e.target === e.currentTarget && !archivingBusy) {
              setArchiveModalTarget(null);
            }
          }}
          className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
        >
          <form
            onSubmit={handleConfirmArchive}
            className="w-full max-w-lg rounded-t-2xl sm:rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between gap-3 bg-slate-50">
              <div className="flex items-center gap-2.5 min-w-0">
                <Archive className="w-5 h-5 text-emerald-700 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <h3 id="archive-seal-modal-title" className="text-sm font-bold text-slate-900 truncate">
                    {archiveModalTarget.mode === 'single'
                      ? isAr
                        ? 'تأكيد الأرشفة الدائمة لملف الخريج'
                        : 'Confirm Permanent Graduate Archival'
                      : isAr
                        ? `تأكيد الأرشفة الدائمة الجماعية (${formatNumberEn(archiveModalTarget.studentIds.length)} ملفات)`
                        : `Confirm Batch Permanent Archival (${formatNumberEn(archiveModalTarget.studentIds.length)} files)`}
                  </h3>
                  <p className="text-[11px] text-slate-600 truncate">
                    {archiveModalTarget.student
                      ? `${isAr ? archiveModalTarget.student.fullNameAr : archiveModalTarget.student.fullNameEn} · ${toEnglishDigits(archiveModalTarget.student.registrationNo)}`
                      : isAr
                        ? 'سيتم تجميد السجل الأكاديمي الكامل وختمه رقمياً بصيغة غير قابلة للتعديل'
                        : 'Complete academic snapshots will be permanently sealed with SHA-256 digests'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={archivingBusy}
                onClick={() => setArchiveModalTarget(null)}
                aria-label={isAr ? 'إغلاق نافذة التأكيد' : 'Close archive confirmation dialog'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            <div className="p-5 space-y-3 text-xs">
              {archiveActionError && (
                <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-red-900">
                  {archiveActionError}
                </div>
              )}

              <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-700">
                {isAr
                  ? 'يشمل الحفظ الدائم: بيانات القيد والهوية، كشف الدرجات الكامل (الأساسية والاستدراكية)، بيانات الرسالة والإشراف والمناقشة، الشهائد الصادرة، وسجل المسار الزمني كاملاً مع توقيع SHA-256.'
                  : 'Permanent capture includes: identity & program profile, full transcript, thesis & defense committee, issued certificates, attendance summary, and complete transition history sealed by SHA-256.'}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="archive-modal-box" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'رمز الصندوق / الحافظة الورقية (اختياري)' : 'Physical Box Code (Optional)'}
                  </label>
                  <input
                    id="archive-modal-box"
                    type="text"
                    value={modalBoxCode}
                    onChange={(e) => setModalBoxCode(e.target.value)}
                    placeholder={isAr ? 'رمز الصندوق / الحافظة' : 'Box / Folder Code'}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="archive-modal-location" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'موقع الحفظ / الخزانة (اختياري)' : 'Vault / Shelf Location (Optional)'}
                  </label>
                  <input
                    id="archive-modal-location"
                    type="text"
                    value={modalLocation}
                    onChange={(e) => setModalLocation(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="archive-modal-notes" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات الأرشفة والتدقيق (اختياري)' : 'Archival Verification Notes (Optional)'}
                </label>
                <textarea
                  id="archive-modal-notes"
                  rows={2}
                  value={modalNotes}
                  onChange={(e) => setModalNotes(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-1.5 text-xs"
                />
              </div>
            </div>

            <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex justify-end gap-2">
              <button
                type="button"
                disabled={archivingBusy}
                onClick={() => setArchiveModalTarget(null)}
                className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="submit"
                disabled={archivingBusy}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
              >
                <Archive className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {archivingBusy
                    ? isAr
                      ? 'جاري التجميد والحفظ...'
                      : 'Sealing & Archiving...'
                    : isAr
                      ? 'تأكيد الحفظ الدائم في الأرشيف'
                      : 'Seal & Archive Permanently'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
