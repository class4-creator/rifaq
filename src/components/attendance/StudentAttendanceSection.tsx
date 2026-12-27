import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarCheck2,
  Camera,
  CheckCircle2,
  Eye,
  FileText,
  QrCode,
  RefreshCw,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  AttendanceExcuseRequest,
  AttendanceStatus,
  RoleCode,
  StudentAttendanceOverview,
} from '../../types/sis';
import { formatDateTimeEn, formatNumberEn } from '../../utils/numbers';
import { PermissionGate } from '../auth/PermissionGate';
import { ExcuseCertificatePreviewModal } from './ExcuseCertificatePreviewModal';
import {
  QrOverlayCheckInSuccess,
  StudentQrScannerOverlay,
} from './StudentQrScannerOverlay';
import {
  AttendanceStandingBadge,
  AttendanceVerificationBadge,
} from '../ui/MicroInteractions';
import { SubmitExcuseModal } from './SubmitExcuseModal';

interface StudentAttendanceSectionProps {
  studentId: string;
  refreshTrigger?: number;
  onDataChanged?: () => void;
  onOpenSessionsLoaded?: (openSessions: StudentAttendanceOverview['openSessions']) => void;
  onOverviewLoaded?: (overview: StudentAttendanceOverview) => void;
  onOpenScannerOverlay?: () => void;
}

