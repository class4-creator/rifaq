import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Edit3,
  FileCheck2,
  GraduationCap,
  Languages,
  Loader2,
  MapPin,
  Printer,
  Save,
  Search,
  Send,
  ShieldAlert,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS } from '../../i18n/translations';
import {
  AdmissionApplicationRecord,
  AdmissionApplicationStatus,
  DegreeTrack,
  PublicProgramInfo,
} from '../../types/sis';
import { hexToSoftRgba } from '../../utils/branding';
import { BrandMark } from '../ui/BrandMark';

type PortalSection = 'programs' | 'apply' | 'track';

interface PublicAdmissionsPortalProps {
  onBackToLogin: () => void;
  staffPreview?: boolean;
  initialSection?: PortalSection;
}

const APPLICATION_DOCUMENTS: Array<{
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
    en: 'Employer No-Objection / Release Letter (if employed)',
    required: false,
  },
  {
    key: 'PHOTO',
    ar: 'صور شخصية حديثة ومطابقة',
    en: 'Recent Official Passport Photographs',
    required: false,
  },
];

const STATUS_META: Record<
  AdmissionApplicationStatus,
  { ar: string; en: string; textClass: string }
> = {
  SUBMITTED: {
    ar: 'مقدم — بانتظار الفرز الأولي',
    en: 'Submitted — Pending Initial Screening',
    textClass: 'text-slate-800',
  },
  DEPT_SCREENING: {
    ar: 'قيد المراجعة بمجلس القسم العلمي',
    en: 'Under Department Screening',
    textClass: 'text-amber-800',
  },
  INTERVIEW_SCHEDULED: {
    ar: 'تم تحديد موعد المقابلة العلمية',
    en: 'Academic Interview Scheduled',
    textClass: 'text-sky-800',
  },
  WAITLISTED: {
    ar: 'مدرج في قائمة الانتظار',
    en: 'Waitlisted',
    textClass: 'text-amber-800',
  },
  ADMITTED: {
    ar: 'مقبول ومسكّن بالسجل الجامعي',
    en: 'Admitted & Enrolled in Registry',
    textClass: 'text-emerald-800',
  },
  REJECTED: {
    ar: 'معتذر عنه / غير مستوفٍ للشروط',
    en: 'Declined / Not Admitted',
    textClass: 'text-red-700',
  },
  WITHDRAWN: {
    ar: 'مسحوب من المتقدم',
    en: 'Withdrawn by Applicant',
    textClass: 'text-slate-500',
  },
};

