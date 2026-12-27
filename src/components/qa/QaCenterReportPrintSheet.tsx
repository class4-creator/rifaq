import React from 'react';
import { DEGREE_TRACK_LABELS, QA_STANDARD_LABELS, ROLE_LABELS } from '../../i18n/translations';
import { QaNcqaReportPayload, VisualIdentityConfig } from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { OFFICIAL_SIGNATORIES } from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type QaReportSectionId =
  | 'letterhead'
  | 'kpis'
  | 'standards'
  | 'programs'
  | 'surveys'
  | 'auditIntegrity'
  | 'citations'
  | 'recommendations'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_QA_REPORT_SECTIONS: Record<QaReportSectionId, boolean> = {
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
};

interface QaCenterReportPrintSheetProps {
  report: QaNcqaReportPayload;
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  includedSections?: Partial<Record<QaReportSectionId, boolean>>;
  previewMode?: boolean;
}

export const QaCenterReportPrintSheet: React.FC<QaCenterReportPrintSheetProps> = ({
  report,
  isAr,
  visualIdentity,
  includedSections,
  previewMode = false,
}) => {
  const show = (key: QaReportSectionId) => includedSections?.[key] !== false;
  const k = report.overviewKpis;

  const formattedGenerated = formatDateTimeEn(report.generatedAt, isAr, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });

  const actorRoleLabel = isAr
    ? ROLE_LABELS[report.generatedByRole]?.ar || report.generatedByRole
    : ROLE_LABELS[report.generatedByRole]?.en || report.generatedByRole;

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={
        previewMode
          ? 'relative overflow-hidden text-slate-900 space-y-5'
          : 'batch-print-only print-only-sheet relative overflow-hidden text-slate-900 space-y-5'
      }
    >
      <DynamicPrintWatermark
        identity={visualIdentity}
        status="CONFIDENTIAL"
        serialNo={report.serialNo}
        referenceNo="NCQAAA"
        issuedAt={report.generatedAt}
        isAr={isAr}
        fixedInPrint={!previewMode}
      />
      {/* Institutional Letterhead */}
      {show('letterhead') && (
        <div className="print-letterhead flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark identity={visualIdentity} size={46} doubleSealRing />
            <div className="space-y-0.5 min-w-0">
              <div className="text-sm font-bold text-slate-900">
                {isAr ? visualIdentity.institutionNameAr : visualIdentity.institutionNameEn}
              </div>
              <div className="text-xs text-slate-700">
                {isAr ? 'مكتب ضمان الجودة وتقييم الأداء — الدراسات العليا' : 'Quality Assurance & Accreditation Office — Graduate Studies'}
              </div>
              <div className="text-[11px] font-medium text-brand">
                {isAr
                  ? 'موجه إلى: المركز الوطني لضمان جودة واعتماد المؤسسات التعليمية والتدريبية (NCQAAA)'
                  : 'Prepared for: National Center for Quality Assurance & Accreditation (NCQAAA)'}
              </div>
            </div>
          </div>

          <div className="text-end text-[11px] space-y-0.5 shrink-0 font-mono">
            <div className="font-bold text-xs text-slate-900">{report.serialNo}</div>
            <div className="text-slate-600">{formattedGenerated}</div>
            <div className="text-slate-500">
              SHA-256: {report.sha256Digest.slice(0, 14)}…
            </div>
          </div>
        </div>
      )}

      {/* Report Title Banner */}
      <div className="print-avoid-break rounded-md border border-slate-300 bg-slate-50 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-sm font-bold text-slate-900">
            {isAr ? report.titleAr : report.titleEn}
          </h1>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {isAr
              ? `أُعد بواسطة: ${report.generatedByNameAr} (${actorRoleLabel})`
              : `Prepared by: ${report.generatedByNameEn} (${actorRoleLabel})`}
          </p>
        </div>
        <div className="text-[11px] font-mono text-slate-700">
          {report.decreeRef}
        </div>
      </div>

      {/* Institutional KPIs */}
      {show('kpis') && (
        <div className="print-kpi-grid grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div className="print-kpi-card rounded border border-slate-300 bg-white p-3">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'جاهزية أدلة الجودة' : 'Verified Evidence'}
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {formatNumberEn(k.evidenceVerified)} / {formatNumberEn(k.evidenceTotal)} (
              {formatNumberEn(k.evidenceReadinessPct)}%)
            </div>
          </div>
          <div className="print-kpi-card rounded border border-slate-300 bg-white p-3">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'نسبة النجاح / المعدل العام' : 'Course Pass / Mean GPA'}
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {k.coursePassRatePct !== null ? `${formatNumberEn(k.coursePassRatePct)}%` : '—'} ·{' '}
              {k.meanGpa !== null ? `${formatNumberEn(k.meanGpa)}%` : '—'}
            </div>
          </div>
          <div className="print-kpi-card rounded border border-slate-300 bg-white p-3">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'الامتثال للاستلال (<20%)' : 'Plagiarism Compliance'}
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {k.plagiarismCompliantPct !== null
                ? `${formatNumberEn(k.plagiarismCompliantPct)}%`
                : '—'}{' '}
              ({formatNumberEn(k.thesesTotal)})
            </div>
          </div>
          <div className="print-kpi-card rounded border border-slate-300 bg-white p-3">
            <div className="text-[11px] text-slate-500">
              {isAr ? 'مؤشر رضا الاستبيانات' : 'Survey Satisfaction Mean'}
            </div>
            <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900">
              {k.overallSurveyMean !== null
                ? `${formatNumberEn(k.overallSurveyMean)} / 5.0`
                : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Standards Readiness Table */}
      {show('standards') && (
        <div className="print-avoid-break space-y-2">
          <h2 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
            {isAr
              ? 'أولاً: مصفوفة جاهزية معايير مركز ضمان الجودة والاعتماد'
              : '1. NCQAAA Quality Standards & Evidence Readiness Matrix'}
          </h2>
          <table className="print-table w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-start">
                  {isAr ? 'المعيار' : 'Standard'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'الإجمالي' : 'Total'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'موثق' : 'Verified'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'قيد المراجعة' : 'Collected'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'متابعة' : 'Follow-Up'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'نسبة الجاهزية' : 'Readiness %'}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.standardsBreakdown.map((st) => {
                const meta = QA_STANDARD_LABELS[st.standardCode];
                return (
                  <tr key={st.standardCode}>
                    <td className="border border-slate-300 px-2.5 py-1.5 font-medium">
                      <span className="font-mono text-slate-600 me-1.5">{meta.code}</span>
                      <span>{isAr ? meta.ar : meta.en}</span>
                    </td>
                    <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(st.totalEvidence)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums font-semibold">
                      {formatNumberEn(st.verifiedCount)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(st.collectedCount)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                      {formatNumberEn(st.needsFollowupCount)}
                    </td>
                    <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums font-semibold">
                      {formatNumberEn(st.readinessPct)}%
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {/* Program Academic KPIs Table */}
      {show('programs') && (
        <div className="print-avoid-break space-y-2">
          <h2 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
            {isAr
              ? 'ثانياً: مؤشرات الأداء الأكاديمي حسب برامج الدراسات العليا'
              : '2. Graduate Programs Academic Performance KPIs'}
          </h2>
          <table className="print-table w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-start">
                  {isAr ? 'البرنامج العلمي' : 'Program'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-start">
                  {isAr ? 'المسار' : 'Track'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'الطلبة' : 'Students'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'مرحلة البحث' : 'Research'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'الخريجون' : 'Graduated'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'متوسط المعدل' : 'Mean GPA'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'نسبة النجاح' : 'Pass Rate'}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.programMetrics.map((pm) => (
                <tr key={pm.programId}>
                  <td className="border border-slate-300 px-2.5 py-1.5">
                    <span className="font-mono text-slate-600 me-1.5">{pm.code}</span>
                    <span>{isAr ? pm.nameAr : pm.nameEn}</span>
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5">
                    {isAr
                      ? DEGREE_TRACK_LABELS[pm.degreeTrack]?.ar
                      : DEGREE_TRACK_LABELS[pm.degreeTrack]?.en}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {formatNumberEn(pm.totalStudents)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {formatNumberEn(pm.activeResearch)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {formatNumberEn(pm.graduated)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {pm.meanGpa !== null ? `${formatNumberEn(pm.meanGpa)}%` : '—'}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {pm.passRatePct !== null ? `${formatNumberEn(pm.passRatePct)}%` : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Stakeholder Surveys Table */}
      {show('surveys') && (
        <div className="print-avoid-break space-y-2">
          <h2 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
            {isAr
              ? 'ثالثاً: ملخص نتائج الاستبيانات ومؤشرات الرضا'
              : '3. Stakeholder Survey Results & Satisfaction Summary'}
          </h2>
          <table className="print-table w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-start">
                  {isAr ? 'الرمز والعنوان' : 'Survey Code & Title'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'الفئة' : 'Audience'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'الحالة' : 'Status'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'المشاركون' : 'Responses'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'نسبة الاستجابة' : 'Rate %'}
                </th>
                <th scope="col" className="border border-slate-300 px-2.5 py-1.5 text-center">
                  {isAr ? 'متوسط التقييم (/5)' : 'Mean (/5)'}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.surveySummaries.map((s) => (
                <tr key={s.id}>
                  <td className="border border-slate-300 px-2.5 py-1.5">
                    <span className="font-mono text-slate-600 me-1.5">{s.code}</span>
                    <span>{isAr ? s.titleAr : s.titleEn}</span>
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono">
                    {s.targetAudience}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono">
                    {s.status}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {formatNumberEn(s.responseCount)} / {formatNumberEn(s.eligiblePopulationCount)}
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums">
                    {formatNumberEn(s.responseRatePct)}%
                  </td>
                  <td className="border border-slate-300 px-2.5 py-1.5 text-center font-mono tabular-nums font-semibold">
                    {s.meanScore !== null ? formatNumberEn(s.meanScore) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Governance & Audit Integrity */}
      {show('auditIntegrity') && (
        <div className="print-avoid-break rounded border border-slate-300 bg-slate-50 p-3 space-y-2">
          <h2 className="text-xs font-bold text-slate-900">
            {isAr
              ? 'رابعاً: مؤشرات الحوكمة وسلامة السجلات والتحقق التشفيري'
              : '4. Governance, Audit Immutability & Cryptographic Integrity'}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div>
              <span className="text-slate-500 block">
                {isAr ? 'إجمالي سجلات التدقيق' : 'Immutable AuditLogs'}
              </span>
              <span className="font-mono font-semibold">
                {formatNumberEn(report.auditIntegrity.totalAuditLogs)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">
                {isAr ? 'حماية المنع (SQLite Triggers)' : 'Immutability Triggers'}
              </span>
              <span className="font-mono font-semibold">
                {report.auditIntegrity.immutableTriggersActive
                  ? isAr
                    ? 'مفعلة (2/2)'
                    : 'Active (2/2)'
                  : `${report.auditIntegrity.activeTriggersCount}/2`}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">
                {isAr ? 'الوثائق الموثقة (QR)' : 'Active Verified Docs'}
              </span>
              <span className="font-mono font-semibold">
                {formatNumberEn(report.auditIntegrity.verifiedDocumentsCount)}
              </span>
            </div>
            <div>
              <span className="text-slate-500 block">
                {isAr ? 'حسابات مفعلة بـ MFA' : 'MFA-Enrolled Users'}
              </span>
              <span className="font-mono font-semibold">
                {formatNumberEn(report.auditIntegrity.mfaVerifiedUsersCount)}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Evidence Citations List */}
      {show('citations') && (
        <div className="space-y-2">
          <h2 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
            {isAr
              ? `خامساً: سجل الاستشهادات والأدلة الموثقة (${formatNumberEn(report.evidenceCitations.length)})`
              : `5. Cited Evidence & System References (${formatNumberEn(report.evidenceCitations.length)})`}
          </h2>
          <table className="print-table w-full border-collapse border border-slate-300 text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th scope="col" className="border border-slate-300 px-2 py-1.5 text-start">
                  {isAr ? 'المؤشر' : 'Criterion'}
                </th>
                <th scope="col" className="border border-slate-300 px-2 py-1.5 text-start">
                  {isAr ? 'المرجع / الاستشهاد' : 'Citation Ref'}
                </th>
                <th scope="col" className="border border-slate-300 px-2 py-1.5 text-start">
                  {isAr ? 'بيان الدليل' : 'Evidence Description'}
                </th>
                <th scope="col" className="border border-slate-300 px-2 py-1.5 text-center">
                  {isAr ? 'الحالة' : 'Status'}
                </th>
              </tr>
            </thead>
            <tbody>
              {report.evidenceCitations.map((ev) => (
                <tr key={ev.id}>
                  <td className="border border-slate-300 px-2 py-1.5 font-mono">
                    {QA_STANDARD_LABELS[ev.standardCode]?.code} · {ev.criterionRef}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 font-mono">
                    {ev.citationRef}
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5">
                    <div className="font-semibold">{isAr ? ev.titleAr : ev.titleEn}</div>
                    <div className="text-[10px] text-slate-600 mt-0.5">
                      {isAr ? ev.summaryAr : ev.summaryEn}
                    </div>
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5 text-center font-mono">
                    {ev.verificationStatus}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Automated Recommendations */}
      {show('recommendations') && (
        <div className="print-avoid-break rounded border border-slate-300 bg-white p-3 space-y-1.5">
          <h2 className="text-xs font-bold text-slate-900">
            {isAr
              ? 'سادساً: التوصيات الآلية وخطة التحسين المستمر'
              : '6. Data-Driven Quality Improvement Recommendations'}
          </h2>
          <ul className="list-disc ps-5 space-y-1 text-xs text-slate-800">
            {(isAr ? report.recommendationsAr : report.recommendationsEn).map((rec, idx) => (
              <li key={idx}>{rec}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Official Sign-Off */}
      {show('signoff') && (
        <div className="print-signature-block grid grid-cols-3 gap-4 border-t border-slate-400 pt-4 text-xs text-slate-700">
          <div>
            <div className="font-semibold text-slate-900">
              {isAr ? 'مراقب الجودة والاعتماد' : 'Quality Assurance Officer'}
            </div>
            <div className="mt-6 border-b border-slate-400 w-40" />
          </div>
          <div>
            <div className="font-semibold text-slate-900">
              {isAr ? 'مدير إدارة الدراسات العليا' : 'Director of Graduate Studies'}
            </div>
            <div className="text-[11px] text-slate-600 mt-0.5">
              {isAr ? OFFICIAL_SIGNATORIES.gradDirector.nameAr : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
            </div>
            <div className="mt-5 border-b border-slate-400 w-40" />
          </div>
          <div>
            <div className="font-semibold text-slate-900">
              {isAr ? 'وكيل الجامعة للشؤون العلمية' : 'VP for Academic Affairs'}
            </div>
            <div className="mt-6 border-b border-slate-400 w-40" />
          </div>
        </div>
      )}
    </div>
  );
};
