import React from 'react';
import { AlertTriangle, Building2, CalendarClock, CheckCircle2, Clock, Users } from 'lucide-react';
import { ScheduleConflictPreviewResponse, ScheduledSessionEventType } from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';

interface ScheduleConflictSidePanelProps {
  preview: ScheduleConflictPreviewResponse | null;
  loading?: boolean;
  eventDate: string;
  startTime: string;
  endTime: string;
  isAr: boolean;
  onApplySuggestedSlot?: (slot: { startTime: string; endTime: string }) => void;
}

const ROLE_LABELS: Record<string, { ar: string; en: string }> = {
  CHAIR: { ar: 'رئيس اللجنة', en: 'Committee Chair' },
  EXTERNAL_EXAMINER: { ar: 'ممتحن خارجي', en: 'External Examiner' },
  INTERNAL_EXAMINER: { ar: 'ممتحن داخلي', en: 'Internal Examiner' },
  SUPERVISOR: { ar: 'المشرف العلمي', en: 'Supervisor' },
  PRIMARY_SUPERVISOR: { ar: 'المشرف الرئيسي', en: 'Primary Supervisor' },
  CO_SUPERVISOR: { ar: 'المشرف المساعد', en: 'Co-Supervisor' },
  LEAD_FACULTY: { ar: 'رئيس الجلسة / المراقب', en: 'Presiding Faculty' },
};

const EVENT_TYPE_SHORT: Record<ScheduledSessionEventType, { ar: string; en: string }> = {
  THESIS_VIVA: { ar: 'مناقشة رسالة', en: 'Thesis Viva' },
  COMPREHENSIVE_EXAM: { ar: 'امتحان شامل', en: 'Comprehensive' },
  COURSE_EXAM: { ar: 'امتحان مقرر', en: 'Course Exam' },
};

function getRoleText(role: string, isAr: boolean): string {
  const meta = ROLE_LABELS[role];
  if (!meta) return role;
  return isAr ? meta.ar : meta.en;
}

