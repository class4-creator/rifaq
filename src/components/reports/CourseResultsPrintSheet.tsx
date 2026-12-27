import React, { useEffect, useMemo, useState } from 'react';
import { Printer, X } from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../../context/AuthContext';
import { DEFAULT_VISUAL_IDENTITY } from '../../utils/branding';
import { formatNumberEn } from '../../utils/numbers';
import {
  getDepartmentHeadSignatory,
  OFFICIAL_SIGNATORIES,
} from '../../utils/officialSignatories';
import { BrandMark } from '../ui/BrandMark';
import { DynamicPrintWatermark } from '../ui/DynamicPrintWatermark';

interface CourseResultStudentRow {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  courseworkScore: number | null;
  finalExamScore: number | null;
  totalScore: number | null;
  gradeLabelAr: string | null;
  gradeLabelEn: string | null;
  isPassed: boolean | null;
  gradeStatus: string;
  lockedAt: string | null;
}

interface CourseResultsSheet {
  courseId: string;
  courseCode: string;
  courseTitleAr: string;
  courseTitleEn: string;
  credits: number;
  termCode: string;
  departmentId: string;
  departmentNameAr: string;
  departmentNameEn: string;
  collegeNameAr: string;
  collegeNameEn: string;
  instructorNameAr: string | null;
  instructorNameEn: string | null;
  deptHeadNameAr?: string | null;
  gradDirectorNameAr?: string | null;
  groupLabel?: string | null;
  roomNameAr: string | null;
  roomNameEn: string | null;
  examDate: string | null;
  serialNo: string | null;
  verificationHash: string | null;
  issuedAt: string | null;
  isOfficial: boolean;
  stats: {
    totalStudents: number;
    gradedCount: number;
    passedCount: number;
    failedCount: number;
    averageScore: number | null;
  };
  students: CourseResultStudentRow[];
}

interface CourseResultsPrintSheetProps {
  onClose: () => void;
  initialTermCode?: string;
}

function fmtScore(val: number | null): string {
  if (val === null || val === undefined) return '—';
  return String(Math.round(val)).padStart(2, '0');
}

function toLetterGrade(total: number | null, isPassed: boolean | null): string {
  if (total === null) return '—';
  if (isPassed === false || total < 65) return 'F';
  if (total >= 90) return 'A';
  if (total >= 85) return 'A-';
  if (total >= 80) return 'B+';
  if (total >= 75) return 'B';
  if (total >= 71) return 'B-';
  if (total >= 68) return 'C+';
  return 'C';
}