export const PublicAdmissionsPortal: React.FC<PublicAdmissionsPortalProps> = ({
  onBackToLogin,
  staffPreview = false,
  initialSection,
}) => {
  const { locale, setLocale, visualIdentity, publicData, token } = useAuth();
  const isAr = locale === 'ar-LY';
  const BackArrow = isAr ? ArrowRight : ArrowLeft;
  const publicAdmissionsConfig = publicData?.publicAdmissions;
  const isPublicEnabled = Boolean(publicAdmissionsConfig?.enabled);
  const portalAccessible = isPublicEnabled || staffPreview;

  const [section, setSection] = useState<PortalSection>(() => {
    if (initialSection) return initialSection;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.has('track')) return 'track';
      if (params.has('apply')) return 'apply';
    }
    return 'programs';
  });
  const [programs, setPrograms] = useState<PublicProgramInfo[]>([]);
  const [admissionTerms, setAdmissionTerms] = useState<
    Array<{
      id: string;
      code: string;
      labelAr: string;
      labelEn: string;
      admissionsStart: string;
      admissionsEnd: string;
    }>
  >([]);
  const [intakeTerm, setIntakeTerm] = useState(
    publicAdmissionsConfig?.intakeTermAr || publicData?.activeTerm?.labelAr || ''
  );
  const [intakeTermEn, setIntakeTermEn] = useState(
    publicAdmissionsConfig?.intakeTermEn || publicData?.activeTerm?.labelEn || ''
  );
  const [loadingPrograms, setLoadingPrograms] = useState(true);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Program filters
  const [trackFilter, setTrackFilter] = useState<'ALL' | DegreeTrack>('ALL');
  const [collegeFilter, setCollegeFilter] = useState<string>('ALL');

  // Application form state
  const [form, setForm] = useState({
    programId: '',
    fullNameAr: '',
    fullNameEn: '',
    nationalId: '',
    email: '',
    phoneNumber: '',
    gender: 'M' as 'M' | 'F',
    city: '',
    priorDegreeTitle: '',
    priorUniversity: '',
    priorGraduationYear: new Date().getFullYear(),
    priorGpa: '',
    targetTerm: publicAdmissionsConfig?.intakeTermAr || publicData?.activeTerm?.labelAr || '',
    studyMode: 'FULL_TIME' as 'FULL_TIME' | 'PART_TIME',
    researchInterest: '',
    passcode: '',
    documentsChecklist: ['NATIONAL_ID', 'GRAD_CERT', 'TRANSCRIPT'] as string[],
  });
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [submittedReceipt, setSubmittedReceipt] = useState<AdmissionApplicationRecord | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);

  // Application tracker state
  const [trackCode, setTrackCode] = useState('');
  const [trackNid, setTrackNid] = useState('');
  const [trackingBusy, setTrackingBusy] = useState(false);
  const [trackError, setTrackError] = useState('');
  const [trackedApp, setTrackedApp] = useState<AdmissionApplicationRecord | null>(null);
  const [editingTracked, setEditingTracked] = useState(false);
  const [editTrackForm, setEditTrackForm] = useState({
    email: '',
    phoneNumber: '',
    city: '',
    researchInterest: '',
    documentsChecklist: [] as string[],
    passcode: '',
  });
  const [withdrawConfirmOpen, setWithdrawConfirmOpen] = useState(false);
  const [withdrawPasscode, setWithdrawPasscode] = useState('');
  const [trackActionBusy, setTrackActionBusy] = useState(false);
  const [trackActionMsg, setTrackActionMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const loadPrograms = useCallback(async () => {
    if (!portalAccessible) {
      setPrograms([]);
      setLoadingPrograms(false);
      return;
    }
    setLoadingPrograms(true);
    try {
      const headers: HeadersInit =
        staffPreview && token ? { Authorization: `Bearer ${token}` } : {};
      const res = await fetch('/api/v1/public/admissions/programs', { headers });
      if (res.ok) {
        const data = (await res.json()) as {
          intakeTerm: string;
          intakeTermEn: string;
          admissionTerms?: Array<{
            id: string;
            code: string;
            labelAr: string;
            labelEn: string;
            admissionsStart: string;
            admissionsEnd: string;
          }>;
          programs: PublicProgramInfo[];
        };
        setPrograms(data.programs);
        setAdmissionTerms(data.admissionTerms ?? []);
        setIntakeTerm(data.intakeTerm);
        setIntakeTermEn(data.intakeTermEn);
        const defaultTerm =
          data.admissionTerms?.find((t) => t.labelAr === data.intakeTerm)?.labelAr ||
          data.admissionTerms?.[0]?.labelAr ||
          data.intakeTerm;
        setForm((prev) => ({
          ...prev,
          targetTerm: defaultTerm || prev.targetTerm,
          programId: prev.programId || data.programs[0]?.id || '',
        }));
      }
    } finally {
      setLoadingPrograms(false);
    }
  }, [portalAccessible, staffPreview, token]);

  useEffect(() => {
    loadPrograms();
  }, [loadPrograms]);

  const collegesList = useMemo(() => {
    const map = new Map<string, { id: string; nameAr: string; nameEn: string }>();
    for (const p of programs) {
      if (!map.has(p.collegeId)) {
        map.set(p.collegeId, {
          id: p.collegeId,
          nameAr: p.collegeNameAr,
          nameEn: p.collegeNameEn,
        });
      }
    }
    return Array.from(map.values());
  }, [programs]);

  const filteredPrograms = useMemo(() => {
    return programs.filter((p) => {
      if (trackFilter !== 'ALL' && p.degreeTrack !== trackFilter) return false;
      if (collegeFilter !== 'ALL' && p.collegeId !== collegeFilter) return false;
      return true;
    });
  }, [collegeFilter, programs, trackFilter]);

  const selectedProgram = useMemo(
    () => programs.find((p) => p.id === form.programId) || programs[0] || null,
    [form.programId, programs]
  );

  // Live Decree 501 eligibility preview for application form
  const eligibilityPreview = useMemo(() => {
    const gpaNum = Number(form.priorGpa);
    const isPhd = selectedProgram?.degreeTrack === DegreeTrack.DOCTORATE;
    const minDirect = isPhd ? 75 : 65;
    if (!Number.isFinite(gpaNum) || gpaNum <= 0) {
      return {
        status: 'pending' as const,
        minDirect,
        textAr: 'أدخل المعدل التراكمي للمؤهل السابق لعرض التقييم اللائحي.',
        textEn: 'Enter prior GPA / percentage to preview Decree 501 eligibility.',
      };
    }
    if (gpaNum < 50 || gpaNum > 100) {
      return {
        status: 'invalid' as const,
        minDirect,
        textAr: 'يجب أن يكون المعدل بين 50% و 100%.',
        textEn: 'GPA must be between 50% and 100%.',
      };
    }
    if (gpaNum >= minDirect) {
      return {
        status: 'eligible' as const,
        minDirect,
        textAr: isPhd
          ? `مستوفٍ لشرط القبول المباشر للدكتوراه (≥ ${minDirect}% وفق القرار 501).`
          : `مستوفٍ لشرط القبول المباشر للماجستير (≥ ${minDirect}% وفق القرار 501).`,
        textEn: isPhd
          ? `Meets direct Doctorate admission threshold (≥ ${minDirect}% under Decree 501).`
          : `Meets direct Master's admission threshold (≥ ${minDirect}% under Decree 501).`,
      };
    }
    return {
      status: 'remedial' as const,
      minDirect,
      textAr: `المعدل (${gpaNum.toFixed(1)}%) أقل من الحد المعياري (${minDirect}%) — يُدرج كقبول مشروط بمقررات استدراكية بعد موافقة القسم.`,
      textEn: `Prior GPA (${gpaNum.toFixed(1)}%) is below standard (${minDirect}%) — flagged for conditional remedial review by department.`,
    };
  }, [form.priorGpa, selectedProgram?.degreeTrack]);

  const handleToggleDocument = (key: string) => {
    setForm((prev) => {
      const exists = prev.documentsChecklist.includes(key);
      return {
        ...prev,
        documentsChecklist: exists
          ? prev.documentsChecklist.filter((k) => k !== key)
          : [...prev.documentsChecklist, key],
      };
    });
  };

  const handleSelectProgramToApply = (programId: string) => {
    setForm((prev) => ({ ...prev, programId }));
    setSubmittedReceipt(null);
    setSubmitError('');
    setSection('apply');
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError('');
    setSubmitting(true);
    try {
      const res = await fetch('/api/v1/public/admissions/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          priorGraduationYear: Number(form.priorGraduationYear),
          priorGpa: Number(form.priorGpa),
          passcode: form.passcode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setSubmitError(
          (isAr ? data.messageAr : data.messageEn) ||
            data.error ||
            (isAr ? 'تعذر إرسال طلب الالتحاق.' : 'Unable to submit application.')
        );
        return;
      }
      const createdApp = data.application as AdmissionApplicationRecord;
      setSubmittedReceipt(createdApp);
      setTrackCode(createdApp.trackingCode);
      setTrackNid(createdApp.nationalId);
    } catch {
      setSubmitError(
        isAr ? 'تعذر الاتصال بالخادم لإرسال الطلب.' : 'Network error submitting application.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const syncEditTrackForm = (app: AdmissionApplicationRecord) => {
    setEditTrackForm({
      email: app.email,
      phoneNumber: app.phoneNumber,
      city: app.city,
      researchInterest: app.researchInterest || '',
      documentsChecklist: [...app.documentsChecklist],
      passcode: '',
    });
  };

  const runTrackLookup = async (codeToUse: string, nidToUse: string) => {
    setTrackError('');
    setTrackActionMsg(null);
    setEditingTracked(false);
    setWithdrawConfirmOpen(false);
    setTrackedApp(null);
    setTrackingBusy(true);
    try {
      const res = await fetch('/api/v1/public/admissions/track', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackingCode: codeToUse.trim(),
          nationalId: nidToUse.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTrackError(
          (isAr ? data.messageAr : data.messageEn) ||
            (isAr ? 'لم يتم العثور على الطلب.' : 'Application not found.')
        );
        return;
      }
      const loaded = data.application as AdmissionApplicationRecord;
      setTrackedApp(loaded);
      syncEditTrackForm(loaded);
    } catch {
      setTrackError(
        isAr ? 'تعذر الاتصال بخدمة متابعة الطلبات.' : 'Failed to reach application tracker.'
      );
    } finally {
      setTrackingBusy(false);
    }
  };

  const handleTrackSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runTrackLookup(trackCode, trackNid);
  };

  const handleUpdateTrackedApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackedApp) return;
    setTrackActionBusy(true);
    setTrackActionMsg(null);
    try {
      const res = await fetch('/api/v1/public/admissions/track/update', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackingCode: trackedApp.trackingCode,
          nationalId: trackedApp.nationalId,
          ...editTrackForm,
          passcode: editTrackForm.passcode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTrackActionMsg({
          type: 'err',
          text:
            (isAr ? data.messageAr : data.messageEn) ||
            (isAr ? 'تعذر حفظ تعديلات الطلب.' : 'Unable to save dossier updates.'),
        });
        return;
      }
      const updated = data.application as AdmissionApplicationRecord;
      setTrackedApp(updated);
      syncEditTrackForm(updated);
      setEditingTracked(false);
      setTrackActionMsg({
        type: 'ok',
        text: isAr
          ? 'تم تحديث بيانات التواصل والمستندات في ملف طلبك بنجاح.'
          : 'Your contact details and document readiness checklist were updated.',
      });
    } finally {
      setTrackActionBusy(false);
    }
  };

  const handleWithdrawTrackedApp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackedApp) return;
    setTrackActionBusy(true);
    setTrackActionMsg(null);
    try {
      const res = await fetch('/api/v1/public/admissions/track/withdraw', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          trackingCode: trackedApp.trackingCode,
          nationalId: trackedApp.nationalId,
          passcode: withdrawPasscode.trim() || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setTrackActionMsg({
          type: 'err',
          text:
            (isAr ? data.messageAr : data.messageEn) ||
            (isAr ? 'تعذر سحب الطلب.' : 'Unable to withdraw application.'),
        });
        return;
      }
      const updated = data.application as AdmissionApplicationRecord;
      setTrackedApp(updated);
      setWithdrawConfirmOpen(false);
      setWithdrawPasscode('');
      setTrackActionMsg({
        type: 'ok',
        text: isAr
          ? 'تم سحب طلب الالتحاق بناءً على رغبتك.'
          : 'Your admission application has been withdrawn.',
      });
    } finally {
      setTrackActionBusy(false);
    }
  };

  const copyTrackingCode = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(true);
      setTimeout(() => setCopiedCode(false), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const trackerStepIndex = (status: AdmissionApplicationStatus): number => {
    switch (status) {
      case 'SUBMITTED':
        return 1;
      case 'DEPT_SCREENING':
      case 'WAITLISTED':
        return 2;
      case 'INTERVIEW_SCHEDULED':
        return 3;
      case 'ADMITTED':
      case 'REJECTED':
      case 'WITHDRAWN':
        return 4;
      default:
        return 1;
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <a href="#admissions-main-content" className="skip-to-content no-print">
        {isAr ? 'تخطي إلى المحتوى الرئيسي' : 'Skip to main content'}
      </a>
      {/* Top Bar Contract: Zone 1 Brand Wordmark — Zone 2 Concise Nav Links — Zone 3 Single Primary CTA */}
      <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <div className="flex items-center gap-2.5 min-w-0 shrink-0">
            <BrandMark identity={visualIdentity} size={32} />
            <span className="text-sm font-bold text-slate-900 whitespace-nowrap shrink-0">
              {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
            </span>
          </div>

          {/* Zone 2: Concise Single-Line Section Links */}
          <nav
            aria-label={isAr ? 'أقسام بوابة القبول' : 'Admissions portal sections'}
            className="hidden md:flex items-center gap-6 text-xs font-medium"
          >
            {(
              [
                {
                  id: 'programs',
                  ar: 'البرامج المتاحة والشروط',
                  en: 'Programs & Criteria',
                },
                {
                  id: 'apply',
                  ar: 'تقديم طلب التحاق',
                  en: 'Submit Application',
                },
                {
                  id: 'track',
                  ar: 'متابعة حالة الطلب',
                  en: 'Track Application',
                },
              ] as const
            ).map((item) => {
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => setSection(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-emerald-800 text-emerald-900 font-semibold'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {isAr ? item.ar : item.en}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Back to Sign In CTA */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setLocale(isAr ? 'en-US' : 'ar-LY')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Languages className="w-3.5 h-3.5" />
              <span>{isAr ? 'English' : 'العربية'}</span>
            </button>
            <button
              type="button"
              onClick={onBackToLogin}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
            >
              <BackArrow className="w-3.5 h-3.5" />
              <span>{isAr ? 'بوابة الدخول' : 'Portal Sign In'}</span>
            </button>
          </div>
        </div>

        {/* Mobile Sub-Navigation */}
        <div className="md:hidden border-t border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto bg-slate-50">
          {(
            [
              { id: 'programs', ar: 'البرامج المتاحة', en: 'Programs' },
              { id: 'apply', ar: 'تقديم طلب', en: 'Apply' },
              { id: 'track', ar: 'متابعة الطلب', en: 'Track Status' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setSection(item.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 ${
                section === item.id
                  ? 'bg-emerald-800 text-white'
                  : 'bg-white border border-slate-200 text-slate-700'
              }`}
            >
              {isAr ? item.ar : item.en}
            </button>
          ))}
        </div>
      </header>

      {/* Hero Banner */}
      <section
        className="no-print relative overflow-hidden text-white border-b border-slate-200"
        style={{ backgroundColor: visualIdentity.accentColor }}
      >
        {!heroImgFailed && (
          <img
            src="/src/assets/images/alrifaq_courtyard_1795338930552.jpg"
            alt={
              isAr
                ? `${visualIdentity.institutionNameAr} — بوابة القبول للطلبة الجدد`
                : `${visualIdentity.institutionNameEn} — New Student Admissions Portal`
            }
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        )}
        <div
          className="absolute inset-0"
          style={{
            background: `linear-gradient(to top, ${hexToSoftRgba(visualIdentity.accentColor, 0.96)}, ${hexToSoftRgba(visualIdentity.accentColor, 0.84)}, rgba(2, 6, 23, 0.72))`,
          }}
          aria-hidden="true"
        />

        <div className="relative z-10 max-w-7xl mx-auto px-6 py-10 sm:py-12">
          <div className="grid lg:grid-cols-12 gap-8 items-end">
            <div className="lg:col-span-8 space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-emerald-100">
                <span>{isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}</span>
                <span aria-hidden="true">·</span>
                <span>{isAr ? intakeTerm : intakeTermEn}</span>
                <span aria-hidden="true">·</span>
                <span>{isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}</span>
              </div>
              <h1 className="text-2xl sm:text-4xl font-bold text-white leading-tight [text-wrap:balance]">
                {isAr
                  ? 'بوابة القبول الإلكتروني للطلبة الجدد — الماجستير والدكتوراه'
                  : 'Graduate Admissions Portal — Master’s & Doctorate Intake'}
              </h1>
              <p className="text-sm text-slate-200 leading-relaxed max-w-2xl">
                {isAr
                  ? 'قدّم طلب الالتحاق ببرامج الدراسات العليا المعتمدة، تحقّق فوراً من استيفاء شروط القرار رقم (501) لسنة 2010م، وتابع مسار المراجعة والمقابلة العلمية وإصدار رقم القيد إلكترونياً.'
                  : 'Submit your application to accredited graduate programs, check Decree No. 501 eligibility in real time, and track departmental screening, interviews, and registration number issuance.'}
              </p>
            </div>

            <div className="lg:col-span-4 flex flex-wrap lg:justify-end gap-3">
              <button
                type="button"
                onClick={() => setSection('apply')}
                className="inline-flex items-center gap-2 rounded-lg bg-white px-5 py-2.5 text-xs font-semibold text-slate-900 hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0"
              >
                <UserPlus className="w-4 h-4 text-emerald-800" />
                <span>{isAr ? 'ابدأ تقديم طلب جديد' : 'Start New Application'}</span>
              </button>
              <button
                type="button"
                onClick={() => setSection('track')}
                className="inline-flex items-center gap-2 rounded-lg border border-white/35 bg-white/10 px-4 py-2.5 text-xs font-medium text-white hover:bg-white/20 transition-colors whitespace-nowrap shrink-0"
              >
                <Search className="w-4 h-4" />
                <span>{isAr ? 'تتبع طلب سابق' : 'Track Existing'}</span>
              </button>
            </div>
          </div>

          {/* 4-column Admissions Summary Strip */}
          <div className="mt-8 pt-6 border-t border-white/20 grid grid-cols-2 sm:grid-cols-4 gap-6">
            <div>
              <div className="text-xs text-slate-100">
                {isAr ? 'البرامج المعتمدة المتاحة' : 'Accredited Programs'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-white">
                {programs.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-100">
                {isAr ? 'الكليات المشاركة' : 'Participating Colleges'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-white">
                {collegesList.length}
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-100">
                {isAr ? 'الحد الأدنى لنجاح المقرر' : 'Min Course Pass'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-emerald-200">
                65.0%
              </div>
            </div>
            <div>
              <div className="text-xs text-slate-100">
                {isAr ? 'معدل التخرج المطلوب' : 'Min Graduation GPA'}
              </div>
              <div className="mt-1 text-2xl font-semibold font-mono tabular-nums text-white">
                70.0%
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Main Content Viewport */}
      <main
        id="admissions-main-content"
        tabIndex={-1}
        className="flex-1 max-w-7xl w-full mx-auto px-6 py-8 space-y-8"
      >
        {staffPreview && !isPublicEnabled && (
          <div className="rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                {isAr
                  ? 'وضع المعاينة الإدارية: التقديم الإلكتروني مغلق حالياً للجمهور، ولا يظهر في بوابة الدخول إلا بعد تفعيله من مدير النظام أو المسجل العام.'
                  : 'Staff Preview Mode: Online admission application is currently closed to the public and remains hidden on the login portal until enabled by the System Administrator or General Registrar.'}
              </span>
            </div>
            <button
              type="button"
              onClick={onBackToLogin}
              className="rounded-md border border-amber-400 bg-white px-3 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              {isAr ? 'العودة للوحة الإدارة' : 'Return to Console'}
            </button>
          </div>
        )}

        {!portalAccessible && section !== 'track' && (
          <div className="rounded-lg border border-amber-300 bg-white p-8 text-center space-y-4">
            <ShieldAlert className="w-8 h-8 text-amber-700 mx-auto" />
            <h2 className="text-lg font-semibold text-slate-900">
              {isAr ? 'التقديم الإلكتروني للطلبة الجدد مغلق حالياً' : 'Online Admission Application Currently Closed'}
            </h2>
            <p className="text-xs text-slate-600 max-w-xl mx-auto leading-relaxed">
              {isAr
                ? publicAdmissionsConfig?.closedNoticeAr ||
                  'التقديم الإلكتروني للطلبة الجدد مغلق حالياً؛ يُتاح للجمهور فور تفعيله من قبل مدير النظام أو المسجل العام.'
                : publicAdmissionsConfig?.closedNoticeEn ||
                  'Online admission applications are currently closed. They become publicly available once enabled by the System Administrator or General Registrar.'}
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                type="button"
                onClick={onBackToLogin}
                className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800"
              >
                {isAr ? 'العودة لبوابة الدخول' : 'Return to Sign In'}
              </button>
              <button
                type="button"
                onClick={() => setSection('track')}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
              >
                {isAr ? 'متابعة طلب مقدم مسبقاً' : 'Track Previous Application'}
              </button>
            </div>
          </div>
        )}

        {/* SECTION 1: Programs & Statutory Requirements */}
        {portalAccessible && section === 'programs' && (
          <div className="space-y-8">
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">
                  {isAr
                    ? '01. برامج الدراسات العليا المتاحة وشروط القبول'
                    : '01. Available Graduate Programs & Admission Criteria'}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {isAr
                    ? 'اختر البرنامج المناسب لمؤهلك العلمي للاطلاع على الوحدات الدراسية والمدة القانونية والتقديم الفوري.'
                    : 'Review required credits, statutory study duration, and apply directly to any accredited program.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div
                  role="group"
                  aria-label={isAr ? 'تصفية حسب الدرجة العلمية' : 'Filter by degree track'}
                  className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg border border-slate-200"
                >
                  {(
                    [
                      { id: 'ALL', ar: 'الكل', en: 'All Tracks' },
                      { id: DegreeTrack.HIGH_DIPLOMA_MASTERS, ar: 'الماجستير', en: "Master's" },
                      { id: DegreeTrack.DOCTORATE, ar: 'الدكتوراه', en: 'Doctorate' },
                    ] as const
                  ).map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={trackFilter === tab.id}
                      onClick={() => setTrackFilter(tab.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        trackFilter === tab.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {isAr ? tab.ar : tab.en}
                    </button>
                  ))}
                </div>

                <select
                  value={collegeFilter}
                  aria-label={isAr ? 'تصفية البرامج حسب الكلية' : 'Filter programs by college'}
                  onChange={(e) => setCollegeFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-800"
                >
                  <option value="ALL">{isAr ? 'جميع الكليات' : 'All Colleges'}</option>
                  {collegesList.map((col) => (
                    <option key={col.id} value={col.id}>
                      {isAr ? col.nameAr : col.nameEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {loadingPrograms ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 animate-pulse">
                <div className="h-48 rounded-lg bg-slate-200/70" />
                <div className="h-48 rounded-lg bg-slate-200/70" />
              </div>
            ) : filteredPrograms.length === 0 ? (
              <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد برامج مطابقة للتصفية الحالية.'
                  : 'No graduate programs match the selected filter.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {filteredPrograms.map((prog) => {
                  const isPhd = prog.degreeTrack === DegreeTrack.DOCTORATE;
                  return (
                    <div
                      key={prog.id}
                      className="rounded-lg border border-slate-200 bg-white p-6 flex flex-col justify-between gap-5"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                          <span className="font-mono font-semibold text-emerald-800">
                            {prog.code}
                          </span>
                          <span>
                            {isAr
                              ? DEGREE_TRACK_LABELS[prog.degreeTrack]?.ar
                              : DEGREE_TRACK_LABELS[prog.degreeTrack]?.en}
                          </span>
                        </div>

                        <h3 className="text-base font-semibold text-slate-900">
                          {isAr ? prog.nameAr : prog.nameEn}
                        </h3>

                        <div className="text-xs text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span>{isAr ? prog.collegeNameAr : prog.collegeNameEn}</span>
                          <span aria-hidden="true">·</span>
                          <span>{isAr ? prog.departmentNameAr : prog.departmentNameEn}</span>
                        </div>

                        <div className="pt-3 border-t border-slate-100 grid grid-cols-3 gap-3 text-xs">
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {isAr ? 'الوحدات المطلوبة' : 'Required Credits'}
                            </div>
                            <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900">
                              {prog.requiredCredits} {isAr ? 'وحدة' : 'cr.'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {isAr ? 'المدة اللائحية' : 'Duration'}
                            </div>
                            <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900">
                              {prog.minDurationMonths}–{prog.maxDurationMonths} {isAr ? 'شهراً' : 'mo.'}
                            </div>
                          </div>
                          <div>
                            <div className="text-[11px] text-slate-500">
                              {isAr ? 'معدل القبول' : 'Min Entry GPA'}
                            </div>
                            <div className="mt-0.5 font-mono tabular-nums font-semibold text-emerald-800">
                              {isPhd ? '≥ 75%' : '≥ 65%'}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-3 pt-3 border-t border-slate-100">
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {isAr
                            ? `${prog.coursesCount} مقررات تخصص · ${prog.remedialCoursesCount} استدراكي`
                            : `${prog.coursesCount} core · ${prog.remedialCoursesCount} remedial courses`}
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSelectProgramToApply(prog.id)}
                          className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium whitespace-nowrap shrink-0"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>{isAr ? 'التقديم لهذا البرنامج' : 'Apply to Program'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Decree 501 Admission Documents & Eligibility Rules */}
            <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                  <ClipboardCheck className="w-4 h-4 text-emerald-800 shrink-0" />
                  <span>
                    {isAr
                      ? '02. الضوابط اللائحية والمستندات المطلوبة (القرار 501 لسنة 2010م)'
                      : '02. Statutory Decree No. 501 Admission Requirements & Documents'}
                  </span>
                </h3>
                <span className="text-xs text-slate-500">
                  {isAr ? 'جامعة الرفاق الأهلية' : 'Al-Rifaq University'}
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-xs">
                <div className="space-y-2.5 text-slate-700 leading-relaxed">
                  <div className="font-semibold text-slate-900">
                    {isAr ? 'شروط القبول الأكاديمية:' : 'Academic Eligibility Thresholds:'}
                  </div>
                  <ul className="space-y-1.5 list-disc ps-5">
                    <li>
                      {isAr
                        ? 'لدرجة الماجستير: الحصول على الإجازة الجامعية الأولى (البكالوريوس) بتقدير عام لا يقل عن (جيد — 65%)؛ ويجوز للقسم اقتراح قبول مشروط بمقررات استدراكية وفق المادة (14).'
                        : 'Master’s Track: Accredited Bachelor’s degree with ≥ 65% (Good); applicants below 65% may be considered conditionally with remedial courses.'}
                    </li>
                    <li>
                      {isAr
                        ? 'لدرجة الدكتوراه: الحصول على درجة الإجازة العالية (الماجستير) بتقدير عام لا يقل عن (جيد جداً — 75%) في التخصص ذي الصلة.'
                        : 'Doctorate Track: Accredited Master’s degree with ≥ 75% (Very Good) in a relevant specialization.'}
                    </li>
                    <li>
                      {isAr
                        ? 'اجتياز المقابلة العلمية التي يعقدها القسم العلمي واستيفاء متطلبات الأمانة العلمية.'
                        : 'Passing the departmental scientific interview and academic integrity clearance.'}
                    </li>
                  </ul>
                </div>

                <div className="space-y-2.5 text-slate-700 leading-relaxed">
                  <div className="font-semibold text-slate-900">
                    {isAr ? 'ملف المستندات المطلوب عند المراجعة:' : 'Required Document Portfolio:'}
                  </div>
                  <ul className="space-y-1.5 list-disc ps-5">
                    {APPLICATION_DOCUMENTS.map((doc) => (
                      <li key={doc.key}>
                        <span>{isAr ? doc.ar : doc.en}</span>
                        {doc.required && (
                          <span className="text-emerald-800 font-medium">
                            {' '}
                            ({isAr ? 'إلزامي' : 'Required'})
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* SECTION 2: Online Admission Application Form */}
        {portalAccessible && section === 'apply' && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-xl font-semibold text-slate-900">
                  {isAr
                    ? 'نموذج التقديم الإلكتروني للدراسات العليا'
                    : 'Graduate Studies Online Admission Application'}
                </h2>
                <p className="text-xs text-slate-600 mt-1">
                  {isAr
                    ? 'أدخل بياناتك الشخصية والأكاديمية بدقة للحصول على رقم متابعة فوري لطلبك.'
                    : 'Complete your personal and prior academic records to receive an instant tracking code.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSection('programs')}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <BookOpen className="w-3.5 h-3.5" />
                <span>{isAr ? 'استعراض البرامج' : 'Browse Programs'}</span>
              </button>
            </div>

            {submittedReceipt ? (
              <div className="rounded-lg border border-emerald-300 bg-white p-6 sm:p-8 space-y-6">
                <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-5">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-700 shrink-0 mt-0.5" />
                    <div>
                      <h3 className="text-lg font-semibold text-slate-900">
                        {isAr
                          ? 'تم استلام طلب الالتحاق وتسجيله في المنظومة بنجاح'
                          : 'Admission Application Submitted Successfully'}
                      </h3>
                      <p className="text-xs text-slate-600 mt-1">
                        {isAr
                          ? 'احتفظ برقم المتابعة أدناه مع الرقم الوطني للاستعلام عن نتيجة الفرز وموعد المقابلة العلمية.'
                          : 'Keep your tracking code together with your National ID to check screening updates and interview schedules.'}
                      </p>
                    </div>
                  </div>
                  <div className="text-end">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'رقم متابعة الطلب' : 'Application Tracking Code'}
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <span className="text-xl font-bold font-mono text-emerald-900" dir="ltr">
                        {submittedReceipt.trackingCode}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyTrackingCode(submittedReceipt.trackingCode)}
                        className="rounded border border-slate-300 px-2 py-1 text-[11px] text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                      >
                        {copiedCode ? (
                          <Check className="w-3 h-3 text-emerald-700" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedCode ? (isAr ? 'تم النسخ' : 'Copied') : isAr ? 'نسخ' : 'Copy'}</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
                  <div>
                    <div className="text-slate-500">{isAr ? 'اسم المتقدم' : 'Applicant'}</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      {isAr ? submittedReceipt.fullNameAr : submittedReceipt.fullNameEn}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{isAr ? 'البرنامج المطلوب' : 'Program'}</div>
                    <div className="mt-1 font-semibold text-slate-900">
                      {isAr ? submittedReceipt.programNameAr : submittedReceipt.programNameEn}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{isAr ? 'المؤهل والمعدل' : 'Prior GPA'}</div>
                    <div className="mt-1 font-mono tabular-nums font-semibold text-slate-900">
                      {submittedReceipt.priorGpa.toFixed(1)}% · {submittedReceipt.priorUniversity}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">{isAr ? 'الحالة الأولية' : 'Current Status'}</div>
                    <div className="mt-1 font-semibold text-emerald-800">
                      {isAr
                        ? STATUS_META[submittedReceipt.status]?.ar
                        : STATUS_META[submittedReceipt.status]?.en}
                    </div>
                  </div>
                </div>

                {submittedReceipt.remedialRequired && submittedReceipt.remedialNotes && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                    {submittedReceipt.remedialNotes}
                  </div>
                )}

                <div className="print-only-header print-letterhead border-b-2 border-slate-900 pb-3 mb-4 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <BrandMark identity={visualIdentity} size={40} />
                    <div>
                      <div className="text-sm font-bold text-slate-900">
                        {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
                      </div>
                      <div className="text-xs text-slate-600">
                        {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                      </div>
                    </div>
                  </div>
                  <div className="text-end text-xs font-mono" dir="ltr">
                    {submittedReceipt.trackingCode}
                  </div>
                </div>

                <div className="no-print flex flex-wrap items-center gap-3 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => {
                      setSection('track');
                      runTrackLookup(submittedReceipt.trackingCode, submittedReceipt.nationalId);
                    }}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium whitespace-nowrap"
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>{isAr ? 'متابعة حالة هذا الطلب الآن' : 'Track This Application Now'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>{isAr ? 'طباعة إيصال التقديم (A4)' : 'Print Receipt (A4)'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSubmittedReceipt(null);
                      setForm((prev) => ({
                        ...prev,
                        fullNameAr: '',
                        fullNameEn: '',
                        nationalId: '',
                        email: '',
                        researchInterest: '',
                        passcode: '',
                      }));
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    {isAr ? 'تقديم طلب آخر' : 'Submit Another Application'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Main Application Form */}
                <form
                  onSubmit={handleSubmitApplication}
                  className="lg:col-span-8 rounded-lg border border-slate-200 bg-white p-6 space-y-6"
                >
                  {submitError && (
                    <div
                      role="alert"
                      className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-medium text-red-900 flex items-start gap-2"
                    >
                      <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                      <span>{submitError}</span>
                    </div>
                  )}

                  {/* Step 1: Target Program */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                      {isAr ? '1. البرنامج الأكاديمي المستهدف' : '1. Target Graduate Program'}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label htmlFor="pub-adm-program" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'البرنامج العلمي' : 'Academic Program'}
                        </label>
                        <select
                          id="pub-adm-program"
                          required
                          value={form.programId}
                          onChange={(e) => setForm((f) => ({ ...f, programId: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        >
                          {programs.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.code} — {isAr ? p.nameAr : p.nameEn} (
                              {isAr ? p.collegeNameAr : p.collegeNameEn})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label htmlFor="pub-adm-studymode" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'نظام التفرغ' : 'Study Mode'}
                        </label>
                        <select
                          id="pub-adm-studymode"
                          value={form.studyMode}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              studyMode: e.target.value as 'FULL_TIME' | 'PART_TIME',
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                        >
                          <option value="FULL_TIME">
                            {isAr ? 'تفرغ كلي' : 'Full-Time'}
                          </option>
                          <option value="PART_TIME">
                            {isAr ? 'انتساب / تفرغ جزئي' : 'Part-Time'}
                          </option>
                        </select>
                      </div>
                    </div>
                  </div>

                  {/* Step 2: Personal & Contact */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                      {isAr ? '2. البيانات الشخصية والتواصل' : '2. Personal & Contact Details'}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label htmlFor="pub-adm-name-ar" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الاسم الرباعي بالعربية' : 'Full Name (Arabic)'}
                        </label>
                        <input
                          id="pub-adm-name-ar"
                          type="text"
                          required
                          value={form.fullNameAr}
                          onChange={(e) => setForm((f) => ({ ...f, fullNameAr: e.target.value }))}
                          placeholder={isAr ? 'خالد مفتاح محمد الترهوني' : 'Arabic full name'}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-name-en" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الاسم الكامل بالإنجليزية' : 'Full Name (English)'}
                        </label>
                        <input
                          id="pub-adm-name-en"
                          type="text"
                          required
                          dir="ltr"
                          value={form.fullNameEn}
                          onChange={(e) => setForm((f) => ({ ...f, fullNameEn: e.target.value }))}
                          placeholder="Khalid Muftah Al-Tarhouni"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-nid" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الرقم الوطني (أو الجواز لغير الليبيين)' : 'National ID / Passport'}
                        </label>
                        <input
                          id="pub-adm-nid"
                          type="text"
                          required
                          dir="ltr"
                          value={form.nationalId}
                          onChange={(e) => setForm((f) => ({ ...f, nationalId: e.target.value }))}
                          placeholder="119980112233"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-email" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'البريد الإلكتروني الشخصي' : 'Email Address'}
                        </label>
                        <input
                          id="pub-adm-email"
                          type="email"
                          required
                          dir="ltr"
                          value={form.email}
                          onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                          placeholder="applicant@example.com"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-phone" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'رقم الهاتف / واتساب (+218)' : 'Phone / WhatsApp (+218)'}
                        </label>
                        <input
                          id="pub-adm-phone"
                          type="tel"
                          required
                          dir="ltr"
                          value={form.phoneNumber}
                          onChange={(e) => setForm((f) => ({ ...f, phoneNumber: e.target.value }))}
                          placeholder="+218912345678"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label htmlFor="pub-adm-gender" className="block text-xs font-medium text-slate-700 mb-1">
                            {isAr ? 'الجنس' : 'Gender'}
                          </label>
                          <select
                            id="pub-adm-gender"
                            value={form.gender}
                            onChange={(e) =>
                              setForm((f) => ({ ...f, gender: e.target.value as 'M' | 'F' }))
                            }
                            className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                          >
                            <option value="M">{isAr ? 'ذكر' : 'Male'}</option>
                            <option value="F">{isAr ? 'أنثى' : 'Female'}</option>
                          </select>
                        </div>
                        <div>
                          <label htmlFor="pub-adm-city" className="block text-xs font-medium text-slate-700 mb-1">
                            {isAr ? 'المدينة' : 'City'}
                          </label>
                          <input
                            id="pub-adm-city"
                            type="text"
                            value={form.city}
                            onChange={(e) => setForm((f) => ({ ...f, city: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                          />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Step 3: Prior Qualification */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                      {isAr ? '3. المؤهل العلمي السابق والاهتمام البحثي' : '3. Prior Qualification & Research Interest'}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                      <div className="sm:col-span-2">
                        <label htmlFor="pub-adm-prior-degree" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الدرجة العلمية السابقة والتخصص' : 'Prior Degree & Major'}
                        </label>
                        <input
                          id="pub-adm-prior-degree"
                          type="text"
                          required
                          value={form.priorDegreeTitle}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, priorDegreeTitle: e.target.value }))
                          }
                          placeholder={
                            isAr ? 'بكالوريوس هندسة الحاسوب' : 'B.Sc. in Computer Engineering'
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label htmlFor="pub-adm-prior-univ" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'الجامعة المانحة' : 'Awarding University'}
                        </label>
                        <input
                          id="pub-adm-prior-univ"
                          type="text"
                          required
                          value={form.priorUniversity}
                          onChange={(e) =>
                            setForm((f) => ({ ...f, priorUniversity: e.target.value }))
                          }
                          placeholder={isAr ? 'جامعة طرابلس' : 'University of Tripoli'}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-grad-year" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'سنة التخرج' : 'Graduation Year'}
                        </label>
                        <input
                          id="pub-adm-grad-year"
                          type="number"
                          required
                          min={1980}
                          max={2030}
                          value={form.priorGraduationYear}
                          onChange={(e) =>
                            setForm((f) => ({
                              ...f,
                              priorGraduationYear: Number(e.target.value),
                            }))
                          }
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-prior-gpa" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'المعدل العام (%)' : 'Prior GPA (%)'}
                        </label>
                        <input
                          id="pub-adm-prior-gpa"
                          type="number"
                          required
                          step="0.1"
                          min={50}
                          max={100}
                          value={form.priorGpa}
                          onChange={(e) => setForm((f) => ({ ...f, priorGpa: e.target.value }))}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label htmlFor="pub-adm-target-term" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'فصل الالتحاق' : 'Intake Term'}
                        </label>
                        {admissionTerms.length > 0 ? (
                          <select
                            id="pub-adm-target-term"
                            required
                            value={form.targetTerm}
                            onChange={(e) => setForm((f) => ({ ...f, targetTerm: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                          >
                            {admissionTerms.map((term) => (
                              <option key={term.id} value={term.labelAr}>
                                {isAr ? term.labelAr : term.labelEn} ({term.code})
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            id="pub-adm-target-term"
                            type="text"
                            required
                            value={form.targetTerm}
                            onChange={(e) => setForm((f) => ({ ...f, targetTerm: e.target.value }))}
                            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                          />
                        )}
                      </div>
                      <div>
                        <label htmlFor="pub-adm-passcode" className="block text-xs font-medium text-slate-700 mb-1">
                          {isAr ? 'رمز دخول مستقبلي (اختياري)' : 'Portal Passcode (Optional)'}
                        </label>
                        <input
                          id="pub-adm-passcode"
                          type="password"
                          dir="ltr"
                          minLength={6}
                          value={form.passcode}
                          onChange={(e) => setForm((f) => ({ ...f, passcode: e.target.value }))}
                          placeholder="••••••"
                          autoComplete="new-password"
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="pub-adm-research-interest" className="block text-xs font-medium text-slate-700 mb-1">
                        {isAr
                          ? 'ملخص المقترح أو الاهتمام البحثي (اختياري)'
                          : 'Proposed Research Interest / Statement of Purpose (Optional)'}
                      </label>
                      <textarea
                        id="pub-adm-research-interest"
                        rows={3}
                        value={form.researchInterest}
                        onChange={(e) =>
                          setForm((f) => ({ ...f, researchInterest: e.target.value }))
                        }
                        placeholder={
                          isAr
                            ? 'اكتب نبذة مختصرة عن المسار البحثي الذي ترغب في دراسته...'
                            : 'Briefly describe your intended research topic...'
                        }
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>

                  {/* Step 4: Documents Checklist */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2">
                      {isAr
                        ? '4. إقرار جاهزية المستندات المطلوبة'
                        : '4. Required Documents Readiness Declaration'}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {APPLICATION_DOCUMENTS.map((doc) => {
                        const checked = form.documentsChecklist.includes(doc.key);
                        return (
                          <label
                            key={doc.key}
                            className={`flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-xs cursor-pointer transition-colors ${
                              checked
                                ? 'border-emerald-700 bg-emerald-50/60 text-slate-900'
                                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleDocument(doc.key)}
                              aria-label={isAr ? doc.ar : doc.en}
                              className="mt-0.5 rounded border-slate-300"
                            />
                            <span>{isAr ? doc.ar : doc.en}</span>
                          </label>
                        );
                      })}
                    </div>
                  </div>

                  <div className="pt-2 border-t border-slate-200 flex items-center justify-end gap-3">
                    <button
                      type="submit"
                      disabled={submitting || !form.programId}
                      className="btn-brand inline-flex items-center gap-2 px-6 py-2.5 text-xs font-semibold disabled:opacity-50 whitespace-nowrap"
                    >
                      {submitting ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Send className="w-4 h-4" />
                      )}
                      <span>
                        {submitting
                          ? isAr
                            ? 'جاري تسجيل الطلب...'
                            : 'Submitting...'
                          : isAr
                            ? 'تقديم طلب الالتحاق والحصول على رقم المتابعة'
                            : 'Submit Application & Get Tracking Code'}
                      </span>
                    </button>
                  </div>
                </form>

                {/* Live Decree 501 Eligibility Preview Sidebar */}
                <aside className="lg:col-span-4 rounded-lg border border-slate-200 bg-white divide-y divide-slate-200">
                  <div className="p-5 space-y-1.5">
                    <h3 className="text-sm font-semibold text-slate-900">
                      {isAr ? 'معاينة التقييم اللائحي المبدئي' : 'Live Decree 501 Eligibility Check'}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {isAr
                        ? 'فحص آلي أولي لمدى مطابقة المعدل التراكمي للبرنامج المختار.'
                        : 'Instant pre-check against Libyan Decree No. 501 admission thresholds.'}
                    </p>
                  </div>

                  {selectedProgram && (
                    <div className="p-5 space-y-2 text-xs">
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'البرنامج المختار' : 'Selected Program'}
                      </div>
                      <div className="font-semibold text-slate-900">
                        {isAr ? selectedProgram.nameAr : selectedProgram.nameEn}
                      </div>
                      <div className="text-slate-600">
                        {isAr ? selectedProgram.collegeNameAr : selectedProgram.collegeNameEn}
                        {' · '}
                        {isAr ? selectedProgram.departmentNameAr : selectedProgram.departmentNameEn}
                      </div>
                      <div className="pt-2 flex items-center justify-between text-slate-700">
                        <span>{isAr ? 'الساعات المطلوبة' : 'Credits Required'}</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {selectedProgram.requiredCredits} {isAr ? 'وحدة' : 'cr.'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-slate-700">
                        <span>{isAr ? 'المدة الدراسية' : 'Statutory Duration'}</span>
                        <span className="font-mono tabular-nums font-semibold">
                          {selectedProgram.minDurationMonths}–{selectedProgram.maxDurationMonths}{' '}
                          {isAr ? 'شهراً' : 'mo.'}
                        </span>
                      </div>
                    </div>
                  )}

                  <div className="p-5 space-y-2 text-xs">
                    <div className="text-[11px] text-slate-500">
                      {isAr ? 'نتيجة مطابقة المعدل' : 'GPA Screening Status'}
                    </div>
                    <div
                      className={`rounded-lg border p-3 leading-relaxed ${
                        eligibilityPreview.status === 'eligible'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : eligibilityPreview.status === 'remedial'
                            ? 'border-amber-200 bg-amber-50 text-amber-900'
                            : eligibilityPreview.status === 'invalid'
                              ? 'border-red-200 bg-red-50 text-red-900'
                              : 'border-slate-200 bg-slate-50 text-slate-700'
                      }`}
                    >
                      {isAr ? eligibilityPreview.textAr : eligibilityPreview.textEn}
                    </div>
                  </div>

                  <div className="p-5 flex items-center justify-between text-xs">
                    <span className="text-slate-600">
                      {isAr ? 'المستندات المحددة' : 'Documents Checked'}
                    </span>
                    <span className="font-mono tabular-nums font-semibold text-slate-900">
                      {form.documentsChecklist.length} / {APPLICATION_DOCUMENTS.length}
                    </span>
                  </div>
                </aside>
              </div>
            )}
          </div>
        )}

        {/* SECTION 3: Application Status Tracker */}
        {section === 'track' && (
          <div className="space-y-6">
            <div className="no-print border-b border-slate-200 pb-4">
              <h2 className="text-xl font-semibold text-slate-900">
                {isAr
                  ? 'متابعة حالة طلب الالتحاق بالدراسات العليا'
                  : 'Track Graduate Admission Application Status'}
              </h2>
              <p className="text-xs text-slate-600 mt-1">
                {isAr
                  ? 'أدخل رقم المتابعة الصادر عند التقديم مع الرقم الوطني للاطلاع على مرحلة المراجعة أو موعد المقابلة.'
                  : 'Enter your Application Tracking Code and National ID to view screening progress, interview schedules, or admission outcome.'}
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              <div className="no-print lg:col-span-5 rounded-lg border border-slate-200 bg-white p-6 space-y-5">
                <form onSubmit={handleTrackSubmit} className="space-y-4">
                  <div>
                    <label htmlFor="pub-track-code" className="block text-xs font-medium text-slate-700 mb-1">
                      {isAr ? 'رقم متابعة الطلب' : 'Application Tracking Code'}
                    </label>
                    <input
                      id="pub-track-code"
                      type="text"
                      required
                      dir="ltr"
                      value={trackCode}
                      onChange={(e) => setTrackCode(e.target.value.toUpperCase())}
                      placeholder={isAr ? 'رمز متابعة الطلب' : 'Application tracking code'}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs font-mono"
                    />
                  </div>
                  <div>
                    <label htmlFor="pub-track-nid" className="block text-xs font-medium text-slate-700 mb-1">
                      {isAr ? 'الرقم الوطني' : 'National ID'}
                    </label>
                    <input
                      id="pub-track-nid"
                      type="text"
                      required
                      dir="ltr"
                      value={trackNid}
                      onChange={(e) => setTrackNid(e.target.value)}
                      placeholder={isAr ? 'الرقم الوطني (12 خانة)' : '12-digit National ID'}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2.5 text-xs font-mono"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={trackingBusy}
                    className="btn-brand w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold disabled:opacity-50"
                  >
                    {trackingBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Search className="w-4 h-4" />
                    )}
                    <span>{isAr ? 'الاستعلام عن حالة الطلب' : 'Check Application Status'}</span>
                  </button>
                </form>
              </div>

              <div className="lg:col-span-7">
                {trackError && (
                  <div className="rounded-lg border border-red-200 bg-red-50 p-5 text-xs font-medium text-red-900 flex items-start gap-2.5">
                    <ShieldAlert className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
                    <span>{trackError}</span>
                  </div>
                )}

                {!trackedApp && !trackError && (
                  <div className="rounded-lg border border-slate-200 bg-white p-8 text-center space-y-2">
                    <FileCheck2 className="w-8 h-8 text-slate-300 mx-auto" />
                    <div className="text-sm font-medium text-slate-800">
                      {isAr
                        ? 'نتائج الاستعلام الفوري عن الطلب'
                        : 'Live Application Tracking Result'}
                    </div>
                    <p className="text-xs text-slate-500 max-w-md mx-auto">
                      {isAr
                        ? 'سيظهر هنا مسار المراجعة الأكاديمية، وتفاصيل المقابلة العلمية، ورقم القيد الجامعي فور اعتماد القبول.'
                        : 'Screening progress, interview schedule details, and issued Registration Number will appear here.'}
                    </p>
                  </div>
                )}

                {trackedApp && (
                  <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-6 print-avoid-break">
                    <div className="print-only-header print-letterhead border-b-2 border-slate-900 pb-3 flex items-center justify-between gap-4">
                      <div className="flex items-center gap-3">
                        <BrandMark identity={visualIdentity} size={42} />
                        <div>
                          <div className="text-sm font-bold text-slate-900">
                            {isAr
                              ? visualIdentity.institutionNameAr
                              : visualIdentity.institutionNameEn}
                          </div>
                          <div className="text-xs text-slate-600">
                            {isAr ? visualIdentity.deanshipAr : visualIdentity.deanshipEn}
                          </div>
                        </div>
                      </div>
                      <div className="text-end text-xs">
                        <div className="font-semibold text-slate-900">
                          {trackedApp.status === 'ADMITTED'
                            ? isAr
                              ? 'إفادة القبول الإلكتروني بالدراسات العليا'
                              : 'Official Graduate Admission Notice'
                            : isAr
                              ? 'إيصال متابعة طلب التحاق'
                              : 'Admission Application Status Slip'}
                        </div>
                        <div className="font-mono text-slate-600" dir="ltr">
                          {trackedApp.trackingCode}
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-200 pb-4">
                      <div>
                        <div className="text-xs font-mono text-slate-500" dir="ltr">
                          {trackedApp.trackingCode} · {trackedApp.targetTerm}
                        </div>
                        <h3 className="mt-1 text-lg font-semibold text-slate-900">
                          {isAr ? trackedApp.fullNameAr : trackedApp.fullNameEn}
                        </h3>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {isAr ? trackedApp.programNameAr : trackedApp.programNameEn}
                          {' · '}
                          {isAr ? trackedApp.collegeNameAr : trackedApp.collegeNameEn}
                        </p>
                      </div>
                      <div className="text-end space-y-1.5">
                        <div className="text-[11px] text-slate-500">
                          {isAr ? 'الوضع الحالي للطلب' : 'Current Status'}
                        </div>
                        <div
                          className={`text-xs font-semibold ${
                            STATUS_META[trackedApp.status]?.textClass || 'text-slate-900'
                          }`}
                        >
                          {isAr
                            ? STATUS_META[trackedApp.status]?.ar
                            : STATUS_META[trackedApp.status]?.en}
                        </div>
                        <button
                          type="button"
                          onClick={() => window.print()}
                          className="no-print inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          <Printer className="w-3 h-3" />
                          <span>{isAr ? 'طباعة (A4)' : 'Print Slip'}</span>
                        </button>
                      </div>
                    </div>

                    {trackActionMsg && (
                      <div
                        className={`no-print rounded-lg border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
                          trackActionMsg.type === 'ok'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-red-200 bg-red-50 text-red-900'
                        }`}
                      >
                        <span>{trackActionMsg.text}</span>
                        <button
                          type="button"
                          onClick={() => setTrackActionMsg(null)}
                          aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss notification'}
                          className="text-slate-500 hover:text-slate-800"
                        >
                          <X className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    )}

                    {/* 4-Stage Pipeline */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      {[
                        { step: 1, ar: '1. استلام الطلب', en: '1. Submitted' },
                        { step: 2, ar: '2. مراجعة القسم', en: '2. Dept Screening' },
                        { step: 3, ar: '3. المقابلة العلمية', en: '3. Interview' },
                        { step: 4, ar: '4. القرار والتسكين', en: '4. Final Decision' },
                      ].map((stage) => {
                        const currentIdx = trackerStepIndex(trackedApp.status);
                        const done = currentIdx >= stage.step;
                        return (
                          <div
                            key={stage.step}
                            className={`rounded-md border px-3 py-2 font-medium ${
                              done
                                ? trackedApp.status === 'REJECTED' && stage.step === 4
                                  ? 'border-red-300 bg-red-50 text-red-900'
                                  : trackedApp.status === 'WITHDRAWN' && stage.step === 4
                                    ? 'border-slate-300 bg-slate-100 text-slate-700'
                                    : 'border-emerald-700 bg-emerald-50 text-emerald-900'
                                : 'border-slate-200 bg-slate-50 text-slate-600'
                            }`}
                          >
                            {isAr ? stage.ar : stage.en}
                          </div>
                        );
                      })}
                    </div>

                    {/* Interview Info */}
                    {trackedApp.interviewDate && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50 p-4 space-y-2 text-xs text-sky-950">
                        <div className="font-semibold flex items-center gap-2">
                          <Calendar className="w-4 h-4 text-sky-700 shrink-0" />
                          <span>
                            {isAr ? 'موعد المقابلة العلمية المحدد' : 'Scheduled Academic Interview'}
                          </span>
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div>
                            <span className="text-sky-800">{isAr ? 'التاريخ والوقت: ' : 'Date & Time: '}</span>
                            <span className="font-mono font-semibold" dir="ltr">
                              {trackedApp.interviewDate}
                            </span>
                          </div>
                          {trackedApp.interviewLocation && (
                            <div className="flex items-start gap-1">
                              <MapPin className="w-3.5 h-3.5 text-sky-700 shrink-0 mt-0.5" />
                              <span>{trackedApp.interviewLocation}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Admitted & Converted to Student */}
                    {trackedApp.status === 'ADMITTED' && trackedApp.convertedRegistrationNo && (
                      <div className="rounded-lg border border-emerald-300 bg-emerald-50 p-4 space-y-3 text-xs text-emerald-950">
                        <div className="flex items-center gap-2 font-semibold text-sm">
                          <GraduationCap className="w-5 h-5 text-emerald-700 shrink-0" />
                          <span>
                            {isAr
                              ? 'تهانينا! تم قبولك وإصدار رقم القيد الجامعي'
                              : 'Congratulations! You Have Been Admitted & Enrolled'}
                          </span>
                        </div>
                        <div className="grid sm:grid-cols-2 gap-2">
                          <div>
                            <span className="text-emerald-800">{isAr ? 'رقم القيد الجامعي: ' : 'Registration No.: '}</span>
                            <span className="font-mono font-bold text-sm" dir="ltr">
                              {trackedApp.convertedRegistrationNo}
                            </span>
                          </div>
                          {trackedApp.decreeRef && (
                            <div>
                              <span className="text-emerald-800">{isAr ? 'قرار القبول: ' : 'Decree Ref: '}</span>
                              <span className="font-mono font-semibold">{trackedApp.decreeRef}</span>
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={onBackToLogin}
                          className="no-print btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium"
                        >
                          <span>{isAr ? 'الانتقال لتسجيل الدخول ببوابة الطالب' : 'Sign In to Student Portal'}</span>
                        </button>
                      </div>
                    )}

                    {trackedApp.remedialRequired && trackedApp.remedialNotes && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
                        {trackedApp.remedialNotes}
                      </div>
                    )}

                    {trackedApp.reviewerNotes && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 text-xs space-y-1">
                        <div className="font-medium text-slate-700">
                          {isAr ? 'ملاحظات لجنة القبول والتسجيل:' : 'Admissions Committee Remarks:'}
                        </div>
                        <div className="text-slate-900">{trackedApp.reviewerNotes}</div>
                      </div>
                    )}

                    {/* Verified Documents Portfolio Status */}
                    <div className="space-y-2 pt-2 border-t border-slate-200 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-800">
                          {isAr ? 'حالة تدقيق المستندات المطلوبة' : 'Document Verification Status'}
                        </span>
                        <span className="font-mono tabular-nums text-[11px] text-slate-500">
                          {trackedApp.verifiedDocuments.length} / {APPLICATION_DOCUMENTS.length}{' '}
                          {isAr ? 'مدقق' : 'verified'}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {APPLICATION_DOCUMENTS.map((doc) => {
                          const isVerified = trackedApp.verifiedDocuments.includes(doc.key);
                          const isDeclared = trackedApp.documentsChecklist.includes(doc.key);
                          return (
                            <div
                              key={doc.key}
                              className={`flex items-center justify-between gap-2 rounded border px-2.5 py-1.5 text-[11px] ${
                                isVerified
                                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
                                  : isDeclared
                                    ? 'border-slate-200 bg-slate-50 text-slate-700'
                                    : 'border-slate-200 bg-white text-slate-600'
                              }`}
                            >
                              <span className="truncate">{isAr ? doc.ar : doc.en}</span>
                              <span className="font-mono shrink-0">
                                {isVerified
                                  ? isAr
                                    ? 'مطابق'
                                    : 'Verified'
                                  : isDeclared
                                    ? isAr
                                      ? 'مرفق'
                                      : 'Declared'
                                    : isAr
                                      ? '—'
                                      : '—'}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-3 border-t border-slate-200 text-xs">
                      <div>
                        <div className="text-slate-500">{isAr ? 'المؤهل السابق' : 'Prior Degree'}</div>
                        <div className="mt-0.5 font-medium text-slate-900">
                          {trackedApp.priorDegreeTitle}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">{isAr ? 'الجامعة المانحة' : 'University'}</div>
                        <div className="mt-0.5 font-medium text-slate-900">
                          {trackedApp.priorUniversity}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-500">{isAr ? 'المعدل التراكمي' : 'Prior GPA'}</div>
                        <div className="mt-0.5 font-mono tabular-nums font-semibold text-slate-900">
                          {trackedApp.priorGpa.toFixed(1)}%
                        </div>
                      </div>
                    </div>

                    {/* Self-Service Applicant Update / Withdraw Controls */}
                    {(trackedApp.status === 'SUBMITTED' ||
                      trackedApp.status === 'DEPT_SCREENING' ||
                      trackedApp.status === 'INTERVIEW_SCHEDULED' ||
                      trackedApp.status === 'WAITLISTED') && (
                      <div className="no-print pt-4 border-t border-slate-200 space-y-4">
                        {!trackedApp.hasApplicantPasscode ? (
                          <p className="text-xs text-slate-600">
                            {isAr
                              ? 'لتعديل بيانات التواصل أو سحب الطلب، يرجى مراجعة مكتب القبول لعدم تحديد رمز دخول للطلب عند التقديم.'
                              : 'Self-service updates and withdrawal require an applicant passcode set at submission time.'}
                          </p>
                        ) : (
                          <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          {(trackedApp.status === 'SUBMITTED' ||
                            trackedApp.status === 'DEPT_SCREENING') && (
                            <button
                              type="button"
                              onClick={() => {
                                setEditingTracked((v) => !v);
                                setWithdrawConfirmOpen(false);
                              }}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              <span>
                                {editingTracked
                                  ? isAr
                                    ? 'إغلاق التعديل'
                                    : 'Close Editor'
                                  : isAr
                                    ? 'تحديث بيانات التواصل والمستندات'
                                    : 'Update Contact & Documents'}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => {
                              setWithdrawConfirmOpen((v) => !v);
                              setEditingTracked(false);
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-800 hover:bg-red-100"
                          >
                            <span>{isAr ? 'سحب الطلب إلكترونياً' : 'Withdraw Application'}</span>
                          </button>
                        </div>

                        {editingTracked && (
                          <form
                            onSubmit={handleUpdateTrackedApp}
                            className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3 text-xs"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                              <div>
                                <label htmlFor="pub-edit-email" className="block text-[11px] font-medium text-slate-700 mb-1">
                                  {isAr ? 'البريد الإلكتروني' : 'Email'}
                                </label>
                                <input
                                  id="pub-edit-email"
                                  type="email"
                                  dir="ltr"
                                  required
                                  value={editTrackForm.email}
                                  onChange={(e) =>
                                    setEditTrackForm((f) => ({ ...f, email: e.target.value }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                              <div>
                                <label htmlFor="pub-edit-phone" className="block text-[11px] font-medium text-slate-700 mb-1">
                                  {isAr ? 'رقم الهاتف / واتساب' : 'Phone'}
                                </label>
                                <input
                                  id="pub-edit-phone"
                                  type="tel"
                                  dir="ltr"
                                  required
                                  value={editTrackForm.phoneNumber}
                                  onChange={(e) =>
                                    setEditTrackForm((f) => ({ ...f, phoneNumber: e.target.value }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                              <div>
                                <label htmlFor="pub-edit-city" className="block text-[11px] font-medium text-slate-700 mb-1">
                                  {isAr ? 'المدينة' : 'City'}
                                </label>
                                <input
                                  id="pub-edit-city"
                                  type="text"
                                  required
                                  value={editTrackForm.city}
                                  onChange={(e) =>
                                    setEditTrackForm((f) => ({ ...f, city: e.target.value }))
                                  }
                                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                                />
                              </div>
                            </div>

                            <div>
                              <label htmlFor="pub-edit-research" className="block text-[11px] font-medium text-slate-700 mb-1">
                                {isAr ? 'المقترح البحثي' : 'Research Interest'}
                              </label>
                              <textarea
                                id="pub-edit-research"
                                rows={2}
                                value={editTrackForm.researchInterest}
                                onChange={(e) =>
                                  setEditTrackForm((f) => ({
                                    ...f,
                                    researchInterest: e.target.value,
                                  }))
                                }
                                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                              />
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                              {APPLICATION_DOCUMENTS.map((doc) => {
                                const checked = editTrackForm.documentsChecklist.includes(doc.key);
                                return (
                                  <label
                                    key={doc.key}
                                    className="flex items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] cursor-pointer"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={() =>
                                        setEditTrackForm((f) => ({
                                          ...f,
                                          documentsChecklist: checked
                                            ? f.documentsChecklist.filter((k) => k !== doc.key)
                                            : [...f.documentsChecklist, doc.key],
                                        }))
                                      }
                                      className="rounded border-slate-300"
                                    />
                                    <span>{isAr ? doc.ar : doc.en}</span>
                                  </label>
                                );
                              })}
                            </div>

                            {trackedApp.hasApplicantPasscode && (
                              <div>
                                <label htmlFor="pub-edit-passcode" className="block text-[11px] font-medium text-slate-700 mb-1">
                                  {isAr
                                    ? 'رمز الدخول المحدد عند التقديم (مطلوب للحفظ)'
                                    : 'Applicant Passcode (Required to save)'}
                                </label>
                                <input
                                  id="pub-edit-passcode"
                                  type="password"
                                  dir="ltr"
                                  required
                                  value={editTrackForm.passcode}
                                  onChange={(e) =>
                                    setEditTrackForm((f) => ({ ...f, passcode: e.target.value }))
                                  }
                                  className="w-full sm:w-64 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                            )}

                            <div className="flex justify-end gap-2">
                              <button
                                type="submit"
                                disabled={trackActionBusy}
                                className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50"
                              >
                                <Save className="w-3.5 h-3.5" />
                                <span>{isAr ? 'حفظ التعديلات' : 'Save Updates'}</span>
                              </button>
                            </div>
                          </form>
                        )}

                        {withdrawConfirmOpen && (
                          <form
                            onSubmit={handleWithdrawTrackedApp}
                            className="rounded-lg border border-red-200 bg-red-50 p-4 space-y-3 text-xs text-red-950"
                          >
                            <div className="font-semibold">
                              {isAr
                                ? 'تأكيد سحب طلب الالتحاق نهائياً'
                                : 'Confirm Permanent Application Withdrawal'}
                            </div>
                            <p className="text-red-800">
                              {isAr
                                ? 'بعد سحب الطلب سيُغلق ملف المتابعة الحالي، ويمكنك التقديم بطلب جديد لاحقاً عند فتح باب القبول.'
                                : 'Withdrawing closes this dossier; you may submit a fresh application later while admissions are open.'}
                            </p>
                            {trackedApp.hasApplicantPasscode && (
                              <div>
                                <label htmlFor="pub-withdraw-passcode" className="block text-[11px] font-medium text-red-900 mb-1">
                                  {isAr ? 'رمز الدخول المحدد عند التقديم' : 'Applicant Passcode'}
                                </label>
                                <input
                                  id="pub-withdraw-passcode"
                                  type="password"
                                  dir="ltr"
                                  required
                                  value={withdrawPasscode}
                                  onChange={(e) => setWithdrawPasscode(e.target.value)}
                                  className="w-full sm:w-64 rounded-lg border border-red-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                                />
                              </div>
                            )}
                            <div className="flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setWithdrawConfirmOpen(false)}
                                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-700"
                              >
                                {isAr ? 'تراجع' : 'Cancel'}
                              </button>
                              <button
                                type="submit"
                                disabled={trackActionBusy}
                                className="rounded-lg bg-red-700 px-4 py-1.5 text-xs font-medium text-white hover:bg-red-800 disabled:opacity-50"
                              >
                                {isAr ? 'تأكيد سحب الطلب' : 'Confirm Withdraw'}
                              </button>
                            </div>
                          </form>
                        )}
                          </>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Quiet Institutional Footer */}
      <footer className="no-print border-t border-slate-200 bg-white">
        <div className="max-w-7xl mx-auto px-6 py-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <span>
            {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
          </span>
          <span>{isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}</span>
        </div>
      </footer>
    </div>
  );
};
