import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Award,
  Ban,
  Camera,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FileDown,
  Layers,
  Loader2,
  MessageCircle,
  PackageCheck,
  Printer,
  QrCode,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { CourseResultsPrintSheet } from './CourseResultsPrintSheet';
import {
  DEGREE_TRACK_LABELS,
  LIFECYCLE_LABELS,
  MASTERS_MIDTERM_EVAL_LABELS,
  REPORT_FORM_LABELS,
  UI_TEXT,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  AcademicParameters,
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  DefenseVerdict,
  DegreeTrack,
  DocumentQrLookupPayload,
  GradeRow,
  GraduationEligibilityStatus,
  GraduationPackageIssuedPayload,
  GraduationPipelineResponse,
  IssuedDocumentSummary,
  PublicVerifyResult,
  ReportFormMeta,
  ReportFormType,
  RoleCode,
  StudentLifecycleState,
  StudentRecord,
  VerifiedDocumentPayload,
} from '../../types/sis';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';
import { AnimatedTaskCheckmark } from '../ui/MicroInteractions';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { computeGpaLetterGrade, computeLetterGrade } from '../../utils/grades';
import { formatDateEn, formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { getDepartmentHeadSignatory, OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { DocumentReissuePanel } from './DocumentReissuePanel';
import { DocumentVerifierPanel } from './DocumentVerifierPanel';
import { ReportQrScannerOverlay } from './ReportQrScannerOverlay';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from './PrintPreviewModal';
import {
  buildOfficialReportPdfFileName,
  exportOfficialDocumentsToA4Pdf,
} from '../../utils/officialPdfExport';
import { downloadCsv } from '../../utils/export';
import { ReportsDataExtractsPanel } from './ReportsDataExtractsPanel';

type OfficialDocSectionId =
  | 'letterhead'
  | 'title'
  | 'identity'
  | 'body'
  | 'footer'
  | 'pageNumbers';

const DEFAULT_OFFICIAL_DOC_SECTIONS: Record<OfficialDocSectionId, boolean> = {
  letterhead: true,
  title: true,
  identity: true,
  body: true,
  footer: true,
  pageNumbers: true,
};

interface OfficialReportsConsoleProps {
  students: StudentRecord[];
  selectedStudentId: string;
  onSelectStudent: (id: string) => void;
  initialFormType?: ReportFormType;
  onDataChanged?: () => void;
}

const ORDERED_REPORT_FORMS: ReportFormType[] = [
  'graduation_certificate',
  'official_transcript',
  'enrollment_certificate',
  'thesis_proposal_form',
  'periodic_progress_report',
  'defense_committee_formation',
  'defense_verdict_minutes',
  'suspension_request_form',
  'course_withdrawal_form',
  'incomplete_course_form',
  'file_withdrawal_form',
];

const ALLOWED_FORM_TYPES_BY_ROLE: Record<string, Set<ReportFormType>> = {
  [RoleCode.GRADUATE_STUDENT]: new Set([
    'official_transcript',
    'enrollment_certificate',
    'suspension_request_form',
    'course_withdrawal_form',
    'incomplete_course_form',
    'file_withdrawal_form',
  ]),
  [RoleCode.ACADEMIC_SUPERVISOR]: new Set([
    'thesis_proposal_form',
    'periodic_progress_report',
  ]),
  [RoleCode.DEFENSE_COMMITTEE]: new Set([
    'defense_committee_formation',
    'defense_verdict_minutes',
  ]),
  [RoleCode.HEAD_OF_DEPARTMENT]: new Set([
    'enrollment_certificate',
    'thesis_proposal_form',
    'periodic_progress_report',
    'defense_committee_formation',
    'suspension_request_form',
    'course_withdrawal_form',
    'incomplete_course_form',
  ]),
  [RoleCode.GRAD_REGISTRAR]: new Set(ORDERED_REPORT_FORMS),
  [RoleCode.COLLEGE_DEAN_GRAD_CHAIR]: new Set(ORDERED_REPORT_FORMS),
  [RoleCode.UNIVERSITY_GRAD_DIRECTOR]: new Set(ORDERED_REPORT_FORMS),
  [RoleCode.UNIVERSITY_VP_ACADEMIC]: new Set(ORDERED_REPORT_FORMS),
};

function computeAppreciationBilingual(
  gpa: number | 'MASKED_FINANCIAL_HOLD',
  thresholds?: AcademicParameters
): { ar: string; en: string } {
  if (typeof gpa !== 'number') {
    return { ar: 'محجوب مالياً', en: 'Financially Masked' };
  }
  const excellent = thresholds?.excellentMin ?? 85;
  const veryGood = thresholds?.veryGoodMin ?? 75;
  const good = thresholds?.goodMin ?? 65;
  const pass = thresholds?.minCoursePassGrade ?? 50;
  if (gpa >= excellent) return { ar: 'ممتاز', en: 'Excellent' };
  if (gpa >= veryGood) return { ar: 'جيد جداً', en: 'Very Good' };
  if (gpa >= good) return { ar: 'جيد', en: 'Good' };
  if (gpa >= pass) return { ar: 'مقبول', en: 'Pass' };
  return { ar: 'ضعيف / دون الحد الأدنى', en: 'Below Standing' };
}

export const OfficialReportsConsole: React.FC<OfficialReportsConsoleProps> = ({
  students,
  selectedStudentId,
  onSelectStudent,
  initialFormType,
  onDataChanged,
}) => {
  const { locale, actor, apiFetch, visualIdentity, publicData } = useAuth();
  const t = UI_TEXT[locale];
  const isAr = locale === 'ar-LY';

  const [formType, setFormType] = useState<ReportFormType>(
    initialFormType || 'official_transcript'
  );
  const [issuedDoc, setIssuedDoc] = useState<VerifiedDocumentPayload | null>(null);
  const [reissuedPairDocs, setReissuedPairDocs] = useState<VerifiedDocumentPayload[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedVerifyUrl, setCopiedVerifyUrl] = useState(false);
  const [inlineSheetExpanded, setInlineSheetExpanded] = useState(true);

  // 5-Condition Statutory Graduation Issuance Eligibility & Clearance state
  const [eligibility, setEligibility] = useState<GraduationEligibilityStatus | null>(null);
  const [eligibilityLoading, setEligibilityLoading] = useState(false);
  const [clearanceBusy, setClearanceBusy] = useState(false);
  const [clearanceDecreeRef, setClearanceDecreeRef] = useState('');
  const [clearanceNotes, setClearanceNotes] = useState('');
  const [clearanceFeedback, setClearanceFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);
  const lastSavedClearanceSigRef = useRef<string | null>(null);

  // Graduation Readiness Pipeline & Atomic Package Issuance state
  const [pipelineData, setPipelineData] = useState<GraduationPipelineResponse | null>(null);
  const [pipelineLoading, setPipelineLoading] = useState(false);
  const [packageBusy, setPackageBusy] = useState(false);
  const [packageAutoArchive, setPackageAutoArchive] = useState(false);
  const [packageNotice, setPackageNotice] = useState<string>('');

  // External verification trigger fed into DocumentVerifierPanel
  const [verifyExternalToken, setVerifyExternalToken] = useState<string | undefined>(undefined);
  const [qrScannerOverlayOpen, setQrScannerOverlayOpen] = useState(false);
  const [showCourseResultsSheet, setShowCourseResultsSheet] = useState(false);
  const [overlayVerificationResult, setOverlayVerificationResult] = useState<{
    result: PublicVerifyResult;
    token: string;
  } | null>(null);

  // Registry "View QR" modal state
  const [qrInspectModal, setQrInspectModal] = useState<DocumentQrLookupPayload | null>(null);
  const [qrInspectLoading, setQrInspectLoading] = useState(false);
  const [copiedModalUrl, setCopiedModalUrl] = useState(false);

  // Issued Documents Registry state
  const [registryDocs, setRegistryDocs] = useState<IssuedDocumentSummary[]>([]);
  const [registryLoading, setRegistryLoading] = useState(false);
  const [registryError, setRegistryError] = useState('');
  const [registrySearch, setRegistrySearch] = useState('');
  const [registryFormFilter, setRegistryFormFilter] = useState<string>('');
  const [registryStatusFilter, setRegistryStatusFilter] = useState<
    'ALL' | 'VALID' | 'DRAFT' | 'REVOKED'
  >('ALL');
  const [registryDateFrom, setRegistryDateFrom] = useState('');
  const [registryDateTo, setRegistryDateTo] = useState('');
  const [registryExportFeedback, setRegistryExportFeedback] = useState('');

  // Recent Batch Reports History state
  const [batchHistoryDocs, setBatchHistoryDocs] = useState<IssuedDocumentSummary[]>([]);
  const [batchHistoryLoading, setBatchHistoryLoading] = useState(false);
  const [batchHistoryError, setBatchHistoryError] = useState('');
  const [batchHistoryExpanded, setBatchHistoryExpanded] = useState(false);
  const [copiedBatchDocId, setCopiedBatchDocId] = useState<string | null>(null);

  // Revocation inline panel state
  const [revokeTarget, setRevokeTarget] = useState<IssuedDocumentSummary | null>(null);
  const [revokeReason, setRevokeReason] = useState('');
  const [revokeBusy, setRevokeBusy] = useState(false);

  // Print Preview modal state
  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [officialPrintSections, setOfficialPrintSections] = useState<
    Record<OfficialDocSectionId, boolean>
  >(DEFAULT_OFFICIAL_DOC_SECTIONS);

  // Direct A4 PDF export state & off-screen capture ref
  const [pdfExportBusy, setPdfExportBusy] = useState(false);
  const [pdfExportingHash, setPdfExportingHash] = useState<string | null>(null);
  const [pdfFeedback, setPdfFeedback] = useState('');
  const [pdfRenderTargetDocs, setPdfRenderTargetDocs] = useState<VerifiedDocumentPayload[]>([]);
  const [lastIssuedSignature, setLastIssuedSignature] = useState<string>('');
  const pdfExportContainerRef = useRef<HTMLDivElement | null>(null);

  // Contextual metadata inputs for Forms 08-11 (Suspension, Withdrawal, Incomplete, File Withdrawal)
  const [studentEnrollments, setStudentEnrollments] = useState<GradeRow[]>([]);
  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [formTermCode, setFormTermCode] = useState<string>(publicData?.activeTerm?.code || '');
  const [formCourseId, setFormCourseId] = useState<string>('');
  const [formWithdrawalScope, setFormWithdrawalScope] = useState<'COURSE' | 'SEMESTER'>('COURSE');
  const [formSuspensionTerms, setFormSuspensionTerms] = useState<number>(1);
  const [formIncompleteDeadline, setFormIncompleteDeadline] = useState<string>('');
  const [formReason, setFormReason] = useState<string>('');
  const [formClearanceNotes, setFormClearanceNotes] = useState<string>('');

  useEffect(() => {
    if (initialFormType && initialFormType !== 'course_results_roster') {
      setFormType(initialFormType);
    }
  }, [initialFormType]);

  const isStudentDraftViewer =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT ||
    actor?.activeRoleMeta?.baseRoleCode === RoleCode.GRADUATE_STUDENT;

  const canIssueOrRevoke =
    Boolean(actor) &&
    actor?.activeRole !== RoleCode.QUALITY_ASSURANCE_OFFICER &&
    Boolean(actor?.effectivePermissions?.includes(
      isStudentDraftViewer ? 'STUDENT_DRAFT_REPORT_VIEW' : 'OFFICIAL_REPORT_ISSUE'
    ));

  const canRevokeDocs =
    Boolean(actor) &&
    actor?.activeRole !== RoleCode.QUALITY_ASSURANCE_OFFICER &&
    actor?.activeRole !== RoleCode.GRADUATE_STUDENT;

  const canManageGraduationClearance =
    Boolean(actor) &&
    !actor?.activeRoleMeta?.isReadOnly &&
    actor?.activeRole !== RoleCode.GRADUATE_STUDENT &&
    Boolean(actor?.effectivePermissions?.includes('GRADUATION_CLEARANCE_MANAGE'));

  const canIssueGraduationPackage =
    Boolean(actor) &&
    !actor?.activeRoleMeta?.isReadOnly &&
    Boolean(actor?.effectivePermissions?.includes('OFFICIAL_REPORT_ISSUE')) &&
    [
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.GRAD_REGISTRAR,
    ].includes((actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole) as RoleCode);

  const canManageGraduateArchive =
    Boolean(actor) &&
    !actor?.activeRoleMeta?.isReadOnly &&
    Boolean(actor?.effectivePermissions?.includes('GRADUATE_ARCHIVE_MANAGE')) &&
    [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR].includes(
      (actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole) as RoleCode
    );

  const canViewGraduationPipeline =
    Boolean(actor) &&
    actor?.activeRole !== RoleCode.GRADUATE_STUDENT &&
    [
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
      RoleCode.SYSTEM_ADMIN,
    ].includes((actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole) as RoleCode);

  const isRestrictedGradForm =
    formType === 'graduation_certificate' || formType === 'official_transcript';

  const loadBatchHistory = useCallback(async () => {
    if (!actor || actor.activeRole === RoleCode.GRADUATE_STUDENT) return;
    setBatchHistoryLoading(true);
    setBatchHistoryError('');
    const res = await apiFetch<{ documents: IssuedDocumentSummary[] }>(
      '/api/v1/grad-studies/reports/issued?formTypes=batch_student_profiles,course_results_roster&limit=15'
    );
    setBatchHistoryLoading(false);
    if (!res.ok) {
      setBatchHistoryError(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل سجل التقارير المجمّعة.' : 'Failed to load recent batch reports.')
      );
      return;
    }
    setBatchHistoryDocs(res.data.documents);
  }, [actor, apiFetch, isAr]);

  const registryInvalidDateOrder = Boolean(
    registryDateFrom && registryDateTo && registryDateFrom > registryDateTo
  );

  const loadIssuedRegistry = useCallback(async () => {
    if (!actor || registryInvalidDateOrder) return;
    setRegistryLoading(true);
    setRegistryError('');
    const params = new URLSearchParams();
    params.set('limit', '100');
    if (registryDateFrom) params.set('dateFrom', registryDateFrom);
    if (registryDateTo) params.set('dateTo', registryDateTo);
    const res = await apiFetch<{ documents: IssuedDocumentSummary[] }>(
      `/api/v1/grad-studies/reports/issued?${params.toString()}`
    );
    setRegistryLoading(false);
    if (!res.ok) {
      setRegistryError(
        res.errorMessage ||
          (isAr ? 'تعذر تحميل سجل الوثائق المصدرة.' : 'Failed to load issued documents registry.')
      );
      return;
    }
    setRegistryDocs(res.data.documents);
  }, [actor, apiFetch, isAr, registryDateFrom, registryDateTo, registryInvalidDateOrder]);

  const loadGraduationPipeline = useCallback(async () => {
    if (!actor || !canViewGraduationPipeline) {
      setPipelineData(null);
      return;
    }
    setPipelineLoading(true);
    const res = await apiFetch<GraduationPipelineResponse>(
      '/api/v1/grad-studies/reports/graduation-pipeline'
    );
    setPipelineLoading(false);
    if (res.ok) {
      setPipelineData(res.data);
    }
  }, [actor, apiFetch, canViewGraduationPipeline]);

  useEffect(() => {
    loadIssuedRegistry();
    loadBatchHistory();
    void loadGraduationPipeline();
  }, [loadBatchHistory, loadGraduationPipeline, loadIssuedRegistry]);

  // Fetch global governed academic terms once per actor session (decoupled from student switches)
  useEffect(() => {
    if (!actor) return;
    let cancelled = false;
    apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms').then((termRes) => {
      if (cancelled || !termRes.ok) return;
      const tList = termRes.data.terms ?? [];
      setGovernedTerms(tList);
      const defaultTerm = termRes.data.currentTerm?.code || tList[0]?.code || '';
      if (defaultTerm) {
        setFormTermCode((prev) =>
          prev && tList.some((tm) => tm.code === prev) ? prev : defaultTerm
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [actor, apiFetch]);

  useEffect(() => {
    if (!actor || !selectedStudentId || !students.some((s) => s.id === selectedStudentId)) {
      setStudentEnrollments([]);
      return;
    }
    let cancelled = false;
    apiFetch<{ enrollments: GradeRow[] }>(
      `/api/v1/grad-studies/students/${selectedStudentId}/transcript-summary`
    ).then((sumRes) => {
      if (cancelled || !sumRes.ok) return;
      const list = sumRes.data.enrollments ?? [];
      setStudentEnrollments(list);
      setFormCourseId((prev) =>
        prev && list.some((g) => g.courseId === prev) ? prev : list[0]?.courseId || ''
      );
    });
    return () => {
      cancelled = true;
    };
  }, [actor, apiFetch, selectedStudentId, students]);

  const allowedFormTypes = useMemo(() => {
    const effRole = actor?.activeRoleMeta?.baseRoleCode || actor?.activeRole || '';
    const allowedSet = ALLOWED_FORM_TYPES_BY_ROLE[effRole];
    if (!allowedSet) {
      return actor?.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
        actor?.activeRoleMeta?.isReadOnly
        ? ORDERED_REPORT_FORMS
        : [];
    }
    return ORDERED_REPORT_FORMS.filter((ft) => allowedSet.has(ft));
  }, [actor?.activeRole, actor?.activeRoleMeta?.baseRoleCode, actor?.activeRoleMeta?.isReadOnly]);

  useEffect(() => {
    if (allowedFormTypes.length > 0 && !allowedFormTypes.includes(formType)) {
      setFormType(allowedFormTypes[0]);
    }
  }, [allowedFormTypes, formType]);

  const reportFormOptions: SearchableOption[] = useMemo(
    () =>
      allowedFormTypes.map((ft) => ({
        value: ft,
        code:
          ft === 'graduation_certificate' || ft === 'enrollment_certificate'
            ? isAr
              ? 'شهادة / إفادة'
              : 'CERTIFICATE'
            : ft === 'official_transcript'
              ? isAr
                ? 'كشف درجات'
                : 'TRANSCRIPT'
              : ft === 'suspension_request_form' ||
                  ft === 'course_withdrawal_form' ||
                  ft === 'incomplete_course_form' ||
                  ft === 'file_withdrawal_form'
                ? isAr
                  ? 'شؤون القيد'
                  : 'REGISTRATION'
                : isAr
                  ? 'نموذج 501'
                  : 'DECREE 501',
        label: isAr ? REPORT_FORM_LABELS[ft].ar : REPORT_FORM_LABELS[ft].en,
        sublabel: isAr ? REPORT_FORM_LABELS[ft].en : REPORT_FORM_LABELS[ft].ar,
        keywords: `${ft} ${REPORT_FORM_LABELS[ft].ar} ${REPORT_FORM_LABELS[ft].en}`,
      })),
    [allowedFormTypes, isAr]
  );

  const registryFormFilterOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? 'كل أنواع الوثائق' : 'All Document Types' },
      ...(Object.keys(REPORT_FORM_LABELS) as ReportFormType[]).map((ft) => ({
        value: ft,
        label: isAr ? REPORT_FORM_LABELS[ft].ar : REPORT_FORM_LABELS[ft].en,
      })),
    ],
    [isAr]
  );

  const studentOptions: SearchableOption[] = useMemo(
    () =>
      students.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: `${isAr ? s.programNameAr : s.programNameEn} · ${
          isAr
            ? LIFECYCLE_LABELS[s.currentState]?.ar
            : LIFECYCLE_LABELS[s.currentState]?.en
        }`,
        group: isAr
          ? DEGREE_TRACK_LABELS[s.degreeTrack]?.ar
          : DEGREE_TRACK_LABELS[s.degreeTrack]?.en,
        keywords: `${s.fullNameAr} ${s.fullNameEn} ${s.nationalId} ${s.departmentNameAr} ${s.departmentNameEn}`,
      })),
    [isAr, students]
  );

  const filteredRegistryDocs = useMemo(() => {
    if (registryInvalidDateOrder) return [];
    const q = registrySearch.trim().toLowerCase();
    return registryDocs.filter((doc) => {
      if (registryFormFilter && doc.formType !== registryFormFilter) return false;
      if (registryStatusFilter === 'REVOKED' && !doc.revokedAt) return false;
      if (registryStatusFilter === 'DRAFT' && (doc.revokedAt || !doc.isDraftWatermark)) {
        return false;
      }
      if (registryStatusFilter === 'VALID' && (doc.revokedAt || doc.isDraftWatermark)) {
        return false;
      }
      const issuedDay = (doc.issuedAt || '').slice(0, 10);
      if (registryDateFrom && (!issuedDay || issuedDay < registryDateFrom)) return false;
      if (registryDateTo && (!issuedDay || issuedDay > registryDateTo)) return false;
      if (!q) return true;
      return [
        doc.serialNo,
        doc.hash,
        doc.registrationNo,
        doc.studentNameAr,
        doc.studentNameEn,
        doc.courseCode,
        doc.courseTitleAr,
        doc.courseTitleEn,
        doc.decreeRef,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [
    registryDateFrom,
    registryDateTo,
    registryDocs,
    registryFormFilter,
    registryInvalidDateOrder,
    registrySearch,
    registryStatusFilter,
  ]);

  const handleExportIssuedRegistryCsv = useCallback(() => {
    if (filteredRegistryDocs.length === 0) return;
    const headers = isAr
      ? [
          'الرقم المتسلسل',
          'بصمة التحقق SHA-256',
          'نوع الوثيقة',
          'المستفيد / المقرر',
          'رقم القيد',
          'الحالة',
          'تاريخ الإصدار',
          'رقم القرار',
          'مرات التحقق',
        ]
      : [
          'Serial No',
          'SHA-256 Hash',
          'Document Form',
          'Student / Course / Scope',
          'Registration No',
          'Status',
          'Issued At',
          'Decree Ref',
          'DB Checks',
        ];
    const rows = filteredRegistryDocs.map((doc) => {
      const formLabel = isAr
        ? REPORT_FORM_LABELS[doc.formType]?.ar ?? doc.formType
        : REPORT_FORM_LABELS[doc.formType]?.en ?? doc.formType;
      const subjectLabel =
        doc.studentNameAr || doc.studentNameEn
          ? isAr
            ? doc.studentNameAr || doc.studentNameEn || '—'
            : doc.studentNameEn || doc.studentNameAr || '—'
          : doc.courseCode
            ? `${doc.courseCode} — ${isAr ? doc.courseTitleAr || '' : doc.courseTitleEn || ''}`
            : (isAr ? doc.batchTargetSummaryAr : doc.batchTargetSummaryEn) || '—';
      const statusLabel = doc.revokedAt
        ? isAr
          ? 'ملغاة'
          : 'Revoked'
        : doc.isDraftWatermark
          ? isAr
            ? 'مسودة'
            : 'Draft'
          : isAr
            ? 'معتمد وصالح'
            : 'Certified Valid';
      return [
        doc.serialNo || '—',
        doc.hash,
        formLabel,
        subjectLabel,
        doc.registrationNo || '—',
        statusLabel,
        doc.issuedAt,
        doc.decreeRef || '—',
        String(doc.verificationCount ?? 0),
      ];
    });
    const stamp = new Date().toISOString().slice(0, 10);
    downloadCsv(headers, rows, `issued-documents-registry-${stamp}.csv`, {
      englishDigits: true,
    });
    setRegistryExportFeedback(
      isAr
        ? `تم تصدير ${formatNumberEn(filteredRegistryDocs.length)} وثيقة إلى ملف CSV.`
        : `Exported ${formatNumberEn(filteredRegistryDocs.length)} document records to CSV.`
    );
  }, [filteredRegistryDocs, isAr]);

  const graduatedStudents = useMemo(
    () =>
      students.filter(
        (s) =>
          s.currentState === StudentLifecycleState.GRADUATED &&
          !s.financialHold &&
          Boolean(s.clearanceCompleted) &&
          (s.feeBalanceDue ?? 0) <= 0.009
      ),
    [students]
  );

  const selectedStudentObj = useMemo(
    () => students.find((s) => s.id === selectedStudentId) ?? null,
    [selectedStudentId, students]
  );

  const loadGraduationEligibility = useCallback(async () => {
    if (!actor || !selectedStudentId || !students.some((s) => s.id === selectedStudentId)) {
      setEligibility(null);
      return;
    }
    setEligibilityLoading(true);
    const res = await apiFetch<{ eligibility: GraduationEligibilityStatus }>(
      `/api/v1/grad-studies/students/${encodeURIComponent(selectedStudentId)}/graduation-eligibility`
    );
    setEligibilityLoading(false);
    if (res.ok) {
      setEligibility(res.data.eligibility);
    } else {
      setEligibility(null);
    }
  }, [actor, apiFetch, selectedStudentId, students]);

  useEffect(() => {
    setClearanceFeedback(null);
    setClearanceDecreeRef(selectedStudentObj?.clearanceDecreeRef || '');
    setClearanceNotes(selectedStudentObj?.clearanceNotes || '');

    const currentSig = selectedStudentId
      ? `${selectedStudentId}:${selectedStudentObj?.clearanceCompleted ? 1 : 0}:${selectedStudentObj?.clearanceDecreeRef ?? ''}:${selectedStudentObj?.currentState ?? ''}:${selectedStudentObj?.financialHold ? 1 : 0}:${selectedStudentObj?.feeBalanceDue ?? 0}`
      : '';
    if (currentSig && lastSavedClearanceSigRef.current === currentSig) {
      return;
    }
    lastSavedClearanceSigRef.current = null;
    void loadGraduationEligibility();
  }, [
    loadGraduationEligibility,
    selectedStudentObj?.clearanceCompleted,
    selectedStudentObj?.clearanceDecreeRef,
    selectedStudentObj?.clearanceNotes,
    selectedStudentObj?.currentState,
    selectedStudentObj?.financialHold,
    selectedStudentObj?.feeBalanceDue,
    selectedStudentId,
  ]);

  useEffect(() => {
    if (!issuedDoc) return;
    if (selectedStudentId && issuedDoc.student.id !== selectedStudentId) {
      setIssuedDoc(null);
      setPrintPreviewOpen(false);
      return;
    }
    const docIsRestricted =
      issuedDoc.formType === 'graduation_certificate' || issuedDoc.formType === 'official_transcript';
    if (
      docIsRestricted &&
      (issuedDoc.isDraftWatermark ||
        Boolean(issuedDoc.revokedAt) ||
        (eligibility &&
          eligibility.studentId === issuedDoc.student.id &&
          !eligibility.eligible))
    ) {
      setIssuedDoc(null);
      setPrintPreviewOpen(false);
    }
  }, [eligibility, issuedDoc, selectedStudentId]);

  const isSelectedStudentEligible = Boolean(
    eligibility &&
      eligibility.studentId === selectedStudentId &&
      eligibility.eligible
  );
  const restrictedFormBlocked = isRestrictedGradForm && !isSelectedStudentEligible;

  const studentCourseOptions: SearchableOption[] = useMemo(() => {
    const seen = new Set<string>();
    const opts: SearchableOption[] = [];
    for (const g of studentEnrollments) {
      if (seen.has(g.courseId)) continue;
      seen.add(g.courseId);
      const midText = typeof g.midtermScore === 'number' ? g.midtermScore : '—';
      const actText = typeof g.researchActivity === 'number' ? g.researchActivity : '—';
      opts.push({
        value: g.courseId,
        code: g.courseCode,
        label: isAr ? g.courseTitleAr : g.courseTitleEn,
        sublabel: isAr
          ? `الفصل: ${g.termCode} · نصفي ${midText} / نشاط ${actText}`
          : `Term: ${g.termCode} · Mid ${midText} / Act ${actText}`,
        keywords: `${g.courseCode} ${g.courseTitleAr} ${g.courseTitleEn} ${g.termCode}`,
      });
    }
    return opts;
  }, [isAr, studentEnrollments]);

  const termSelectOptions: SearchableOption[] = useMemo(
    () =>
      governedTerms.map((tm) => ({
        value: tm.code,
        code: tm.code,
        label: isAr ? tm.labelAr : tm.labelEn,
        sublabel: tm.isCurrent ? (isAr ? 'الفصل النشط' : 'Current Term') : undefined,
      })),
    [governedTerms, isAr]
  );

  const buildGenerationSignature = useCallback(
    (targetStudentId: string, targetFormType: ReportFormType) =>
      [
        targetStudentId,
        targetFormType,
        formTermCode,
        formCourseId,
        formWithdrawalScope,
        formSuspensionTerms,
        formIncompleteDeadline,
        formReason.trim(),
        formClearanceNotes.trim(),
      ].join('|'),
    [
      formClearanceNotes,
      formCourseId,
      formIncompleteDeadline,
      formReason,
      formSuspensionTerms,
      formTermCode,
      formWithdrawalScope,
    ]
  );

  const issueReportFor = useCallback(
    async (
      targetStudentId: string,
      targetFormType: ReportFormType,
      overrideMeta?: ReportFormMeta
    ): Promise<VerifiedDocumentPayload | null> => {
      if (!actor || !targetStudentId) return null;
      setError('');
      setPdfFeedback('');
      setBusy(true);

      let formMeta: ReportFormMeta | undefined = overrideMeta;
      if (!formMeta) {
        if (targetFormType === 'suspension_request_form') {
          formMeta = {
            termCode: formTermCode || publicData?.activeTerm?.code || undefined,
            suspensionTerms: formSuspensionTerms,
            reason: formReason.trim() || undefined,
          };
        } else if (targetFormType === 'course_withdrawal_form') {
          formMeta = {
            withdrawalScope: formWithdrawalScope,
            termCode: formTermCode || publicData?.activeTerm?.code || undefined,
            courseId: formWithdrawalScope === 'COURSE' ? formCourseId || undefined : undefined,
            reason: formReason.trim() || undefined,
          };
        } else if (targetFormType === 'incomplete_course_form') {
          formMeta = {
            termCode: formTermCode || publicData?.activeTerm?.code || undefined,
            courseId: formCourseId || undefined,
            incompleteDeadline: formIncompleteDeadline || undefined,
            reason: formReason.trim() || undefined,
          };
        } else if (targetFormType === 'file_withdrawal_form') {
          formMeta = {
            termCode: formTermCode || publicData?.activeTerm?.code || undefined,
            reason: formReason.trim() || undefined,
            clearanceNotes: formClearanceNotes.trim() || undefined,
          };
        }
      }

      const res = await apiFetch<VerifiedDocumentPayload>('/api/v1/grad-studies/reports/issue', {
        method: 'POST',
        body: JSON.stringify({
          studentId: targetStudentId,
          formType: targetFormType,
          formMeta,
        }),
      });
      setBusy(false);
      if (!res.ok) {
        setError(res.errorMessage || 'Failed to issue report');
        return null;
      }
      setIssuedDoc(res.data);
      setLastIssuedSignature(buildGenerationSignature(targetStudentId, targetFormType));
      setReissuedPairDocs([]);
      setInlineSheetExpanded(true);
      setVerifyExternalToken(res.data.hash);
      await loadIssuedRegistry();
      return res.data;
    },
    [
      actor,
      apiFetch,
      buildGenerationSignature,
      formClearanceNotes,
      formCourseId,
      formIncompleteDeadline,
      formReason,
      formSuspensionTerms,
      formTermCode,
      formWithdrawalScope,
      loadIssuedRegistry,
      publicData?.activeTerm?.code,
    ]
  );

  const exportDocumentsToPdf = useCallback(
    async (docsToExport: VerifiedDocumentPayload[], bundleSuffix?: string) => {
      if (docsToExport.length === 0) return;
      setError('');
      setPdfFeedback('');
      setPdfExportBusy(true);
      setPdfRenderTargetDocs(docsToExport);

      try {
        await new Promise<void>((resolve) => {
          window.requestAnimationFrame(() => {
            window.requestAnimationFrame(() => resolve());
          });
        });

        const container = pdfExportContainerRef.current;
        if (!container) {
          throw new Error('PDF_CONTAINER_NOT_READY');
        }

        const sheetElements = Array.from(
          container.querySelectorAll<HTMLElement>('[data-pdf-sheet="true"]')
        );
        if (sheetElements.length === 0) {
          throw new Error('PDF_SHEET_NOT_FOUND');
        }

        const primaryDoc = docsToExport[0];
        const fileName = buildOfficialReportPdfFileName(
          primaryDoc,
          docsToExport.length > 1 ? bundleSuffix || 'bundle' : bundleSuffix
        );

        const result = await exportOfficialDocumentsToA4Pdf({
          elements: sheetElements,
          fileName,
          title: `${primaryDoc.serialNo || primaryDoc.formType} - ${
            isAr ? primaryDoc.student.fullNameAr : primaryDoc.student.fullNameEn
          }`,
          subject: isAr
            ? REPORT_FORM_LABELS[primaryDoc.formType].ar
            : REPORT_FORM_LABELS[primaryDoc.formType].en,
          author: visualIdentity.institutionNameEn,
          creator: `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`,
          includePageNumbers: officialPrintSections.pageNumbers !== false,
        });

        setPdfFeedback(
          isAr
            ? `تم توليد وتنزيل ملف PDF الرسمي بنجاح (${result.fileName} · ${formatNumberEn(result.pageCount)} صفحة).`
            : `Official PDF generated and downloaded (${result.fileName} · ${formatNumberEn(result.pageCount)} page(s)).`
        );
      } catch {
        setError(
          isAr
            ? 'تعذر إنشاء ملف PDF مباشرة. يرجى المحاولة مرة أخرى أو استخدام طباعة A4.'
            : 'Failed to generate PDF directly. Please retry or use Print A4.'
        );
      } finally {
        setPdfRenderTargetDocs([]);
        setPdfExportBusy(false);
        setPdfExportingHash(null);
      }
    },
    [
      isAr,
      officialPrintSections.pageNumbers,
      visualIdentity.deanshipEn,
      visualIdentity.institutionNameEn,
    ]
  );

  const handleSaveGraduationClearance = async (cleared: boolean) => {
    if (!selectedStudentId) return;
    if (cleared && !clearanceDecreeRef.trim()) {
      setClearanceFeedback({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال مرجع إخلاء الطرف / رقم القرار لإتمام الاعتماد.'
          : 'Please enter the clearance reference / decree number first.',
      });
      return;
    }
    setClearanceBusy(true);
    setClearanceFeedback(null);
    const res = await apiFetch<{
      student: StudentRecord;
      eligibility: GraduationEligibilityStatus;
    }>(`/api/v1/grad-studies/students/${encodeURIComponent(selectedStudentId)}/graduation-clearance`, {
      method: 'POST',
      body: JSON.stringify({
        cleared,
        decreeRef: clearanceDecreeRef.trim() || undefined,
        notes: clearanceNotes.trim() || undefined,
      }),
    });
    setClearanceBusy(false);
    if (!res.ok) {
      setClearanceFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تحديث حالة إخلاء الطرف.' : 'Failed to update graduation clearance.'),
      });
      return;
    }
    setEligibility(res.data.eligibility);
    lastSavedClearanceSigRef.current = `${selectedStudentId}:${cleared ? 1 : 0}:${res.data.eligibility.details.clearanceDecreeRef ?? ''}:${res.data.student.currentState ?? ''}:${res.data.student.financialHold ? 1 : 0}:${res.data.student.feeBalanceDue ?? 0}`;
    setClearanceFeedback({
      type: 'ok',
      text: cleared
        ? isAr
          ? 'تم اعتماد إخلاء الطرف للتخرج وتحديث أهلية الطباعة والإصدار.'
          : 'Graduation clearance confirmed and eligibility updated.'
        : isAr
          ? 'تم إلغاء / تعليق اعتماد إخلاء الطرف وتعليق إصدار وثائق التخرج.'
          : 'Graduation clearance revoked; graduation document issuance suspended.',
    });
    await Promise.all([loadIssuedRegistry(), loadGraduationPipeline()]);
    onDataChanged?.();
  };

  const handleIssue = async () => {
    if (restrictedFormBlocked) {
      setError(
        isAr
          ? 'لا يمكن إصدار أو طباعة الإفادة النهائية أو كشف درجات الخريج قبل استيفاء الشروط الخمسة الإلزامية.'
          : 'Final graduation attestation and official graduate transcript cannot be issued until all 5 mandatory conditions are met.'
      );
      return;
    }
    await issueReportFor(selectedStudentId, formType);
  };

  const handleDirectPdfExportFromToolbar = async () => {
    if (pdfExportBusy || busy || restrictedFormBlocked) return;
    const currentSignature = buildGenerationSignature(selectedStudentId, formType);
    const hasMatchingIssuedDoc =
      Boolean(issuedDoc) &&
      issuedDoc?.student.id === selectedStudentId &&
      issuedDoc?.formType === formType &&
      (!canIssueOrRevoke || lastIssuedSignature === currentSignature);

    if (hasMatchingIssuedDoc && issuedDoc) {
      await exportDocumentsToPdf([issuedDoc]);
      return;
    }

    if (!canIssueOrRevoke) {
      if (issuedDoc) {
        await exportDocumentsToPdf([issuedDoc]);
      }
      return;
    }

    const generated = await issueReportFor(selectedStudentId, formType);
    if (generated) {
      await exportDocumentsToPdf([generated]);
    }
  };

  const handleInstantGraduationAttestation = async (overrideStudentId?: string) => {
    const targetId =
      overrideStudentId ||
      (isSelectedStudentEligible
        ? selectedStudentId
        : graduatedStudents[0]?.id || '');
    if (!targetId) return;
    if (
      targetId === selectedStudentId
        ? !isSelectedStudentEligible
        : !graduatedStudents.some((gs) => gs.id === targetId)
    ) {
      setError(
        isAr
          ? 'لا يمكن إصدار الإفادة النهائية إلا للخريجين المستوفين للشروط الخمسة كاملة.'
          : 'Final graduation attestation can only be issued for fully eligible graduates.'
      );
      return;
    }
    if (targetId !== selectedStudentId) {
      onSelectStudent(targetId);
    }
    setFormType('graduation_certificate');
    await issueReportFor(targetId, 'graduation_certificate');
  };

  const handleIssueGraduationPackage = async (overrideStudentId?: string) => {
    const targetId =
      overrideStudentId ||
      (isSelectedStudentEligible
        ? selectedStudentId
        : pipelineData?.candidates.find((c) => c.eligibility.eligible)?.studentId ||
          graduatedStudents[0]?.id ||
          '');
    if (!targetId || packageBusy || busy) return;

    setError('');
    setPackageNotice('');
    setPdfFeedback('');
    setPackageBusy(true);

    const res = await apiFetch<GraduationPackageIssuedPayload>(
      '/api/v1/grad-studies/reports/issue-graduation-package',
      {
        method: 'POST',
        body: JSON.stringify({
          studentId: targetId,
          autoArchive: canManageGraduateArchive && packageAutoArchive,
        }),
      }
    );
    setPackageBusy(false);

    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr
            ? 'تعذر إصدار الحزمة النهائية للتخرج.'
            : 'Failed to issue atomic graduation package.')
      );
      return;
    }

    if (targetId !== selectedStudentId) {
      onSelectStudent(targetId);
    }

    const docs = [res.data.certificate, res.data.transcript];
    setReissuedPairDocs(docs);
    setIssuedDoc(res.data.certificate);
    setFormType('graduation_certificate');
    setInlineSheetExpanded(true);
    setVerifyExternalToken(res.data.certificate.hash);

    const archiveText = res.data.archivedRecord
      ? isAr
        ? ` · أرشيف دائم (${res.data.archivedRecord.archiveRef})`
        : ` · Archived (${res.data.archivedRecord.archiveRef})`
      : '';
    setPackageNotice(
      isAr
        ? `تم إصدار الحزمة النهائية في عملية موحدة: الإفادة (${res.data.certificate.serialNo}) + كشف الدرجات (${res.data.transcript.serialNo})${archiveText}`
        : `Final package issued atomically: Attestation (${res.data.certificate.serialNo}) + Transcript (${res.data.transcript.serialNo})${archiveText}`
    );

    await Promise.all([loadIssuedRegistry(), loadGraduationPipeline()]);
    onDataChanged?.();
  };

  const handleOpenDocumentByHash = async (hash: string) => {
    setError('');
    setBusy(true);
    const res = await apiFetch<VerifiedDocumentPayload>(
      `/api/v1/grad-studies/reports/document/${encodeURIComponent(hash)}`
    );
    setBusy(false);
    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr ? 'تعذر إعادة فتح هذه الوثيقة للمعاينة.' : 'Failed to load archival document copy.')
      );
      return;
    }
    setIssuedDoc(res.data);
    setLastIssuedSignature('');
    setVerifyExternalToken(res.data.serialNo || res.data.hash);
    if (res.data.student?.id) {
      onSelectStudent(res.data.student.id);
    }
    setFormType(res.data.formType);
    setPrintPreviewOpen(true);
  };

  const handleExportRegistryRowPdf = async (hash: string) => {
    if (pdfExportBusy || busy) return;
    setError('');
    setPdfFeedback('');
    setPdfExportingHash(hash);
    const res = await apiFetch<VerifiedDocumentPayload>(
      `/api/v1/grad-studies/reports/document/${encodeURIComponent(hash)}`
    );
    if (!res.ok) {
      setPdfExportingHash(null);
      setError(
        res.errorMessage ||
          (isAr ? 'تعذر جلب نسخة الوثيقة لتصدير PDF.' : 'Failed to load document for PDF export.')
      );
      return;
    }
    await exportDocumentsToPdf([res.data]);
  };

  const handleConfirmRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!revokeTarget || !revokeReason.trim()) return;
    setRevokeBusy(true);
    setError('');
    const res = await apiFetch<{ revokedAt: string; reason: string }>(
      `/api/v1/grad-studies/reports/${encodeURIComponent(revokeTarget.hash)}/revoke`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: revokeReason.trim() }),
      }
    );
    setRevokeBusy(false);
    if (!res.ok) {
      setError(res.errorMessage || 'Failed to revoke document');
      return;
    }
    const revokedHash = revokeTarget.hash;
    setRevokeTarget(null);
    setRevokeReason('');
    await Promise.all([loadIssuedRegistry(), loadBatchHistory()]);
    setVerifyExternalToken(revokedHash);
    if (issuedDoc?.hash === revokedHash) {
      await handleOpenDocumentByHash(revokedHash);
    }
  };

  const handleCopyVerificationCode = async () => {
    if (!issuedDoc) return;
    const code = issuedDoc.serialNo || issuedDoc.hash;
    try {
      await navigator.clipboard?.writeText(code);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleCopyVerifyUrl = async (url: string, target: 'active' | 'modal') => {
    try {
      await navigator.clipboard?.writeText(url);
      if (target === 'active') {
        setCopiedVerifyUrl(true);
        window.setTimeout(() => setCopiedVerifyUrl(false), 1800);
      } else {
        setCopiedModalUrl(true);
        window.setTimeout(() => setCopiedModalUrl(false), 1800);
      }
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleCopyBatchDocId = async (docId: string) => {
    if (!docId) return;
    try {
      await navigator.clipboard?.writeText(docId);
      setCopiedBatchDocId(docId);
      window.setTimeout(() => {
        setCopiedBatchDocId((prev) => (prev === docId ? null : prev));
      }, 1800);
    } catch {
      // Ignore clipboard failures in restricted iframes
    }
  };

  const handleOpenRowQr = async (hash: string) => {
    if (!actor) return;
    setError('');
    setQrInspectLoading(true);
    setCopiedModalUrl(false);
    const res = await apiFetch<DocumentQrLookupPayload>(
      `/api/v1/grad-studies/reports/document/${encodeURIComponent(hash)}/qr`
    );
    setQrInspectLoading(false);
    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr ? 'تعذر جلب رمز QR لهذه الوثيقة.' : 'Failed to fetch QR payload for this document.')
      );
      return;
    }
    setQrInspectModal(res.data);
  };

  const renderFormBody = (doc: VerifiedDocumentPayload) => {
    const coreGrades = doc.grades.filter((g) => !g.isRemedial);
    const remedialGrades = doc.grades.filter((g) => g.isRemedial);

    // Group core courses by termCode for clear term-by-term academic transcript display
    const termGroups = coreGrades.reduce<Array<{ term: string; rows: GradeRow[] }>>(
      (acc, row) => {
        const term = row.termCode || '—';
        let group = acc.find((g) => g.term === term);
        if (!group) {
          group = { term, rows: [] };
          acc.push(group);
        }
        group.rows.push(row);
        return acc;
      },
      []
    );

    const appreciation =
      doc.graduationAppreciation ||
      computeAppreciationBilingual(doc.student.cumulativeGpa, publicData?.academicParams);

    switch (doc.formType) {
      case 'graduation_certificate':
        return (
          <div className="space-y-5 text-xs">
            <div className="print-avoid-break rounded border-2 border-slate-900 p-5 space-y-4 bg-slate-50/40">
              <div className="text-center space-y-2 leading-relaxed">
                <p className="text-sm font-bold text-slate-900">
                  تشهد {visualIdentity.institutionNameAr} ({visualIdentity.deanshipAr}) بأن الطالب /
                  الباحث الموضحة بياناته أعلاه قد أتم بنجاح جميع المتطلبات العلمية والبحثية لنيل
                  الدرجة العلمية التالية وفق أحكام قرار اللجنة الشعبية العامة رقم (501) لسنة 2010م:
                </p>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  {visualIdentity.institutionNameEn} ({visualIdentity.deanshipEn}) hereby certifies
                  that the candidate named above has satisfactorily fulfilled all statutory
                  coursework and thesis defense requirements prescribed under Libyan Decree No.
                  501/2010 and is conferred the degree of:
                </p>
              </div>

              <div className="border-y border-slate-400 py-3 text-center space-y-1 bg-white">
                <div className="text-base font-bold text-slate-900">
                  {DEGREE_TRACK_LABELS[doc.student.degreeTrack].ar} — {doc.student.programNameAr}
                </div>
                <div className="text-xs font-medium text-slate-700">
                  {DEGREE_TRACK_LABELS[doc.student.degreeTrack].en} — {doc.student.programNameEn}
                </div>
                <div className="text-[11px] text-slate-500">
                  {doc.student.collegeNameAr} · {doc.student.departmentNameAr}
                </div>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-center">
                <div className="border border-slate-300 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">المعدل التراكمي / GPA</div>
                  <div className="font-bold text-sm mt-0.5">
                    {typeof doc.student.cumulativeGpa === 'number' ? (
                      <span dir="ltr" className="inline-block font-mono tabular-nums">
                        {`${doc.student.cumulativeGpa.toFixed(2)}%`}
                      </span>
                    ) : (
                      'محجوب'
                    )}
                  </div>
                </div>
                <div className="border border-slate-300 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">التقدير العام / Standing</div>
                  <div className="font-bold text-sm mt-0.5 inline-flex items-baseline gap-1.5">
                    <span>{appreciation.ar}</span>
                    {typeof doc.student.cumulativeGpa === 'number' && (
                      <span dir="ltr" className="font-mono text-xs text-slate-700">
                        ({doc.gpaLetterGrade || computeGpaLetterGrade(doc.student.cumulativeGpa, publicData?.academicParams).code})
                      </span>
                    )}
                  </div>
                  <div className="text-[10px] text-slate-500">{appreciation.en}</div>
                </div>
                <div className="border border-slate-300 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">الوحدات المنجزة / Credits</div>
                  <div className="font-mono font-bold text-sm mt-0.5">
                    {doc.student.earnedCredits} / {doc.student.requiredCredits}
                  </div>
                </div>
                <div className="border border-slate-300 bg-white p-2.5">
                  <div className="text-[10px] text-slate-500">تاريخ المناقشة / Viva Date</div>
                  <div className="font-mono font-semibold text-xs mt-1">
                    {doc.thesis?.defenseDate || '—'}
                  </div>
                </div>
              </div>

              {doc.thesis && (
                <div className="border border-slate-300 bg-white p-3 space-y-1.5">
                  <div>
                    <span className="font-bold text-slate-800">عنوان الرسالة / الأطروحة: </span>
                    <span className="text-slate-900">{doc.thesis.titleAr}</span>
                  </div>
                  <div className="text-[11px] text-slate-600" dir="ltr">
                    <strong>Thesis Title:</strong> {doc.thesis.titleEn}
                  </div>
                  {doc.thesis.verdict && (
                    <div className="text-[11px] text-emerald-900 font-semibold">
                      قرار لجنة المناقشة والحكم: {VERDICT_LABELS[doc.thesis.verdict]?.ar}
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="print-signature-block grid grid-cols-2 sm:grid-cols-4 gap-5 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مسجل الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradRegistrar.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مدير إدارة الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradDirector.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">عميد الكلية</div>
              <div className="border-t border-slate-400 pt-2">وكيل الجامعة للشؤون العلمية</div>
            </div>
          </div>
        );

      case 'enrollment_certificate':
        return (
          <div className="space-y-5 text-xs">
            <div className="print-avoid-break border border-slate-400 p-5 space-y-4">
              <div className="font-bold text-sm text-center text-slate-900">
                إلى من يهمه الأمر — To Whom It May Concern
              </div>
              <p className="leading-relaxed text-slate-800">
                تفيد إدارة الدراسات العليا والتدريب بـ{visualIdentity.institutionNameAr} بأن الطالب
                المذكور أعلاه مقيد حالياً بالدراسات العليا وفق البيانات الأكاديمية التالية، وقد أُعطيت
                له هذه الإفادة بناءً على طلبه لاستخدامها فيما يخص شؤون القيد والمنح الدراسية وجهات
                العمل، دون أدنى مسؤولية مالية على الجامعة.
              </p>
              <p className="leading-relaxed text-[11px] text-slate-600" dir="ltr">
                This is to certify that the above-named graduate student is officially registered at{' '}
                {visualIdentity.institutionNameEn} ({visualIdentity.deanshipEn}) under the academic
                standing below. Issued upon student request for official administrative use.
              </p>

              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 border-t border-slate-300 pt-3">
                <div>
                  <span className="text-slate-500">فصل الالتحاق / Enrolled Term: </span>
                  <strong className="font-mono">{doc.student.enrolledTerm}</strong>
                </div>
                <div>
                  <span className="text-slate-500">الوضع اللائحي / Standing: </span>
                  <strong>{LIFECYCLE_LABELS[doc.student.currentState]?.ar}</strong>
                </div>
                <div>
                  <span className="text-slate-500">الوحدات المنجزة / Credits: </span>
                  <strong className="font-mono">
                    {doc.student.earnedCredits} / {doc.student.requiredCredits}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">المعدل التراكمي / GPA: </span>
                  <strong className="font-mono">
                    {typeof doc.student.cumulativeGpa === 'number' ? (
                      <span
                        dir="ltr"
                        className="inline-flex items-baseline gap-1 tabular-nums whitespace-nowrap"
                      >
                        <span>{`${doc.student.cumulativeGpa.toFixed(2)}%`}</span>
                        <span>
                          ({doc.gpaLetterGrade ||
                            computeGpaLetterGrade(doc.student.cumulativeGpa, publicData?.academicParams).code})
                        </span>
                      </span>
                    ) : (
                      'محجوب مالياً'
                    )}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">المستحقات المالية / Finance: </span>
                  <strong>
                    {doc.student.financialHold ? 'يوجد حجز مالي' : 'خالي الطرف (لا يوجد حجز)'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">البرنامج / Program: </span>
                  <span>{doc.student.programNameAr}</span>
                </div>
              </div>

              {doc.thesis && (
                <div className="border-t border-slate-200 pt-2.5 text-[11px] text-slate-700">
                  <strong>عنوان البحث المسجل:</strong> {doc.thesis.titleAr}
                </div>
              )}

              {doc.formMeta?.isReissue && (
                <div className="border border-slate-400 bg-slate-50 px-3 py-2 text-[11px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>نسخة معاد استخراجها موثقة</strong> — قيمة الرسوم المقررة من القسم المالي:{' '}
                    <span className="font-mono tabular-nums font-bold">
                      {formatNumberEn(doc.formMeta.reissueFeeAmount ?? 0)} د.ل
                    </span>
                  </span>
                  <span className="font-mono tabular-nums">
                    رقم الإيصال المالي: <strong>{doc.formMeta.financeReceiptNo || doc.decreeRef}</strong> · عدد النسخ:{' '}
                    {formatNumberEn(doc.formMeta.copyCount ?? 1)}
                  </span>
                </div>
              )}
            </div>

            <div className="print-signature-block grid grid-cols-3 gap-6 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مسجل الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradRegistrar.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">
                {(() => {
                  const deptHead = getDepartmentHeadSignatory(doc.student.programNameAr || doc.student.departmentNameAr);
                  return (
                    <>
                      <div className="font-semibold">{deptHead ? deptHead.titleAr : 'رئيس القسم العلمي'}</div>
                      {deptHead && <div className="text-[10px] text-slate-600 mt-0.5">{deptHead.nameAr}</div>}
                    </>
                  );
                })()}
              </div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مدير إدارة الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradDirector.nameAr}</div>
              </div>
            </div>
          </div>
        );

      case 'official_transcript':
        return (
          <div className="space-y-5">
            <div className="print-avoid-break space-y-3">
              <h4 className="text-xs font-bold text-slate-900">
                أولاً: مقررات التخصص الأساسية حسب الفصول الدراسية (محتسبة في المعدل التراكمي والوحدات)
                / Core Graduate Coursework by Term
              </h4>

              {termGroups.length === 0 ? (
                <div className="border border-slate-300 p-3 text-center text-xs text-slate-500">
                  لا توجد مقررات أساسية مسجلة حتى الآن / No core courses recorded yet
                </div>
              ) : (
                termGroups.map((group) => (
                  <div key={group.term} className="print-avoid-break space-y-1">
                    <div className="text-[11px] font-bold text-slate-800 bg-slate-100 border border-slate-400 px-2.5 py-1 flex justify-between">
                      <span>الفصل الدراسي / Term: {group.term}</span>
                      <span className="font-mono">
                        {group.rows.reduce((sum, r) => sum + r.credits, 0)} وحدة / Credits
                      </span>
                    </div>
                    <table className="print-table w-full border border-slate-400 text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-50">
                          <th scope="col" className="border border-slate-400 p-1.5 text-start">الرمز</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-start">
                            اسم المقرر / Course Title
                          </th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">الوحدات</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">نصفي 30</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">نشاط 10</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">نهائي 60</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">المجموع %</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">الحرف / Letter</th>
                          <th scope="col" className="border border-slate-400 p-1.5 text-center">التقدير</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.rows.map((g) => (
                          <tr key={g.gradeId}>
                            <td className="border border-slate-400 p-1.5 font-mono">
                              {g.courseCode}
                            </td>
                            <td className="border border-slate-400 p-1.5">
                              <div>
                                {g.courseTitleAr} — {g.courseTitleEn}
                              </div>
                              {(g.attemptNumber > 1 || g.isBarredFromExam) && (
                                <div className="text-[10px] text-slate-500 font-mono">
                                  {g.attemptNumber > 1
                                    ? `محاولة #${g.attemptNumber}${g.isRetakeForImprovement ? ' (تحسين)' : ''}`
                                    : ''}
                                  {g.isBarredFromExam ? ' · محروم للغياب (>25%)' : ''}
                                </div>
                              )}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono">
                              {g.credits}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono">
                              {typeof g.midtermScore === 'number' ? g.midtermScore : '—'}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono">
                              {typeof g.researchActivity === 'number' ? g.researchActivity : '—'}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono">
                              {typeof g.finalExamScore === 'number' ? g.finalExamScore : '—'}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono font-semibold">
                              {typeof g.totalScore === 'number' ? g.totalScore : 'محجوب'}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center font-mono font-bold">
                              {g.letterGrade ||
                                computeLetterGrade({
                                  totalScore: g.totalScore,
                                  isPassed: g.isPassed,
                                  isRemedial: g.isRemedial,
                                  isBarredFromExam: g.isBarredFromExam,
                                  status: g.status,
                                  thresholds: publicData?.academicParams,
                                }).code}
                            </td>
                            <td className="border border-slate-400 p-1.5 text-center">
                              {g.gradeLabelAr}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))
              )}
            </div>

            <div className="print-avoid-break">
              <h4 className="text-xs font-bold text-slate-900 mb-2">
                ثانياً: المقررات الاستدراكية المؤهلة (نجاح/رسوب فقط — مستبعدة من المعدل) / Remedial
                Courses
              </h4>
              <table className="print-table w-full border border-slate-400 text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100">
                    <th scope="col" className="border border-slate-400 p-2 text-start">الرمز</th>
                    <th scope="col" className="border border-slate-400 p-2 text-start">المقرر الاستدراكي</th>
                    <th scope="col" className="border border-slate-400 p-2 text-center">النتيجة %</th>
                    <th scope="col" className="border border-slate-400 p-2 text-center">التقييم</th>
                  </tr>
                </thead>
                <tbody>
                  {remedialGrades.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="border border-slate-400 p-2 text-center text-slate-500"
                      >
                        لا توجد مقررات استدراكية مسجلة
                      </td>
                    </tr>
                  ) : (
                    remedialGrades.map((g) => (
                      <tr key={g.gradeId}>
                        <td className="border border-slate-400 p-2 font-mono">{g.courseCode}</td>
                        <td className="border border-slate-400 p-2">{g.courseTitleAr}</td>
                        <td className="border border-slate-400 p-2 text-center font-mono">
                          {typeof g.totalScore === 'number' ? g.totalScore : 'محجوب'}
                        </td>
                        <td className="border border-slate-400 p-2 text-center">
                          <span className="font-mono font-bold me-1.5">
                            {g.letterGrade ||
                              computeLetterGrade({
                                totalScore: g.totalScore,
                                isPassed: g.isPassed,
                                isRemedial: true,
                                isBarredFromExam: g.isBarredFromExam,
                                status: g.status,
                                thresholds: publicData?.academicParams,
                              }).code}
                          </span>
                          · {g.isPassed ? 'ناجح (مستوفٍ)' : 'راسب'}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="print-summary-strip grid grid-cols-1 sm:grid-cols-4 gap-3 border border-slate-400 p-3 bg-slate-50 text-xs">
              <div>
                <span className="text-slate-600">المعدل التراكمي: </span>
                <strong className="font-mono">
                  {typeof doc.student.cumulativeGpa === 'number' ? (
                    <span dir="ltr" className="inline-block tabular-nums">
                      {`${doc.student.cumulativeGpa.toFixed(2)}%`}
                    </span>
                  ) : (
                    'محجوب مالياً'
                  )}
                </strong>
              </div>
              <div>
                <span className="text-slate-600">التقدير العام: </span>
                <strong className="inline-flex items-baseline gap-1.5">
                  <span>{appreciation.ar}</span>
                  {typeof doc.student.cumulativeGpa === 'number' && (
                    <span dir="ltr" className="font-mono text-xs text-slate-700">
                      ({doc.gpaLetterGrade || computeGpaLetterGrade(doc.student.cumulativeGpa, publicData?.academicParams).code})
                    </span>
                  )}
                </strong>
              </div>
              <div>
                <span className="text-slate-600">الوحدات المنجزة: </span>
                <strong className="font-mono">
                  {doc.student.earnedCredits} / {doc.student.requiredCredits}
                </strong>
              </div>
              <div>
                <span className="text-slate-600">سلم القرار 501: </span>
                <span className="font-mono text-[11px]">
                  A+≥95 · A≥90 · A-≥85 · B+≥80 · B≥75 · C+≥70 · C≥65
                </span>
              </div>
            </div>

            <div className="print-avoid-break border border-slate-300 bg-white px-3 py-2 text-[10px] text-slate-700 leading-relaxed space-y-0.5">
              <div className="font-semibold text-slate-900">
                المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، ولا يمكن التلاعب به أو تعديله يدوياً.
              </div>
              <div dir="ltr" className="text-slate-600">
                The Grade Point Average (GPA) is automatically calculated solely from the most recent official grades recorded for each course and is strictly protected against unauthorized manual adjustments or tampering.
              </div>
            </div>

            {doc.formMeta?.isReissue && (
              <div className="print-avoid-break border border-slate-400 bg-slate-50 px-3 py-2 text-[11px] text-slate-800 flex flex-wrap items-center justify-between gap-2">
                <span>
                  <strong>كشف درجات معاد استخراجه</strong> — قيمة الرسوم المقررة من القسم المالي:{' '}
                  <span className="font-mono tabular-nums font-bold">
                    {formatNumberEn(doc.formMeta.reissueFeeAmount ?? 0)} د.ل
                  </span>
                </span>
                <span className="font-mono tabular-nums">
                  رقم الإيصال المالي: <strong>{doc.formMeta.financeReceiptNo || doc.decreeRef}</strong> · عدد النسخ:{' '}
                  {formatNumberEn(doc.formMeta.copyCount ?? 1)}
                </span>
              </div>
            )}

            <div className="print-signature-block grid grid-cols-3 gap-6 pt-8 text-xs text-center">
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مسجل الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradRegistrar.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">
                {(() => {
                  const deptHead = getDepartmentHeadSignatory(doc.student.programNameAr || doc.student.departmentNameAr);
                  return (
                    <>
                      <div className="font-semibold">{deptHead ? deptHead.titleAr : 'رئيس القسم العلمي'}</div>
                      {deptHead && <div className="text-[10px] text-slate-600 mt-0.5">{deptHead.nameAr}</div>}
                    </>
                  );
                })()}
              </div>
              <div className="border-t border-slate-400 pt-2">عميد الكلية (الختم الرسمي)</div>
            </div>
          </div>
        );

      case 'thesis_proposal_form':
        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break grid grid-cols-2 gap-4 border border-slate-400 p-3">
              <div>
                <strong>المعدل التراكمي:</strong>{' '}
                <span className="font-mono">
                  {typeof doc.student.cumulativeGpa === 'number'
                    ? `${doc.student.cumulativeGpa.toFixed(2)}%`
                    : 'محجوب مالياً'}
                </span>
              </div>
              <div>
                <strong>اجتياز الشامل (للدكتوراه):</strong>{' '}
                {doc.student.comprehensiveExamPassed ? 'مجتاز' : 'غير منطبق / بانتظار'}
              </div>
            </div>
            <div className="print-avoid-break border border-slate-400 p-3 space-y-2">
              <p>
                <strong>عنوان الرسالة المقترح (بالعربية):</strong>{' '}
                {doc.thesis?.titleAr || '— لم يسجل بعد —'}
              </p>
              <p>
                <strong>Proposed Title (English):</strong>{' '}
                {doc.thesis?.titleEn || '— Not Registered —'}
              </p>
              <p>
                <strong>هيئة الإشراف العلمي:</strong>{' '}
                {doc.thesis?.supervisors
                  .map(
                    (s) =>
                      `${s.nameAr} (${s.academicRankAr} — ${
                        s.roleType === 'PRIMARY' ? 'مشرف رئيسي' : 'مشرف مساعد'
                      })`
                  )
                  .join('، ') || '—'}
              </p>
            </div>
            <div className="print-signature-block grid grid-cols-2 gap-8 pt-10 text-center">
              <div className="border-t border-slate-400 pt-2">اعتماد مجلس القسم العلمي</div>
              <div className="border-t border-slate-400 pt-2">
                اعتماد مجلس الكلية / الدراسات العليا
              </div>
            </div>
          </div>
        );

      case 'periodic_progress_report':
        return (
          <div className="space-y-4 text-xs">
            <p>
              <strong>عنوان البحث:</strong> {doc.thesis?.titleAr || '—'}
            </p>
            <table className="print-table w-full border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-start">الفصل الدراسي</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">نسبة الإنجاز</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">
                    التقييم (مرضٍ / غير مرضٍ)
                  </th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">ملاحظات المشرف</th>
                </tr>
              </thead>
              <tbody>
                {(doc.thesis?.periodicReports || []).map((pr) => (
                  <tr key={pr.id}>
                    <td className="border border-slate-400 p-2">{pr.reportTerm}</td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {pr.completionPct}%
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-semibold">
                      {pr.isSatisfactory
                        ? '☑ مرضٍ   ☐ غير مرضٍ'
                        : '☐ مرضٍ   ☑ غير مرضٍ (إنذار)'}
                    </td>
                    <td className="border border-slate-400 p-2">{pr.remarksAr}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {doc.student.degreeTrack === DegreeTrack.HIGH_DIPLOMA_MASTERS && doc.thesis && (
              <div className="print-avoid-break border border-slate-400 bg-slate-50 p-3 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <strong>تقييم منتصف المدة لرسالة الماجستير:</strong>
                  <span className="font-semibold">
                    {MASTERS_MIDTERM_EVAL_LABELS[doc.thesis.midtermEvalStatus ?? 'PENDING']?.ar}
                    {typeof doc.thesis.midtermEvalScore === 'number'
                      ? ` (${doc.thesis.midtermEvalScore}%)`
                      : ''}
                  </span>
                </div>
                {(doc.thesis.midtermEvalDate || doc.thesis.midtermEvalDecreeRef) && (
                  <div className="text-[11px] text-slate-600 font-mono">
                    {doc.thesis.midtermEvalDate ? `التاريخ: ${doc.thesis.midtermEvalDate}` : ''}
                    {doc.thesis.midtermEvalDecreeRef
                      ? ` · القرار/المحضر: ${doc.thesis.midtermEvalDecreeRef}`
                      : ''}
                  </div>
                )}
                {doc.thesis.midtermEvalRemarksAr && (
                  <p className="text-[11px] text-slate-700">{doc.thesis.midtermEvalRemarksAr}</p>
                )}
              </div>
            )}
            <div className="print-signature-block grid grid-cols-2 gap-8 pt-10 text-center">
              <div className="border-t border-slate-400 pt-2">توقيع المشرف العلمي</div>
              <div className="border-t border-slate-400 pt-2">اعتماد رئيس القسم العلمي</div>
            </div>
          </div>
        );

      case 'defense_committee_formation':
        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break grid grid-cols-2 sm:grid-cols-4 gap-3 border border-slate-400 p-3">
              <div>
                <strong>نسبة الاستلال الموثقة:</strong>{' '}
                <span className="font-mono">{doc.thesis?.plagiarismPct ?? '-'}%</span>
              </div>
              <div>
                <strong>موعد المناقشة:</strong>{' '}
                <span className="font-mono">{doc.thesis?.defenseDate || 'غير محدد'}</span>
              </div>
              <div>
                <strong>القاعة / المكان:</strong>{' '}
                <span>{doc.thesis?.defenseVenue || 'غير محدد'}</span>
              </div>
              <div>
                <strong>رقم قرار التشكيل:</strong>{' '}
                <span className="font-mono">{doc.decreeRef}</span>
              </div>
            </div>
            <table className="print-table w-full border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-start">اسم عضو اللجنة</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">الجهة / الجامعة</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الصفة في اللجنة</th>
                </tr>
              </thead>
              <tbody>
                {(doc.thesis?.defenseCommittee || []).map((dc) => (
                  <tr key={dc.id}>
                    <td className="border border-slate-400 p-2">{dc.memberNameAr}</td>
                    <td className="border border-slate-400 p-2">{dc.affiliationAr}</td>
                    <td className="border border-slate-400 p-2 text-center font-mono">
                      {dc.roleLabel}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="print-signature-block pt-10 text-center w-64 mx-auto border-t border-slate-400">
              مدير إدارة الدراسات العليا بالجامعة
            </div>
          </div>
        );

      case 'defense_verdict_minutes':
        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break border border-slate-400 p-3 space-y-1.5">
              <p>
                <strong>عنوان الأطروحة / الرسالة:</strong> {doc.thesis?.titleAr || '—'}
              </p>
              <div className="flex flex-wrap gap-4 text-[11px] text-slate-700">
                <span>
                  <strong>تاريخ المناقشة:</strong>{' '}
                  <span className="font-mono">{doc.thesis?.defenseDate || '—'}</span>
                </span>
                {doc.thesis?.defenseVenue && (
                  <span>
                    <strong>القاعة / المكان:</strong> {doc.thesis.defenseVenue}
                  </span>
                )}
                {doc.thesis?.revisionsCompletedAt && (
                  <span>
                    <strong>اعتماد استكمال التعديلات:</strong>{' '}
                    <span className="font-mono">
                      {formatDateEn(doc.thesis.revisionsCompletedAt, true)}
                    </span>{' '}
                    ({doc.thesis.revisionsDecreeRef})
                  </span>
                )}
              </div>
            </div>
            <div className="print-avoid-break border border-slate-400 p-3 space-y-2">
              <p className="font-bold">توصية لجنة المناقشة والحكم وفق القرار رقم (501):</p>
              {Object.values(DefenseVerdict).map((v) => {
                const checked = doc.thesis?.verdict === v;
                return (
                  <div key={v} className="flex items-center gap-2">
                    <span className="font-mono text-sm">{checked ? '☑' : '☐'}</span>
                    <span className={checked ? 'font-bold text-slate-900' : 'text-slate-700'}>
                      {VERDICT_LABELS[v].ar}
                    </span>
                  </div>
                );
              })}
              {doc.thesis?.defenseNotes && (
                <div className="border-t border-slate-300 pt-2 mt-2">
                  <strong>ملاحظات وتوصيات اللجنة:</strong> {doc.thesis.defenseNotes}
                </div>
              )}
            </div>
            <div className="print-signature-block grid grid-cols-3 gap-6 pt-10 text-center">
              <div className="border-t border-slate-400 pt-2">عميد الكلية</div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مدير إدارة الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradDirector.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">وكيل الجامعة للشؤون العلمية</div>
            </div>
          </div>
        );

      case 'suspension_request_form': {
        const meta = doc.formMeta;
        const requestedTerms = meta?.suspensionTerms ?? 1;
        const remainingQuota = Math.max(
          0,
          doc.student.maxSuspensionTerms - doc.student.usedSuspensionTerms
        );
        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break border border-slate-400 p-4 space-y-2.5 leading-relaxed">
              <p className="font-bold text-slate-900">
                طلب / قرار إيقاف قيد مؤقت للدراسات العليا (وفق أحكام القرار رقم 501 لسنة 2010م)
              </p>
              <p className="text-[11px] text-slate-600" dir="ltr">
                Official petition and decree for temporary study suspension (deferral) governed by
                Libyan Graduate Studies Decree No. 501/2010.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-300 pt-3">
                <div>
                  <span className="text-slate-500">الفصل المطلوب إيقافه / Term: </span>
                  <strong className="font-mono tabular-nums">
                    {meta?.termCode || doc.student.enrolledTerm}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">مدة الإيقاف / Duration: </span>
                  <strong className="font-mono tabular-nums">
                    {formatNumberEn(requestedTerms)} {requestedTerms === 1 ? 'فصل دراسي' : 'فصول'}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">رصيد الإيقاف المستنفد / Used: </span>
                  <strong className="font-mono tabular-nums">
                    {formatNumberEn(doc.student.usedSuspensionTerms)} /{' '}
                    {formatNumberEn(doc.student.maxSuspensionTerms)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">الرصيد المتبقي / Remaining: </span>
                  <strong className="font-mono tabular-nums">
                    {formatNumberEn(remainingQuota)} فصل
                  </strong>
                </div>
              </div>
            </div>

            <div className="print-avoid-break border border-slate-400 p-4 space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <span className="text-slate-500">الوضع الأكاديمي الحالي / Current Standing: </span>
                  <strong>{LIFECYCLE_LABELS[doc.student.currentState]?.ar}</strong>
                </div>
                <div>
                  <span className="text-slate-500">الموقف المالي / Financial Clearance: </span>
                  <strong>
                    {doc.student.financialHold
                      ? 'يوجد حجز مالي — يستلزم تسوية'
                      : 'مستوفٍ (لا توجد مستحقات معلقة)'}
                  </strong>
                </div>
              </div>
              <div className="border-t border-slate-200 pt-2.5">
                <p className="font-bold text-slate-800 mb-1">
                  مبررات وأسباب طلب إيقاف القيد / Stated Grounds & Justification:
                </p>
                <p className="border border-slate-300 bg-slate-50/70 p-2.5 min-h-[48px] text-slate-800">
                  {meta?.reason ||
                    'ظروف شخصية / أكاديمية طارئة موثقة بالمستندات الداعمة وفق الضوابط اللائحية للقرار 501.'}
                </p>
              </div>
              <p className="text-[11px] text-slate-600 pt-1">
                تنويه لائحي: لا تُحتسب مدة إيقاف القيد المعتمد ضمن الحد الأقصى لسنوات الدراسة، مع الالتزام
                باستئناف القيد فور انتهاء الفصل المحدد دون انقطاع متتالي.
              </p>
            </div>

            <div className="print-signature-block grid grid-cols-2 sm:grid-cols-4 gap-5 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">توقيع الطالب / مقدم الطلب</div>
              <div className="border-t border-slate-400 pt-2">توصية المشرف / رئيس القسم</div>
              <div className="border-t border-slate-400 pt-2">مراجعة مسجل الدراسات العليا</div>
              <div className="border-t border-slate-400 pt-2">اعتماد عميد الكلية / الإدارة</div>
            </div>
          </div>
        );
      }

      case 'course_withdrawal_form': {
        const meta = doc.formMeta;
        const isSemesterScope = meta?.withdrawalScope === 'SEMESTER';
        const targetCourse = meta?.courseId
          ? doc.grades.find((g) => g.courseId === meta.courseId) || null
          : null;
        const termCourses = meta?.termCode
          ? doc.grades.filter((g) => g.termCode === meta.termCode)
          : doc.grades;

        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break border border-slate-400 p-4 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-bold text-slate-900">
                  {isSemesterScope
                    ? 'نموذج الانسحاب من المقررات المسجلة للفصل الدراسي بالكامل / Full-Term Withdrawal'
                    : 'نموذج الانسحاب الرسمي من مقرر دراسي / Official Course Withdrawal'}
                </p>
                <span className="font-mono tabular-nums text-[11px] text-slate-700">
                  الفصل / Term: {meta?.termCode || targetCourse?.termCode || doc.student.enrolledTerm}
                </span>
              </div>
              <p className="text-[11px] text-slate-600">
                يُقدَّم هذا النموذج خلال فترة الانسحاب المقررة بالتقويم الجامعي وفق اللائحة (501)، ولا
                يؤثر الانسحاب المعتمد في الموعد المحدد على المعدل التراكمي للطالب.
              </p>
            </div>

            <table className="print-table w-full border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-start">رمز المقرر</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">
                    اسم المقرر الدراسي / Course Title
                  </th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الوحدات</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الفصل</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {!isSemesterScope && (meta?.courseCode || targetCourse) ? (
                  <tr>
                    <td className="border border-slate-400 p-2 font-mono font-semibold">
                      {meta?.courseCode || targetCourse?.courseCode}
                    </td>
                    <td className="border border-slate-400 p-2">
                      {meta?.courseTitleAr || targetCourse?.courseTitleAr} —{' '}
                      <span className="text-slate-600">
                        {meta?.courseTitleEn || targetCourse?.courseTitleEn}
                      </span>
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                      {formatNumberEn(meta?.courseCredits ?? targetCourse?.credits ?? 3)}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                      {meta?.termCode || targetCourse?.termCode || '—'}
                    </td>
                    <td className="border border-slate-400 p-2 text-center font-semibold">
                      طلب انسحاب (W)
                    </td>
                  </tr>
                ) : termCourses.length > 0 ? (
                  termCourses.map((g) => (
                    <tr key={g.gradeId}>
                      <td className="border border-slate-400 p-2 font-mono font-semibold">
                        {g.courseCode}
                      </td>
                      <td className="border border-slate-400 p-2">
                        {g.courseTitleAr} — <span className="text-slate-600">{g.courseTitleEn}</span>
                      </td>
                      <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                        {formatNumberEn(g.credits)}
                      </td>
                      <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                        {g.termCode}
                      </td>
                      <td className="border border-slate-400 p-2 text-center font-semibold">
                        طلب انسحاب (W)
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={5} className="border border-slate-400 p-3 text-center text-slate-500">
                      لم يُحدَّد مقرر مسجل مسبقاً — يُستكمل قيد المقرر يدوياً من جدول الطالب
                    </td>
                  </tr>
                )}
              </tbody>
            </table>

            <div className="print-avoid-break border border-slate-400 p-3.5 space-y-1.5">
              <p className="font-bold text-slate-800">سبب طلب الانسحاب / Withdrawal Reason:</p>
              <p className="border border-slate-300 bg-slate-50/70 p-2.5 min-h-[44px] text-slate-800">
                {meta?.reason || 'رغبة الطالب في تخفيف العبء الدراسي ضمن الفترة النظامية المسموح بها.'}
              </p>
            </div>

            <div className="print-signature-block grid grid-cols-2 sm:grid-cols-4 gap-5 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">توقيع الطالب</div>
              <div className="border-t border-slate-400 pt-2">أستاذ المقرر</div>
              <div className="border-t border-slate-400 pt-2">اعتماد رئيس القسم العلمي</div>
              <div className="border-t border-slate-400 pt-2">تسجيل مسجل الدراسات العليا</div>
            </div>
          </div>
        );
      }

      case 'incomplete_course_form': {
        const meta = doc.formMeta;
        const targetCourse = meta?.courseId
          ? doc.grades.find((g) => g.courseId === meta.courseId) || null
          : doc.grades[0] || null;
        const courseCode = meta?.courseCode || targetCourse?.courseCode || '—';
        const courseTitleAr = meta?.courseTitleAr || targetCourse?.courseTitleAr || 'لم يُحدد مقرر';
        const courseTitleEn = meta?.courseTitleEn || targetCourse?.courseTitleEn || 'Course Not Specified';
        const midtermVal =
          meta?.midtermScore !== undefined ? meta.midtermScore : targetCourse?.midtermScore;
        const activityVal =
          meta?.researchActivity !== undefined
            ? meta.researchActivity
            : targetCourse?.researchActivity;
        const absenceVal =
          meta?.absencePercentage !== undefined
            ? meta.absencePercentage
            : targetCourse?.absencePercentage;
        const excuseApproved =
          meta?.hasApprovedExcuse !== undefined
            ? meta.hasApprovedExcuse
            : targetCourse?.hasApprovedExcuse;

        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break border border-slate-400 p-4 space-y-2">
              <p className="font-bold text-slate-900">
                محضر وطلب تقدير «غير مكمل في مقرر» (Incomplete Grade — IC) وفق القرار رقم (501)
              </p>
              <p className="text-[11px] text-slate-600">
                يُمنح تقدير (غير مكمل) حصراً للطالب الذي استوفى أعمال الفصل (الامتحان النصفي والنشاط
                البحثي) وتغيب عن الامتحان النهائي أو تعذّر استكمال متطلب نهائي بعذر قهري مقبول من القسم
                والكلية، على أن يُستكمل المقرر خلال الأجل المحدد أدناه.
              </p>
            </div>

            <table className="print-table w-full border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-start">رمز المقرر</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">اسم المقرر</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الفصل</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النصفي (20)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النشاط (20)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">النهائي (60)</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">الغياب / العذر</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-400 p-2 font-mono font-semibold">{courseCode}</td>
                  <td className="border border-slate-400 p-2">
                    <div>{courseTitleAr}</div>
                    <div className="text-[10px] text-slate-500">{courseTitleEn}</div>
                  </td>
                  <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                    {meta?.termCode || targetCourse?.termCode || doc.student.enrolledTerm}
                  </td>
                  <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                    {typeof midtermVal === 'number' ? midtermVal : midtermVal === 'MASKED_FINANCIAL_HOLD' ? 'محجوب' : '—'}
                  </td>
                  <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                    {typeof activityVal === 'number' ? activityVal : activityVal === 'MASKED_FINANCIAL_HOLD' ? 'محجوب' : '—'}
                  </td>
                  <td className="border border-slate-400 p-2 text-center font-semibold text-amber-900">
                    غير مكمل (مؤجل)
                  </td>
                  <td className="border border-slate-400 p-2 text-center font-mono tabular-nums">
                    {typeof absenceVal === 'number' ? `${absenceVal}%` : '—'} ·{' '}
                    {excuseApproved ? 'عذر معتمد' : 'قيد الاعتماد'}
                  </td>
                </tr>
              </tbody>
            </table>

            <div className="print-avoid-break grid grid-cols-1 sm:grid-cols-3 gap-3 border border-slate-400 p-3.5 bg-slate-50">
              <div>
                <span className="text-slate-500">آخر موعد للاستكمال / Completion Deadline: </span>
                <strong className="font-mono tabular-nums">
                  {meta?.incompleteDeadline || 'نهاية الأسبوع الثاني من الفصل التالي'}
                </strong>
              </div>
              <div className="sm:col-span-2">
                <span className="text-slate-500">المتطلب المؤجل / العذر الموثق: </span>
                <span className="text-slate-900 font-medium">
                  {meta?.reason ||
                    'تغيب عن الامتحان النهائي بعذر طبي/قهري مقبول، مع استيفاء كافة أعمال السنة.'}
                </span>
              </div>
            </div>

            <div className="print-signature-block grid grid-cols-2 sm:grid-cols-4 gap-5 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">توقيع الطالب</div>
              <div className="border-t border-slate-400 pt-2">أستاذ المقرر (إقرار أعمال السنة)</div>
              <div className="border-t border-slate-400 pt-2">اعتماد رئيس القسم العلمي</div>
              <div className="border-t border-slate-400 pt-2">اعتماد عميد الكلية / الامتحانات</div>
            </div>
          </div>
        );
      }

      case 'file_withdrawal_form': {
        const meta = doc.formMeta;
        return (
          <div className="space-y-4 text-xs">
            <div className="print-avoid-break border-2 border-slate-900 bg-slate-50/50 p-4 space-y-2">
              <p className="font-bold text-slate-900">
                إقرار وطلب سحب ملف نهائي وإخلاء طرف من الدراسات العليا / Final File Withdrawal & Clearance
              </p>
              <p className="text-[11px] text-slate-700 leading-relaxed">
                أقر أنا الطالب الموضحة بياناتي أعلاه برغبتي التامة في سحب ملفي الأكاديمي وإنهاء قيدي
                بالدراسات العليا نهائياً بـ{visualIdentity.institutionNameAr}، مع علمي التام بأن هذا
                الإجراء يترتب عليه إلغاء القيد نهائياً وفق أحكام القرار رقم (501) ولا يترتب عليه أي
                التزام على الجامعة مستقبلاً.
              </p>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-slate-300 pt-2.5">
                <div>
                  <span className="text-slate-500">الوحدات المنجزة: </span>
                  <strong className="font-mono tabular-nums">
                    {formatNumberEn(doc.student.earnedCredits)} /{' '}
                    {formatNumberEn(doc.student.requiredCredits)}
                  </strong>
                </div>
                <div>
                  <span className="text-slate-500">الحالة اللائحية الحالية: </span>
                  <strong>{LIFECYCLE_LABELS[doc.student.currentState]?.ar}</strong>
                </div>
                <div>
                  <span className="text-slate-500">فصل الالتحاق: </span>
                  <strong className="font-mono tabular-nums">{doc.student.enrolledTerm}</strong>
                </div>
                <div>
                  <span className="text-slate-500">الخلو المالي: </span>
                  <strong className={doc.student.financialHold ? 'text-red-800' : 'text-emerald-900'}>
                    {doc.student.financialHold ? 'يوجد حجز مالي (غير خالي الطرف)' : 'خالي الطرف مالياً'}
                  </strong>
                </div>
              </div>
            </div>

            <table className="print-table w-full border border-slate-400 border-collapse">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 p-2 text-start">الجهة الإدارية / الوحدة</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">حالة إخلاء الطرف</th>
                  <th scope="col" className="border border-slate-400 p-2 text-start">ملاحظات المسؤول المختص</th>
                  <th scope="col" className="border border-slate-400 p-2 text-center">التوقيع والختم</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-slate-400 p-2 font-medium">1. الشؤون المالية والخزينة</td>
                  <td className="border border-slate-400 p-2 text-center font-semibold">
                    {doc.student.financialHold ? '☐ معلق (حجز مالي)' : '☑ خالي الطرف'}
                  </td>
                  <td className="border border-slate-400 p-2 text-slate-600">
                    {doc.student.financialHold
                      ? 'يتطلب سداد المستحقات قبل تسليم الملف الأصلي'
                      : 'لا توجد التزامات مالية'}
                  </td>
                  <td className="border border-slate-400 p-2 text-center text-slate-400">……………</td>
                </tr>
                <tr>
                  <td className="border border-slate-400 p-2 font-medium">2. المكتبة المركزية والبحثية</td>
                  <td className="border border-slate-400 p-2 text-center">☐ لا توجد عهدة مكتبية</td>
                  <td className="border border-slate-400 p-2 text-slate-600">مراجعة إعارة الكتب والرسائل</td>
                  <td className="border border-slate-400 p-2 text-center text-slate-400">……………</td>
                </tr>
                <tr>
                  <td className="border border-slate-400 p-2 font-medium">3. رئاسة القسم العلمي</td>
                  <td className="border border-slate-400 p-2 text-center">☐ موافقة وإخلاء عهدة</td>
                  <td className="border border-slate-400 p-2 text-slate-600">
                    {doc.thesis ? `رسالة مسجلة: ${doc.thesis.titleAr}` : 'لا توجد معامل / عهدة معلقة'}
                  </td>
                  <td className="border border-slate-400 p-2 text-center text-slate-400">……………</td>
                </tr>
                <tr>
                  <td className="border border-slate-400 p-2 font-medium">4. مكتب مسجل الدراسات العليا</td>
                  <td className="border border-slate-400 p-2 text-center">☐ مطابقة وتسليم الملف</td>
                  <td className="border border-slate-400 p-2 text-slate-600">
                    {meta?.clearanceNotes || 'تجهيز أصل الشهادة، كشف الدرجات، وإلغاء البطاقة الجامعية'}
                  </td>
                  <td className="border border-slate-400 p-2 text-center text-slate-400">……………</td>
                </tr>
              </tbody>
            </table>

            {meta?.reason && (
              <div className="print-avoid-break border border-slate-400 p-3">
                <strong>سبب طلب سحب الملف: </strong>
                <span>{meta.reason}</span>
              </div>
            )}

            <div className="print-signature-block grid grid-cols-3 gap-6 pt-8 text-center">
              <div className="border-t border-slate-400 pt-2">توقيع الطالب (المستلم لأصل الملف)</div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مسجل الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradRegistrar.nameAr}</div>
              </div>
              <div className="border-t border-slate-400 pt-2">
                <div className="font-semibold">مدير إدارة الدراسات العليا</div>
                <div className="text-[10px] text-slate-600 mt-0.5">{OFFICIAL_SIGNATORIES.gradDirector.nameAr}</div>
              </div>
            </div>
          </div>
        );
      }

      case 'course_results_roster':
      case 'student_profile_credential':
      case 'batch_student_profiles':
        return null;
    }
  };

  const renderOfficialDocumentSheet = (
    doc: VerifiedDocumentPayload,
    mode: 'inline' | 'preview' | 'print' | 'pdf'
  ) => {
    const showSec = (id: OfficialDocSectionId) => officialPrintSections[id] !== false;
    const isPdf = mode === 'pdf';
    const isPreview = mode === 'preview' || mode === 'inline';

    return (
      <div
        dir="rtl"
        className={
          isPdf
            ? 'relative overflow-hidden w-[794px] bg-white p-8 text-slate-900'
            : isPreview
              ? 'relative overflow-hidden text-slate-900'
              : 'batch-print-only print-only-sheet relative overflow-hidden mx-auto max-w-[210mm] rounded-lg border border-slate-300 bg-white p-8 shadow-sm text-slate-900'
        }
      >
        <DynamicPrintWatermark
          identity={visualIdentity}
          status={doc.revokedAt ? 'REVOKED' : doc.isDraftWatermark ? 'DRAFT' : 'OFFICIAL'}
          serialNo={doc.serialNo}
          referenceNo={doc.student?.registrationNo}
          verificationHash={doc.hash}
          issuedAt={doc.issuedAt}
          isAr={true}
          fixedInPrint={!isPdf && !isPreview}
        />
        {doc.revokedAt && (
          <div className="mb-4 border-2 border-red-600 bg-red-50 px-4 py-2 text-center text-xs font-bold text-red-800">
            وثيقة ملغاة ولا يُعتد بها رسمياً — REVOKED DOCUMENT (
            {formatDateEn(doc.revokedAt, true)}
            {doc.revokedReason ? ` · ${doc.revokedReason}` : ''})
          </div>
        )}

        {doc.isDraftWatermark && !doc.revokedAt && (
          <div className="pointer-events-none select-none mb-4 border border-dashed border-red-400 bg-red-50/70 px-3 py-1.5 text-center text-xs font-bold text-red-700">
            {t.reports.draftWatermark}
          </div>
        )}

        {/* Official Libyan Ministry & University Letterhead */}
        {showSec('letterhead') && (
          <div className="print-letterhead flex items-center justify-between border-b-2 border-slate-900 pb-4 mb-6">
            <div className="space-y-1 text-xs">
              <p className="font-bold text-sm">{visualIdentity.ministryLineAr}</p>
              <p className="font-bold" style={{ color: visualIdentity.primaryColor }}>
                {visualIdentity.institutionNameAr} — {visualIdentity.deanshipAr}
              </p>
              <p className="text-[11px] text-slate-600">{visualIdentity.decreeBadgeAr}</p>
              {doc.serialNo && (
                <p className="text-[11px] font-mono text-slate-700">
                  الرقم المتسلسل: {doc.serialNo}
                </p>
              )}
            </div>

            {/* Official Configurable Crest / Seal */}
            <div className="flex flex-col items-center">
              <BrandMark identity={visualIdentity} size={56} doubleSealRing />
              <span className="text-[10px] font-mono text-slate-600 mt-1">
                {visualIdentity.sealMonogram}
              </span>
            </div>

            <div className="flex flex-col items-end">
              <img
                src={doc.qrDataUrl}
                alt="QR Verification"
                className="w-20 h-20 border border-slate-300 p-0.5"
                referrerPolicy="no-referrer"
              />
              <span className="text-[10px] font-mono text-slate-600 mt-1">تحقق رقمي QR</span>
            </div>
          </div>
        )}

        {showSec('title') && (
          <div className="print-avoid-break text-center mb-5">
            <h3 className="text-base font-bold text-slate-900">
              {REPORT_FORM_LABELS[doc.formType].ar}
            </h3>
            <p className="text-xs text-slate-600">{REPORT_FORM_LABELS[doc.formType].en}</p>
          </div>
        )}

        {/* Student Identification Strip */}
        {showSec('identity') && (
          <div className="print-profile-strip grid grid-cols-2 sm:grid-cols-3 gap-2 border border-slate-400 bg-slate-50 p-3 mb-5 text-xs">
            <div>
              <span className="text-slate-600">الاسم: </span>
              <strong>{doc.student.fullNameAr}</strong>
            </div>
            <div>
              <span className="text-slate-600">رقم القيد: </span>
              <strong className="font-mono">{doc.student.registrationNo}</strong>
            </div>
            <div>
              <span className="text-slate-600">الرقم الوطني: </span>
              <strong className="font-mono">{doc.student.nationalId}</strong>
            </div>
            <div>
              <span className="text-slate-600">الكلية: </span>
              <span>{doc.student.collegeNameAr}</span>
            </div>
            <div>
              <span className="text-slate-600">القسم: </span>
              <span>{doc.student.departmentNameAr}</span>
            </div>
            <div>
              <span className="text-slate-600">الدرجة: </span>
              <span>{DEGREE_TRACK_LABELS[doc.student.degreeTrack].ar}</span>
            </div>
          </div>
        )}

        {showSec('body') && renderFormBody(doc)}

        {showSec('footer') && (
          <div className="print-archival-footer mt-8 pt-3 border-t border-slate-300 flex flex-wrap items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
            <span>
              {doc.serialNo ? `${doc.serialNo} · ` : ''}SHA-256: {doc.hash}
            </span>
            <span>Issued: {doc.issuedAt}</span>
          </div>
        )}

        {!isPdf && showSec('pageNumbers') && (
          <div className="screen-only-in-print mt-4 flex items-center justify-center border-t border-slate-200 pt-2.5 text-[11px] font-mono tabular-nums text-slate-500">
            {isAr
              ? `صفحة ${formatNumberEn(1)} من ${formatNumberEn(1)}`
              : `Page ${formatNumberEn(1)} of ${formatNumberEn(1)}`}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Controls Bar (hidden when printing A4) */}
      <div className="no-print space-y-6">
        <div className="border-b border-slate-200 pb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold text-slate-900">{t.reports.title}</h2>
            <p className="text-xs text-slate-600 mt-1">{t.reports.subtitle}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {actor && actor.activeRole !== RoleCode.GRADUATE_STUDENT && (
              <button
                type="button"
                onClick={() => setShowCourseResultsSheet(true)}
                className="min-h-[40px] inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Printer className="w-4 h-4 shrink-0 text-emerald-800" aria-hidden="true" />
                <span>{isAr ? 'كشوف النتائج (A4)' : 'Results Sheets (A4)'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setQrScannerOverlayOpen(true)}
              className="btn-brand min-h-[40px] inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0"
            >
              <Camera className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'مسح QR' : 'Scan QR'}</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 rounded-lg border border-slate-200 bg-white p-5 items-end">
          <div className="lg:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {t.reports.selectForm}
            </label>
            <SearchableSelect
              value={formType}
              onChange={(val) => setFormType(val as ReportFormType)}
              options={reportFormOptions}
              size="md"
              minWidth={320}
              searchPlaceholder={
                isAr ? 'ابحث بالشهادة أو الكشف أو النموذج...' : 'Search certificate or form...'
              }
              ariaLabel={t.reports.selectForm}
            />
          </div>

          <div className="lg:col-span-4">
            <label className="block text-xs font-medium text-slate-700 mb-1.5">
              {t.reports.selectStudent}
            </label>
            <SearchableSelect
              value={selectedStudentId}
              onChange={onSelectStudent}
              options={studentOptions}
              size="md"
              showGroupFilters
              minWidth={320}
              searchPlaceholder={
                isAr ? 'ابحث برقم القيد أو الاسم أو البرنامج...' : 'Search student reg. no or name...'
              }
              ariaLabel={t.reports.selectStudent}
            />
          </div>

          <div className="lg:col-span-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!canIssueOrRevoke || busy || pdfExportBusy || restrictedFormBlocked}
              onClick={handleIssue}
              title={
                restrictedFormBlocked
                  ? isAr
                    ? 'يتطلب استيفاء الشروط الخمسة للخريج (حالة خريج، استكمال المتطلبات، اعتماد النتائج، السداد الكامل، وإخلاء الطرف)'
                    : 'Requires all 5 graduate conditions (Graduated, Requirements, Locked Results, Fees Paid, Clearance)'
                  : undefined
              }
              className="flex-1 min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-800 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
            >
              <FileCheck2 className="w-4 h-4 shrink-0" />
              <span>
                {busy
                  ? isAr
                    ? 'جاري الإصدار...'
                    : 'Issuing...'
                  : isStudentDraftViewer
                    ? isAr
                      ? 'معاينة مسودة طالب (غير رسمية)'
                      : 'Preview Student Draft'
                    : t.reports.generateBtn}
              </span>
            </button>
            <button
              type="button"
              disabled={
                !selectedStudentId ||
                busy ||
                pdfExportBusy ||
                restrictedFormBlocked ||
                (!canIssueOrRevoke && !issuedDoc)
              }
              onClick={handleDirectPdfExportFromToolbar}
              title={
                restrictedFormBlocked
                  ? isAr
                    ? 'التصدير محظور قبل استيفاء الشروط الخمسة للخريج'
                    : 'Export blocked until all 5 graduate conditions are satisfied'
                  : isAr
                    ? 'توليد وتنزيل ملف PDF بصيغة A4 مباشرة'
                    : 'Generate and download official A4 PDF directly'
              }
              className="min-h-[40px] sm:min-h-0 inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3.5 py-2 text-sm font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              {pdfExportBusy ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <FileDown className="w-4 h-4 shrink-0" />
              )}
              <span>
                {pdfExportBusy
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                    ? 'تصدير PDF'
                    : 'Export PDF'}
              </span>
            </button>
            {issuedDoc && (
              <>
                <button
                  type="button"
                  disabled={
                    (issuedDoc.formType === 'graduation_certificate' ||
                      issuedDoc.formType === 'official_transcript') &&
                    (Boolean(issuedDoc.isDraftWatermark) ||
                      Boolean(issuedDoc.revokedAt) ||
                      restrictedFormBlocked)
                  }
                  onClick={() => setPrintPreviewOpen(true)}
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <Printer className="w-4 h-4 shrink-0" />
                  <span>{t.reports.printBtn}</span>
                </button>
                <button
                  type="button"
                  onClick={handleCopyVerificationCode}
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  {copiedCode ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                  )}
                  <span>
                    {copiedCode
                      ? isAr
                        ? 'تم النسخ'
                        : 'Copied'
                      : isAr
                        ? 'نسخ الرمز'
                        : 'Copy Code'}
                  </span>
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(
                    isAr
                      ? `${visualIdentity.institutionNameAr} — التحقق من وثيقة رسمية\nالوثيقة: ${REPORT_FORM_LABELS[issuedDoc.formType].ar}\nالرقم المتسلسل: ${issuedDoc.serialNo}\nرقم القيد: ${issuedDoc.student.registrationNo}\nرابط التحقق: ${issuedDoc.verifyUrl}`
                      : `${visualIdentity.institutionNameEn} — Official Document Verification\nDocument: ${REPORT_FORM_LABELS[issuedDoc.formType].en}\nSerial No: ${issuedDoc.serialNo}\nReg. No: ${issuedDoc.student.registrationNo}\nVerify URL: ${issuedDoc.verifyUrl}`
                  )}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[40px] sm:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
                >
                  <MessageCircle className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{isAr ? 'مشاركة واتساب' : 'WhatsApp'}</span>
                </a>
              </>
            )}
          </div>
        </div>

        {(formType === 'suspension_request_form' ||
          formType === 'course_withdrawal_form' ||
          formType === 'incomplete_course_form' ||
          formType === 'file_withdrawal_form') && (
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
              <span className="font-semibold text-slate-900">
                {isAr
                  ? `بيانات تعبئة ${REPORT_FORM_LABELS[formType].ar}`
                  : `Form Details — ${REPORT_FORM_LABELS[formType].en}`}
              </span>
              {selectedStudentObj && formType === 'suspension_request_form' && (
                <span className="font-mono tabular-nums text-[11px] text-slate-600">
                  {isAr
                    ? `رصيد الإيقاف المستخدم: ${formatNumberEn(selectedStudentObj.usedSuspensionTerms)} / ${formatNumberEn(selectedStudentObj.maxSuspensionTerms)}`
                    : `Suspension Quota Used: ${formatNumberEn(selectedStudentObj.usedSuspensionTerms)} / ${formatNumberEn(selectedStudentObj.maxSuspensionTerms)}`}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              {formType === 'course_withdrawal_form' && (
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'نطاق الانسحاب' : 'Withdrawal Scope'}
                  </label>
                  <select
                    value={formWithdrawalScope}
                    onChange={(e) =>
                      setFormWithdrawalScope(e.target.value as 'COURSE' | 'SEMESTER')
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                  >
                    <option value="COURSE">
                      {isAr ? 'انسحاب من مقرر واحد' : 'Single Course Withdrawal'}
                    </option>
                    <option value="SEMESTER">
                      {isAr ? 'انسحاب من الفصل بالكامل' : 'Full Semester Withdrawal'}
                    </option>
                  </select>
                </div>
              )}

              {((formType === 'course_withdrawal_form' && formWithdrawalScope === 'COURSE') ||
                formType === 'incomplete_course_form') && (
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'المقرر الدراسي المعني' : 'Target Course'}
                  </label>
                  {studentCourseOptions.length > 0 ? (
                    <SearchableSelect
                      value={formCourseId}
                      onChange={setFormCourseId}
                      options={studentCourseOptions}
                      size="sm"
                      ariaLabel={isAr ? 'المقرر الدراسي المعني' : 'Target Course'}
                      searchPlaceholder={isAr ? 'ابحث برمز المقرر أو اسمه...' : 'Search course...'}
                    />
                  ) : (
                    <div className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-slate-500">
                      {isAr
                        ? 'لا توجد مقررات مسجلة للطالب حالياً'
                        : 'No registered courses for this student'}
                    </div>
                  )}
                </div>
              )}

              {(formType === 'suspension_request_form' ||
                formType === 'course_withdrawal_form' ||
                formType === 'incomplete_course_form') && (
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الفصل الدراسي' : 'Academic Term'}
                  </label>
                  {termSelectOptions.length > 0 ? (
                    <SearchableSelect
                      value={formTermCode}
                      onChange={setFormTermCode}
                      options={termSelectOptions}
                      size="sm"
                      ariaLabel={isAr ? 'الفصل الدراسي' : 'Academic Term'}
                    />
                  ) : (
                    <input
                      type="text"
                      value={formTermCode}
                      onChange={(e) => setFormTermCode(e.target.value)}
                      placeholder="2026-SPRING"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono"
                    />
                  )}
                </div>
              )}

              {formType === 'suspension_request_form' && (
                <div className="md:col-span-2">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'عدد الفصول' : 'Suspension Terms'}
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={selectedStudentObj?.maxSuspensionTerms ?? 2}
                    value={formSuspensionTerms}
                    onChange={(e) => setFormSuspensionTerms(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
              )}

              {formType === 'incomplete_course_form' && (
                <div className="md:col-span-3">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'آخر موعد لاستكمال المقرر' : 'Completion Deadline'}
                  </label>
                  <input
                    type="date"
                    value={formIncompleteDeadline}
                    onChange={(e) => setFormIncompleteDeadline(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                  />
                </div>
              )}

              <div
                className={
                  formType === 'file_withdrawal_form' ? 'md:col-span-6' : 'md:col-span-5'
                }
              >
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {formType === 'incomplete_course_form'
                    ? isAr
                      ? 'المتطلب المؤجل / العذر المقبول'
                      : 'Deferred Requirement / Excuse'
                    : isAr
                      ? 'المبررات / سبب الطلب'
                      : 'Reason / Justification'}
                </label>
                <input
                  type="text"
                  value={formReason}
                  onChange={(e) => setFormReason(e.target.value)}
                  placeholder={
                    isAr
                      ? 'اكتب سبب الطلب أو العذر اللائحي الموثق...'
                      : 'Enter statutory justification or reason...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </div>

              {formType === 'file_withdrawal_form' && (
                <div className="md:col-span-6">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'ملاحظات إخلاء الطرف وتسليم أصل الملف' : 'Clearance & Handover Notes'}
                  </label>
                  <input
                    type="text"
                    value={formClearanceNotes}
                    onChange={(e) => setFormClearanceNotes(e.target.value)}
                    placeholder={
                      isAr
                        ? 'مثال: تسليم أصل الشهادة الثانوية/البكالوريوس وكشف الدرجات...'
                        : 'e.g., Original degree certificate & transcript handed over...'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {/* 5-Condition Statutory Graduation Issuance Gate & Clearance Panel */}
        {isRestrictedGradForm && selectedStudentId && (
          <div
            className={`rounded-lg border p-4 space-y-3 text-xs ${
              isSelectedStudentEligible
                ? 'border-emerald-300 bg-emerald-50/40'
                : 'border-amber-300 bg-amber-50/40'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/80 pb-2.5">
              <div className="flex items-center gap-2">
                {isSelectedStudentEligible ? (
                  <ShieldCheck aria-hidden="true" className="w-4 h-4 text-emerald-800 shrink-0" />
                ) : (
                  <ShieldAlert aria-hidden="true" className="w-4 h-4 text-amber-800 shrink-0" />
                )}
                <div>
                  <div className="font-bold text-slate-900">
                    {isAr
                      ? 'ضوابط إصدار وطباعة الإفادة النهائية وكشف درجات الخريج (الشروط الخمسة الإلزامية)'
                      : 'Mandatory 5-Condition Gate for Final Graduation Attestation & Official Graduate Transcript'}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    {isSelectedStudentEligible
                      ? isAr
                        ? 'استوفى الخريج جميع الضوابط الخمسة اللائحية والمالية والإدارية — الإصدار والطباعة وتصدير PDF معتمدة.'
                        : 'All 5 statutory, academic, financial, and clearance requirements satisfied — issuance, printing, and PDF export unlocked.'
                      : isAr
                        ? 'يُمنع إصدار أو طباعة أو تصدير الإفادة النهائية أو كشف درجات الخريج حتى استيفاء كافة الشروط الخمسة أدناه:'
                        : 'Issuing, printing, or exporting the Final Graduation Attestation or Official Graduate Transcript is strictly blocked until all 5 conditions pass:'}
                  </p>
                </div>
              </div>
              {eligibilityLoading && (
                <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>{isAr ? 'جاري الفحص...' : 'Checking...'}</span>
                </span>
              )}
            </div>

            {eligibility && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-start gap-2">
                    <AnimatedTaskCheckmark checked={eligibility.checks.isGraduated} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {isAr ? '1. حالة الطالب: خريج' : '1. Graduated Status'}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5">
                        {selectedStudentObj
                          ? isAr
                            ? LIFECYCLE_LABELS[selectedStudentObj.currentState]?.ar ??
                              selectedStudentObj.currentState
                            : LIFECYCLE_LABELS[selectedStudentObj.currentState]?.en ??
                              selectedStudentObj.currentState
                          : eligibility.checks.isGraduated
                            ? isAr
                              ? LIFECYCLE_LABELS[StudentLifecycleState.GRADUATED].ar
                              : LIFECYCLE_LABELS[StudentLifecycleState.GRADUATED].en
                            : isAr
                              ? 'غير مكتمل'
                              : 'Not Graduated'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-start gap-2">
                    <AnimatedTaskCheckmark checked={eligibility.checks.requirementsCompleted} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {isAr ? '2. استكمال متطلبات التخرج' : '2. Requirements Complete'}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                        {formatNumberEn(eligibility.details.earnedCredits)}/{formatNumberEn(eligibility.details.requiredCredits)}{' '}
                        {isAr ? 'وحدة' : 'cr'} ·{' '}
                        {eligibility.details.cumulativeGpa.toFixed(2)}%
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-start gap-2">
                    <AnimatedTaskCheckmark checked={eligibility.checks.gradesApproved} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {isAr ? '3. اعتماد وقفْل النتائج' : '3. Results Approved & Locked'}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                        {isAr
                          ? `${formatNumberEn(eligibility.details.totalGradesCount - eligibility.details.unlockedGradesCount)}/${formatNumberEn(eligibility.details.totalGradesCount)} مقفل`
                          : `${formatNumberEn(eligibility.details.totalGradesCount - eligibility.details.unlockedGradesCount)}/${formatNumberEn(eligibility.details.totalGradesCount)} locked`}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-start gap-2">
                    <AnimatedTaskCheckmark checked={eligibility.checks.feesPaidInFull} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {isAr ? '4. سداد الرسوم بالكامل' : '4. Fees Paid in Full'}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                        {formatNumberEn(eligibility.details.tuitionBalanceDue)} {isAr ? 'د.ل' : 'LYD'}
                        {eligibility.details.financialHold
                          ? isAr
                            ? ' · حجز مالي'
                            : ' · Hold'
                          : ''}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-lg border border-slate-200 bg-white p-2.5 flex items-start gap-2">
                    <AnimatedTaskCheckmark checked={eligibility.checks.clearanceCompleted} size="sm" className="mt-0.5" />
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900">
                        {isAr ? '5. إخلاء الطرف الإداري' : '5. Admin Clearance'}
                      </div>
                      <div className="text-[11px] text-slate-600 mt-0.5 truncate" title={eligibility.details.clearanceDecreeRef || undefined}>
                        {eligibility.checks.clearanceCompleted
                          ? eligibility.details.clearanceDecreeRef || (isAr ? 'مكتمل' : 'Cleared')
                          : isAr
                            ? 'غير مكتمل'
                            : 'Pending'}
                      </div>
                    </div>
                  </div>
                </div>

                {!eligibility.eligible && eligibility.blockersAr.length > 0 && (
                  <div className="rounded-lg border border-red-200 bg-red-50/70 px-3.5 py-2.5 space-y-1 text-[11px] text-red-900">
                    <div className="font-semibold">
                      {isAr ? 'أسباب منع الإصدار والطباعة الحالية:' : 'Active Issuance & Print Blockers:'}
                    </div>
                    <ul className="list-disc ps-4 space-y-0.5">
                      {(isAr ? eligibility.blockersAr : eligibility.blockersEn).map((msg, idx) => (
                        <li key={idx}>{msg}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {canManageGraduationClearance && eligibility.checks.isGraduated && (
                  <div className="rounded-lg border border-slate-200 bg-white p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {isAr
                          ? 'اعتماد إخلاء الطرف النهائي للتخرج (Graduation Clearance)'
                          : 'Official Graduation Clearance Sign-Off'}
                      </span>
                      {eligibility.details.clearanceCompletedAt && (
                        <span className="font-mono text-[11px] text-slate-500">
                          {formatDateTimeEn(eligibility.details.clearanceCompletedAt, isAr)}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end">
                      <div className="md:col-span-4">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'مرجع نموذج إخلاء الطرف / القرار *' : 'Clearance Ref / Decree No *'}
                        </label>
                        <input
                          type="text"
                          value={clearanceDecreeRef}
                          onChange={(e) => setClearanceDecreeRef(e.target.value)}
                          placeholder={isAr ? 'مثال: CLR-2026-104' : 'e.g. CLR-2026-104'}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div className="md:col-span-5">
                        <label className="block text-[11px] font-medium text-slate-700 mb-1">
                          {isAr ? 'ملاحظات المكتبة والمعامل والخزينة' : 'Library / Lab / Finance Notes'}
                        </label>
                        <input
                          type="text"
                          value={clearanceNotes}
                          onChange={(e) => setClearanceNotes(e.target.value)}
                          placeholder={
                            isAr
                              ? 'خالي الطرف من المكتبة، المعامل، والشؤون المالية'
                              : 'Cleared by Library, Laboratories, and Treasury'
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div className="md:col-span-3 flex items-center gap-2">
                        {!eligibility.checks.clearanceCompleted ? (
                          <button
                            type="button"
                            disabled={clearanceBusy}
                            onClick={() => void handleSaveGraduationClearance(true)}
                            className="w-full rounded-lg border border-emerald-700 bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                          >
                            {clearanceBusy
                              ? isAr
                                ? 'جاري الحفظ...'
                                : 'Saving...'
                              : isAr
                                ? 'تأكيد إخلاء الطرف'
                                : 'Confirm Clearance'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={clearanceBusy}
                            onClick={() => void handleSaveGraduationClearance(false)}
                            className="w-full rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-100 disabled:opacity-50 whitespace-nowrap"
                          >
                            {clearanceBusy
                              ? isAr
                                ? 'جاري الإلغاء...'
                                : 'Updating...'
                              : isAr
                                ? 'تعليق إخلاء الطرف'
                                : 'Revoke Clearance'}
                          </button>
                        )}
                      </div>
                    </div>
                    {clearanceFeedback && (
                      <div
                        className={`rounded border px-3 py-1.5 text-[11px] font-medium ${
                          clearanceFeedback.type === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                      >
                        {clearanceFeedback.text}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* Graduation Readiness Pipeline & Instant Package Issuance Bar */}
        <div className="rounded-lg border border-emerald-200 bg-emerald-50/60 px-5 py-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <Award aria-hidden="true" className="w-5 h-5 text-emerald-800 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <div className="text-xs font-bold text-slate-900">
                  {isAr
                    ? 'مسار جاهزية التخرج والإصدار الموحد (الإفادة النهائية + كشف درجات الخريج)'
                    : 'Graduation Readiness Pipeline & One-Click Package Issuance (Attestation + Transcript)'}
                </div>
                <p className="text-[11px] text-slate-600">
                  {graduatedStudents.length > 0
                    ? isAr
                      ? `متاح حصراً للخريجين المستوفين للشروط الخمسة (حالة خريج، متطلبات كاملة، نتائج مقفلة، رسوم مدفوعة، وإخلاء طرف): ${formatNumberEn(graduatedStudents.length)} خريج مستوفٍ.`
                      : `Strictly reserved for actual graduates satisfying all 5 conditions (Graduated, Requirements, Locked Grades, Paid Fees, Clearance): ${formatNumberEn(graduatedStudents.length)} eligible graduate(s).`
                    : isAr
                      ? 'لا يوجد خريجون مستوفون لجميع الشروط الخمسة حالياً؛ يُحظر إصدار الإفادة النهائية قبل التخرج والاعتماد والسداد وإخلاء الطرف.'
                      : 'No candidates currently satisfy all 5 statutory graduation requirements; issuance is disabled until graduation, lock, payment, and clearance.'}
                </p>
              </div>
            </div>

            {pipelineData && (
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums shrink-0">
                <span className="rounded border border-emerald-300 bg-white px-2 py-0.5 text-emerald-900 font-semibold">
                  {isAr ? 'جاهز للإصدار:' : 'Ready:'}{' '}
                  {formatNumberEn(pipelineData.summary.readyForIssuanceCount)}
                </span>
                <span className="rounded border border-amber-300 bg-white px-2 py-0.5 text-amber-900 font-semibold">
                  {isAr ? 'بانتظار إخلاء الطرف:' : 'Awaiting Clearance:'}{' '}
                  {formatNumberEn(pipelineData.summary.pendingClearanceCount)}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-slate-800 font-semibold">
                  {isAr ? 'حزمة مكتملة:' : 'Issued:'}{' '}
                  {formatNumberEn(pipelineData.summary.fullyIssuedCount)}
                </span>
                <span className="rounded border border-slate-300 bg-white px-2 py-0.5 text-slate-700">
                  {isAr ? 'مؤرشف:' : 'Archived:'}{' '}
                  {formatNumberEn(pipelineData.summary.archivedCount)}
                </span>
                <button
                  type="button"
                  onClick={() => void loadGraduationPipeline()}
                  disabled={pipelineLoading}
                  title={isAr ? 'تحديث مسار التخرج' : 'Refresh graduation pipeline'}
                  className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:bg-slate-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${pipelineLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1 border-t border-emerald-200/70">
            <div className="flex flex-wrap items-center gap-2">
              {graduatedStudents.slice(0, 3).map((gs) => {
                const isSelected = gs.id === selectedStudentId;
                return (
                  <button
                    key={gs.id}
                    type="button"
                    disabled={!canIssueOrRevoke || busy || packageBusy}
                    onClick={() => handleInstantGraduationAttestation(gs.id)}
                    className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-[11px] font-medium whitespace-nowrap transition-colors disabled:opacity-50 ${
                      isSelected && issuedDoc?.formType === 'graduation_certificate'
                        ? 'border-emerald-800 bg-emerald-800 text-white'
                        : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
                    }`}
                  >
                    <Award className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? gs.fullNameAr : gs.fullNameEn}</span>
                    <span className="font-mono opacity-80">({gs.registrationNo})</span>
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {canIssueGraduationPackage && canManageGraduateArchive && (
                <label className="inline-flex items-center gap-1.5 rounded-md border border-emerald-200 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-800 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={packageAutoArchive}
                    onChange={(e) => setPackageAutoArchive(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-800 focus:ring-emerald-700"
                  />
                  <Archive className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                  <span>{isAr ? 'أرشفة دائمة تلقائية' : 'Auto-Archive Snapshot'}</span>
                </label>
              )}

              {canIssueGraduationPackage && (
                <button
                  type="button"
                  disabled={
                    packageBusy ||
                    busy ||
                    !selectedStudentId ||
                    !isSelectedStudentEligible
                  }
                  onClick={() => void handleIssueGraduationPackage(selectedStudentId)}
                  title={
                    !isSelectedStudentEligible
                      ? isAr
                        ? 'الطالب المحدد غير مستوفٍ لشروط التخرج الخمسة بعد'
                        : 'Selected candidate has not satisfied all 5 graduation eligibility conditions'
                      : isAr
                        ? 'إصدار الإفادة النهائية وكشف درجات الخريج معاً في عملية موحدة'
                        : 'Atomically issue both Final Graduation Attestation and Official Graduate Transcript'
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-800 bg-white px-3.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                >
                  {packageBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <PackageCheck className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {packageBusy
                      ? isAr
                        ? 'جاري إصدار الحزمة...'
                        : 'Issuing Package...'
                      : isAr
                        ? 'إصدار الحزمة النهائية (إفادة + كشف)'
                        : 'Issue Final Package (Cert + Transcript)'}
                  </span>
                </button>
              )}

              <button
                type="button"
                disabled={
                  !canIssueOrRevoke ||
                  busy ||
                  packageBusy ||
                  !selectedStudentId ||
                  !isSelectedStudentEligible
                }
                onClick={() => handleInstantGraduationAttestation(selectedStudentId)}
                title={
                  !isSelectedStudentEligible
                    ? isAr
                      ? 'الطالب المحدد غير مستوفٍ لشروط التخرج الخمسة بعد'
                      : 'Selected candidate has not satisfied all 5 graduation eligibility conditions'
                    : undefined
                }
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
              >
                <Award className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {busy
                    ? isAr
                      ? 'جاري الإصدار...'
                      : 'Issuing...'
                    : isAr
                      ? 'إصدار واستعراض الإفادة النهائية'
                      : 'Issue & Showcase Graduation Attestation'}
                </span>
              </button>
            </div>
          </div>

          {packageNotice && (
            <div className="rounded border border-emerald-300 bg-white px-3 py-2 text-[11px] font-semibold text-emerald-950 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                <span>{packageNotice}</span>
              </div>
              <button
                type="button"
                onClick={() => setPackageNotice('')}
                className="rounded p-0.5 text-emerald-800 hover:bg-emerald-50"
                aria-label={isAr ? 'إغلاق' : 'Dismiss'}
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900">
            {error}
          </div>
        )}

        {pdfFeedback && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-900 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>{pdfFeedback}</span>
            </div>
            <button
              type="button"
              onClick={() => setPdfFeedback('')}
              aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss notice'}
              className="rounded p-1 text-emerald-800 hover:bg-emerald-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Active Document Unique QR & Real-Time DB Verification Card */}
        {issuedDoc && (
          <div className="rounded-lg border border-emerald-300 bg-white p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="flex-1 min-w-0 space-y-2.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 rounded border border-emerald-700/30 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-900">
                    <QrCode className="w-3.5 h-3.5 text-emerald-800" />
                    <span>
                      {isAr ? 'وثيقة مصدرة بختم QR فريد' : 'Issued Document with Unique QR'}
                    </span>
                  </span>
                  {issuedDoc.signatureVerified && (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-700/30 bg-emerald-50 px-2 py-0.5 text-[11px] font-mono font-semibold text-emerald-900">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-800" />
                      <span>{issuedDoc.signatureAlgorithm || 'HMAC-SHA256'}</span>
                    </span>
                  )}
                  {issuedDoc.revokedAt ? (
                    <span className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-900">
                      <Ban className="w-3 h-3" />
                      <span>{isAr ? 'ملغاة' : 'Revoked'}</span>
                    </span>
                  ) : issuedDoc.isDraftWatermark ? (
                    <span className="inline-flex items-center gap-1 rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                      <ShieldAlert className="w-3 h-3" />
                      <span>{isAr ? 'مسودة غير نهائية' : 'Draft Watermark'}</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-900">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>{isAr ? 'نسخة معتمدة صالحة' : 'Certified Official'}</span>
                    </span>
                  )}
                </div>

                <div>
                  <h3 className="text-sm font-bold text-slate-900">
                    {isAr
                      ? REPORT_FORM_LABELS[issuedDoc.formType].ar
                      : REPORT_FORM_LABELS[issuedDoc.formType].en}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {isAr ? issuedDoc.student.fullNameAr : issuedDoc.student.fullNameEn}{' '}
                    <span className="font-mono tabular-nums text-slate-500">
                      ({issuedDoc.student.registrationNo})
                    </span>
                    <span className="mx-1.5 text-slate-300">·</span>
                    <span className="font-mono tabular-nums font-semibold text-slate-800">
                      {issuedDoc.serialNo}
                    </span>
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-[11px] border-t border-slate-100 pt-2.5">
                  <div>
                    <span className="text-slate-500">{isAr ? 'تاريخ الإصدار: ' : 'Issued At: '}</span>
                    <span className="font-mono tabular-nums text-slate-800">
                      {formatDateTimeEn(issuedDoc.issuedAt, isAr)}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">
                      {isAr ? 'عدد عمليات التحقق: ' : 'DB Verifications: '}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-emerald-900">
                      {formatNumberEn(issuedDoc.verificationCount ?? 0)}
                    </span>
                  </div>
                  <div className="truncate font-mono text-slate-500" title={issuedDoc.hash}>
                    SHA-256: {issuedDoc.hash.slice(0, 18)}…
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setVerifyExternalToken(issuedDoc.hash)}
                    className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium whitespace-nowrap"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>{isAr ? 'تحقق فوري في القاعدة' : 'Verify Live in DB'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInlineSheetExpanded((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Eye className="w-3.5 h-3.5 text-emerald-800" />
                    <span>
                      {inlineSheetExpanded
                        ? isAr
                          ? 'إخفاء الاستعراض المباشر'
                          : 'Hide On-Screen Preview'
                        : isAr
                          ? 'استعراض نص الوثيقة مباشرة'
                          : 'Show On-Screen Preview'}
                    </span>
                  </button>
                  <button
                    type="button"
                    disabled={pdfExportBusy}
                    onClick={() => void exportDocumentsToPdf([issuedDoc])}
                    className="inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {pdfExportBusy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <FileDown className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>
                      {pdfExportBusy
                        ? isAr
                          ? 'جاري تصدير PDF...'
                          : 'Exporting PDF...'
                        : isAr
                          ? 'تصدير PDF مباشر'
                          : 'Export PDF'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPrintPreviewOpen(true)}
                    className="inline-flex min-h-[38px] sm:min-h-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <Printer className="w-3.5 h-3.5 shrink-0" />
                    <span>{isAr ? 'فتح صفحة معاينة A4' : 'Open A4 Print Page'}</span>
                  </button>
                  <a
                    href={issuedDoc.qrDataUrl}
                    download={`${issuedDoc.serialNo || issuedDoc.hash.slice(0, 12)}-qr.png`}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-slate-700" />
                    <span>{isAr ? 'تنزيل QR PNG' : 'Download QR'}</span>
                  </a>
                  <button
                    type="button"
                    onClick={() => handleCopyVerifyUrl(issuedDoc.verifyUrl, 'active')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {copiedVerifyUrl ? (
                      <Check className="w-3.5 h-3.5 text-emerald-700" />
                    ) : (
                      <Copy className="w-3.5 h-3.5 text-slate-600" />
                    )}
                    <span>
                      {copiedVerifyUrl
                        ? isAr
                          ? 'تم نسخ الرابط'
                          : 'URL Copied'
                        : isAr
                          ? 'نسخ رابط التحقق'
                          : 'Copy Verify URL'}
                    </span>
                  </button>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-slate-50 p-3 shrink-0">
                <img
                  src={issuedDoc.qrDataUrl}
                  alt={isAr ? 'رمز الاستجابة السريعة الفريد للوثيقة' : 'Unique Document QR Code'}
                  className="w-28 h-28 rounded border border-slate-300 bg-white p-1"
                  referrerPolicy="no-referrer"
                />
                <span className="mt-1.5 font-mono tabular-nums text-[10px] font-semibold text-slate-700">
                  {issuedDoc.serialNo}
                </span>
              </div>
            </div>
          </div>
        )}

        {reissuedPairDocs.length > 1 && (
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-semibold text-emerald-950">
              {isAr
                ? 'حزمة الوثائق الموحدة (الإفادة النهائية + كشف الدرجات): اختر الوثيقة للمعاينة أو الطباعة أو تصدير PDF مجمع'
                : 'Official Document Bundle (Attestation + Transcript): switch document to preview, print, or export combined PDF'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {reissuedPairDocs.map((d) => {
                const active = issuedDoc?.hash === d.hash;
                return (
                  <button
                    key={d.hash}
                    type="button"
                    onClick={() => {
                      setIssuedDoc(d);
                      setFormType(d.formType);
                      setInlineSheetExpanded(true);
                      setVerifyExternalToken(d.hash);
                    }}
                    className={`rounded border px-3 py-1 font-medium whitespace-nowrap ${
                      active
                        ? 'border-emerald-800 bg-emerald-800 text-white'
                        : 'border-emerald-300 bg-white text-emerald-900 hover:bg-emerald-100'
                    }`}
                  >
                    {isAr ? REPORT_FORM_LABELS[d.formType].ar : REPORT_FORM_LABELS[d.formType].en}
                  </button>
                );
              })}
              <button
                type="button"
                disabled={pdfExportBusy}
                onClick={() => void exportDocumentsToPdf(reissuedPairDocs, 'reissue-bundle')}
                className="inline-flex items-center gap-1.5 rounded border border-emerald-700 bg-white px-3 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
              >
                {pdfExportBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <FileDown className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isAr ? 'تصدير الحزمة PDF' : 'Export Bundle PDF'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Unified QR / Serial / Hash Verification Lookup */}
        <div className="rounded-lg border border-slate-200 bg-white p-5">
          <DocumentVerifierPanel
            externalToken={verifyExternalToken}
            externalVerification={overlayVerificationResult}
            onOpenScannerOverlay={() => setQrScannerOverlayOpen(true)}
            onVerified={() => {
              loadIssuedRegistry();
              loadBatchHistory();
            }}
            showHeader
          />
        </div>

        {/* Document Re-issuance & Finance Fee Queue */}
        <DocumentReissuePanel
          mode="reports"
          students={students}
          selectedStudentId={selectedStudentId}
          onOpenIssuedHash={handleOpenDocumentByHash}
          onDocumentsIssued={async (docs) => {
            setReissuedPairDocs(docs);
            if (docs[0]) {
              setIssuedDoc(docs[0]);
              setFormType(docs[0].formType);
              setInlineSheetExpanded(true);
              setVerifyExternalToken(docs[0].hash);
              if (docs[0].student?.id) {
                onSelectStudent(docs[0].student.id);
              }
            }
            await loadIssuedRegistry();
          }}
        />

        {/* Recent Batch Reports & Unique Document IDs Tracker */}
        {actor && actor.activeRole !== RoleCode.GRADUATE_STUDENT && (
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <Layers className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                  <span>
                    {isAr ? 'سجل التقارير المجمّعة الحديثة' : 'Recent Batch Reports'}
                  </span>
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'تتبع آخر التقارير المجمّعة الصادرة ومعرّفات الوثائق الفريدة لسهولة المراجعة.'
                    : 'History of recently generated batch reports and their unique document IDs for tracking.'}
                </p>
              </div>

              <div className="flex items-center gap-3 shrink-0">
                {batchHistoryDocs.length > 0 && (
                  <span className="text-[11px] font-mono tabular-nums text-slate-500">
                    {isAr
                      ? `${formatNumberEn(batchHistoryDocs.length)} سجل`
                      : `${formatNumberEn(batchHistoryDocs.length)} record(s)`}
                  </span>
                )}
                {batchHistoryDocs.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setBatchHistoryExpanded((prev) => !prev)}
                    className="text-xs font-medium text-emerald-800 hover:text-emerald-950 whitespace-nowrap"
                  >
                    {batchHistoryExpanded
                      ? isAr
                        ? 'عرض أقل'
                        : 'Show Less'
                      : isAr
                        ? `عرض الكل (${formatNumberEn(batchHistoryDocs.length)})`
                        : `View All (${formatNumberEn(batchHistoryDocs.length)})`}
                  </button>
                )}
                <button
                  type="button"
                  onClick={loadBatchHistory}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${batchHistoryLoading ? 'animate-spin' : ''}`} />
                  <span>{isAr ? 'تحديث' : 'Refresh'}</span>
                </button>
              </div>
            </div>

            {batchHistoryLoading ? (
              <div className="p-4 space-y-2">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="h-8 rounded bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : batchHistoryError ? (
              <div className="px-5 py-4 flex items-center justify-between gap-3 text-xs text-red-800 bg-red-50/40">
                <span>{batchHistoryError}</span>
                <button
                  type="button"
                  onClick={loadBatchHistory}
                  className="rounded border border-red-300 bg-white px-3 py-1 font-medium whitespace-nowrap"
                >
                  {isAr ? 'إعادة المحاولة' : 'Retry'}
                </button>
              </div>
            ) : batchHistoryDocs.length === 0 ? (
              <div className="px-5 py-5 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد تقارير مجمّعة صادرة حتى الآن. يتم تسجيل الحزم تلقائياً عند معاينة طباعة ملفات الطلبة المحددين أو اعتماد كشف نتائج مقرر.'
                  : 'No batch reports generated yet. Reports appear here automatically when generating batch student profile printouts or course results rosters.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                      <th scope="col" className="py-2 px-4 text-start font-medium whitespace-nowrap">
                        {isAr ? 'المعرّف الفريد للوثيقة' : 'Unique Document ID'}
                      </th>
                      <th scope="col" className="py-2 px-3 text-start font-medium whitespace-nowrap">
                        {isAr ? 'نوع التقرير المجمّع' : 'Batch Report Type'}
                      </th>
                      <th scope="col" className="py-2 px-3 text-start font-medium">
                        {isAr ? 'النطاق / السجلات' : 'Scope / Records'}
                      </th>
                      <th scope="col" className="py-2 px-3 text-start font-medium whitespace-nowrap">
                        {isAr ? 'الحالة' : 'Status'}
                      </th>
                      <th scope="col" className="py-2 px-3 text-start font-medium whitespace-nowrap">
                        {isAr ? 'تاريخ التوليد' : 'Generated'}
                      </th>
                      <th scope="col" className="py-2 px-4 text-end font-medium whitespace-nowrap">
                        {isAr ? 'التتبع' : 'Track'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {(batchHistoryExpanded ? batchHistoryDocs : batchHistoryDocs.slice(0, 5)).map(
                      (doc) => {
                        const docId = doc.serialNo || doc.hash;
                        const isCopied = copiedBatchDocId === docId;
                        const statusText = doc.revokedAt
                          ? isAr
                            ? 'ملغاة'
                            : 'Revoked'
                          : doc.isDraftWatermark
                            ? isAr
                              ? 'مسودة'
                              : 'Draft'
                            : isAr
                              ? 'صالح'
                              : 'Certified';
                        const statusTone = doc.revokedAt
                          ? 'text-red-700'
                          : doc.isDraftWatermark
                            ? 'text-amber-700'
                            : 'text-emerald-800';
                        const scopeSummary =
                          (isAr ? doc.batchTargetSummaryAr : doc.batchTargetSummaryEn) ||
                          (doc.courseCode
                            ? `${doc.courseCode} · ${isAr ? doc.courseTitleAr : doc.courseTitleEn}`
                            : '—');

                        return (
                          <tr key={doc.hash} className="hover:bg-slate-50/70">
                            <td className="py-2 px-4 font-mono tabular-nums whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <span className="font-semibold text-slate-900">{docId}</span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyBatchDocId(docId)}
                                  title={isAr ? 'نسخ المعرّف الفريد' : 'Copy Document ID'}
                                  aria-label={
                                    isAr
                                      ? `نسخ المعرّف الفريد ${docId}`
                                      : `Copy Document ID ${docId}`
                                  }
                                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                                >
                                  {isCopied ? (
                                    <Check className="w-3 h-3 text-emerald-700" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                </button>
                              </div>
                              <div className="text-[10px] text-slate-500" title={doc.hash}>
                                {doc.hash.slice(0, 14)}…
                              </div>
                            </td>
                            <td className="py-2 px-3 text-slate-800 font-medium">
                              {isAr
                                ? REPORT_FORM_LABELS[doc.formType]?.ar ?? doc.formType
                                : REPORT_FORM_LABELS[doc.formType]?.en ?? doc.formType}
                            </td>
                            <td className="py-2 px-3 text-slate-700 font-mono tabular-nums text-[11px]">
                              <div>{scopeSummary}</div>
                              <div className="font-sans text-[10px] text-slate-500">
                                {isAr ? doc.issuedByNameAr : doc.issuedByNameEn}
                              </div>
                            </td>
                            <td className={`py-2 px-3 font-semibold whitespace-nowrap ${statusTone}`}>
                              {statusText}
                            </td>
                            <td className="py-2 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatDateTimeEn(doc.issuedAt, isAr)}
                            </td>
                            <td className="py-2 px-4 text-end whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={qrInspectLoading}
                                  onClick={() => handleOpenRowQr(doc.hash)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap disabled:opacity-50"
                                >
                                  <QrCode className="w-3 h-3 text-emerald-800" />
                                  <span>{isAr ? 'QR' : 'QR'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setVerifyExternalToken(docId)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                                >
                                  <ShieldCheck className="w-3 h-3" />
                                  <span>{isAr ? 'تحقق' : 'Verify'}</span>
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      }
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {/* Issued Documents Registry & Revocation Console */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-800" />
                <span>
                  {isAr
                    ? 'سجل الشهائد والوثائق الموثقة المصدرة'
                    : 'Issued Certificates & Verified Documents Registry'}
                </span>
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {isAr
                  ? 'أرشيف مركزي لإعادة طباعة الوثائق الصادرة، التحقق الفوري منها، أو إلغاء صلاحية النسخ المستبدلة.'
                  : 'Archival ledger to reprint issued records, inspect QR authenticity, or revoke superseded documents.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={filteredRegistryDocs.length === 0 || registryInvalidDateOrder}
                onClick={handleExportIssuedRegistryCsv}
                className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-800 px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-45 whitespace-nowrap shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
              </button>
              <button
                type="button"
                onClick={loadIssuedRegistry}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${registryLoading ? 'animate-spin' : ''}`} />
                <span>{isAr ? 'تحديث السجل' : 'Refresh'}</span>
              </button>
            </div>
          </div>

          <div className="px-5 py-3 bg-slate-50/70 border-b border-slate-200 flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-3 pointer-events-none" />
              <input
                type="text"
                value={registrySearch}
                onChange={(e) => setRegistrySearch(e.target.value)}
                placeholder={
                  isAr
                    ? 'ابحث بالرقم المتسلسل، اسم الطالب، رقم القيد، أو SHA-256...'
                    : 'Search serial no, student, reg no, or SHA-256...'
                }
                aria-label={
                  isAr
                    ? 'ابحث بالرقم المتسلسل، اسم الطالب، رقم القيد، أو SHA-256'
                    : 'Search serial no, student, reg no, or SHA-256'
                }
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-8 py-1.5 min-h-[38px] sm:min-h-0 text-xs placeholder:text-slate-500 focus:border-emerald-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-800/30"
              />
              {registrySearch && (
                <button
                  type="button"
                  onClick={() => setRegistrySearch('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                  className="absolute top-2 end-2 text-slate-500 hover:text-slate-800"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="min-w-[200px]">
              <SearchableSelect
                value={registryFormFilter}
                onChange={setRegistryFormFilter}
                options={registryFormFilterOptions}
                ariaLabel={isAr ? 'تصفية حسب نوع النموذج' : 'Filter by form type'}
                size="sm"
              />
            </div>

            <select
              value={registryStatusFilter}
              onChange={(e) =>
                setRegistryStatusFilter(e.target.value as 'ALL' | 'VALID' | 'DRAFT' | 'REVOKED')
              }
              aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 min-h-[38px] sm:min-h-0 text-xs text-slate-800"
            >
              <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="VALID">{isAr ? 'معتمد وصالح' : 'Valid & Certified'}</option>
              <option value="DRAFT">{isAr ? 'مسودة غير نهائية' : 'Draft Watermark'}</option>
              <option value="REVOKED">{isAr ? 'ملغاة / مستبدلة' : 'Revoked'}</option>
            </select>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <span className="whitespace-nowrap">{isAr ? 'من تاريخ:' : 'From:'}</span>
                <input
                  type="date"
                  value={registryDateFrom}
                  onChange={(e) => setRegistryDateFrom(e.target.value)}
                  aria-label={isAr ? 'تاريخ إصدار البداية' : 'Issued from date'}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono tabular-nums text-slate-800"
                />
              </label>
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                <span className="whitespace-nowrap">{isAr ? 'إلى تاريخ:' : 'To:'}</span>
                <input
                  type="date"
                  value={registryDateTo}
                  onChange={(e) => setRegistryDateTo(e.target.value)}
                  aria-label={isAr ? 'تاريخ إصدار النهاية' : 'Issued to date'}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-xs font-mono tabular-nums text-slate-800"
                />
              </label>
              {(registryDateFrom || registryDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setRegistryDateFrom('');
                    setRegistryDateTo('');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 min-h-[38px] sm:min-h-0 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'مسح التاريخ' : 'Clear Dates'}</span>
                </button>
              )}
            </div>
          </div>

          {registryInvalidDateOrder && (
            <div className="px-5 py-2.5 bg-red-50 border-b border-red-200 text-xs text-red-800 flex items-center justify-between gap-2">
              <span>
                {isAr
                  ? 'نطاق التاريخ غير صالح: يجب أن يكون تاريخ البداية أقدم من أو مساوياً لتاريخ النهاية.'
                  : 'Invalid date range: "From" date must be earlier than or equal to "To" date.'}
              </span>
              <button
                type="button"
                onClick={() => {
                  setRegistryDateFrom('');
                  setRegistryDateTo('');
                }}
                className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-medium text-red-800 whitespace-nowrap shrink-0"
              >
                {isAr ? 'إعادة ضبط' : 'Reset'}
              </button>
            </div>
          )}

          {registryExportFeedback && !registryInvalidDateOrder && (
            <div className="px-5 py-2 bg-emerald-50/70 border-b border-emerald-200 text-[11px] font-medium text-emerald-900 flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                <span>{registryExportFeedback}</span>
              </span>
              <button
                type="button"
                onClick={() => setRegistryExportFeedback('')}
                aria-label={isAr ? 'إغلاق الإشعار' : 'Dismiss'}
                className="text-emerald-800 hover:text-emerald-950"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {revokeTarget && (
            <form
              onSubmit={handleConfirmRevoke}
              className="px-5 py-3 bg-red-50/80 border-b border-red-200 flex flex-wrap items-center gap-2.5 text-xs"
            >
              <Ban className="w-4 h-4 text-red-700 shrink-0" />
              <span className="font-semibold text-red-900">
                {isAr
                  ? `إلغاء صلاحية الوثيقة (${revokeTarget.serialNo || revokeTarget.hash.slice(0, 12)}):`
                  : `Revoke Document (${revokeTarget.serialNo || revokeTarget.hash.slice(0, 12)}):`}
              </span>
              <input
                type="text"
                required
                minLength={5}
                value={revokeReason}
                onChange={(e) => setRevokeReason(e.target.value)}
                aria-label={isAr ? 'سبب إلغاء صلاحية الوثيقة' : 'Official document revocation reason'}
                placeholder={
                  isAr
                    ? 'اكتب سبب الإلغاء الرسمي (مثال: تعديل درجات بعد المراجعة الموضوعية)...'
                    : 'Enter official revocation reason (5+ chars)...'
                }
                className="flex-1 min-w-[240px] rounded-md border border-red-300 bg-white px-3 py-1.5 text-xs"
              />
              <button
                type="submit"
                disabled={revokeBusy || revokeReason.trim().length < 5}
                className="rounded-md bg-red-700 px-3 py-1.5 font-medium text-white hover:bg-red-800 disabled:opacity-50 whitespace-nowrap"
              >
                {revokeBusy
                  ? isAr
                    ? 'جاري الإلغاء...'
                    : 'Revoking...'
                  : isAr
                    ? 'تأكيد الإلغاء'
                    : 'Confirm Revocation'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setRevokeTarget(null);
                  setRevokeReason('');
                }}
                className="rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
            </form>
          )}

          {registryLoading ? (
            <div className="p-6 space-y-2.5">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-9 rounded bg-slate-100 animate-pulse" />
              ))}
            </div>
          ) : registryError ? (
            <div className="p-6 flex items-center justify-between gap-3 text-xs text-red-800 bg-red-50/40">
              <span>{registryError}</span>
              <button
                type="button"
                onClick={loadIssuedRegistry}
                className="rounded border border-red-300 bg-white px-3 py-1.5 font-medium"
              >
                {isAr ? 'إعادة المحاولة' : 'Retry'}
              </button>
            </div>
          ) : filteredRegistryDocs.length === 0 ? (
            <div className="p-8 text-center space-y-2 text-xs text-slate-500">
              <p>
                {registryDocs.length === 0
                  ? isAr
                    ? 'لم يتم إصدار أي وثائق رسمية بعد.'
                    : 'No issued documents recorded yet.'
                  : isAr
                    ? 'لا توجد وثائق مطابقة لمعايير التصفية.'
                    : 'No documents match your filter criteria.'}
              </p>
              {(registrySearch ||
                registryFormFilter ||
                registryStatusFilter !== 'ALL' ||
                registryDateFrom ||
                registryDateTo) && (
                <button
                  type="button"
                  onClick={() => {
                    setRegistrySearch('');
                    setRegistryFormFilter('');
                    setRegistryStatusFilter('ALL');
                    setRegistryDateFrom('');
                    setRegistryDateTo('');
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'إعادة ضبط الفلاتر' : 'Reset Filters'}</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <th scope="col" className="py-2.5 px-4 text-start font-medium">
                      {isAr ? 'الرقم المتسلسل / Hash' : 'Serial / Hash'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-medium">
                      {isAr ? 'الوثيقة' : 'Document'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-medium">
                      {isAr ? 'الطالب / المقرر' : 'Student / Course'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-medium">
                      {isAr ? 'الحالة' : 'Status'}
                    </th>
                    <th scope="col" className="py-2.5 px-3 text-start font-medium">
                      {isAr ? 'تاريخ الإصدار' : 'Issued At'}
                    </th>
                    <th scope="col" className="py-2.5 px-4 text-end font-medium">
                      {isAr ? 'إجراءات' : 'Actions'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRegistryDocs.map((doc) => {
                    const statusText = doc.revokedAt
                      ? isAr
                        ? 'ملغاة'
                        : 'Revoked'
                      : doc.isDraftWatermark
                        ? isAr
                          ? 'مسودة'
                          : 'Draft'
                        : isAr
                          ? 'صالح ومعتمد'
                          : 'Certified Valid';
                    const statusTone = doc.revokedAt
                      ? 'text-red-700'
                      : doc.isDraftWatermark
                        ? 'text-amber-700'
                        : 'text-emerald-800';

                    return (
                      <tr key={doc.hash} className="hover:bg-slate-50/60">
                        <td className="py-2.5 px-4 font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {doc.serialNo || '—'}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {doc.hash.slice(0, 14)}…
                          </div>
                        </td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-slate-900">
                            {isAr
                              ? REPORT_FORM_LABELS[doc.formType]?.ar ?? doc.formType
                              : REPORT_FORM_LABELS[doc.formType]?.en ?? doc.formType}
                          </div>
                          {doc.decreeRef && (
                            <div className="text-[11px] font-mono text-slate-500">
                              {doc.decreeRef}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3">
                          {doc.studentNameAr || doc.studentNameEn ? (
                            <div>
                              <div className="font-medium text-slate-900">
                                {isAr ? doc.studentNameAr : doc.studentNameEn}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                {doc.registrationNo}
                              </div>
                            </div>
                          ) : doc.courseCode ? (
                            <div>
                              <div className="font-mono font-medium text-slate-900">
                                {doc.courseCode}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isAr ? doc.courseTitleAr : doc.courseTitleEn}
                              </div>
                            </div>
                          ) : doc.batchTargetSummaryAr || doc.batchTargetSummaryEn ? (
                            <div className="font-medium text-slate-900">
                              {isAr ? doc.batchTargetSummaryAr : doc.batchTargetSummaryEn}
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className={`py-2.5 px-3 font-semibold ${statusTone}`}>
                          <div>{statusText}</div>
                          <div className="text-[10px] font-mono tabular-nums text-slate-500 font-normal mt-0.5">
                            {isAr
                              ? `تحققات القاعدة: ${formatNumberEn(doc.verificationCount ?? 0)}`
                              : `DB Checks: ${formatNumberEn(doc.verificationCount ?? 0)}`}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatDateEn(doc.issuedAt, isAr)}
                        </td>
                        <td className="py-2.5 px-4 text-end">
                          <div className="inline-flex items-center gap-1.5">
                            {doc.studentId && (() => {
                              const rowIsRestrictedGrad =
                                doc.formType === 'graduation_certificate' ||
                                doc.formType === 'official_transcript';
                              const rowStudent = rowIsRestrictedGrad
                                ? students.find((s) => s.id === doc.studentId)
                                : undefined;
                              const rowRestrictedBlocked =
                                rowIsRestrictedGrad &&
                                (Boolean(doc.isDraftWatermark) ||
                                  Boolean(doc.revokedAt) ||
                                  Boolean(
                                    rowStudent &&
                                      (rowStudent.currentState !== StudentLifecycleState.GRADUATED ||
                                        rowStudent.financialHold ||
                                        !rowStudent.clearanceCompleted ||
                                        (rowStudent.feeBalanceDue ?? 0) > 0.009)
                                  ));
                              return (
                                <>
                                  <button
                                    type="button"
                                    disabled={rowRestrictedBlocked}
                                    onClick={() => handleOpenDocumentByHash(doc.hash)}
                                    title={
                                      rowRestrictedBlocked
                                        ? isAr
                                          ? 'لا يمكن معاينة أو طباعة مسودة أو وثيقة تخرج لغير مستوفي الشروط الخمسة'
                                          : 'Draft/ineligible or revoked graduation documents cannot be opened or printed'
                                        : undefined
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    <Eye className="w-3 h-3" />
                                    <span>{isAr ? 'معاينة / طباعة' : 'Inspect'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={pdfExportBusy || busy || rowRestrictedBlocked}
                                    onClick={() => void handleExportRegistryRowPdf(doc.hash)}
                                    title={
                                      rowRestrictedBlocked
                                        ? isAr
                                          ? 'تصدير PDF محظور لهذه الوثيقة غير المستوفية'
                                          : 'PDF export blocked for ineligible or draft graduation document'
                                        : isAr
                                          ? 'تنزيل نسخة PDF مباشرة'
                                          : 'Download official PDF directly'
                                    }
                                    className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
                                  >
                                    {pdfExportingHash === doc.hash ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <FileDown className="w-3 h-3" />
                                    )}
                                    <span>PDF</span>
                                  </button>
                                </>
                              );
                            })()}
                            <button
                              type="button"
                              disabled={qrInspectLoading}
                              onClick={() => handleOpenRowQr(doc.hash)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap disabled:opacity-50"
                            >
                              <QrCode className="w-3 h-3 text-emerald-800" />
                              <span>{isAr ? 'عرض QR' : 'View QR'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setVerifyExternalToken(doc.hash)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-800 hover:bg-emerald-50 whitespace-nowrap"
                            >
                              <ShieldCheck className="w-3 h-3" />
                              <span>{isAr ? 'تحقق' : 'Verify'}</span>
                            </button>
                            {canRevokeDocs && !doc.revokedAt && (
                              <button
                                type="button"
                                onClick={() => {
                                  setRevokeTarget(doc);
                                  setRevokeReason('');
                                }}
                                className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 whitespace-nowrap"
                              >
                                <Ban className="w-3 h-3" />
                                <span>{isAr ? 'إلغاء' : 'Revoke'}</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Audit Logs & Student Registry Extracts with Date Range Filtering and CSV/PDF Export */}
        {actor && actor.activeRole !== RoleCode.GRADUATE_STUDENT && (
          <ReportsDataExtractsPanel />
        )}
      </div>

      {/* Pixel-Perfect Libyan A4 Printable Sheet */}
      {issuedDoc && (() => {
        const officialSectionOptions: PrintSectionOption[] = [
          {
            id: 'letterhead',
            labelAr: 'الترويسة الرسمية والختم ورمز QR',
            labelEn: 'Letterhead, Seal & QR Code',
            descriptionAr: 'ترويسة الوزارة والجامعة ورمز التحقق الرقمي QR',
            descriptionEn: 'Ministry & University crest with QR verification code',
          },
          {
            id: 'title',
            labelAr: 'عنوان الوثيقة والنموذج الرسمي',
            labelEn: 'Document Title & Form Heading',
            descriptionAr: 'اسم الشهادة أو النموذج باللغتين العربية والإنجليزية',
            descriptionEn: 'Bilingual certificate or statutory form heading',
          },
          {
            id: 'identity',
            labelAr: 'بيانات تعريف الطالب',
            labelEn: 'Student Identification Strip',
            descriptionAr: 'الاسم، رقم القيد، الرقم الوطني، الكلية، القسم، والدرجة',
            descriptionEn: 'Name, Reg. No., National ID, College, Department & Track',
          },
          {
            id: 'body',
            labelAr: 'محتوى الوثيقة والنتائج والتوقيعات',
            labelEn: 'Document Body, Grades & Signatures',
            descriptionAr: 'النص الرسمي، جدول الدرجات أو الأطروحة، وخانات الاعتماد',
            descriptionEn: 'Main certificate/transcript tables and signature blocks',
          },
          {
            id: 'footer',
            labelAr: 'تذييل التوثيق والتجزئة SHA-256',
            labelEn: 'Archival Hash & Timestamp Footer',
            descriptionAr: 'الرقم المتسلسل وبصمة SHA-256 وتاريخ الإصدار',
            descriptionEn: 'Serial number, SHA-256 hash, and issuance timestamp',
          },
          PAGE_NUMBERS_SECTION_OPTION,
        ];

        return (
          <>
            {inlineSheetExpanded && (
              <div className="no-print rounded-lg border border-slate-300 bg-slate-100/80 p-4 sm:p-6 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    {isAr
                      ? `الاستعراض الفوري للوثيقة الرسمية — ${REPORT_FORM_LABELS[issuedDoc.formType].ar}`
                      : `Live Official Document Preview — ${REPORT_FORM_LABELS[issuedDoc.formType].en}`}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={pdfExportBusy}
                      onClick={() => void exportDocumentsToPdf([issuedDoc])}
                      className="inline-flex min-h-[36px] sm:min-h-0 items-center gap-1.5 rounded border border-emerald-700 bg-emerald-50 px-3 py-1 font-semibold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50 whitespace-nowrap"
                    >
                      {pdfExportBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                      ) : (
                        <FileDown className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {pdfExportBusy
                          ? isAr
                            ? 'جاري التصدير...'
                            : 'Exporting...'
                          : isAr
                            ? 'تصدير PDF'
                            : 'Export PDF'}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setPrintPreviewOpen(true)}
                      className="inline-flex min-h-[36px] sm:min-h-0 items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" />
                      <span>{isAr ? 'معاينة وطباعة A4' : 'A4 Print Page'}</span>
                    </button>
                  </div>
                </div>
                <div className="mx-auto max-w-[210mm] rounded-lg border border-slate-300 bg-white p-6 sm:p-8 shadow-sm">
                  {renderOfficialDocumentSheet(issuedDoc, 'inline')}
                </div>
              </div>
            )}
            {renderOfficialDocumentSheet(issuedDoc, 'print')}
            <PrintPreviewModal
              isOpen={printPreviewOpen}
              onClose={() => setPrintPreviewOpen(false)}
              onPrint={() => {
                window.requestAnimationFrame(() => {
                  window.print();
                });
              }}
              onExportPdf={() => void exportDocumentsToPdf([issuedDoc])}
              exportPdfBusy={pdfExportBusy}
              title={
                isAr
                  ? `معاينة طباعة الوثيقة — ${REPORT_FORM_LABELS[issuedDoc.formType].ar}`
                  : `Print Preview — ${REPORT_FORM_LABELS[issuedDoc.formType].en}`
              }
              subtitle={
                isAr
                  ? `${issuedDoc.student.fullNameAr} · ${issuedDoc.student.registrationNo}`
                  : `${issuedDoc.student.fullNameEn} · ${issuedDoc.student.registrationNo}`
              }
              isAr={isAr}
              sections={officialSectionOptions}
              includedSections={officialPrintSections}
              onToggleSection={(id) =>
                setOfficialPrintSections((prev) => ({
                  ...prev,
                  [id as OfficialDocSectionId]: prev[id as OfficialDocSectionId] === false,
                }))
              }
              onSelectAll={() =>
                setOfficialPrintSections({
                  letterhead: true,
                  title: true,
                  identity: true,
                  body: true,
                  footer: true,
                  pageNumbers: true,
                })
              }
              onResetDefault={() => setOfficialPrintSections(DEFAULT_OFFICIAL_DOC_SECTIONS)}
              pageSummaryText={issuedDoc.serialNo || issuedDoc.student.registrationNo}
            >
              {renderOfficialDocumentSheet(issuedDoc, 'preview')}
            </PrintPreviewModal>
          </>
        );
      })()}

      {/* Registry Document QR Modal */}
      {qrInspectModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="registry-qr-modal-title"
          onKeyDown={(e) => {
            if (e.key === 'Escape') setQrInspectModal(null);
          }}
          onClick={(e) => {
            if (e.target === e.currentTarget) setQrInspectModal(null);
          }}
          className="no-print fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-[1px] flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white shadow-2xl overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50 px-5 py-3.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 min-w-0">
                <QrCode className="w-4 h-4 text-emerald-800 shrink-0" />
                <h4 id="registry-qr-modal-title" className="text-sm font-bold text-slate-900 truncate">
                  {isAr ? 'رمز التحقق الفريد للوثيقة (QR)' : 'Unique Document Verification QR'}
                </h4>
              </div>
              <button
                type="button"
                onClick={() => setQrInspectModal(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-600 hover:bg-slate-200/70"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-4 text-xs">
              <div className="flex flex-col items-center gap-2 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                <img
                  src={qrInspectModal.qrDataUrl}
                  alt={isAr ? 'رمز QR للوثيقة' : 'Document QR code'}
                  className="w-40 h-40 rounded border border-slate-300 bg-white p-1.5"
                  referrerPolicy="no-referrer"
                />
                <div className="font-mono tabular-nums font-bold text-slate-900">
                  {qrInspectModal.serialNo}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {qrInspectModal.signatureVerified && (
                    <span className="inline-flex items-center gap-1 rounded border border-emerald-700/30 bg-white px-2 py-0.5 text-[10px] font-mono text-emerald-900">
                      <ShieldCheck className="w-3 h-3 text-emerald-700" />
                      <span>{qrInspectModal.signatureAlgorithm || 'HMAC-SHA256'}</span>
                    </span>
                  )}
                  <span className="font-mono tabular-nums text-[11px] text-slate-600">
                    {isAr
                      ? `عمليات التحقق: ${formatNumberEn(qrInspectModal.verificationCount)}`
                      : `Verifications: ${formatNumberEn(qrInspectModal.verificationCount)}`}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-slate-200 pt-3">
                <div>
                  <span className="text-slate-500">{isAr ? 'النوع: ' : 'Type: '}</span>
                  <span className="font-medium text-slate-900">
                    {isAr
                      ? REPORT_FORM_LABELS[qrInspectModal.formType]?.ar ?? qrInspectModal.formType
                      : REPORT_FORM_LABELS[qrInspectModal.formType]?.en ?? qrInspectModal.formType}
                  </span>
                </div>
                {(qrInspectModal.studentNameAr ||
                  qrInspectModal.courseCode ||
                  qrInspectModal.batchTargetSummaryAr ||
                  qrInspectModal.batchTargetSummaryEn) && (
                  <div>
                    <span className="text-slate-500">{isAr ? 'صاحب السجل: ' : 'Subject: '}</span>
                    <span className="font-medium text-slate-900">
                      {qrInspectModal.studentNameAr
                        ? `${isAr ? qrInspectModal.studentNameAr : qrInspectModal.studentNameEn} (${qrInspectModal.registrationNo})`
                        : qrInspectModal.courseCode
                          ? `${qrInspectModal.courseCode} · ${isAr ? qrInspectModal.courseTitleAr : qrInspectModal.courseTitleEn}`
                          : isAr
                            ? qrInspectModal.batchTargetSummaryAr
                            : qrInspectModal.batchTargetSummaryEn}
                    </span>
                  </div>
                )}
                <div>
                  <span className="text-slate-500">{isAr ? 'الإصدار: ' : 'Issued: '}</span>
                  <span className="font-mono tabular-nums">
                    {formatDateTimeEn(qrInspectModal.issuedAt, isAr)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">{isAr ? 'آخر تحقق: ' : 'Last Verified: '}</span>
                  <span className="font-mono tabular-nums">
                    {qrInspectModal.lastVerifiedAt
                      ? formatDateTimeEn(qrInspectModal.lastVerifiedAt, isAr)
                      : '—'}
                  </span>
                </div>
                <div className="sm:col-span-2 font-mono text-[10px] text-slate-500 break-all">
                  SHA-256: {qrInspectModal.hash}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-slate-200">
                <a
                  href={qrInspectModal.qrDataUrl}
                  download={`${qrInspectModal.serialNo || qrInspectModal.hash.slice(0, 12)}-qr.png`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تنزيل PNG' : 'Download PNG'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => handleCopyVerifyUrl(qrInspectModal.verifyUrl, 'modal')}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-800 hover:bg-slate-50"
                >
                  {copiedModalUrl ? (
                    <Check className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedModalUrl
                      ? isAr
                        ? 'تم النسخ'
                        : 'Copied'
                      : isAr
                        ? 'نسخ الرابط'
                        : 'Copy URL'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const h = qrInspectModal.hash;
                    setQrInspectModal(null);
                    setVerifyExternalToken(h);
                  }}
                  className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-1.5 font-medium"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>{isAr ? 'تحقق فوري في القاعدة' : 'Verify Live in DB'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Staff QR Code Scanner Overlay for Printed Reports */}
      <ReportQrScannerOverlay
        isOpen={qrScannerOverlayOpen}
        onClose={() => setQrScannerOverlayOpen(false)}
        onVerified={(res, token) => {
          setOverlayVerificationResult({ result: res, token });
          void loadIssuedRegistry();
          void loadBatchHistory();
        }}
        onInspectDocument={(hash) => {
          void handleOpenDocumentByHash(hash);
        }}
        canInspectDocument={Boolean(actor)}
      />

      {/* Off-Screen A4 Sheet Stage for Direct PDF Rendering */}
      {pdfRenderTargetDocs.length > 0 && (
        <div
          className="no-print fixed inset-0 -z-50 overflow-hidden pointer-events-none"
          aria-hidden="true"
        >
          <div className="fixed -left-[9999px] top-0">
            <div ref={pdfExportContainerRef} className="w-[794px] bg-white space-y-6">
              {pdfRenderTargetDocs.map((targetDoc) => (
                <div key={targetDoc.hash} data-pdf-sheet="true" className="w-[794px] bg-white">
                  {renderOfficialDocumentSheet(targetDoc, 'pdf')}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
      {showCourseResultsSheet && (
        <CourseResultsPrintSheet onClose={() => setShowCourseResultsSheet(false)} />
      )}
    </div>
  );
};
