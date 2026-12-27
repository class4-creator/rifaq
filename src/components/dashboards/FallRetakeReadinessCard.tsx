import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, PauseCircle, RefreshCw, UserCheck } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { formatNumberEn } from '../../utils/numbers';

interface PendingRetakeItem {
  courseId: string;
  code: string;
  titleAr: string;
  titleEn: string;
  credits: number;
  failedTermCode: string;
  lastScore: number | null;
  gradeLabelAr: string;
  reEnrolledInTarget: boolean;
}

interface RetakeReadinessItem {
  studentId: string;
  registrationNo: string;
  fullNameAr: string;
  fullNameEn: string;
  programNameAr: string;
  programNameEn: string;
  departmentNameAr: string;
  currentState: string;
  financialHold: boolean;
  balanceDue: number;
  targetTermEnrolledCount: number;
  targetTermCredits: number;
  pendingRetakes: PendingRetakeItem[];
  needsEnrollment: boolean;
  needsRetake: boolean;
  needsResumption?: boolean;
  priorityAction?: 'RESUME' | 'RETAKE' | 'ENROLL' | 'READY';
}

interface RetakeReadinessResponse {
  targetTermCode: string;
  autoHoldEnabled?: boolean;
  summary: {
    totalStudents: number;
    notEnrolledCount: number;
    enrolledCount: number;
    resumptionCount?: number;
    retakeStudentsCount: number;
    actionQueueCount?: number;
    totalPendingRetakes: number;
    financialHoldCount: number;
  };
  items: RetakeReadinessItem[];
}

interface FallRetakeReadinessCardProps {
  onSelectStudentProfile?: (studentId: string) => void;
  refreshKey?: number;
}

type QueueFilter = 'ACTION' | 'RESUME' | 'RETAKE' | 'UNENROLLED' | 'ALL';

