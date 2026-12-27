import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Coins,
  Eye,
  FileCheck2,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  DocumentReissueRequestItem,
  DocumentReissueStatus,
  DocumentReissueType,
  DocumentReissueWorkspaceResponse,
  GraduationEligibilityStatus,
  RoleCode,
  StudentRecord,
  VerifiedDocumentPayload,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';

interface DocumentReissuePanelProps {
  mode: 'finance' | 'reports' | 'student';
  students?: StudentRecord[];
  selectedStudentId?: string;
  onOpenIssuedHash?: (hash: string) => void;
  onDocumentsIssued?: (docs: VerifiedDocumentPayload[]) => void;
  onDataChanged?: () => void;
}

const REISSUE_TYPE_LABELS: Record<DocumentReissueType, { ar: string; en: string }> = {
  ENROLLMENT_CERTIFICATE: {
    ar: 'إفادة قيد / حالة دراسية',
    en: 'Enrollment Certificate',
  },
  OFFICIAL_TRANSCRIPT: {
    ar: 'كشف درجات رسمي',
    en: 'Official Transcript',
  },
  BOTH: {
    ar: 'إفادة وكشف درجات معاً',
    en: 'Certificate & Transcript (Both)',
  },
};

const REISSUE_STATUS_META: Record<
  DocumentReissueStatus,
  { ar: string; en: string; cls: string }
> = {
  PENDING_FEE: {
    ar: 'بانتظار تسعير القسم المالي',
    en: 'Awaiting Finance Fee',
    cls: 'text-amber-800',
  },
  FEE_ASSESSED: {
    ar: 'تم تحديد الرسوم (بانتظار السداد)',
    en: 'Fee Assessed (Unpaid)',
    cls: 'text-sky-800',
  },
  PAID: {
    ar: 'تم السداد — جاهز للاستخراج',
    en: 'Paid — Ready to Issue',
    cls: 'text-emerald-800',
  },
  ISSUED: {
    ar: 'تم استخراج وإصدار الوثائق',
    en: 'Documents Issued',
    cls: 'text-emerald-900',
  },
  REJECTED: {
    ar: 'مرفوض',
    en: 'Rejected',
    cls: 'text-red-700',
  },
};

