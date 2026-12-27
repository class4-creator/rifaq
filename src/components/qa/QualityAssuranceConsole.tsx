import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookMarked,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../../context/AuthContext';
import { QA_STANDARD_LABELS } from '../../i18n/translations';
import {
  QaEvidenceItem,
  QaEvidenceSourceType,
  QaEvidenceStatus,
  QaNcqaReportPayload,
  QaReportType,
  QaStandardCode,
  QaStandardReadiness,
  QaSurveyAnalytics,
  QaSurveyAudience,
  QaSurveyCategory,
  QaSurveyItem,
  QaSurveyQuestionType,
  QaSystemCitationCandidate,
  RoleCode,
} from '../../types/sis';
import { downloadCsv, downloadJson } from '../../utils/export';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { canPerformAction } from '../../utils/rbac';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from '../reports/PrintPreviewModal';
import { ActiveSurveysSection } from './ActiveSurveysSection';
import {
  DEFAULT_QA_REPORT_SECTIONS,
  QaCenterReportPrintSheet,
  QaReportSectionId,
} from './QaCenterReportPrintSheet';

type QaSubTab = 'readiness' | 'evidence' | 'surveys' | 'reports';

const ALL_STANDARD_CODES: QaStandardCode[] = [
  'STD1_GOVERNANCE',
  'STD2_PROGRAMS',
  'STD3_FACULTY',
  'STD4_STUDENTS_ASSESSMENT',
  'STD5_RESEARCH_INTEGRITY',
  'STD6_RESOURCES_QA',
];

const SOURCE_TYPE_LABELS: Record<QaEvidenceSourceType, { ar: string; en: string }> = {
  SYSTEM_CITATION: { ar: 'استشهاد مباشر من المنظومة', en: 'Live System Citation' },
  DOCUMENT: { ar: 'وثيقة أو لائحة معتمدة', en: 'Official Document' },
  SURVEY_FINDING: { ar: 'نتيجة استبيان موثقة', en: 'Survey Finding' },
  MEETING_MINUTES: { ar: 'محضر اجتماع / لجنة', en: 'Committee Minutes' },
};

const EVIDENCE_STATUS_LABELS: Record<QaEvidenceStatus, { ar: string; en: string }> = {
  COLLECTED: { ar: 'مُجمع (قيد التحقق)', en: 'Collected' },
  VERIFIED: { ar: 'موثق ومعتمد', en: 'Verified' },
  NEEDS_FOLLOWUP: { ar: 'يتطلب متابعة', en: 'Needs Follow-Up' },
};

const SURVEY_AUDIENCE_LABELS: Record<QaSurveyAudience, { ar: string; en: string }> = {
  ALL: { ar: 'جميع منتسبي الدراسات العليا', en: 'All University Members' },
  STUDENTS: { ar: 'طلبة الدراسات العليا', en: 'Graduate Students' },
  FACULTY: { ar: 'أعضاء هيئة التدريس والمشرفون', en: 'Faculty & Supervisors' },
};

const SURVEY_CATEGORY_LABELS: Record<QaSurveyCategory, { ar: string; en: string }> = {
  COURSE_EVAL: { ar: 'تقويم المقررات والتدريس', en: 'Course & Teaching Eval' },
  SUPERVISION_EVAL: { ar: 'جودة الإشراف البحثي', en: 'Research Supervision Eval' },
  SERVICES_EVAL: { ar: 'البيئة الأكاديمية والخدمات', en: 'Services & Environment' },
  PROGRAM_EXIT: { ar: 'مخرجات التعلم للخريجين', en: 'Program Exit Outcomes' },
  GENERAL_QA: { ar: 'استبيان جودة عام', en: 'General QA Survey' },
};

const REPORT_CATALOG: Array<{
  type: QaReportType;
  code: string;
  titleAr: string;
  titleEn: string;
  descAr: string;
  descEn: string;
}> = [
  {
    type: 'self_evaluation',
    code: 'NCQAAA-RPT-01',
    titleAr: 'تقرير التقييم الذاتي ومصفوفة الأدلة والاستشهادات',
    titleEn: 'Self-Evaluation & Evidence Matrix Report',
    descAr: 'ملخص جاهزية المعايير الستة لمركز ضمان الجودة مع حصر الاستشهادات والأدلة الموثقة والتوصيات.',
    descEn: 'Coverage across all 6 NCQAAA standards with verified citations and improvement roadmap.',
  },
  {
    type: 'academic_kpis',
    code: 'NCQAAA-RPT-02',
    titleAr: 'تقرير مؤشرات الأداء الأكاديمي والامتثال للقرار 501',
    titleEn: 'Academic KPIs & Decree 501 Compliance Report',
    descAr: 'إحصائيات الطلبة، نسب النجاح والحرمان (25%)، فحص الاستلال (<20%)، والتزام الأساتذة بالنصاب.',
    descEn: 'Program-level enrollments, pass/barred rates, plagiarism screening, and faculty workload caps.',
  },
  {
    type: 'survey_feedback',
    code: 'NCQAAA-RPT-03',
    titleAr: 'تقرير نتائج استبيانات الطلبة وأعضاء هيئة التدريس',
    titleEn: 'Stakeholder Surveys & Satisfaction Report',
    descAr: 'نسب الاستجابة ومتوسطات التقييم ومقترحات التحسين المستمر المستخلصة من الاستبيانات المنشورة.',
    descEn: 'Aggregated survey participation rates, Likert means, and stakeholder feedback findings.',
  },
  {
    type: 'governance_audit',
    code: 'NCQAAA-RPT-04',
    titleAr: 'تقرير الحوكمة وفصل السلطات وسلامة السجلات',
    titleEn: 'Governance, SoD & Record Integrity Report',
    descAr: 'توثيق حماية سجل التدقيق (Triggers)، الوثائق الموقعة برمز QR، وتفعيل المصادقة الثنائية.',
    descEn: 'Immutable AuditLog trigger proof, SHA-256 QR verification stats, and MFA security posture.',
  },
];