export const FallRetakeReadinessCard: React.FC<FallRetakeReadinessCardProps> = ({
  onSelectStudentProfile,
  refreshKey = 0,
}) => {
  const { locale, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [data, setData] = useState<RetakeReadinessResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<QueueFilter>('ACTION');

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiFetch<RetakeReadinessResponse>('/api/v1/grad-studies/enrollments/retake-readiness').then(
      (res) => {
        if (!active) return;
        if (res.ok) setData(res.data);
        setLoading(false);
      }
    );
    return () => {
      active = false;
    };
  }, [apiFetch, refreshKey]);

  const resumptionCount = useMemo(
    () =>
      data?.summary.resumptionCount ??
      (data?.items ?? []).filter((i) => i.needsResumption || i.currentState === 'INTERRUPTED').length,
    [data]
  );

  const actionQueueCount = useMemo(
    () =>
      data?.summary.actionQueueCount ??
      (data?.items ?? []).filter(
        (i) =>
          (i.priorityAction && i.priorityAction !== 'READY') ||
          i.needsResumption ||
          i.currentState === 'INTERRUPTED' ||
          i.needsRetake ||
          i.needsEnrollment
      ).length,
    [data]
  );

  const filteredItems = useMemo(() => {
    const list = data?.items ?? [];
    if (filter === 'RESUME') {
      return list.filter((i) => i.needsResumption || i.currentState === 'INTERRUPTED');
    }
    if (filter === 'RETAKE') return list.filter((i) => i.needsRetake);
    if (filter === 'UNENROLLED') return list.filter((i) => i.needsEnrollment);
    if (filter === 'ACTION') {
      return list
        .filter(
          (i) =>
            i.needsResumption ||
            i.currentState === 'INTERRUPTED' ||
            i.needsRetake ||
            i.needsEnrollment
        )
        .sort((a, b) => {
          const rank = (it: RetakeReadinessItem) =>
            it.needsResumption || it.currentState === 'INTERRUPTED'
              ? 0
              : it.needsRetake
                ? 1
                : it.needsEnrollment
                  ? 2
                  : 3;
          return rank(a) - rank(b);
        });
    }
    return list;
  }, [data?.items, filter]);

  if (loading && !data) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-4 text-xs text-slate-500">
        {isAr
          ? 'جاري تجهيز قائمة إجراءات خريف 2026...'
          : 'Loading Fall 2026 action queue...'}
      </div>
    );
  }

  if (!data || data.items.length === 0) {
    return null;
  }

  return (
    <div className="no-print rounded-lg border border-slate-200 bg-white overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
        <div>
          <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
            <UserCheck className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
            <span>
              {isAr
                ? `قائمة إجراءات ${data.targetTermCode} (استئناف القيد والإعادة)`
                : `${data.targetTermCode} Action Queue (Resumption & Retakes)`}
            </span>
          </h3>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {isAr
              ? `${formatNumberEn(resumptionCount)} استئناف قيد (منقطع) · ${formatNumberEn(data.summary.retakeStudentsCount)} إعادة مقررات · ${formatNumberEn(data.summary.notEnrolledCount)} غير مسجل بعد`
              : `${formatNumberEn(resumptionCount)} interrupted (resumption) · ${formatNumberEn(data.summary.retakeStudentsCount)} need retakes · ${formatNumberEn(data.summary.notEnrolledCount)} not yet enrolled`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-0.5 rounded-lg bg-slate-100 p-1">
          {(
            [
              {
                id: 'ACTION',
                ar: `المطلوب (${actionQueueCount})`,
                en: `Action Queue (${actionQueueCount})`,
              },
              {
                id: 'RESUME',
                ar: `استئناف قيد (${resumptionCount})`,
                en: `Resumption (${resumptionCount})`,
              },
              {
                id: 'RETAKE',
                ar: `إعادة مقررات (${data.summary.retakeStudentsCount})`,
                en: `Retakes (${data.summary.retakeStudentsCount})`,
              },
              {
                id: 'UNENROLLED',
                ar: `غير مسجل (${data.summary.notEnrolledCount})`,
                en: `Not Enrolled (${data.summary.notEnrolledCount})`,
              },
              {
                id: 'ALL',
                ar: `الكل (${data.summary.totalStudents})`,
                en: `All (${data.summary.totalStudents})`,
              },
            ] as const
          ).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilter(f.id)}
              className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                filter === f.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {isAr ? f.ar : f.en}
            </button>
          ))}
        </div>
      </div>

      {data.autoHoldEnabled === false && (
        <div className="flex items-start gap-2 border-b border-slate-200 bg-slate-50/50 px-4 py-2 text-[11px] text-slate-600">
          <Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            {isAr
              ? 'الحجز المالي التلقائي متوقف حالياً ولن يُفعّل على المستحقات غير المسددة لحين إدخال إيصالات السداد الفعلية من المالية.'
              : 'Automatic financial hold is paused for unpaid balances until real treasury payment receipts are entered.'}
          </span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50 text-slate-700 font-medium">
              <th className="py-2 px-4 text-start">{isAr ? 'الطالب' : 'Student'}</th>
              <th className="py-2 px-4 text-center">{isAr ? 'الإجراء المطلوب' : 'Priority Action'}</th>
              <th className="py-2 px-4 text-center">{isAr ? 'الوضع المالي' : 'Finance'}</th>
              <th className="py-2 px-4 text-start">
                {isAr ? 'المقررات المطلوب إعادتها' : 'Pending Retakes'}
              </th>
              <th className="py-2 px-4 text-end">{isAr ? 'تنفيذ' : 'Action'}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {filteredItems.length === 0 ? (
              <tr>
                <td colSpan={5} className="py-6 text-center text-xs text-slate-500">
                  {isAr ? 'لا توجد حالات مطابقة لهذا الفلتر.' : 'No students match this filter.'}
                </td>
              </tr>
            ) : (
              filteredItems.map((item) => {
                const isInterrupted =
                  item.needsResumption || item.currentState === 'INTERRUPTED';
                return (
                  <tr key={item.studentId} className="hover:bg-slate-50/70">
                    <td className="py-2 px-4">
                      <div className="font-medium text-slate-900">
                        {isAr ? item.fullNameAr : item.fullNameEn}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {item.registrationNo}
                        <span className="mx-1 text-slate-300">·</span>
                        <span className="font-sans">{item.departmentNameAr}</span>
                      </div>
                    </td>
                    <td className="py-2 px-4 text-center whitespace-nowrap">
                      {isInterrupted ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-rose-800 font-medium">
                          <PauseCircle className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'استئناف قيد (منقطع)' : 'Resumption'}</span>
                        </span>
                      ) : item.needsRetake ? (
                        <span className="inline-flex items-center gap-1 text-[11px] text-amber-800 font-medium">
                          <RefreshCw className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <span>{isAr ? 'خطة إعادة' : 'Retake Plan'}</span>
                        </span>
                      ) : item.needsEnrollment ? (
                        <span className="inline-flex items-center gap-1 text-amber-800 font-medium">
                          <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>{isAr ? 'غير مسجل' : 'Not Enrolled'}</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-emerald-800 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                          <span>
                            {isAr
                              ? `${item.targetTermEnrolledCount} مقرر (${item.targetTermCredits} و)`
                              : `${item.targetTermEnrolledCount} (${item.targetTermCredits} cr)`}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4 text-center whitespace-nowrap font-mono tabular-nums">
                      {item.financialHold ? (
                        <span className="text-red-700 font-semibold">
                          {isAr ? 'حجز مالي' : 'Hold'}
                        </span>
                      ) : item.balanceDue > 0 ? (
                        <span className="text-amber-800 font-medium">
                          {formatNumberEn(item.balanceDue, {
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 2,
                          })}{' '}
                          LYD
                        </span>
                      ) : (
                        <span className="text-emerald-800 font-medium">
                          {isAr ? 'خالص' : 'Clear'}
                        </span>
                      )}
                    </td>
                    <td className="py-2 px-4">
                      {item.pendingRetakes.length === 0 ? (
                        <span className="text-slate-400">—</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
                          {item.pendingRetakes.map((rt, idx) => (
                            <React.Fragment key={rt.courseId}>
                              {idx > 0 && (
                                <span aria-hidden="true" className="text-slate-300">
                                  ·
                                </span>
                              )}
                              <span
                                className={`inline-flex items-center gap-1 font-medium whitespace-nowrap ${
                                  rt.reEnrolledInTarget ? 'text-emerald-800' : 'text-red-700'
                                }`}
                              >
                                <span className="font-mono font-semibold">{rt.code}</span>
                                <span className="font-mono tabular-nums text-slate-500">
                                  ({rt.lastScore !== null ? `${rt.lastScore}%` : 'F'})
                                </span>
                              </span>
                            </React.Fragment>
                          ))}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-4 text-end whitespace-nowrap">
                      {onSelectStudentProfile && (
                        <button
                          type="button"
                          onClick={() => onSelectStudentProfile(item.studentId)}
                          className="rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-50"
                        >
                          {isInterrupted
                            ? isAr
                              ? 'استئناف القيد'
                              : 'Resume File'
                            : item.needsRetake
                              ? isAr
                                ? 'خطة الإعادة'
                                : 'Retake File'
                              : isAr
                                ? 'فتح الملف'
                                : 'Open Profile'}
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
  );
};
