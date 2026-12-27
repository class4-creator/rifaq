import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCheck2,
  Lock,
  MessageSquare,
  Printer,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Unlock,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS, LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AcademicTermRecord,
  AcademicTermWorkspaceResponse,
  AdmissionApplicationRecord,
  AdmissionApplicationStatus,
  DegreeTrack,
  ProgramLookup,
  PublicAdmissionsConfig,
  RoleCode,
  StudentLifecycleState,
} from '../../types/sis';
import { PermissionGate } from '../auth/PermissionGate';
import { BrandMark } from '../ui/BrandMark';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { downloadCsv } from '../../utils/export';
import { formatDateTimeEn } from '../../utils/numbers';
import { canPerformAction } from '../../utils/rbac';
import { PublicAdmissionsPortal } from './PublicAdmissionsPortal';

export const ADMISSION_DOCUMENTS_CATALOG: Array<{
  key: string;
  ar: string;
  en: string;
  required: boolean;
}> = [
  {
    key: 'NATIONAL_ID',
    ar: 'الرقم الوطني / إثبات الهوية الشخصي',
    en: 'National ID / Official Civil Identity',
    required: true,
  },
  {
    key: 'GRAD_CERT',
    ar: 'شهادة التخرج الأصلية (البكالوريوس أو الماجستير)',
    en: 'Certified Prior Degree Certificate (B.Sc. / M.Sc.)',
    required: true,
  },
  {
    key: 'TRANSCRIPT',
    ar: 'كشف الدرجات المعتمد للمؤهل السابق',
    en: 'Official Academic Transcript',
    required: true,
  },
  {
    key: 'RECOMMENDATIONS',
    ar: 'تزكيتان علميتان من أعضاء هيئة التدريس',
    en: 'Two Academic Recommendation Letters',
    required: false,
  },
  {
    key: 'EMPLOYER_NOC',
    ar: 'موافقة جهة العمل (للعاملين بالقطاع العام/الخاص)',
    en: 'Employer No-Objection / Release Letter',
    required: false,
  },
  {
    key: 'PHOTO',
    ar: 'صور شخصية حديثة ومطابقة',
    en: 'Recent Official Passport Photographs',
    required: false,
  },
];

export const ADMISSION_STATUS_LABELS: Record<
  AdmissionApplicationStatus,
  { ar: string; en: string; textClass: string }
> = {
  SUBMITTED: {
    ar: 'مقدم للفرز الأولي',
    en: 'Submitted',
    textClass: 'text-slate-800',
  },
  DEPT_SCREENING: {
    ar: 'مراجعة القسم العلمي',
    en: 'Dept Screening',
    textClass: 'text-amber-800',
  },
  INTERVIEW_SCHEDULED: {
    ar: 'مقابلة علمية مجدولة',
    en: 'Interview Scheduled',
    textClass: 'text-sky-800',
  },
  WAITLISTED: {
    ar: 'قائمة الانتظار',
    en: 'Waitlisted',
    textClass: 'text-amber-800',
  },
  ADMITTED: {
    ar: 'مقبول ومسكّن بالسجل',
    en: 'Admitted & Enrolled',
    textClass: 'text-emerald-800',
  },
  REJECTED: {
    ar: 'معتذر عنه / مرفوض',
    en: 'Declined / Rejected',
    textClass: 'text-red-700',
  },
  WITHDRAWN: {
    ar: 'مسحوب من المتقدم',
    en: 'Withdrawn by Applicant',
    textClass: 'text-slate-500',
  },
};

interface OnlineAdmissionModuleProps {
  onSelectStudentProfile: (studentId: string) => void;
  onDataChanged: () => void;
  showModuleHeader?: boolean;
  initialMode?: 'portalQueue' | 'directAdmit';
}