export const DocumentReissuePanel: React.FC<DocumentReissuePanelProps> = ({
  mode,
  students = [],
  selectedStudentId,
  onOpenIssuedHash,
  onDocumentsIssued,
  onDataChanged,
}) => {
  const { actor, locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<DocumentReissueWorkspaceResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Filters
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DocumentReissueStatus>('ALL');

  // Finance Fee Schedule Drafts
  const [feeDraft, setFeeDraft] = useState({
    enrollmentCertificateFee: 50,
    officialTranscriptFee: 75,
    bothFee: 110,
  });
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Create Re-issue Request Form
  const [reqStudentId, setReqStudentId] = useState(selectedStudentId || '');
  const [reissueType, setReissueType] = useState<DocumentReissueType>('ENROLLMENT_CERTIFICATE');
  const [copyCount, setCopyCount] = useState<number>(1);
  const [reason, setReason] = useState('');
  const [submittingRequest, setSubmittingRequest] = useState(false);
  const [targetEligibility, setTargetEligibility] = useState<GraduationEligibilityStatus | null>(
    null
  );

  // Finance Assess Fee Modal
  const [assessTarget, setAssessTarget] = useState<DocumentReissueRequestItem | null>(null);
  const [assessFeeAmount, setAssessFeeAmount] = useState<string>('');
  const [assessNotes, setAssessNotes] = useState('');
  const [assessingBusy, setAssessingBusy] = useState(false);

  // Finance Record Payment Modal
  const [payTarget, setPayTarget] = useState<DocumentReissueRequestItem | null>(null);
  const [payReceiptNo, setPayReceiptNo] = useState('');
  const [payFeeAmount, setPayFeeAmount] = useState<string>('');
  const [payNotes, setPayNotes] = useState('');
  const [payingBusy, setPayingBusy] = useState(false);

  // Reject Modal
  const [rejectTarget, setRejectTarget] = useState<DocumentReissueRequestItem | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [rejectingBusy, setRejectingBusy] = useState(false);

  // Issue busy
  const [issuingRequestId, setIssuingRequestId] = useState<string | null>(null);

  useEffect(() => {
    if (selectedStudentId) {
      setReqStudentId(selectedStudentId);
    } else if (actor?.linkedStudentId) {
      setReqStudentId(actor.linkedStudentId);
    } else if (!reqStudentId && students.length > 0) {
      setReqStudentId(students[0].id);
    }
  }, [actor?.linkedStudentId, reqStudentId, selectedStudentId, students]);

  const effectiveTargetStudentId =
    mode === 'student'
      ? selectedStudentId || actor?.linkedStudentId || reqStudentId
      : reqStudentId || selectedStudentId;

  useEffect(() => {
    if (!actor || mode === 'finance' || !effectiveTargetStudentId) {
      setTargetEligibility(null);
      return;
    }
    let cancelled = false;
    apiFetch<{ eligibility: GraduationEligibilityStatus }>(
      `/api/v1/grad-studies/students/${encodeURIComponent(effectiveTargetStudentId)}/graduation-eligibility`
    ).then((res) => {
      if (cancelled) return;
      if (res.ok) {
        setTargetEligibility(res.data.eligibility);
        if (!res.data.eligibility.eligible) {
          setReissueType((prev) =>
            prev === 'BOTH' || prev === 'OFFICIAL_TRANSCRIPT' ? 'ENROLLMENT_CERTIFICATE' : prev
          );
        }
      } else {
        setTargetEligibility(null);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [actor, apiFetch, effectiveTargetStudentId, mode]);

  const loadWorkspace = useCallback(async () => {
    if (!actor) return;
    setLoading(true);
    setError('');
    const qs =
      mode === 'student' && selectedStudentId
        ? `?studentId=${encodeURIComponent(selectedStudentId)}`
        : '';
    const res = await apiFetch<DocumentReissueWorkspaceResponse>(
      `/api/v1/grad-studies/document-reissues${qs}`
    );
    setLoading(false);
    if (!res.ok) {
      setError(
        res.errorMessage ||
          (isAr
            ? 'تعذر تحميل طلبات إعادة استخراج الإفادات وكشوف الدرجات.'
            : 'Failed to load document re-issuance workspace.')
      );
      return;
    }
    setWorkspace(res.data);
    setFeeDraft({
      enrollmentCertificateFee: res.data.feeSchedule.enrollmentCertificateFee,
      officialTranscriptFee: res.data.feeSchedule.officialTranscriptFee,
      bothFee: res.data.feeSchedule.bothFee,
    });
  }, [actor, apiFetch, isAr, mode, selectedStudentId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const isFinanceOfficer =
    Boolean(workspace?.canAssessAndCollectFee) &&
    actor?.activeRole === RoleCode.FINANCE_OFFICER;
  const canCreate = Boolean(workspace?.canCreateRequest) && !workspace?.isReadOnly;
  const canIssue = Boolean(workspace?.canIssueDocument) && !workspace?.isReadOnly;

  const studentSelectOptions: SearchableOption[] = useMemo(
    () =>
      students.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: isAr ? s.programNameAr : s.programNameEn,
      })),
    [isAr, students]
  );

  const feeSchedule = workspace?.feeSchedule ?? {
    enrollmentCertificateFee: 50,
    officialTranscriptFee: 75,
    bothFee: 110,
    currency: 'LYD' as const,
    updatedAt: null,
  };

  const estimatedTotalFee = useMemo(() => {
    const unit =
      reissueType === 'ENROLLMENT_CERTIFICATE'
        ? feeSchedule.enrollmentCertificateFee
        : reissueType === 'OFFICIAL_TRANSCRIPT'
          ? feeSchedule.officialTranscriptFee
          : feeSchedule.bothFee;
    return Math.round(unit * Math.max(1, copyCount) * 100) / 100;
  }, [copyCount, feeSchedule, reissueType]);

  const filteredRequests = useMemo(() => {
    const list = workspace?.requests ?? [];
    const q = searchQuery.trim().toLowerCase();
    return list.filter((item) => {
      if (statusFilter !== 'ALL' && item.status !== statusFilter) return false;
      if (!q) return true;
      return [
        item.id,
        item.registrationNo,
        item.studentNameAr,
        item.studentNameEn,
        item.reason,
        item.receiptNo,
        item.programNameAr,
        item.programNameEn,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [searchQuery, statusFilter, workspace?.requests]);

  const handleSaveFeeSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSchedule(true);
    setFeedback(null);
    const res = await apiFetch<{ feeSchedule: DocumentReissueWorkspaceResponse['feeSchedule'] }>(
      '/api/v1/grad-studies/document-reissues/fees',
      {
        method: 'PUT',
        body: JSON.stringify({
          enrollmentCertificateFee: Number(feeDraft.enrollmentCertificateFee),
          officialTranscriptFee: Number(feeDraft.officialTranscriptFee),
          bothFee: Number(feeDraft.bothFee),
        }),
      }
    );
    setSavingSchedule(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر حفظ تعريفة الرسوم المالية.' : 'Failed to save fee schedule.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr
        ? 'تم اعتماد وتحديث تعريفة رسوم إعادة استخراج الإفادات وكشوف الدرجات بنجاح.'
        : 'Updated official Finance fee schedule for document re-issuance.',
    });
    await loadWorkspace();
    onDataChanged?.();
  };

  const isTranscriptEligible = Boolean(
    targetEligibility &&
      targetEligibility.studentId === effectiveTargetStudentId &&
      targetEligibility.eligible
  );
  const isRestrictedReissueSelected =
    reissueType === 'OFFICIAL_TRANSCRIPT' || reissueType === 'BOTH';
  const restrictedReissueBlocked = isRestrictedReissueSelected && !isTranscriptEligible;

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetStuId = effectiveTargetStudentId;
    if (!targetStuId) {
      setFeedback({
        type: 'err',
        text: isAr ? 'يرجى تحديد ملف الطالب أولاً.' : 'Please select a student first.',
      });
      return;
    }
    if (restrictedReissueBlocked) {
      setFeedback({
        type: 'err',
        text: isAr
          ? 'لا يمكن طلب إعادة استخراج كشف درجات الخريج إلا للخريجين الفعليين المستوفين للشروط الخمسة كاملة.'
          : 'Official graduate transcript re-issuance is strictly restricted to actual graduates meeting all 5 statutory conditions.',
      });
      return;
    }
    setSubmittingRequest(true);
    setFeedback(null);
    const res = await apiFetch<{ request: DocumentReissueRequestItem }>(
      '/api/v1/grad-studies/document-reissues',
      {
        method: 'POST',
        body: JSON.stringify({
          studentId: targetStuId,
          reissueType,
          copyCount,
          reason: reason.trim(),
        }),
      }
    );
    setSubmittingRequest(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تسجيل طلب إعادة الاستخراج.' : 'Failed to submit re-issuance request.'),
      });
      return;
    }
    setReason('');
    setCopyCount(1);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تسجيل طلب إعادة الاستخراج (${res.data.request.id}) وإحالته إلى القسم المالي لتحديد الرسوم واستلام الإيصال.`
        : `Submitted re-issuance request ${res.data.request.id}. Forwarded to Finance Department for fee determination.`,
    });
    await loadWorkspace();
    onDataChanged?.();
  };

  const handleConfirmAssessFee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assessTarget) return;
    setAssessingBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ request: DocumentReissueRequestItem }>(
      `/api/v1/grad-studies/document-reissues/${encodeURIComponent(assessTarget.id)}/assess-fee`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          feeAmount: Number(assessFeeAmount),
          financeNotes: assessNotes.trim() || undefined,
        }),
      }
    );
    setAssessingBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر اعتماد قيمة الرسوم المالية.' : 'Failed to assess fee amount.'),
      });
      return;
    }
    setAssessTarget(null);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تحديد الرسوم المالية للطلب بمبلغ ${formatNumberEn(res.data.request.assessedFeeAmount ?? 0)} د.ل.`
        : `Finance fee assessed at ${formatNumberEn(res.data.request.assessedFeeAmount ?? 0)} LYD.`,
    });
    await loadWorkspace();
    onDataChanged?.();
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget) return;
    setPayingBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ request: DocumentReissueRequestItem }>(
      `/api/v1/grad-studies/document-reissues/${encodeURIComponent(payTarget.id)}/pay`,
      {
        method: 'POST',
        body: JSON.stringify({
          receiptNo: payReceiptNo.trim(),
          feeAmount: payFeeAmount ? Number(payFeeAmount) : undefined,
          financeNotes: payNotes.trim() || undefined,
        }),
      }
    );
    setPayingBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر تسجيل السداد المالي.' : 'Failed to record fee payment.'),
      });
      return;
    }
    setPayTarget(null);
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تأكيد سداد الرسوم (${formatNumberEn(res.data.request.assessedFeeAmount ?? 0)} د.ل) بإيصال رقم ${res.data.request.receiptNo}. الطلب جاهز للاستخراج من المسجل العام.`
        : `Payment recorded (${formatNumberEn(res.data.request.assessedFeeAmount ?? 0)} LYD, Receipt ${res.data.request.receiptNo}). Ready for Registrar issuance.`,
    });
    await loadWorkspace();
    onDataChanged?.();
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectTarget) return;
    setRejectingBusy(true);
    setFeedback(null);
    const res = await apiFetch<{ request: DocumentReissueRequestItem }>(
      `/api/v1/grad-studies/document-reissues/${encodeURIComponent(rejectTarget.id)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ reason: rejectReason.trim() }),
      }
    );
    setRejectingBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر رفض الطلب.' : 'Failed to reject request.'),
      });
      return;
    }
    setRejectTarget(null);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم رفض طلب إعادة الاستخراج.' : 'Re-issuance request rejected.',
    });
    await loadWorkspace();
    onDataChanged?.();
  };

  const handleIssueDocuments = async (reqItem: DocumentReissueRequestItem) => {
    setIssuingRequestId(reqItem.id);
    setFeedback(null);
    const res = await apiFetch<{
      request: DocumentReissueRequestItem;
      issuedDocuments: VerifiedDocumentPayload[];
    }>(`/api/v1/grad-studies/document-reissues/${encodeURIComponent(reqItem.id)}/issue`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setIssuingRequestId(null);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text:
          res.errorMessage ||
          (isAr ? 'تعذر استخراج وإصدار الوثائق المعتمدة.' : 'Failed to issue re-extracted documents.'),
      });
      return;
    }
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم إصدار (${formatNumberEn(res.data.issuedDocuments.length)}) وثيقة معاد استخراجها موثقة برمز QR وتوقيع HMAC استناداً لإيصال رقم ${reqItem.receiptNo}.`
        : `Issued ${formatNumberEn(res.data.issuedDocuments.length)} QR+HMAC verified re-issued document(s) under receipt ${reqItem.receiptNo}.`,
    });
    onDocumentsIssued?.(res.data.issuedDocuments);
    await loadWorkspace();
    onDataChanged?.();
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
      {/* Header */}
      <div className="border-b border-slate-200 px-5 py-4 bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 flex items-center gap-2">
            <Receipt aria-hidden="true" className="w-4 h-4 text-emerald-800 shrink-0" />
            <span>
              {mode === 'finance'
                ? isAr
                  ? 'رسوم وطلبات إعادة استخراج الإفادات وكشوف الدرجات — القسم المالي'
                  : 'Document Re-issuance Fees & Payment Queue (Finance Department)'
                : isAr
                  ? 'إعادة استخراج إفادة وكشف درجات (تحديد الرسوم من القسم المالي)'
                  : 'Document Re-issuance Workflow (Finance-Determined Fees)'}
            </span>
          </h3>
          <p className="text-[11px] text-slate-600 mt-0.5">
            {isAr
              ? 'يحدد القسم المالي قيمة الرسوم المعتمدة بالدينار الليبي ويُصدر الإيصال المالي، ثم يتولى المسجل العام استخراج الإفادة وكشف الدرجات برمز QR موثق.'
              : 'Finance Department sets fee tariffs, determines request fee & issues official receipt; Registrar issues QR-verified Enrollment Certificate & Official Transcript upon payment.'}
          </p>
        </div>

        <button
          type="button"
          onClick={loadWorkspace}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <RefreshCw aria-hidden="true" className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{isAr ? 'تحديث' : 'Refresh'}</span>
        </button>
      </div>

      <div className="p-5 space-y-5 text-xs">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-red-900">
            {error}
          </div>
        )}

        {feedback && (
          <div
            className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-2 font-medium ${
              feedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                : 'border-red-200 bg-red-50 text-red-900'
            }`}
          >
            <span>{feedback.text}</span>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label={isAr ? 'إغلاق' : 'Close'}
            >
              <X aria-hidden="true" className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Fee Schedule Card: Editable for FINANCE_OFFICER, Read-only Tariff Strip for everyone else */}
        {mode === 'finance' && isFinanceOfficer ? (
          <form
            onSubmit={handleSaveFeeSchedule}
            className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Coins aria-hidden="true" className="w-4 h-4 text-emerald-800" />
                <span>
                  {isAr
                    ? 'تعريفة رسوم إعادة الاستخراج المعتمدة من القسم المالي (د.ل)'
                    : 'Official Finance Department Re-issuance Fee Schedule (LYD)'}
                </span>
              </div>
              {feeSchedule.updatedAt && (
                <span className="font-mono text-[11px] text-slate-500">
                  {isAr ? 'آخر تحديث:' : 'Updated:'} {formatDateTimeEn(feeSchedule.updatedAt, isAr)}
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رسوم إعادة استخراج إفادة (د.ل)' : 'Enrollment Certificate Fee (LYD)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  step="0.5"
                  required
                  value={feeDraft.enrollmentCertificateFee}
                  onChange={(e) =>
                    setFeeDraft((p) => ({
                      ...p,
                      enrollmentCertificateFee: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رسوم إعادة استخراج كشف درجات (د.ل)' : 'Official Transcript Fee (LYD)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  step="0.5"
                  required
                  value={feeDraft.officialTranscriptFee}
                  onChange={(e) =>
                    setFeeDraft((p) => ({
                      ...p,
                      officialTranscriptFee: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'رسوم إفادة + كشف درجات معاً (د.ل)' : 'Both Documents Bundle Fee (LYD)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={5000}
                  step="0.5"
                  required
                  value={feeDraft.bothFee}
                  onChange={(e) =>
                    setFeeDraft((p) => ({
                      ...p,
                      bothFee: Number(e.target.value) || 0,
                    }))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <button
                  type="submit"
                  disabled={savingSchedule}
                  className="w-full btn-brand px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {savingSchedule
                    ? isAr
                      ? 'جاري الحفظ...'
                      : 'Saving...'
                    : isAr
                      ? 'اعتماد تعريفة القسم المالي'
                      : 'Save Finance Fee Tariff'}
                </button>
              </div>
            </div>
          </form>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-slate-600">
                {isAr ? 'إعادة استخراج إفادة قيد:' : 'Enrollment Certificate:'}
              </span>
              <strong className="font-mono tabular-nums text-slate-900">
                {formatNumberEn(feeSchedule.enrollmentCertificateFee)} {isAr ? 'د.ل' : 'LYD'}
              </strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-slate-600">
                {isAr ? 'إعادة استخراج كشف درجات:' : 'Official Transcript:'}
              </span>
              <strong className="font-mono tabular-nums text-slate-900">
                {formatNumberEn(feeSchedule.officialTranscriptFee)} {isAr ? 'د.ل' : 'LYD'}
              </strong>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 flex items-center justify-between">
              <span className="text-slate-600">
                {isAr ? 'إفادة وكشف درجات معاً:' : 'Both Bundle:'}
              </span>
              <strong className="font-mono tabular-nums text-emerald-900">
                {formatNumberEn(feeSchedule.bothFee)} {isAr ? 'د.ل' : 'LYD'}
              </strong>
            </div>
          </div>
        )}

        {/* Submit Request Form (Visible in 'reports' and 'student' modes when permitted) */}
        {mode !== 'finance' && canCreate && (
          <form
            onSubmit={handleSubmitRequest}
            className="rounded-lg border border-slate-200 bg-slate-50/50 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                <Plus aria-hidden="true" className="w-4 h-4 text-emerald-800" />
                <span>
                  {isAr
                    ? 'تقديم طلب إعادة استخراج إفادة / كشف درجات'
                    : 'Submit Document Re-issuance Request'}
                </span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-slate-600">
                {isAr
                  ? `التقدير الاسترشادي المبدئي: ${formatNumberEn(estimatedTotalFee)} د.ل (الاعتماد النهائي من القسم المالي)`
                  : `Estimated Tariff: ${formatNumberEn(estimatedTotalFee)} LYD (Finalized by Finance)`}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              {mode === 'reports' && students.length > 0 && actor?.activeRole !== RoleCode.GRADUATE_STUDENT && (
                <div className="md:col-span-4">
                  <label className="block text-[11px] font-medium text-slate-700 mb-1">
                    {isAr ? 'الطالب المعني' : 'Student'}
                  </label>
                  <SearchableSelect
                    value={reqStudentId}
                    onChange={setReqStudentId}
                    options={studentSelectOptions}
                    size="sm"
                    ariaLabel={isAr ? 'الطالب المعني' : 'Student'}
                  />
                </div>
              )}

              <div className={mode === 'reports' && actor?.activeRole !== RoleCode.GRADUATE_STUDENT ? 'md:col-span-3' : 'md:col-span-4'}>
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'الوثائق المطلوبة' : 'Requested Documents'}
                </label>
                <select
                  value={reissueType}
                  onChange={(e) => setReissueType(e.target.value as DocumentReissueType)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
                >
                  <option value="ENROLLMENT_CERTIFICATE">
                    {isAr
                      ? REISSUE_TYPE_LABELS.ENROLLMENT_CERTIFICATE.ar
                      : REISSUE_TYPE_LABELS.ENROLLMENT_CERTIFICATE.en}
                  </option>
                  <option value="OFFICIAL_TRANSCRIPT" disabled={!isTranscriptEligible}>
                    {isAr
                      ? `${REISSUE_TYPE_LABELS.OFFICIAL_TRANSCRIPT.ar}${!isTranscriptEligible ? ' (للخريجين المستوفين فقط)' : ''}`
                      : `${REISSUE_TYPE_LABELS.OFFICIAL_TRANSCRIPT.en}${!isTranscriptEligible ? ' (Eligible graduates only)' : ''}`}
                  </option>
                  <option value="BOTH" disabled={!isTranscriptEligible}>
                    {isAr
                      ? `${REISSUE_TYPE_LABELS.BOTH.ar}${!isTranscriptEligible ? ' (للخريجين المستوفين فقط)' : ''}`
                      : `${REISSUE_TYPE_LABELS.BOTH.en}${!isTranscriptEligible ? ' (Eligible graduates only)' : ''}`}
                  </option>
                </select>
              </div>

              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'عدد النسخ' : 'Copies'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={copyCount}
                  onChange={(e) =>
                    setCopyCount(Math.max(1, Math.min(10, Number(e.target.value) || 1)))
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div
                className={
                  mode === 'reports' && actor?.activeRole !== RoleCode.GRADUATE_STUDENT
                    ? 'md:col-span-3'
                    : 'md:col-span-6'
                }
              >
                <label className="block text-[11px] font-medium text-slate-700 mb-1">
                  {isAr ? 'سبب إعادة الاستخراج *' : 'Re-issuance Reason *'}
                </label>
                <input
                  type="text"
                  required
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder={
                    isAr
                      ? 'بدل فاقد، نسخة موجهة لجهة عمل، تصديق خارجي...'
                      : 'Lost copy replacement, employer verification, legalization...'
                  }
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                />
              </div>
            </div>

            {!isTranscriptEligible && effectiveTargetStudentId && (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px] text-amber-900">
                {isAr
                  ? 'ملاحظة: طلب إعادة استخراج كشف درجات الخريج (أو الحزمة المزدوجة) متاح حصراً للخريجين الفعليين المستوفين لمتطلبات التخرج واعتماد النتائج وسداد الرسوم وإخلاء الطرف. متاح حالياً: إفادة القيد / الحالة الدراسية.'
                  : 'Note: Official graduate transcript re-issuance (or Both bundle) is strictly restricted to actual graduates who completed requirements, locked grades, paid fees in full, and finished clearance. Enrollment Certificate remains available.'}
              </div>
            )}

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={submittingRequest || restrictedReissueBlocked}
                className="btn-brand inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <FileCheck2 aria-hidden="true" className="w-3.5 h-3.5" />
                <span>
                  {submittingRequest
                    ? isAr
                      ? 'جاري التسجيل...'
                      : 'Submitting...'
                    : isAr
                      ? 'تقديم طلب إعادة الاستخراج للمالية'
                      : 'Submit Request to Finance'}
                </span>
              </button>
            </div>
          </form>
        )}

        {/* Filter Bar */}
        {mode !== 'student' && (
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
              />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  isAr
                    ? 'بحث بالطالب، رقم القيد، رقم الإيصال، أو السبب...'
                    : 'Search student, reg no, receipt no, or reason...'
                }
                aria-label={isAr ? 'بحث في طلبات إعادة الاستخراج' : 'Search re-issuance requests'}
                className="w-full rounded-lg border border-slate-300 bg-white ps-8 pe-7 py-1.5 text-xs"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label={isAr ? 'مسح البحث' : 'Clear'}
                  className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-500"
                >
                  <X aria-hidden="true" className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'ALL' | DocumentReissueStatus)}
              aria-label={isAr ? 'تصفية حسب حالة الطلب' : 'Filter by status'}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-800"
            >
              <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
              <option value="PENDING_FEE">{REISSUE_STATUS_META.PENDING_FEE[isAr ? 'ar' : 'en']}</option>
              <option value="FEE_ASSESSED">{REISSUE_STATUS_META.FEE_ASSESSED[isAr ? 'ar' : 'en']}</option>
              <option value="PAID">{REISSUE_STATUS_META.PAID[isAr ? 'ar' : 'en']}</option>
              <option value="ISSUED">{REISSUE_STATUS_META.ISSUED[isAr ? 'ar' : 'en']}</option>
              <option value="REJECTED">{REISSUE_STATUS_META.REJECTED[isAr ? 'ar' : 'en']}</option>
            </select>

            {(searchQuery || statusFilter !== 'ALL') && (
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setStatusFilter('ALL');
                }}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700 hover:bg-slate-50"
              >
                <RotateCcw aria-hidden="true" className="w-3 h-3" />
                <span>{isAr ? 'ضبط' : 'Reset'}</span>
              </button>
            )}
          </div>
        )}

        {/* Requests Table */}
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="w-full text-xs border-collapse">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
                {mode !== 'student' && (
                  <th scope="col" className="py-2.5 px-4 text-start">
                    {isAr ? 'الطالب' : 'Student'}
                  </th>
                )}
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الوثيقة المطلوبة والسبب' : 'Document & Reason'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الرسوم (القسم المالي)' : 'Finance Fee (LYD)'}
                </th>
                <th scope="col" className="py-2.5 px-3 text-start">
                  {isAr ? 'الإيصال والحالة' : 'Receipt & Status'}
                </th>
                <th scope="col" className="py-2.5 px-4 text-end">
                  {isAr ? 'الإجراء' : 'Actions'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {filteredRequests.length === 0 ? (
                <tr>
                  <td colSpan={mode !== 'student' ? 5 : 4} className="py-6 text-center text-slate-500">
                    {isAr
                      ? 'لا توجد طلبات إعادة استخراج إفادة أو كشف درجات مسجلة.'
                      : 'No document re-issuance requests found.'}
                  </td>
                </tr>
              ) : (
                filteredRequests.map((item) => {
                  const statusMeta = REISSUE_STATUS_META[item.status];
                  const canRejectItem =
                    item.status !== 'ISSUED' &&
                    item.status !== 'REJECTED' &&
                    (isFinanceOfficer || canIssue);

                  return (
                    <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                      {mode !== 'student' && (
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">
                            {isAr ? item.studentNameAr : item.studentNameEn}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600">
                            {item.registrationNo}
                          </div>
                          {item.financialHold && (
                            <div className="text-[11px] font-medium text-red-700 mt-0.5">
                              {isAr ? 'تنبيه: حجز مالي نشط' : 'Financial Hold Active'}
                            </div>
                          )}
                        </td>
                      )}

                      <td className="py-3 px-3 space-y-1">
                        <div className="font-semibold text-slate-900">
                          {isAr
                            ? REISSUE_TYPE_LABELS[item.reissueType].ar
                            : REISSUE_TYPE_LABELS[item.reissueType].en}{' '}
                          <span className="font-mono text-[11px] text-slate-500">
                            ({formatNumberEn(item.copyCount)} {isAr ? 'نسخة' : 'copy'})
                          </span>
                        </div>
                        <div className="text-slate-600">{item.reason}</div>
                        <div className="font-mono text-[10px] text-slate-400">
                          {item.id} · {formatDateTimeEn(item.createdAt, isAr)}
                        </div>
                      </td>

                      <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap space-y-1">
                        {item.assessedFeeAmount !== null ? (
                          <div className="font-semibold text-slate-900">
                            {formatNumberEn(item.assessedFeeAmount)} {isAr ? 'د.ل' : 'LYD'}
                            <div className="font-sans text-[10px] font-normal text-emerald-800">
                              {isAr ? 'محدد من القسم المالي' : 'Assessed by Finance'}
                            </div>
                          </div>
                        ) : (
                          <div className="text-slate-600">
                            {isAr ? 'استرشادي:' : 'Est.:'}{' '}
                            {formatNumberEn(item.suggestedFeeAmount)} {isAr ? 'د.ل' : 'LYD'}
                            <div className="font-sans text-[10px] text-amber-800">
                              {isAr ? 'بانتظار تسعير المالية' : 'Pending Finance fee'}
                            </div>
                          </div>
                        )}
                        {item.financeNotes && (
                          <div className="font-sans text-[10px] text-slate-500 whitespace-normal max-w-[200px]">
                            {item.financeNotes}
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-3 space-y-1">
                        <div className={`inline-flex items-center gap-1 font-semibold ${statusMeta.cls}`}>
                          {item.status === 'ISSUED' || item.status === 'PAID' ? (
                            <CheckCircle2 aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          ) : item.status === 'REJECTED' ? (
                            <XCircle aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Clock aria-hidden="true" className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span>{isAr ? statusMeta.ar : statusMeta.en}</span>
                        </div>
                        {item.receiptNo && (
                          <div className="font-mono text-[11px] text-slate-700">
                            {isAr ? 'إيصال:' : 'Receipt:'} <strong>{item.receiptNo}</strong>
                          </div>
                        )}
                        {item.rejectionReason && (
                          <div className="text-[11px] text-red-700">{item.rejectionReason}</div>
                        )}
                      </td>

                      <td className="py-3 px-4 text-end whitespace-nowrap">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          {/* Finance Officer Actions */}
                          {isFinanceOfficer &&
                            (item.status === 'PENDING_FEE' || item.status === 'FEE_ASSESSED') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAssessTarget(item);
                                    setAssessFeeAmount(
                                      String(item.assessedFeeAmount ?? item.suggestedFeeAmount)
                                    );
                                    setAssessNotes(item.financeNotes || '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                                >
                                  <Coins aria-hidden="true" className="w-3 h-3 text-emerald-800" />
                                  <span>
                                    {item.status === 'FEE_ASSESSED'
                                      ? isAr
                                        ? 'تعديل الرسوم'
                                        : 'Edit Fee'
                                      : isAr
                                        ? 'تحديد قيمة الرسوم'
                                        : 'Determine Fee'}
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setPayTarget(item);
                                    setPayReceiptNo(`RCP-${new Date().getFullYear()}-`);
                                    setPayFeeAmount(
                                      String(item.assessedFeeAmount ?? item.suggestedFeeAmount)
                                    );
                                    setPayNotes(item.financeNotes || '');
                                  }}
                                  className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-900"
                                >
                                  <Receipt aria-hidden="true" className="w-3 h-3" />
                                  <span>{isAr ? 'تسجيل السداد والإيصال' : 'Confirm Payment'}</span>
                                </button>
                              </>
                            )}

                          {/* Registrar / Academic Leadership Issuance Action */}
                          {canIssue && item.status === 'PAID' && (
                            <button
                              type="button"
                              disabled={issuingRequestId === item.id || item.financialHold}
                              title={
                                item.financialHold
                                  ? isAr
                                    ? 'يوجد حجز مالي نشط على الطالب'
                                    : 'Active financial hold'
                                  : undefined
                              }
                              onClick={() => handleIssueDocuments(item)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-700 bg-emerald-800 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-900 disabled:opacity-50"
                            >
                              <FileCheck2 aria-hidden="true" className="w-3 h-3" />
                              <span>
                                {issuingRequestId === item.id
                                  ? isAr
                                    ? 'جاري الإصدار...'
                                    : 'Issuing...'
                                  : isAr
                                    ? 'إصدار الوثائق المعتمدة'
                                    : 'Issue Verified Docs'}
                              </span>
                            </button>
                          )}

                          {/* Issued Document View Links */}
                          {item.status === 'ISSUED' && onOpenIssuedHash && (
                            <>
                              {item.issuedEnrollmentHash && (
                                <button
                                  type="button"
                                  onClick={() => onOpenIssuedHash(item.issuedEnrollmentHash!)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-50"
                                >
                                  <Eye aria-hidden="true" className="w-3 h-3" />
                                  <span>{isAr ? 'عرض الإفادة' : 'View Cert'}</span>
                                </button>
                              )}
                              {item.issuedTranscriptHash && (
                                <button
                                  type="button"
                                  onClick={() => onOpenIssuedHash(item.issuedTranscriptHash!)}
                                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-50"
                                >
                                  <Eye aria-hidden="true" className="w-3 h-3" />
                                  <span>{isAr ? 'عرض كشف الدرجات' : 'View Transcript'}</span>
                                </button>
                              )}
                            </>
                          )}

                          {/* Reject Action */}
                          {canRejectItem && (
                            <button
                              type="button"
                              onClick={() => {
                                setRejectTarget(item);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100"
                            >
                              <XCircle aria-hidden="true" className="w-3 h-3" />
                              <span>{isAr ? 'رفض' : 'Reject'}</span>
                            </button>
                          )}

                          {!isFinanceOfficer &&
                            item.status !== 'ISSUED' &&
                            !(canIssue && item.status === 'PAID') &&
                            !canRejectItem && <span className="text-slate-400">—</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {mode === 'reports' && !isFinanceOfficer && (
          <div className="flex items-start gap-2 text-[11px] text-slate-600 pt-1">
            <ShieldAlert aria-hidden="true" className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
            <span>
              {isAr
                ? 'فصل السلطات: تحديد قيمة الرسوم وتأكيد السداد وإصدار رقم الإيصال المالي من اختصاص القسم المالي في «العمليات والمالية»، ويتم الإصدار الرسمي هنا فور التحصيل.'
                : 'Separation of Powers: Fee assessment and payment receipt recording belong strictly to FINANCE_OFFICER; Registrar / Academic Leadership issues the verified documents once paid.'}
            </span>
          </div>
        )}
      </div>

      {/* Modal 1: Assess Fee (FINANCE_OFFICER) */}
      {assessTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'تحديد قيمة رسوم إعادة الاستخراج' : 'Assess Re-issuance Fee'}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'تحديد قيمة الرسوم — القسم المالي' : 'Assess Fee — Finance Dept'}
              </h3>
              <button
                type="button"
                onClick={() => setAssessTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmAssessFee} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="font-semibold text-slate-900">
                  {isAr ? assessTarget.studentNameAr : assessTarget.studentNameEn} (
                  <span className="font-mono">{assessTarget.registrationNo}</span>)
                </div>
                <div className="text-slate-600">
                  {isAr
                    ? REISSUE_TYPE_LABELS[assessTarget.reissueType].ar
                    : REISSUE_TYPE_LABELS[assessTarget.reissueType].en}{' '}
                  · {formatNumberEn(assessTarget.copyCount)} {isAr ? 'نسخة' : 'copy'}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'قيمة الرسوم المعتمدة (د.ل) *' : 'Assessed Fee Amount (LYD) *'}
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={20000}
                  step="0.5"
                  required
                  value={assessFeeAmount}
                  onChange={(e) => setAssessFeeAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات القسم المالي (اختياري)' : 'Finance Notes (optional)'}
                </label>
                <input
                  type="text"
                  value={assessNotes}
                  onChange={(e) => setAssessNotes(e.target.value)}
                  placeholder={isAr ? 'شامل رسوم التصديق والدمغة...' : 'Includes stamp & attestation fees...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setAssessTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={assessingBusy}
                  className="btn-brand px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {assessingBusy
                    ? isAr
                      ? 'جاري الاعتماد...'
                      : 'Saving...'
                    : isAr
                      ? 'اعتماد قيمة الرسوم'
                      : 'Approve Fee Amount'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 2: Record Payment & Receipt (FINANCE_OFFICER) */}
      {payTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'تسجيل سداد الرسوم وإصدار الإيصال المالي' : 'Record Fee Payment'}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'تأكيد السداد وإصدار رقم الإيصال' : 'Confirm Payment & Receipt'}
              </h3>
              <button
                type="button"
                onClick={() => setPayTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmPayment} className="p-5 space-y-4 text-xs">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="font-semibold text-slate-900">
                  {isAr ? payTarget.studentNameAr : payTarget.studentNameEn} (
                  <span className="font-mono">{payTarget.registrationNo}</span>)
                </div>
                <div className="text-slate-600">
                  {isAr
                    ? REISSUE_TYPE_LABELS[payTarget.reissueType].ar
                    : REISSUE_TYPE_LABELS[payTarget.reissueType].en}
                </div>
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'رقم الإيصال المالي الرسمي *' : 'Official Receipt Number *'}
                </label>
                <input
                  type="text"
                  required
                  minLength={3}
                  dir="ltr"
                  value={payReceiptNo}
                  onChange={(e) => setPayReceiptNo(e.target.value)}
                  placeholder="RCP-2026-00412"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'المبلغ المحصّل (د.ل) *' : 'Collected Fee (LYD) *'}
                </label>
                <input
                  type="number"
                  min={0.5}
                  max={20000}
                  step="0.5"
                  required
                  value={payFeeAmount}
                  onChange={(e) => setPayFeeAmount(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono tabular-nums"
                />
              </div>

              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'ملاحظات التحصيل (اختياري)' : 'Payment Notes (optional)'}
                </label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder={isAr ? 'تم السداد بالخزينة / الصك المصدق...' : 'Paid at treasury desk...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setPayTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={payingBusy}
                  className="btn-brand px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  {payingBusy
                    ? isAr
                      ? 'جاري التسجيل...'
                      : 'Recording...'
                    : isAr
                      ? 'تأكيد السداد المالي'
                      : 'Confirm Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal 3: Reject Re-issuance Request */}
      {rejectTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={isAr ? 'رفض طلب إعادة الاستخراج' : 'Reject Re-issuance Request'}
        >
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5 bg-slate-50">
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'رفض طلب إعادة الاستخراج' : 'Reject Re-issuance Request'}
              </h3>
              <button
                type="button"
                onClick={() => setRejectTarget(null)}
                aria-label={isAr ? 'إغلاق' : 'Close'}
                className="rounded p-1 text-slate-500 hover:bg-slate-200"
              >
                <X aria-hidden="true" className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmReject} className="p-5 space-y-4 text-xs">
              <div>
                <label className="block font-medium text-slate-700 mb-1">
                  {isAr ? 'سبب الرفض *' : 'Rejection Reason *'}
                </label>
                <input
                  type="text"
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder={isAr ? 'يرجى توضيح سبب رفض الطلب...' : 'Specify rejection reason...'}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-700"
                >
                  {isAr ? 'إلغاء' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  disabled={rejectingBusy}
                  className="rounded-lg bg-red-700 px-4 py-2 text-xs font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                >
                  {rejectingBusy
                    ? isAr
                      ? 'جاري الرفض...'
                      : 'Rejecting...'
                    : isAr
                      ? 'تأكيد الرفض'
                      : 'Confirm Reject'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
