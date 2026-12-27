import React from 'react';
import {
  COMMITTEE_ROLE_LABELS,
  DEGREE_TRACK_LABELS,
  GRADE_STATUS_LABELS,
  LIFECYCLE_LABELS,
  REPORT_FORM_LABELS,
  VERDICT_LABELS,
} from '../../i18n/translations';
import {
  GraduatedArchiveDossier,
  ReportFormType,
  VisualIdentityConfig,
} from '../../types/sis';
import { formatDateEn, formatDateTimeEn, formatNumberEn, toEnglishDigits } from '../../utils/numbers';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

export type ArchivePrintSectionId =
  | 'letterhead'
  | 'seal'
  | 'identity'
  | 'coursework'
  | 'thesis'
  | 'documents'
  | 'transitions'
  | 'signoff'
  | 'pageNumbers';

export const DEFAULT_ARCHIVE_PRINT_SECTIONS: Record<ArchivePrintSectionId, boolean> = {
  letterhead: true,
  seal: true,
  identity: true,
  coursework: true,
  thesis: true,
  documents: true,
  transitions: true,
  signoff: true,
  pageNumbers: true,
};

interface ArchiveDossierPrintSheetProps {
  dossier: GraduatedArchiveDossier;
  isAr: boolean;
  visualIdentity: VisualIdentityConfig;
  actorName: string;
  actorRoleLabel: string;
  generatedAtIso: string;
  includedSections?: Partial<Record<ArchivePrintSectionId, boolean>>;
  previewMode?: boolean;
}