export const CourseResultsPrintSheet: React.FC<CourseResultsPrintSheetProps> = ({
  onClose,
  initialTermCode,
}) => {
  const { locale, apiFetch, publicData } = useAuth();
  const isAr = locale === 'ar-LY';
  const identity = publicData?.visualIdentity ?? DEFAULT_VISUAL_IDENTITY;

  const [sheets, setSheets] = useState<CourseResultsSheet[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [termFilter, setTermFilter] = useState<string>(initialTermCode || 'ALL');
  const [selectedKey, setSelectedKey] = useState('');
  const [printAllMode, setPrintAllMode] = useState(false);
  const [qrMap, setQrMap] = useState<Record<string, string>>({});

  const reprintDateLabel = useMemo(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch<{ sheets: CourseResultsSheet[] }>(
      '/api/v1/grad-studies/reports/course-results-sheets'
    ).then((res) => {
      if (!active) return;
      if (!res.ok) {
        setError(
          res.errorMessage ||
            (isAr ? 'تعذر تحميل كشوف النتائج.' : 'Failed to load results sheets.')
        );
        setLoading(false);
        return;
      }
      const list = res.data.sheets ?? [];
      setSheets(list);
      if (list.length > 0) {
        const matching = initialTermCode
          ? list.find((s) => s.termCode === initialTermCode) ?? list[0]
          : list[0];
        setSelectedKey(`${matching.courseId}__${matching.termCode}`);
      }
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [apiFetch, initialTermCode, isAr]);

  const availableTerms = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of sheets) {
      if (!seen.has(s.termCode)) {
        seen.add(s.termCode);
        out.push(s.termCode);
      }
    }
    return out;
  }, [sheets]);

  const filteredSheets = useMemo(() => {
    if (termFilter === 'ALL') return sheets;
    return sheets.filter((s) => s.termCode === termFilter);
  }, [sheets, termFilter]);

  useEffect(() => {
    if (filteredSheets.length === 0) return;
    const stillPresent = filteredSheets.some((s) => `${s.courseId}__${s.termCode}` === selectedKey);
    if (!stillPresent) {
      setSelectedKey(`${filteredSheets[0].courseId}__${filteredSheets[0].termCode}`);
    }
  }, [filteredSheets, selectedKey]);

  const currentSheet = useMemo(
    () =>
      filteredSheets.find((s) => `${s.courseId}__${s.termCode}` === selectedKey) ??
      filteredSheets[0] ??
      null,
    [filteredSheets, selectedKey]
  );

  const sheetsToRender = printAllMode
    ? filteredSheets
    : currentSheet
      ? [currentSheet]
      : [];

  useEffect(() => {
    if (sheetsToRender.length === 0) return;
    let active = true;
    Promise.all(
      sheetsToRender.map(async (sh) => {
        const key = `${sh.courseId}__${sh.termCode}`;
        const payload = JSON.stringify({
          serial: sh.serialNo || `${sh.courseCode}-${sh.termCode}`,
          course: sh.courseCode,
          term: sh.termCode,
          hash: sh.verificationHash?.slice(0, 16) || 'UNISSUED',
          reprint: reprintDateLabel,
        });
        try {
          const url = await QRCode.toDataURL(payload, { width: 108, margin: 1 });
          return [key, url] as const;
        } catch {
          return [key, ''] as const;
        }
      })
    ).then((pairs) => {
      if (!active) return;
      setQrMap((prev) => {
        const next = { ...prev };
        for (const [k, v] of pairs) {
          if (v) next[k] = v;
        }
        return next;
      });
    });
    return () => {
      active = false;
    };
  }, [sheetsToRender, reprintDateLabel]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const handlePrintAll = () => {
    setPrintAllMode(true);
    setTimeout(() => {
      window.print();
    }, 150);
  };

  const handlePrintSingle = () => {
    setPrintAllMode(false);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        isAr ? 'نموذج نتيجة مقرر دراسي (A4)' : 'Course Results Roster Sheet (A4)'
      }
      className="fixed inset-0 z-50 bg-slate-900/60 overflow-y-auto p-0 sm:p-6 print:static print:bg-white print:p-0 print:overflow-visible"
    >
      <div className="mx-auto max-w-4xl bg-white sm:rounded-xl shadow-2xl border border-slate-200 overflow-hidden print:border-0 print:shadow-none print:max-w-none print:rounded-none">
        {/* Toolbar */}
        <div className="no-print sticky top-0 z-20 space-y-2 border-b border-slate-200 bg-slate-50 px-5 py-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'إعادة طباعة كشوف نتائج المقررات (A4)'
                  : 'Official Course Results Reprints (A4)'}
              </span>
              {filteredSheets.length > 0 && !printAllMode && (
                <select
                  value={selectedKey}
                  onChange={(e) => setSelectedKey(e.target.value)}
                  aria-label={isAr ? 'اختيار المقرر والفصل' : 'Select course and term'}
                  className="rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
                >
                  {filteredSheets.map((s) => (
                    <option
                      key={`${s.courseId}__${s.termCode}`}
                      value={`${s.courseId}__${s.termCode}`}
                    >
                      {s.courseCode} · {isAr ? s.courseTitleAr : s.courseTitleEn} ({s.termCode})
                    </option>
                  ))}
                </select>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {filteredSheets.length > 1 && (
                <button
                  type="button"
                  onClick={() => setPrintAllMode((v) => !v)}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    printAllMode
                      ? 'border-emerald-800 bg-emerald-50 text-emerald-900'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {printAllMode
                    ? isAr
                      ? `عرض الكل (${filteredSheets.length})`
                      : `Showing All (${filteredSheets.length})`
                    : isAr
                      ? `معاينة الكل (${filteredSheets.length})`
                      : `Preview All (${filteredSheets.length})`}
                </button>
              )}
              <button
                type="button"
                disabled={!currentSheet}
                onClick={printAllMode ? handlePrintAll : handlePrintSingle}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {printAllMode
                    ? isAr
                      ? `طباعة الكل (${filteredSheets.length})`
                      : `Print All (${filteredSheets.length})`
                    : isAr
                      ? 'طباعة / PDF'
                      : 'Print / PDF'}
                </span>
              </button>
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
                <span>{isAr ? 'إغلاق' : 'Close'}</span>
              </button>
            </div>
          </div>

          {availableTerms.length > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTermFilter('ALL')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  termFilter === 'ALL'
                    ? 'bg-emerald-800 text-white'
                    : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                }`}
              >
                {isAr ? `جميع الفصول (${sheets.length})` : `All Terms (${sheets.length})`}
              </button>
              {availableTerms.map((term) => {
                const cnt = sheets.filter((s) => s.termCode === term).length;
                return (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setTermFilter(term)}
                    className={`rounded-md px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                      termFilter === term
                        ? 'bg-emerald-800 text-white'
                        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {term} ({cnt})
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {loading ? (
          <div className="p-10 text-center text-xs text-slate-600">
            {isAr ? 'جاري تحميل كشوف النتائج...' : 'Loading course results sheets...'}
          </div>
        ) : error ? (
          <div className="p-10 text-center text-xs text-red-700">{error}</div>
        ) : sheetsToRender.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate-600">
            {isAr
              ? 'لا توجد كشوف نتائج مقررات مسجلة ضمن نطاق صلاحياتك.'
              : 'No course results sheets available in your scope.'}
          </div>
        ) : (
          <div className="divide-y-4 divide-slate-200 print:divide-y-0">
            {sheetsToRender.map((sheet, sheetIdx) => {
              const key = `${sheet.courseId}__${sheet.termCode}`;
              const deptHead = getDepartmentHeadSignatory(
                sheet.departmentNameAr || sheet.courseCode
              );
              const qrDataUrl = qrMap[key] || '';
              const isLast = sheetIdx === sheetsToRender.length - 1;
              return (
                <div
                  key={key}
                  dir={isAr ? 'rtl' : 'ltr'}
                  className={`relative bg-white p-6 sm:p-10 text-slate-900 print:p-6 ${
                    !isLast ? 'print:break-after-page' : ''
                  }`}
                >
                  <DynamicPrintWatermark
                    identity={identity}
                    status={sheet.isOfficial ? 'OFFICIAL' : 'DRAFT'}
                    referenceNo={sheet.serialNo || sheet.courseCode}
                    issuedAt={sheet.issuedAt || new Date().toISOString()}
                    isAr={isAr}
                    fixedInPrint={sheetsToRender.length === 1}
                    forceVisible
                  />

                  <div className="relative z-10 space-y-5">
                    {/* Official Letterhead matching Al-Rifaq University PDFs */}
                    <header className="flex items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
                      <div className="flex items-center gap-3">
                        <BrandMark size={56} identity={identity} />
                        <div className="text-start">
                          <div className="text-sm font-bold text-slate-900">
                            {isAr
                              ? 'جامعة الرفاق للعلوم التطبيقية والإنسانية'
                              : identity.institutionNameEn}
                          </div>
                          <div className="text-xs font-medium text-slate-700">
                            {isAr
                              ? 'مكتب وكيل الشؤون العلمية والبحث العلمي'
                              : 'Office of VP for Academic Affairs & Scientific Research'}
                          </div>
                          <div className="text-xs text-slate-600">
                            {isAr
                              ? 'إدارة الدراسات العليا'
                              : 'Graduate Studies Administration'}
                          </div>
                        </div>
                      </div>
                      <div className="text-end text-[11px] font-mono space-y-0.5 text-slate-700">
                        <div>
                          {isAr ? 'رقم النموذج:' : 'Form Ref:'}{' '}
                          {sheet.serialNo || 'DRAFT'}
                        </div>
                        <div>
                          {isAr ? 'تاريخ الطباعة:' : 'Reprint Date:'}{' '}
                          {reprintDateLabel}
                        </div>
                        {sheet.isOfficial && (
                          <div className="font-sans font-semibold text-emerald-900">
                            {isAr
                              ? 'نسخة مطابقة للأصل — إعادة طباعة'
                              : 'Certified Official Reprint'}
                          </div>
                        )}
                      </div>
                    </header>

                    <h1 className="text-center text-base font-bold text-slate-900">
                      {isAr ? 'نموذج نتيجة مقرر دراسي' : 'Official Course Results Sheet'}
                    </h1>

                    {/* Metadata Grid */}
                    <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-xs border border-slate-300 rounded-lg p-3 bg-slate-50/60">
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'القسم:' : 'Department:'}
                        </span>{' '}
                        {isAr ? sheet.departmentNameAr : sheet.departmentNameEn}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'الفصل الدراسي:' : 'Term:'}
                        </span>{' '}
                        {sheet.termCode}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'الرمز:' : 'Course Code:'}
                        </span>{' '}
                        <span className="font-mono font-semibold">{sheet.courseCode}</span>
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'المقرر:' : 'Course Title:'}
                        </span>{' '}
                        {isAr ? sheet.courseTitleAr : sheet.courseTitleEn}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'المجموعة:' : 'Group:'}
                        </span>{' '}
                        {sheet.groupLabel || '1'}
                      </div>
                      <div>
                        <span className="font-semibold text-slate-700">
                          {isAr ? 'القاعة:' : 'Hall / Room:'}
                        </span>{' '}
                        {sheet.roomNameAr || '—'}
                      </div>
                    </div>

                    {/* 50/50 Results Table */}
                    <table className="w-full text-xs border-collapse border border-slate-900">
                      <thead>
                        <tr className="bg-slate-100 text-slate-900">
                          <th className="border border-slate-900 py-2 px-2 text-center w-10">
                            {isAr ? 'ر.م' : '#'}
                          </th>
                          <th className="border border-slate-900 py-2 px-2 text-center w-24">
                            {isAr ? 'رقم القيد' : 'Reg. No'}
                          </th>
                          <th className="border border-slate-900 py-2 px-3 text-start">
                            {isAr ? 'اسم الطالب' : 'Student Name'}
                          </th>
                          <th className="border border-slate-900 py-2 px-2 text-center w-24">
                            {isAr ? 'أعمال السنة 50%' : 'Coursework 50%'}
                          </th>
                          <th className="border border-slate-900 py-2 px-2 text-center w-24">
                            {isAr ? 'النهائي 50%' : 'Final Exam 50%'}
                          </th>
                          <th className="border border-slate-900 py-2 px-2 text-center w-20">
                            {isAr ? 'المجموع' : 'Total'}
                          </th>
                          <th className="border border-slate-900 py-2 px-2 text-center w-20">
                            {isAr ? 'العلامة' : 'Grade'}
                          </th>
                        </tr>
                      </thead>
                      <tbody>
                        {sheet.students.map((st, idx) => (
                          <tr key={st.studentId}>
                            <td className="border border-slate-900 py-2 px-2 text-center font-mono">
                              {idx + 1}
                            </td>
                            <td className="border border-slate-900 py-2 px-2 text-center font-mono font-medium">
                              {st.registrationNo}
                            </td>
                            <td className="border border-slate-900 py-2 px-3 font-medium">
                              {isAr ? st.fullNameAr : st.fullNameEn}
                            </td>
                            <td className="border border-slate-900 py-2 px-2 text-center font-mono tabular-nums">
                              {fmtScore(st.courseworkScore)}
                            </td>
                            <td className="border border-slate-900 py-2 px-2 text-center font-mono tabular-nums">
                              {fmtScore(st.finalExamScore)}
                            </td>
                            <td className="border border-slate-900 py-2 px-2 text-center font-mono tabular-nums font-semibold">
                              {fmtScore(st.totalScore)}
                            </td>
                            <td
                              dir="ltr"
                              className={`border border-slate-900 py-2 px-2 text-center font-mono font-bold ${
                                st.isPassed === false ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {toLetterGrade(st.totalScore, st.isPassed)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    {/* Cohort Stats + Verification QR */}
                    <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2.5 text-xs">
                      <div className="flex flex-wrap items-center gap-4">
                        <span>
                          {isAr ? 'العدد:' : 'Total:'}{' '}
                          <strong className="font-mono">
                            {formatNumberEn(sheet.stats.totalStudents)}
                          </strong>
                        </span>
                        <span className="text-emerald-800">
                          {isAr ? 'ناجح:' : 'Passed:'}{' '}
                          <strong className="font-mono">
                            {formatNumberEn(sheet.stats.passedCount)}
                          </strong>
                        </span>
                        <span className="text-red-700">
                          {isAr ? 'راسب:' : 'Failed:'}{' '}
                          <strong className="font-mono">
                            {formatNumberEn(sheet.stats.failedCount)}
                          </strong>
                        </span>
                        {sheet.stats.averageScore !== null && (
                          <span>
                            {isAr ? 'المتوسط:' : 'Average:'}{' '}
                            <strong
                              dir="ltr"
                              className="inline-block font-mono tabular-nums"
                            >
                              {`${sheet.stats.averageScore.toFixed(2)}%`}
                            </strong>
                          </span>
                        )}
                      </div>
                      {qrDataUrl && (
                        <div className="flex items-center gap-2">
                          <img
                            src={qrDataUrl}
                            alt={isAr ? 'رمز التحقق' : 'Verification QR'}
                            className="w-12 h-12 border border-slate-200 bg-white p-0.5 rounded"
                          />
                          {sheet.verificationHash && (
                            <div className="text-[9px] font-mono text-slate-500">
                              SHA-256: {sheet.verificationHash.slice(0, 12)}…
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Official 4-Signatory Footer matching Al-Rifaq PDFs */}
                    <footer className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-6 text-xs text-center">
                      <div className="space-y-3">
                        <div className="font-semibold text-slate-900">
                          {isAr ? 'أستاذ المادة' : 'Course Instructor'}
                        </div>
                        <div className="text-slate-800">
                          {(isAr ? sheet.instructorNameAr : sheet.instructorNameEn) || '—'}
                        </div>
                        <div className="text-slate-400">.......................</div>
                      </div>
                      <div className="space-y-3">
                        <div className="font-semibold text-slate-900">
                          {isAr
                            ? deptHead?.titleAr || 'رئيس القسم'
                            : deptHead?.titleEn || 'Head of Department'}
                        </div>
                        <div className="text-slate-800">
                          {isAr
                            ? sheet.deptHeadNameAr || deptHead?.nameAr || '—'
                            : deptHead?.nameEn || '—'}
                        </div>
                        <div className="text-slate-400">.......................</div>
                      </div>
                      <div className="space-y-3">
                        <div className="font-semibold text-slate-900">
                          {isAr
                            ? OFFICIAL_SIGNATORIES.gradDirector.titleAr
                            : OFFICIAL_SIGNATORIES.gradDirector.titleEn}
                        </div>
                        <div className="text-slate-800">
                          {isAr
                            ? sheet.gradDirectorNameAr ||
                              OFFICIAL_SIGNATORIES.gradDirector.nameAr
                            : OFFICIAL_SIGNATORIES.gradDirector.nameEn}
                        </div>
                        <div className="text-slate-400">.......................</div>
                      </div>
                      <div className="space-y-3">
                        <div className="font-semibold text-slate-900">
                          {isAr
                            ? OFFICIAL_SIGNATORIES.studyAndExamsHead.titleAr
                            : OFFICIAL_SIGNATORIES.studyAndExamsHead.titleEn}
                        </div>
                        <div className="text-slate-800">
                          {isAr
                            ? OFFICIAL_SIGNATORIES.studyAndExamsHead.nameAr
                            : OFFICIAL_SIGNATORIES.studyAndExamsHead.nameEn}
                        </div>
                        <div className="text-slate-400">.......................</div>
                      </div>
                    </footer>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
