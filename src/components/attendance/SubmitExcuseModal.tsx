import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckSquare,
  FileCheck2,
  FileText,
  Send,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AttendanceExcuseCategory,
  AttendanceExcuseCertificateInput,
  StudentAttendanceOverview,
  StudentAttendanceSessionItem,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';

const MAX_CERT_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

interface SubmitExcuseModalProps {
  studentId: string;
  records?: StudentAttendanceSessionItem[];
  initialRecordId?: string | null;
  onClose: () => void;
  onSubmitted: (result: {
    excuseId: string;
    affectedCount: number;
    startDate: string;
    endDate: string;
  }) => void;
}

export const SubmitExcuseModal: React.FC<SubmitExcuseModalProps> = ({
  studentId,
  records: initialRecords,
  initialRecordId,
  onClose,
  onSubmitted,
}) => {
  const { locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [records, setRecords] = useState<StudentAttendanceSessionItem[]>(initialRecords ?? []);
  const [loadingRecords, setLoadingRecords] = useState(!initialRecords);

  const eligibleRecords = useMemo(
    () =>
      records.filter(
        (rec) =>
          (rec.status === 'ABSENT' || rec.status === 'LATE') &&
          rec.excuseStatus !== 'PENDING' &&
          rec.excuseStatus !== 'APPROVED'
      ),
    [records]
  );

  const [category, setCategory] = useState<AttendanceExcuseCategory>('MEDICAL');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [selectedRecordIds, setSelectedRecordIds] = useState<string[]>(() =>
    initialRecordId ? [initialRecordId] : []
  );
  const [details, setDetails] = useState('');
  const [attachmentRef, setAttachmentRef] = useState('');
  const [certificate, setCertificate] = useState<AttendanceExcuseCertificateInput | null>(null);
  const [certificateSizeBytes, setCertificateSizeBytes] = useState<number>(0);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (initialRecords && initialRecords.length > 0) {
      setRecords(initialRecords);
      setLoadingRecords(false);
      return;
    }
    let cancelled = false;
    setLoadingRecords(true);
    apiFetch<StudentAttendanceOverview>(`/api/v1/grad-studies/students/${studentId}/attendance`)
      .then((res) => {
        if (!cancelled && res.ok) {
          setRecords(res.data.records);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingRecords(false);
      });
    return () => {
      cancelled = true;
    };
  }, [apiFetch, initialRecords, studentId]);

  useEffect(() => {
    if (eligibleRecords.length === 0) return;
    if (initialRecordId) {
      const target = eligibleRecords.find((r) => r.recordId === initialRecordId);
      if (target) {
        const d = target.openedAt.slice(0, 10);
        setSelectedRecordIds([target.recordId]);
        setStartDate((prev) => prev || d);
        setEndDate((prev) => prev || d);
        return;
      }
    }
    if (selectedRecordIds.length === 0 && !startDate && !endDate) {
      const latest = eligibleRecords[0];
      const latestDate = latest.openedAt.slice(0, 10);
      setStartDate(latestDate);
      setEndDate(latestDate);
      setSelectedRecordIds(
        eligibleRecords
          .filter((r) => r.openedAt.slice(0, 10) === latestDate)
          .map((r) => r.recordId)
      );
    }
  }, [eligibleRecords, endDate, initialRecordId, selectedRecordIds.length, startDate]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) {
        URL.revokeObjectURL(previewObjectUrl);
      }
    };
  }, [previewObjectUrl]);

  const applyDateRangeSelection = (fromDate: string, toDate: string) => {
    setStartDate(fromDate);
    setEndDate(toDate);
    if (!fromDate || !toDate || fromDate > toDate) return;
    const matched = eligibleRecords
      .filter((r) => {
        const d = r.openedAt.slice(0, 10);
        return d >= fromDate && d <= toDate;
      })
      .map((r) => r.recordId);
    setSelectedRecordIds(matched);
  };

  const toggleRecord = (recordId: string) => {
    setSelectedRecordIds((prev) =>
      prev.includes(recordId) ? prev.filter((id) => id !== recordId) : [...prev, recordId]
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setFormError(null);
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size === 0 || file.size > MAX_CERT_BYTES) {
      setFormError(
        isAr
          ? 'يجب أن يكون حجم الشهادة الرقمية أقل من 2 ميجابايت.'
          : 'Digital certificate file must be non-empty and under 2 MB.'
      );
      e.target.value = '';
      return;
    }

    const mimeLower = (file.type || '').toLowerCase();
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const allowedExt = ['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(ext);
    if ((mimeLower && !ALLOWED_MIME_TYPES.has(mimeLower)) || (!mimeLower && !allowedExt)) {
      setFormError(
        isAr
          ? 'صيغة غير مدعومة. يُسمح فقط بملفات PDF أو صور (PNG / JPG / WebP).'
          : 'Unsupported file format. Only PDF, PNG, JPG, or WebP certificates are permitted.'
      );
      e.target.value = '';
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      if (!base64) {
        setFormError(isAr ? 'تعذر قراءة الملف المحدد.' : 'Unable to read selected certificate.');
        return;
      }
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
      const nextPreview = mimeLower.startsWith('image/') ? URL.createObjectURL(file) : null;
      setPreviewObjectUrl(nextPreview);
      setCertificateSizeBytes(file.size);
      setCertificate({
        fileName: file.name,
        mimeType: mimeLower || (ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`),
        contentBase64: base64,
      });
    };
    reader.readAsDataURL(file);
  };

  const clearCertificate = () => {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    setPreviewObjectUrl(null);
    setCertificate(null);
    setCertificateSizeBytes(0);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!certificate) {
      setFormError(
        isAr
          ? 'يرجى إرفاق الشهادة الطبية أو الوثيقة الرسمية الرقمية (PDF أو صورة).'
          : 'Please upload your digital medical or official certificate (PDF or image).'
      );
      return;
    }
    if (selectedRecordIds.length === 0) {
      setFormError(
        isAr
          ? 'يرجى تحديد جلسة غياب أو تأخير واحدة على الأقل للأيام المتأثرة.'
          : 'Please select at least one affected ABSENT or LATE session.'
      );
      return;
    }
    if (!details.trim()) {
      setFormError(
        isAr ? 'يرجى كتابة مبررات العذر وتفاصيله.' : 'Please enter justification details.'
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await apiFetch<{
        excuseId: string;
        affectedCount: number;
        startDate: string;
        endDate: string;
      }>('/api/v1/grad-studies/attendance/excuses', {
        method: 'POST',
        body: JSON.stringify({
          attendanceRecordIds: selectedRecordIds,
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          category,
          details: details.trim(),
          attachmentRef: attachmentRef.trim() || null,
          certificate,
        }),
      });

      if (!res.ok) {
        setFormError(res.errorMessage || (isAr ? 'فشل إرسال العذر.' : 'Failed to submit excuse.'));
        return;
      }

      onSubmitted(res.data);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="submit-excuse-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl rounded-xl border border-slate-200 bg-white overflow-hidden shadow-2xl flex flex-col max-h-[92vh]"
      >
        <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between bg-slate-50">
          <div className="flex items-center gap-2.5 min-w-0">
            <FileText className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <div>
              <h4 id="submit-excuse-modal-title" className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'تقديم عذر رسمي ورفع شهادة طبية أو إدارية رقمية'
                  : 'Submit Excuse & Upload Digital Certificate'}
              </h4>
              <p className="text-[11px] text-slate-600 mt-0.5">
                {isAr
                  ? 'يتم تلقائياً وضع علامة في منظومة الحضور الذكي لإعادة احتساب الغياب للأيام المتأثرة'
                  : 'Automatically flags the Smart Attendance module to recalculate absence status for affected days'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={isAr ? 'إغلاق النافذة' : 'Close dialog'}
            className="rounded p-1 text-slate-600 hover:bg-slate-200/70 hover:text-slate-900 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {formError && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800 flex items-center gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 text-red-700" aria-hidden="true" />
              <span>{formError}</span>
            </div>
          )}

          {/* Category + Reference No */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="excuse-category-select" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'نوع الشهادة / العذر' : 'Certificate / Excuse Type'}
              </label>
              <select
                id="excuse-category-select"
                value={category}
                onChange={(e) => setCategory(e.target.value as AttendanceExcuseCategory)}
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
              >
                <option value="MEDICAL">
                  {isAr ? 'شهادة طبية معتمدة' : 'Medical Certificate'}
                </option>
                <option value="OFFICIAL_MISSION">
                  {isAr ? 'تكليف / مهمة علمية رسمية' : 'Official Mission / Document'}
                </option>
                <option value="EMERGENCY">
                  {isAr ? 'وثيقة ظرف عائلي / طارئ' : 'Family / Emergency Certificate'}
                </option>
              </select>
            </div>

            <div>
              <label htmlFor="excuse-attachment-ref" className="block text-xs font-medium text-slate-700 mb-1">
                {isAr ? 'رقم الإحالة / القيد الطبي (اختياري)' : 'Certificate / Reference No. (Optional)'}
              </label>
              <input
                id="excuse-attachment-ref"
                type="text"
                value={attachmentRef}
                onChange={(e) => setAttachmentRef(e.target.value)}
                placeholder={isAr ? 'رقم الإحالة أو الوثيقة' : 'Medical / reference number'}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono placeholder:text-slate-500"
              />
            </div>
          </div>

          {/* Affected Days Range */}
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800">
                <CalendarDays className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                <span>{isAr ? 'نطاق الأيام المتأثرة بالعذر' : 'Affected Days Date Range'}</span>
              </div>
              <span className="text-[11px] font-mono tabular-nums text-emerald-800 font-medium">
                {formatNumberEn(selectedRecordIds.length)}{' '}
                {isAr ? 'جلسات محددة لإعادة الاحتساب' : 'session(s) selected for recalculation'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="excuse-start-date" className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isAr ? 'من تاريخ' : 'From Date'}
                </label>
                <input
                  id="excuse-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => applyDateRangeSelection(e.target.value, endDate || e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
              <div>
                <label htmlFor="excuse-end-date" className="block text-[11px] font-medium text-slate-600 mb-1">
                  {isAr ? 'إلى تاريخ' : 'To Date'}
                </label>
                <input
                  id="excuse-end-date"
                  type="date"
                  value={endDate}
                  onChange={(e) => applyDateRangeSelection(startDate || e.target.value, e.target.value)}
                  className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-mono tabular-nums"
                />
              </div>
            </div>

            {/* Affected Sessions Checklist */}
            {loadingRecords ? (
              <div className="py-3 text-center text-xs text-slate-500">
                {isAr ? 'جاري تحميل جلسات الغياب والتأخير...' : 'Loading attendance sessions...'}
              </div>
            ) : eligibleRecords.length === 0 ? (
              <div className="rounded-md border border-slate-200 bg-white px-3 py-2.5 text-xs text-slate-600">
                {isAr
                  ? 'لا توجد جلسات غياب أو تأخير غير مغطاة بعذر حالياً في سجلك.'
                  : 'You currently have no uncovered ABSENT or LATE sessions eligible for an excuse.'}
              </div>
            ) : (
              <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                {eligibleRecords.map((rec) => {
                  const checked = selectedRecordIds.includes(rec.recordId);
                  return (
                    <button
                      key={rec.recordId}
                      type="button"
                      aria-pressed={checked}
                      onClick={() => toggleRecord(rec.recordId)}
                      className={`w-full px-3 py-2 text-start flex items-center justify-between gap-3 text-xs transition-colors ${
                        checked ? 'bg-emerald-50/70' : 'hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {checked ? (
                          <CheckSquare className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-600 shrink-0" aria-hidden="true" />
                        )}
                        <div className="min-w-0">
                          <div className="font-medium text-slate-900 truncate">
                            <span className="font-mono font-semibold">{rec.courseCode}</span>
                            <span className="text-slate-500 mx-1" aria-hidden="true">·</span>
                            <span>#{formatNumberEn(rec.sessionNumber)}</span>
                            <span className="text-slate-500 mx-1" aria-hidden="true">·</span>
                            <span>{isAr ? rec.courseTitleAr : rec.courseTitleEn}</span>
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-500">
                            {formatDateTimeEn(rec.openedAt, isAr, {
                              year: 'numeric',
                              month: 'short',
                              day: '2-digit',
                              hour: '2-digit',
                              minute: '2-digit',
                            })}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-semibold shrink-0 ${
                          rec.status === 'ABSENT' ? 'text-red-700' : 'text-amber-700'
                        }`}
                      >
                        {rec.status === 'ABSENT'
                          ? isAr
                            ? 'غائب'
                            : 'Absent'
                          : isAr
                            ? 'متأخر'
                            : 'Late'}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Digital Certificate File Upload */}
          <div>
            <label htmlFor="excuse-certificate-file" className="block text-xs font-medium text-slate-700 mb-1.5">
              {isAr
                ? 'رفع الشهادة الطبية أو الوثيقة الرسمية الرقمية (PDF / PNG / JPG / WebP — بحد أقصى 2MB)'
                : 'Upload Digital Medical or Official Certificate (PDF / PNG / JPG / WebP — max 2 MB)'}
            </label>

            {!certificate ? (
              <label
                htmlFor="excuse-certificate-file"
                className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-slate-300 bg-slate-50/70 px-4 py-5 text-center cursor-pointer hover:border-emerald-700 hover:bg-emerald-50/30 transition-colors focus-within:ring-2 focus-within:ring-emerald-800/30"
              >
                <Upload aria-hidden="true" className="w-5 h-5 text-emerald-800" />
                <div className="text-xs font-medium text-slate-800">
                  {isAr
                    ? 'اضغط لاختيار ملف الشهادة الطبية أو الوثيقة الرسمية'
                    : 'Click to select digital medical or official certificate'}
                </div>
                <div className="text-[11px] text-slate-600">
                  {isAr
                    ? 'يتم التحقق من سلامة الملف وتشفير بصمته الرقمية SHA-256 تلقائياً'
                    : 'File signature and SHA-256 checksum are verified automatically on upload'}
                </div>
                <input
                  id="excuse-certificate-file"
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp,application/pdf,image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="sr-only"
                />
              </label>
            ) : (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {previewObjectUrl ? (
                    <img
                      src={previewObjectUrl}
                      alt={certificate.fileName}
                      className="w-12 h-12 rounded-md border border-slate-200 object-cover bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-md border border-emerald-200 bg-white flex items-center justify-center shrink-0">
                      <FileCheck2 className="w-5 h-5 text-emerald-800" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {certificate.fileName}
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-600 mt-0.5">
                      {certificate.mimeType} ·{' '}
                      {formatNumberEn(Math.max(1, Math.round(certificateSizeBytes / 1024)))} KB
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={clearCertificate}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 shrink-0 whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{isAr ? 'إزالة' : 'Remove'}</span>
                </button>
              </div>
            )}
          </div>

          {/* Justification Details */}
          <div>
            <label htmlFor="excuse-details-textarea" className="block text-xs font-medium text-slate-700 mb-1">
              {isAr ? 'مبررات العذر وتفاصيله' : 'Justification Details'}
            </label>
            <textarea
              id="excuse-details-textarea"
              required
              rows={3}
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              placeholder={
                isAr
                  ? 'اذكر تفاصيل العذر الطبي أو المهمة الرسمية والأيام المتأثرة وفق اللائحة...'
                  : 'Describe the medical or official reason and affected lecture days...'
              }
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs placeholder:text-slate-500"
            />
          </div>
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-5 py-3 flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="rounded-lg border border-slate-300 bg-white px-4 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
          >
            {isAr ? 'إلغاء' : 'Cancel'}
          </button>
          <button
            type="submit"
            disabled={
              submitting ||
              !certificate ||
              selectedRecordIds.length === 0 ||
              !details.trim()
            }
            className="btn-brand inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5 shrink-0" />
            <span>
              {submitting
                ? isAr
                  ? 'جاري الرفع ووضع العلامة...'
                  : 'Uploading & Flagging...'
                : isAr
                  ? 'إرسال العذر وإبلاغ الحضور الذكي'
                  : 'Submit Excuse & Flag Smart Attendance'}
            </span>
          </button>
        </div>
      </form>
    </div>
  );
};