export const OnlineAdmissionModule: React.FC<OnlineAdmissionModuleProps> = ({
  onSelectStudentProfile,
  onDataChanged,
  showModuleHeader = false,
  initialMode,
}) => {
  const { locale, actor, visualIdentity, apiFetch, refreshPublicStatus, publicData } =
    useAuth();
  const isAr = locale === 'ar-LY';
  const BackArrow = isAr ? ArrowRight : ArrowLeft;

  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [programs, setPrograms] = useState<ProgramLookup[]>([]);
  const [applications, setApplications] = useState<AdmissionApplicationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [admissionsMode, setAdmissionsMode] = useState<'portalQueue' | 'directAdmit'>(
    initialMode || 'portalQueue'
  );

  useEffect(() => {
    if (initialMode) {
      setAdmissionsMode(initialMode);
    }
  }, [initialMode]);
  const [showPublicPortal, setShowPublicPortal] = useState(false);

  // Filters
  const [appSearch, setAppSearch] = useState('');
  const [appStatusFilter, setAppStatusFilter] = useState<'ALL' | AdmissionApplicationStatus>('ALL');
  const [appTrackFilter, setAppTrackFilter] = useState<'ALL' | DegreeTrack>('ALL');
  const [appEligibilityFilter, setAppEligibilityFilter] = useState<'ALL' | 'DIRECT' | 'REMEDIAL'>('ALL');
  const [showProgramBreakdown, setShowProgramBreakdown] = useState(false);

  const [governedTerms, setGovernedTerms] = useState<AcademicTermRecord[]>([]);
  const [publicAdmissionsConfig, setPublicAdmissionsConfig] = useState<PublicAdmissionsConfig>(() => ({
    enabled: publicData?.publicAdmissions?.enabled ?? false,
    intakeTermAr: publicData?.publicAdmissions?.intakeTermAr ?? publicData?.activeTerm?.labelAr ?? '',
    intakeTermEn: publicData?.publicAdmissions?.intakeTermEn ?? publicData?.activeTerm?.labelEn ?? '',
    closedNoticeAr: publicData?.publicAdmissions?.closedNoticeAr ?? '',
    closedNoticeEn: publicData?.publicAdmissions?.closedNoticeEn ?? '',
  }));
  const [savingPublicAdmissions, setSavingPublicAdmissions] = useState(false);
  const [editingPublicSettings, setEditingPublicSettings] = useState(false);

  // Full-page application review & enrollment workbench
  const [reviewingApp, setReviewingApp] = useState<AdmissionApplicationRecord | null>(null);
  const [reviewForm, setReviewForm] = useState({
    status: 'DEPT_SCREENING' as Exclude<AdmissionApplicationStatus, 'ADMITTED' | 'WITHDRAWN'>,
    remedialRequired: false,
    remedialNotes: '',
    interviewDate: '',
    interviewLocation: '',
    reviewerNotes: '',
    decreeRef: '',
    verifiedDocuments: [] as string[],
  });
  const [enrollForm, setEnrollForm] = useState({
    initialState: StudentLifecycleState.ADMITTED_PROVISIONAL,
    registrationNo: '',
    decreeRef: '',
    passcode: '',
    reviewerNotes: '',
  });
  const [savingReview, setSavingReview] = useState(false);
  const [enrollingApp, setEnrollingApp] = useState(false);
  const [dispatchNotice, setDispatchNotice] = useState<{
    preview: string;
    whatsappShareUrl: string;
  } | null>(null);
  const [copiedNotice, setCopiedNotice] = useState(false);

  // Direct registrar admission form
  const [admitForm, setAdmitForm] = useState({
    programId: '',
    initialState: StudentLifecycleState.ADMITTED_PROVISIONAL,
    email: '',
    nationalId: '',
    fullNameAr: '',
    fullNameEn: '',
    phoneNumber: '',
    enrolledTerm: publicData?.activeTerm?.labelAr || '',
    registrationNo: '',
    decreeRef: '',
    passcode: '',
  });
  const [admitting, setAdmitting] = useState(false);

  const loadAdmissionsData = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    try {
      const [lookupRes, appsRes, pubSettingsRes, termsRes] = await Promise.all([
        apiFetch<{ programs: ProgramLookup[] }>('/api/v1/grad-studies/catalog-lookups'),
        apiFetch<{ applications: AdmissionApplicationRecord[] }>(
          '/api/v1/grad-studies/admissions/applications'
        ),
        apiFetch<{ config: PublicAdmissionsConfig }>(
          '/api/v1/grad-studies/admissions/public-settings'
        ),
        apiFetch<AcademicTermWorkspaceResponse>('/api/v1/grad-studies/terms'),
      ]);

      if (lookupRes.ok) {
        setPrograms(lookupRes.data.programs);
        if (lookupRes.data.programs.length && !admitForm.programId) {
          setAdmitForm((prev) => ({ ...prev, programId: lookupRes.data.programs[0].id }));
        }
      }
      if (appsRes.ok) {
        setApplications(appsRes.data.applications);
      }
      if (pubSettingsRes.ok) {
        setPublicAdmissionsConfig(pubSettingsRes.data.config);
      }
      if (termsRes.ok) {
        const list = termsRes.data.terms ?? [];
        setGovernedTerms(list);
        const resolvedTerm =
          termsRes.data.currentTerm?.labelAr ||
          list.find((tm) => tm.status !== 'ARCHIVED')?.labelAr ||
          '';
        if (resolvedTerm) {
          setAdmitForm((prev) => (prev.enrolledTerm ? prev : { ...prev, enrolledTerm: resolvedTerm }));
        }
      }
    } finally {
      setLoading(false);
    }
  }, [actor, admitForm.programId, apiFetch]);

  useEffect(() => {
    loadAdmissionsData();
  }, [loadAdmissionsData]);

  const programOptions: SearchableOption[] = useMemo(
    () =>
      programs.map((p) => ({
        value: p.id,
        code: p.code,
        label: isAr ? p.nameAr : p.nameEn,
        sublabel: `${isAr ? p.departmentNameAr : p.departmentNameEn} · ${p.requiredCredits} ${
          isAr ? 'وحدة' : 'cr.'
        }`,
        group: isAr
          ? DEGREE_TRACK_LABELS[p.degreeTrack]?.ar
          : DEGREE_TRACK_LABELS[p.degreeTrack]?.en,
        keywords: `${p.code} ${p.nameAr} ${p.nameEn} ${p.departmentNameAr} ${p.departmentNameEn}`,
      })),
    [isAr, programs]
  );

  const initialStateOptions: SearchableOption[] = useMemo(
    () =>
      [
        StudentLifecycleState.ADMITTED_PROVISIONAL,
        StudentLifecycleState.APPLICANT,
        StudentLifecycleState.ENROLLED_REMEDIAL,
      ].map((st) => ({
        value: st,
        code: st,
        label: isAr ? LIFECYCLE_LABELS[st].ar : LIFECYCLE_LABELS[st].en,
      })),
    [isAr]
  );

  const filteredApplications = useMemo(() => {
    const q = appSearch.trim().toLowerCase();
    return applications.filter((a) => {
      if (appStatusFilter !== 'ALL' && a.status !== appStatusFilter) return false;
      if (appTrackFilter !== 'ALL' && a.degreeTrack !== appTrackFilter) return false;
      if (appEligibilityFilter === 'REMEDIAL' && !a.remedialRequired) return false;
      if (appEligibilityFilter === 'DIRECT' && a.remedialRequired) return false;
      if (!q) return true;
      return (
        a.trackingCode.toLowerCase().includes(q) ||
        a.fullNameAr.toLowerCase().includes(q) ||
        a.fullNameEn.toLowerCase().includes(q) ||
        a.nationalId.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.priorUniversity.toLowerCase().includes(q) ||
        a.programNameAr.toLowerCase().includes(q) ||
        a.programNameEn.toLowerCase().includes(q)
      );
    });
  }, [appEligibilityFilter, appSearch, appStatusFilter, appTrackFilter, applications]);

  const applicationStats = useMemo(() => {
    return {
      total: applications.length,
      pending: applications.filter((a) => a.status === 'SUBMITTED' || a.status === 'DEPT_SCREENING')
        .length,
      interviews: applications.filter((a) => a.status === 'INTERVIEW_SCHEDULED').length,
      waitlisted: applications.filter((a) => a.status === 'WAITLISTED').length,
      admitted: applications.filter((a) => a.status === 'ADMITTED').length,
      remedial: applications.filter((a) => a.remedialRequired && a.status !== 'WITHDRAWN').length,
    };
  }, [applications]);

  const programBreakdown = useMemo(() => {
    const map = new Map<
      string,
      {
        programId: string;
        code: string;
        nameAr: string;
        nameEn: string;
        degreeTrack: DegreeTrack;
        total: number;
        admitted: number;
        remedial: number;
        gpaSum: number;
      }
    >();
    for (const app of applications) {
      const curr = map.get(app.programId) || {
        programId: app.programId,
        code: app.programCode,
        nameAr: app.programNameAr,
        nameEn: app.programNameEn,
        degreeTrack: app.degreeTrack,
        total: 0,
        admitted: 0,
        remedial: 0,
        gpaSum: 0,
      };
      curr.total += 1;
      if (app.status === 'ADMITTED') curr.admitted += 1;
      if (app.remedialRequired) curr.remedial += 1;
      curr.gpaSum += app.priorGpa;
      map.set(app.programId, curr);
    }
    return Array.from(map.values()).sort((a, b) => b.total - a.total);
  }, [applications]);

  if (!actor) return null;

  const canManagePublicPortal = canPerformAction(
    actor,
    [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
    'PUBLIC_ADMISSIONS_MANAGE'
  );

  const canMutate =
    actor.effectivePermissions?.includes('STUDENT_ADMIT') ||
    [
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
    ].includes(actor.activeRole);

  const openApplicationReview = (app: AdmissionApplicationRecord) => {
    setFeedback(null);
    setDispatchNotice(null);
    setReviewingApp(app);
    const safeStatus: Exclude<AdmissionApplicationStatus, 'ADMITTED' | 'WITHDRAWN'> =
      app.status === 'ADMITTED' || app.status === 'WITHDRAWN' ? 'DEPT_SCREENING' : app.status;
    setReviewForm({
      status: safeStatus,
      remedialRequired: app.remedialRequired,
      remedialNotes: app.remedialNotes || '',
      interviewDate: app.interviewDate || '',
      interviewLocation: app.interviewLocation || '',
      reviewerNotes: app.reviewerNotes || '',
      decreeRef: app.decreeRef || '',
      verifiedDocuments: app.verifiedDocuments || [],
    });
    setEnrollForm({
      initialState: app.remedialRequired
        ? StudentLifecycleState.ENROLLED_REMEDIAL
        : StudentLifecycleState.ADMITTED_PROVISIONAL,
      registrationNo: '',
      decreeRef: app.decreeRef || '',
      passcode: '',
      reviewerNotes: app.reviewerNotes || '',
    });
  };

  const toggleVerifiedDoc = (docKey: string) => {
    setReviewForm((f) => {
      const exists = f.verifiedDocuments.includes(docKey);
      return {
        ...f,
        verifiedDocuments: exists
          ? f.verifiedDocuments.filter((k) => k !== docKey)
          : [...f.verifiedDocuments, docKey],
      };
    });
  };

  const handleSaveApplicationReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingApp) return;
    setSavingReview(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        application: AdmissionApplicationRecord;
        notificationPreview?: string;
        whatsappShareUrl?: string;
      }>(`/api/v1/grad-studies/admissions/applications/${reviewingApp.id}/review`, {
        method: 'PATCH',
        body: JSON.stringify(reviewForm),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to update review' });
        return;
      }
      setReviewingApp(res.data.application);
      if (res.data.notificationPreview && res.data.whatsappShareUrl) {
        setDispatchNotice({
          preview: res.data.notificationPreview,
          whatsappShareUrl: res.data.whatsappShareUrl,
        });
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم حفظ مراجعة الطلب (${res.data.application.trackingCode}) وتوثيق التحقق من المستندات في سجل التدقيق.`
          : `Application (${res.data.application.trackingCode}) screening and document verification saved.`,
      });
      await loadAdmissionsData();
    } finally {
      setSavingReview(false);
    }
  };

  const handleEnrollApplicant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewingApp) return;
    setEnrollingApp(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{
        studentId: string;
        registrationNo: string;
        application: AdmissionApplicationRecord;
        notificationPreview?: string;
        whatsappShareUrl?: string;
      }>(`/api/v1/grad-studies/admissions/applications/${reviewingApp.id}/enroll`, {
        method: 'POST',
        body: JSON.stringify({
          initialState: enrollForm.initialState,
          registrationNo: enrollForm.registrationNo.trim() || undefined,
          decreeRef: enrollForm.decreeRef.trim() || undefined,
          passcode: enrollForm.passcode.trim() || undefined,
          reviewerNotes: enrollForm.reviewerNotes.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to enroll applicant' });
        return;
      }
      setReviewingApp(res.data.application);
      if (res.data.notificationPreview && res.data.whatsappShareUrl) {
        setDispatchNotice({
          preview: res.data.notificationPreview,
          whatsappShareUrl: res.data.whatsappShareUrl,
        });
      }
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم قبول المتقدم (${res.data.application.trackingCode}) وتوليد رقم القيد (${res.data.registrationNo}) وإرسال إشعار القبول.`
          : `Applicant (${res.data.application.trackingCode}) admitted & enrolled under Reg. No. (${res.data.registrationNo}).`,
      });
      onDataChanged();
      await loadAdmissionsData();
    } finally {
      setEnrollingApp(false);
    }
  };

  const handleAdmitStudent = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setAdmitting(true);
    try {
      const res = await apiFetch<{
        id: string;
        registrationNo: string;
        currentState: StudentLifecycleState;
      }>('/api/v1/grad-studies/students', {
        method: 'POST',
        body: JSON.stringify({
          ...admitForm,
          phoneNumber: admitForm.phoneNumber.trim(),
          passcode: admitForm.passcode.trim() || undefined,
          registrationNo: admitForm.registrationNo.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Failed to admit student' });
        return;
      }
      setAdmitForm((prev) => ({
        ...prev,
        email: '',
        nationalId: '',
        fullNameAr: '',
        fullNameEn: '',
        phoneNumber: '',
        registrationNo: '',
        passcode: '',
      }));
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم قبول وتسجيل الطالب بنجاح برقم قيد (${res.data.registrationNo}).`
          : `Graduate student admitted successfully with Registration No. (${res.data.registrationNo}).`,
      });
      onDataChanged();
      await loadAdmissionsData();
    } finally {
      setAdmitting(false);
    }
  };

  const handleSavePublicAdmissions = async (overrideEnabled?: boolean) => {
    setSavingPublicAdmissions(true);
    setFeedback(null);
    try {
      const nextEnabled =
        overrideEnabled !== undefined ? overrideEnabled : publicAdmissionsConfig.enabled;
      const res = await apiFetch<{ config: PublicAdmissionsConfig }>(
        '/api/v1/grad-studies/admissions/public-settings',
        {
          method: 'PUT',
          body: JSON.stringify({
            enabled: nextEnabled,
            intakeTermAr: publicAdmissionsConfig.intakeTermAr,
            intakeTermEn: publicAdmissionsConfig.intakeTermEn,
            closedNoticeAr: publicAdmissionsConfig.closedNoticeAr,
            closedNoticeEn: publicAdmissionsConfig.closedNoticeEn,
          }),
        }
      );
      if (!res.ok) {
        setFeedback({
          type: 'err',
          text: res.errorMessage || 'Failed to update public admissions availability',
        });
        return;
      }
      setPublicAdmissionsConfig(res.data.config);
      setEditingPublicSettings(false);
      await refreshPublicStatus();
      setFeedback({
        type: 'ok',
        text: res.data.config.enabled
          ? isAr
            ? 'تم تفعيل بوابة القبول الإلكتروني للطلبة الجدد وإتاحتها للجمهور على صفحة الدخول.'
            : 'Online admission application is now publicly available on the portal.'
          : isAr
            ? 'تم إغلاق بوابة التقديم الإلكتروني العامة للطلبة الجدد.'
            : 'Public online admission application has been closed.',
      });
    } finally {
      setSavingPublicAdmissions(false);
    }
  };

  const handleExportApplicationsCsv = () => {
    const header = [
      'TrackingCode',
      'Status',
      'ProgramCode',
      'ProgramNameAr',
      'ProgramNameEn',
      'DegreeTrack',
      'FullNameAr',
      'FullNameEn',
      'NationalID',
      'Email',
      'Phone',
      'PriorDegree',
      'PriorUniversity',
      'GraduationYear',
      'PriorGPA',
      'RemedialRequired',
      'VerifiedDocsCount',
      'InterviewDate',
      'ConvertedRegNo',
      'DecreeRef',
    ];
    const rows = filteredApplications.map((a) => [
      a.trackingCode,
      a.status,
      a.programCode,
      a.programNameAr,
      a.programNameEn,
      a.degreeTrack,
      a.fullNameAr,
      a.fullNameEn,
      a.nationalId,
      a.email,
      a.phoneNumber,
      a.priorDegreeTitle,
      a.priorUniversity,
      a.priorGraduationYear,
      a.priorGpa.toFixed(1),
      a.remedialRequired ? 'YES' : 'NO',
      `${a.verifiedDocuments.length}/${ADMISSION_DOCUMENTS_CATALOG.length}`,
      a.interviewDate || '',
      a.convertedRegistrationNo || '',
      a.decreeRef || '',
    ]);
    downloadCsv(header, rows, `alrifaq_online_admissions_${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const handleCopyNotice = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedNotice(true);
      setTimeout(() => setCopiedNotice(false), 2000);
    } catch {
      // Clipboard ignored
    }
  };

  if (showPublicPortal) {
    return (
      <PublicAdmissionsPortal
        onBackToLogin={() => setShowPublicPortal(false)}
        staffPreview
      />
    );
  }

  // Full Page: Portal Application Review, Document Verification & Enrollment Workbench
  if (reviewingApp) {
    const isPhd = reviewingApp.degreeTrack === DegreeTrack.DOCTORATE;
    const minGpaThreshold = isPhd ? 75 : 65;
    const meetsThreshold = reviewingApp.priorGpa >= minGpaThreshold;
    const requiredKeys = ADMISSION_DOCUMENTS_CATALOG.filter((d) => d.required).map((d) => d.key);
    const verifiedReqCount = requiredKeys.filter((k) =>
      reviewForm.verifiedDocuments.includes(k)
    ).length;

    return (
      <div className="space-y-6">
        {/* A4 Print Header for Official Applicant Dossier / Admission Decision Letter */}
        <div className="print-only-header print-letterhead">
          <div className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3">
              <BrandMark identity={visualIdentity} size={46} />
              <div>
                <div className="text-sm font-bold text-slate-900">
                  {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                </div>
                <div className="text-xs text-slate-700">
                  {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                </div>
                <div className="text-[11px] text-slate-500">
                  {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
                </div>
              </div>
            </div>
            <div className="text-end text-xs">
              <div className="font-bold text-slate-900">
                {reviewingApp.status === 'ADMITTED'
                  ? isAr
                    ? 'إشعار القبول الرسمي بالدراسات العليا'
                    : 'Official Graduate Admission Acceptance Letter'
                  : isAr
                    ? 'ملف تقييم ومراجعة طلب الالتحاق الإلكتروني'
                    : 'Graduate Admission Screening Dossier'}
              </div>
              <div className="font-mono text-slate-700 mt-0.5" dir="ltr">
                {reviewingApp.trackingCode}
                {reviewingApp.convertedRegistrationNo
                  ? ` · Reg: ${reviewingApp.convertedRegistrationNo}`
                  : ''}
              </div>
            </div>
          </div>
        </div>

        {/* Screen Top Header */}
        <div className="no-print flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => setReviewingApp(null)}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
            >
              <BackArrow className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? 'العودة إلى سجل طلبات القبول' : 'Back to Admissions Queue'}</span>
            </button>
            <h2 className="text-xl font-semibold text-slate-900 pt-1">
              {isAr ? 'مراجعة طلب الالتحاق وتدقيق المستندات والبت' : 'Application Dossier & Decision'}
              {' · '}
              <span className="font-mono text-emerald-800">{reviewingApp.trackingCode}</span>
            </h2>
            <p className="text-xs text-slate-600">
              {isAr ? reviewingApp.fullNameAr : reviewingApp.fullNameEn}
              {' · '}
              {isAr ? reviewingApp.programNameAr : reviewingApp.programNameEn}
              {' · '}
              {isAr ? reviewingApp.departmentNameAr : reviewingApp.departmentNameEn}
            </p>
          </div>

          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>
              {reviewingApp.status === 'ADMITTED'
                ? isAr
                  ? 'طباعة إشعار القبول (A4)'
                  : 'Print Acceptance Letter (A4)'
                : isAr
                  ? 'طباعة ملف الطلب (A4)'
                  : 'Print Dossier (A4)'}
            </span>
          </button>
        </div>

        {feedback && (
          <div
            className={`no-print rounded-lg border px-4 py-3 text-xs font-medium flex items-center justify-between gap-3 ${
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

        {dispatchNotice && (
          <div className="no-print rounded-lg border border-sky-200 bg-sky-50 p-4 space-y-3 text-xs text-sky-950">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-semibold">
                <MessageSquare className="w-4 h-4 text-sky-700 shrink-0" />
                <span>
                  {isAr
                    ? 'إشعار جاهز للإرسال إلى المتقدم عبر واتساب أو النسخ المباشر:'
                    : 'Ready-to-Send Applicant Status Notice:'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleCopyNotice(dispatchNotice.preview)}
                  className="inline-flex items-center gap-1 rounded border border-sky-300 bg-white px-2.5 py-1 text-[11px] font-medium text-sky-900 hover:bg-sky-100 whitespace-nowrap"
                >
                  {copiedNotice ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedNotice ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ النص' : 'Copy'}</span>
                </button>
                <a
                  href={dispatchNotice.whatsappShareUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 rounded bg-emerald-800 px-3 py-1 text-[11px] font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>{isAr ? 'إرسال مجاني عبر واتساب' : 'Send Free via WhatsApp'}</span>
                </a>
              </div>
            </div>
            <pre className="whitespace-pre-wrap font-sans text-[11px] text-slate-800 bg-white border border-sky-200 rounded p-3 leading-relaxed">
              {dispatchNotice.preview}
            </pre>
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left Column: Applicant Dossier & Decree 501 Screening */}
          <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200 print-avoid-break">
            <div className="p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr ? 'ملف المتقدم والمؤهل العلمي' : 'Applicant Dossier & Prior Qualification'}
                </h3>
                <span
                  className={`font-semibold ${
                    ADMISSION_STATUS_LABELS[reviewingApp.status]?.textClass || 'text-slate-800'
                  }`}
                >
                  {isAr
                    ? ADMISSION_STATUS_LABELS[reviewingApp.status]?.ar
                    : ADMISSION_STATUS_LABELS[reviewingApp.status]?.en}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <div className="text-slate-500">{isAr ? 'الاسم بالعربية' : 'Arabic Name'}</div>
                  <div className="font-medium text-slate-900 mt-0.5">{reviewingApp.fullNameAr}</div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الاسم بالإنجليزية' : 'English Name'}</div>
                  <div className="font-medium text-slate-900 mt-0.5" dir="ltr">
                    {reviewingApp.fullNameEn}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الرقم الوطني' : 'National ID'}</div>
                  <div className="font-mono font-semibold text-slate-900 mt-0.5" dir="ltr">
                    {reviewingApp.nationalId}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'الهاتف / واتساب' : 'Phone'}</div>
                  <div className="font-mono text-slate-900 mt-0.5" dir="ltr">
                    {reviewingApp.phoneNumber}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'المدينة والجنس' : 'City & Gender'}</div>
                  <div className="text-slate-900 mt-0.5">
                    {reviewingApp.city} ·{' '}
                    {reviewingApp.gender === 'F'
                      ? isAr
                        ? 'أنثى'
                        : 'Female'
                      : isAr
                        ? 'ذكر'
                        : 'Male'}
                  </div>
                </div>
                <div>
                  <div className="text-slate-500">{isAr ? 'البريد الإلكتروني' : 'Email'}</div>
                  <div className="font-mono text-slate-900 mt-0.5 truncate" dir="ltr">
                    {reviewingApp.email}
                  </div>
                </div>
              </div>
            </div>

            <div className="p-5 space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'المؤهل السابق' : 'Prior Degree'}</span>
                <span className="font-medium text-slate-900 text-end">{reviewingApp.priorDegreeTitle}</span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'الجامعة وسنة التخرج' : 'University / Year'}</span>
                <span className="font-medium text-slate-900 font-mono tabular-nums text-end">
                  {reviewingApp.priorUniversity} · {reviewingApp.priorGraduationYear}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'المعدل السابق' : 'Prior GPA'}</span>
                <span
                  className={`font-mono tabular-nums font-semibold ${
                    meetsThreshold ? 'text-emerald-800' : 'text-amber-800'
                  }`}
                >
                  {reviewingApp.priorGpa.toFixed(1)}% ({isAr ? 'الشرط ≥' : 'Min ≥'} {minGpaThreshold}%)
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-slate-600">{isAr ? 'فصل القيد والتفرغ' : 'Term & Mode'}</span>
                <span className="font-medium text-slate-900">
                  {reviewingApp.targetTerm} ·{' '}
                  {reviewingApp.studyMode === 'FULL_TIME'
                    ? isAr
                      ? 'تفرغ كلي'
                      : 'Full-Time'
                    : isAr
                      ? 'تفرغ جزئي'
                      : 'Part-Time'}
                </span>
              </div>
            </div>

            <div className="p-5 space-y-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-slate-900">
                  {isAr ? 'المقترح البحثي والمستندات' : 'Research Statement & Document Audit'}
                </span>
                <span className="font-mono tabular-nums text-[11px] text-slate-600">
                  {verifiedReqCount} / {requiredKeys.length}{' '}
                  {isAr ? 'إلزامي مدقق' : 'req. verified'}
                </span>
              </div>
              <p className="text-slate-600 leading-relaxed">
                {reviewingApp.researchInterest ||
                  (isAr ? 'لم يُذكر مقترح بحثي.' : 'No research statement provided.')}
              </p>

              {/* Document Verification Checklist */}
              <div className="space-y-1.5 pt-2 border-t border-slate-100">
                <div className="text-[11px] font-medium text-slate-500">
                  {isAr
                    ? 'مطابقة المستندات (تحديد المستندات المستلمة والمطابقة أصولاً):'
                    : 'Document Verification Checklist (mark verified originals):'}
                </div>
                {ADMISSION_DOCUMENTS_CATALOG.map((doc) => {
                  const declared = reviewingApp.documentsChecklist.includes(doc.key);
                  const verified =
                    reviewingApp.status === 'ADMITTED'
                      ? reviewingApp.verifiedDocuments.includes(doc.key)
                      : reviewForm.verifiedDocuments.includes(doc.key);
                  const lockedChecklist = !canMutate || reviewingApp.status === 'ADMITTED' || reviewingApp.status === 'WITHDRAWN';
                  return (
                    <label
                      key={doc.key}
                      className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                        verified
                          ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                          : 'border-slate-200 bg-slate-50/50 text-slate-700'
                      } ${lockedChecklist ? '' : 'cursor-pointer hover:bg-slate-100/70'}`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          disabled={lockedChecklist}
                          checked={verified}
                          onChange={() => toggleVerifiedDoc(doc.key)}
                          aria-label={isAr ? doc.ar : doc.en}
                          className="rounded border-slate-300 shrink-0"
                        />
                        <span className="truncate">{isAr ? doc.ar : doc.en}</span>
                      </span>
                      <span className="font-mono text-[10px] shrink-0 text-slate-500">
                        {verified
                          ? isAr
                            ? 'مطابق'
                            : 'Verified'
                          : declared
                            ? isAr
                              ? 'معلن'
                              : 'Declared'
                            : isAr
                              ? 'ناقص'
                              : 'Missing'}
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Right Column: Screening Form + Official Admission & Enrollment */}
          <div className="lg:col-span-7 space-y-6">
            {reviewingApp.status === 'ADMITTED' ? (
              <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-6 space-y-4 text-xs text-emerald-950 print-avoid-break">
                <div className="flex items-center gap-2 font-semibold text-sm">
                  <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  <span>
                    {isAr
                      ? 'تم قبول المتقدم وتسكينه نهائياً في سجل الطلبة'
                      : 'Applicant Admitted & Enrolled in Graduate SIS'}
                  </span>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <span className="text-emerald-800">{isAr ? 'رقم القيد الجامعي: ' : 'Registration No.: '}</span>
                    <span className="font-mono font-bold text-sm" dir="ltr">
                      {reviewingApp.convertedRegistrationNo}
                    </span>
                  </div>
                  <div>
                    <span className="text-emerald-800">{isAr ? 'مرجع القرار: ' : 'Decree Ref: '}</span>
                    <span className="font-mono font-semibold">{reviewingApp.decreeRef || '—'}</span>
                  </div>
                </div>
                {reviewingApp.reviewerNotes && (
                  <div className="rounded border border-emerald-200 bg-white/80 p-3 text-slate-800">
                    {reviewingApp.reviewerNotes}
                  </div>
                )}
                {reviewingApp.convertedStudentId && (
                  <div className="no-print flex flex-wrap items-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => onSelectStudentProfile(reviewingApp.convertedStudentId!)}
                      className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium"
                    >
                      <span>{isAr ? 'فتح ملف الطالب في المنظومة' : 'Open Student Profile'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-4 py-2 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{isAr ? 'طباعة إشعار القبول' : 'Print Acceptance Letter'}</span>
                    </button>
                  </div>
                )}
              </div>
            ) : reviewingApp.status === 'WITHDRAWN' ? (
              <div className="rounded-lg border border-slate-300 bg-slate-100 p-6 text-xs text-slate-700 space-y-2">
                <div className="font-semibold text-slate-900">
                  {isAr ? 'طلب مسحوب من المتقدم' : 'Application Withdrawn by Applicant'}
                </div>
                <p>
                  {isAr
                    ? 'قام المتقدم بسحب هذا الطلب إلكترونياً قبل صدور قرار القبول. يمكنه التقديم بطلب جديد لنفس البرنامج لاحقاً.'
                    : 'The applicant withdrew this dossier prior to final admission. A fresh application can be submitted later.'}
                </p>
              </div>
            ) : !canMutate ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-5 text-xs text-amber-900 flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  {isAr
                    ? 'دورك الحالي للعرض والتدقيق فقط. البت في طلبات القبول محصور في مسجل الكلية، منسق القسم، عميد الكلية، ومدير الدراسات العليا.'
                    : 'Your active role has read-only access to admissions. Review and enrollment decisions require STUDENT_ADMIT authority.'}
                </span>
              </div>
            ) : (
              <>
                {/* Form A: Screening, Document Audit, Interview Scheduling, Waitlist or Rejection */}
                <form
                  onSubmit={handleSaveApplicationReview}
                  className="no-print rounded-lg border border-slate-200 bg-white p-6 space-y-4"
                >
                  <div className="border-b border-slate-200 pb-3 flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {isAr
                        ? 'أولاً: الفرز الأكاديمي وتدقيق المستندات وجدولة المقابلة'
                        : '1. Academic Screening, Document Verification & Interview'}
                    </h3>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label htmlFor="adm-review-status" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'حالة مراجعة الطلب' : 'Review Status'}
                      </label>
                      <select
                        id="adm-review-status"
                        value={reviewForm.status}
                        onChange={(e) =>
                          setReviewForm((f) => ({
                            ...f,
                            status: e.target.value as Exclude<
                              AdmissionApplicationStatus,
                              'ADMITTED' | 'WITHDRAWN'
                            >,
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value="SUBMITTED">{isAr ? 'مقدم — فرز أولي' : 'Submitted'}</option>
                        <option value="DEPT_SCREENING">
                          {isAr ? 'قيد المراجعة بالقسم العلمي' : 'Department Screening'}
                        </option>
                        <option value="INTERVIEW_SCHEDULED">
                          {isAr ? 'جدولة المقابلة العلمية' : 'Interview Scheduled'}
                        </option>
                        <option value="WAITLISTED">{isAr ? 'قائمة الانتظار' : 'Waitlisted'}</option>
                        <option value="REJECTED">{isAr ? 'رفض / اعتذار' : 'Rejected'}</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="adm-review-decree" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'مرجع محضر اللجنة / المراجعة' : 'Committee / Review Ref'}
                      </label>
                      <input
                        id="adm-review-decree"
                        type="text"
                        value={reviewForm.decreeRef}
                        onChange={(e) => setReviewForm((f) => ({ ...f, decreeRef: e.target.value }))}
                        placeholder={isAr ? 'رقم محضر اللجنة / المراجعة' : 'Committee / Review Ref'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-review-interview-date" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'موعد المقابلة (إن وجد)' : 'Interview Date & Time'}
                      </label>
                      <input
                        id="adm-review-interview-date"
                        type="text"
                        dir="ltr"
                        value={reviewForm.interviewDate}
                        onChange={(e) =>
                          setReviewForm((f) => ({ ...f, interviewDate: e.target.value }))
                        }
                        placeholder="YYYY-MM-DD HH:mm"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-review-interview-loc" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'مكان المقابلة' : 'Interview Location / Room'}
                      </label>
                      <input
                        id="adm-review-interview-loc"
                        type="text"
                        value={reviewForm.interviewLocation}
                        onChange={(e) =>
                          setReviewForm((f) => ({ ...f, interviewLocation: e.target.value }))
                        }
                        placeholder={isAr ? 'قاعة اجتماعات القسم — مبنى (2)' : 'Dept. Council Room 2B'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-800">
                    <input
                      type="checkbox"
                      checked={reviewForm.remedialRequired}
                      onChange={(e) =>
                        setReviewForm((f) => ({ ...f, remedialRequired: e.target.checked }))
                      }
                      className="rounded border-slate-300"
                    />
                    <span>
                      {isAr
                        ? 'يشترط دراسة مقررات استدراكية وفق المادة (14) من القرار 501'
                        : 'Requires Qualifying Remedial Courses under Decree 501 Art. 14'}
                    </span>
                  </label>

                  {reviewForm.remedialRequired && (
                    <div>
                      <label htmlFor="adm-review-remedial-notes" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'توصية المقررات الاستدراكية' : 'Remedial Course Notes'}
                      </label>
                      <input
                        id="adm-review-remedial-notes"
                        type="text"
                        value={reviewForm.remedialNotes}
                        onChange={(e) =>
                          setReviewForm((f) => ({ ...f, remedialNotes: e.target.value }))
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="adm-review-remarks" className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'ملاحظات لجنة القبول (تظهر للمتقدم في التتبع)' : 'Reviewer Remarks'}
                    </label>
                    <textarea
                      id="adm-review-remarks"
                      rows={2}
                      value={reviewForm.reviewerNotes}
                      onChange={(e) =>
                        setReviewForm((f) => ({ ...f, reviewerNotes: e.target.value }))
                      }
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={savingReview}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 hover:bg-slate-50 disabled:opacity-50"
                    >
                      <Save className="w-3.5 h-3.5" />
                      <span>{isAr ? 'حفظ المراجعة والمستندات' : 'Save Screening & Documents'}</span>
                    </button>
                  </div>
                </form>

                {/* Form B: Final Admission & SIS Enrollment */}
                <form
                  onSubmit={handleEnrollApplicant}
                  className="no-print rounded-lg border border-emerald-300 bg-white p-6 space-y-4"
                >
                  <div className="border-b border-slate-200 pb-3">
                    <h3 className="text-sm font-semibold text-emerald-900 flex items-center gap-2">
                      <UserPlus className="w-4 h-4 text-emerald-800 shrink-0" />
                      <span>
                        {isAr
                          ? 'ثانياً: اعتماد القبول النهائي وتوليد رقم القيد بالمنظومة'
                          : '2. Approve Admission & Enroll into Graduate SIS'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-600 mt-1">
                      {isAr
                        ? 'ينشئ هذا الإجراء حساب طالب دراسات عليا رسمي، ويصدر رقم القيد، ويربطه بالبرنامج الأكاديمي المختار.'
                        : 'Creates an official GRADUATE_STUDENT account, issues a Registration No., and initializes lifecycle tracking.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <div>
                      <label htmlFor="adm-enroll-state" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'حالة التسكين الأولية' : 'Initial Lifecycle State'}
                      </label>
                      <select
                        id="adm-enroll-state"
                        value={enrollForm.initialState}
                        onChange={(e) =>
                          setEnrollForm((f) => ({
                            ...f,
                            initialState: e.target.value as StudentLifecycleState,
                          }))
                        }
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                      >
                        <option value={StudentLifecycleState.ADMITTED_PROVISIONAL}>
                          {isAr ? 'قبول مبدئي / مشروط' : 'Provisional Admission'}
                        </option>
                        <option value={StudentLifecycleState.ENROLLED_REMEDIAL}>
                          {isAr ? 'مقيد بالمقررات الاستدراكية' : 'Enrolled (Remedial)'}
                        </option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="adm-enroll-regno" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr
                          ? 'رقم القيد (اتركه فارغاً للتوليد التلقائي)'
                          : 'Registration No. (Auto if blank)'}
                      </label>
                      <input
                        id="adm-enroll-regno"
                        type="text"
                        dir="ltr"
                        value={enrollForm.registrationNo}
                        onChange={(e) =>
                          setEnrollForm((f) => ({ ...f, registrationNo: e.target.value }))
                        }
                        placeholder={isAr ? 'تلقائي عند الترك فارغاً' : 'Auto if blank'}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-enroll-decree" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {isAr ? 'رقم قرار القبول الرسمي' : 'Admission Decree Ref'}
                      </label>
                      <input
                        id="adm-enroll-decree"
                        type="text"
                        required
                        value={enrollForm.decreeRef}
                        onChange={(e) => setEnrollForm((f) => ({ ...f, decreeRef: e.target.value }))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label htmlFor="adm-enroll-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
                        {reviewingApp.hasApplicantPasscode
                          ? isAr
                            ? 'تعيين رمز بديل (المتقدم حدد رمزاً)'
                            : 'Override Passcode (Applicant set one)'
                          : isAr
                            ? 'رمز دخول الطالب (اختياري، 6+ أحرف)'
                            : 'Student Passcode (Optional, 6+ chars)'}
                      </label>
                      <input
                        id="adm-enroll-passcode"
                        type="password"
                        dir="ltr"
                        minLength={6}
                        value={enrollForm.passcode}
                        onChange={(e) => setEnrollForm((f) => ({ ...f, passcode: e.target.value }))}
                        placeholder="••••••"
                        autoComplete="new-password"
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setReviewingApp(null)}
                      className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                    >
                      {isAr ? 'إلغاء' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={enrollingApp}
                      className="btn-brand inline-flex items-center gap-2 px-5 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>
                        {enrollingApp
                          ? isAr
                            ? 'جاري اعتماد القيد...'
                            : 'Enrolling...'
                          : isAr
                            ? 'اعتماد القبول وتوليد رقم القيد'
                            : 'Approve & Enroll Student'}
                      </span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>

        {/* Print-only Signatures Block & Footer */}
        <div className="print-only-header print-signature-block print-avoid-break mt-10 pt-6 border-t border-slate-300">
          <div className="grid grid-cols-3 gap-6 text-xs text-center text-slate-800">
            <div>
              <div className="font-semibold">{isAr ? 'منسق الدراسات العليا بالقسم' : 'Dept. Graduate Coordinator'}</div>
              <div className="mt-10 border-t border-slate-400 pt-1 text-[11px] text-slate-500">
                {isAr ? 'التوقيع والاعتماد' : 'Signature'}
              </div>
            </div>
            <div>
              <div className="font-semibold">{isAr ? 'المسجل العام للدراسات العليا' : 'Graduate Registrar'}</div>
              <div className="mt-10 border-t border-slate-400 pt-1 text-[11px] text-slate-500">
                {isAr ? 'التوقيع والختم' : 'Signature & Seal'}
              </div>
            </div>
            <div>
              <div className="font-semibold">{isAr ? 'عميد الكلية / مدير الدراسات العليا' : 'College Dean / Grad Director'}</div>
              <div className="mt-10 border-t border-slate-400 pt-1 text-[11px] text-slate-500">
                {isAr ? 'المصادقة النهائية' : 'Final Approval'}
              </div>
            </div>
          </div>
          <div className="print-archival-footer mt-6 pt-2 border-t border-slate-200 flex items-center justify-between text-[10px] text-slate-500">
            <span>{isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}</span>
            <span className="font-mono" dir="ltr">
              {reviewingApp.trackingCode} · {new Date().toISOString().slice(0, 10)}
            </span>
          </div>
        </div>
      </div>
    );
  }

  const hasQueueFilters = Boolean(
    appSearch.trim() ||
      appStatusFilter !== 'ALL' ||
      appTrackFilter !== 'ALL' ||
      appEligibilityFilter !== 'ALL'
  );

  return (
    <div className="space-y-6">
      {showModuleHeader && (
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-semibold text-slate-900">
              {isAr
                ? 'منظومة القبول الإلكتروني للطلبة الجدد'
                : 'Online Graduate Admissions Module'}
            </h1>
            <p className="text-xs text-slate-600 mt-1">
              {isAr
                ? 'إدارة نافذة التقديم الإلكتروني العامة، فرز المتقدمين وفق القرار (501)، تدقيق المستندات، جدولة المقابلات، وإصدار أرقام القيد.'
                : 'Manage public application availability, Decree No. 501 eligibility screening, document verification, interviews, and student enrollment.'}
            </p>
          </div>
        </div>
      )}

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

      {/* Public Online Admissions Portal Availability Gate (System Admin & General Registrar) */}
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-xs font-semibold ${
                  publicAdmissionsConfig.enabled ? 'text-emerald-800' : 'text-amber-800'
                }`}
              >
                {publicAdmissionsConfig.enabled
                  ? isAr
                    ? 'بوابة التقديم الإلكتروني للطلبة الجدد: مفعّلة ومتاحة للجمهور'
                    : 'Public Online Admission Application: Enabled & Publicly Available'
                  : isAr
                    ? 'بوابة التقديم الإلكتروني للطلبة الجدد: مغلقة حالياً'
                    : 'Public Online Admission Application: Closed'}
              </span>
              <span className="text-xs text-slate-500" aria-hidden="true">·</span>
              <span className="text-xs text-slate-600">
                {isAr ? publicAdmissionsConfig.intakeTermAr : publicAdmissionsConfig.intakeTermEn}
              </span>
            </div>
            <p className="text-xs text-slate-500">
              {publicAdmissionsConfig.updatedAt
                ? isAr
                  ? `آخر تعديل بواسطة: ${publicAdmissionsConfig.updatedByNameAr || '—'} · ${formatDateTimeEn(
                      publicAdmissionsConfig.updatedAt,
                      true
                    )}`
                  : `Last updated by: ${publicAdmissionsConfig.updatedByNameEn || '—'} · ${formatDateTimeEn(
                      publicAdmissionsConfig.updatedAt,
                      false
                    )}`
                : isAr
                  ? 'يتحكم مدير الدراسات العليا أو المسجل العام في إتاحة التقديم الإلكتروني للجمهور.'
                  : 'Controlled exclusively by the Graduate Studies Director or General Registrar.'}
            </p>
          </div>

          {canManagePublicPortal ? (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setEditingPublicSettings((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Edit3 className="w-3.5 h-3.5" />
                <span>{isAr ? 'ضبط الفصل والرسالة' : 'Edit Term & Notice'}</span>
              </button>
              <button
                type="button"
                disabled={savingPublicAdmissions}
                onClick={() => handleSavePublicAdmissions(!publicAdmissionsConfig.enabled)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-50 ${
                  publicAdmissionsConfig.enabled
                    ? 'border border-red-300 bg-red-50 text-red-900 hover:bg-red-100'
                    : 'btn-brand'
                }`}
              >
                {publicAdmissionsConfig.enabled ? (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>
                      {isAr ? 'إغلاق التقديم الإلكتروني للجمهور' : 'Disable Public Application'}
                    </span>
                  </>
                ) : (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>
                      {isAr ? 'تفعيل التقديم الإلكتروني للجمهور' : 'Enable Public Application'}
                    </span>
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              {isAr
                ? 'التفعيل والإغلاق محصوران بمدير النظام والمسجل العام'
                : 'Toggle restricted to System Admin & General Registrar'}
            </div>
          )}
        </div>

        {editingPublicSettings && canManagePublicPortal && (
          <div className="pt-4 border-t border-slate-200 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            {governedTerms.length > 0 && (
              <div className="sm:col-span-2">
                <label htmlFor="adm-public-governed-term" className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr
                    ? 'اختيار فصل دراسي معتمد من التقويم الأكاديمي'
                    : 'Select Governed Academic Term from Calendar'}
                </label>
                <select
                  id="adm-public-governed-term"
                  value={
                    governedTerms.find((tm) => tm.labelAr === publicAdmissionsConfig.intakeTermAr)
                      ?.id || ''
                  }
                  onChange={(e) => {
                    const picked = governedTerms.find((tm) => tm.id === e.target.value);
                    if (picked) {
                      setPublicAdmissionsConfig((c) => ({
                        ...c,
                        intakeTermAr: picked.labelAr,
                        intakeTermEn: picked.labelEn,
                      }));
                    }
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="">
                    {isAr ? '— اختر فصلاً معتمداً أو أدخل يدوياً —' : '— Select governed term or enter manually —'}
                  </option>
                  {governedTerms
                    .filter((tm) => tm.status !== 'CLOSED' && tm.status !== 'ARCHIVED')
                    .map((tm) => {
                      const admWin = tm.windows.find((w) => w.windowType === 'ADMISSIONS');
                      return (
                        <option key={tm.id} value={tm.id}>
                          {isAr ? tm.labelAr : tm.labelEn} ({tm.code}) ·{' '}
                          {admWin?.isOpen
                            ? isAr
                              ? `القبول مفتوح حتى ${admWin.endDate}`
                              : `Admissions open until ${admWin.endDate}`
                            : isAr
                              ? 'نافذة القبول مغلقة'
                              : 'Admissions window closed'}
                        </option>
                      );
                    })}
                </select>
              </div>
            )}
            <div>
              <label htmlFor="adm-public-term-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'فصل القبول (عربي)' : 'Intake Term (Arabic)'}
              </label>
              <input
                id="adm-public-term-ar"
                type="text"
                value={publicAdmissionsConfig.intakeTermAr}
                onChange={(e) =>
                  setPublicAdmissionsConfig((c) => ({ ...c, intakeTermAr: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="adm-public-term-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'فصل القبول (إنجليزي)' : 'Intake Term (English)'}
              </label>
              <input
                id="adm-public-term-en"
                type="text"
                dir="ltr"
                value={publicAdmissionsConfig.intakeTermEn}
                onChange={(e) =>
                  setPublicAdmissionsConfig((c) => ({ ...c, intakeTermEn: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="adm-public-notice-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'إشعار الإغلاق للجمهور (عربي)' : 'Closed Notice (Arabic)'}
              </label>
              <input
                id="adm-public-notice-ar"
                type="text"
                value={publicAdmissionsConfig.closedNoticeAr}
                onChange={(e) =>
                  setPublicAdmissionsConfig((c) => ({ ...c, closedNoticeAr: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label htmlFor="adm-public-notice-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                {isAr ? 'إشعار الإغلاق للجمهور (إنجليزي)' : 'Closed Notice (English)'}
              </label>
              <input
                id="adm-public-notice-en"
                type="text"
                dir="ltr"
                value={publicAdmissionsConfig.closedNoticeEn}
                onChange={(e) =>
                  setPublicAdmissionsConfig((c) => ({ ...c, closedNoticeEn: e.target.value }))
                }
                className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingPublicSettings(false)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={savingPublicAdmissions}
                onClick={() => handleSavePublicAdmissions()}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isAr ? 'حفظ الإعدادات' : 'Save Settings'}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Admissions Funnel KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            {isAr ? 'إجمالي الطلبات' : 'Total Applications'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {applicationStats.total}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            {isAr ? 'بانتظار الفرز' : 'Pending Screening'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-amber-800">
            {applicationStats.pending}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            {isAr ? 'مقابلات مجدولة' : 'Interviews'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-sky-800">
            {applicationStats.interviews}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">
            {isAr ? 'مقبول ومسكّن' : 'Admitted & Enrolled'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-800">
            {applicationStats.admitted}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-4 col-span-2 md:col-span-1">
          <div className="text-xs text-slate-500">
            {isAr ? 'مؤشر استدراكي (م.14)' : 'Remedial Flagged'}
          </div>
          <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-amber-900">
            {applicationStats.remedial}
          </div>
        </div>
      </div>

      {/* Mode Switcher, Breakdown Toggle, CSV Export & Public Portal Launch */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200">
          <button
            type="button"
            onClick={() => setAdmissionsMode('portalQueue')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              admissionsMode === 'portalQueue'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="w-3.5 h-3.5" />
            <span>
              {isAr
                ? `طلبات القبول الواردة (${applications.length})`
                : `Online Portal Queue (${applications.length})`}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setAdmissionsMode('directAdmit')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
              admissionsMode === 'directAdmit'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>{isAr ? 'التسجيل المباشر السريع' : 'Direct Registrar Admission'}</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {admissionsMode === 'portalQueue' && programBreakdown.length > 0 && (
            <button
              type="button"
              onClick={() => setShowProgramBreakdown((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <span>{isAr ? 'توزيع البرامج' : 'Program Breakdown'}</span>
            </button>
          )}
          {admissionsMode === 'portalQueue' && filteredApplications.length > 0 && (
            <button
              type="button"
              onClick={handleExportApplicationsCsv}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowPublicPortal(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-white px-3.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 whitespace-nowrap shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>
              {isAr ? 'معاينة بوابة القبول العامة' : 'Open Public Admissions Portal'}
            </span>
          </button>
        </div>
      </div>

      {/* Collapsible Program Demand Breakdown */}
      {showProgramBreakdown && admissionsMode === 'portalQueue' && programBreakdown.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-2.5 bg-slate-50 text-xs font-semibold text-slate-900">
            {isAr
              ? 'إحصائيات الطلبات حسب البرنامج الأكاديمي'
              : 'Admission Intake Distribution by Academic Program'}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-slate-600">
                  <th scope="col" className="py-2 px-4 text-start">{isAr ? 'البرنامج' : 'Program'}</th>
                  <th scope="col" className="py-2 px-4 text-start">{isAr ? 'الدرجة' : 'Track'}</th>
                  <th scope="col" className="py-2 px-4 text-end">{isAr ? 'المتقدمون' : 'Applicants'}</th>
                  <th scope="col" className="py-2 px-4 text-end">{isAr ? 'متوسط المعدل' : 'Avg GPA'}</th>
                  <th scope="col" className="py-2 px-4 text-end">{isAr ? 'استدراكي' : 'Remedial'}</th>
                  <th scope="col" className="py-2 px-4 text-end">{isAr ? 'مسكّن' : 'Enrolled'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {programBreakdown.map((row) => (
                  <tr key={row.programId} className="hover:bg-slate-50/60">
                    <td className="py-2 px-4 font-medium text-slate-900">
                      <span className="font-mono text-emerald-800 me-1.5">{row.code}</span>
                      <span>{isAr ? row.nameAr : row.nameEn}</span>
                    </td>
                    <td className="py-2 px-4 text-slate-600">
                      {isAr
                        ? DEGREE_TRACK_LABELS[row.degreeTrack]?.ar
                        : DEGREE_TRACK_LABELS[row.degreeTrack]?.en}
                    </td>
                    <td className="py-2 px-4 text-end font-mono tabular-nums font-semibold">
                      {row.total}
                    </td>
                    <td className="py-2 px-4 text-end font-mono tabular-nums">
                      {(row.gpaSum / Math.max(1, row.total)).toFixed(1)}%
                    </td>
                    <td className="py-2 px-4 text-end font-mono tabular-nums text-amber-800">
                      {row.remedial}
                    </td>
                    <td className="py-2 px-4 text-end font-mono tabular-nums text-emerald-800">
                      {row.admitted}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-MODE A: Online Admissions Queue */}
      {admissionsMode === 'portalQueue' && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900">
                {isAr
                  ? `طلبات الالتحاق المقدمة عبر بوابة القبول (${filteredApplications.length})`
                  : `Submitted Online Admission Applications (${filteredApplications.length})`}
              </div>
              {hasQueueFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setAppSearch('');
                    setAppStatusFilter('ALL');
                    setAppTrackFilter('ALL');
                    setAppEligibilityFilter('ALL');
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isAr ? 'إعادة ضبط' : 'Reset'}</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              <div className="relative">
                <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none" />
                <input
                  type="text"
                  value={appSearch}
                  onChange={(e) => setAppSearch(e.target.value)}
                  aria-label={isAr ? 'بحث برقم المتابعة أو الاسم أو الجامعة' : 'Search tracking code, name, or university'}
                  placeholder={
                    isAr ? 'بحث برقم المتابعة أو الاسم أو الجامعة...' : 'Search code, name, university...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs placeholder:text-slate-500"
                />
                {appSearch && (
                  <button
                    type="button"
                    onClick={() => setAppSearch('')}
                    aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                    className="absolute top-1/2 -translate-y-1/2 end-2 text-slate-500 hover:text-slate-800"
                  >
                    <X aria-hidden="true" className="w-3 h-3" />
                  </button>
                )}
              </div>
              <select
                value={appStatusFilter}
                onChange={(e) =>
                  setAppStatusFilter(e.target.value as 'ALL' | AdmissionApplicationStatus)
                }
                aria-label={isAr ? 'تصفية حسب حالة الطلب' : 'Filter by application status'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
              >
                <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
                <option value="SUBMITTED">{isAr ? 'مقدم جديد' : 'Submitted'}</option>
                <option value="DEPT_SCREENING">{isAr ? 'مراجعة القسم' : 'Dept Screening'}</option>
                <option value="INTERVIEW_SCHEDULED">{isAr ? 'مقابلة مجدولة' : 'Interview'}</option>
                <option value="WAITLISTED">{isAr ? 'انتظار' : 'Waitlisted'}</option>
                <option value="ADMITTED">{isAr ? 'مقبول ومسكّن' : 'Admitted'}</option>
                <option value="REJECTED">{isAr ? 'مرفوض' : 'Rejected'}</option>
                <option value="WITHDRAWN">{isAr ? 'مسحوب' : 'Withdrawn'}</option>
              </select>
              <select
                value={appTrackFilter}
                onChange={(e) => setAppTrackFilter(e.target.value as 'ALL' | DegreeTrack)}
                aria-label={isAr ? 'تصفية حسب الدرجة العلمية' : 'Filter by degree track'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
              >
                <option value="ALL">{isAr ? 'كل الدرجات العلمية' : 'All Degree Tracks'}</option>
                <option value={DegreeTrack.HIGH_DIPLOMA_MASTERS}>
                  {isAr ? 'الماجستير' : "Master's Track"}
                </option>
                <option value={DegreeTrack.DOCTORATE}>{isAr ? 'الدكتوراه' : 'Doctorate Track'}</option>
              </select>
              <select
                value={appEligibilityFilter}
                onChange={(e) =>
                  setAppEligibilityFilter(e.target.value as 'ALL' | 'DIRECT' | 'REMEDIAL')
                }
                aria-label={isAr ? 'تصفية حسب مسار الأهلية' : 'Filter by eligibility mode'}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
              >
                <option value="ALL">{isAr ? 'كل مسارات الأهلية' : 'All Eligibility Modes'}</option>
                <option value="DIRECT">{isAr ? 'قبول مباشر مستوفٍ' : 'Direct Threshold Met'}</option>
                <option value="REMEDIAL">{isAr ? 'مرشح لمقررات استدراكية' : 'Remedial Flagged'}</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'رقم المتابعة' : 'Tracking'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المتقدم' : 'Applicant'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'البرنامج المطلوب' : 'Program'}</th>
                  <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'المعدل السابق' : 'Prior GPA'}</th>
                  <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'المستندات' : 'Docs'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {loading && applications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-600">
                      {isAr ? 'جاري تحميل سجل طلبات القبول...' : 'Loading admission applications...'}
                    </td>
                  </tr>
                ) : filteredApplications.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-8 text-center text-slate-500">
                      {isAr
                        ? 'لا توجد طلبات التحاق مطابقة لمعايير التصفية الحالية.'
                        : 'No admission applications match the current filters.'}
                    </td>
                  </tr>
                ) : (
                  filteredApplications.map((app) => {
                    const statusInfo = ADMISSION_STATUS_LABELS[app.status];
                    return (
                      <tr key={app.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900">
                          <div>{app.trackingCode}</div>
                          <div className="text-[11px] font-normal text-slate-600">
                            {app.targetTerm}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">
                            {isAr ? app.fullNameAr : app.fullNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-500">
                            {app.nationalId} · {app.priorUniversity}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="text-slate-900">
                            {isAr ? app.programNameAr : app.programNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? app.departmentNameAr : app.departmentNameEn}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-end font-mono tabular-nums">
                          <div className="font-semibold text-slate-900">
                            {app.priorGpa.toFixed(1)}%
                          </div>
                          {app.remedialRequired && (
                            <div className="text-[11px] text-amber-800">
                              {isAr ? 'استدراكي' : 'Remedial'}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-end font-mono tabular-nums text-[11px]">
                          <div className="font-semibold text-slate-900">
                            {app.verifiedDocuments.length} / {app.documentsChecklist.length}
                          </div>
                          <div className="text-slate-600">
                            {isAr ? 'مدقق / معلن' : 'ver. / decl.'}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">
                          <div className={`font-medium ${statusInfo?.textClass || 'text-slate-800'}`}>
                            {isAr ? statusInfo?.ar : statusInfo?.en}
                          </div>
                          {app.interviewDate && (
                            <div className="text-[11px] font-mono text-sky-800 flex items-center gap-1 mt-0.5">
                              <Calendar className="w-3 h-3" />
                              <span>{app.interviewDate}</span>
                            </div>
                          )}
                          {app.convertedRegistrationNo && (
                            <div className="text-[11px] font-mono text-emerald-800 mt-0.5">
                              {app.convertedRegistrationNo}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <button
                            type="button"
                            onClick={() => openApplicationReview(app)}
                            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap shrink-0"
                          >
                            <FileCheck2 className="w-3 h-3" />
                            <span>
                              {app.status === 'ADMITTED' || app.status === 'WITHDRAWN'
                                ? isAr
                                  ? 'عرض الملف'
                                  : 'View Dossier'
                                : isAr
                                  ? 'مراجعة والبت'
                                  : 'Review & Decide'}
                            </span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-MODE B: Direct Registrar Admission Form */}
      {admissionsMode === 'directAdmit' && (
        <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
              <UserPlus className="w-4 h-4 text-emerald-800 shrink-0" />
              <span>
                {isAr
                  ? 'استمارة قبول وتسكين طالب دراسات عليا جديد'
                  : 'New Graduate Student Admission & Enrollment Form'}
              </span>
            </h3>
            <span className="text-[11px] font-mono text-slate-500">
              Decree 501 · Direct Intake
            </span>
          </div>

          <PermissionGate
            allowedRoles={[
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.HEAD_OF_DEPARTMENT,
              RoleCode.GRAD_REGISTRAR,
            ]}
            requiredPermission="STUDENT_ADMIT"
            fallback={
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900 flex items-start gap-2.5">
                <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <div>
                  {isAr
                    ? 'صلاحية قبول طلبة الدراسات العليا محصورة في المسجل، منسق القسم، عميد الكلية، ومدير الدراسات العليا (وفق النطاق الإداري).'
                    : 'Graduate student admission is restricted to Graduate Registrar, Dept Coordinator, College Dean, and Graduate Studies Director within their assigned scope.'}
                </div>
              </div>
            }
          >
            <form onSubmit={handleAdmitStudent} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'البرنامج الأكاديمي (الماجستير / الدكتوراه)' : 'Academic Program'}
                  </label>
                  <SearchableSelect
                    value={admitForm.programId}
                    onChange={(val) => setAdmitForm((f) => ({ ...f, programId: val }))}
                    options={programOptions}
                    showGroupFilters
                    searchPlaceholder={isAr ? 'ابحث باسم البرنامج أو الكلية...' : 'Search program...'}
                    ariaLabel={isAr ? 'البرنامج الأكاديمي (الماجستير / الدكتوراه)' : 'Academic Program'}
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'حالة القبول الابتدائية' : 'Initial Admission State'}
                  </label>
                  <SearchableSelect
                    value={admitForm.initialState}
                    onChange={(val) =>
                      setAdmitForm((f) => ({
                        ...f,
                        initialState: val as StudentLifecycleState,
                      }))
                    }
                    options={initialStateOptions}
                    searchPlaceholder={isAr ? 'اختر الحالة...' : 'Select state...'}
                    ariaLabel={isAr ? 'حالة القبول الابتدائية' : 'Initial Admission State'}
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-term" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الفصل الدراسي للالتحاق' : 'Enrolled Term'}
                  </label>
                  <input
                    id="adm-direct-term"
                    type="text"
                    required
                    value={admitForm.enrolledTerm}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, enrolledTerm: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="adm-direct-name-ar" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'اسم الطالب بالعربية' : 'Full Name (Arabic)'}
                  </label>
                  <input
                    id="adm-direct-name-ar"
                    type="text"
                    required
                    value={admitForm.fullNameAr}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, fullNameAr: e.target.value }))}
                    placeholder={isAr ? 'خالد محمد الترهوني' : 'Arabic full name'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-name-en" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'اسم الطالب بالإنجليزية' : 'Full Name (English)'}
                  </label>
                  <input
                    id="adm-direct-name-en"
                    type="text"
                    required
                    dir="ltr"
                    value={admitForm.fullNameEn}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, fullNameEn: e.target.value }))}
                    placeholder="Khaled Mohammed Al-Tarhouni"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-nid" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الرقم الوطني' : 'National ID'}
                  </label>
                  <input
                    id="adm-direct-nid"
                    type="text"
                    required
                    dir="ltr"
                    value={admitForm.nationalId}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, nationalId: e.target.value }))}
                    placeholder={isAr ? 'الرقم الوطني (12 خانة)' : '12-digit National ID'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-email" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'البريد الإلكتروني الجامعي' : 'University Email'}
                  </label>
                  <input
                    id="adm-direct-email"
                    type="email"
                    required
                    dir="ltr"
                    value={admitForm.email}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, email: e.target.value }))}
                    placeholder="student@alrifaq.edu.ly"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label htmlFor="adm-direct-phone" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم الهاتف / واتساب' : 'Phone / WhatsApp (E.164)'}
                  </label>
                  <input
                    id="adm-direct-phone"
                    type="tel"
                    dir="ltr"
                    value={admitForm.phoneNumber}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, phoneNumber: e.target.value }))}
                    placeholder="+2189XXXXXXXX"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-regno" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr
                      ? 'رقم القيد (اختياري — يُولّد تلقائياً)'
                      : 'Reg. No. (Optional auto-generated)'}
                  </label>
                  <input
                    id="adm-direct-regno"
                    type="text"
                    dir="ltr"
                    value={admitForm.registrationNo}
                    onChange={(e) =>
                      setAdmitForm((f) => ({ ...f, registrationNo: e.target.value }))
                    }
                    placeholder={isAr ? 'تلقائي عند الترك فارغاً' : 'Auto if blank'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-decree" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم قرار القبول' : 'Admission Decree Ref'}
                  </label>
                  <input
                    id="adm-direct-decree"
                    type="text"
                    required
                    value={admitForm.decreeRef}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, decreeRef: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="adm-direct-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr
                      ? 'رمز دخول خاص للطالب (اختياري، 6+ أحرف)'
                      : 'Custom Student Passcode (Optional, 6+ chars)'}
                  </label>
                  <input
                    id="adm-direct-passcode"
                    type="password"
                    dir="ltr"
                    minLength={6}
                    value={admitForm.passcode}
                    onChange={(e) => setAdmitForm((f) => ({ ...f, passcode: e.target.value }))}
                    placeholder="••••••"
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={admitting || !admitForm.programId}
                  className="btn-brand inline-flex items-center gap-2 px-5 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>
                    {admitting
                      ? isAr
                        ? 'جاري تسجيل الطالب...'
                        : 'Admitting...'
                      : isAr
                        ? 'اعتماد قبول وتسكين الطالب'
                        : 'Admit & Enroll Graduate Student'}
                  </span>
                </button>
              </div>
            </form>
          </PermissionGate>
        </div>
      )}
    </div>
  );
};