export const ArchiveDossierPrintSheet: React.FC<ArchiveDossierPrintSheetProps> = ({
  dossier,
  isAr,
  visualIdentity,
  actorName,
  actorRoleLabel,
  generatedAtIso,
  includedSections,
  previewMode = false,
}) => {
  const show = (id: ArchivePrintSectionId) => includedSections?.[id] !== false;
  const { snapshot } = dossier;
  const stu = snapshot.student;
  const trackLabel = isAr
    ? DEGREE_TRACK_LABELS[stu.degreeTrack]?.ar || stu.degreeTrack
    : DEGREE_TRACK_LABELS[stu.degreeTrack]?.en || stu.degreeTrack;

  const formattedGeneratedDate = formatDateEn(generatedAtIso, isAr, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className={previewMode ? 'space-y-4' : 'batch-print-only space-y-4'}
      aria-label={isAr ? 'سجل الأرشيف الأكاديمي الدائم' : 'Permanent Graduate Archive Dossier'}
    >
      <article
        className={
          previewMode
            ? 'relative overflow-hidden rounded border border-slate-300 bg-white p-6 sm:p-8 shadow-sm space-y-4 text-slate-900'
            : 'print-only-sheet relative overflow-hidden space-y-4'
        }
      >
        <DynamicPrintWatermark
          identity={visualIdentity}
          status="ARCHIVE"
          serialNo={dossier.archiveRef}
          referenceNo={stu.registrationNo}
          issuedAt={generatedAtIso}
          isAr={isAr}
          fixedInPrint={!previewMode}
        />
        {show('letterhead') && (
          <header className="print-letterhead flex items-center justify-between gap-4 border-b-2 border-slate-900 pb-3">
            <div className="flex items-center gap-3 min-w-0">
              <BrandMark identity={visualIdentity} size={46} doubleSealRing />
              <div className="space-y-0.5 text-xs min-w-0">
                <p className="text-[11px] font-medium text-slate-600">
                  {isAr ? visualIdentity.ministryLineAr : visualIdentity.ministryLineEn}
                </p>
                <p className="font-bold text-sm text-slate-900">
                  {isAr
                    ? `${visualIdentity.institutionNameAr} — ${visualIdentity.deanshipAr}`
                    : `${visualIdentity.institutionNameEn} — ${visualIdentity.deanshipEn}`}
                </p>
                <p className="text-[11px] text-slate-600">
                  {isAr ? visualIdentity.decreeBadgeAr : visualIdentity.decreeBadgeEn}
                </p>
              </div>
            </div>

            <div className="text-end text-xs space-y-0.5 shrink-0">
              <p className="font-bold text-slate-900">
                {isAr
                  ? 'ملف أرشفة خريج دائم — السجل الأكاديمي الكامل'
                  : 'Permanent Graduate Archive — Complete Academic Dossier'}
              </p>
              <p className="font-mono tabular-nums text-[11px] font-semibold text-slate-900">
                {dossier.archiveRef}
              </p>
              <p className="font-mono tabular-nums text-[10px] text-slate-500">
                {visualIdentity.sealMonogram} · {formattedGeneratedDate}
              </p>
            </div>
          </header>
        )}

        {show('seal') && (
          <section className="print-avoid-break rounded border border-slate-400 bg-slate-50 p-3 text-xs space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-slate-900">
                {isAr
                  ? 'وثيقة محفوظة دائماً ومختومة رقمياً (SHA-256)'
                  : 'Permanently Sealed Record (SHA-256 Integrity Checksum)'}
              </span>
              <span
                className={`font-semibold ${
                  dossier.integrityVerified ? 'text-emerald-800' : 'text-red-700'
                }`}
              >
                {dossier.integrityVerified
                  ? isAr
                    ? 'مطابق وسليم (غير قابل للتعديل)'
                    : 'Integrity Verified (Immutable)'
                  : isAr
                    ? 'تنبيه: تعارض في التوقيع الرقمي'
                    : 'Alert: Checksum Mismatch'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-[11px]">
              <div>
                <span className="text-slate-500">{isAr ? 'تاريخ الأرشفة: ' : 'Archived At: '}</span>
                <span className="font-mono tabular-nums text-slate-900">
                  {formatDateTimeEn(dossier.archivedAt, isAr)}
                </span>
              </div>
              <div>
                <span className="text-slate-500">{isAr ? 'بواسطة: ' : 'Archived By: '}</span>
                <span className="text-slate-900">
                  {isAr ? dossier.archivedByNameAr : dossier.archivedByNameEn}
                </span>
              </div>
              <div>
                <span className="text-slate-500">
                  {isAr ? 'مرجع الحفظ الورقي: ' : 'Physical Box / Location: '}
                </span>
                <span className="font-mono text-slate-900">
                  {dossier.archiveBoxCode || '—'}
                </span>
                {dossier.archiveLocation ? ` · ${dossier.archiveLocation}` : ''}
              </div>
              <div className="truncate">
                <span className="text-slate-500">SHA-256: </span>
                <span className="font-mono text-[10px] text-slate-800">{dossier.snapshotSha256}</span>
              </div>
            </div>
          </section>
        )}

        {show('identity') && (
          <section className="print-profile-strip grid grid-cols-3 gap-x-4 gap-y-2.5 rounded border border-slate-400 bg-white p-3 text-xs">
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'الاسم الكامل للخريج' : 'Graduate Full Name'}
              </div>
              <div className="font-bold text-slate-900">{isAr ? stu.fullNameAr : stu.fullNameEn}</div>
              <div className="text-[10px] text-slate-600">{isAr ? stu.fullNameEn : stu.fullNameAr}</div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'رقم القيد / الرقم الوطني' : 'Reg. No / National ID'}
              </div>
              <div className="font-mono tabular-nums font-semibold text-slate-900">
                {toEnglishDigits(stu.registrationNo)}
              </div>
              <div className="font-mono tabular-nums text-[10px] text-slate-600">
                {toEnglishDigits(stu.nationalId)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'قرار منح الدرجة وتاريخ التخرج' : 'Conferral Decree & Grad Date'}
              </div>
              <div className="font-mono tabular-nums font-semibold text-slate-900">
                {stu.graduationDecreeRef || '—'}
              </div>
              <div className="font-mono tabular-nums text-[10px] text-slate-600">
                {formatDateEn(stu.graduationDate, isAr)}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'الكلية والقسم العلمي' : 'College & Department'}
              </div>
              <div className="font-medium text-slate-900">
                {isAr ? stu.collegeNameAr : stu.collegeNameEn}
              </div>
              <div className="text-[10px] text-slate-600">
                {isAr ? stu.departmentNameAr : stu.departmentNameEn}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'البرنامج والمسار العلمي' : 'Program & Track'}
              </div>
              <div className="font-medium text-slate-900">
                {isAr ? stu.programNameAr : stu.programNameEn}
              </div>
              <div className="text-[10px] text-slate-600">{trackLabel}</div>
            </div>
            <div>
              <div className="text-[10px] font-medium text-slate-500">
                {isAr ? 'المعدل التراكمي والوحدات' : 'Cumulative GPA & Credits'}
              </div>
              <div className="font-mono tabular-nums font-bold text-slate-900">
                {formatNumberEn(stu.cumulativeGpa, {
                  minimumFractionDigits: 2,
                  maximumFractionDigits: 2,
                })}
                % ({stu.gpaLetterGrade}) · {isAr ? stu.appreciationAr : stu.appreciationEn}
              </div>
              <div className="font-mono tabular-nums text-[10px] text-slate-600">
                {formatNumberEn(stu.earnedCredits)} / {formatNumberEn(stu.requiredCredits)}{' '}
                {isAr ? 'وحدة معتمدة' : 'credits'}
              </div>
            </div>
          </section>
        )}

        {show('coursework') && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
              {isAr
                ? `السجل الكامل للمقررات الدراسية والدرجات (${formatNumberEn(snapshot.coursework.grades.length)})`
                : `Complete Academic Coursework Transcript (${formatNumberEn(snapshot.coursework.grades.length)})`}
            </h3>
            {snapshot.coursework.grades.length === 0 ? (
              <p className="text-[11px] text-slate-500">
                {isAr ? 'لا توجد مقررات مسجلة.' : 'No coursework enrollments recorded.'}
              </p>
            ) : (
              <table className="print-table w-full border-collapse border border-slate-400 text-[10px]">
                <thead>
                  <tr className="bg-slate-100">
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                      {isAr ? 'المقرر' : 'Course'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                      {isAr ? 'الفصل' : 'Term'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'و' : 'Cr'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'نصفي' : 'Mid'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'نشاط' : 'Act'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'نهائي' : 'Fin'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'المجموع' : 'Total'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-center">
                      {isAr ? 'التقدير' : 'Grade'}
                    </th>
                    <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                      {isAr ? 'الحالة والمرجع' : 'Status & Decree'}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {snapshot.coursework.grades.map((g) => (
                    <tr key={g.gradeId}>
                      <td className="border border-slate-400 px-2 py-1">
                        <span className="font-mono font-semibold">{g.courseCode}</span>
                        {g.isRemedial ? (isAr ? ' (استدراكي)' : ' (Remedial)') : ''} ·{' '}
                        {isAr ? g.courseTitleAr : g.courseTitleEn}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 font-mono tabular-nums">
                        {toEnglishDigits(g.termCode)}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums">
                        {formatNumberEn(g.credits)}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums">
                        {typeof g.midtermScore === 'number' ? formatNumberEn(g.midtermScore) : '—'}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums">
                        {typeof g.researchActivity === 'number'
                          ? formatNumberEn(g.researchActivity)
                          : '—'}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums">
                        {typeof g.finalExamScore === 'number'
                          ? formatNumberEn(g.finalExamScore)
                          : '—'}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center font-mono tabular-nums font-bold">
                        {typeof g.totalScore === 'number' ? `${formatNumberEn(g.totalScore)}%` : '—'}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 text-center">
                        <span className="font-mono font-semibold">{g.letterGrade || '—'}</span> ·{' '}
                        {isAr ? g.gradeLabelAr : g.gradeLabelEn}
                      </td>
                      <td className="border border-slate-400 px-2 py-1">
                        {isAr ? GRADE_STATUS_LABELS[g.status]?.ar : GRADE_STATUS_LABELS[g.status]?.en}
                        {g.decreeRef ? ` · ${g.decreeRef}` : ''}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        {show('thesis') && (
          <section className="print-avoid-break space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
              {isAr
                ? 'سجل الرسالة العلمية والإشراف والمناقشة'
                : 'Thesis, Supervision & Viva Examination Record'}
            </h3>
            {snapshot.thesis ? (
              <div className="rounded border border-slate-400 p-3 text-[11px] space-y-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {isAr ? snapshot.thesis.titleAr : snapshot.thesis.titleEn}
                  </div>
                  <div className="text-[10px] text-slate-600">
                    {isAr ? snapshot.thesis.titleEn : snapshot.thesis.titleAr}
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-3 border-t border-slate-200 pt-2">
                  <div>
                    <span className="text-slate-500">{isAr ? 'نسبة الاستلال: ' : 'Plagiarism: '}</span>
                    <span className="font-mono tabular-nums font-semibold">
                      {snapshot.thesis.plagiarismPct !== null
                        ? `${formatNumberEn(snapshot.thesis.plagiarismPct)}%`
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isAr ? 'تاريخ المناقشة: ' : 'Defense Date: '}</span>
                    <span className="font-mono tabular-nums">
                      {snapshot.thesis.defenseDate
                        ? formatDateEn(snapshot.thesis.defenseDate, isAr)
                        : '—'}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-500">{isAr ? 'قرار اللجنة: ' : 'Verdict: '}</span>
                    <span className="font-bold text-emerald-800">
                      {snapshot.thesis.verdict
                        ? isAr
                          ? VERDICT_LABELS[snapshot.thesis.verdict]?.ar
                          : VERDICT_LABELS[snapshot.thesis.verdict]?.en
                        : '—'}
                    </span>
                  </div>
                </div>
                {snapshot.thesis.supervisors.length > 0 && (
                  <div className="border-t border-slate-200 pt-1.5">
                    <span className="font-semibold text-slate-700">
                      {isAr ? 'هيئة الإشراف: ' : 'Supervisors: '}
                    </span>
                    {snapshot.thesis.supervisors
                      .map((sp) => `${isAr ? sp.nameAr : sp.nameEn} (${sp.roleType})`)
                      .join(' · ')}
                  </div>
                )}
                {snapshot.thesis.defenseCommittee.length > 0 && (
                  <div className="border-t border-slate-200 pt-1.5">
                    <span className="font-semibold text-slate-700">
                      {isAr ? 'لجنة المناقشة: ' : 'Defense Committee: '}
                    </span>
                    {snapshot.thesis.defenseCommittee
                      .map(
                        (dc) =>
                          `${isAr ? dc.memberNameAr : dc.memberNameEn} — ${
                            isAr
                              ? COMMITTEE_ROLE_LABELS[dc.roleLabel].ar
                              : COMMITTEE_ROLE_LABELS[dc.roleLabel].en
                          }`
                      )
                      .join(' · ')}
                  </div>
                )}
              </div>
            ) : (
              <p className="text-[11px] text-slate-500">
                {isAr ? 'لا توجد أطروحة مرتبطة بهذا الملف.' : 'No thesis linked to this record.'}
              </p>
            )}
          </section>
        )}

        {show('documents') && snapshot.issuedDocuments.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
              {isAr
                ? `الوثائق والشهادات الرسمية المصدرة (${formatNumberEn(snapshot.issuedDocuments.length)})`
                : `Issued Official Certificates & Transcripts (${formatNumberEn(snapshot.issuedDocuments.length)})`}
            </h3>
            <table className="print-table w-full border-collapse border border-slate-400 text-[10px]">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'الرقم التسلسلي' : 'Serial No'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'نوع الوثيقة' : 'Document Type'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'القرار المرجعي' : 'Decree Ref'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'تاريخ الإصدار' : 'Issued At'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'الحالة' : 'Status'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshot.issuedDocuments.map((doc) => {
                  const lbl = REPORT_FORM_LABELS[doc.formType as ReportFormType];
                  return (
                    <tr key={doc.hash}>
                      <td className="border border-slate-400 px-2 py-1 font-mono font-semibold">
                        {doc.serialNo || doc.hash.slice(0, 12)}
                      </td>
                      <td className="border border-slate-400 px-2 py-1">
                        {lbl ? (isAr ? lbl.ar : lbl.en) : doc.formType}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 font-mono">
                        {doc.decreeRef || '—'}
                      </td>
                      <td className="border border-slate-400 px-2 py-1 font-mono tabular-nums">
                        {formatDateEn(doc.issuedAt, isAr)}
                      </td>
                      <td className="border border-slate-400 px-2 py-1">
                        {doc.revokedAt
                          ? isAr
                            ? 'ملغاة'
                            : 'Revoked'
                          : doc.isDraftWatermark
                            ? isAr
                              ? 'مسودة'
                              : 'Draft'
                            : isAr
                              ? 'معتمدة ونافذة'
                              : 'Valid & Official'}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}

        {show('transitions') && snapshot.transitions.length > 0 && (
          <section className="space-y-1.5">
            <h3 className="text-xs font-bold text-slate-900 border-b border-slate-300 pb-1">
              {isAr
                ? `التسلسل الزمني لمسار الطالب (${formatNumberEn(snapshot.transitions.length)})`
                : `Lifecycle Transition Chronology (${formatNumberEn(snapshot.transitions.length)})`}
            </h3>
            <table className="print-table w-full border-collapse border border-slate-400 text-[10px]">
              <thead>
                <tr className="bg-slate-100">
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'التاريخ' : 'Timestamp'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'الانتقال اللائحي' : 'Transition'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'المرجع' : 'Decree Ref'}
                  </th>
                  <th scope="col" className="border border-slate-400 px-2 py-1 text-start">
                    {isAr ? 'المسؤول' : 'Actor'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {snapshot.transitions.map((tr) => (
                  <tr key={tr.id}>
                    <td className="border border-slate-400 px-2 py-1 font-mono tabular-nums">
                      {formatDateTimeEn(tr.createdAt, isAr)}
                    </td>
                    <td className="border border-slate-400 px-2 py-1">
                      {isAr ? LIFECYCLE_LABELS[tr.fromState]?.ar : LIFECYCLE_LABELS[tr.fromState]?.en}
                      {' → '}
                      {isAr ? LIFECYCLE_LABELS[tr.toState]?.ar : LIFECYCLE_LABELS[tr.toState]?.en}
                    </td>
                    <td className="border border-slate-400 px-2 py-1 font-mono">
                      {tr.decreeRef || '—'}
                    </td>
                    <td className="border border-slate-400 px-2 py-1">
                      {isAr ? tr.actorNameAr : tr.actorNameEn}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {show('signoff') && (
          <footer className="print-signature-block print-archival-footer border-t-2 border-slate-800 pt-3 grid grid-cols-3 gap-4 text-[10px] text-slate-700">
            <div>
              <div className="font-semibold text-slate-900">
                {isAr ? 'مُستخرج النسخة الأرشيفية' : 'Archive Copy Extracted By'}
              </div>
              <div className="mt-1">{actorName}</div>
              <div className="text-slate-500">{actorRoleLabel}</div>
            </div>
            <div className="text-center">
              <div className="font-semibold text-slate-900">
                {isAr ? 'المسجل العام / أمين الأرشيف' : 'General Registrar / Archivist'}
              </div>
              <div className="mt-5 border-t border-slate-400 w-36 mx-auto" />
            </div>
            <div className="text-end">
              <div className="font-semibold text-slate-900">
                {isAr ? 'اعتماد عمادة الدراسات العليا' : 'Graduate Deanship Seal'}
              </div>
              <div className="mt-5 border-t border-slate-400 w-36 ms-auto" />
            </div>
          </footer>
        )}

        {show('pageNumbers') && (
          <div className="text-center font-mono text-[9px] text-slate-500 pt-1">
            {dossier.archiveRef} · {toEnglishDigits(stu.registrationNo)} · SHA-256:{' '}
            {dossier.snapshotSha256.slice(0, 16)}
          </div>
        )}
      </article>
    </div>
  );
};
