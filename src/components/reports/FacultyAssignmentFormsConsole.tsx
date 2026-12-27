import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FileText,
  Landmark,
  Plus,
  Printer,
  RefreshCw,
  Save,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  FacultyAssignmentCourseLine,
  FacultyAssignmentFormCode,
  FacultyAssignmentFormRecord,
  FacultyAssignmentFormWorkspaceResponse,
  FacultyAssignmentSignatories,
  FacultyCapacityType,
  FacultyPerformanceSummary,
} from '../../types/sis';
import { downloadCsv } from '../../utils/export';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import {
  AssignmentPrintSectionId,
  DEFAULT_ASSIGNMENT_PRINT_SECTIONS,
  FacultyAssignmentFormPrintSheet,
  FacultyAssignmentSheetData,
  getCapacityLabel,
} from './FacultyAssignmentFormPrintSheet';
import {
  PAGE_NUMBERS_SECTION_OPTION,
  PrintPreviewModal,
  PrintSectionOption,
} from './PrintPreviewModal';

interface FacultyAssignmentFormsConsoleProps {
  professors: FacultyPerformanceSummary[];
  selectedProfessorId: string;
  onSelectProfessor: (professorId: string) => void;
  termFilter: string;
  onTermFilterChange: (termCode: string) => void;
  onFormIssued?: () => void;
}