export const QualityAssuranceConsole: React.FC = () => {
  const { locale, actor, apiFetch, visualIdentity } = useAuth();
  const isAr = locale === 'ar-LY';
  const isQaOfficer = actor?.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER;
  const canGenerateQaReports = canPerformAction(
    actor,
    [
      RoleCode.QUALITY_ASSURANCE_OFFICER,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    ],
    'QA_REPORTS_GENERATE',
    { allowQaWorkspaceMutation: true }
  );

  const [subTab, setSubTab] = useState<QaSubTab>('readiness');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Evidence & Citations state
  const [evidenceItems, setEvidenceItems] = useState<QaEvidenceItem[]>([]);
  const [standardsReadiness, setStandardsReadiness] = useState<QaStandardReadiness[]>([]);
  const [evidenceLoading, setEvidenceLoading] = useState(false);
  const [stdFilter, setStdFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [sourceFilter, setSourceFilter] = useState<string>('ALL');
  const [evidenceSearch, setEvidenceSearch] = useState('');
  const [inspectedSnapshot, setInspectedSnapshot] = useState<QaEvidenceItem | null>(null);

  // Discover live citations panel
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [discoverCategory, setDiscoverCategory] = useState('ALL');
  const [discoverQuery, setDiscoverQuery] = useState('');
  const [candidates, setCandidates] = useState<QaSystemCitationCandidate[]>([]);
  const [discoverLoading, setDiscoverLoading] = useState(false);
  const [citingKey, setCitingKey] = useState<string | null>(null);

  // Add custom evidence form
  const [addFormOpen, setAddFormOpen] = useState(false);
  const [newStd, setNewStd] = useState<QaStandardCode>('STD2_PROGRAMS');
  const [newCriterion, setNewCriterion] = useState('2.2');
  const [newSourceType, setNewSourceType] = useState<QaEvidenceSourceType>('DOCUMENT');
  const [newTitleAr, setNewTitleAr] = useState('');
  const [newTitleEn, setNewTitleEn] = useState('');
  const [newCitationRef, setNewCitationRef] = useState('');
  const [newAttachmentUrl, setNewAttachmentUrl] = useState('');
  const [newSummaryAr, setNewSummaryAr] = useState('');
  const [newSummaryEn, setNewSummaryEn] = useState('');
  const [newVerifyImmediately, setNewVerifyImmediately] = useState(true);
  const [savingEvidence, setSavingEvidence] = useState(false);

  // Surveys state
  const [surveys, setSurveys] = useState<QaSurveyItem[]>([]);
  const [surveysLoading, setSurveysLoading] = useState(false);
  const [selectedSurveyId, setSelectedSurveyId] = useState<string>('');
  const [analytics, setAnalytics] = useState<QaSurveyAnalytics | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [srvTitleAr, setSrvTitleAr] = useState('');
  const [srvTitleEn, setSrvTitleEn] = useState('');
  const [srvDescAr, setSrvDescAr] = useState('');
  const [srvDescEn, setSrvDescEn] = useState('');
  const [srvCategory, setSrvCategory] = useState<QaSurveyCategory>('COURSE_EVAL');
  const [srvAudience, setSrvAudience] = useState<QaSurveyAudience>('STUDENTS');
  const [srvStandard, setSrvStandard] = useState<QaStandardCode>('STD4_STUDENTS_ASSESSMENT');
  const [srvAnonymous, setSrvAnonymous] = useState(true);
  const [srvPublishNow, setSrvPublishNow] = useState(true);
  const [srvQuestions, setSrvQuestions] = useState<
    Array<{
      questionType: QaSurveyQuestionType;
      promptAr: string;
      promptEn: string;
      isRequired: boolean;
    }>
  >([
    {
      questionType: 'LIKERT_5',
      promptAr: 'مدى رضاك العام عن وضوح المعايير الأكاديمية وتنظيم المقررات',
      promptEn: 'Overall satisfaction with academic standards clarity and course organization',
      isRequired: true,
    },
    {
      questionType: 'TEXT',
      promptAr: 'مقترحات التحسين المستمر لمركز ضمان الجودة',
      promptEn: 'Continuous improvement suggestions for Quality Assurance',
      isRequired: false,
    },
  ]);
  const [savingSurvey, setSavingSurvey] = useState(false);

  // NCQAAA Center Reports state
  const [selectedReportType, setSelectedReportType] =
    useState<QaReportType>('self_evaluation');
  const [reportData, setReportData] = useState<QaNcqaReportPayload | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportPreviewOpen, setReportPreviewOpen] = useState(false);
  const [reportPrintActive, setReportPrintActive] = useState(false);
  const [reportPrintSections, setReportPrintSections] = useState<
    Record<QaReportSectionId, boolean>
  >(DEFAULT_QA_REPORT_SECTIONS);

  useEffect(() => {
    const onAfterPrint = () => setReportPrintActive(false);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  const loadEvidence = useCallback(async () => {
    if (!actor) return;
    setEvidenceLoading(true);
    const params = new URLSearchParams();
    if (stdFilter !== 'ALL') params.set('standard', stdFilter);
    if (statusFilter !== 'ALL') params.set('status', statusFilter);
    if (sourceFilter !== 'ALL') params.set('sourceType', sourceFilter);
    if (evidenceSearch.trim()) params.set('q', evidenceSearch.trim());
    const qs = params.toString();

    const res = await apiFetch<{
      items: QaEvidenceItem[];
      standardsReadiness: QaStandardReadiness[];
    }>(`/api/v1/grad-studies/qa/evidence${qs ? `?${qs}` : ''}`);
    setEvidenceLoading(false);
    if (res.ok) {
      setEvidenceItems(res.data.items);
      setStandardsReadiness(res.data.standardsReadiness);
    }
  }, [actor, apiFetch, evidenceSearch, sourceFilter, statusFilter, stdFilter]);

  const loadSurveys = useCallback(async () => {
    if (!actor) return;
    setSurveysLoading(true);
    const res = await apiFetch<{ surveys: QaSurveyItem[] }>('/api/v1/grad-studies/qa/surveys');
    setSurveysLoading(false);
    if (res.ok) {
      setSurveys(res.data.surveys);
      if (res.data.surveys.length > 0 && !selectedSurveyId) {
        setSelectedSurveyId(res.data.surveys[0].id);
      }
    }
  }, [actor, apiFetch, selectedSurveyId]);

  const loadAnalytics = useCallback(
    async (surveyId: string) => {
      if (!actor || !surveyId) return;
      setAnalyticsLoading(true);
      const res = await apiFetch<QaSurveyAnalytics>(
        `/api/v1/grad-studies/qa/surveys/${encodeURIComponent(surveyId)}/analytics`
      );
      setAnalyticsLoading(false);
      if (res.ok) {
        setAnalytics(res.data);
      }
    },
    [actor, apiFetch]
  );

  const loadReport = useCallback(
    async (type: QaReportType) => {
      if (!actor || !canGenerateQaReports) return;
      setReportLoading(true);
      const res = await apiFetch<{ report: QaNcqaReportPayload }>(
        `/api/v1/grad-studies/qa/reports/${encodeURIComponent(type)}`
      );
      setReportLoading(false);
      if (res.ok) {
        setReportData(res.data.report);
      }
    },
    [actor, apiFetch, canGenerateQaReports]
  );

  const loadDiscoverCandidates = useCallback(async () => {
    if (!actor) return;
    setDiscoverLoading(true);
    const params = new URLSearchParams();
    if (discoverCategory !== 'ALL') params.set('category', discoverCategory);
    if (discoverQuery.trim()) params.set('q', discoverQuery.trim());
    const qs = params.toString();
    const res = await apiFetch<{ candidates: QaSystemCitationCandidate[] }>(
      `/api/v1/grad-studies/qa/citations/discover${qs ? `?${qs}` : ''}`
    );
    setDiscoverLoading(false);
    if (res.ok) {
      setCandidates(res.data.candidates);
    }
  }, [actor, apiFetch, discoverCategory, discoverQuery]);

  useEffect(() => {
    loadEvidence();
    loadSurveys();
  }, [loadEvidence, loadSurveys]);

  useEffect(() => {
    if (selectedSurveyId) {
      loadAnalytics(selectedSurveyId);
    }
  }, [loadAnalytics, selectedSurveyId]);

  useEffect(() => {
    if (canGenerateQaReports && (subTab === 'reports' || subTab === 'readiness')) {
      loadReport(selectedReportType);
    }
  }, [canGenerateQaReports, loadReport, selectedReportType, subTab]);

  useEffect(() => {
    if (discoverOpen) {
      loadDiscoverCandidates();
    }
  }, [discoverOpen, loadDiscoverCandidates]);

  const handleCiteCandidate = async (c: QaSystemCitationCandidate) => {
    if (!isQaOfficer || citingKey) return;
    setFeedback(null);
    setCitingKey(c.candidateKey);
    const res = await apiFetch<{ item: QaEvidenceItem }>(
      '/api/v1/grad-studies/qa/evidence',
      {
        method: 'POST',
        body: JSON.stringify({
          standardCode: c.suggestedStandard,
          criterionRef: c.suggestedCriterionRef,
          titleAr: c.titleAr,
          titleEn: c.titleEn,
          sourceType: 'SYSTEM_CITATION',
          linkedEntityType: c.entityType,
          linkedEntityId: c.entityId,
          citationRef: c.citationRef,
          citationSnapshot: c.snapshot,
          summaryAr: c.summaryAr,
          summaryEn: c.summaryEn,
          verificationStatus: 'VERIFIED',
        }),
      }
    );
    setCitingKey(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حفظ الاستشهاد.' : 'Failed to cite system record.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم توثيق الاستشهاد (${c.citationRef}) وإضافته إلى ملف الأدلة.`
        : `Cited record (${c.citationRef}) and verified it in the evidence repository.`,
    });
    await Promise.all([loadEvidence(), loadDiscoverCandidates()]);
  };

  const handleCreateCustomEvidence = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isQaOfficer || savingEvidence) return;
    setFeedback(null);
    setSavingEvidence(true);
    const res = await apiFetch<{ item: QaEvidenceItem }>(
      '/api/v1/grad-studies/qa/evidence',
      {
        method: 'POST',
        body: JSON.stringify({
          standardCode: newStd,
          criterionRef: newCriterion,
          titleAr: newTitleAr,
          titleEn: newTitleEn,
          sourceType: newSourceType,
          citationRef: newCitationRef,
          attachmentUrl: newAttachmentUrl || null,
          summaryAr: newSummaryAr,
          summaryEn: newSummaryEn,
          verificationStatus: newVerifyImmediately ? 'VERIFIED' : 'COLLECTED',
        }),
      }
    );
    setSavingEvidence(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر إضافة الدليل.' : 'Failed to create evidence item.'),
      });
      return;
    }
    setNewTitleAr('');
    setNewTitleEn('');
    setNewCitationRef('');
    setNewAttachmentUrl('');
    setNewSummaryAr('');
    setNewSummaryEn('');
    setAddFormOpen(false);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم حفظ الدليل وتوثيقه في سجل الجودة.' : 'Evidence item recorded successfully.',
    });
    await loadEvidence();
  };

  const handleUpdateEvidenceStatus = async (id: string, verificationStatus: QaEvidenceStatus) => {
    if (!isQaOfficer) return;
    setFeedback(null);
    const res = await apiFetch<{ item: QaEvidenceItem }>(
      `/api/v1/grad-studies/qa/evidence/${encodeURIComponent(id)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ verificationStatus }),
      }
    );
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر تحديث حالة الدليل.' : 'Failed to update status.'),
      });
      return;
    }
    await loadEvidence();
  };

  const handleDeleteEvidence = async (id: string) => {
    if (!isQaOfficer) return;
    setFeedback(null);
    const res = await apiFetch<{ deleted: boolean }>(
      `/api/v1/grad-studies/qa/evidence/${encodeURIComponent(id)}`,
      { method: 'DELETE' }
    );
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر حذف الدليل.' : 'Failed to delete evidence.'),
      });
      return;
    }
    await loadEvidence();
  };

  const handleCreateSurvey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isQaOfficer || savingSurvey) return;
    setFeedback(null);
    setSavingSurvey(true);
    const res = await apiFetch<{ survey: QaSurveyItem }>(
      '/api/v1/grad-studies/qa/surveys',
      {
        method: 'POST',
        body: JSON.stringify({
          titleAr: srvTitleAr,
          titleEn: srvTitleEn,
          descriptionAr: srvDescAr,
          descriptionEn: srvDescEn,
          purposeCategory: srvCategory,
          targetAudience: srvAudience,
          linkedStandardCode: srvStandard,
          isAnonymous: srvAnonymous,
          publishImmediately: srvPublishNow,
          questions: srvQuestions,
        }),
      }
    );
    setSavingSurvey(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر إنشاء الاستبيان.' : 'Failed to create survey.'),
      });
      return;
    }
    setBuilderOpen(false);
    setSrvTitleAr('');
    setSrvTitleEn('');
    setSrvDescAr('');
    setSrvDescEn('');
    setSelectedSurveyId(res.data.survey.id);
    setFeedback({
      type: 'ok',
      text: srvPublishNow
        ? isAr
          ? `تم نشر الاستبيان (${res.data.survey.code}) بنجاح للفئة المستهدفة.`
          : `Survey (${res.data.survey.code}) published to target audience.`
        : isAr
          ? `تم حفظ مسودة الاستبيان (${res.data.survey.code}).`
          : `Survey draft (${res.data.survey.code}) saved.`,
    });
    await loadSurveys();
  };

  const handleSurveyStatusChange = async (surveyId: string, status: 'PUBLISHED' | 'CLOSED') => {
    if (!isQaOfficer) return;
    setFeedback(null);
    const res = await apiFetch<{ survey: QaSurveyItem }>(
      `/api/v1/grad-studies/qa/surveys/${encodeURIComponent(surveyId)}/status`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر تحديث حالة الاستبيان.' : 'Failed to update survey.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text:
        status === 'PUBLISHED'
          ? isAr
            ? `تم نشر الاستبيان (${res.data.survey.code}) وإتاحته للمشاركين.`
            : `Survey (${res.data.survey.code}) is now published.`
          : isAr
            ? `تم إغلاق الاستبيان (${res.data.survey.code}).`
            : `Survey (${res.data.survey.code}) closed.`,
    });
    await Promise.all([loadSurveys(), loadAnalytics(surveyId)]);
  };

  const handleCiteSurveyFinding = async () => {
    if (!isQaOfficer || !analytics) return;
    const srv = analytics.survey;
    const res = await apiFetch<{ item: QaEvidenceItem }>(
      '/api/v1/grad-studies/qa/evidence',
      {
        method: 'POST',
        body: JSON.stringify({
          standardCode: srv.linkedStandardCode,
          criterionRef: '6.2',
          titleAr: `خلاصة نتائج استبيان: ${srv.titleAr}`,
          titleEn: `Survey Finding Summary: ${srv.titleEn}`,
          sourceType: 'SURVEY_FINDING',
          linkedEntityType: 'Survey',
          linkedEntityId: srv.id,
          citationRef: srv.code,
          citationSnapshot: {
            surveyCode: srv.code,
            totalResponses: analytics.totalResponses,
            responseRatePct: analytics.responseRatePct,
            overallMeanScore: analytics.overallMeanScore,
            overallSatisfactionPct: analytics.overallSatisfactionPct,
          },
          summaryAr: `استجاب (${analytics.totalResponses}) مشارك بنسبة (${analytics.responseRatePct}%) — متوسط التقييم العام: ${analytics.overallMeanScore ?? '—'} من 5.0.`,
          summaryEn: `${analytics.totalResponses} responses (${analytics.responseRatePct}% rate) — overall Likert mean: ${analytics.overallMeanScore ?? '—'} / 5.0.`,
          verificationStatus: 'VERIFIED',
        }),
      }
    );
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر توثيق نتيجة الاستبيان كدليل.' : 'Failed to cite finding.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم توثيق خلاصة الاستبيان (${srv.code}) كدليل جودة معتمد.`
        : `Survey findings (${srv.code}) recorded as verified evidence.`,
    });
    await loadEvidence();
  };

  const handleDownloadCsv = () => {
    if (!reportData) return;
    const headers = ['Section', 'Code', 'Label (AR)', 'Label (EN)', 'Metric A', 'Metric B', 'Metric C'];
    const rows: unknown[][] = [
      ...reportData.standardsBreakdown.map((st) => {
        const meta = QA_STANDARD_LABELS[st.standardCode];
        return [
          'STANDARD_READINESS',
          meta.code,
          meta.ar,
          meta.en,
          st.verifiedCount,
          st.totalEvidence,
          `${st.readinessPct}%`,
        ];
      }),
      ...reportData.programMetrics.map((pm) => [
        'PROGRAM_KPI',
        pm.code,
        pm.nameAr,
        pm.nameEn,
        pm.totalStudents,
        pm.meanGpa !== null ? `${pm.meanGpa}%` : 'N/A',
        pm.passRatePct !== null ? `${pm.passRatePct}%` : 'N/A',
      ]),
      ...reportData.evidenceCitations.map((ev) => [
        'EVIDENCE_CITATION',
        ev.citationRef,
        ev.titleAr,
        ev.titleEn,
        ev.standardCode,
        ev.sourceType,
        ev.verificationStatus,
      ]),
    ];
    downloadCsv(headers, rows, `${reportData.serialNo}_${reportData.reportType}.csv`, {
      lineEnding: '\n',
    });
  };

  const handleDownloadJson = () => {
    if (!reportData) return;
    downloadJson(reportData, `${reportData.serialNo}_${reportData.reportType}.json`);
  };

  const readinessChartData = useMemo(
    () =>
      standardsReadiness.map((s) => ({
        name: QA_STANDARD_LABELS[s.standardCode].code,
        fullName: isAr
          ? QA_STANDARD_LABELS[s.standardCode].ar
          : QA_STANDARD_LABELS[s.standardCode].en,
        readinessPct: s.readinessPct,
        verified: s.verifiedCount,
        total: s.totalEvidence,
      })),
    [isAr, standardsReadiness]
  );

  const reportSectionOptions = useMemo<PrintSectionOption[]>(
    () => [
      { id: 'letterhead', labelAr: 'الترويسة الرسمية وختم الجودة', labelEn: 'Official QA Letterhead' },
      { id: 'kpis', labelAr: 'مؤشرات الأداء العليا', labelEn: 'Executive KPI Summary' },
      { id: 'standards', labelAr: 'مصفوفة معايير الاعتماد الستة', labelEn: '6 NCQAAA Standards Matrix' },
      { id: 'programs', labelAr: 'مؤشرات البرامج الأكاديمية', labelEn: 'Program Academic KPIs' },
      { id: 'surveys', labelAr: 'نتائج الاستبيانات والرضا', labelEn: 'Survey Results Summary' },
      { id: 'auditIntegrity', labelAr: 'الحوكمة وسلامة السجلات', labelEn: 'Audit & Cryptographic Integrity' },
      { id: 'citations', labelAr: 'سجل الاستشهادات والأدلة', labelEn: 'Evidence Citations Ledger' },
      { id: 'recommendations', labelAr: 'التوصيات الآلية للتحسين', labelEn: 'Quality Recommendations' },
      { id: 'signoff', labelAr: 'توقيعات الاعتماد المؤسسي', labelEn: 'Institutional Sign-Off' },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    []
  );

  const totalEvCount = standardsReadiness.reduce((a, b) => a + b.totalEvidence, 0);
  const verifiedEvCount = standardsReadiness.reduce((a, b) => a + b.verifiedCount, 0);
  const overallReadinessPct =
    totalEvCount > 0 ? Math.round((verifiedEvCount / totalEvCount) * 100) : 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="no-print border-b border-slate-200 pb-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900">
            {isAr
              ? 'مركز ضمان الجودة والاعتماد الأكاديمي (NCQAAA)'
              : 'Quality Assurance & NCQAAA Accreditation Center'}
          </h1>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'جمع الاستشهادات والأدلة من سجلات المنظومة، نشر وتحليل الاستبيانات، وإصدار تقارير مركز ضمان الجودة وفق القرار رقم (501).'
              : 'Collect live system citations & evidence, publish stakeholder surveys, and generate NCQAAA accreditation center reports under Decree No. 501.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!isQaOfficer && (
            <span className="text-[11px] font-medium text-amber-800 whitespace-nowrap">
              {isAr
                ? 'وضع المعاينة الرقابية — التحرير حصري لمراقب الجودة'
                : 'Read-Only Oversight — Authoring restricted to QA Officer'}
            </span>
          )}
          <button
            type="button"
            onClick={() => {
              loadEvidence();
              loadSurveys();
              if (canGenerateQaReports && (subTab === 'reports' || subTab === 'readiness')) {
                loadReport(selectedReportType);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isAr ? 'تحديث البيانات' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`no-print rounded-lg border px-4 py-3 text-xs font-medium flex items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current underline text-[11px]"
          >
            {isAr ? 'إغلاق' : 'Dismiss'}
          </button>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="no-print flex flex-wrap gap-2 border-b border-slate-200 pb-3">
        {[
          {
            id: 'readiness' as QaSubTab,
            icon: ShieldCheck,
            ar: 'معايير الاعتماد والجاهزية',
            en: 'Standards & Readiness',
          },
          {
            id: 'evidence' as QaSubTab,
            icon: BookMarked,
            ar: `جامع الاستشهادات والأدلة (${formatNumberEn(totalEvCount)})`,
            en: `Citations & Evidence (${formatNumberEn(totalEvCount)})`,
          },
          {
            id: 'surveys' as QaSubTab,
            icon: ClipboardCheck,
            ar: `الاستبيانات والتحليل (${formatNumberEn(surveys.length)})`,
            en: `Surveys & Analytics (${formatNumberEn(surveys.length)})`,
          },
          {
            id: 'reports' as QaSubTab,
            icon: FileSpreadsheet,
            ar: 'تقارير مركز ضمان الجودة',
            en: 'NCQAAA Center Reports',
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'btn-brand'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{isAr ? tab.ar : tab.en}</span>
            </button>
          );
        })}
      </div>

      {/* ========================================================== */}
      {/* TAB 1: STANDARDS READINESS OVERVIEW                        */}
      {/* ========================================================== */}
      {subTab === 'readiness' && (
        <div className="space-y-6">
          {/* 4 Executive QA KPIs */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                {isAr ? 'الأدلة والاستشهادات الموثقة' : 'Verified Evidence Items'}
              </div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {formatNumberEn(verifiedEvCount)} / {formatNumberEn(totalEvCount)}
              </div>
              <div className="mt-1 text-xs text-emerald-800 font-mono tabular-nums">
                {isAr
                  ? `جاهزية التوثيق: ${formatNumberEn(overallReadinessPct)}%`
                  : `Verification rate: ${formatNumberEn(overallReadinessPct)}%`}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                {isAr ? 'مؤشر رضا الاستبيانات' : 'Overall Survey Satisfaction'}
              </div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {reportData?.overviewKpis.overallSurveyMean !== null &&
                reportData?.overviewKpis.overallSurveyMean !== undefined
                  ? `${formatNumberEn(reportData.overviewKpis.overallSurveyMean)} / 5.0`
                  : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {formatNumberEn(reportData?.overviewKpis.totalSurveyResponses ?? 0)}{' '}
                {isAr ? 'مشاركة مسجلة' : 'recorded responses'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                {isAr ? 'الامتثال للاستلال (<20%)' : 'Plagiarism Ceiling Compliance'}
              </div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {reportData?.overviewKpis.plagiarismCompliantPct !== null &&
                reportData?.overviewKpis.plagiarismCompliantPct !== undefined
                  ? `${formatNumberEn(reportData.overviewKpis.plagiarismCompliantPct)}%`
                  : '—'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {isAr ? 'نسبة النجاح بالمقررات: ' : 'Course pass rate: '}
                {reportData?.overviewKpis.coursePassRatePct !== null &&
                reportData?.overviewKpis.coursePassRatePct !== undefined
                  ? `${formatNumberEn(reportData.overviewKpis.coursePassRatePct)}%`
                  : '—'}
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4">
              <div className="text-xs font-medium text-slate-500">
                {isAr ? 'سلامة سجل التدقيق والعبء' : 'Audit Triggers & Cap Compliance'}
              </div>
              <div className="mt-2 text-2xl font-semibold font-mono tabular-nums text-slate-900">
                {reportData?.auditIntegrity.immutableTriggersActive
                  ? isAr
                    ? 'سليم 100%'
                    : '100% Locked'
                  : 'Check'}
              </div>
              <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
                {formatNumberEn(reportData?.auditIntegrity.totalAuditLogs ?? 0)}{' '}
                {isAr ? 'سجل تدقيق غير قابل للتعديل' : 'immutable audit records'}
              </div>
            </div>
          </div>

          {/* Chart + Standards Table */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
            <div className="lg:col-span-2 rounded-lg border border-slate-200 bg-white p-5 space-y-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'جاهزية المعايير الستة لمركز ضمان الجودة'
                    : 'NCQAAA 6-Standard Readiness (%)'}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {isAr
                    ? 'نسبة استيفاء الأدلة الموثقة لكل معيار اعتماد'
                    : 'Verified evidence readiness percentage per accreditation standard'}
                </p>
              </div>
              <div className="h-64 w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={readinessChartData}
                    margin={{ top: 8, right: 12, left: -12, bottom: 8 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#334155' }} />
                    <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#475569' }} />
                    <Tooltip
                      formatter={(val: unknown) => [`${val}%`, isAr ? 'الجاهزية' : 'Readiness']}
                    />
                    <Bar dataKey="readinessPct" fill="#065f46" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="lg:col-span-3 rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'مصفوفة المعايير الوطنية لضمان الجودة'
                    : 'National Quality Assurance Standards Matrix'}
                </h2>
                <button
                  type="button"
                  onClick={() => setSubTab('evidence')}
                  className="text-xs font-medium text-brand hover:underline whitespace-nowrap"
                >
                  {isAr ? 'استعراض كافة الأدلة' : 'View All Evidence'}
                </button>
              </div>
              <div className="divide-y divide-slate-200">
                {standardsReadiness.map((s) => {
                  const meta = QA_STANDARD_LABELS[s.standardCode];
                  return (
                    <div
                      key={s.standardCode}
                      className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                          <span className="font-mono text-brand">{meta.code}</span>
                          <span>{isAr ? meta.ar : meta.en}</span>
                        </div>
                        <p className="text-[11px] text-slate-500">
                          {isAr ? meta.descAr : meta.descEn}
                        </p>
                      </div>

                      <div className="flex items-center gap-4 shrink-0">
                        <div className="text-end font-mono tabular-nums text-xs">
                          <div className="font-semibold text-slate-900">
                            {formatNumberEn(s.verifiedCount)} / {formatNumberEn(s.totalEvidence)}{' '}
                            <span className="text-slate-500 font-normal">
                              ({formatNumberEn(s.readinessPct)}%)
                            </span>
                          </div>
                          {s.needsFollowupCount > 0 && (
                            <div className="text-[10px] text-amber-700">
                              {formatNumberEn(s.needsFollowupCount)}{' '}
                              {isAr ? 'يتطلب متابعة' : 'follow-up'}
                            </div>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setStdFilter(s.standardCode);
                            setNewStd(s.standardCode);
                            setSubTab('evidence');
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                        >
                          {isAr ? 'الأدلة' : 'Inspect'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {!isQaOfficer && <ActiveSurveysSection compactOnEmpty onSubmitted={loadSurveys} />}
        </div>
      )}

      {/* ========================================================== */}
      {/* TAB 2: EVIDENCE & LIVE SYSTEM CITATIONS COLLECTOR          */}
      {/* ========================================================== */}
      {subTab === 'evidence' && (
        <div className="space-y-5">
          {/* Action Toolbar */}
          <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <BookMarked className="w-4 h-4 text-emerald-800" />
                <h2 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'سجل الاستشهادات المرجعية والأدلة الموثقة'
                    : 'Accreditation Evidence & Citations Repository'}
                </h2>
              </div>

              {isQaOfficer && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDiscoverOpen((v) => !v);
                      setAddFormOpen(false);
                    }}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-medium whitespace-nowrap ${
                      discoverOpen
                        ? 'bg-emerald-900 text-white'
                        : 'border border-emerald-700 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>
                      {isAr
                        ? 'اكتشاف واستشهاد من سجلات المنظومة'
                        : 'Discover & Cite Live SIS Records'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setAddFormOpen((v) => !v);
                      setDiscoverOpen(false);
                    }}
                    className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>
                      {isAr ? 'إضافة دليل / محضر يدوي' : 'Add Custom Evidence'}
                    </span>
                  </button>
                </div>
              )}
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
              <div className="relative">
                <Search aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 absolute top-2.5 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={evidenceSearch}
                  onChange={(e) => setEvidenceSearch(e.target.value)}
                  aria-label={isAr ? 'ابحث بالعنوان أو المرجع أو المؤشر' : 'Search evidence by title, citation ref, or criterion'}
                  placeholder={
                    isAr
                      ? 'ابحث بالعنوان أو المرجع أو المؤشر...'
                      : 'Search title, citation ref, criterion...'
                  }
                  className="w-full rounded-lg border border-slate-300 ps-8 pe-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-500"
                />
              </div>

              <select
                value={stdFilter}
                onChange={(e) => setStdFilter(e.target.value)}
                aria-label={isAr ? 'تصفية حسب معيار ضمان الجودة' : 'Filter by quality standard'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 bg-white"
              >
                <option value="ALL">
                  {isAr ? 'جميع معايير ضمان الجودة' : 'All Quality Standards'}
                </option>
                {ALL_STANDARD_CODES.map((code) => (
                  <option key={code} value={code}>
                    {QA_STANDARD_LABELS[code].code} —{' '}
                    {isAr ? QA_STANDARD_LABELS[code].ar : QA_STANDARD_LABELS[code].en}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                aria-label={isAr ? 'تصفية حسب حالة التحقق' : 'Filter by verification status'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 bg-white"
              >
                <option value="ALL">{isAr ? 'جميع حالات التحقق' : 'All Verification Statuses'}</option>
                <option value="VERIFIED">{isAr ? 'موثق ومعتمد' : 'Verified'}</option>
                <option value="COLLECTED">{isAr ? 'مُجمع (قيد التحقق)' : 'Collected'}</option>
                <option value="NEEDS_FOLLOWUP">{isAr ? 'يتطلب متابعة' : 'Needs Follow-Up'}</option>
              </select>

              <select
                value={sourceFilter}
                onChange={(e) => setSourceFilter(e.target.value)}
                aria-label={isAr ? 'تصفية حسب مصدر الدليل' : 'Filter by source type'}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs text-slate-800 bg-white"
              >
                <option value="ALL">{isAr ? 'جميع مصادر الأدلة' : 'All Source Types'}</option>
                {(Object.keys(SOURCE_TYPE_LABELS) as QaEvidenceSourceType[]).map((st) => (
                  <option key={st} value={st}>
                    {isAr ? SOURCE_TYPE_LABELS[st].ar : SOURCE_TYPE_LABELS[st].en}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Live System Citation Discovery Panel */}
          {discoverOpen && isQaOfficer && (
            <div className="rounded-lg border border-emerald-300 bg-emerald-50/40 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-emerald-800" />
                    <span>
                      {isAr
                        ? 'جامع الاستشهادات المباشر من قاعدة بيانات المنظومة'
                        : 'Live System Citation Collector (Verified DB Records)'}
                    </span>
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {isAr
                      ? 'استخرج استشهادات حقيقية موثقة من الشهائد الموقعة بـ QR، سجلات الاستلال، جلسات الحضور، وسجل التدقيق غير القابل للتعديل.'
                      : 'Extract verifiable citations directly from QR documents, thesis plagiarism records, Smart Attendance, and AuditLog.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDiscoverOpen(false)}
                  className="text-xs text-slate-600 hover:text-slate-900 underline"
                >
                  {isAr ? 'إغلاق اللوحة' : 'Close'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <input
                  type="text"
                  value={discoverQuery}
                  onChange={(e) => setDiscoverQuery(e.target.value)}
                  aria-label={isAr ? 'تصفية السجلات القابلة للاستشهاد' : 'Filter citable system records'}
                  placeholder={
                    isAr
                      ? 'تصفية السجلات القابلة للاستشهاد...'
                      : 'Filter citable system records...'
                  }
                  className="flex-1 min-w-[200px] rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                />
                <select
                  value={discoverCategory}
                  onChange={(e) => setDiscoverCategory(e.target.value)}
                  aria-label={isAr ? 'تصنيف السجلات' : 'Filter record category'}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                >
                  <option value="ALL">{isAr ? 'جميع السجلات' : 'All Categories'}</option>
                  <option value="DOCUMENTS">{isAr ? 'الشهائد والوثائق الموقعة' : 'QR Documents'}</option>
                  <option value="THESES">{isAr ? 'الرسائل العلمية والاستلال' : 'Theses & Plagiarism'}</option>
                  <option value="ATTENDANCE">{isAr ? 'جلسات الحضور المعتمدة' : 'Attendance Sessions'}</option>
                  <option value="AUDIT">{isAr ? 'سجل التدقيق (AuditLog)' : 'Audit Logs'}</option>
                  <option value="PROGRAMS">{isAr ? 'البرامج الأكاديمية' : 'Academic Programs'}</option>
                </select>
              </div>

              {discoverLoading ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  {isAr ? 'جاري فحص سجلات المنظومة...' : 'Scanning live SIS records...'}
                </div>
              ) : candidates.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-500">
                  {isAr ? 'لا توجد سجلات مطابقة لبحثك.' : 'No matching citable records found.'}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 max-h-96 overflow-y-auto pe-1">
                  {candidates.map((c) => (
                    <div
                      key={c.candidateKey}
                      className="rounded-lg border border-slate-200 bg-white p-3.5 flex flex-col justify-between gap-2.5"
                    >
                      <div className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                          <span>
                            {c.entityType} · {c.citationRef}
                          </span>
                          <span className="text-emerald-800 font-semibold">
                            {QA_STANDARD_LABELS[c.suggestedStandard].code} ({c.suggestedCriterionRef})
                          </span>
                        </div>
                        <div className="text-xs font-semibold text-slate-900">
                          {isAr ? c.titleAr : c.titleEn}
                        </div>
                        <div className="text-[11px] text-slate-600">
                          {isAr ? c.summaryAr : c.summaryEn}
                        </div>
                      </div>
                      <div className="flex items-center justify-between pt-1 border-t border-slate-100">
                        <span className="text-[10px] font-mono text-slate-600">
                          {c.timestamp ? formatDateTimeEn(c.timestamp, isAr) : 'DB Config'}
                        </span>
                        {c.alreadyCited ? (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{isAr ? 'مستشهد به مسبقاً' : 'Already Cited'}</span>
                          </span>
                        ) : (
                          <button
                            type="button"
                            disabled={citingKey === c.candidateKey}
                            onClick={() => handleCiteCandidate(c)}
                            className="btn-brand px-3 py-1 text-[11px] font-medium disabled:opacity-50 whitespace-nowrap"
                          >
                            {citingKey === c.candidateKey
                              ? isAr
                                ? 'جاري التوثيق...'
                                : 'Citing...'
                              : isAr
                                ? 'استشهاد كدليل'
                                : 'Cite as Evidence'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Custom Evidence Form */}
          {addFormOpen && isQaOfficer && (
            <form
              onSubmit={handleCreateCustomEvidence}
              className="rounded-lg border border-slate-300 bg-white p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {isAr
                    ? 'تسجيل دليل اعتماد أو محضر لجنة جديد'
                    : 'Record New Accreditation Evidence / Document'}
                </h3>
                <button
                  type="button"
                  onClick={() => setAddFormOpen(false)}
                  className="text-xs text-slate-500 hover:text-slate-800 underline"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="qa-ev-std" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'معيار ضمان الجودة' : 'NCQAAA Standard'}
                  </label>
                  <select
                    id="qa-ev-std"
                    value={newStd}
                    onChange={(e) => setNewStd(e.target.value as QaStandardCode)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    {ALL_STANDARD_CODES.map((code) => (
                      <option key={code} value={code}>
                        {QA_STANDARD_LABELS[code].code} —{' '}
                        {isAr ? QA_STANDARD_LABELS[code].ar : QA_STANDARD_LABELS[code].en}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="qa-ev-criterion" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم المؤشر الفرعي' : 'Criterion Ref'}
                  </label>
                  <input
                    id="qa-ev-criterion"
                    type="text"
                    required
                    value={newCriterion}
                    onChange={(e) => setNewCriterion(e.target.value)}
                    placeholder="e.g. 2.3"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div>
                  <label htmlFor="qa-ev-source-type" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'نوع المصدر' : 'Source Type'}
                  </label>
                  <select
                    id="qa-ev-source-type"
                    value={newSourceType}
                    onChange={(e) => setNewSourceType(e.target.value as QaEvidenceSourceType)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    {(Object.keys(SOURCE_TYPE_LABELS) as QaEvidenceSourceType[]).map((st) => (
                      <option key={st} value={st}>
                        {isAr ? SOURCE_TYPE_LABELS[st].ar : SOURCE_TYPE_LABELS[st].en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-ev-title-ar" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'عنوان الدليل (بالعربية)' : 'Evidence Title (Arabic)'}
                  </label>
                  <input
                    id="qa-ev-title-ar"
                    type="text"
                    required
                    value={newTitleAr}
                    onChange={(e) => setNewTitleAr(e.target.value)}
                    placeholder="مثال: محضر مجلس الدراسات العليا لاعتماد توصيف المقررات"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="qa-ev-title-en" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'عنوان الدليل (بالإنجليزية)' : 'Evidence Title (English)'}
                  </label>
                  <input
                    id="qa-ev-title-en"
                    type="text"
                    required
                    value={newTitleEn}
                    onChange={(e) => setNewTitleEn(e.target.value)}
                    placeholder="e.g. Graduate Council Minutes Approving Course Specifications"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-ev-citation-ref" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'رقم المرجع / الاستشهاد' : 'Citation / Document Ref'}
                  </label>
                  <input
                    id="qa-ev-citation-ref"
                    type="text"
                    required
                    value={newCitationRef}
                    onChange={(e) => setNewCitationRef(e.target.value)}
                    placeholder={isAr ? 'مثال: مرجع التوثيق' : 'Document / citation ref'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label htmlFor="qa-ev-attachment-url" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr
                      ? 'رابط مرجعي آمن (اختياري https:// أو /...)'
                      : 'Safe Reference URL (optional https:// or /...)'}
                  </label>
                  <input
                    id="qa-ev-attachment-url"
                    type="text"
                    value={newAttachmentUrl}
                    onChange={(e) => setNewAttachmentUrl(e.target.value)}
                    placeholder="https://alrifaq.edu.ly/qa/docs/..."
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-ev-summary-ar" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'ملخص الدليل (بالعربية)' : 'Summary (Arabic)'}
                  </label>
                  <textarea
                    id="qa-ev-summary-ar"
                    rows={2}
                    value={newSummaryAr}
                    onChange={(e) => setNewSummaryAr(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="qa-ev-summary-en" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'ملخص الدليل (بالإنجليزية)' : 'Summary (English)'}
                  </label>
                  <textarea
                    id="qa-ev-summary-en"
                    rows={2}
                    value={newSummaryEn}
                    onChange={(e) => setNewSummaryEn(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <label className="flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={newVerifyImmediately}
                    onChange={(e) => setNewVerifyImmediately(e.target.checked)}
                    className="rounded border-slate-300"
                  />
                  <span>
                    {isAr ? 'توثيق واعتماد الدليل مباشرة (VERIFIED)' : 'Mark as Verified immediately'}
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={savingEvidence}
                  className="btn-brand px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  {savingEvidence
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'حفظ في ملف الأدلة'
                      : 'Save Evidence Item'}
                </button>
              </div>
            </form>
          )}

          {/* Evidence Table */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            {evidenceLoading ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr ? 'جاري تحميل الأدلة والاستشهادات...' : 'Loading evidence items...'}
              </div>
            ) : evidenceItems.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد أدلة مطابقة لمعايير البحث الحالية.'
                  : 'No evidence items match your current filters.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                    <tr>
                      <th scope="col" className="px-4 py-3 text-start font-semibold">
                        {isAr ? 'المعيار والمؤشر' : 'Standard & Criterion'}
                      </th>
                      <th scope="col" className="px-4 py-3 text-start font-semibold">
                        {isAr ? 'الدليل والاستشهاد' : 'Evidence & Citation'}
                      </th>
                      <th scope="col" className="px-4 py-3 text-start font-semibold">
                        {isAr ? 'المرجع والمصدر' : 'Citation Ref & Source'}
                      </th>
                      <th scope="col" className="px-4 py-3 text-start font-semibold">
                        {isAr ? 'حالة التحقق' : 'Verification'}
                      </th>
                      <th scope="col" className="px-4 py-3 text-end font-semibold">
                        {isAr ? 'الإجراءات' : 'Actions'}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {evidenceItems.map((ev) => {
                      const stdMeta = QA_STANDARD_LABELS[ev.standardCode];
                      return (
                        <tr key={ev.id} className="hover:bg-slate-50/70">
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-brand">
                              {stdMeta?.code} · {ev.criterionRef}
                            </div>
                            <div className="text-[11px] text-slate-500 max-w-[180px] truncate">
                              {isAr ? stdMeta?.ar : stdMeta?.en}
                            </div>
                          </td>
                          <td className="px-4 py-3 align-top max-w-md">
                            <div className="font-semibold text-slate-900">
                              {isAr ? ev.titleAr : ev.titleEn}
                            </div>
                            {(ev.summaryAr || ev.summaryEn) && (
                              <p className="text-[11px] text-slate-600 mt-0.5 leading-relaxed">
                                {isAr ? ev.summaryAr : ev.summaryEn}
                              </p>
                            )}
                            {ev.citationSnapshot && (
                              <button
                                type="button"
                                onClick={() =>
                                  setInspectedSnapshot(
                                    inspectedSnapshot?.id === ev.id ? null : ev
                                  )
                                }
                                className="mt-1 text-[11px] font-mono text-emerald-800 hover:underline"
                              >
                                {inspectedSnapshot?.id === ev.id
                                  ? isAr
                                    ? 'إخفاء بيانات الاستشهاد'
                                    : 'Hide Citation Snapshot'
                                  : isAr
                                    ? 'عرض لقطة الاستشهاد الموثقة'
                                    : 'Inspect Citation Snapshot'}
                              </button>
                            )}
                            {inspectedSnapshot?.id === ev.id && ev.citationSnapshot && (
                              <pre
                                dir="ltr"
                                className="mt-2 rounded border border-slate-200 bg-slate-50 p-2 text-[10px] font-mono text-slate-700 overflow-x-auto"
                              >
                                {JSON.stringify(ev.citationSnapshot, null, 2)}
                              </pre>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <div className="font-mono font-semibold text-slate-900">
                              {ev.citationRef}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {isAr
                                ? SOURCE_TYPE_LABELS[ev.sourceType]?.ar
                                : SOURCE_TYPE_LABELS[ev.sourceType]?.en}
                            </div>
                            {ev.linkedEntityType && (
                              <div className="text-[10px] font-mono text-slate-600">
                                {ev.linkedEntityType}: {ev.linkedEntityId}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top whitespace-nowrap">
                            <span
                              className={`text-xs font-semibold ${
                                ev.verificationStatus === 'VERIFIED'
                                  ? 'text-emerald-800'
                                  : ev.verificationStatus === 'NEEDS_FOLLOWUP'
                                    ? 'text-amber-800'
                                    : 'text-slate-700'
                              }`}
                            >
                              {isAr
                                ? EVIDENCE_STATUS_LABELS[ev.verificationStatus].ar
                                : EVIDENCE_STATUS_LABELS[ev.verificationStatus].en}
                            </span>
                            {ev.verifiedAt && (
                              <div className="text-[10px] font-mono text-slate-600 mt-0.5">
                                {formatDateTimeEn(ev.verifiedAt, isAr)}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 align-top text-end whitespace-nowrap">
                            {isQaOfficer ? (
                              <div className="inline-flex items-center gap-1.5">
                                {ev.verificationStatus !== 'VERIFIED' && (
                                  <button
                                    type="button"
                                    onClick={() => handleUpdateEvidenceStatus(ev.id, 'VERIFIED')}
                                    className="rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                                  >
                                    {isAr ? 'اعتماد' : 'Verify'}
                                  </button>
                                )}
                                {ev.verificationStatus !== 'NEEDS_FOLLOWUP' && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleUpdateEvidenceStatus(ev.id, 'NEEDS_FOLLOWUP')
                                    }
                                    className="rounded border border-amber-600 bg-amber-50 px-2 py-1 text-[11px] font-medium text-amber-900 hover:bg-amber-100"
                                  >
                                    {isAr ? 'متابعة' : 'Follow-Up'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDeleteEvidence(ev.id)}
                                  title={isAr ? 'حذف' : 'Delete'}
                                  aria-label={isAr ? 'حذف الدليل' : 'Delete evidence item'}
                                  className="rounded border border-slate-300 bg-white p-1 text-slate-600 hover:text-red-700 hover:border-red-300"
                                >
                                  <Trash2 aria-hidden="true" className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ) : (
                              <span className="text-[11px] text-slate-500">—</span>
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
        </div>
      )}

      {/* ========================================================== */}
      {/* TAB 3: SURVEYS PUBLISHER & ANALYTICS                       */}
      {/* ========================================================== */}
      {subTab === 'surveys' && (
        <div className="space-y-6">
          {!isQaOfficer && <ActiveSurveysSection compactOnEmpty onSubmitted={loadSurveys} />}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'منصة تصميم ونشر وتحليل استبيانات ضمان الجودة'
                  : 'Survey Publishing & Live Response Analytics'}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {isAr
                  ? 'تُوجَّه الاستبيانات للطلبة أو أعضاء هيئة التدريس وتُربط نتائجها تلقائياً بمعايير مركز ضمان الجودة.'
                  : 'Target published questionnaires to students or faculty and convert findings into accredited evidence.'}
              </p>
            </div>
            {isQaOfficer && (
              <button
                type="button"
                onClick={() => setBuilderOpen((v) => !v)}
                className="btn-brand inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>
                  {builderOpen
                    ? isAr
                      ? 'إغلاق منشئ الاستبيان'
                      : 'Close Builder'
                    : isAr
                      ? 'إنشاء ونشر استبيان جديد'
                      : 'Create & Publish Survey'}
                </span>
              </button>
            )}
          </div>

          {/* Survey Builder Form */}
          {builderOpen && isQaOfficer && (
            <form
              onSubmit={handleCreateSurvey}
              className="rounded-lg border border-slate-300 bg-white p-5 space-y-4"
            >
              <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-200 pb-2.5">
                {isAr ? 'نموذج إعداد استبيان جودة جديد' : 'New Quality Assurance Survey Builder'}
              </h3>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-srv-title-ar" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'عنوان الاستبيان (بالعربية)' : 'Survey Title (Arabic)'}
                  </label>
                  <input
                    id="qa-srv-title-ar"
                    type="text"
                    required
                    value={srvTitleAr}
                    onChange={(e) => setSrvTitleAr(e.target.value)}
                    placeholder={isAr ? 'عنوان الاستبيان بالعربية' : 'Arabic survey title'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="qa-srv-title-en" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'عنوان الاستبيان (بالإنجليزية)' : 'Survey Title (English)'}
                  </label>
                  <input
                    id="qa-srv-title-en"
                    type="text"
                    required
                    value={srvTitleEn}
                    onChange={(e) => setSrvTitleEn(e.target.value)}
                    placeholder="Graduate Course Evaluation Survey"
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label htmlFor="qa-srv-audience" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'الفئة المستهدفة' : 'Target Audience'}
                  </label>
                  <select
                    id="qa-srv-audience"
                    value={srvAudience}
                    onChange={(e) => setSrvAudience(e.target.value as QaSurveyAudience)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    <option value="STUDENTS">{SURVEY_AUDIENCE_LABELS.STUDENTS[isAr ? 'ar' : 'en']}</option>
                    <option value="FACULTY">{SURVEY_AUDIENCE_LABELS.FACULTY[isAr ? 'ar' : 'en']}</option>
                    <option value="ALL">{SURVEY_AUDIENCE_LABELS.ALL[isAr ? 'ar' : 'en']}</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="qa-srv-category" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'تصنيف الاستبيان' : 'Purpose Category'}
                  </label>
                  <select
                    id="qa-srv-category"
                    value={srvCategory}
                    onChange={(e) => setSrvCategory(e.target.value as QaSurveyCategory)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    {(Object.keys(SURVEY_CATEGORY_LABELS) as QaSurveyCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {isAr ? SURVEY_CATEGORY_LABELS[cat].ar : SURVEY_CATEGORY_LABELS[cat].en}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="qa-srv-standard" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'معيار الاعتماد المرتبط' : 'Linked NCQAAA Standard'}
                  </label>
                  <select
                    id="qa-srv-standard"
                    value={srvStandard}
                    onChange={(e) => setSrvStandard(e.target.value as QaStandardCode)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs bg-white"
                  >
                    {ALL_STANDARD_CODES.map((code) => (
                      <option key={code} value={code}>
                        {QA_STANDARD_LABELS[code].code} —{' '}
                        {isAr ? QA_STANDARD_LABELS[code].ar : QA_STANDARD_LABELS[code].en}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="qa-srv-desc-ar" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'وصف وتعليمات المشاركين (عربي)' : 'Instructions (Arabic)'}
                  </label>
                  <textarea
                    id="qa-srv-desc-ar"
                    rows={2}
                    value={srvDescAr}
                    onChange={(e) => setSrvDescAr(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="qa-srv-desc-en" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'وصف وتعليمات المشاركين (إنجليزي)' : 'Instructions (English)'}
                  </label>
                  <textarea
                    id="qa-srv-desc-en"
                    rows={2}
                    value={srvDescEn}
                    onChange={(e) => setSrvDescEn(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              {/* Dynamic Questions List */}
              <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-900">
                    {isAr
                      ? `فقرات وأسئلة الاستبيان (${formatNumberEn(srvQuestions.length)})`
                      : `Survey Questions (${formatNumberEn(srvQuestions.length)})`}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSrvQuestions((prev) => [
                        ...prev,
                        {
                          questionType: 'LIKERT_5',
                          promptAr: '',
                          promptEn: '',
                          isRequired: true,
                        },
                      ])
                    }
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{isAr ? 'إضافة سؤال' : 'Add Question'}</span>
                  </button>
                </div>

                {srvQuestions.map((q, idx) => (
                  <div
                    key={idx}
                    className="rounded-md border border-slate-200 bg-white p-3 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-semibold text-slate-600">
                        #{formatNumberEn(idx + 1)}
                      </span>
                      <div className="flex items-center gap-2">
                        <select
                          value={q.questionType}
                          aria-label={isAr ? `نوع السؤال ${idx + 1}` : `Question ${idx + 1} type`}
                          onChange={(e) =>
                            setSrvQuestions((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      questionType: e.target.value as QaSurveyQuestionType,
                                    }
                                  : item
                              )
                            )
                          }
                          className="rounded border border-slate-300 px-2 py-1 text-[11px] bg-white"
                        >
                          <option value="LIKERT_5">
                            {isAr ? 'مقياس ليكرت (1 إلى 5)' : 'Likert Scale (1–5)'}
                          </option>
                          <option value="YES_NO">{isAr ? 'نعم / لا' : 'Yes / No'}</option>
                          <option value="TEXT">{isAr ? 'إجابة نصية مفتوحة' : 'Open Text'}</option>
                        </select>
                        <label className="flex items-center gap-1 text-[11px] text-slate-600">
                          <input
                            type="checkbox"
                            checked={q.isRequired}
                            onChange={(e) =>
                              setSrvQuestions((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, isRequired: e.target.checked } : item
                                )
                              )
                            }
                          />
                          <span>{isAr ? 'إلزامي' : 'Required'}</span>
                        </label>
                        {srvQuestions.length > 1 && (
                          <button
                            type="button"
                            onClick={() =>
                              setSrvQuestions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            className="text-red-600 hover:underline text-[11px]"
                          >
                            {isAr ? 'إزالة' : 'Remove'}
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <input
                        type="text"
                        required
                        value={q.promptAr}
                        aria-label={isAr ? `نص السؤال ${idx + 1} بالعربية` : `Question ${idx + 1} Arabic prompt`}
                        onChange={(e) =>
                          setSrvQuestions((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, promptAr: e.target.value } : item
                            )
                          )
                        }
                        placeholder={isAr ? 'نص السؤال بالعربية...' : 'Question prompt (Arabic)...'}
                        className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                      <input
                        type="text"
                        required
                        value={q.promptEn}
                        aria-label={isAr ? `نص السؤال ${idx + 1} بالإنجليزية` : `Question ${idx + 1} English prompt`}
                        onChange={(e) =>
                          setSrvQuestions((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, promptEn: e.target.value } : item
                            )
                          )
                        }
                        placeholder={
                          isAr ? 'نص السؤال بالإنجليزية...' : 'Question prompt (English)...'
                        }
                        className="rounded border border-slate-300 px-2.5 py-1.5 text-xs"
                      />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700">
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={srvAnonymous}
                      onChange={(e) => setSrvAnonymous(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{isAr ? 'استبيان سري (إخفاء هوية المجيبين)' : 'Anonymous Responses'}</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={srvPublishNow}
                      onChange={(e) => setSrvPublishNow(e.target.checked)}
                      className="rounded border-slate-300"
                    />
                    <span>{isAr ? 'نشر مباشر فور الحفظ' : 'Publish Immediately'}</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingSurvey}
                  className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {savingSurvey
                      ? isAr
                        ? 'جاري الحفظ...'
                        : 'Saving...'
                      : srvPublishNow
                        ? isAr
                          ? 'حفظ ونشر الاستبيان'
                          : 'Save & Publish Survey'
                        : isAr
                          ? 'حفظ كمسودة'
                          : 'Save as Draft'}
                  </span>
                </button>
              </div>
            </form>
          )}

          {/* Surveys Split Grid: Directory + Live Analytics */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Survey List */}
            <div className="lg:col-span-5 rounded-lg border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 text-xs font-semibold text-slate-900">
                {isAr ? 'قائمة الاستبيانات' : 'Surveys Directory'}
              </div>
              {surveysLoading ? (
                <div className="p-6 text-center text-xs text-slate-500">
                  {isAr ? 'جاري التحميل...' : 'Loading surveys...'}
                </div>
              ) : (
                <div className="divide-y divide-slate-200">
                  {surveys.map((srv) => {
                    const selected = selectedSurveyId === srv.id;
                    return (
                      <div
                        key={srv.id}
                        className={`p-4 transition-colors space-y-2 ${
                          selected ? 'bg-emerald-50/50' : 'hover:bg-slate-50'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedSurveyId(srv.id)}
                          aria-pressed={selected}
                          className="w-full text-start space-y-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                        >
                          <div className="flex items-center justify-between gap-2 text-[11px]">
                            <span className="font-mono font-semibold text-slate-700">{srv.code}</span>
                            <span
                              className={`font-semibold ${
                                srv.status === 'PUBLISHED'
                                  ? 'text-emerald-800'
                                  : srv.status === 'CLOSED'
                                    ? 'text-slate-500'
                                    : 'text-amber-800'
                              }`}
                            >
                              {srv.status === 'PUBLISHED'
                                ? isAr
                                  ? 'منشور ونشط'
                                  : 'Published'
                                : srv.status === 'CLOSED'
                                  ? isAr
                                    ? 'مغلق'
                                    : 'Closed'
                                  : isAr
                                    ? 'مسودة'
                                    : 'Draft'}
                            </span>
                          </div>
                          <div className="text-xs font-semibold text-slate-900">
                            {isAr ? srv.titleAr : srv.titleEn}
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                            <span>
                              {isAr
                                ? SURVEY_AUDIENCE_LABELS[srv.targetAudience].ar
                                : SURVEY_AUDIENCE_LABELS[srv.targetAudience].en}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatNumberEn(srv.responseCount)} /{' '}
                              {formatNumberEn(srv.eligiblePopulationCount)} (
                              {formatNumberEn(srv.responseRatePct)}%)
                            </span>
                          </div>
                        </button>

                        {isQaOfficer && (
                          <div className="flex flex-wrap gap-2 pt-1">
                            {srv.status !== 'PUBLISHED' && (
                              <button
                                type="button"
                                onClick={() => handleSurveyStatusChange(srv.id, 'PUBLISHED')}
                                className="rounded border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100"
                              >
                                {srv.status === 'CLOSED'
                                  ? isAr
                                    ? 'إعادة النشر'
                                    : 'Reopen'
                                  : isAr
                                    ? 'نشر الاستبيان'
                                    : 'Publish'}
                              </button>
                            )}
                            {srv.status === 'PUBLISHED' && (
                              <button
                                type="button"
                                onClick={() => handleSurveyStatusChange(srv.id, 'CLOSED')}
                                className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                              >
                                {isAr ? 'إغلاق' : 'Close'}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Live Analytics Panel */}
            <div className="lg:col-span-7 rounded-lg border border-slate-200 bg-white p-5 space-y-5">
              {analyticsLoading || !analytics ? (
                <div className="py-12 text-center text-xs text-slate-500">
                  {isAr
                    ? 'اختر استبياناً لاستعراض التحليل الإحصائي...'
                    : 'Select a survey to view live response analytics...'}
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
                    <div>
                      <div className="text-[11px] font-mono text-slate-500">
                        {analytics.survey.code} ·{' '}
                        {QA_STANDARD_LABELS[analytics.survey.linkedStandardCode]?.code}
                      </div>
                      <h3 className="text-sm font-semibold text-slate-900 mt-0.5">
                        {isAr ? analytics.survey.titleAr : analytics.survey.titleEn}
                      </h3>
                    </div>

                    {isQaOfficer && (
                      <button
                        type="button"
                        onClick={handleCiteSurveyFinding}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                      >
                        <BookMarked className="w-3.5 h-3.5" />
                        <span>
                          {isAr
                            ? 'توثيق النتيجة كدليل جودة'
                            : 'Cite Finding as Evidence'}
                        </span>
                      </button>
                    )}
                  </div>

                  {/* Survey KPI Row */}
                  <div className="grid grid-cols-3 gap-3">
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'إجمالي المشاركات' : 'Responses'}
                      </div>
                      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                        {formatNumberEn(analytics.totalResponses)} /{' '}
                        {formatNumberEn(analytics.eligiblePopulationCount)}
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'معدل الاستجابة' : 'Response Rate'}
                      </div>
                      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
                        {formatNumberEn(analytics.responseRatePct)}%
                      </div>
                    </div>
                    <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3">
                      <div className="text-[11px] text-slate-500">
                        {isAr ? 'المتوسط العام (/ 5.0)' : 'Likert Mean (/ 5.0)'}
                      </div>
                      <div className="mt-1 text-lg font-bold font-mono tabular-nums text-emerald-800">
                        {analytics.overallMeanScore !== null
                          ? formatNumberEn(analytics.overallMeanScore)
                          : '—'}
                      </div>
                    </div>
                  </div>

                  {/* Per Question Breakdown */}
                  <div className="space-y-4">
                    {analytics.questionStats.map((qs) => (
                      <div
                        key={qs.questionId}
                        className="rounded-lg border border-slate-200 p-4 space-y-2.5"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="text-xs font-semibold text-slate-900">
                            <span className="font-mono text-slate-500 me-1.5">
                              {formatNumberEn(qs.orderIndex)}.
                            </span>
                            <span>{isAr ? qs.promptAr : qs.promptEn}</span>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                            {formatNumberEn(qs.answeredCount)}{' '}
                            {isAr ? 'إجابة' : 'answers'}
                          </span>
                        </div>

                        {qs.questionType === 'LIKERT_5' && (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                              <span className="text-emerald-800 font-semibold">
                                {isAr ? 'المتوسط:' : 'Mean:'}{' '}
                                {qs.meanScore !== null ? `${formatNumberEn(qs.meanScore)} / 5` : '—'}
                              </span>
                              <span className="text-slate-600">
                                {isAr ? 'نسبة الرضا (≥4):' : 'Satisfaction (≥4):'}{' '}
                                {qs.satisfactionPct !== null
                                  ? `${formatNumberEn(qs.satisfactionPct)}%`
                                  : '—'}
                              </span>
                            </div>
                            <div className="grid grid-cols-5 gap-2 text-center text-[11px] font-mono tabular-nums">
                              {[
                                { k: 1, cnt: qs.likertDistribution.rating1 },
                                { k: 2, cnt: qs.likertDistribution.rating2 },
                                { k: 3, cnt: qs.likertDistribution.rating3 },
                                { k: 4, cnt: qs.likertDistribution.rating4 },
                                { k: 5, cnt: qs.likertDistribution.rating5 },
                              ].map((b) => (
                                <div
                                  key={b.k}
                                  className="rounded border border-slate-200 bg-slate-50 py-1.5"
                                >
                                  <div className="text-slate-500">{formatNumberEn(b.k)}★</div>
                                  <div className="font-bold text-slate-900">
                                    {formatNumberEn(b.cnt)}
                                  </div>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        {qs.questionType === 'YES_NO' && (
                          <div className="flex items-center gap-4 text-xs font-mono tabular-nums">
                            <span className="text-emerald-800 font-semibold">
                              {isAr ? 'نعم:' : 'Yes:'} {formatNumberEn(qs.yesCount)} (
                              {qs.yesPct !== null ? `${formatNumberEn(qs.yesPct)}%` : '—'})
                            </span>
                            <span className="text-slate-600">
                              {isAr ? 'لا:' : 'No:'} {formatNumberEn(qs.noCount)}
                            </span>
                          </div>
                        )}

                        {qs.questionType === 'TEXT' && (
                          <div className="space-y-1.5">
                            {qs.textComments.length === 0 ? (
                              <div className="text-[11px] text-slate-600">
                                {isAr ? 'لا توجد تعليقات نصية بعد.' : 'No text comments yet.'}
                              </div>
                            ) : (
                              qs.textComments.map((tc, i) => (
                                <div
                                  key={i}
                                  className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
                                >
                                  <p>{tc.text}</p>
                                  <div className="text-[10px] font-mono text-slate-600 mt-1">
                                    {formatDateTimeEn(tc.submittedAt, isAr)}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ========================================================== */}
      {/* TAB 4: NCQAAA CENTER REPORTS GENERATOR                     */}
      {/* ========================================================== */}
      {subTab === 'reports' && (
        <div className="space-y-6">
          {/* 4 Report Package Selector Cards */}
          <div className="no-print grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
            {REPORT_CATALOG.map((rc) => {
              const active = selectedReportType === rc.type;
              return (
                <button
                  key={rc.type}
                  type="button"
                  onClick={() => setSelectedReportType(rc.type)}
                  className={`rounded-lg border p-4 text-start transition-colors space-y-1.5 ${
                    active
                      ? 'border-emerald-800 bg-emerald-50/70'
                      : 'border-slate-200 bg-white hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className={active ? 'text-emerald-900 font-bold' : 'text-slate-500'}>
                      {rc.code}
                    </span>
                    <BarChart3 aria-hidden="true" className={`w-3.5 h-3.5 ${active ? 'text-emerald-800' : 'text-slate-600'}`} />
                  </div>
                  <div className="text-xs font-semibold text-slate-900">
                    {isAr ? rc.titleAr : rc.titleEn}
                  </div>
                  <p className="text-[11px] text-slate-600 leading-snug">
                    {isAr ? rc.descAr : rc.descEn}
                  </p>
                </button>
              );
            })}
          </div>

          {/* Report Preview & Export Bar */}
          {!canGenerateQaReports ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-6 text-center text-xs text-amber-900">
              {isAr
                ? 'إصدار وتصدير تقارير مركز ضمان الجودة يتطلب صلاحية QA_REPORTS_GENERATE (مراقب الجودة والاعتماد أو القيادة الأكاديمية المخولة).'
                : 'Generating NCQAAA reports requires QA_REPORTS_GENERATE (QA Officer or authorized academic leadership).'}
            </div>
          ) : reportLoading || !reportData ? (
            <div className="rounded-lg border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
              {isAr
                ? 'جاري تجميع بيانات تقرير مركز ضمان الجودة...'
                : 'Compiling NCQAAA Quality Assurance report data...'}
            </div>
          ) : (
            <div className="space-y-4">
              <div className="no-print rounded-lg border border-slate-200 bg-white px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5 min-w-0">
                  <div className="text-xs font-semibold text-slate-900">
                    {isAr ? reportData.titleAr : reportData.titleEn}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {reportData.serialNo} · SHA-256: {reportData.sha256Digest.slice(0, 18)}…
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleDownloadCsv}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadJson}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>JSON</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setReportPreviewOpen(true)}
                    className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium whitespace-nowrap"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>
                      {isAr ? 'معاينة وطباعة A4 (PDF)' : 'Print Preview (A4 PDF)'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Embedded Executive Sheet Preview */}
              <div className="no-print rounded-lg border border-slate-200 bg-white p-6">
                <QaCenterReportPrintSheet
                  report={reportData}
                  isAr={isAr}
                  visualIdentity={visualIdentity}
                  previewMode={true}
                />
              </div>

              {/* Dedicated Print DOM Node */}
              {reportPrintActive && (
                <QaCenterReportPrintSheet
                  report={reportData}
                  isAr={isAr}
                  visualIdentity={visualIdentity}
                  includedSections={reportPrintSections}
                  previewMode={false}
                />
              )}

              {/* A4 Print Preview Modal */}
              <PrintPreviewModal
                isOpen={reportPreviewOpen}
                onClose={() => {
                  setReportPreviewOpen(false);
                  setReportPrintActive(false);
                }}
                onPrint={() => {
                  setReportPrintActive(true);
                  window.requestAnimationFrame(() => {
                    window.requestAnimationFrame(() => {
                      window.print();
                    });
                  });
                }}
                title={isAr ? reportData.titleAr : reportData.titleEn}
                subtitle={`${reportData.serialNo} · ${reportData.decreeRef}`}
                isAr={isAr}
                sections={reportSectionOptions}
                includedSections={reportPrintSections}
                onToggleSection={(id) =>
                  setReportPrintSections((prev) => ({
                    ...prev,
                    [id as QaReportSectionId]: prev[id as QaReportSectionId] === false,
                  }))
                }
                onSelectAll={() =>
                  setReportPrintSections({
                    letterhead: true,
                    kpis: true,
                    standards: true,
                    programs: true,
                    surveys: true,
                    auditIntegrity: true,
                    citations: true,
                    recommendations: true,
                    signoff: true,
                    pageNumbers: true,
                  })
                }
                onResetDefault={() => setReportPrintSections(DEFAULT_QA_REPORT_SECTIONS)}
                pageSummaryText={reportData.serialNo}
              >
                <QaCenterReportPrintSheet
                  report={reportData}
                  isAr={isAr}
                  visualIdentity={visualIdentity}
                  includedSections={reportPrintSections}
                  previewMode={true}
                />
              </PrintPreviewModal>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