export const ScheduleConflictSidePanel: React.FC<ScheduleConflictSidePanelProps> = ({
  preview,
  loading = false,
  eventDate,
  startTime,
  endTime,
  isAr,
  onApplySuggestedSlot,
}) => {
  const hasConflict = Boolean(preview?.hasConflict);
  const roomOccupied = Boolean(preview?.roomOccupied);
  const hasCommitteeConflict = Boolean(preview?.hasCommitteeConflict);
  const hasStudentConflict = Boolean(preview?.hasStudentConflict);
  const roomInactive = Boolean(preview?.selectedRoom && !preview.selectedRoom.isActive);

  return (
    <aside
      aria-live="polite"
      className="rounded-lg border border-slate-200 bg-white overflow-hidden flex flex-col"
    >
      {/* Panel Header */}
      <div className="border-b border-slate-200 bg-slate-50 px-3.5 py-2.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <CalendarClock className="w-4 h-4 text-emerald-800 shrink-0" aria-hidden="true" />
          <span className="text-xs font-bold text-slate-900 truncate">
            {isAr
              ? 'فحص التعارضات وجداول اللجنة والقاعة'
              : 'Live Conflict Check & Member Schedules'}
          </span>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-slate-600 shrink-0">
          {eventDate} · {startTime}–{endTime}
        </span>
      </div>

      <div className="p-3.5 space-y-3.5 text-xs">
        {/* Immediate Visual Conflict Status Alert */}
        {loading && !preview ? (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-slate-600">
            {isAr ? 'جاري فحص تفرغ القاعة وأعضاء اللجنة...' : 'Checking room and committee availability...'}
          </div>
        ) : roomInactive ? (
          <div
            role="alert"
            className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2.5 text-amber-950 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <div className="font-bold">
                {isAr ? 'القاعة المختارة غير مفعلة حالياً' : 'Selected Room Is Inactive'}
              </div>
              <div className="text-[11px] mt-0.5">
                {isAr
                  ? 'يرجى اختيار قاعة مفعلة أو تفعيلها من وحدة إدارة القاعات قبل تأكيد الحجز.'
                  : 'Select an active room or reactivate this hall in Room Management before booking.'}
              </div>
            </div>
          </div>
        ) : hasConflict && preview ? (
          <div
            role="alert"
            className="rounded-md border border-red-300 bg-red-50 px-3 py-2.5 text-red-950 space-y-2"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="space-y-0.5">
                <div className="font-bold text-red-900">
                  {roomOccupied && hasCommitteeConflict
                    ? isAr
                      ? 'تنبيه فوري: القاعة مشغولة ويوجد تعارض في جدول اللجنة'
                      : 'Immediate Conflict: Room Occupied & Committee Member Busy'
                    : roomOccupied
                      ? isAr
                        ? 'تنبيه فوري: القاعة المختارة مشغولة في هذا الموعد'
                        : 'Immediate Conflict: Selected Room Is Occupied'
                      : hasCommitteeConflict
                        ? isAr
                          ? 'تنبيه فوري: الموعد يتعارض مع جدول عضو في اللجنة'
                          : 'Immediate Conflict: Committee Member Schedule Overlap'
                        : hasStudentConflict
                          ? isAr
                            ? 'تنبيه فوري: تعارض في جدول الطالب الباحث'
                            : 'Immediate Conflict: Candidate Student Schedule Overlap'
                          : isAr
                            ? 'تنبيه فوري: تم رصد تعارض زمني'
                            : 'Immediate Schedule Conflict Detected'}
                </div>
                <p className="text-[11px] text-red-800">
                  {isAr
                    ? `تم رصد ${formatNumberEn(preview.conflicts.length)} تعارض في الفترة المختارة (${startTime}–${endTime}). يرجى تغيير القاعة أو التوقيت.`
                    : `${formatNumberEn(preview.conflicts.length)} overlap(s) detected for ${startTime}–${endTime}. Select another hall or free time window.`}
                </p>
              </div>
            </div>

            <div className="space-y-1 border-t border-red-200 pt-2">
              {preview.conflicts.map((c, idx) => (
                <div
                  key={`${c.conflictingScheduleId}-${c.conflictType}-${idx}`}
                  className="rounded border border-red-200 bg-white/90 px-2.5 py-1.5 text-[11px] text-red-950"
                >
                  <div className="font-semibold">
                    {c.conflictType === 'ROOM'
                      ? isAr
                        ? `القاعة مشغولة (${c.roomCode || c.roomNameAr})`
                        : `Room Occupied (${c.roomCode || c.roomNameEn})`
                      : c.conflictType === 'STUDENT'
                        ? isAr
                          ? 'تعارض جدول الطالب'
                          : 'Student Conflict'
                        : isAr
                          ? `تعارض عضو: ${c.conflictingMemberNameAr || 'هيئة التدريس'}${
                              c.conflictingMemberRole
                                ? ` (${getRoleText(c.conflictingMemberRole, true)})`
                                : ''
                            }`
                          : `Member Conflict: ${c.conflictingMemberNameEn || 'Faculty'}${
                              c.conflictingMemberRole
                                ? ` (${getRoleText(c.conflictingMemberRole, false)})`
                                : ''
                            }`}
                  </div>
                  <div className="text-slate-700 mt-0.5 flex flex-wrap items-center justify-between gap-2">
                    <span className="truncate">{isAr ? c.conflictingTitleAr : c.conflictingTitleEn}</span>
                    <span className="font-mono tabular-nums font-semibold text-red-800 shrink-0">
                      {c.startTime}–{c.endTime}
                    </span>
                  </div>
                </div>
              ))}
            </div>

            {preview.suggestedFreeSlots.length > 0 && onApplySuggestedSlot && (
              <div className="border-t border-red-200 pt-2 space-y-1.5">
                <div className="text-[11px] font-semibold text-red-900">
                  {isAr
                    ? 'فترات متاحة مقترحة في نفس اليوم (اضغط للتطبيق):'
                    : 'Suggested conflict-free slots on this date (click to apply):'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {preview.suggestedFreeSlots.map((slot) => (
                    <button
                      key={`${slot.startTime}-${slot.endTime}`}
                      type="button"
                      onClick={() => onApplySuggestedSlot(slot)}
                      className="rounded border border-emerald-700 bg-white px-2.5 py-1 text-[11px] font-mono tabular-nums font-semibold text-emerald-900 hover:bg-emerald-50"
                    >
                      {slot.startTime}–{slot.endTime}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ) : preview ? (
          <div
            role="status"
            className="rounded-md border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-emerald-900 flex items-center gap-2"
          >
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" aria-hidden="true" />
            <span className="font-medium">
              {isAr
                ? 'الموعد متاح: القاعة وجميع أعضاء اللجنة المحددين متفرغون في هذا الوقت.'
                : 'Slot clear: Selected room and committee members are available.'}
            </span>
          </div>
        ) : null}

        {/* Busy Committee Member Schedules Side-by-Side Section */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
            <h5 className="font-bold text-slate-900 flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-emerald-800" aria-hidden="true" />
              <span>
                {isAr
                  ? 'جدول أعضاء اللجنة والمشرفين في هذا اليوم'
                  : 'Committee & Faculty Day Schedule'}
              </span>
            </h5>
            {preview && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500">
                {formatNumberEn(preview.memberSchedules.length)}{' '}
                {isAr ? 'أعضاء' : 'member(s)'}
              </span>
            )}
          </div>

          {!preview || preview.memberSchedules.length === 0 ? (
            <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2.5 text-[11px] text-slate-500">
              {isAr
                ? 'اختر الطالب / الرسالة أو رئيس الجلسة لعرض جدول أعضاء اللجنة المرتبطين في نفس التاريخ.'
                : 'Select a student/thesis or presiding faculty member to inspect their commitments on this date.'}
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pe-0.5">
              {preview.memberSchedules.map((member) => (
                <div
                  key={member.memberKey}
                  className={`rounded-md border p-2.5 space-y-1.5 ${
                    member.hasConflict
                      ? 'border-red-300 bg-red-50/50'
                      : member.busySlots.length > 0
                        ? 'border-amber-200 bg-amber-50/40'
                        : 'border-slate-200 bg-slate-50/40'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">
                        {isAr ? member.memberNameAr : member.memberNameEn}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {getRoleText(member.roleLabel, isAr)}
                      </div>
                    </div>
                    <span
                      className={`text-[11px] font-semibold whitespace-nowrap shrink-0 ${
                        member.hasConflict
                          ? 'text-red-700'
                          : member.busySlots.length > 0
                            ? 'text-amber-800'
                            : 'text-emerald-800'
                      }`}
                    >
                      {member.hasConflict
                        ? isAr
                          ? 'مزدحم / تعارض'
                          : 'Busy / Overlap'
                        : member.busySlots.length > 0
                          ? isAr
                            ? `${formatNumberEn(member.busySlots.length)} ارتباط`
                            : `${formatNumberEn(member.busySlots.length)} busy`
                          : isAr
                            ? 'متفرغ'
                            : 'Free'}
                    </span>
                  </div>

                  {member.busySlots.length > 0 && (
                    <div className="space-y-1 pt-1 border-t border-slate-200/80">
                      {member.busySlots.map((slot) => (
                        <div
                          key={`${member.memberKey}-${slot.scheduleId}-${slot.startTime}`}
                          className={`rounded border px-2 py-1 text-[11px] ${
                            slot.isOverlapping
                              ? 'border-red-300 bg-white text-red-950'
                              : 'border-slate-200 bg-white text-slate-800'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono tabular-nums font-semibold inline-flex items-center gap-1">
                              <Clock className="w-3 h-3 shrink-0 text-slate-500" aria-hidden="true" />
                              {slot.startTime}–{slot.endTime}
                            </span>
                            <span className="font-mono text-[10px] text-slate-600">
                              {slot.roomCode || (isAr ? slot.roomNameAr : slot.roomNameEn)}
                            </span>
                          </div>
                          <div className="mt-0.5 text-slate-700 truncate">
                            {isAr ? slot.titleAr : slot.titleEn}
                          </div>
                          <div className="mt-0.5 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                            <span>{getRoleText(slot.roleInSession, isAr)}</span>
                            {slot.isOverlapping && (
                              <span className="font-semibold text-red-700">
                                {isAr ? 'يتقاطع مع الموعد' : 'Overlaps slot'}
                              </span>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Selected Room Day Occupancy Schedule */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2 border-b border-slate-200 pb-1.5">
            <h5 className="font-bold text-slate-900 flex items-center gap-1.5 truncate">
              <Building2 className="w-3.5 h-3.5 text-emerald-800 shrink-0" aria-hidden="true" />
              <span className="truncate">
                {preview?.selectedRoom
                  ? isAr
                    ? `حجوزات القاعة: ${preview.selectedRoom.code}`
                    : `Room Schedule: ${preview.selectedRoom.code}`
                  : isAr
                    ? 'جدول القاعة المختارة'
                    : 'Selected Room Schedule'}
              </span>
            </h5>
            {preview && (
              <span className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                {formatNumberEn(preview.roomDaySchedules.length)}{' '}
                {isAr ? 'جلسات' : 'booked'}
              </span>
            )}
          </div>

          {!preview || preview.roomDaySchedules.length === 0 ? (
            <div className="rounded border border-slate-200 bg-slate-50/60 px-3 py-2 text-[11px] text-slate-500">
              {isAr
                ? 'القاعة شاغرة طوال هذا اليوم.'
                : 'This hall has no other confirmed bookings on this date.'}
            </div>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto pe-0.5">
              {preview.roomDaySchedules.map((slot) => (
                <div
                  key={`${slot.scheduleId}-${slot.startTime}`}
                  className={`rounded border px-2.5 py-1.5 text-[11px] ${
                    slot.isOverlapping
                      ? 'border-red-300 bg-red-50 text-red-950'
                      : 'border-slate-200 bg-slate-50/70 text-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums font-semibold">
                      {slot.startTime}–{slot.endTime}
                    </span>
                    <span className={slot.isOverlapping ? 'font-semibold text-red-700' : 'text-slate-500'}>
                      {slot.isOverlapping
                        ? isAr
                          ? 'مشغولة (تعارض)'
                          : 'Occupied (Overlap)'
                        : isAr
                          ? EVENT_TYPE_SHORT[slot.eventType]?.ar
                          : EVENT_TYPE_SHORT[slot.eventType]?.en}
                    </span>
                  </div>
                  <div className="mt-0.5 font-medium truncate">
                    {isAr ? slot.titleAr : slot.titleEn}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