export const FacultyAssignmentFormsConsole: React.FC<FacultyAssignmentFormsConsoleProps> = ({
  professors,
  selectedProfessorId,
  onSelectProfessor,
  termFilter,
  onTermFilterChange,
  onFormIssued,
}) => {
  const { locale, actor, apiFetch, visualIdentity } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<FacultyAssignmentFormWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  const [formCode, setFormCode] = useState<FacultyAssignmentFormCode>('SH_M_303');
  const [editingDraftId, setEditingDraftId] = useState<string>('');
  const [termCode, setTermCode] = useState<string>(termFilter || '');
  const [capacity, setCapacity] = useState<FacultyCapacityType>('COLLABORATING');
  const [collegeNameAr, setCollegeNameAr] = useState('');
  const [collegeNameEn, setCollegeNameEn] = useState('');
  const [departmentNameAr, setDepartmentNameAr] = useState('');
  const [departmentNameEn, setDepartmentNameEn] = useState('');
  const [academicRankAr, setAcademicRankAr] = useState('');
  const [academicRankEn, setAcademicRankEn] = useState('');
  const [originalWorkplaceAr, setOriginalWorkplaceAr] = useState('');
  const [originalWorkplaceEn, setOriginalWorkplaceEn] = useState('');
  const [nationalId, setNationalId] = useState('');
  const [academicCode, setAcademicCode] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankBranch, setBankBranch] = useState('');
  const [bankAccountNo, setBankAccountNo] = useState('');
  const [courses, setCourses] = useState<FacultyAssignmentCourseLine[]>([]);
  const [signatories, setSignatories] = useState<FacultyAssignmentSignatories>({
    deptHeadName: '',
    deanName: '',
    facultyAffairsDirName: '',
    vpAcademicName: '',
  });
  const [decreeRef, setDecreeRef] = useState('');
  const [notes, setNotes] = useState('');
  const [syncProfileToUser, setSyncProfileToUser] = useState(true);
  const [activeIssuedRecord, setActiveIssuedRecord] =
    useState<FacultyAssignmentFormRecord | null>(null);
  const [copiedHash, setCopiedHash] = useState(false);

  const [printPreviewOpen, setPrintPreviewOpen] = useState(false);
  const [printActive, setPrintActive] = useState(false);
  const [includedSections, setIncludedSections] = useState<
    Record<AssignmentPrintSectionId, boolean>
  >(DEFAULT_ASSIGNMENT_PRINT_SECTIONS);

  useEffect(() => {
    const onAfterPrint = () => setPrintActive(false);
    window.addEventListener('afterprint', onAfterPrint);
    return () => window.removeEventListener('afterprint', onAfterPrint);
  }, []);

  const populateFromWorkspace = useCallback(
    (ws: FacultyAssignmentFormWorkspaceResponse, preserveTerm?: string) => {
      setEditingDraftId('');
      setActiveIssuedRecord(null);
      setTermCode(preserveTerm || ws.selectedTermCode);
      setCapacity(ws.professor.facultyCapacity || 'COLLABORATING');
      setCollegeNameAr(ws.professor.collegeNameAr);
      setCollegeNameEn(ws.professor.collegeNameEn);
      setDepartmentNameAr(ws.professor.departmentNameAr);
      setDepartmentNameEn(ws.professor.departmentNameEn);
      setAcademicRankAr(ws.professor.academicRankAr);
      setAcademicRankEn(ws.professor.academicRankEn);
      setOriginalWorkplaceAr(ws.professor.originalWorkplaceAr || '');
      setOriginalWorkplaceEn(ws.professor.originalWorkplaceEn || '');
      setNationalId(ws.professor.nationalId || '');
      setAcademicCode(ws.professor.academicCode || '');
      setBankName(ws.professor.bankName || '');
      setBankBranch(ws.professor.bankBranch || '');
      setBankAccountNo(ws.professor.bankAccountNo || '');
      setCourses(ws.defaultCourses || []);
      setSignatories(ws.defaultSignatories);
      setDecreeRef('');
      setNotes('');
    },
    []
  );

  const loadWorkspace = useCallback(
    async (profId: string, reqTerm?: string) => {
      if (!actor || !profId) return;
      setLoading(true);
      setErrorMsg('');
      setFeedback(null);
      try {
        const qs = new URLSearchParams();
        if (reqTerm) qs.set('termCode', reqTerm);
        const res = await apiFetch<FacultyAssignmentFormWorkspaceResponse>(
          `/api/v1/grad-studies/faculty-assignment-forms/${encodeURIComponent(profId)}${
            qs.toString() ? `?${qs.toString()}` : ''
          }`
        );
        if (!res.ok) {
          setErrorMsg(
            res.errorMessage ||
              (isAr ? 'تعذر تحميل بيانات نموذج التكليف.' : 'Failed to load assignment form workspace.')
          );
          setWorkspace(null);
          return;
        }
        setWorkspace(res.data);
        populateFromWorkspace(res.data, reqTerm);
      } finally {
        setLoading(false);
      }
    },
    [actor, apiFetch, isAr, populateFromWorkspace]
  );

  useEffect(() => {
    if (selectedProfessorId) {
      void loadWorkspace(selectedProfessorId, termFilter || undefined);
    }
  }, [selectedProfessorId, termFilter, loadWorkspace]);

  const professorOptions: SearchableOption[] = useMemo(
    () =>
      professors.map((p) => ({
        value: p.userId,
        label: isAr ? p.fullNameAr : p.fullNameEn,
        sublabel: `${isAr ? p.academicRankAr : p.academicRankEn} · ${formatNumberEn(
          p.performanceRate.overallScorePct,
          { maximumFractionDigits: 1 }
        )}%`,
        group:
          p.departments[0]
            ? isAr
              ? p.departments[0].nameAr
              : p.departments[0].nameEn
            : undefined,
      })),
    [professors, isAr]
  );

  const activeProfSummary = useMemo(
    () => professors.find((p) => p.userId === selectedProfessorId) ?? null,
    [professors, selectedProfessorId]
  );

  const totalSemesterHours = useMemo(
    () =>
      courses.reduce(
        (sum, line) => sum + Number(line.creditHours || 0) * Number(line.lecturesCount || 0),
        0
      ),
    [courses]
  );

  const sheetData: FacultyAssignmentSheetData = useMemo(
    () => ({
      formCode,
      serialNo: activeIssuedRecord?.serialNo || (formCode === 'SH_M_303' ? 'SHM303-DRAFT' : 'FACLOAD-DRAFT'),
      status: activeIssuedRecord?.status || 'DRAFT',
      termCode: termCode || workspace?.selectedTermCode || 'خريف 2026',
      capacity,
      collegeNameAr,
      collegeNameEn,
      departmentNameAr,
      departmentNameEn,
      facultyNameAr: workspace?.professor.fullNameAr || activeProfSummary?.fullNameAr || '',
      facultyNameEn: workspace?.professor.fullNameEn || activeProfSummary?.fullNameEn || '',
      academicRankAr,
      academicRankEn,
      originalWorkplaceAr,
      originalWorkplaceEn,
      nationalId,
      academicCode,
      bankName,
      bankBranch,
      bankAccountNo,
      courses: courses.map((c) => ({
        ...c,
        totalHours: Number(c.creditHours || 0) * Number(c.lecturesCount || 0),
      })),
      totalSemesterHours,
      adminDuties: activeIssuedRecord?.adminDuties || workspace?.adminDuties || [],
      supervisedTheses: workspace?.supervisedTheses || [],
      signatories,
      decreeRef: decreeRef || null,
      notes: notes || null,
      verificationHash: activeIssuedRecord?.verificationHash || null,
      verifyUrl: activeIssuedRecord?.verifyUrl || null,
      qrDataUrl: activeIssuedRecord?.qrDataUrl || null,
      issuedAt: activeIssuedRecord?.issuedAt || null,
    }),
    [
      formCode,
      activeIssuedRecord,
      termCode,
      workspace,
      capacity,
      collegeNameAr,
      collegeNameEn,
      departmentNameAr,
      departmentNameEn,
      activeProfSummary,
      academicRankAr,
      academicRankEn,
      originalWorkplaceAr,
      originalWorkplaceEn,
      nationalId,
      academicCode,
      bankName,
      bankBranch,
      bankAccountNo,
      courses,
      totalSemesterHours,
      signatories,
      decreeRef,
      notes,
    ]
  );

  const printSectionOptions: PrintSectionOption[] = useMemo(
    () => [
      {
        id: 'letterhead',
        labelAr: 'الترويسة والختم ونموذج ش.م (303)',
        labelEn: 'Official Header & Form Stamp',
      },
      {
        id: 'basicData',
        labelAr: 'البيانات الأساسية والوظيفية',
        labelEn: 'Basic Profile & Affiliation',
      },
      {
        id: 'coursesTable',
        labelAr: 'جدول المقررات ومجموع الساعات',
        labelEn: 'Assigned Courses & Hours Table',
        countBadge: formatNumberEn(courses.length),
      },
      {
        id: 'bankingIdentity',
        labelAr: 'الرقم الوطني والأكاديمي والمصرفي',
        labelEn: 'National ID, Academic Code & Banking',
      },
      ...(formCode === 'FACULTY_LOAD_ASSIGNMENT'
        ? [
            {
              id: 'adminSupervision',
              labelAr: 'التكليفات الإدارية والإشراف ومعدل الأداء',
              labelEn: 'Admin Duties, Theses & Performance Rate',
            },
          ]
        : []),
      {
        id: 'approvals',
        labelAr: 'جدول الاعتماد والتوقيعات الرباعي',
        labelEn: '4-Party Approval Signatures Grid',
      },
      {
        id: 'verificationFooter',
        labelAr: 'شريط التحقق والختم الرقمي QR',
        labelEn: 'Cryptographic QR Verification Strip',
      },
      PAGE_NUMBERS_SECTION_OPTION,
    ],
    [courses.length, formCode]
  );

  const handleAddCourseLine = () => {
    setActiveIssuedRecord(null);
    setCourses((prev) => [
      ...prev,
      {
        courseId: null,
        code: '',
        titleAr: '',
        titleEn: '',
        levelAr: 'ماجستير',
        levelEn: "Master's",
        creditHours: 3,
        lecturesCount: 16,
        totalHours: 48,
      },
    ]);
  };

  const handleUpdateCourseLine = (
    idx: number,
    patch: Partial<FacultyAssignmentCourseLine>
  ) => {
    setActiveIssuedRecord(null);
    setCourses((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const merged = { ...item, ...patch };
        merged.totalHours = Number(merged.creditHours || 0) * Number(merged.lecturesCount || 0);
        return merged;
      })
    );
  };

  const handleRemoveCourseLine = (idx: number) => {
    setActiveIssuedRecord(null);
    setCourses((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSaveOrIssue = async (issueNow: boolean) => {
    if (!workspace || !selectedProfessorId) return;
    setSaving(true);
    setFeedback(null);
    try {
      const res = await apiFetch<{ form: FacultyAssignmentFormRecord }>(
        `/api/v1/grad-studies/faculty-assignment-forms/${encodeURIComponent(selectedProfessorId)}`,
        {
          method: 'POST',
          body: JSON.stringify({
            id: editingDraftId || undefined,
            formCode,
            termCode,
            capacity,
            collegeNameAr,
            collegeNameEn,
            departmentNameAr,
            departmentNameEn,
            academicRankAr,
            academicRankEn,
            originalWorkplaceAr,
            originalWorkplaceEn,
            academicCode,
            nationalId,
            bankName,
            bankBranch,
            bankAccountNo,
            courses,
            signatories,
            decreeRef: decreeRef || null,
            notes: notes || null,
            syncProfileToUser,
            issueNow,
          }),
        }
      );

      if (!res.ok) {
        setFeedback({
          type: 'err',
          msg:
            res.errorMessage ||
            (isAr ? 'تعذر حفظ نموذج التكليف.' : 'Failed to save assignment form.'),
        });
        return;
      }

      const savedForm = res.data.form;
      setActiveIssuedRecord(savedForm.status === 'ISSUED' ? savedForm : null);
      setEditingDraftId(savedForm.status === 'DRAFT' ? savedForm.id : '');
      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              savedForms: [savedForm, ...prev.savedForms.filter((f) => f.id !== savedForm.id)],
            }
          : prev
      );
      setFeedback({
        type: 'ok',
        msg: issueNow
          ? isAr
            ? `تم إصدار النموذج رسمياً برقم متسلسل (${savedForm.serialNo}) وتوثيقه برمز QR.`
            : `Form officially issued (${savedForm.serialNo}) with cryptographic QR verification.`
          : isAr
            ? `تم حفظ مسودة النموذج (${savedForm.serialNo}) بنجاح.`
            : `Draft form (${savedForm.serialNo}) saved successfully.`,
      });
      if (issueNow) {
        onFormIssued?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleLoadSavedForm = (record: FacultyAssignmentFormRecord) => {
    setFormCode(record.formCode);
    setTermCode(record.termCode);
    setCapacity(record.capacity);
    setCollegeNameAr(record.collegeNameAr);
    setCollegeNameEn(record.collegeNameEn);
    setDepartmentNameAr(record.departmentNameAr);
    setDepartmentNameEn(record.departmentNameEn);
    setAcademicRankAr(record.academicRankAr);
    setAcademicRankEn(record.academicRankEn);
    setOriginalWorkplaceAr(record.originalWorkplaceAr || '');
    setOriginalWorkplaceEn(record.originalWorkplaceEn || '');
    setNationalId(record.nationalId || '');
    setAcademicCode(record.academicCode || '');
    setBankName(record.bankName || '');
    setBankBranch(record.bankBranch || '');
    setBankAccountNo(record.bankAccountNo || '');
    setCourses(record.courses || []);
    setSignatories(record.signatories);
    setDecreeRef(record.decreeRef || '');
    setNotes(record.notes || '');
    setEditingDraftId(record.status === 'DRAFT' ? record.id : '');
    setActiveIssuedRecord(record.status === 'ISSUED' ? record : null);
    setFeedback(null);
  };

  const handlePrintNow = () => {
    setPrintActive(true);
    setTimeout(() => {
      window.print();
    }, 60);
  };

  const handleExportCsv = () => {
    const rows = courses.map((line, i) => [
      String(i + 1),
      isAr ? line.titleAr : line.titleEn,
      line.code,
      isAr ? line.levelAr : line.levelEn,
      String(line.creditHours),
      String(line.lecturesCount),
      String(Number(line.creditHours || 0) * Number(line.lecturesCount || 0)),
    ]);
    rows.push([
      '',
      isAr ? 'مجموع ساعات المحاضرات بالفصل' : 'Total Semester Lecture Hours',
      '',
      '',
      '',
      '',
      String(totalSemesterHours),
    ]);
    downloadCsv(
      [
        isAr ? 'ت' : '#',
        isAr ? 'اسم المقرر' : 'Course Title',
        isAr ? 'رمز المقرر' : 'Course Code',
        isAr ? 'المستوى' : 'Level',
        isAr ? 'عدد الساعات' : 'Credit Hours',
        isAr ? 'عدد المحاضرات' : 'Lectures',
        isAr ? 'مجموع الساعات' : 'Total Hours',
      ],
      rows,
      `assignment_${formCode}_${selectedProfessorId}.csv`
    );
  };

  const handleCopyVerifyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedHash(true);
      setTimeout(() => setCopiedHash(false), 2000);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const termChoices = useMemo(() => {
    const set = new Set<string>(workspace?.availableTerms || []);
    if (termCode) set.add(termCode);
    if (set.size === 0) set.add('خريف 2026');
    return Array.from(set);
  }, [workspace?.availableTerms, termCode]);

  return (
    <div className="space-y-6">
      {/* Control Header */}
      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
              <FileCheck2 className="w-4 h-4 text-emerald-700" />
              {isAr
                ? 'نماذج التكليف الرسمي وإحالة ساعات التدريس — نموذج ش.م (303) معدل'
                : 'Official Faculty Assignment Forms — Form SH.M (303) & Load Sheet'}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">
              {isAr
                ? 'إعداد وطباعة وإصدار نموذج إحالة مقابل ساعات تدريس التعاون ش.م (303) معدل أو التكليف الفصلي الشامل بتوقيع رقمي QR.'
                : 'Prepare, edit, verify, and issue official Form SH.M (303) or comprehensive semester assignment sheets with HMAC-SHA256 QR codes.'}
            </p>
          </div>

          {/* Template Toggle */}
          <div
            role="group"
            aria-label={isAr ? 'نوع النموذج' : 'Form Template'}
            className="inline-flex border border-slate-300 rounded-lg overflow-hidden bg-slate-50"
          >
            <button
              type="button"
              onClick={() => {
                setFormCode('SH_M_303');
                setActiveIssuedRecord(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                formCode === 'SH_M_303'
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isAr ? 'نموذج ش.م (303) معدل' : 'Form SH.M (303)'}
            </button>
            <button
              type="button"
              onClick={() => {
                setFormCode('FACULTY_LOAD_ASSIGNMENT');
                setActiveIssuedRecord(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold transition-colors ${
                formCode === 'FACULTY_LOAD_ASSIGNMENT'
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-700 hover:bg-slate-100'
              }`}
            >
              {isAr ? 'نموذج التكليف الفصلي الشامل' : 'Comprehensive Load Form'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              {isAr ? 'عضو هيئة التدريس' : 'Faculty Member'}
            </label>
            <SearchableSelect
              options={professorOptions}
              value={selectedProfessorId}
              onChange={(val) => onSelectProfessor(val)}
              placeholder={isAr ? 'اختر عضو هيئة التدريس...' : 'Select faculty member...'}
            />
          </div>

          <div className="md:col-span-3">
            <label className="block text-xs font-medium text-slate-600 mb-1">
              {isAr ? 'الفصل الدراسي' : 'Academic Term'}
            </label>
            <select
              value={termCode}
              onChange={(e) => {
                setTermCode(e.target.value);
                onTermFilterChange(e.target.value);
              }}
              className="w-full h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm text-slate-800"
            >
              {termChoices.map((tc) => (
                <option key={tc} value={tc}>
                  {tc}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={() => loadWorkspace(selectedProfessorId, termCode || undefined)}
              disabled={loading || !selectedProfessorId}
              className="h-10 px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              {isAr ? 'استعادة من السجل' : 'Reset from DB'}
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={courses.length === 0}
              className="h-10 px-3 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={() => setPrintPreviewOpen(true)}
              disabled={!workspace}
              className="h-10 px-3.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Eye className="w-3.5 h-3.5" />
              {isAr ? 'معاينة A4' : 'A4 Preview'}
            </button>
            <button
              type="button"
              onClick={handlePrintNow}
              disabled={!workspace}
              className="h-10 px-3.5 rounded-lg btn-brand text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
            >
              <Printer className="w-3.5 h-3.5" />
              {isAr ? 'طباعة' : 'Print'}
            </button>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="no-print border border-red-200 bg-red-50 text-red-800 rounded-lg px-4 py-3 text-xs">
          {errorMsg}
        </div>
      )}

      {feedback && (
        <div
          className={`no-print border rounded-lg px-4 py-3 text-xs flex flex-wrap items-center justify-between gap-2 ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          <span className="flex items-center gap-2 font-medium">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            {feedback.msg}
          </span>
          {activeIssuedRecord?.verifyUrl && (
            <button
              type="button"
              onClick={() => handleCopyVerifyUrl(activeIssuedRecord.verifyUrl!)}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-300 bg-white text-emerald-800 text-[11px] font-semibold hover:bg-emerald-50"
            >
              <Copy className="w-3 h-3" />
              {copiedHash
                ? isAr
                  ? 'تم نسخ رابط التحقق'
                  : 'Copied Verify URL'
                : isAr
                  ? 'نسخ رابط التحقق QR'
                  : 'Copy QR Verify URL'}
            </button>
          )}
        </div>
      )}

      {workspace && (
        <div className="no-print grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          {/* Structured Form Editor */}
          <div className="xl:col-span-5 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Landmark className="w-4 h-4 text-emerald-700" />
                {isAr ? 'تحرير بيانات النموذج' : 'Form Field Editor'}
              </h3>
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {workspace.canEdit
                  ? isAr
                    ? 'صلاحية الإعداد والاعتماد متاحة'
                    : 'Edit & Issue Enabled'
                  : isAr
                    ? 'عرض فقط (للقراءة)'
                    : 'Read-Only View'}
              </span>
            </div>

            {/* Basic & Affiliation Fields */}
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الصفة' : 'Faculty Capacity'}
                  </label>
                  <select
                    value={capacity}
                    disabled={!workspace.canEdit}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      setCapacity(e.target.value as FacultyCapacityType);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white disabled:bg-slate-50"
                  >
                    <option value="COLLABORATING">
                      {getCapacityLabel('COLLABORATING', isAr)}
                    </option>
                    <option value="PERMANENT">{getCapacityLabel('PERMANENT', isAr)}</option>
                    <option value="VISITING">{getCapacityLabel('VISITING', isAr)}</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الدرجة العلمية' : 'Academic Rank'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={isAr ? academicRankAr : academicRankEn}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      if (isAr) setAcademicRankAr(e.target.value);
                      else setAcademicRankEn(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الكلية / المدرسة' : 'College / School'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={isAr ? collegeNameAr : collegeNameEn}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      if (isAr) setCollegeNameAr(e.target.value);
                      else setCollegeNameEn(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'القسم العلمي' : 'Academic Department'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={isAr ? departmentNameAr : departmentNameEn}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      if (isAr) setDepartmentNameAr(e.target.value);
                      else setDepartmentNameEn(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isAr
                    ? 'جهة العمل الأصلية لعضو هيئة التدريس'
                    : 'Original Workplace / Affiliation'}
                </label>
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={isAr ? originalWorkplaceAr : originalWorkplaceEn}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    if (isAr) setOriginalWorkplaceAr(e.target.value);
                    else setOriginalWorkplaceEn(e.target.value);
                  }}
                  placeholder={isAr ? 'مثال: وزارة الإسكان والتعمير' : 'e.g. Research Center'}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                />
              </div>
            </div>

            {/* Identity & Banking Section */}
            <div className="pt-3 border-t border-slate-200 space-y-3">
              <div className="text-xs font-bold text-slate-800">
                {isAr ? 'البيانات المالية والتعريفية' : 'Identity & Banking Details'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الرقم الوطني' : 'National ID'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={nationalId}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      setNationalId(e.target.value);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono tabular-nums disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الرقم الأكاديمي' : 'Academic Code'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={academicCode}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      setAcademicCode(e.target.value);
                    }}
                    placeholder="11-1-1-1976707"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono tabular-nums disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'اسم المصرف' : 'Bank Name'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={bankName}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      setBankName(e.target.value);
                    }}
                    placeholder={isAr ? 'مثال: الصحاري' : 'e.g. Sahara Bank'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    {isAr ? 'الفرع' : 'Bank Branch'}
                  </label>
                  <input
                    type="text"
                    disabled={!workspace.canEdit}
                    value={bankBranch}
                    onChange={(e) => {
                      setActiveIssuedRecord(null);
                      setBankBranch(e.target.value);
                    }}
                    placeholder={isAr ? 'مثال: الماية' : 'Branch name'}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isAr ? 'رقم الحساب المصرفي (15 رقم)' : 'Bank Account Number (15 Digits)'}
                </label>
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={bankAccountNo}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    setBankAccountNo(e.target.value);
                  }}
                  placeholder="201140000018368"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-mono tabular-nums disabled:bg-slate-50"
                />
              </div>
            </div>

            {/* Assigned Courses Lines Editor */}
            <div className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <div className="text-xs font-bold text-slate-800">
                  {isAr
                    ? `المقررات المكلف بتدريسها (${formatNumberEn(courses.length)})`
                    : `Assigned Courses (${formatNumberEn(courses.length)})`}
                </div>
                {workspace.canEdit && (
                  <button
                    type="button"
                    onClick={handleAddCourseLine}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-800 hover:text-emerald-900"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    {isAr ? 'إضافة مقرر' : 'Add Course'}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {courses.map((line, idx) => (
                  <div
                    key={`${line.courseId || 'custom'}-${idx}`}
                    className="border border-slate-200 rounded-lg p-2.5 bg-slate-50/70 space-y-2"
                  >
                    <div className="grid grid-cols-12 gap-2 items-center">
                      <div className="col-span-4">
                        <input
                          type="text"
                          disabled={!workspace.canEdit}
                          value={line.code}
                          onChange={(e) =>
                            handleUpdateCourseLine(idx, { code: e.target.value })
                          }
                          placeholder={isAr ? 'الرمز' : 'Code'}
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs font-mono bg-white"
                        />
                      </div>
                      <div className="col-span-7">
                        <input
                          type="text"
                          disabled={!workspace.canEdit}
                          value={isAr ? line.titleAr : line.titleEn}
                          onChange={(e) =>
                            handleUpdateCourseLine(
                              idx,
                              isAr
                                ? { titleAr: e.target.value }
                                : { titleEn: e.target.value }
                            )
                          }
                          placeholder={isAr ? 'اسم المقرر' : 'Course Title'}
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                        />
                      </div>
                      <div className="col-span-1 flex justify-end">
                        {workspace.canEdit && (
                          <button
                            type="button"
                            onClick={() => handleRemoveCourseLine(idx)}
                            className="p-1 text-red-600 hover:bg-red-50 rounded"
                            title={isAr ? 'حذف' : 'Remove'}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-12 gap-2 items-center text-[11px]">
                      <div className="col-span-4">
                        <select
                          disabled={!workspace.canEdit}
                          value={line.levelAr}
                          onChange={(e) =>
                            handleUpdateCourseLine(idx, {
                              levelAr: e.target.value,
                              levelEn:
                                e.target.value === 'دكتوراه'
                                  ? 'PhD'
                                  : e.target.value === 'استدراكي'
                                    ? 'Remedial'
                                    : "Master's",
                            })
                          }
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs bg-white"
                        >
                          <option value="ماجستير">{isAr ? 'ماجستير' : "Master's"}</option>
                          <option value="دكتوراه">{isAr ? 'دكتوراه' : 'PhD'}</option>
                          <option value="استدراكي">{isAr ? 'استدراكي' : 'Remedial'}</option>
                        </select>
                      </div>
                      <div className="col-span-3">
                        <input
                          type="number"
                          min={1}
                          max={12}
                          disabled={!workspace.canEdit}
                          value={line.creditHours}
                          onChange={(e) =>
                            handleUpdateCourseLine(idx, {
                              creditHours: Math.max(1, Number(e.target.value || 1)),
                            })
                          }
                          aria-label={isAr ? 'عدد الساعات' : 'Credit hours'}
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs font-mono tabular-nums bg-white"
                        />
                      </div>
                      <div className="col-span-3">
                        <input
                          type="number"
                          min={1}
                          max={60}
                          disabled={!workspace.canEdit}
                          value={line.lecturesCount}
                          onChange={(e) =>
                            handleUpdateCourseLine(idx, {
                              lecturesCount: Math.max(1, Number(e.target.value || 1)),
                            })
                          }
                          aria-label={isAr ? 'عدد المحاضرات' : 'Lectures count'}
                          className="w-full px-2 py-1 rounded border border-slate-300 text-xs font-mono tabular-nums bg-white"
                        />
                      </div>
                      <div className="col-span-2 text-center font-mono font-bold tabular-nums text-slate-900">
                        {formatNumberEn(
                          Number(line.creditHours || 0) * Number(line.lecturesCount || 0)
                        )}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div className="flex items-center justify-between text-xs font-bold text-slate-900 bg-slate-100 rounded-lg px-3 py-2">
                <span>
                  {isAr ? 'مجموع ساعات المحاضرات بالفصل' : 'Total Semester Lecture Hours'}
                </span>
                <span className="font-mono tabular-nums text-sm text-emerald-800">
                  {formatNumberEn(totalSemesterHours)}
                </span>
              </div>
            </div>

            {/* Signatories Editor */}
            <div className="pt-3 border-t border-slate-200 space-y-2.5">
              <div className="text-xs font-bold text-slate-800">
                {isAr ? 'أسماء جهات الاعتماد' : 'Signatories'}
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={signatories.deptHeadName}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    setSignatories((s) => ({ ...s, deptHeadName: e.target.value }));
                  }}
                  placeholder={isAr ? 'رئيس القسم' : 'Dept. Head'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={signatories.deanName}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    setSignatories((s) => ({ ...s, deanName: e.target.value }));
                  }}
                  placeholder={isAr ? 'عميد الكلية / المدرسة' : 'College Dean'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={signatories.facultyAffairsDirName}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    setSignatories((s) => ({ ...s, facultyAffairsDirName: e.target.value }));
                  }}
                  placeholder={
                    isAr ? 'مدير شؤون أعضاء هيئة التدريس' : 'Faculty Affairs Director'
                  }
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={signatories.vpAcademicName}
                  onChange={(e) => {
                    setActiveIssuedRecord(null);
                    setSignatories((s) => ({ ...s, vpAcademicName: e.target.value }));
                  }}
                  placeholder={isAr ? 'وكيل الجامعة للشؤون العلمية' : 'VP Academic Affairs'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={decreeRef}
                  onChange={(e) => setDecreeRef(e.target.value)}
                  placeholder={isAr ? 'رقم القرار / الإحالة (اختياري)' : 'Decree Ref (optional)'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
                <input
                  type="text"
                  disabled={!workspace.canEdit}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder={isAr ? 'ملاحظات إضافية (اختياري)' : 'Notes (optional)'}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs bg-white"
                />
              </div>

              {workspace.canEdit && (
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer pt-1">
                  <input
                    type="checkbox"
                    checked={syncProfileToUser}
                    onChange={(e) => setSyncProfileToUser(e.target.checked)}
                    className="rounded border-slate-300 text-emerald-700"
                  />
                  {isAr
                    ? 'حفظ الرقم الأكاديمي وجهة العمل والمصرف في الملف الدائم للأستاذ'
                    : 'Sync academic code, workplace & bank details to faculty profile'}
                </label>
              )}
            </div>

            {workspace.canEdit && (
              <div className="pt-3 border-t border-slate-200 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleSaveOrIssue(false)}
                  disabled={saving}
                  className="flex-1 h-10 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Save className="w-3.5 h-3.5" />
                  {isAr ? 'حفظ مسودة' : 'Save Draft'}
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveOrIssue(true)}
                  disabled={saving}
                  className="flex-1 h-10 px-3 rounded-lg btn-brand text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  {isAr ? 'إصدار واعتماد رسمي بـ QR' : 'Issue Official Form + QR'}
                </button>
              </div>
            )}
          </div>

          {/* Live Sheet Preview & Saved Forms Registry */}
          <div className="xl:col-span-7 space-y-5">
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 overflow-x-auto">
              <div className="flex items-center justify-between mb-3 pb-2 border-b border-slate-200">
                <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                  <FileText className="w-3.5 h-3.5 text-emerald-700" />
                  {isAr
                    ? 'معاينة الورقة الرسمية المباشرة'
                    : 'Live Official Form Preview'}
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {sheetData.serialNo}
                </span>
              </div>
              <FacultyAssignmentFormPrintSheet
                data={sheetData}
                performanceSummary={activeProfSummary}
                isAr={isAr}
                visualIdentity={visualIdentity}
                includedSections={includedSections}
                previewMode
              />
            </div>

            {/* Saved / Issued History */}
            <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-slate-900">
                  {isAr
                    ? `سجل نماذج التكليف المحفوظة والمصدرة (${formatNumberEn(
                        workspace.savedForms.length
                      )})`
                    : `Saved & Issued Assignment Forms (${formatNumberEn(
                        workspace.savedForms.length
                      )})`}
                </h4>
              </div>
              {workspace.savedForms.length === 0 ? (
                <p className="text-xs text-slate-500 py-3">
                  {isAr
                    ? 'لم يتم حفظ أو إصدار أي نموذج تكليف لهذا الأستاذ بعد.'
                    : 'No assignment forms saved or issued for this faculty member yet.'}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500 text-[11px]">
                        <th className="py-2 px-2 text-start">
                          {isAr ? 'الرقم المتسلسل' : 'Serial'}
                        </th>
                        <th className="py-2 px-2 text-start">{isAr ? 'النموذج' : 'Form'}</th>
                        <th className="py-2 px-2 text-start">{isAr ? 'الفصل' : 'Term'}</th>
                        <th className="py-2 px-2 text-center">
                          {isAr ? 'مجموع الساعات' : 'Hours'}
                        </th>
                        <th className="py-2 px-2 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                        <th className="py-2 px-2 text-start">{isAr ? 'التاريخ' : 'Updated'}</th>
                        <th className="py-2 px-2 text-end">{isAr ? 'إجراء' : 'Action'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {workspace.savedForms.map((rec) => (
                        <tr key={rec.id} className="border-b border-slate-100 last:border-b-0">
                          <td className="py-2 px-2 font-mono tabular-nums font-semibold text-slate-800">
                            {rec.serialNo}
                          </td>
                          <td className="py-2 px-2">
                            {rec.formCode === 'SH_M_303'
                              ? isAr
                                ? 'ش.م (303) معدل'
                                : 'SH.M (303)'
                              : isAr
                                ? 'التكليف الشامل'
                                : 'Comprehensive'}
                          </td>
                          <td className="py-2 px-2">{rec.termCode}</td>
                          <td className="py-2 px-2 text-center font-mono tabular-nums font-bold">
                            {formatNumberEn(rec.totalSemesterHours)}
                          </td>
                          <td className="py-2 px-2 text-center font-semibold">
                            <span
                              className={
                                rec.status === 'ISSUED' ? 'text-emerald-800' : 'text-amber-800'
                              }
                            >
                              {rec.status === 'ISSUED'
                                ? isAr
                                  ? 'معتمد QR'
                                  : 'Issued QR'
                                : isAr
                                  ? 'مسودة'
                                  : 'Draft'}
                            </span>
                          </td>
                          <td className="py-2 px-2 font-mono tabular-nums text-[11px] text-slate-600">
                            {formatDateTimeEn(rec.updatedAt, isAr, {
                              month: 'short',
                              day: 'numeric',
                              year: 'numeric',
                            })}
                          </td>
                          <td className="py-2 px-2 text-end">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleLoadSavedForm(rec)}
                                className="px-2 py-1 rounded border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {isAr ? 'فتح' : 'Load'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  handleLoadSavedForm(rec);
                                  setPrintPreviewOpen(true);
                                }}
                                className="px-2 py-1 rounded border border-slate-300 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                              >
                                {isAr ? 'معاينة' : 'Preview'}
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* A4 Print Preview Modal */}
      <PrintPreviewModal
        isOpen={printPreviewOpen}
        onClose={() => setPrintPreviewOpen(false)}
        onPrint={() => {
          setPrintPreviewOpen(false);
          handlePrintNow();
        }}
        title={
          formCode === 'SH_M_303'
            ? isAr
              ? 'معاينة طباعة نموذج ش.م (303) معدل'
              : 'Print Preview — Form SH.M (303)'
            : isAr
              ? 'معاينة طباعة نموذج التكليف الفصلي الشامل'
              : 'Print Preview — Comprehensive Faculty Assignment'
        }
        subtitle={`${isAr ? sheetData.facultyNameAr : sheetData.facultyNameEn} · ${sheetData.termCode}`}
        isAr={isAr}
        sections={printSectionOptions}
        includedSections={includedSections}
        onToggleSection={(id) =>
          setIncludedSections((prev) => ({
            ...prev,
            [id as AssignmentPrintSectionId]: !prev[id as AssignmentPrintSectionId],
          }))
        }
        onSelectAll={() => setIncludedSections(DEFAULT_ASSIGNMENT_PRINT_SECTIONS)}
        onResetDefault={() => setIncludedSections(DEFAULT_ASSIGNMENT_PRINT_SECTIONS)}
      >
        <FacultyAssignmentFormPrintSheet
          data={sheetData}
          performanceSummary={activeProfSummary}
          isAr={isAr}
          visualIdentity={visualIdentity}
          includedSections={includedSections}
          previewMode
        />
      </PrintPreviewModal>

      {/* Hidden A4 Print Target */}
      {printActive && (
        <FacultyAssignmentFormPrintSheet
          data={sheetData}
          performanceSummary={activeProfSummary}
          isAr={isAr}
          visualIdentity={visualIdentity}
          includedSections={includedSections}
        />
      )}
    </div>
  );
};