export const StudentAttendanceSection: React.FC<StudentAttendanceSectionProps> = ({
  studentId,
  refreshTrigger = 0,
  onDataChanged,
  onOpenSessionsLoaded,
  onOverviewLoaded,
  onOpenScannerOverlay,
}) => {
  const { locale, actor, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const isOwnStudentProfile =
    actor?.activeRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId === studentId;

  const [overview, setOverview] = useState<StudentAttendanceOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Check-in inputs
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [codeOrQrInput, setCodeOrQrInput] = useState('');
  const [checkingIn, setCheckingIn] = useState(false);
  const [scannerOverlayOpen, setScannerOverlayOpen] = useState(false);
  const [openSessionSecondsLeft, setOpenSessionSecondsLeft] = useState<number | null>(null);

  // Unified Excuse Modal & Certificate Preview
  const [excuseModalOpen, setExcuseModalOpen] = useState(false);
  const [excuseInitialRecordId, setExcuseInitialRecordId] = useState<string | null>(null);
  const [previewCertExcuse, setPreviewCertExcuse] = useState<AttendanceExcuseRequest | null>(null);

  const loadAttendance = useCallback(async () => {
    if (!studentId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<StudentAttendanceOverview>(
        `/api/v1/grad-studies/students/${studentId}/attendance`
      );
      if (!res.ok) {
        setError(res.errorMessage || 'Failed to load attendance data');
        return;
      }
      setOverview(res.data);
      onOverviewLoaded?.(res.data);
      onOpenSessionsLoaded?.(res.data.openSessions || []);
      const firstUnmarkedOpen = res.data.openSessions.find(
        (s) => s.myStatus === 'ABSENT' || s.myCheckInMethod === 'MANUAL'
      );
      setSelectedSessionId(
        firstUnmarkedOpen?.sessionId || res.data.openSessions[0]?.sessionId || ''
      );
    } finally {
      setLoading(false);
    }
  }, [apiFetch, onOpenSessionsLoaded, onOverviewLoaded, studentId]);

  useEffect(() => {
    loadAttendance();
  }, [loadAttendance, refreshTrigger]);

  const activeOpenSession = overview?.openSessions.find(
    (s) => s.sessionId === selectedSessionId
  );
  const activeSessionExpiresAt = activeOpenSession?.expiresAt ?? null;

  useEffect(() => {
    if (!activeSessionExpiresAt) {
      setOpenSessionSecondsLeft(null);
      return;
    }
    const expMs = Date.parse(activeSessionExpiresAt);
    if (!Number.isFinite(expMs)) {
      setOpenSessionSecondsLeft(null);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((expMs - Date.now()) / 1000));
      setOpenSessionSecondsLeft(rem);
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [activeSessionExpiresAt]);

  const submitCheckInPayload = async (rawInput: string) => {
    const raw = rawInput.trim();
    if (!raw) return;
    setCheckingIn(true);
    setFeedback(null);
    try {
      const isQr = raw.startsWith('ATDQR1.');
      const res = await apiFetch<{
        sessionId: string;
        status: AttendanceStatus;
        checkedInAt: string;
        sectionCode?: string;
      }>('/api/v1/grad-studies/attendance/checkin-qr', {
        method: 'POST',
        body: JSON.stringify(
          isQr
            ? { qrToken: raw }
            : { sessionId: selectedSessionId || undefined, sixDigitCode: raw }
        ),
      });

      if (!res.ok) {
        setFeedback({ type: 'err', text: res.errorMessage || 'Check-in failed' });
        return;
      }

      setCodeOrQrInput('');
      setScannerOverlayOpen(false);
      await loadAttendance();
      onDataChanged?.();
      const secLabel = res.data.sectionCode ? ` (${res.data.sectionCode})` : '';
      setFeedback({
        type: 'ok',
        text: isAr
          ? `تم تسجيل حضورك بنجاح${secLabel} (${res.data.status === 'LATE' ? 'متأخر ضمن المهلة' : 'حاضر بالموعد'}) وبانتظار تأكيد أستاذ المقرر.`
          : `Checked in successfully${secLabel} (${res.data.status}) — pending instructor verification.`,
      });
    } finally {
      setCheckingIn(false);
    }
  };

  const handleOpenScanner = () => {
    if (onOpenScannerOverlay) {
      onOpenScannerOverlay();
    } else {
      setScannerOverlayOpen(true);
    }
  };

  const handleOverlayCheckedIn = async (result: QrOverlayCheckInSuccess) => {
    await loadAttendance();
    onDataChanged?.();
    const secLabel = result.sectionCode ? ` (${result.sectionCode})` : '';
    setFeedback({
      type: 'ok',
      text: isAr
        ? `تم تسجيل حضورك بالكاميرا بنجاح${secLabel} (${result.status === 'LATE' ? 'متأخر ضمن المهلة' : 'حاضر بالموعد'}) وبانتظار تأكيد أستاذ المقرر.`
        : `Contactless QR check-in recorded${secLabel} (${result.status}) — pending instructor verification.`,
    });
  };

  const handleCheckIn = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCheckInPayload(codeOrQrInput);
  };

  const statusText = (s: AttendanceStatus) => {
    if (s === 'PRESENT') return isAr ? 'حاضر' : 'Present';
    if (s === 'LATE') return isAr ? 'متأخر' : 'Late';
    if (s === 'EXCUSED') return isAr ? 'بعذر' : 'Excused';
    return isAr ? 'غائب' : 'Absent';
  };

  if (loading && !overview) {
    return (
      <div className="no-print rounded-lg border border-slate-200 bg-white p-5 space-y-3">
        <div className="h-5 w-48 bg-slate-100 rounded" />
        <div className="h-16 w-full bg-slate-50 rounded" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="no-print rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800 flex items-center justify-between">
        <span>{error}</span>
        <button type="button" onClick={loadAttendance} className="underline font-medium">
          {isAr ? 'إعادة المحاولة' : 'Retry'}
        </button>
      </div>
    );
  }

  if (!overview) return null;

  return (
    <div className="no-print space-y-6">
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
            className="text-slate-500 hover:text-slate-800"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
        </div>
      )}

      {/* Open Class Session QR / Code Check-In Card */}
      {isOwnStudentProfile && (
        <PermissionGate
          allowedRoles={[RoleCode.GRADUATE_STUDENT]}
          requiredPermission="ATTENDANCE_CHECKIN"
        >
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <QrCode className="w-4 h-4 text-emerald-800 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {isAr
                      ? 'تسجيل الحضور الفوري في المحاضرة المفتوحة'
                      : 'Live Lecture Attendance Check-In'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {isAr
                      ? 'افتح ماسح الكاميرا لمسح رمز QR الدوّار أو أدخل الرمز السداسي الظاهر على شاشة الأستاذ'
                      : 'Launch the camera QR scanner for contactless check-in or enter the rotating 6-digit code'}
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleOpenScanner}
                  className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 ${
                    overview.openSessions.length > 0
                      ? 'btn-brand'
                      : 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {isAr
                      ? 'فتح ماسح الكاميرا (QR)'
                      : 'Open Camera QR Scanner'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={loadAttendance}
                  className="min-h-[38px] inline-flex items-center gap-1 rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-600 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className="w-3 h-3" aria-hidden="true" />
                  <span>{isAr ? 'تحديث الجلسات' : 'Refresh'}</span>
                </button>
              </div>
            </div>

            {overview.openSessions.length === 0 ? (
              <div className="rounded-lg border border-slate-100 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                {isAr
                  ? 'لا توجد جلسات حضور مفتوحة لمقرراتك في هذه اللحظة.'
                  : 'No open attendance sessions for your enrolled courses right now.'}
              </div>
            ) : (
              <form onSubmit={handleCheckIn} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                <div className="md:col-span-5">
                  <label htmlFor="student-open-session-select" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'الجلسة المفتوحة' : 'Open Session'}
                    {openSessionSecondsLeft !== null && (
                      <span className="ms-2 font-mono tabular-nums text-[11px] text-emerald-800">
                        ({String(Math.floor(openSessionSecondsLeft / 60)).padStart(2, '0')}:
                        {String(openSessionSecondsLeft % 60).padStart(2, '0')})
                      </span>
                    )}
                  </label>
                  <select
                    id="student-open-session-select"
                    value={selectedSessionId}
                    onChange={(e) => setSelectedSessionId(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
                  >
                    {overview.openSessions.map((os) => (
                      <option key={os.sessionId} value={os.sessionId}>
                        {os.courseCode} ({os.sectionCode}) · #{formatNumberEn(os.sessionNumber)} (
                        {statusText(os.myStatus)})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="md:col-span-5">
                  <label htmlFor="student-checkin-code-input" className="block text-xs font-medium text-slate-700 mb-1">
                    {isAr ? 'رمز التحقق السداسي أو نص QR' : '6-Digit Code or ATDQR1 Token'}
                  </label>
                  <input
                    id="student-checkin-code-input"
                    type="text"
                    required
                    value={codeOrQrInput}
                    onChange={(e) => setCodeOrQrInput(e.target.value)}
                    placeholder={isAr ? 'مثال: 482910 أو ATDQR1....' : 'e.g., 482910 or ATDQR1...'}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs font-mono"
                  />
                </div>

                <div className="md:col-span-2">
                  <button
                    type="submit"
                    disabled={checkingIn || !codeOrQrInput.trim()}
                    className="btn-brand w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium disabled:opacity-50 whitespace-nowrap"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{checkingIn ? (isAr ? 'جاري التسجيل...' : 'Checking...') : isAr ? 'تسجيل حضوري' : 'Check In'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </PermissionGate>
      )}

      {/* Per-Course Attendance Standing (Decree 501) */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 bg-slate-50/70 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarCheck2 className="w-4 h-4 text-emerald-800 shrink-0" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr
                  ? 'موقف الحضور والغياب في المقررات (القرار 501)'
                  : 'Course Attendance & Decree 501 Standing'}
              </h3>
              <p className="text-xs text-slate-500">
                {isAr
                  ? `قاعدة التحويل: كل ${formatNumberEn(overview.policy.lateToAbsentRatio)} تأخير = 1 غياب · تنبيه مبكر: >${formatNumberEn(overview.policy.absenceWarningPct)}% · سقف الحرمان: >${formatNumberEn(overview.policy.maxAbsencePct)}%`
                  : `Rule: ${formatNumberEn(overview.policy.lateToAbsentRatio)} Late = 1 Absent · Early alert: >${formatNumberEn(overview.policy.absenceWarningPct)}% · Exam barring cap: >${formatNumberEn(overview.policy.maxAbsencePct)}%`}
              </p>
            </div>
          </div>
        </div>

        {overview.courseStats.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            {isAr ? 'لا توجد تسجيلات مقررات لهذا الطالب.' : 'No course enrollments found.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر' : 'Course'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'الجلسات' : 'Sessions'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'حاضر' : 'Present'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'متأخر' : 'Late'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'بعذر' : 'Excused'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'الغياب الفعلي' : 'Effective Abs.'}</th>
                  <th scope="col" className="py-2.5 px-3 text-end">{isAr ? 'نسبة الغياب' : 'Absence %'}</th>
                  <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'الحالة اللائحية' : 'Standing'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {overview.courseStats.map((cs) => (
                  <tr key={cs.enrollmentId} className="hover:bg-slate-50/60">
                    <td className="py-2.5 px-4">
                      <span className="font-mono font-semibold text-slate-900">{cs.courseCode}</span>
                      <span className="text-slate-500 mx-1.5" aria-hidden="true">·</span>
                      <span className="text-slate-800">
                        {isAr ? cs.courseTitleAr : cs.courseTitleEn}
                      </span>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {cs.termCode} · {cs.sectionCode}
                      </div>
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-700">
                      {formatNumberEn(cs.totalFinalizedSessions)}
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums text-emerald-800">
                      {formatNumberEn(cs.presentCount)}
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums text-amber-700">
                      {formatNumberEn(cs.lateCount)}
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums text-sky-800">
                      {formatNumberEn(cs.excusedCount)}
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums text-slate-800">
                      {formatNumberEn(cs.effectiveAbsences)}
                    </td>
                    <td className="py-2.5 px-3 text-end font-mono tabular-nums font-semibold">
                      <span
                        className={
                          cs.isBarredFromExam
                            ? 'text-red-700'
                            : cs.absencePercentage > overview.policy.absenceWarningPct
                              ? 'text-amber-700'
                              : 'text-slate-900'
                        }
                      >
                        {formatNumberEn(cs.absencePercentage, {
                          minimumFractionDigits: 1,
                          maximumFractionDigits: 1,
                        })}%
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-end">
                      {cs.isBarredFromExam ? (
                        <AttendanceStandingBadge
                          tone="barred"
                          label={isAr ? 'محروم من الامتحان' : 'Barred from Exam'}
                        />
                      ) : cs.absencePercentage > overview.policy.absenceWarningPct ? (
                        <AttendanceStandingBadge
                          tone="warning"
                          label={
                            isAr
                              ? `تنبيه مبكر (متبقي ${formatNumberEn(Math.max(0, overview.policy.maxAbsencePct - cs.absencePercentage), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%)`
                              : `Early Alert (${formatNumberEn(Math.max(0, overview.policy.maxAbsencePct - cs.absencePercentage), { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% left)`
                          }
                        />
                      ) : (
                        <AttendanceStandingBadge
                          tone="good"
                          label={isAr ? 'منتظم' : 'Good Standing'}
                        />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Session Attendance Log + Submit Digital Excuse */}
      {overview.records.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 px-5 py-3.5 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isAr ? 'سجل جلسات الحضور وتقديم الأعذار' : 'Session Attendance Log & Excuse Petitions'}
              </h3>
              <p className="text-[11px] text-slate-500 mt-0.5">
                {formatNumberEn(overview.records.length)} {isAr ? 'جلسات مسجلة' : 'recorded sessions'}
                {overview.excuses.some((ex) => ex.recalculationFlagged && ex.status === 'PENDING') && (
                  <>
                    <span className="mx-1.5">·</span>
                    <span className="text-amber-700 font-medium">
                      {isAr
                        ? 'مرسلة لإعادة احتساب الغياب في الحضور الذكي'
                        : 'Flagged in Smart Attendance for absence recalculation'}
                    </span>
                  </>
                )}
              </p>
            </div>

            {isOwnStudentProfile && (
              <button
                type="button"
                onClick={() => {
                  setExcuseInitialRecordId(null);
                  setExcuseModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <FileText className="w-3.5 h-3.5 text-emerald-800 shrink-0" />
                <span>{isAr ? 'تقديم عذر بشهادة رقمية' : 'Submit Excuse'}</span>
              </button>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-medium">
                  <th scope="col" className="py-2.5 px-4 text-start">{isAr ? 'المقرر والجلسة' : 'Course & Session'}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'التاريخ' : 'Date'}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'الحالة' : 'Status'}</th>
                  <th scope="col" className="py-2.5 px-3 text-start">{isAr ? 'حالة العذر والشهادة' : 'Excuse Petition & Certificate'}</th>
                  <th scope="col" className="py-2.5 px-4 text-end">{isAr ? 'إجراء' : 'Action'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {overview.records.map((rec) => {
                  const canSubmitExcuse =
                    isOwnStudentProfile &&
                    (rec.status === 'ABSENT' || rec.status === 'LATE') &&
                    rec.excuseStatus !== 'PENDING' &&
                    rec.excuseStatus !== 'APPROVED';

                  const matchedExcuse = rec.excuseRequestId
                    ? overview.excuses.find((ex) => ex.id === rec.excuseRequestId) ?? null
                    : null;

                  return (
                    <tr key={rec.recordId} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-4">
                        <span className="font-mono font-semibold text-slate-900">
                          {rec.courseCode}
                        </span>{' '}
                        <span className="text-slate-500 font-mono tabular-nums">
                          ({rec.sectionCode}) · #{formatNumberEn(rec.sessionNumber)}
                        </span>
                        {(rec.topicAr || rec.topicEn) && (
                          <div className="text-[11px] text-slate-500 truncate max-w-xs">
                            {isAr ? rec.topicAr || rec.topicEn : rec.topicEn || rec.topicAr}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {formatDateTimeEn(rec.openedAt, isAr, {
                          month: 'short',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`font-semibold ${
                              rec.status === 'PRESENT'
                                ? 'text-emerald-800'
                                : rec.status === 'LATE'
                                  ? 'text-amber-700'
                                  : rec.status === 'EXCUSED'
                                    ? 'text-sky-800'
                                    : 'text-red-700'
                            }`}
                          >
                            {statusText(rec.status)}
                          </span>
                          <AttendanceVerificationBadge
                            flag={rec.verificationFlag}
                            isAr={isAr}
                            compact
                            labelOverride={
                              rec.verificationFlag === 'FLAGGED'
                                ? isAr
                                  ? 'مرصود لإعادة الاحتساب'
                                  : 'Flagged for recalc'
                                : undefined
                            }
                          />
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-slate-600">
                        {rec.excuseStatus === 'PENDING' ? (
                          <div className="space-y-0.5">
                            <span className="text-amber-700 font-medium block">
                              {isAr ? 'بانتظار إعادة الاحتساب' : 'Pending Recalculation'}
                            </span>
                            {matchedExcuse?.hasCertificate && (
                              <button
                                type="button"
                                onClick={() => setPreviewCertExcuse(matchedExcuse)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline"
                              >
                                <Eye className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[160px]">
                                  {matchedExcuse.certificateFileName}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : rec.excuseStatus === 'APPROVED' ? (
                          <div className="space-y-0.5">
                            <span className="text-emerald-800 font-medium block">
                              {isAr ? 'مقبول ومعاد احتسابه' : 'Approved & Recalculated'}
                            </span>
                            {matchedExcuse?.hasCertificate && (
                              <button
                                type="button"
                                onClick={() => setPreviewCertExcuse(matchedExcuse)}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-800 hover:underline"
                              >
                                <Eye className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[160px]">
                                  {matchedExcuse.certificateFileName}
                                </span>
                              </button>
                            )}
                          </div>
                        ) : rec.excuseStatus === 'REJECTED' ? (
                          <span className="text-red-700 font-medium">
                            {isAr ? 'عذر مرفوض' : 'Rejected'}
                          </span>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-2.5 px-4 text-end">
                        {canSubmitExcuse ? (
                          <button
                            type="button"
                            onClick={() => {
                              setExcuseInitialRecordId(rec.recordId);
                              setExcuseModalOpen(true);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          >
                            <FileText className="w-3 h-3 shrink-0" />
                            <span>{isAr ? 'تقديم عذر' : 'Submit Excuse'}</span>
                          </button>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Unified Digital Certificate Excuse Modal */}
      {excuseModalOpen && (
        <SubmitExcuseModal
          studentId={studentId}
          records={overview.records}
          initialRecordId={excuseInitialRecordId}
          onClose={() => {
            setExcuseModalOpen(false);
            setExcuseInitialRecordId(null);
          }}
          onSubmitted={async (out) => {
            setExcuseModalOpen(false);
            setExcuseInitialRecordId(null);
            await loadAttendance();
            onDataChanged?.();
            setFeedback({
              type: 'ok',
              text: isAr
                ? `تم رفع الشهادة الرقمية وإبلاغ منظومة الحضور الذكي لإعادة احتساب الغياب لـ ${formatNumberEn(out.affectedCount)} جلسات (${out.startDate} – ${out.endDate}).`
                : `Digital certificate uploaded. Flagged ${formatNumberEn(out.affectedCount)} session(s) (${out.startDate} – ${out.endDate}) in Smart Attendance for absence recalculation.`,
            });
          }}
        />
      )}

      {/* Certificate Viewer Modal */}
      {previewCertExcuse && (
        <ExcuseCertificatePreviewModal
          excuseId={previewCertExcuse.id}
          fileName={previewCertExcuse.certificateFileName}
          mimeType={previewCertExcuse.certificateMimeType}
          sizeBytes={previewCertExcuse.certificateSizeBytes}
          sha256Digest={previewCertExcuse.certificateSha256}
          onClose={() => setPreviewCertExcuse(null)}
        />
      )}

      {/* Standalone Camera QR Scanner Overlay (when not hosted by StudentPortalDashboard) */}
      {!onOpenScannerOverlay && (
        <StudentQrScannerOverlay
          isOpen={scannerOverlayOpen}
          studentId={studentId}
          openSessions={overview.openSessions}
          onClose={() => setScannerOverlayOpen(false)}
          onCheckedIn={handleOverlayCheckedIn}
        />
      )}
    </div>
  );
};
