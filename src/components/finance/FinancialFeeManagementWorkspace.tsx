import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  BookOpen,
  CheckCircle2,
  Coins,
  Download,
  Edit3,
  FileSpreadsheet,
  Lock,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Save,
  Search,
  ShieldAlert,
  Trash2,
  Unlock,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { DEGREE_TRACK_LABELS, LIFECYCLE_LABELS } from '../../i18n/translations';
import {
  AcademicProgramRecord,
  AcademicTermRecord,
  DegreeTrack,
  FinancialFeeCategory,
  FinancialFeeTypeRecord,
  FinancialHistoryEntry,
  ImposeFeeResponse,
  RoleCode,
  StudentLifecycleState,
  StudentRecord,
  StudentTuitionSummary,
  TuitionLedgerEntry,
  TuitionLedgerEntryType,
  TuitionWorkspaceResponse,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import { DocumentReissuePanel } from '../reports/DocumentReissuePanel';
import { SearchableSelect } from '../ui/SearchableSelect';
import { FeeSchedulePrintSheet } from './FeeSchedulePrintSheet';
import { PaymentReceiptPrintSheet } from './PaymentReceiptPrintSheet';

type FinanceSectionTab = 'catalog' | 'impose' | 'journal';

interface FinancialFeeManagementWorkspaceProps {
  students: StudentRecord[];
  programs: AcademicProgramRecord[];
  governedTerms: AcademicTermRecord[];
  tuitionWorkspace: TuitionWorkspaceResponse | null;
  financeHistory: FinancialHistoryEntry[];
  onRefresh: () => Promise<void> | void;
  onDataChanged: () => void;
  onOpenFinancialHoldModal: (student: StudentRecord, impose: boolean) => void;
  onNotify: (fb: { type: 'ok' | 'err'; text: string } | null) => void;
  initialSectionTab?: { nonce: number; tab: FinanceSectionTab };
}

const CATEGORY_LABELS: Record<FinancialFeeCategory, { ar: string; en: string }> = {
  TUITION: { ar: 'رسوم دراسية وقيد', en: 'Tuition & Registration' },
  EXAM_DEFENSE: { ar: 'امتحانات ومناقشات', en: 'Exams & Viva Defense' },
  ADMINISTRATIVE: { ar: 'رسوم إدارية', en: 'Administrative' },
  PENALTY: { ar: 'غرامات تأخير', en: 'Penalties' },
  DOCUMENT: { ar: 'وثائق وإفادات', en: 'Official Documents' },
};

const ENTRY_TYPE_LABELS: Record<TuitionLedgerEntryType, { ar: string; en: string }> = {
  TUITION_ASSESSMENT: { ar: 'تقييم رسوم فصلية', en: 'Term Tuition' },
  COURSE_FEE: { ar: 'رسم مقرر / استحقاق', en: 'Course / Statutory Fee' },
  SUPERVISION_FEE: { ar: 'رسم إشراف علمي', en: 'Supervision Fee' },
  SCHOLARSHIP_WAIVER: { ar: 'إعفاء / منحة', en: 'Waiver / Grant' },
  PAYMENT: { ar: 'دفعة سداد', en: 'Payment' },
  ADJUSTMENT: { ar: 'تسوية / عكس / غرامة', en: 'Adjustment / Penalty' },
};

function sanitizeCsvCell(val: unknown): string {
  const raw = val === null || val === undefined ? '' : String(val);
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function fmtLyd(value: number): string {
  return formatNumberEn(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export const FinancialFeeManagementWorkspace: React.FC<
  FinancialFeeManagementWorkspaceProps
> = ({
  students,
  programs,
  governedTerms,
  tuitionWorkspace,
  financeHistory,
  onRefresh,
  onDataChanged,
  onOpenFinancialHoldModal,
  onNotify,
  initialSectionTab,
}) => {
  const { locale, actor, apiFetch, publicData } = useAuth();
  const isAr = locale === 'ar-LY';

  const canManage = Boolean(
    tuitionWorkspace?.canManage && actor?.activeRole === RoleCode.FINANCE_OFFICER
  );
  const feeCatalog = tuitionWorkspace?.feeCatalog ?? [];
  const studentSummaries = tuitionWorkspace?.studentSummaries ?? [];
  const ledgerEntries = tuitionWorkspace?.entries ?? [];
  const schedules = tuitionWorkspace?.schedules ?? [];

  const [sectionTab, setSectionTab] = useState<FinanceSectionTab>(
    () => initialSectionTab?.tab ?? 'impose'
  );

  useEffect(() => {
    if (initialSectionTab?.tab) {
      setSectionTab(initialSectionTab.tab);
    }
  }, [initialSectionTab?.nonce, initialSectionTab?.tab]);

  // Fee Catalog filters & print preview
  const [catalogCategoryFilter, setCatalogCategoryFilter] = useState<'ALL' | FinancialFeeCategory>('ALL');
  const [catalogStatusFilter, setCatalogStatusFilter] = useState<'ALL' | 'ACTIVE' | 'INACTIVE'>('ALL');
  const [catalogSearch, setCatalogSearch] = useState('');
  const [showTariffPrintSheet, setShowTariffPrintSheet] = useState(false);
  const [receiptPrintEntry, setReceiptPrintEntry] = useState<TuitionLedgerEntry | null>(null);

  // Student Balances & Holds filters
  const [finSearch, setFinSearch] = useState('');
  const [finStatusFilter, setFinStatusFilter] = useState<'ALL' | 'HOLD' | 'BALANCE_DUE' | 'CLEAR'>(
    'ALL'
  );

  // Ledger Journal filters
  const [journalSearch, setJournalSearch] = useState('');
  const [journalDirectionFilter, setJournalDirectionFilter] = useState<'ALL' | 'DEBIT' | 'CREDIT'>(
    'ALL'
  );
  const [journalTypeFilter, setJournalTypeFilter] = useState<string>('ALL');

  // Program Tuition Schedules drafts
  const [scheduleDecreeRef, setScheduleDecreeRef] = useState('');
  const [feeDrafts, setFeeDrafts] = useState<
    Record<string, { registrationFee: number; perCreditFee: number; supervisionFee: number }>
  >({});
  const [savingFeeProgramId, setSavingFeeProgramId] = useState<string | null>(null);
  const [savingAllSchedules, setSavingAllSchedules] = useState(false);

  // Impose Fee Modal state
  const [imposeModalOpen, setImposeModalOpen] = useState(false);
  const [imposingFees, setImposingFees] = useState(false);
  const [imposeModalError, setImposeModalError] = useState<string | null>(null);
  const [imposeForm, setImposeForm] = useState({
    impositionMode: 'CATALOG_FEE' as 'CATALOG_FEE' | 'TERM_TUITION' | 'CUSTOM_FEE',
    targetScope: 'STUDENT' as 'STUDENT' | 'PROGRAM' | 'TRACK' | 'ALL_ACTIVE',
    studentId: '',
    programId: '',
    degreeTrack: DegreeTrack.HIGH_DIPLOMA_MASTERS,
    termCode: '',
    feeTypeId: '',
    customAmount: '',
    titleAr: '',
    titleEn: '',
    entryType: 'COURSE_FEE' as TuitionLedgerEntryType,
    includeSupervision: false,
    applyHoldIfDue: false,
    skipDuplicateInTerm: true,
    notifyStudents: true,
    dueDate: '',
    decreeRef: '',
    notes: '',
  });

  // Record Payment / Credit Modal state
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [savingPayment, setSavingPayment] = useState(false);
  const [paymentError, setPaymentError] = useState<string | null>(null);
  const [paymentForm, setPaymentForm] = useState({
    studentId: '',
    termCode: '',
    entryType: 'PAYMENT' as TuitionLedgerEntryType,
    amount: '',
    receiptNo: '',
    decreeRef: '',
    descriptionAr: '',
    autoClearHoldIfSettled: true,
  });

  // Bulk CSV Payment Import Modal state
  const [importPayModalOpen, setImportPayModalOpen] = useState(false);
  const [importPayTerm, setImportPayTerm] = useState('');
  const [importPayAutoClear, setImportPayAutoClear] = useState(true);
  const [importPayRows, setImportPayRows] = useState<
    Array<{ registrationNo: string; amount: number; receiptNo: string; termCode?: string; description?: string }>
  >([]);
  const [importPayFileName, setImportPayFileName] = useState('');
  const [importPayError, setImportPayError] = useState<string | null>(null);
  const [importingPayments, setImportingPayments] = useState(false);

  // Fee Catalog Item Modal state
  const [feeTypeModalOpen, setFeeTypeModalOpen] = useState(false);
  const [savingFeeType, setSavingFeeType] = useState(false);
  const [feeTypeError, setFeeTypeError] = useState<string | null>(null);
  const [feeTypeForm, setFeeTypeForm] = useState<{
    id?: string;
    code: string;
    nameAr: string;
    nameEn: string;
    category: FinancialFeeCategory;
    defaultAmount: string;
    appliesToTrack: 'ALL' | DegreeTrack;
    decreeRef: string;
    descriptionAr: string;
    descriptionEn: string;
  }>({
    code: '',
    nameAr: '',
    nameEn: '',
    category: 'ADMINISTRATIVE',
    defaultAmount: '150',
    appliesToTrack: 'ALL',
    decreeRef: '',
    descriptionAr: '',
    descriptionEn: '',
  });

  // Toggle Fee Type Active Modal
  const [toggleFeeTarget, setToggleFeeTarget] = useState<FinancialFeeTypeRecord | null>(null);
  const [toggleDecreeRef, setToggleDecreeRef] = useState('');
  const [togglingFee, setTogglingFee] = useState(false);

  // Delete Unused Fee Type Modal
  const [deleteFeeTarget, setDeleteFeeTarget] = useState<FinancialFeeTypeRecord | null>(null);
  const [deleteDecreeRef, setDeleteDecreeRef] = useState('');
  const [deletingFee, setDeletingFee] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Resolve Debit Entry (Waiver / Reversal) Modal state
  const [resolveEntryTarget, setResolveEntryTarget] = useState<TuitionLedgerEntry | null>(null);
  const [resolveMode, setResolveMode] = useState<'WAIVER' | 'REVERSAL'>('WAIVER');
  const [resolveAmount, setResolveAmount] = useState('');
  const [resolveDecreeRef, setResolveDecreeRef] = useState('');
  const [resolveReason, setResolveReason] = useState('');
  const [resolvingEntry, setResolvingEntry] = useState(false);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [enforcingOverdueHolds, setEnforcingOverdueHolds] = useState(false);

  // Sync defaults when data arrives
  useEffect(() => {
    const defaultTerm =
      governedTerms.find((t) => t.isCurrent)?.labelAr ||
      publicData?.activeTerm?.labelAr ||
      governedTerms[0]?.labelAr ||
      '';
    const activeCatalogFirst = feeCatalog.find((f) => f.isActive)?.id || feeCatalog[0]?.id || '';
    const firstStuId = studentSummaries[0]?.studentId || students[0]?.id || '';
    const firstProgId = programs[0]?.id || '';

    setImposeForm((prev) => ({
      ...prev,
      termCode: prev.termCode || defaultTerm,
      feeTypeId: prev.feeTypeId || activeCatalogFirst,
      studentId: prev.studentId || firstStuId,
      programId: prev.programId || firstProgId,
    }));
    setPaymentForm((prev) => ({
      ...prev,
      termCode: prev.termCode || defaultTerm,
      studentId: prev.studentId || firstStuId,
    }));
  }, [feeCatalog, governedTerms, programs, publicData?.activeTerm?.labelAr, studentSummaries, students]);

  useEffect(() => {
    if (!schedules.length) return;
    setFeeDrafts((prev) => {
      const next = { ...prev };
      for (const sc of schedules) {
        if (!next[sc.programId]) {
          next[sc.programId] = {
            registrationFee: sc.registrationFee,
            perCreditFee: sc.perCreditFee,
            supervisionFee: sc.supervisionFee,
          };
        }
      }
      return next;
    });
  }, [schedules]);

  // Esc key closes open modals cleanly
  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (showTariffPrintSheet) setShowTariffPrintSheet(false);
      else if (deleteFeeTarget && !deletingFee) setDeleteFeeTarget(null);
      else if (resolveEntryTarget && !resolvingEntry) setResolveEntryTarget(null);
      else if (toggleFeeTarget && !togglingFee) setToggleFeeTarget(null);
      else if (feeTypeModalOpen && !savingFeeType) setFeeTypeModalOpen(false);
      else if (importPayModalOpen && !importingPayments) setImportPayModalOpen(false);
      else if (paymentModalOpen && !savingPayment) setPaymentModalOpen(false);
      else if (imposeModalOpen && !imposingFees) setImposeModalOpen(false);
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, [
    deleteFeeTarget,
    deletingFee,
    feeTypeModalOpen,
    importPayModalOpen,
    importingPayments,
    imposeModalOpen,
    imposingFees,
    paymentModalOpen,
    resolveEntryTarget,
    resolvingEntry,
    savingFeeType,
    savingPayment,
    showTariffPrintSheet,
    toggleFeeTarget,
    togglingFee,
  ]);

  const summaryByStudentId = useMemo(() => {
    const map = new Map<string, StudentTuitionSummary>();
    for (const s of studentSummaries) {
      map.set(s.studentId, s);
    }
    return map;
  }, [studentSummaries]);

  const feeCatalogById = useMemo(() => {
    const map = new Map<string, FinancialFeeTypeRecord>();
    for (const f of feeCatalog) {
      map.set(f.id, f);
    }
    return map;
  }, [feeCatalog]);

  const financeStats = useMemo(() => {
    const totalDebits = studentSummaries.reduce((acc, s) => acc + s.totalDebits, 0);
    const totalCredits = studentSummaries.reduce((acc, s) => acc + s.totalCredits, 0);
    const totalOutstanding = studentSummaries.reduce(
      (acc, s) => acc + Math.max(0, s.balanceDue),
      0
    );
    const heldCount = students.filter((s) => s.financialHold).length;
    return {
      totalDebits: Number(totalDebits.toFixed(2)),
      totalCredits: Number(totalCredits.toFixed(2)),
      totalOutstanding: Number(totalOutstanding.toFixed(2)),
      heldCount,
      studentsWithDebt: studentSummaries.filter((s) => s.balanceDue > 0).length,
    };
  }, [studentSummaries, students]);

  const filteredFinanceRows = useMemo(() => {
    const q = finSearch.trim().toLowerCase();
    return students
      .map((stu) => {
        const sum = summaryByStudentId.get(stu.id);
        return {
          student: stu,
          totalDebits: sum?.totalDebits ?? 0,
          totalCredits: sum?.totalCredits ?? 0,
          balanceDue: sum?.balanceDue ?? 0,
        };
      })
      .filter(({ student, balanceDue }) => {
        if (finStatusFilter === 'HOLD' && !student.financialHold) return false;
        if (finStatusFilter === 'BALANCE_DUE' && balanceDue <= 0) return false;
        if (finStatusFilter === 'CLEAR' && (student.financialHold || balanceDue > 0)) return false;
        if (!q) return true;
        return (
          student.registrationNo.toLowerCase().includes(q) ||
          student.fullNameAr.toLowerCase().includes(q) ||
          student.fullNameEn.toLowerCase().includes(q) ||
          student.programNameAr.toLowerCase().includes(q)
        );
      });
  }, [finSearch, finStatusFilter, students, summaryByStudentId]);

  const filteredJournalEntries = useMemo(() => {
    const q = journalSearch.trim().toLowerCase();
    return ledgerEntries.filter((e) => {
      if (journalDirectionFilter !== 'ALL' && e.direction !== journalDirectionFilter) return false;
      if (journalTypeFilter !== 'ALL' && e.entryType !== journalTypeFilter) return false;
      if (!q) return true;
      return (
        e.registrationNo.toLowerCase().includes(q) ||
        e.studentNameAr.toLowerCase().includes(q) ||
        e.studentNameEn.toLowerCase().includes(q) ||
        e.descriptionAr.toLowerCase().includes(q) ||
        e.descriptionEn.toLowerCase().includes(q) ||
        (e.receiptNo ?? '').toLowerCase().includes(q) ||
        (e.decreeRef ?? '').toLowerCase().includes(q)
      );
    });
  }, [journalDirectionFilter, journalSearch, journalTypeFilter, ledgerEntries]);

  const selectedImposeCatalogFee = useMemo(
    () => feeCatalogById.get(imposeForm.feeTypeId) ?? null,
    [feeCatalogById, imposeForm.feeTypeId]
  );

  // Live preview of eligible students for Impose Modal
  const estimatedTargetStudents = useMemo(() => {
    const activeStudents = students.filter(
      (s) =>
        s.currentState !== StudentLifecycleState.GRADUATED &&
        s.currentState !== StudentLifecycleState.WITHDRAWN &&
        s.currentState !== StudentLifecycleState.DISMISSED_ACADEMIC &&
        s.currentState !== StudentLifecycleState.DISMISSED_PLAGIARISM
    );
    let pool: StudentRecord[] = [];
    if (imposeForm.targetScope === 'STUDENT') {
      pool = students.filter((s) => s.id === imposeForm.studentId);
    } else if (imposeForm.targetScope === 'PROGRAM') {
      pool = activeStudents.filter((s) => s.programId === imposeForm.programId);
    } else if (imposeForm.targetScope === 'TRACK') {
      pool = activeStudents.filter((s) => s.degreeTrack === imposeForm.degreeTrack);
    } else {
      pool = activeStudents;
    }

    if (
      imposeForm.impositionMode === 'CATALOG_FEE' &&
      selectedImposeCatalogFee &&
      selectedImposeCatalogFee.appliesToTrack !== 'ALL' &&
      imposeForm.targetScope !== 'STUDENT'
    ) {
      pool = pool.filter((s) => s.degreeTrack === selectedImposeCatalogFee.appliesToTrack);
    }
    return pool;
  }, [
    imposeForm.degreeTrack,
    imposeForm.impositionMode,
    imposeForm.programId,
    imposeForm.studentId,
    imposeForm.targetScope,
    selectedImposeCatalogFee,
    students,
  ]);

  const openImposeModal = useCallback(
    (presetStudentId?: string, presetFeeTypeId?: string) => {
      const defaultTerm =
        governedTerms.find((t) => t.isCurrent)?.labelAr ||
        publicData?.activeTerm?.labelAr ||
        governedTerms[0]?.labelAr ||
        '';
      const targetFee =
        (presetFeeTypeId ? feeCatalogById.get(presetFeeTypeId) : undefined) ??
        feeCatalog.find((f) => f.isActive) ??
        feeCatalog[0];
      setImposeForm((prev) => ({
        ...prev,
        impositionMode: presetFeeTypeId ? 'CATALOG_FEE' : prev.impositionMode,
        targetScope: presetStudentId ? 'STUDENT' : prev.targetScope,
        studentId: presetStudentId || prev.studentId || studentSummaries[0]?.studentId || students[0]?.id || '',
        termCode: prev.termCode || defaultTerm,
        feeTypeId: presetFeeTypeId || prev.feeTypeId || targetFee?.id || '',
        customAmount:
          (presetFeeTypeId || prev.impositionMode === 'CATALOG_FEE') && targetFee
            ? String(targetFee.defaultAmount)
            : prev.customAmount,
        decreeRef: '',
        notes: '',
      }));
      setImposeModalError(null);
      setImposeModalOpen(true);
    },
    [feeCatalog, feeCatalogById, governedTerms, publicData?.activeTerm?.labelAr, studentSummaries, students]
  );

  const dirtyScheduleProgramIds = useMemo(() => {
    const ids: string[] = [];
    for (const sc of schedules) {
      const draft = feeDrafts[sc.programId];
      if (!draft) continue;
      if (
        Number(draft.registrationFee) !== Number(sc.registrationFee) ||
        Number(draft.perCreditFee) !== Number(sc.perCreditFee) ||
        Number(draft.supervisionFee) !== Number(sc.supervisionFee)
      ) {
        ids.push(sc.programId);
      }
    }
    return ids;
  }, [feeDrafts, schedules]);

  const catalogStats = useMemo(() => {
    const counts: Record<'ALL' | FinancialFeeCategory, number> = {
      ALL: feeCatalog.length,
      TUITION: 0,
      DOCUMENT: 0,
      ADMINISTRATIVE: 0,
      EXAM_DEFENSE: 0,
      PENALTY: 0,
    };
    let activeCount = 0;
    for (const f of feeCatalog) {
      counts[f.category] = (counts[f.category] ?? 0) + 1;
      if (f.isActive) activeCount += 1;
    }
    return { counts, activeCount, inactiveCount: feeCatalog.length - activeCount };
  }, [feeCatalog]);

  const filteredFeeCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    return feeCatalog.filter((item) => {
      if (catalogCategoryFilter !== 'ALL' && item.category !== catalogCategoryFilter) return false;
      if (catalogStatusFilter === 'ACTIVE' && !item.isActive) return false;
      if (catalogStatusFilter === 'INACTIVE' && item.isActive) return false;
      if (!q) return true;
      return (
        item.code.toLowerCase().includes(q) ||
        item.nameAr.toLowerCase().includes(q) ||
        item.nameEn.toLowerCase().includes(q) ||
        (item.decreeRef || '').toLowerCase().includes(q)
      );
    });
  }, [catalogCategoryFilter, catalogSearch, catalogStatusFilter, feeCatalog]);

  const openPaymentModal = useCallback(
    (presetStudentId?: string, presetAmount?: number, presetTermCode?: string) => {
      const targetStuId =
        presetStudentId || studentSummaries[0]?.studentId || students[0]?.id || '';
      const sum = summaryByStudentId.get(targetStuId);
      const defaultAmt =
        presetAmount && presetAmount > 0
          ? presetAmount
          : sum && sum.balanceDue > 0
            ? sum.balanceDue
            : '';
      const defaultTerm =
        presetTermCode ||
        ledgerEntries.find((en) => en.studentId === targetStuId && en.direction === 'DEBIT')?.termCode ||
        governedTerms.find((t) => t.isCurrent)?.labelAr ||
        publicData?.activeTerm?.labelAr ||
        governedTerms[0]?.labelAr ||
        '';
      setPaymentForm({
        studentId: targetStuId,
        termCode: defaultTerm,
        entryType: 'PAYMENT',
        amount: defaultAmt ? String(defaultAmt) : '',
        receiptNo: '',
        decreeRef: '',
        descriptionAr: '',
        autoClearHoldIfSettled: true,
      });
      setPaymentError(null);
      setPaymentModalOpen(true);
    },
    [
      governedTerms,
      ledgerEntries,
      publicData?.activeTerm?.labelAr,
      studentSummaries,
      students,
      summaryByStudentId,
    ]
  );

  const paymentTermOptions = useMemo(() => {
    const names = new Set<string>();
    for (const t of governedTerms) names.add(t.labelAr);
    for (const e of ledgerEntries) if (e.termCode) names.add(e.termCode);
    if (paymentForm.termCode) names.add(paymentForm.termCode);
    if (importPayTerm) names.add(importPayTerm);
    return Array.from(names);
  }, [governedTerms, importPayTerm, ledgerEntries, paymentForm.termCode]);

  const parsePaymentCsvLine = (line: string, delimiter: string): string[] => {
    const result: string[] = [];
    let current = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          current += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === delimiter && !inQuotes) {
        result.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const handlePaymentCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportPayError(null);
    setImportPayFileName(file.name);
    const text = (await file.text()).replace(/^\uFEFF/, '');
    const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      setImportPayRows([]);
      setImportPayError(isAr ? 'الملف لا يحتوي على صفوف بيانات سداد.' : 'CSV file has no payment rows.');
      return;
    }
    const delimiter = lines[0].includes(';') && !lines[0].includes(',') ? ';' : ',';
    const headers = parsePaymentCsvLine(lines[0], delimiter).map((h) => h.toLowerCase().trim());
    const findCol = (aliases: string[]) => headers.findIndex((h) => aliases.some((a) => h === a || h.includes(a)));
    const regIdx = findCol(['registrationno', 'registration_no', 'reg_no', 'regno', 'رقم القيد', 'القيد']);
    const amtIdx = findCol(['amount', 'المبلغ', 'القيمة', 'paid']);
    const rcptIdx = findCol(['receiptno', 'receipt_no', 'receipt', 'الإيصال', 'ايصال', 'رقم الإيصال']);
    const termIdx = findCol(['termcode', 'term', 'الفصل']);
    const descIdx = findCol(['description', 'note', 'البيان', 'ملاحظ']);
    if (regIdx < 0 || amtIdx < 0 || rcptIdx < 0) {
      setImportPayRows([]);
      setImportPayError(
        isAr
          ? 'يجب أن يتضمن الملف الأعمدة: رقم القيد، المبلغ، رقم الإيصال.'
          : 'CSV must include columns: registrationNo, amount, receiptNo.'
      );
      return;
    }
    const parsed: Array<{
      registrationNo: string;
      amount: number;
      receiptNo: string;
      termCode?: string;
      description?: string;
    }> = [];
    const toLatinDigits = (s: string) =>
      s
        .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
    for (let i = 1; i < lines.length; i++) {
      const cols = parsePaymentCsvLine(lines[i], delimiter);
      const registrationNo = toLatinDigits((cols[regIdx] ?? '').trim());
      const amount = Number(toLatinDigits((cols[amtIdx] ?? '').replace(/,/g, '')));
      const receiptNo = (cols[rcptIdx] ?? '').trim();
      if (!registrationNo && !receiptNo && !cols[amtIdx]) continue;
      parsed.push({
        registrationNo,
        amount,
        receiptNo,
        termCode: termIdx >= 0 && cols[termIdx] ? cols[termIdx].trim() : undefined,
        description: descIdx >= 0 && cols[descIdx] ? cols[descIdx].trim() : undefined,
      });
    }
    setImportPayRows(parsed);
  };

  const handleDownloadPaymentTemplate = () => {
    const header = ['registrationNo', 'amount', 'receiptNo', 'termCode', 'description'];
    const sampleTerm =
      ledgerEntries.find((en) => en.direction === 'DEBIT')?.termCode ||
      governedTerms.find((t) => t.isCurrent)?.labelAr ||
      '';
    const unpaidRows = studentSummaries.filter((sum) => sum.balanceDue > 0);
    const dataRows =
      unpaidRows.length > 0
        ? unpaidRows.map((sum) => {
            const stu = students.find((s) => s.id === sum.studentId);
            const termForStu =
              ledgerEntries.find((en) => en.studentId === sum.studentId && en.direction === 'DEBIT')
                ?.termCode || sampleTerm;
            return [
              stu?.registrationNo || sum.registrationNo || '',
              String(sum.balanceDue),
              '',
              termForStu,
              isAr ? 'سداد مصرفي' : 'Bank payment',
            ];
          })
        : [
            [
              students[0]?.registrationNo || '4301001',
              String(summaryByStudentId.get(students[0]?.id || '')?.balanceDue || 1150),
              'RCPT-2026-0001',
              sampleTerm,
              isAr ? 'سداد مصرفي' : 'Bank payment',
            ],
          ];
    const csv = `\uFEFF${header.map(sanitizeCsvCell).join(',')}\n${dataRows
      .map((row) => row.map(sanitizeCsvCell).join(','))
      .join('\n')}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'payments-import-template.csv';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleImportPaymentsSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (importingPayments || importPayRows.length === 0) return;
    setImportPayError(null);
    setImportingPayments(true);
    try {
      const res = await apiFetch<{
        importedCount: number;
        totalAmount: number;
        holdsClearedCount: number;
        errors?: Array<{ row: number; messageAr: string; messageEn: string }>;
      }>('/api/v1/grad-studies/finance/tuition/import-payments', {
        method: 'POST',
        body: JSON.stringify({
          rows: importPayRows,
          defaultTermCode: importPayTerm || undefined,
          autoClearHoldIfSettled: importPayAutoClear,
        }),
      });
      if (!res.ok) {
        const rowDetails = Array.isArray(res.data?.errors) && res.data.errors.length > 0
          ? ' — ' + res.data.errors.slice(0, 4).map((er) => (isAr ? er.messageAr : er.messageEn)).join(' | ')
          : '';
        setImportPayError(
          (res.errorMessage || (isAr ? 'تعذر استيراد كشف السداد.' : 'Failed to import payment batch.')) + rowDetails
        );
        return;
      }
      setImportPayModalOpen(false);
      setImportPayRows([]);
      setImportPayFileName('');
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم استيراد ${formatNumberEn(res.data.importedCount)} دفعة سداد بإجمالي ${fmtLyd(res.data.totalAmount)} د.ل${res.data.holdsClearedCount > 0 ? ` · ورفع الحجز المالي عن ${formatNumberEn(res.data.holdsClearedCount)} طالب` : ''}.`
          : `Imported ${formatNumberEn(res.data.importedCount)} payment(s) totaling ${fmtLyd(res.data.totalAmount)} LYD.`,
      });
      await onRefresh();
      onDataChanged();
    } finally {
      setImportingPayments(false);
    }
  };

  const openFeeTypeModal = useCallback((existing?: FinancialFeeTypeRecord) => {
    if (existing) {
      setFeeTypeForm({
        id: existing.id,
        code: existing.code,
        nameAr: existing.nameAr,
        nameEn: existing.nameEn,
        category: existing.category,
        defaultAmount: String(existing.defaultAmount),
        appliesToTrack: existing.appliesToTrack,
        decreeRef: existing.decreeRef || '',
        descriptionAr: existing.descriptionAr || '',
        descriptionEn: existing.descriptionEn || '',
      });
    } else {
      setFeeTypeForm({
        code: '',
        nameAr: '',
        nameEn: '',
        category: 'ADMINISTRATIVE',
        defaultAmount: '150',
        appliesToTrack: 'ALL',
        decreeRef: '',
        descriptionAr: '',
        descriptionEn: '',
      });
    }
    setFeeTypeError(null);
    setFeeTypeModalOpen(true);
  }, []);

  const handleSaveTuitionSchedule = async (programId: string) => {
    const draft = feeDrafts[programId];
    if (!draft || savingFeeProgramId) return;
    if (scheduleDecreeRef.trim().length < 3) {
      onNotify({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال مرجع القرار المالي المعتمد (3 أحرف على الأقل) قبل تحديث لائحة الرسوم.'
          : 'Please enter an approved financial decree reference (min 3 characters) before updating fee schedules.',
      });
      return;
    }
    onNotify(null);
    setSavingFeeProgramId(programId);
    try {
      const res = await apiFetch(`/api/v1/grad-studies/finance/tuition/schedules/${programId}`, {
        method: 'PUT',
        body: JSON.stringify({
          ...draft,
          decreeRef: scheduleDecreeRef.trim(),
        }),
      });
      if (!res.ok) {
        onNotify({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحديث لائحة الرسوم.' : 'Failed to update fee schedule.'),
        });
        return;
      }
      onNotify({
        type: 'ok',
        text: isAr
          ? 'تم تحديث لائحة الرسوم الدراسية للبرنامج وتوثيقها في سجل التدقيق.'
          : 'Program tuition fee schedule updated and logged.',
      });
      await onRefresh();
    } finally {
      setSavingFeeProgramId(null);
    }
  };

  const handleSaveAllDirtySchedules = async () => {
    if (!dirtyScheduleProgramIds.length || savingAllSchedules) return;
    if (scheduleDecreeRef.trim().length < 3) {
      onNotify({
        type: 'err',
        text: isAr
          ? 'يرجى إدخال مرجع القرار المالي المعتمد (3 أحرف على الأقل) لحفظ جميع التعديلات.'
          : 'Please enter an approved financial decree reference (min 3 characters) to save all changes.',
      });
      return;
    }
    onNotify(null);
    setSavingAllSchedules(true);
    let savedCount = 0;
    try {
      for (const programId of dirtyScheduleProgramIds) {
        const draft = feeDrafts[programId];
        if (!draft) continue;
        const res = await apiFetch(`/api/v1/grad-studies/finance/tuition/schedules/${programId}`, {
          method: 'PUT',
          body: JSON.stringify({
            ...draft,
            decreeRef: scheduleDecreeRef.trim(),
          }),
        });
        if (!res.ok) {
          onNotify({
            type: 'err',
            text:
              res.errorMessage ||
              (isAr ? 'تعذر حفظ إحدى لوائح الرسوم.' : 'Failed to update a tuition schedule.'),
          });
          return;
        }
        savedCount += 1;
      }
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم تحديث ${formatNumberEn(savedCount)} لوائح رسوم دراسية وتوثيقها بالقرار المالي.`
          : `Updated ${formatNumberEn(savedCount)} program tuition fee schedule(s).`,
      });
      await onRefresh();
    } finally {
      setSavingAllSchedules(false);
    }
  };

  const handleImposeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (imposingFees) return;
    setImposeModalError(null);
    onNotify(null);
    setImposingFees(true);
    try {
      const res = await apiFetch<ImposeFeeResponse>('/api/v1/grad-studies/finance/fees/impose', {
        method: 'POST',
        body: JSON.stringify({
          impositionMode: imposeForm.impositionMode,
          targetScope: imposeForm.targetScope,
          studentIds:
            imposeForm.targetScope === 'STUDENT' && imposeForm.studentId
              ? [imposeForm.studentId]
              : undefined,
          programId:
            imposeForm.targetScope === 'PROGRAM' ? imposeForm.programId : undefined,
          degreeTrack:
            imposeForm.targetScope === 'TRACK' ? imposeForm.degreeTrack : undefined,
          termCode: imposeForm.termCode,
          feeTypeId:
            imposeForm.impositionMode === 'CATALOG_FEE' ? imposeForm.feeTypeId : undefined,
          customAmount:
            imposeForm.impositionMode !== 'TERM_TUITION' && imposeForm.customAmount !== ''
              ? Number(imposeForm.customAmount)
              : undefined,
          titleAr:
            imposeForm.impositionMode === 'CUSTOM_FEE' ? imposeForm.titleAr : undefined,
          titleEn:
            imposeForm.impositionMode === 'CUSTOM_FEE' ? imposeForm.titleEn : undefined,
          entryType:
            imposeForm.impositionMode === 'CUSTOM_FEE' ? imposeForm.entryType : undefined,
          includeSupervision: imposeForm.includeSupervision,
          applyHoldIfDue: imposeForm.applyHoldIfDue,
          skipDuplicateInTerm: imposeForm.skipDuplicateInTerm,
          notifyStudents: imposeForm.notifyStudents,
          dueDate: imposeForm.dueDate || undefined,
          decreeRef: imposeForm.decreeRef.trim(),
          notes: imposeForm.notes.trim() || undefined,
        }),
      });
      if (!res.ok) {
        setImposeModalError(
          res.errorMessage || (isAr ? 'تعذر فرض الرسوم المالية.' : 'Failed to impose fees.')
        );
        return;
      }
      setImposeModalOpen(false);
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم فرض الرسوم المالية بنجاح على ${formatNumberEn(res.data.imposedCount)} طالب بإجمالي ${fmtLyd(res.data.totalImposedAmount)} د.ل${res.data.skippedCount > 0 ? ` (تخطي ${formatNumberEn(res.data.skippedCount)} مكرر)` : ''}${res.data.holdsAppliedCount > 0 ? ` · وتفعيل الحجز المالي لـ ${formatNumberEn(res.data.holdsAppliedCount)}` : ''}.`
          : `Imposed ${fmtLyd(res.data.totalImposedAmount)} LYD across ${formatNumberEn(res.data.imposedCount)} student(s)${res.data.skippedCount > 0 ? ` (${res.data.skippedCount} skipped)` : ''}${res.data.holdsAppliedCount > 0 ? ` · ${res.data.holdsAppliedCount} hold(s) applied` : ''}.`,
      });
      await onRefresh();
      onDataChanged();
    } finally {
      setImposingFees(false);
    }
  };

  const handlePaymentSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPayment || !paymentForm.studentId) return;
    setPaymentError(null);
    onNotify(null);
    setSavingPayment(true);
    try {
      const res = await apiFetch<{
        amount: number;
        balanceDue: number;
        holdAutoCleared: boolean;
      }>('/api/v1/grad-studies/finance/tuition/entries', {
        method: 'POST',
        body: JSON.stringify({
          studentId: paymentForm.studentId,
          termCode: paymentForm.termCode || publicData?.activeTerm?.labelAr || '',
          entryType: paymentForm.entryType,
          amount: Number(paymentForm.amount),
          receiptNo: paymentForm.receiptNo.trim() || undefined,
          decreeRef: paymentForm.decreeRef.trim() || undefined,
          descriptionAr: paymentForm.descriptionAr.trim() || undefined,
          autoClearHoldIfSettled: paymentForm.autoClearHoldIfSettled,
        }),
      });
      if (!res.ok) {
        setPaymentError(
          res.errorMessage || (isAr ? 'تعذر تسجيل القيد المالي.' : 'Failed to post entry.')
        );
        return;
      }
      setPaymentModalOpen(false);
      onNotify({
        type: 'ok',
        text: res.data.holdAutoCleared
          ? isAr
            ? `تم تسجيل القيد المالي (${res.data.amount.toFixed(2)} د.ل) وتصفر الرصيد مع رفع الحجز المالي تلقائياً.`
            : `Posted ${res.data.amount.toFixed(2)} LYD; balance settled and hold auto-cleared.`
          : isAr
            ? `تم تسجيل القيد المالي (${res.data.amount.toFixed(2)} د.ل) — الرصيد المتبقي الآن ${res.data.balanceDue.toFixed(2)} د.ل.`
            : `Posted ${res.data.amount.toFixed(2)} LYD — remaining balance: ${res.data.balanceDue.toFixed(2)} LYD.`,
      });
      await onRefresh();
      onDataChanged();
    } finally {
      setSavingPayment(false);
    }
  };

  const handleSaveFeeTypeSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingFeeType) return;
    setFeeTypeError(null);
    onNotify(null);
    setSavingFeeType(true);
    try {
      const res = await apiFetch<{ feeType: FinancialFeeTypeRecord }>(
        '/api/v1/grad-studies/finance/fees/catalog',
        {
          method: 'POST',
          body: JSON.stringify({
            id: feeTypeForm.id,
            code: feeTypeForm.code,
            nameAr: feeTypeForm.nameAr,
            nameEn: feeTypeForm.nameEn,
            category: feeTypeForm.category,
            defaultAmount: Number(feeTypeForm.defaultAmount),
            appliesToTrack: feeTypeForm.appliesToTrack,
            decreeRef: feeTypeForm.decreeRef,
            descriptionAr: feeTypeForm.descriptionAr || undefined,
            descriptionEn: feeTypeForm.descriptionEn || undefined,
          }),
        }
      );
      if (!res.ok) {
        setFeeTypeError(
          res.errorMessage || (isAr ? 'تعذر حفظ بند الرسم.' : 'Failed to save fee type.')
        );
        return;
      }
      setFeeTypeModalOpen(false);
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم حفظ بند الرسم (${res.data.feeType.code}) في اللائحة المالية المعتمدة.`
          : `Saved fee catalog item (${res.data.feeType.code}).`,
      });
      await onRefresh();
    } finally {
      setSavingFeeType(false);
    }
  };

  const handleConfirmToggleFeeType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!toggleFeeTarget || togglingFee) return;
    onNotify(null);
    setTogglingFee(true);
    try {
      const nextActive = !toggleFeeTarget.isActive;
      const res = await apiFetch<{ feeType: FinancialFeeTypeRecord }>(
        `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(toggleFeeTarget.id)}/status`,
        {
          method: 'PATCH',
          body: JSON.stringify({
            isActive: nextActive,
            decreeRef: toggleDecreeRef.trim(),
          }),
        }
      );
      if (!res.ok) {
        onNotify({
          type: 'err',
          text: res.errorMessage || (isAr ? 'تعذر تحديث حالة الرسم.' : 'Failed to toggle fee status.'),
        });
        return;
      }
      setToggleFeeTarget(null);
      setToggleDecreeRef('');
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم ${nextActive ? 'تفعيل' : 'إيقاف'} بند الرسم (${res.data.feeType.code}).`
          : `Fee item (${res.data.feeType.code}) ${nextActive ? 'activated' : 'deactivated'}.`,
      });
      await onRefresh();
    } finally {
      setTogglingFee(false);
    }
  };

  const handleConfirmDeleteFeeType = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteFeeTarget || deletingFee) return;
    setDeleteError(null);
    onNotify(null);
    setDeletingFee(true);
    try {
      const res = await apiFetch<{ deletedId: string; code: string }>(
        `/api/v1/grad-studies/finance/fees/catalog/${encodeURIComponent(deleteFeeTarget.id)}`,
        {
          method: 'DELETE',
          body: JSON.stringify({ decreeRef: deleteDecreeRef.trim() }),
        }
      );
      if (!res.ok) {
        setDeleteError(
          res.errorMessage || (isAr ? 'تعذر حذف بند الرسم.' : 'Failed to delete fee item.')
        );
        return;
      }
      const deletedCode = res.data.code;
      setDeleteFeeTarget(null);
      setDeleteDecreeRef('');
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم حذف بند الرسم (${deletedCode}) نهائياً وتوثيق الإجراء في سجل التدقيق.`
          : `Deleted unused fee item (${deletedCode}) and recorded audit log.`,
      });
      await onRefresh();
    } finally {
      setDeletingFee(false);
    }
  };

  const handleExportCatalogCsv = () => {
    const header = [
      'Code',
      'Name (AR)',
      'Name (EN)',
      'Category',
      'Track',
      'Default Amount (LYD)',
      'Status',
      'Decree Ref',
      'Ledger Usage Count',
    ];
    const rows = filteredFeeCatalog.map((item) => [
      item.code,
      item.nameAr,
      item.nameEn,
      CATEGORY_LABELS[item.category]?.en ?? item.category,
      item.appliesToTrack,
      item.defaultAmount.toFixed(2),
      item.isActive ? 'ACTIVE' : 'INACTIVE',
      item.decreeRef ?? '',
      String(item.usageCount ?? 0),
    ]);
    const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(sanitizeCsvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `fee-catalog-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleResolveDebitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolveEntryTarget || resolvingEntry) return;
    setResolveError(null);
    onNotify(null);
    setResolvingEntry(true);
    try {
      const res = await apiFetch<{
        amount: number;
        balanceDue: number;
        mode: 'WAIVER' | 'REVERSAL';
        holdAutoCleared?: boolean;
      }>(
        `/api/v1/grad-studies/finance/tuition/entries/${encodeURIComponent(resolveEntryTarget.id)}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({
            mode: resolveMode,
            amount: resolveAmount !== '' ? Number(resolveAmount) : undefined,
            decreeRef: resolveDecreeRef.trim(),
            reason: resolveReason.trim(),
          }),
        }
      );
      if (!res.ok) {
        setResolveError(
          res.errorMessage || (isAr ? 'تعذر معالجة القيد المالي.' : 'Failed to resolve entry.')
        );
        return;
      }
      setResolveEntryTarget(null);
      const holdNoteAr = res.data.holdAutoCleared
        ? ' وتم رفع الحجز المالي تلقائياً لتسوية الرصيد.'
        : '';
      const holdNoteEn = res.data.holdAutoCleared
        ? ' Financial hold was automatically cleared.'
        : '';
      onNotify({
        type: 'ok',
        text: isAr
          ? `تم تنفيذ ${res.data.mode === 'WAIVER' ? 'الإعفاء المالي' : 'عكس القيد'} بقيمة ${res.data.amount.toFixed(2)} د.ل — الرصيد المتبقي للطالب: ${res.data.balanceDue.toFixed(2)} د.ل.${holdNoteAr}`
          : `${res.data.mode === 'WAIVER' ? 'Waiver' : 'Reversal'} of ${res.data.amount.toFixed(2)} LYD posted — remaining balance: ${res.data.balanceDue.toFixed(2)} LYD.${holdNoteEn}`,
      });
      await onRefresh();
      onDataChanged();
    } finally {
      setResolvingEntry(false);
    }
  };

  const handleEnforceOverdueHolds = async () => {
    if (enforcingOverdueHolds) return;
    onNotify(null);
    setEnforcingOverdueHolds(true);
    try {
      const res = await apiFetch<{
        evaluatedDate: string;
        holdsAppliedCount: number;
      }>('/api/v1/grad-studies/finance/fees/enforce-overdue-holds', {
        method: 'POST',
      });
      if (!res.ok) {
        onNotify({
          type: 'err',
          text:
            res.errorMessage ||
            (isAr ? 'تعذر فحص وتطبيق الحجز على الذمم المتأخرة.' : 'Failed to enforce overdue financial holds.'),
        });
        return;
      }
      const count = res.data.holdsAppliedCount ?? 0;
      onNotify({
        type: 'ok',
        text: isAr
          ? count > 0
            ? `تم تطبيق الحجز المالي التلقائي على ${formatNumberEn(count)} طالب/طالبة لوجود ذمم مالية متأخرة عن تاريخ الاستحقاق.`
            : 'جميع الحسابات ذات الذمم المتأخرة محجوزة بالفعل أو لا توجد استحقاقات متجاوزة للتاريخ.'
          : count > 0
            ? `Applied automated financial holds to ${formatNumberEn(count)} student(s) with overdue unpaid balances.`
            : 'No unheld students with overdue unpaid fee balances were found.',
      });
      await onRefresh();
      if (count > 0) onDataChanged();
    } finally {
      setEnforcingOverdueHolds(false);
    }
  };

  const handleExportJournalCsv = () => {
    const header = [
      'Entry ID',
      'Reg No',
      'Student Name',
      'Term',
      'Direction',
      'Entry Type',
      'Amount (LYD)',
      'Due Date',
      'Receipt No',
      'Decree Ref',
      'Description',
      'Officer',
      'Created At',
    ];
    const lines = [
      header.map(sanitizeCsvCell).join(','),
      ...filteredJournalEntries.map((row) =>
        [
          row.id,
          row.registrationNo,
          isAr ? row.studentNameAr : row.studentNameEn,
          row.termCode,
          row.direction,
          row.entryType,
          row.amount.toFixed(2),
          row.dueDate ?? '',
          row.receiptNo ?? '',
          row.decreeRef ?? '',
          isAr ? row.descriptionAr : row.descriptionEn,
          isAr ? row.createdByNameAr ?? '' : row.createdByNameEn ?? '',
          row.createdAt,
        ]
          .map(sanitizeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([`\uFEFF${lines.join('\n')}`], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `financial-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      {/* Top 4-KPI Financial Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">
            {isAr ? 'إجمالي الرسوم المفروضة' : 'Total Imposed Fees'}
          </div>
          <div className="mt-1 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-slate-900">
            {fmtLyd(financeStats.totalDebits)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-slate-500">LYD</span>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">
            {isAr ? 'إجمالي المحصل والإعفاءات' : 'Collected & Waivers'}
          </div>
          <div className="mt-1 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-emerald-800">
            {fmtLyd(financeStats.totalCredits)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-slate-500">LYD</span>
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">
            {isAr ? 'الذمم المالية المستحقة' : 'Outstanding Receivables'}
          </div>
          <div className="mt-1 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-amber-800">
            {fmtLyd(financeStats.totalOutstanding)}{' '}
            <span className="text-[11px] sm:text-xs font-normal text-slate-500">LYD</span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
            {isAr
              ? `${formatNumberEn(financeStats.studentsWithDebt)} طلبة عليهم ذمم`
              : `${formatNumberEn(financeStats.studentsWithDebt)} accounts due`}
          </div>
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3.5 sm:p-4">
          <div className="text-[11px] sm:text-xs text-slate-500">
            {isAr ? 'ملفات قيد الحجز المالي' : 'Active Financial Holds'}
          </div>
          <div className="mt-1 text-lg sm:text-2xl font-semibold font-mono tabular-nums text-red-700">
            {formatNumberEn(financeStats.heldCount)}
          </div>
          <div className="mt-1 text-[11px] text-slate-500">
            {isAr ? 'نتائج ومعدلات محجوبة تلقائياً' : 'GPA & grades auto-masked'}
          </div>
        </div>
      </div>

      {actor?.activeRole !== RoleCode.FINANCE_OFFICER && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 flex items-start gap-2.5">
          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            {isAr
              ? 'مبدأ فصل السلطات: إدارة لوائح الرسوم وفرض الاستحقاقات وتسجيل السداد والحجز المالي سلطة حصرية للمراقب المالي؛ يمكنك هنا استعراض الحالة فقط.'
              : 'Separation of Powers: Only FINANCE_OFFICER may configure fee catalogs, impose fees, post receipts, or manage financial holds.'}
          </div>
        </div>
      )}

      {/* Workspace Segmented Navigation + Primary Impose CTA */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
        <div
          role="tablist"
          aria-label={isAr ? 'أقسام إدارة وفرض الرسوم المالية' : 'Fee management sections'}
          className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto no-scrollbar max-w-full w-full sm:w-auto"
        >
          {(
            [
              {
                id: 'impose',
                icon: Receipt,
                ar: 'الأرصدة والسداد',
                en: 'Balances & Pay',
              },
              {
                id: 'catalog',
                icon: BookOpen,
                ar: 'دليل الرسوم',
                en: 'Fee Rules',
              },
              {
                id: 'journal',
                icon: FileSpreadsheet,
                ar: 'دفتر القيود',
                en: 'Ledger',
              },
            ] as const
          ).map((tItem) => {
            const Icon = tItem.icon;
            const active = sectionTab === tItem.id;
            return (
              <button
                key={tItem.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSectionTab(tItem.id)}
                className={`inline-flex items-center gap-1.5 px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-700 hover:text-slate-900'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                <span>{isAr ? tItem.ar : tItem.en}</span>
              </button>
            );
          })}
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleEnforceOverdueHolds}
              disabled={enforcingOverdueHolds}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-amber-50 hover:text-amber-900 hover:border-amber-200 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Lock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>
                {enforcingOverdueHolds
                  ? isAr
                    ? 'جاري الفحص...'
                    : 'Checking...'
                  : isAr
                    ? 'حجز المتأخرين'
                    : 'Overdue Holds'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setImportPayTerm(
                  ledgerEntries.find((en) => en.direction === 'DEBIT')?.termCode ||
                    governedTerms.find((t) => t.isCurrent)?.labelAr ||
                    ''
                );
                setImportPayRows([]);
                setImportPayFileName('');
                setImportPayError(null);
                setImportPayModalOpen(true);
              }}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'استيراد CSV' : 'Import CSV'}</span>
            </button>
            <button
              type="button"
              onClick={() => openPaymentModal()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'تسجيل سداد' : 'Record Payment'}</span>
            </button>
            <button
              type="button"
              onClick={() => openImposeModal()}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-800 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'فرض رسم' : 'Impose Fee'}</span>
            </button>
          </div>
        )}
      </div>

      {/* SECTION 1: IMPOSE FEES & STUDENT BALANCES */}
      {sectionTab === 'impose' && (
        <div className="space-y-4">
          {canManage &&
            (() => {
              const unpaid = studentSummaries.filter((sum) => sum.balanceDue > 0);
              if (unpaid.length === 0) return null;
              const unpaidTotal = unpaid.reduce((acc, row) => acc + Number(row.balanceDue || 0), 0);
              return (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-50/70 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <span className="font-medium text-amber-950">
                      {isAr
                        ? `${formatNumberEn(unpaid.length)} طلبة عليهم مستحقات غير مسددة بإجمالي ${fmtLyd(unpaidTotal)} د.ل`
                        : `${formatNumberEn(unpaid.length)} students with unpaid balance totaling ${fmtLyd(unpaidTotal)} LYD`}
                    </span>
                    <p className="text-[11px] text-amber-900/80 mt-0.5">
                      {isAr
                        ? 'الحجز المالي التلقائي متوقف لحين إدخال إيصالات السداد الفعلية.'
                        : 'Auto-hold stays off until real payment receipts are entered.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleDownloadPaymentTemplate}
                      className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-medium text-amber-950 hover:bg-amber-100 whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{isAr ? 'تحميل قائمة السداد (CSV)' : 'Download Unpaid CSV'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setImportPayTerm(
                          ledgerEntries.find((en) => en.direction === 'DEBIT')?.termCode ||
                            governedTerms.find((t) => t.isCurrent)?.labelAr ||
                            ''
                        );
                        setImportPayRows([]);
                        setImportPayFileName('');
                        setImportPayError(null);
                        setImportPayModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 rounded-md bg-emerald-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-900 whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                      <span>{isAr ? 'رفع إيصالات السداد (CSV)' : 'Upload Receipts CSV'}</span>
                    </button>
                  </div>
                </div>
              );
            })()}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  {isAr ? 'أرصدة الطلبة' : 'Student Balances'}
                </h3>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                <div className="relative w-full sm:w-56">
                  <Search
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={finSearch}
                    onChange={(e) => setFinSearch(e.target.value)}
                    placeholder={isAr ? 'بحث برقم القيد أو الاسم...' : 'Search reg no or name...'}
                    aria-label={isAr ? 'بحث برقم القيد أو الاسم' : 'Search reg no or name'}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white ps-8 pe-8 py-2 sm:py-1.5 text-sm sm:text-xs placeholder:text-slate-500"
                  />
                  {finSearch && (
                    <button
                      type="button"
                      onClick={() => setFinSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-1.5 inline-flex items-center justify-center w-7 h-7 sm:w-5 sm:h-5 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <SearchableSelect
                  value={finStatusFilter}
                  onChange={(v) =>
                    setFinStatusFilter((v || 'ALL') as 'ALL' | 'HOLD' | 'BALANCE_DUE' | 'CLEAR')
                  }
                  clearable
                  clearValue="ALL"
                  ariaLabel={isAr ? 'تصفية حسب الوضع المالي' : 'Filter by financial status'}
                  className="w-full sm:w-48"
                  options={[
                    { value: 'ALL', label: isAr ? 'كل الحالات المالية' : 'All Financial States' },
                    { value: 'BALANCE_DUE', label: isAr ? 'عليه ذمم مستحقة (> 0)' : 'Outstanding Balance (> 0)' },
                    { value: 'HOLD', label: isAr ? 'محجوز مالياً فقط' : 'Financial Hold Only' },
                    { value: 'CLEAR', label: isAr ? 'خالص ومفرج عنه' : 'Settled & Cleared' },
                  ]}
                />
                <button
                  type="button"
                  onClick={() => {
                    const header = ['Reg No', 'Student', 'Program', 'Total Debits (LYD)', 'Total Credits (LYD)', 'Balance Due (LYD)', 'Financial Hold'];
                    const lines = [
                      header.map(sanitizeCsvCell).join(','),
                      ...filteredFinanceRows.map(({ student: s, totalDebits, totalCredits, balanceDue }) =>
                        [
                          s.registrationNo,
                          isAr ? s.fullNameAr : s.fullNameEn,
                          isAr ? s.programNameAr : s.programNameEn,
                          totalDebits.toFixed(2),
                          totalCredits.toFixed(2),
                          balanceDue.toFixed(2),
                          s.financialHold ? 'HOLD' : 'CLEAR',
                        ]
                          .map(sanitizeCsvCell)
                          .join(',')
                      ),
                    ];
                    const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8;' });
                    const url = URL.createObjectURL(blob);
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = `finance-reconciliation-${new Date().toISOString().slice(0, 10)}.csv`;
                    document.body.appendChild(link);
                    link.click();
                    document.body.removeChild(link);
                    URL.revokeObjectURL(url);
                  }}
                  disabled={filteredFinanceRows.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isAr ? 'كشف مطابقة CSV' : 'Reconciliation CSV'}</span>
                </button>
                {(finSearch || finStatusFilter !== 'ALL') && (
                  <button
                    type="button"
                    onClick={() => {
                      setFinSearch('');
                      setFinStatusFilter('ALL');
                    }}
                    className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    <RotateCcw aria-hidden="true" className="w-3 h-3" />
                    <span>{isAr ? 'ضبط' : 'Reset'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Mobile Card List: Student Imposed Fee Balances */}
            <div className="md:hidden no-print divide-y divide-slate-200">
              {filteredFinanceRows.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-500">
                  {isAr
                    ? 'لا توجد ملفات طلبة مطابقة لمعايير التصفية.'
                    : 'No student financial accounts match this filter.'}
                </div>
              ) : (
                filteredFinanceRows.map(({ student: s, totalDebits, totalCredits, balanceDue }) => (
                  <div key={s.id} className="p-4 space-y-2.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] font-semibold text-slate-500">
                          {s.registrationNo}
                        </div>
                        <div className="text-sm font-semibold text-slate-900 truncate">
                          {isAr ? s.fullNameAr : s.fullNameEn}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {isAr ? s.programNameAr : s.programNameEn}
                        </div>
                      </div>
                      {s.financialHold ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-red-700 shrink-0">
                          <Lock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'حجز نشط' : 'Hold Active'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-800 shrink-0">
                          <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          <span>{isAr ? 'مفرج عنه' : 'Cleared'}</span>
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-center">
                      <div>
                        <div className="text-[10px] text-slate-500">{isAr ? 'المفروض' : 'Imposed'}</div>
                        <div className="font-mono tabular-nums font-medium text-slate-800">
                          {fmtLyd(totalDebits)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">{isAr ? 'المسدد' : 'Credits'}</div>
                        <div className="font-mono tabular-nums font-medium text-emerald-800">
                          {fmtLyd(totalCredits)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-slate-500">{isAr ? 'المتبقي' : 'Due'}</div>
                        <div
                          className={`font-mono tabular-nums font-semibold ${
                            balanceDue > 0 ? 'text-red-700' : 'text-emerald-800'
                          }`}
                        >
                          {fmtLyd(balanceDue)} LYD
                        </div>
                      </div>
                    </div>

                    <PermissionGate
                      allowedRoles={[RoleCode.FINANCE_OFFICER]}
                      requiredPermission="FINANCE_HOLD_MANAGE"
                      fallback={null}
                    >
                      <div className="grid grid-cols-3 gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => openImposeModal(s.id)}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-2 py-2 min-h-[40px] text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'فرض' : 'Impose'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => openPaymentModal(s.id, balanceDue > 0 ? balanceDue : undefined)}
                          className="inline-flex items-center justify-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-2 py-2 min-h-[40px] text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                        >
                          <Receipt className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'سداد' : 'Pay'}</span>
                        </button>
                        {s.financialHold ? (
                          <button
                            type="button"
                            onClick={() => onOpenFinancialHoldModal(s, false)}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-emerald-700 bg-emerald-800 px-2 py-2 min-h-[40px] text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                          >
                            <Unlock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                            <span>{isAr ? 'إفراج' : 'Clear'}</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onOpenFinancialHoldModal(s, true)}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-red-300 bg-red-50 px-2 py-2 min-h-[40px] text-xs font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                          >
                            <Lock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                            <span>{isAr ? 'حجز' : 'Hold'}</span>
                          </button>
                        )}
                      </div>
                    </PermissionGate>
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'رقم القيد' : 'Reg. No.'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'البرنامج' : 'Program'}</th>
                    <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'المفروض' : 'Imposed'}</th>
                    <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'المسدد' : 'Credits'}</th>
                    <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'المتبقي' : 'Balance Due'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الحالة' : 'Clearance'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراءات المالية' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredFinanceRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        {isAr
                          ? 'لا توجد ملفات طلبة مطابقة لمعايير التصفية.'
                          : 'No student financial accounts match this filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredFinanceRows.map(({ student: s, totalDebits, totalCredits, balanceDue }) => (
                      <tr key={s.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {s.registrationNo}
                        </td>
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">
                            {isAr ? s.fullNameAr : s.fullNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isAr ? LIFECYCLE_LABELS[s.currentState]?.ar : LIFECYCLE_LABELS[s.currentState]?.en}
                          </div>
                        </td>
                        <td className="py-2.5 px-4 text-slate-700">
                          {isAr ? s.programNameAr : s.programNameEn}
                        </td>
                        <td className="py-2.5 px-4 text-end font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {fmtLyd(totalDebits)}
                        </td>
                        <td className="py-2.5 px-4 text-end font-mono tabular-nums text-emerald-800 whitespace-nowrap">
                          {fmtLyd(totalCredits)}
                        </td>
                        <td
                          className={`py-2.5 px-4 text-end font-mono tabular-nums font-semibold whitespace-nowrap ${
                            balanceDue > 0 ? 'text-red-700' : 'text-emerald-800'
                          }`}
                        >
                          {fmtLyd(balanceDue)} LYD
                        </td>
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {s.financialHold ? (
                            <span className="inline-flex items-center gap-1 font-semibold text-red-700">
                              <Lock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                              <span>{isAr ? 'حجز نشط' : 'Hold Active'}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 font-semibold text-emerald-800">
                              <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                              <span>{isAr ? 'مفرج عنه' : 'Cleared'}</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4">
                          <PermissionGate
                            allowedRoles={[RoleCode.FINANCE_OFFICER]}
                            requiredPermission="FINANCE_HOLD_MANAGE"
                            fallback={<span className="text-slate-400">—</span>}
                          >
                            <div className="flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => openImposeModal(s.id)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <Plus className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>{isAr ? 'فرض رسم' : 'Impose'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(s.id, balanceDue > 0 ? balanceDue : undefined)}
                                className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                              >
                                <Receipt className="w-3 h-3 shrink-0" aria-hidden="true" />
                                <span>{isAr ? 'سداد' : 'Pay'}</span>
                              </button>
                              {s.financialHold ? (
                                <button
                                  type="button"
                                  onClick={() => onOpenFinancialHoldModal(s, false)}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
                                >
                                  <Unlock aria-hidden="true" className="w-3 h-3 shrink-0" />
                                  <span>{isAr ? 'رفع الحجز' : 'Clear Hold'}</span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => onOpenFinancialHoldModal(s, true)}
                                  className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 whitespace-nowrap"
                                >
                                  <Lock aria-hidden="true" className="w-3 h-3 shrink-0" />
                                  <span>{isAr ? 'حجز مالي' : 'Hold'}</span>
                                </button>
                              )}
                            </div>
                          </PermissionGate>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SECTION 2: TUITION SCHEDULES & OTHER SERVICE FEE CATALOG */}
      {sectionTab === 'catalog' && (
        <div className="space-y-6">
          {/* Regulatory Reference Banner */}
          <div className="rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-emerald-950 leading-relaxed max-w-3xl">
              <strong className="font-semibold">
                {isAr
                  ? 'ضوابط تحديد الرسوم (لائحة 2022م — الفصل الثامن):'
                  : 'Regulatory Basis (2022 Regulations — Chapter 8):'}
              </strong>{' '}
              {isAr
                ? 'تحدد قيمة الرسوم الدراسية للتخصص ورسوم الخدمات بقرار مالي معتمد (مادة 70)، وتدفع مقابل إيصال مالي قبل التسجيل (مادة 69)، ولا ترحل الرسوم إلا لأسباب تتعلق بالأكاديمية (مادة 71).'
                : 'Program tuition and service fees are set by approved financial decree (Art. 70), payable against receipt before registration (Art. 69), and deferred only for Academy-attributed causes (Art. 71).'}
            </div>
            <button
              type="button"
              onClick={() => setShowTariffPrintSheet(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-800 bg-white px-3.5 py-2 sm:py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
              <span>{isAr ? 'طباعة اللائحة الرسمية (A4)' : 'Print Official Tariff (A4)'}</span>
            </button>
          </div>

          {/* 1. Program Tuition Fee Schedules */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <Coins className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                  <h3 className="text-xs font-semibold text-slate-900">
                    {isAr
                      ? 'أولاً: تحديد الرسوم الدراسية حسب البرنامج الأكاديمي (د.ل)'
                      : 'I. Program Tuition Fee Schedules (LYD)'}
                  </h3>
                  {dirtyScheduleProgramIds.length > 0 && (
                    <span className="text-[11px] font-semibold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                      {isAr
                        ? `${formatNumberEn(dirtyScheduleProgramIds.length)} تعديلات غير محفوظة`
                        : `${formatNumberEn(dirtyScheduleProgramIds.length)} unsaved`}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'حدد رسم القيد الفصلي، قيمة الوحدة المعتمدة، ورسم الإشراف العلمي مع احتساب تلقائي للتكلفة التقديرية للبرنامج.'
                    : 'Configure per-term registration, per-credit, and supervision fees with automatic estimated program total calculation.'}
                </p>
              </div>
              {canManage && (
                <div className="flex flex-col sm:flex-row sm:items-center gap-2 w-full sm:w-auto">
                  <label
                    htmlFor="schedule-decree-ref-input"
                    className="text-[11px] font-medium text-slate-700 whitespace-nowrap"
                  >
                    {isAr ? 'مرجع القرار المالي *:' : 'Financial Decree Ref *:'}
                  </label>
                  <input
                    id="schedule-decree-ref-input"
                    type="text"
                    value={scheduleDecreeRef}
                    onChange={(e) => setScheduleDecreeRef(e.target.value)}
                    placeholder={isAr ? 'مثال: قرار-مالي-2026-14' : 'e.g., FIN-DEC-2026-14'}
                    className="w-full sm:w-48 min-h-[40px] sm:min-h-0 rounded border border-slate-300 bg-white px-2.5 py-1.5 sm:py-1 text-sm sm:text-xs font-mono"
                  />
                  {dirtyScheduleProgramIds.length > 1 && (
                    <button
                      type="button"
                      disabled={savingAllSchedules}
                      onClick={handleSaveAllDirtySchedules}
                      className="inline-flex items-center justify-center gap-1.5 rounded bg-emerald-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                    >
                      <Save className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>
                        {savingAllSchedules
                          ? '...'
                          : isAr
                            ? `حفظ الكل (${formatNumberEn(dirtyScheduleProgramIds.length)})`
                            : `Save All (${formatNumberEn(dirtyScheduleProgramIds.length)})`}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Mobile Card List: Program Tuition Fee Schedules */}
            <div className="md:hidden no-print divide-y divide-slate-200">
              {schedules.map((sc) => {
                const draft = feeDrafts[sc.programId] ?? {
                  registrationFee: sc.registrationFee,
                  perCreditFee: sc.perCreditFee,
                  supervisionFee: sc.supervisionFee,
                };
                const credits = sc.requiredCredits ?? 30;
                const estTotal =
                  Number(draft.registrationFee || 0) * 4 +
                  credits * Number(draft.perCreditFee || 0) +
                  Number(draft.supervisionFee || 0);
                const isDirty = dirtyScheduleProgramIds.includes(sc.programId);
                return (
                  <div
                    key={sc.programId}
                    className={`p-4 space-y-3 text-xs ${isDirty ? 'bg-amber-50/40' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-mono font-semibold text-slate-900">
                          {sc.programCode} · {formatNumberEn(credits)} {isAr ? 'وحدة' : 'cr'}
                        </div>
                        <div className="font-medium text-slate-800">
                          {isAr ? sc.programNameAr : sc.programNameEn}
                        </div>
                      </div>
                      <div className="text-end">
                        <div className="text-[10px] text-slate-500">
                          {isAr ? 'التكلفة التقديرية' : 'Est. Total'}
                        </div>
                        <div className="font-mono tabular-nums font-bold text-emerald-900">
                          {fmtLyd(estTotal)}
                        </div>
                      </div>
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-1">
                          {isAr ? 'القيد/فصل' : 'Reg./Term'}
                        </label>
                        {canManage ? (
                          <input
                            type="number"
                            min={0}
                            step={1}
                            aria-label={`${sc.programCode} registration fee mobile`}
                            value={draft.registrationFee}
                            onChange={(e) =>
                              setFeeDrafts((p) => ({
                                ...p,
                                [sc.programId]: { ...draft, registrationFee: Number(e.target.value) },
                              }))
                            }
                            className="w-full min-h-[40px] rounded border border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums text-sm"
                          />
                        ) : (
                          <div className="font-mono tabular-nums font-semibold text-slate-900">
                            {fmtLyd(sc.registrationFee)}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-1">
                          {isAr ? 'الوحدة' : 'Credit'}
                        </label>
                        {canManage ? (
                          <input
                            type="number"
                            min={0}
                            step={1}
                            aria-label={`${sc.programCode} per credit fee mobile`}
                            value={draft.perCreditFee}
                            onChange={(e) =>
                              setFeeDrafts((p) => ({
                                ...p,
                                [sc.programId]: { ...draft, perCreditFee: Number(e.target.value) },
                              }))
                            }
                            className="w-full min-h-[40px] rounded border border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums text-sm"
                          />
                        ) : (
                          <div className="font-mono tabular-nums font-semibold text-slate-900">
                            {fmtLyd(sc.perCreditFee)}
                          </div>
                        )}
                      </div>
                      <div>
                        <label className="block text-[10px] text-slate-500 mb-1">
                          {isAr ? 'الإشراف' : 'Superv.'}
                        </label>
                        {canManage ? (
                          <input
                            type="number"
                            min={0}
                            step={1}
                            aria-label={`${sc.programCode} supervision fee mobile`}
                            value={draft.supervisionFee}
                            onChange={(e) =>
                              setFeeDrafts((p) => ({
                                ...p,
                                [sc.programId]: { ...draft, supervisionFee: Number(e.target.value) },
                              }))
                            }
                            className="w-full min-h-[40px] rounded border border-slate-300 px-2 py-1.5 text-center font-mono tabular-nums text-sm"
                          />
                        ) : (
                          <div className="font-mono tabular-nums font-semibold text-slate-900">
                            {fmtLyd(sc.supervisionFee)}
                          </div>
                        )}
                      </div>
                    </div>
                    {canManage && (
                      <button
                        type="button"
                        disabled={savingFeeProgramId === sc.programId}
                        onClick={() => handleSaveTuitionSchedule(sc.programId)}
                        className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-emerald-700 bg-emerald-800 px-3 py-2 min-h-[40px] text-xs font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                      >
                        <Save className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{isAr ? 'تحديث اللائحة' : 'Save Tariff'}</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'البرنامج الأكاديمي' : 'Program'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'الوحدات' : 'Credits'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'رسم القيد / الفصل' : 'Reg. Fee / Term'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'رسم الوحدة' : 'Per Credit'}</th>
                    <th scope="col" className="py-2.5 px-3 text-center">{isAr ? 'رسم الإشراف العلمي' : 'Supervision'}</th>
                    <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'التكلفة التقديرية (4 فصول)' : 'Est. Total (4 Terms)'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'إجراء' : 'Action'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {schedules.map((sc) => {
                    const draft = feeDrafts[sc.programId] ?? {
                      registrationFee: sc.registrationFee,
                      perCreditFee: sc.perCreditFee,
                      supervisionFee: sc.supervisionFee,
                    };
                    const credits = sc.requiredCredits ?? 30;
                    const estTotal =
                      Number(draft.registrationFee || 0) * 4 +
                      credits * Number(draft.perCreditFee || 0) +
                      Number(draft.supervisionFee || 0);
                    const isDirty = dirtyScheduleProgramIds.includes(sc.programId);
                    return (
                      <tr
                        key={sc.programId}
                        className={isDirty ? 'bg-amber-50/40' : 'hover:bg-slate-50/70'}
                      >
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">
                            {isAr ? sc.programNameAr : sc.programNameEn}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            <span className="font-mono font-semibold text-slate-700 me-1.5">
                              {sc.programCode}
                            </span>
                            {isAr
                              ? DEGREE_TRACK_LABELS[sc.degreeTrack]?.ar
                              : DEGREE_TRACK_LABELS[sc.degreeTrack]?.en}
                            {sc.updatedAt && (
                              <span className="ms-2 font-mono text-[10px] text-slate-400">
                                · {formatDateTimeEn(sc.updatedAt)}
                              </span>
                            )}
                          </div>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums font-semibold text-slate-700">
                          {formatNumberEn(credits)}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {canManage ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`${sc.programCode} registration fee`}
                              value={draft.registrationFee}
                              onChange={(e) =>
                                setFeeDrafts((p) => ({
                                  ...p,
                                  [sc.programId]: { ...draft, registrationFee: Number(e.target.value) },
                                }))
                              }
                              className="w-24 rounded border border-slate-300 px-2 py-1 text-center font-mono tabular-nums"
                            />
                          ) : (
                            <span className="font-mono tabular-nums">
                              {fmtLyd(sc.registrationFee)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {canManage ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`${sc.programCode} per credit fee`}
                              value={draft.perCreditFee}
                              onChange={(e) =>
                                setFeeDrafts((p) => ({
                                  ...p,
                                  [sc.programId]: { ...draft, perCreditFee: Number(e.target.value) },
                                }))
                              }
                              className="w-24 rounded border border-slate-300 px-2 py-1 text-center font-mono tabular-nums"
                            />
                          ) : (
                            <span className="font-mono tabular-nums">
                              {fmtLyd(sc.perCreditFee)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {canManage ? (
                            <input
                              type="number"
                              min={0}
                              step={1}
                              aria-label={`${sc.programCode} supervision fee`}
                              value={draft.supervisionFee}
                              onChange={(e) =>
                                setFeeDrafts((p) => ({
                                  ...p,
                                  [sc.programId]: { ...draft, supervisionFee: Number(e.target.value) },
                                }))
                              }
                              className="w-24 rounded border border-slate-300 px-2 py-1 text-center font-mono tabular-nums"
                            />
                          ) : (
                            <span className="font-mono tabular-nums">
                              {fmtLyd(sc.supervisionFee)}
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-end font-mono tabular-nums font-bold text-emerald-900 whitespace-nowrap">
                          {fmtLyd(estTotal)} <span className="text-[10px] font-normal text-slate-500">LYD</span>
                        </td>
                        <td className="py-2.5 px-4">
                          {canManage ? (
                            <button
                              type="button"
                              disabled={savingFeeProgramId === sc.programId}
                              onClick={() => handleSaveTuitionSchedule(sc.programId)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                            >
                              <Save className="w-3 h-3" aria-hidden="true" />
                              <span>{isAr ? 'تحديث' : 'Save'}</span>
                            </button>
                          ) : (
                            <span className="text-slate-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* 2. Other Service, Document, Exam & Penalty Fees Catalog */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  {isAr
                    ? 'ثانياً: رسوم الخدمات الأخرى والوثائق والامتحانات والغرامات (د.ل)'
                    : 'II. Other Services, Documents, Exams & Penalty Fees (LYD)'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'إدارة وتسعير رسوم الوثائق الرسمية (كشف الدرجات، إفادات القيد والتخرج)، المعادلات، الامتحانات والمناقشات، والغرامات الإدارية.'
                    : 'Manage and price official documents (transcripts, enrollment & graduation certificates), equivalency, exams, viva defense, and administrative fees.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={handleExportCatalogCsv}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                </button>
                {canManage && (
                  <button
                    type="button"
                    onClick={() => openFeeTypeModal()}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 flex-1 sm:flex-none text-xs font-medium text-white hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    <span>{isAr ? 'إضافة رسم خدمة / بند جديد' : 'Add Service / Fee Item'}</span>
                  </button>
                )}
              </div>
            </div>

            {/* Catalog Mini KPI Strip */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 px-4 py-3 border-b border-slate-200 bg-white text-xs">
              <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2">
                <div className="text-[11px] text-slate-500">{isAr ? 'بنود الرسوم المفعّلة' : 'Active Fee Items'}</div>
                <div className="font-mono text-base font-bold text-emerald-800">
                  {formatNumberEn(catalogStats.activeCount)}{' '}
                  <span className="text-[11px] font-normal text-slate-400">
                    / {formatNumberEn(catalogStats.counts.ALL)}
                  </span>
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2">
                <div className="text-[11px] text-slate-500">{isAr ? 'رسوم الوثائق والإفادات' : 'Document Fees'}</div>
                <div className="font-mono text-base font-bold text-slate-900">
                  {formatNumberEn(catalogStats.counts.DOCUMENT)}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2">
                <div className="text-[11px] text-slate-500">{isAr ? 'الخدمات الإدارية والأكاديمية' : 'Admin & Service Fees'}</div>
                <div className="font-mono text-base font-bold text-slate-900">
                  {formatNumberEn(catalogStats.counts.ADMINISTRATIVE)}
                </div>
              </div>
              <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2">
                <div className="text-[11px] text-slate-500">{isAr ? 'الامتحانات والمناقشات' : 'Exams & Viva'}</div>
                <div className="font-mono text-base font-bold text-slate-900">
                  {formatNumberEn(catalogStats.counts.EXAM_DEFENSE)}
                </div>
              </div>
            </div>

            {/* Category Filter Tabs + Search + Status Filter */}
            <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/40 space-y-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL', ar: 'الكل', en: 'All' },
                    { id: 'DOCUMENT', ar: 'وثائق وإفادات', en: 'Documents' },
                    { id: 'ADMINISTRATIVE', ar: 'خدمات إدارية', en: 'Services' },
                    { id: 'EXAM_DEFENSE', ar: 'امتحانات ومناقشات', en: 'Exams & Viva' },
                    { id: 'TUITION', ar: 'رسوم دراسية وقيد', en: 'Tuition' },
                    { id: 'PENALTY', ar: 'غرامات', en: 'Penalties' },
                  ] as const
                ).map((cat) => {
                  const selected = catalogCategoryFilter === cat.id;
                  const count = catalogStats.counts[cat.id] ?? 0;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setCatalogCategoryFilter(cat.id)}
                      className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                        selected
                          ? 'border-emerald-800 bg-emerald-800 text-white'
                          : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{isAr ? cat.ar : cat.en}</span>
                      <span
                        className={`font-mono text-[10px] ${
                          selected ? 'text-emerald-100' : 'text-slate-400'
                        }`}
                      >
                        {formatNumberEn(count)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1">
                  <Search
                    className="w-3.5 h-3.5 text-slate-400 absolute start-3 top-1/2 -translate-y-1/2"
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    value={catalogSearch}
                    onChange={(e) => setCatalogSearch(e.target.value)}
                    placeholder={
                      isAr
                        ? 'ابحث بالرمز أو اسم الرسم / الخدمة أو مرجع القرار...'
                        : 'Search by code, fee/service name, or decree ref...'
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-3 py-1.5 text-xs"
                  />
                </div>
                <select
                  aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
                  value={catalogStatusFilter}
                  onChange={(e) =>
                    setCatalogStatusFilter(e.target.value as 'ALL' | 'ACTIVE' | 'INACTIVE')
                  }
                  className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs sm:w-40"
                >
                  <option value="ALL">{isAr ? 'جميع الحالات' : 'All Statuses'}</option>
                  <option value="ACTIVE">{isAr ? 'مفعّل فقط' : 'Active Only'}</option>
                  <option value="INACTIVE">{isAr ? 'موقوف فقط' : 'Inactive Only'}</option>
                </select>
              </div>
            </div>

            {/* Mobile Card List: Statutory Fee Catalog */}
            <div className="md:hidden no-print divide-y divide-slate-200">
              {filteredFeeCatalog.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-500">
                  {isAr ? 'لا توجد بنود رسوم مطابقة للبحث.' : 'No fee items match your filter.'}
                </div>
              ) : (
                filteredFeeCatalog.map((item) => {
                  const usedCount = item.usageCount ?? 0;
                  return (
                    <div key={item.id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] font-semibold text-slate-500">
                            {item.code}
                          </div>
                          <div className="text-sm font-semibold text-slate-900">
                            {isAr ? item.nameAr : item.nameEn}
                          </div>
                        </div>
                        <span
                          className={`text-xs font-semibold shrink-0 ${
                            item.isActive ? 'text-emerald-800' : 'text-slate-500'
                          }`}
                        >
                          {item.isActive ? (isAr ? 'مفعّل' : 'Active') : isAr ? 'موقوف' : 'Inactive'}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
                        <span>{isAr ? CATEGORY_LABELS[item.category]?.ar : CATEGORY_LABELS[item.category]?.en}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-900">
                          {fmtLyd(item.defaultAmount)} LYD
                        </span>
                        {item.decreeRef && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{item.decreeRef}</span>
                          </>
                        )}
                      </div>
                      {canManage && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {item.isActive && (
                            <button
                              type="button"
                              onClick={() => openImposeModal(undefined, item.id)}
                              className="inline-flex items-center justify-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-1.5 text-xs font-medium text-emerald-900 whitespace-nowrap"
                            >
                              <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{isAr ? 'فرض' : 'Impose'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openFeeTypeModal(item)}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'تعديل' : 'Edit'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setToggleFeeTarget(item);
                              setToggleDecreeRef('');
                            }}
                            className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 whitespace-nowrap"
                          >
                            <Ban className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{item.isActive ? (isAr ? 'إيقاف' : 'Disable') : isAr ? 'تفعيل' : 'Enable'}</span>
                          </button>
                          {usedCount === 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setDeleteFeeTarget(item);
                                setDeleteDecreeRef('');
                                setDeleteError(null);
                              }}
                              className="inline-flex items-center justify-center gap-1 rounded-md border border-red-200 bg-white px-3 py-1.5 text-xs font-medium text-red-700 whitespace-nowrap"
                            >
                              <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                              <span>{isAr ? 'حذف' : 'Delete'}</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الرمز' : 'Code'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'بيان الرسم / الخدمة' : 'Fee / Service Name'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'التصنيف' : 'Category'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'المسار' : 'Track'}</th>
                    <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'القيمة (د.ل)' : 'Fee (LYD)'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'القرار' : 'Decree'}</th>
                    <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                    {canManage && (
                      <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'إدارة' : 'Actions'}</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredFeeCatalog.length === 0 ? (
                    <tr>
                      <td colSpan={canManage ? 8 : 7} className="py-8 text-center text-slate-500">
                        {isAr ? 'لا توجد بنود رسوم مطابقة للبحث.' : 'No fee items match your filter.'}
                      </td>
                    </tr>
                  ) : (
                    filteredFeeCatalog.map((item) => {
                      const usedCount = item.usageCount ?? 0;
                      return (
                        <tr key={item.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                            {item.code}
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">
                              {isAr ? item.nameAr : item.nameEn}
                            </div>
                            {(isAr ? item.descriptionAr : item.descriptionEn) && (
                              <div className="text-[11px] text-slate-500 max-w-md truncate">
                                {isAr ? item.descriptionAr : item.descriptionEn}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {isAr
                              ? CATEGORY_LABELS[item.category]?.ar
                              : CATEGORY_LABELS[item.category]?.en}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 whitespace-nowrap">
                            {item.appliesToTrack === 'ALL'
                              ? isAr
                                ? 'جميع الدرجات'
                                : 'All Tracks'
                              : isAr
                                ? DEGREE_TRACK_LABELS[item.appliesToTrack]?.ar
                                : DEGREE_TRACK_LABELS[item.appliesToTrack]?.en}
                          </td>
                          <td className="py-2.5 px-3 text-end font-mono tabular-nums font-semibold text-slate-900 whitespace-nowrap">
                            {fmtLyd(item.defaultAmount)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                            {item.decreeRef || '—'}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`text-xs font-medium ${
                                item.isActive ? 'text-emerald-800' : 'text-slate-500'
                              }`}
                            >
                              {item.isActive
                                ? isAr
                                  ? 'مفعّل'
                                  : 'Active'
                                : isAr
                                  ? 'موقوف'
                                  : 'Inactive'}
                            </span>
                            {usedCount > 0 && (
                              <div className="text-[10px] text-slate-400 font-mono">
                                {formatNumberEn(usedCount)} {isAr ? 'قيد' : 'used'}
                              </div>
                            )}
                          </td>
                          {canManage && (
                            <td className="py-2.5 px-4">
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.isActive && (
                                  <button
                                    type="button"
                                    onClick={() => openImposeModal(undefined, item.id)}
                                    title={isAr ? 'فرض هذا الرسم على طالب أو دفعة' : 'Quick impose this fee'}
                                    className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                                  >
                                    <Zap className="w-3 h-3" aria-hidden="true" />
                                    <span>{isAr ? 'فرض' : 'Impose'}</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => openFeeTypeModal(item)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <Edit3 className="w-3 h-3" aria-hidden="true" />
                                  <span>{isAr ? 'تعديل' : 'Edit'}</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setToggleFeeTarget(item);
                                    setToggleDecreeRef('');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                >
                                  <Ban className="w-3 h-3" aria-hidden="true" />
                                  <span>
                                    {item.isActive
                                      ? isAr
                                        ? 'إيقاف'
                                        : 'Disable'
                                      : isAr
                                        ? 'تفعيل'
                                        : 'Enable'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  disabled={usedCount > 0}
                                  title={
                                    usedCount > 0
                                      ? isAr
                                        ? `مرتبط بـ ${usedCount} قيد مالي — استخدم الإيقاف بدلاً من الحذف`
                                        : `Used in ${usedCount} ledger entries — deactivate instead`
                                      : isAr
                                        ? 'حذف بند غير مستخدم'
                                        : 'Delete unused fee item'
                                  }
                                  onClick={() => {
                                    setDeleteFeeTarget(item);
                                    setDeleteDecreeRef('');
                                    setDeleteError(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap"
                                >
                                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Document Reissue Tariffs & Requests */}
          <DocumentReissuePanel
            mode="finance"
            students={students}
            onDataChanged={() => {
              onRefresh();
              onDataChanged();
            }}
          />
        </div>
      )}

      {/* SECTION 3: LEDGER JOURNAL & CLEARANCE AUDIT */}
      {sectionTab === 'journal' && (
        <div className="space-y-6">
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-900">
                  {isAr
                    ? 'سجل الرسوم المفروضة والإيصالات والقيود المالية'
                    : 'Imposed Fees, Receipts & Financial Ledger Journal'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'قيود محاسبية غير قابلة للحذف؛ مع إتاحة السداد أو الإعفاء الموثق أو عكس القيد بقرار مالي.'
                    : 'Immutable financial ledger with payment collection, authorized waiver, and decree-backed reversal entries.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                <div className="relative w-full sm:w-52">
                  <Search
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-2.5 pointer-events-none"
                  />
                  <input
                    type="text"
                    value={journalSearch}
                    onChange={(e) => setJournalSearch(e.target.value)}
                    placeholder={isAr ? 'بحث بالطالب أو الإيصال...' : 'Search student or receipt...'}
                    className="w-full min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white ps-8 pe-8 py-2 sm:py-1.5 text-sm sm:text-xs placeholder:text-slate-500"
                  />
                  {journalSearch && (
                    <button
                      type="button"
                      onClick={() => setJournalSearch('')}
                      aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                      className="absolute top-1/2 -translate-y-1/2 end-1.5 inline-flex items-center justify-center w-7 h-7 sm:w-5 sm:h-5 text-slate-500 hover:text-slate-800"
                    >
                      <X aria-hidden="true" className="w-3 h-3" />
                    </button>
                  )}
                </div>
                <select
                  value={journalDirectionFilter}
                  onChange={(e) =>
                    setJournalDirectionFilter(e.target.value as 'ALL' | 'DEBIT' | 'CREDIT')
                  }
                  aria-label={isAr ? 'اتجاه القيد' : 'Filter by direction'}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 sm:py-1.5 text-sm sm:text-xs"
                >
                  <option value="ALL">{isAr ? 'كل القيود (مدين ودائن)' : 'All Entries'}</option>
                  <option value="DEBIT">{isAr ? 'رسوم مفروضة (مدين)' : 'Imposed Fees (Debit)'}</option>
                  <option value="CREDIT">{isAr ? 'سداد وإعفاءات (دائن)' : 'Payments & Waivers (Credit)'}</option>
                </select>
                <select
                  value={journalTypeFilter}
                  onChange={(e) => setJournalTypeFilter(e.target.value)}
                  aria-label={isAr ? 'نوع القيد' : 'Filter by entry type'}
                  className="w-full sm:w-auto min-h-[40px] sm:min-h-0 rounded-lg border border-slate-300 bg-white px-2.5 py-2 sm:py-1.5 text-sm sm:text-xs"
                >
                  <option value="ALL">{isAr ? 'كل الأنواع' : 'All Entry Types'}</option>
                  {(Object.keys(ENTRY_TYPE_LABELS) as TuitionLedgerEntryType[]).map((k) => (
                    <option key={k} value={k}>
                      {isAr ? ENTRY_TYPE_LABELS[k].ar : ENTRY_TYPE_LABELS[k].en}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportJournalCsv}
                  disabled={filteredJournalEntries.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 sm:py-1.5 min-h-[40px] sm:min-h-0 w-full sm:w-auto text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{isAr ? 'تصدير CSV' : 'Export CSV'}</span>
                </button>
              </div>
            </div>

            {/* Quick Summary Filter Strip */}
            <div className="flex flex-wrap items-center gap-1.5 border-b border-slate-200 bg-white px-4 py-2.5 text-[11px]">
              {(
                [
                  { id: 'ALL', ar: 'كل القيود', en: 'All', count: ledgerEntries.length },
                  {
                    id: 'DEBIT',
                    ar: 'استحقاقات (مدين)',
                    en: 'Debits',
                    count: ledgerEntries.filter((e) => e.direction === 'DEBIT').length,
                  },
                  {
                    id: 'CREDIT',
                    ar: 'سداد وإعفاءات (دائن)',
                    en: 'Payments / Credits',
                    count: ledgerEntries.filter((e) => e.direction === 'CREDIT').length,
                  },
                ] as const
              ).map((pill) => (
                <button
                  key={pill.id}
                  type="button"
                  onClick={() => setJournalDirectionFilter(pill.id)}
                  className={`rounded-md px-2.5 py-1 font-medium transition-colors whitespace-nowrap ${
                    journalDirectionFilter === pill.id
                      ? 'bg-emerald-800 text-white'
                      : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {isAr ? pill.ar : pill.en}{' '}
                  <span className="font-mono">({formatNumberEn(pill.count)})</span>
                </button>
              ))}
            </div>

            {/* Mobile Card List: Ledger Journal */}
            <div className="md:hidden no-print divide-y divide-slate-200">
              {filteredJournalEntries.length === 0 ? (
                <div className="py-8 px-4 text-center text-xs text-slate-500">
                  {isAr
                    ? 'لا توجد قيود مالية مسجلة مطابقة للبحث.'
                    : 'No ledger entries match the current filters.'}
                </div>
              ) : (
                filteredJournalEntries.map((en) => {
                  const isDebit = en.direction === 'DEBIT';
                  return (
                    <div key={en.id} className="p-4 space-y-2 text-xs">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-mono text-[11px] text-slate-500">
                            {en.registrationNo}
                          </div>
                          <div className="text-sm font-semibold text-slate-900 truncate">
                            {isAr ? en.studentNameAr : en.studentNameEn}
                          </div>
                        </div>
                        <div
                          className={`font-mono tabular-nums font-semibold shrink-0 ${
                            isDebit ? 'text-red-700' : 'text-emerald-800'
                          }`}
                        >
                          {isDebit ? '+' : '−'}
                          {fmtLyd(en.amount)} LYD
                        </div>
                      </div>
                      <div className="text-slate-800">{isAr ? en.descriptionAr : en.descriptionEn}</div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                        <span className={isDebit ? 'text-red-700 font-semibold' : 'text-emerald-800 font-semibold'}>
                          {isDebit ? (isAr ? 'مدين' : 'DEBIT') : isAr ? 'دائن' : 'CREDIT'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{en.termCode}</span>
                        {(en.receiptNo || en.decreeRef) && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono">{en.receiptNo || en.decreeRef}</span>
                          </>
                        )}
                      </div>
                      {canManage && isDebit && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => openPaymentModal(en.studentId, en.amount, en.termCode)}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-emerald-700 bg-emerald-50 px-3 py-2 min-h-[40px] text-xs font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                          >
                            <Receipt className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'سداد' : 'Pay'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResolveEntryTarget(en);
                              setResolveMode('WAIVER');
                              setResolveAmount(String(en.amount));
                              setResolveDecreeRef('');
                              setResolveReason('');
                              setResolveError(null);
                            }}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 min-h-[40px] text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <span>{isAr ? 'إعفاء / عكس' : 'Waive / Reverse'}</span>
                          </button>
                        </div>
                      )}
                      {!isDebit && (
                        <div className="flex items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => setReceiptPrintEntry(en)}
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 min-h-[40px] text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>{isAr ? 'طباعة إيصال (A4)' : 'Print Receipt (A4)'}</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'النوع والبيان' : 'Type & Description'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الفصل / الاستحقاق' : 'Term / Due'}</th>
                    <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'القيمة' : 'Amount'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإيصال / المرجع' : 'Receipt / Ref'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start font-mono">{isAr ? 'التاريخ' : 'Timestamp'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'معالجة / إيصال' : 'Action / Receipt'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredJournalEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        {isAr
                          ? 'لا توجد قيود مالية مسجلة مطابقة للبحث.'
                          : 'No ledger entries match the current filters.'}
                      </td>
                    </tr>
                  ) : (
                    filteredJournalEntries.map((en) => {
                      const isDebit = en.direction === 'DEBIT';
                      return (
                        <tr key={en.id} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4">
                            <div className="font-medium text-slate-900">
                              {isAr ? en.studentNameAr : en.studentNameEn}
                            </div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {en.registrationNo}
                            </div>
                          </td>
                          <td className="py-2.5 px-4">
                            <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-600">
                              <span className={isDebit ? 'text-red-700' : 'text-emerald-800'}>
                                {isDebit
                                  ? isAr
                                    ? 'مدين (رسم)'
                                    : 'DEBIT'
                                  : isAr
                                    ? 'دائن (سداد/إعفاء)'
                                    : 'CREDIT'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>
                                {isAr
                                  ? ENTRY_TYPE_LABELS[en.entryType]?.ar || en.entryType
                                  : ENTRY_TYPE_LABELS[en.entryType]?.en || en.entryType}
                              </span>
                            </div>
                            <div className="text-slate-900 mt-0.5 max-w-md">
                              {isAr ? en.descriptionAr : en.descriptionEn}
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-slate-700 whitespace-nowrap">
                            <div>{en.termCode}</div>
                            {en.dueDate && (
                              <div className="font-mono text-[11px] text-amber-800">
                                {isAr ? `استحقاق: ${en.dueDate}` : `Due: ${en.dueDate}`}
                              </div>
                            )}
                          </td>
                          <td
                            className={`py-2.5 px-4 text-end font-mono tabular-nums font-semibold whitespace-nowrap ${
                              isDebit ? 'text-red-700' : 'text-emerald-800'
                            }`}
                          >
                            {isDebit ? '+' : '−'}
                            {fmtLyd(en.amount)} LYD
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-700 whitespace-nowrap">
                            {en.receiptNo || en.decreeRef || '—'}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                            {en.createdAt}
                          </td>
                          <td className="py-2.5 px-4">
                            {isDebit ? (
                              canManage ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openPaymentModal(en.studentId, en.amount, en.termCode)}
                                    className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                                  >
                                    <Receipt className="w-3 h-3" aria-hidden="true" />
                                    <span>{isAr ? 'سداد' : 'Pay'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setResolveEntryTarget(en);
                                      setResolveMode('WAIVER');
                                      setResolveAmount(String(en.amount));
                                      setResolveDecreeRef('');
                                      setResolveReason('');
                                      setResolveError(null);
                                    }}
                                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                                  >
                                    <span>{isAr ? 'إعفاء / عكس' : 'Waive / Reverse'}</span>
                                  </button>
                                </div>
                              ) : (
                                <span className="text-slate-400">—</span>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => setReceiptPrintEntry(en)}
                                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                              >
                                <Printer className="w-3 h-3" aria-hidden="true" />
                                <span>{isAr ? 'طباعة إيصال' : 'Print Receipt'}</span>
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Financial Hold Clearance Audit History */}
          <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 bg-slate-50/70 text-xs font-semibold text-slate-900">
              {isAr
                ? 'سجل التدقيق لقرارات الحجز والإفراج المالي'
                : 'Financial Hold & Clearance Audit History'}
            </div>
            {/* Mobile Card List: Financial Hold Clearance Audit History */}
            <div className="md:hidden no-print divide-y divide-slate-200">
              {financeHistory.length === 0 ? (
                <div className="py-6 px-4 text-center text-xs text-slate-600">
                  {isAr ? 'لا توجد قيود حجز أو إفراج مسجلة حتى الآن.' : 'No financial clearance events logged yet.'}
                </div>
              ) : (
                financeHistory.map((h) => (
                  <div key={h.id} className="p-4 space-y-1.5 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <div className="font-semibold text-slate-900">
                        {isAr ? h.studentNameAr : h.studentNameEn}
                      </div>
                      <span
                        className={`font-semibold shrink-0 ${
                          h.action === 'SET_FINANCIAL_HOLD' ? 'text-red-700' : 'text-emerald-800'
                        }`}
                      >
                        {h.action === 'SET_FINANCIAL_HOLD'
                          ? isAr
                            ? 'فرض حجز مالي'
                            : 'Hold Imposed'
                          : isAr
                            ? 'إفراج ورفع حجز'
                            : 'Hold Cleared'}
                      </span>
                    </div>
                    <div className="text-slate-600">{h.reason || '—'}</div>
                    <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-slate-500">
                      <span className="font-mono">{h.registrationNo}</span>
                      {h.decreeRef && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{h.decreeRef}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{isAr ? h.actorNameAr : h.actorNameEn}</span>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'الإجراء' : 'Action'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'رقم الإيصال / القرار' : 'Receipt / Ref'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'السبب والملاحظات' : 'Reason'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المسؤول المالي' : 'Officer'}</th>
                    <th scope="col" className="py-2.5 px-4 text-start font-mono">{isAr ? 'التاريخ' : 'Timestamp'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {financeHistory.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-6 text-center text-slate-600">
                        {isAr ? 'لا توجد قيود حجز أو إفراج مسجلة حتى الآن.' : 'No financial clearance events logged yet.'}
                      </td>
                    </tr>
                  ) : (
                    financeHistory.map((h) => (
                      <tr key={h.id} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4">
                          <div className="font-medium text-slate-900">
                            {isAr ? h.studentNameAr : h.studentNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">{h.registrationNo}</div>
                        </td>
                        <td className="py-2.5 px-4 font-medium">
                          <span
                            className={
                              h.action === 'SET_FINANCIAL_HOLD' ? 'text-red-700' : 'text-emerald-800'
                            }
                          >
                            {h.action === 'SET_FINANCIAL_HOLD'
                              ? isAr
                                ? 'فرض حجز مالي'
                                : 'Hold Imposed'
                              : isAr
                                ? 'إفراج ورفع حجز'
                                : 'Hold Cleared'}
                          </span>
                        </td>
                        <td className="py-2.5 px-4 font-mono text-slate-700">{h.decreeRef || '—'}</td>
                        <td className="py-2.5 px-4 text-slate-600">{h.reason || '—'}</td>
                        <td className="py-2.5 px-4 text-slate-700">
                          {isAr ? h.actorNameAr : h.actorNameEn}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500">
                          {h.createdAt}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: IMPOSE FINANCIAL FEE (SINGLE OR BATCH) */}
      {imposeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="impose-fee-modal-title"
            className="w-full max-w-2xl rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] sm:max-h-[90vh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <div>
                <h3 id="impose-fee-modal-title" className="text-sm font-semibold text-slate-900">
                  {isAr ? 'فرض رسوم مالية (فردي أو جماعي)' : 'Impose Financial Fee (Single or Batch)'}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {isAr
                    ? 'قيد رسم من اللائحة، احتساب رسوم فصلية لبرنامج، أو فرض غرامة/استحقاق مخصص مع إشعار الطلبة وتوثيق القرار.'
                    : 'Assess catalog fees, batch term tuition, or custom charges with optional Financial Hold enforcement and student notifications.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => !imposingFees && setImposeModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleImposeSubmit} className="overflow-y-auto p-5 space-y-4 text-xs">
              {imposeModalError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
                >
                  {imposeModalError}
                </div>
              )}

              {/* Mode Selector */}
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1.5">
                  {isAr ? 'آلية فرض الرسم' : 'Imposition Mode'}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {(
                    [
                      {
                        id: 'CATALOG_FEE',
                        ar: 'رسم من اللائحة المعتمدة',
                        en: 'Statutory Catalog Fee',
                      },
                      {
                        id: 'TERM_TUITION',
                        ar: 'احتساب الرسوم الفصلية',
                        en: 'Term Tuition Assessment',
                      },
                      {
                        id: 'CUSTOM_FEE',
                        ar: 'رسم أو غرامة مخصصة',
                        en: 'Custom Fee / Fine',
                      },
                    ] as const
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() =>
                        setImposeForm((f) => ({
                          ...f,
                          impositionMode: m.id,
                          customAmount:
                            m.id === 'CATALOG_FEE' && selectedImposeCatalogFee
                              ? String(selectedImposeCatalogFee.defaultAmount)
                              : f.customAmount,
                        }))
                      }
                      className={`rounded-lg border px-3 py-2 text-xs font-medium text-start transition-colors ${
                        imposeForm.impositionMode === m.id
                          ? 'border-emerald-700 bg-emerald-50 text-emerald-950'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {isAr ? m.ar : m.en}
                    </button>
                  ))}
                </div>
              </div>

              {/* Target Scope + Target Entity + Term */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'نطاق الفرض' : 'Target Scope'}
                  </label>
                  <select
                    value={imposeForm.targetScope}
                    onChange={(e) =>
                      setImposeForm((f) => ({
                        ...f,
                        targetScope: e.target.value as 'STUDENT' | 'PROGRAM' | 'TRACK' | 'ALL_ACTIVE',
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  >
                    <option value="STUDENT">{isAr ? 'طالب محدد' : 'Specific Student'}</option>
                    <option value="PROGRAM">{isAr ? 'برنامج أكاديمي كامل' : 'Entire Program'}</option>
                    <option value="TRACK">{isAr ? 'درجة علمية محددة' : 'Degree Track'}</option>
                    <option value="ALL_ACTIVE">{isAr ? 'جميع الطلبة النشطين' : 'All Active Students'}</option>
                  </select>
                </div>

                {imposeForm.targetScope === 'STUDENT' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'الطالب المستهدف *' : 'Target Student *'}
                    </label>
                    <select
                      required
                      value={imposeForm.studentId}
                      onChange={(e) => setImposeForm((f) => ({ ...f, studentId: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                    >
                      {students.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.registrationNo} · {isAr ? s.fullNameAr : s.fullNameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {imposeForm.targetScope === 'PROGRAM' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'البرنامج الأكاديمي *' : 'Academic Program *'}
                    </label>
                    <select
                      required
                      value={imposeForm.programId}
                      onChange={(e) => setImposeForm((f) => ({ ...f, programId: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                    >
                      {programs.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.code} · {isAr ? p.nameAr : p.nameEn}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {imposeForm.targetScope === 'TRACK' && (
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'الدرجة العلمية *' : 'Degree Track *'}
                    </label>
                    <select
                      required
                      value={imposeForm.degreeTrack}
                      onChange={(e) =>
                        setImposeForm((f) => ({ ...f, degreeTrack: e.target.value as DegreeTrack }))
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                    >
                      {Object.values(DegreeTrack).map((tr) => (
                        <option key={tr} value={tr}>
                          {isAr ? DEGREE_TRACK_LABELS[tr]?.ar : DEGREE_TRACK_LABELS[tr]?.en}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {imposeForm.targetScope === 'ALL_ACTIVE' && (
                  <div className="flex items-end pb-2 text-[11px] text-slate-600">
                    {isAr
                      ? 'يشمل الطلبة النشطين ويستثني الخريجين والمنسحبين.'
                      : 'Covers active enrolled students (excludes graduated/withdrawn).'}
                  </div>
                )}

                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الفصل الدراسي *' : 'Academic Term *'}
                  </label>
                  {governedTerms.length > 0 ? (
                    <select
                      required
                      value={imposeForm.termCode}
                      onChange={(e) => setImposeForm((f) => ({ ...f, termCode: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                    >
                      {governedTerms.map((tm) => (
                        <option key={tm.id} value={tm.labelAr}>
                          {isAr ? tm.labelAr : tm.labelEn}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      required
                      value={imposeForm.termCode}
                      onChange={(e) => setImposeForm((f) => ({ ...f, termCode: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                    />
                  )}
                </div>
              </div>

              {/* Mode-Specific Fee Details */}
              {imposeForm.impositionMode === 'CATALOG_FEE' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'بند الرسم من اللائحة *' : 'Catalog Fee Type *'}
                    </label>
                    <select
                      required
                      value={imposeForm.feeTypeId}
                      onChange={(e) => {
                        const chosen = feeCatalogById.get(e.target.value);
                        setImposeForm((f) => ({
                          ...f,
                          feeTypeId: e.target.value,
                          customAmount: chosen ? String(chosen.defaultAmount) : f.customAmount,
                        }));
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                    >
                      {feeCatalog
                        .filter((f) => f.isActive)
                        .map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.code} · {isAr ? f.nameAr : f.nameEn} ({f.defaultAmount.toFixed(2)} LYD)
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'القيمة المفروضة (د.ل) *' : 'Amount (LYD) *'}
                    </label>
                    <input
                      type="number"
                      required
                      min={0.01}
                      max={50000}
                      step="0.01"
                      value={imposeForm.customAmount}
                      onChange={(e) => setImposeForm((f) => ({ ...f, customAmount: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                    />
                  </div>
                </div>
              )}

              {imposeForm.impositionMode === 'CUSTOM_FEE' && (
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'بيان الرسم بالعربية *' : 'Fee Title (Arabic) *'}
                    </label>
                    <input
                      type="text"
                      required
                      value={imposeForm.titleAr}
                      onChange={(e) => setImposeForm((f) => ({ ...f, titleAr: e.target.value }))}
                      placeholder={isAr ? 'مثال: رسم معمل متقدم' : 'Arabic title'}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'البيان بالإنجليزية' : 'English Title'}
                    </label>
                    <input
                      type="text"
                      value={imposeForm.titleEn}
                      onChange={(e) => setImposeForm((f) => ({ ...f, titleEn: e.target.value }))}
                      placeholder="Optional English title"
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-medium text-slate-700 mb-1">
                      {isAr ? 'القيمة (د.ل) *' : 'Amount (LYD) *'}
                    </label>
                    <input
                      type="number"
                      required
                      min={0.01}
                      max={50000}
                      step="0.01"
                      value={imposeForm.customAmount}
                      onChange={(e) => setImposeForm((f) => ({ ...f, customAmount: e.target.value }))}
                      className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                    />
                  </div>
                </div>
              )}

              {imposeForm.impositionMode === 'TERM_TUITION' && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700">
                  <span>
                    {isAr
                      ? 'يتم الاحتساب تلقائياً وفق لائحة كل برنامج: رسم القيد + (الوحدات المسجلة للفصل × رسم الوحدة)'
                      : 'Automatically computed per student from program tariff: Reg. Fee + (Enrolled Credits × Per-Credit Fee)'}
                  </span>
                  <label className="inline-flex items-center gap-1.5 font-medium text-slate-900">
                    <input
                      type="checkbox"
                      checked={imposeForm.includeSupervision}
                      onChange={(e) =>
                        setImposeForm((f) => ({ ...f, includeSupervision: e.target.checked }))
                      }
                    />
                    <span>{isAr ? 'إضافة رسم الإشراف العلمي' : 'Include Supervision Fee'}</span>
                  </label>
                </div>
              )}

              {/* Decree Ref, Due Date & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'مرجع القرار المالي *' : 'Financial Decree Ref *'}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={imposeForm.decreeRef}
                    onChange={(e) => setImposeForm((f) => ({ ...f, decreeRef: e.target.value }))}
                    placeholder={isAr ? 'مثال: FIN-IMP-2026-01' : 'e.g., FIN-IMP-2026-01'}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'تاريخ الاستحقاق (اختياري)' : 'Due Date (Optional)'}
                  </label>
                  <input
                    type="date"
                    value={imposeForm.dueDate}
                    onChange={(e) => setImposeForm((f) => ({ ...f, dueDate: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'ملاحظات إضافية' : 'Notes (Optional)'}
                  </label>
                  <input
                    type="text"
                    value={imposeForm.notes}
                    onChange={(e) => setImposeForm((f) => ({ ...f, notes: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </div>
              </div>

              {/* Enforcement & Notification Checkboxes */}
              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 text-slate-800">
                  <input
                    type="checkbox"
                    checked={imposeForm.skipDuplicateInTerm}
                    onChange={(e) =>
                      setImposeForm((f) => ({ ...f, skipDuplicateInTerm: e.target.checked }))
                    }
                  />
                  <span>
                    {isAr
                      ? 'تجنب تكرار فرض نفس الرسم في ذات الفصل'
                      : 'Skip duplicate imposition in same term'}
                  </span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-800">
                  <input
                    type="checkbox"
                    checked={imposeForm.applyHoldIfDue}
                    onChange={(e) =>
                      setImposeForm((f) => ({ ...f, applyHoldIfDue: e.target.checked }))
                    }
                  />
                  <span>
                    {isAr ? 'تفعيل الحجز المالي تلقائياً حتى السداد' : 'Auto-impose hold until settled'}
                  </span>
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-800">
                  <input
                    type="checkbox"
                    checked={imposeForm.notifyStudents}
                    onChange={(e) =>
                      setImposeForm((f) => ({ ...f, notifyStudents: e.target.checked }))
                    }
                  />
                  <span>{isAr ? 'إشعار الطلبة فوراً' : 'Notify affected students'}</span>
                </label>
              </div>

              {/* Target Preview Summary */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between text-[11px]">
                <span className="text-slate-600">
                  {isAr ? 'الطلبة المشمولون في النطاق المحدد:' : 'Targeted students in scope:'}
                </span>
                <span className="font-mono tabular-nums font-semibold text-slate-900">
                  {formatNumberEn(estimatedTargetStudents.length)}{' '}
                  {isAr ? 'طالب' : 'student(s)'}
                </span>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={imposingFees}
                  onClick={() => setImposeModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={imposingFees || estimatedTargetStudents.length === 0}
                  className="rounded-lg bg-emerald-800 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50 whitespace-nowrap"
                >
                  {imposingFees
                    ? isAr
                      ? 'جاري التنفيذ...'
                      : 'Imposing...'
                    : isAr
                      ? 'تأكيد فرض الرسوم'
                      : 'Confirm Fee Imposition'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: RECORD PAYMENT / WAIVER */}
      {paymentModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="record-payment-modal-title"
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <h3 id="record-payment-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'تسجيل دفعة سداد أو إعفاء مالي' : 'Record Payment Receipt or Waiver'}
              </h3>
              <button
                type="button"
                onClick={() => !savingPayment && setPaymentModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handlePaymentSubmit} className="overflow-y-auto p-5 space-y-3 text-xs">
              {paymentError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
                >
                  {paymentError}
                </div>
              )}
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الطالب *' : 'Student *'}
                </label>
                <select
                  required
                  value={paymentForm.studentId}
                  onChange={(e) => {
                    const sum = summaryByStudentId.get(e.target.value);
                    setPaymentForm((f) => ({
                      ...f,
                      studentId: e.target.value,
                      amount: sum && sum.balanceDue > 0 ? String(sum.balanceDue) : f.amount,
                    }));
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  {students.map((s) => {
                    const bal = summaryByStudentId.get(s.id)?.balanceDue ?? 0;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.registrationNo} · {isAr ? s.fullNameAr : s.fullNameEn} ({bal.toFixed(2)} LYD)
                      </option>
                    );
                  })}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الفصل الدراسي *' : 'Academic Term *'}
                </label>
                <select
                  required
                  value={paymentForm.termCode}
                  onChange={(e) => setPaymentForm((f) => ({ ...f, termCode: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  {paymentTermOptions.map((tm) => (
                    <option key={tm} value={tm}>
                      {tm}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'نوع القيد *' : 'Entry Type *'}
                  </label>
                  <select
                    value={paymentForm.entryType}
                    onChange={(e) =>
                      setPaymentForm((f) => ({
                        ...f,
                        entryType: e.target.value as TuitionLedgerEntryType,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  >
                    <option value="PAYMENT">{isAr ? 'دفعة سداد (دائن)' : 'Payment Receipt (Credit)'}</option>
                    <option value="SCHOLARSHIP_WAIVER">
                      {isAr ? 'إعفاء / منحة بقرار (دائن)' : 'Scholarship Waiver (Credit)'}
                    </option>
                    <option value="ADJUSTMENT">
                      {isAr ? 'تسوية مالية بقرار' : 'Authorized Adjustment'}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'المبلغ (د.ل) *' : 'Amount (LYD) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    step="0.01"
                    value={paymentForm.amount}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, amount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {paymentForm.entryType === 'PAYMENT'
                      ? isAr
                        ? 'رقم الإيصال المالي *'
                        : 'Official Receipt No. *'
                      : isAr
                        ? 'رقم الإيصال (اختياري)'
                        : 'Receipt No. (optional)'}
                  </label>
                  <input
                    type="text"
                    autoFocus
                    required={paymentForm.entryType === 'PAYMENT'}
                    placeholder={isAr ? 'مثال: 2026-001' : 'e.g. 2026-001'}
                    value={paymentForm.receiptNo}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, receiptNo: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {paymentForm.entryType === 'SCHOLARSHIP_WAIVER' ||
                    paymentForm.entryType === 'ADJUSTMENT'
                      ? isAr
                        ? 'مرجع قرار الإعفاء/التسوية *'
                        : 'Decree Ref *'
                      : isAr
                        ? 'مرجع إضافي (اختياري)'
                        : 'Decree Ref (optional)'}
                  </label>
                  <input
                    type="text"
                    required={
                      paymentForm.entryType === 'SCHOLARSHIP_WAIVER' ||
                      paymentForm.entryType === 'ADJUSTMENT'
                    }
                    value={paymentForm.decreeRef}
                    onChange={(e) => setPaymentForm((f) => ({ ...f, decreeRef: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'البيان والملاحظات' : 'Description'}
                </label>
                <input
                  type="text"
                  value={paymentForm.descriptionAr}
                  onChange={(e) => setPaymentForm((f) => ({ ...f, descriptionAr: e.target.value }))}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <label className="inline-flex items-center gap-1.5 pt-1 text-slate-800">
                <input
                  type="checkbox"
                  checked={paymentForm.autoClearHoldIfSettled}
                  onChange={(e) =>
                    setPaymentForm((f) => ({ ...f, autoClearHoldIfSettled: e.target.checked }))
                  }
                />
                <span>
                  {isAr ? 'رفع الحجز المالي تلقائياً عند السداد الكامل' : 'Auto-clear hold upon full settlement'}
                </span>
              </label>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={savingPayment}
                  onClick={() => setPaymentModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingPayment}
                  className="rounded-lg bg-emerald-800 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {savingPayment ? '...' : isAr ? 'ترحيل القيد' : 'Post Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2B: BULK CSV PAYMENT IMPORT */}
      {importPayModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="import-payments-modal-title"
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <h3 id="import-payments-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr ? 'استيراد كشف إيصالات السداد (CSV)' : 'Import Payment Receipts (CSV)'}
              </h3>
              <button
                type="button"
                onClick={() => !importingPayments && setImportPayModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleImportPaymentsSubmit} className="overflow-y-auto p-5 space-y-3 text-xs">
              {importPayError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
                >
                  {importPayError}
                </div>
              )}
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <span className="text-[11px] text-slate-700">
                  {isAr
                    ? 'الأعمدة المطلوبة: رقم القيد، المبلغ، رقم الإيصال'
                    : 'Required columns: registrationNo, amount, receiptNo'}
                </span>
                <button
                  type="button"
                  onClick={handleDownloadPaymentTemplate}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Download className="w-3 h-3" aria-hidden="true" />
                  <span>{isAr ? 'قالب CSV' : 'CSV Template'}</span>
                </button>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'ملف السداد (CSV) *' : 'Payment CSV File *'}
                </label>
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handlePaymentCsvFile}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-xs"
                />
                {importPayFileName && (
                  <p className="mt-1 text-[11px] text-slate-600">
                    {isAr
                      ? `الملف: ${importPayFileName} — تم تحليل ${formatNumberEn(importPayRows.length)} صف سداد.`
                      : `File: ${importPayFileName} — parsed ${formatNumberEn(importPayRows.length)} row(s).`}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الفصل الدراسي الافتراضي' : 'Default Academic Term'}
                </label>
                <select
                  value={importPayTerm}
                  onChange={(e) => setImportPayTerm(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                >
                  {paymentTermOptions.map((tm) => (
                    <option key={tm} value={tm}>
                      {tm}
                    </option>
                  ))}
                </select>
              </div>
              <label className="inline-flex items-center gap-1.5 pt-1 text-slate-800">
                <input
                  type="checkbox"
                  checked={importPayAutoClear}
                  onChange={(e) => setImportPayAutoClear(e.target.checked)}
                />
                <span>
                  {isAr ? 'رفع الحجز المالي تلقائياً عند السداد الكامل' : 'Auto-clear hold upon full settlement'}
                </span>
              </label>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={importingPayments}
                  onClick={() => setImportPayModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={importingPayments || importPayRows.length === 0}
                  className="rounded-lg bg-emerald-800 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {importingPayments ? '...' : isAr ? 'استيراد وترحيل الدفعات' : 'Import & Post Payments'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: UPSERT STATUTORY FEE CATALOG ITEM */}
      {feeTypeModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="fee-type-modal-title"
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <h3 id="fee-type-modal-title" className="text-sm font-semibold text-slate-900">
                {feeTypeForm.id
                  ? isAr
                    ? 'تعديل بند رسم مالي'
                    : 'Edit Fee Catalog Item'
                  : isAr
                    ? 'إضافة بند رسم مالي جديد'
                    : 'Add Statutory Fee Item'}
              </h3>
              <button
                type="button"
                onClick={() => !savingFeeType && setFeeTypeModalOpen(false)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveFeeTypeSubmit} className="overflow-y-auto p-5 space-y-3 text-xs">
              {feeTypeError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
                >
                  {feeTypeError}
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'رمز الرسم (إنجليزي) *' : 'Fee Code *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={feeTypeForm.code}
                    onChange={(e) =>
                      setFeeTypeForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))
                    }
                    placeholder="FEE-LAB-2026"
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'القيمة الافتراضية (د.ل) *' : 'Default Amount (LYD) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    max={50000}
                    step="0.01"
                    value={feeTypeForm.defaultAmount}
                    onChange={(e) => setFeeTypeForm((f) => ({ ...f, defaultAmount: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالعربية *' : 'Name (Arabic) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={feeTypeForm.nameAr}
                    onChange={(e) => setFeeTypeForm((f) => ({ ...f, nameAr: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الاسم بالإنجليزية *' : 'Name (English) *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={feeTypeForm.nameEn}
                    onChange={(e) => setFeeTypeForm((f) => ({ ...f, nameEn: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الفئة' : 'Category'}
                  </label>
                  <select
                    value={feeTypeForm.category}
                    onChange={(e) =>
                      setFeeTypeForm((f) => ({
                        ...f,
                        category: e.target.value as FinancialFeeCategory,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  >
                    {(Object.keys(CATEGORY_LABELS) as FinancialFeeCategory[]).map((cat) => (
                      <option key={cat} value={cat}>
                        {isAr ? CATEGORY_LABELS[cat].ar : CATEGORY_LABELS[cat].en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الدرجة المستهدفة' : 'Target Track'}
                  </label>
                  <select
                    value={feeTypeForm.appliesToTrack}
                    onChange={(e) =>
                      setFeeTypeForm((f) => ({
                        ...f,
                        appliesToTrack: e.target.value as 'ALL' | DegreeTrack,
                      }))
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  >
                    <option value="ALL">{isAr ? 'جميع الدرجات' : 'All Tracks'}</option>
                    {Object.values(DegreeTrack).map((tr) => (
                      <option key={tr} value={tr}>
                        {isAr ? DEGREE_TRACK_LABELS[tr]?.ar : DEGREE_TRACK_LABELS[tr]?.en}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'مرجع القرار المالي *' : 'Decree Ref *'}
                  </label>
                  <input
                    type="text"
                    required
                    minLength={3}
                    value={feeTypeForm.decreeRef}
                    onChange={(e) => setFeeTypeForm((f) => ({ ...f, decreeRef: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الوصف (اختياري)' : 'Description (Optional)'}
                </label>
                <input
                  type="text"
                  value={isAr ? feeTypeForm.descriptionAr : feeTypeForm.descriptionEn}
                  onChange={(e) =>
                    setFeeTypeForm((f) =>
                      isAr
                        ? { ...f, descriptionAr: e.target.value }
                        : { ...f, descriptionEn: e.target.value }
                    )
                  }
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={savingFeeType}
                  onClick={() => setFeeTypeModalOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={savingFeeType}
                  className="rounded-lg bg-emerald-800 px-5 py-2 text-xs font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                >
                  {savingFeeType ? '...' : isAr ? 'حفظ البند' : 'Save Fee Type'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 4: TOGGLE FEE TYPE ACTIVE STATUS */}
      {toggleFeeTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="toggle-fee-modal-title"
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-3.5">
              <h3 id="toggle-fee-modal-title" className="text-sm font-semibold text-slate-900">
                {toggleFeeTarget.isActive
                  ? isAr
                    ? 'إيقاف بند الرسم المالي'
                    : 'Deactivate Fee Item'
                  : isAr
                    ? 'إعادة تفعيل بند الرسم المالي'
                    : 'Activate Fee Item'}
              </h3>
              <button
                type="button"
                onClick={() => !togglingFee && setToggleFeeTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmToggleFeeType} className="p-5 space-y-3 text-xs">
              <p className="text-slate-700">
                <span className="font-mono font-semibold">{toggleFeeTarget.code}</span> ·{' '}
                {isAr ? toggleFeeTarget.nameAr : toggleFeeTarget.nameEn}
              </p>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع القرار المالي *' : 'Financial Decree Ref *'}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={toggleDecreeRef}
                  onChange={(e) => setToggleDecreeRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={togglingFee}
                  onClick={() => setToggleFeeTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={togglingFee}
                  className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {togglingFee ? '...' : isAr ? 'تأكيد' : 'Confirm'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 5: RESOLVE DEBIT ENTRY (WAIVER OR REVERSAL) */}
      {resolveEntryTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="resolve-debit-modal-title"
            className="w-full max-w-lg rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-5 py-4">
              <h3 id="resolve-debit-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'معالجة رسم مفروض (إعفاء مالي / عكس قيد)'
                  : 'Resolve Imposed Fee (Waiver / Reversal)'}
              </h3>
              <button
                type="button"
                onClick={() => !resolvingEntry && setResolveEntryTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200/60"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResolveDebitSubmit} className="overflow-y-auto p-5 space-y-3 text-xs">
              {resolveError && (
                <div
                  role="alert"
                  className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900"
                >
                  {resolveError}
                </div>
              )}
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 space-y-1">
                <div className="font-medium text-slate-900">
                  {isAr ? resolveEntryTarget.studentNameAr : resolveEntryTarget.studentNameEn} ·{' '}
                  <span className="font-mono">{resolveEntryTarget.registrationNo}</span>
                </div>
                <div className="text-slate-600">
                  {isAr ? resolveEntryTarget.descriptionAr : resolveEntryTarget.descriptionEn} ·{' '}
                  <span className="font-mono font-semibold text-red-700">
                    {resolveEntryTarget.amount.toFixed(2)} LYD
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'نوع المعالجة *' : 'Resolution Mode *'}
                  </label>
                  <select
                    value={resolveMode}
                    onChange={(e) => setResolveMode(e.target.value as 'WAIVER' | 'REVERSAL')}
                    className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2"
                  >
                    <option value="WAIVER">
                      {isAr ? 'إعفاء / منحة معتمدة' : 'Authorized Fee Waiver'}
                    </option>
                    <option value="REVERSAL">
                      {isAr ? 'عكس / إلغاء قيد خطأ' : 'Reverse Erroneous Fee'}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'المبلغ المعالج (د.ل) *' : 'Amount (LYD) *'}
                  </label>
                  <input
                    type="number"
                    required
                    min={0.01}
                    max={resolveEntryTarget.amount}
                    step="0.01"
                    value={resolveAmount}
                    onChange={(e) => setResolveAmount(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono tabular-nums"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع القرار المالي/الإداري *' : 'Decree Reference *'}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={resolveDecreeRef}
                  onChange={(e) => setResolveDecreeRef(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'السبب الموثق *' : 'Documented Reason *'}
                </label>
                <input
                  type="text"
                  required
                  minLength={5}
                  value={resolveReason}
                  onChange={(e) => setResolveReason(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2"
                />
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  disabled={resolvingEntry}
                  onClick={() => setResolveEntryTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={resolvingEntry}
                  className="rounded-lg bg-slate-900 px-5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  {resolvingEntry ? '...' : isAr ? 'اعتماد القيد الدائن' : 'Post Credit Entry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 6: DELETE UNUSED FEE TYPE */}
      {deleteFeeTarget && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-900/50 p-0 sm:p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-fee-modal-title"
            className="w-full max-w-md rounded-t-2xl sm:rounded-lg border border-slate-200 bg-white shadow-xl overflow-hidden max-h-[92dvh] flex flex-col pb-safe"
          >
            <div className="flex items-center justify-between border-b border-red-200 bg-red-50 px-5 py-3.5">
              <h3 id="delete-fee-modal-title" className="text-sm font-semibold text-red-900">
                {isAr ? 'حذف بند رسم غير مستخدم' : 'Delete Unused Fee Item'}
              </h3>
              <button
                type="button"
                onClick={() => !deletingFee && setDeleteFeeTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-red-700 hover:bg-red-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmDeleteFeeType} className="p-5 space-y-3 text-xs">
              {deleteError && (
                <div role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-red-900">
                  {deleteError}
                </div>
              )}
              <p className="text-slate-700">
                {isAr
                  ? 'سيتم حذف البند التالي نهائياً من لائحة الرسوم (لا توجد قيود مالية مرتبطة به):'
                  : 'The following unused fee item will be permanently deleted from the catalog:'}
              </p>
              <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="font-mono font-semibold text-slate-900">{deleteFeeTarget.code}</div>
                <div className="text-slate-800">{isAr ? deleteFeeTarget.nameAr : deleteFeeTarget.nameEn}</div>
                <div className="font-mono text-slate-600">{fmtLyd(deleteFeeTarget.defaultAmount)} LYD</div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'مرجع القرار المالي *' : 'Financial Decree Ref *'}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={deleteDecreeRef}
                  onChange={(e) => setDeleteDecreeRef(e.target.value)}
                  placeholder={isAr ? 'مثال: قرار-مالي-2026-22' : 'e.g., FIN-DEC-2026-22'}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-2 font-mono"
                />
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={deletingFee}
                  onClick={() => setDeleteFeeTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={deletingFee}
                  className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {deletingFee ? '...' : isAr ? 'تأكيد الحذف' : 'Confirm Delete'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* PRINTABLE OFFICIAL FEE SCHEDULE (A4 WITH DYNAMIC WATERMARK) */}
      {showTariffPrintSheet && (
        <FeeSchedulePrintSheet
          schedules={schedules}
          feeCatalog={feeCatalog}
          onClose={() => setShowTariffPrintSheet(false)}
        />
      )}

      {/* PRINTABLE OFFICIAL PAYMENT RECEIPT (A4 WITH QR & WATERMARK) */}
      {receiptPrintEntry && (
        <PaymentReceiptPrintSheet
          entry={receiptPrintEntry}
          summary={summaryByStudentId.get(receiptPrintEntry.studentId) ?? null}
          onClose={() => setReceiptPrintEntry(null)}
        />
      )}
    </div>
  );
};
