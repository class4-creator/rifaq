import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  CalendarClock,
  CheckCircle2,
  DoorOpen,
  Plus,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  SCHEDULE_EVENT_TYPE_LABELS,
  SCHEDULE_STATUS_LABELS,
} from '../../i18n/translations';
import {
  DegreeTrack,
  ExamDefenseScheduleItem,
  ExamDefenseWorkspaceResponse,
  RoleCode,
  ScheduleConflictPreviewResponse,
  ScheduledSessionEventType,
  ScheduledSessionStatus,
  StudentRecord,
} from '../../types/sis';
import { formatNumberEn } from '../../utils/numbers';
import { canPerformAction } from '../../utils/rbac';
import { PermissionGate } from '../auth/PermissionGate';
import { SearchableOption, SearchableSelect } from '../ui/SearchableSelect';
import { CampusRoomsDirectory } from './CampusRoomsDirectory';
import { ScheduleConflictSidePanel } from './ScheduleConflictSidePanel';

interface CourseListItem {
  id: string;
  code: string;
  titleAr: string;
  titleEn: string;
}

interface FacultyListItem {
  id: string;
  fullNameAr: string;
  fullNameEn: string;
  academicRankAr: string;
  academicRankEn: string;
}

interface ExamDefenseRoomSchedulerProps {
  onDataChanged?: () => void;
}

export const ExamDefenseRoomScheduler: React.FC<ExamDefenseRoomSchedulerProps> = ({
  onDataChanged,
}) => {
  const { locale, actor, publicData, apiFetch } = useAuth();
  const isAr = locale === 'ar-LY';

  const [workspace, setWorkspace] = useState<ExamDefenseWorkspaceResponse | null>(null);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [courses, setCourses] = useState<CourseListItem[]>([]);
  const [faculty, setFaculty] = useState<FacultyListItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [schedulerView, setSchedulerView] = useState<'schedules' | 'rooms'>('schedules');

  // Filters
  const [eventTypeFilter, setEventTypeFilter] = useState<'ALL' | ScheduledSessionEventType>('ALL');
  const [roomFilter, setRoomFilter] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | ScheduledSessionStatus>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Create Booking Form
  const [bookingFormOpen, setBookingFormOpen] = useState(false);

  const defaultDate = useMemo(() => {
    const d = new Date(Date.now() + 7 * 86400000);
    return d.toISOString().slice(0, 10);
  }, []);

  const [eventType, setEventType] = useState<ScheduledSessionEventType>('COMPREHENSIVE_EXAM');
  const [roomId, setRoomId] = useState<string>('');
  const [studentId, setStudentId] = useState<string>('');
  const [courseId, setCourseId] = useState<string>('');
  const [leadFacultyUserId, setLeadFacultyUserId] = useState<string>('');
  const [titleAr, setTitleAr] = useState('');
  const [titleEn, setTitleEn] = useState('');
  const [eventDate, setEventDate] = useState(defaultDate);
  const [startTime, setStartTime] = useState('10:00');
  const [endTime, setEndTime] = useState('12:00');
  const [expectedAttendees, setExpectedAttendees] = useState<number>(20);
  const [termCode, setTermCode] = useState<string>(publicData?.activeTerm?.labelAr || 'خريف 2026');
  const [decreeRef, setDecreeRef] = useState('DEC-501-SCHED-2026');
  const [notes, setNotes] = useState('');
  const [livePreview, setLivePreview] = useState<ScheduleConflictPreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  // Reschedule inline state
  const [rescheduleTarget, setRescheduleTarget] = useState<ExamDefenseScheduleItem | null>(null);
  const [reschedRoomId, setReschedRoomId] = useState('');
  const [reschedDate, setReschedDate] = useState('');
  const [reschedStart, setReschedStart] = useState('');
  const [reschedEnd, setReschedEnd] = useState('');
  const [reschedPreview, setReschedPreview] = useState<ScheduleConflictPreviewResponse | null>(null);

  const canManageRooms = useMemo(
    () =>
      canPerformAction(
        actor,
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.GRAD_REGISTRAR,
        ],
        'EXAM_DEFENSE_SCHEDULE_MANAGE'
      ),
    [actor]
  );

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    const [schedRes, stuRes, crsRes, facRes] = await Promise.all([
      apiFetch<ExamDefenseWorkspaceResponse>('/api/v1/grad-studies/exam-schedules'),
      apiFetch<{ students: StudentRecord[] }>('/api/v1/grad-studies/students'),
      apiFetch<{ courses: CourseListItem[] }>('/api/v1/grad-studies/courses'),
      apiFetch<{ supervisors: FacultyListItem[] }>('/api/v1/grad-studies/supervisors'),
    ]);
    setLoading(false);

    if (schedRes.ok) {
      setWorkspace(schedRes.data);
      if (!roomId && schedRes.data.rooms.length > 0) {
        const firstActive = schedRes.data.rooms.find((r) => r.isActive) || schedRes.data.rooms[0];
        setRoomId(firstActive.id);
      }
    }
    if (stuRes.ok) setStudents(stuRes.data.students);
    if (crsRes.ok) setCourses(crsRes.data.courses);
    if (facRes.ok) setFaculty(facRes.data.supervisors);
  }, [apiFetch, roomId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  // Real-time Conflict & Busy Member Schedule Preview for New Booking
  useEffect(() => {
    if (!bookingFormOpen || !roomId || !eventDate || !startTime || !endTime) {
      setLivePreview(null);
      return;
    }
    let active = true;
    setPreviewLoading(true);
    const params = new URLSearchParams({
      roomId,
      eventDate,
      startTime,
      endTime,
    });
    if (studentId) params.set('studentId', studentId);
    if (leadFacultyUserId) params.set('leadFacultyUserId', leadFacultyUserId);

    apiFetch<ScheduleConflictPreviewResponse>(
      `/api/v1/grad-studies/exam-schedules/conflicts?${params.toString()}`
    ).then((res) => {
      if (active) {
        setPreviewLoading(false);
        if (res.ok) setLivePreview(res.data);
      }
    });

    return () => {
      active = false;
    };
  }, [apiFetch, bookingFormOpen, endTime, eventDate, leadFacultyUserId, roomId, startTime, studentId]);

  // Real-time Conflict & Busy Member Schedule Preview for Rescheduling
  useEffect(() => {
    if (!rescheduleTarget || !reschedRoomId || !reschedDate || !reschedStart || !reschedEnd) {
      setReschedPreview(null);
      return;
    }
    let active = true;
    const params = new URLSearchParams({
      roomId: reschedRoomId,
      eventDate: reschedDate,
      startTime: reschedStart,
      endTime: reschedEnd,
      excludeScheduleId: rescheduleTarget.id,
    });
    if (rescheduleTarget.studentId) params.set('studentId', rescheduleTarget.studentId);
    if (rescheduleTarget.thesisId) params.set('thesisId', rescheduleTarget.thesisId);
    if (rescheduleTarget.leadFacultyUserId) {
      params.set('leadFacultyUserId', rescheduleTarget.leadFacultyUserId);
    }

    apiFetch<ScheduleConflictPreviewResponse>(
      `/api/v1/grad-studies/exam-schedules/conflicts?${params.toString()}`
    ).then((res) => {
      if (active && res.ok) {
        setReschedPreview(res.data);
      }
    });

    return () => {
      active = false;
    };
  }, [apiFetch, reschedDate, reschedEnd, reschedRoomId, reschedStart, rescheduleTarget]);

  const roomOptions: SearchableOption[] = useMemo(
    () =>
      (workspace?.rooms || [])
        .filter((r) => r.isActive)
        .map((r) => ({
          value: r.id,
          code: r.code,
          label: isAr ? r.nameAr : r.nameEn,
          sublabel: `${isAr ? r.buildingAr : r.buildingEn} · ${formatNumberEn(r.capacity)} ${
            isAr ? 'مقعد' : 'seats'
          }${r.isVirtual ? (isAr ? ' · افتراضي' : ' · Virtual') : ''}`,
        })),
    [isAr, workspace?.rooms]
  );

  const studentOptions: SearchableOption[] = useMemo(() => {
    const base =
      eventType === 'COMPREHENSIVE_EXAM'
        ? students.filter((s) => s.degreeTrack === DegreeTrack.DOCTORATE)
        : students;
    return [
      { value: '', label: isAr ? '-- اختياري / اختر الطالب --' : '-- Optional / Select Student --' },
      ...base.map((s) => ({
        value: s.id,
        code: s.registrationNo,
        label: isAr ? s.fullNameAr : s.fullNameEn,
        sublabel: isAr ? s.programNameAr : s.programNameEn,
      })),
    ];
  }, [eventType, isAr, students]);

  const courseOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? '-- اختر المقرر --' : '-- Select Course --' },
      ...courses.map((c) => ({
        value: c.id,
        code: c.code,
        label: isAr ? c.titleAr : c.titleEn,
      })),
    ],
    [courses, isAr]
  );

  const facultyOptions: SearchableOption[] = useMemo(
    () => [
      { value: '', label: isAr ? '-- بدون تحديد --' : '-- Optional --' },
      ...faculty.map((f) => ({
        value: f.id,
        label: isAr ? f.fullNameAr : f.fullNameEn,
        sublabel: isAr ? f.academicRankAr : f.academicRankEn,
      })),
    ],
    [faculty, isAr]
  );

  const handleStudentSelect = (val: string) => {
    setStudentId(val);
    const stu = students.find((s) => s.id === val);
    if (!stu) return;
    if (eventType === 'THESIS_VIVA') {
      setTitleAr(`مناقشة رسالة علمية: ${stu.fullNameAr}`);
      setTitleEn(`Thesis Viva Defense: ${stu.fullNameEn}`);
    } else if (eventType === 'COMPREHENSIVE_EXAM') {
      setTitleAr(`الامتحان الشامل للدكتوراه: ${stu.fullNameAr}`);
      setTitleEn(`Ph.D. Comprehensive Exam: ${stu.fullNameEn}`);
    }
  };

  const handleCourseSelect = (val: string) => {
    setCourseId(val);
    const crs = courses.find((c) => c.id === val);
    if (!crs) return;
    setTitleAr(`امتحان مقرر ${crs.code}: ${crs.titleAr}`);
    setTitleEn(`${crs.code} Course Exam: ${crs.titleEn}`);
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<{
      schedule: ExamDefenseScheduleItem;
      workspace: ExamDefenseWorkspaceResponse;
    }>('/api/v1/grad-studies/exam-schedules', {
      method: 'POST',
      body: JSON.stringify({
        eventType,
        termCode,
        titleAr,
        titleEn: titleEn.trim() || undefined,
        roomId,
        studentId: studentId || null,
        courseId: eventType === 'COURSE_EXAM' ? courseId || null : null,
        leadFacultyUserId: leadFacultyUserId || null,
        eventDate,
        startTime,
        endTime,
        expectedAttendees,
        decreeRef,
        notes: notes.trim() || undefined,
      }),
    });
    setBusy(false);

    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر اعتماد حجز القاعة.' : 'Failed to schedule room.'),
      });
      return;
    }

    setWorkspace(res.data.workspace);
    setBookingFormOpen(false);
    setTitleAr('');
    setTitleEn('');
    setNotes('');
    setStudentId('');
    setCourseId('');
    setFeedback({
      type: 'ok',
      text: isAr
        ? 'تم حجز القاعة واعتماد الموعد مع خلو الجدول من التعارضات.'
        : 'Room booking confirmed with zero schedule conflicts.',
    });
    onDataChanged?.();
  };

  const handleUpdateStatus = async (scheduleId: string, status: ScheduledSessionStatus) => {
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<ExamDefenseWorkspaceResponse>(
      `/api/v1/grad-studies/exam-schedules/${scheduleId}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      }
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر تحديث حالة الجلسة.' : 'Failed to update schedule.'),
      });
      return;
    }
    setWorkspace(res.data);
    setFeedback({
      type: 'ok',
      text:
        status === 'CANCELLED'
          ? isAr
            ? 'تم إلغاء الحجز وتحرير القاعة.'
            : 'Booking cancelled and room slot released.'
          : isAr
            ? 'تم تحديث حالة الجلسة إلى مكتملة.'
            : 'Session marked as completed.',
    });
    onDataChanged?.();
  };

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleTarget) return;
    setFeedback(null);
    setBusy(true);
    const res = await apiFetch<ExamDefenseWorkspaceResponse>(
      `/api/v1/grad-studies/exam-schedules/${rescheduleTarget.id}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          roomId: reschedRoomId,
          eventDate: reschedDate,
          startTime: reschedStart,
          endTime: reschedEnd,
        }),
      }
    );
    setBusy(false);
    if (!res.ok) {
      setFeedback({
        type: 'err',
        text: res.errorMessage || (isAr ? 'تعذر إعادة الجدولة بسبب تعارض.' : 'Reschedule failed.'),
      });
      return;
    }
    setWorkspace(res.data);
    setRescheduleTarget(null);
    setFeedback({
      type: 'ok',
      text: isAr ? 'تم تحديث موعد وقاعة الجلسة بنجاح.' : 'Session rescheduled cleanly.',
    });
    onDataChanged?.();
  };

  const filteredSchedules = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return (workspace?.schedules || []).filter((s) => {
      if (eventTypeFilter !== 'ALL' && s.eventType !== eventTypeFilter) return false;
      if (roomFilter && s.roomId !== roomFilter) return false;
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = [
        s.titleAr,
        s.titleEn,
        s.roomCode,
        s.roomNameAr,
        s.roomNameEn,
        s.studentRegNo || '',
        s.studentNameAr || '',
        s.studentNameEn || '',
        s.courseCode || '',
        s.decreeRef || '',
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [eventTypeFilter, roomFilter, searchQuery, statusFilter, workspace?.schedules]);

  const summary = workspace?.summary;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h3 className="text-lg font-semibold text-slate-900 flex items-center gap-2">
            <DoorOpen className="w-5 h-5 text-emerald-800" aria-hidden="true" />
            <span>
              {isAr
                ? 'إدارة القاعات الدراسية وقاعات المناقشة والجدولة'
                : 'Classrooms, Defense Halls & Viva Scheduling'}
            </span>
          </h3>
          <p className="text-xs text-slate-600 mt-1">
            {isAr
              ? 'إدارة القاعات وتجهيزاتها وحجز الجلسات مع عرض فوري للتعارضات وجداول أعضاء اللجنة.'
              : 'Manage lecture and defense halls with live conflict detection and side-by-side committee schedules.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5">
            <button
              type="button"
              onClick={() => setSchedulerView('schedules')}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                schedulerView === 'schedules'
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              {isAr ? 'جدولة الجلسات والحجوزات' : 'Sessions & Bookings'}
            </button>
            <button
              type="button"
              onClick={() => {
                setSchedulerView('rooms');
                setBookingFormOpen(false);
              }}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                schedulerView === 'rooms'
                  ? 'bg-emerald-800 text-white'
                  : 'text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'إدارة القاعات الدراسية والمناقشة' : 'Rooms & Halls'}</span>
            </button>
          </div>

          <PermissionGate
            allowedRoles={[
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.HEAD_OF_DEPARTMENT,
              RoleCode.GRAD_REGISTRAR,
            ]}
            requiredPermission="EXAM_DEFENSE_SCHEDULE_MANAGE"
          >
            <button
              type="button"
              onClick={() => {
                setSchedulerView('schedules');
                setBookingFormOpen((p) => !p);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-800 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-900 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{isAr ? 'حجز قاعة وجدولة جلسة' : 'Schedule Room Session'}</span>
            </button>
          </PermissionGate>
        </div>
      </div>

      {/* KPI Strip */}
      {summary && (
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">
              {isAr ? 'الجلسات المؤكدة' : 'Confirmed Bookings'}
            </p>
            <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {formatNumberEn(summary.totalScheduled)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {isAr
                ? `${formatNumberEn(summary.upcomingCount)} جلسات قادمة`
                : `${formatNumberEn(summary.upcomingCount)} upcoming`}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">
              {isAr ? 'مناقشات الرسائل (الفايفا)' : 'Thesis Viva Defenses'}
            </p>
            <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-emerald-800">
              {formatNumberEn(summary.vivaCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {isAr ? 'مرتبطة ببوابات القرار 501' : 'Linked with Decree 501 gates'}
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">
              {isAr ? 'الامتحان الشامل والمقررات' : 'Comprehensive & Course Exams'}
            </p>
            <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {formatNumberEn(summary.comprehensiveCount + summary.courseExamCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
              {formatNumberEn(summary.comprehensiveCount)} Ph.D. ·{' '}
              {formatNumberEn(summary.courseExamCount)} Course
            </p>
          </div>

          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">{isAr ? 'القاعات المفعلة' : 'Active Campus Halls'}</p>
            <p className="mt-1.5 text-2xl font-semibold font-mono tabular-nums text-slate-900">
              {formatNumberEn(summary.activeRoomsCount)}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              {isAr ? 'حضوري + افتراضي' : 'Physical + Virtual bridge'}
            </p>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
              : 'border-red-200 bg-red-50 text-red-900'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {schedulerView === 'rooms' ? (
        <CampusRoomsDirectory
          rooms={workspace?.rooms ?? []}
          schedules={workspace?.schedules ?? []}
          canManageRooms={canManageRooms}
          isAr={isAr}
          onRoomMutated={async () => {
            await loadWorkspace();
            onDataChanged?.();
          }}
          onBookRoom={(selectedRmId) => {
            setRoomId(selectedRmId);
            setSchedulerView('schedules');
            setBookingFormOpen(true);
          }}
        />
      ) : (
        <>
          {/* New Schedule Booking Form + Side-by-Side Conflict & Committee Schedule Panel */}
          {bookingFormOpen && (
            <form
              onSubmit={handleCreateSchedule}
              className="rounded-lg border border-slate-300 bg-slate-50/70 p-4 space-y-4 text-xs"
            >
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <h4 className="font-bold text-slate-900">
                  {isAr
                    ? 'جدولة جلسة جديدة مع الكشف الفوري عن التعارضات'
                    : 'New Exam / Defense Room Booking with Live Conflict Inspection'}
                </h4>
                <button
                  type="button"
                  onClick={() => setBookingFormOpen(false)}
                  aria-label={isAr ? 'إغلاق' : 'Close'}
                  className="text-slate-500 hover:text-slate-800"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-7 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="sched-event-type" className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'نوع الجلسة' : 'Session Category'}
                      </label>
                      <select
                        id="sched-event-type"
                        value={eventType}
                        onChange={(e) => {
                          const val = e.target.value as ScheduledSessionEventType;
                          setEventType(val);
                          setStudentId('');
                          setCourseId('');
                        }}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                      >
                        <option value="COMPREHENSIVE_EXAM">
                          {isAr
                            ? SCHEDULE_EVENT_TYPE_LABELS.COMPREHENSIVE_EXAM.ar
                            : SCHEDULE_EVENT_TYPE_LABELS.COMPREHENSIVE_EXAM.en}
                        </option>
                        <option value="THESIS_VIVA">
                          {isAr
                            ? SCHEDULE_EVENT_TYPE_LABELS.THESIS_VIVA.ar
                            : SCHEDULE_EVENT_TYPE_LABELS.THESIS_VIVA.en}
                        </option>
                        <option value="COURSE_EXAM">
                          {isAr
                            ? SCHEDULE_EVENT_TYPE_LABELS.COURSE_EXAM.ar
                            : SCHEDULE_EVENT_TYPE_LABELS.COURSE_EXAM.en}
                        </option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'القاعة / المدرج' : 'Campus Hall / Room'}
                        {livePreview?.roomOccupied && (
                          <span className="text-red-700 font-bold ms-1.5">
                            ({isAr ? 'مشغولة' : 'Occupied'})
                          </span>
                        )}
                      </label>
                      <SearchableSelect
                        value={roomId}
                        onChange={setRoomId}
                        options={roomOptions}
                        ariaLabel={isAr ? 'القاعة أو المدرج' : 'Campus Hall or Room'}
                        searchPlaceholder={isAr ? 'ابحث باسم أو رمز القاعة...' : 'Search room...'}
                      />
                    </div>

                    {eventType === 'COURSE_EXAM' ? (
                      <div>
                        <label className="block text-slate-700 font-medium mb-1">
                          {isAr ? 'المقرر الدراسي' : 'Course'}
                        </label>
                        <SearchableSelect
                          value={courseId}
                          onChange={handleCourseSelect}
                          options={courseOptions}
                          clearable
                          ariaLabel={isAr ? 'المقرر الدراسي' : 'Course'}
                          searchPlaceholder={isAr ? 'ابحث برمز المقرر...' : 'Search course...'}
                        />
                      </div>
                    ) : (
                      <div>
                        <label className="block text-slate-700 font-medium mb-1">
                          {eventType === 'THESIS_VIVA'
                            ? isAr
                              ? 'الطالب الباحث (إلزامي للفايفا)'
                              : 'Research Candidate (Required for Viva)'
                            : isAr
                              ? 'طالب الدكتوراه'
                              : 'Ph.D. Candidate'}
                        </label>
                        <SearchableSelect
                          value={studentId}
                          onChange={handleStudentSelect}
                          options={studentOptions}
                          clearable
                          ariaLabel={
                            eventType === 'THESIS_VIVA'
                              ? isAr
                                ? 'الطالب الباحث'
                                : 'Research Candidate'
                              : isAr
                                ? 'طالب الدكتوراه'
                                : 'Ph.D. Candidate'
                          }
                          searchPlaceholder={isAr ? 'ابحث برقم القيد أو الاسم...' : 'Search student...'}
                        />
                      </div>
                    )}

                    <div>
                      <label className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'رئيس الجلسة / المراقب' : 'Chair / Lead Proctor'}
                      </label>
                      <SearchableSelect
                        value={leadFacultyUserId}
                        onChange={setLeadFacultyUserId}
                        options={facultyOptions}
                        clearable
                        ariaLabel={isAr ? 'رئيس الجلسة أو المراقب' : 'Chair or Lead Proctor'}
                        searchPlaceholder={isAr ? 'ابحث باسم العضو...' : 'Search faculty...'}
                      />
                    </div>

                    <div>
                      <label htmlFor="sched-event-date" className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'التاريخ' : 'Session Date'}
                      </label>
                      <input
                        id="sched-event-date"
                        type="date"
                        required
                        value={eventDate}
                        onChange={(e) => setEventDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 font-mono tabular-nums"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="sched-start-time" className="block text-slate-700 font-medium mb-1">
                          {isAr ? 'من الساعة' : 'Start Time'}
                        </label>
                        <input
                          id="sched-start-time"
                          type="time"
                          required
                          value={startTime}
                          onChange={(e) => setStartTime(e.target.value)}
                          className={`w-full rounded-lg border bg-white px-2.5 py-2 font-mono tabular-nums ${
                            livePreview?.hasConflict ? 'border-red-400 text-red-900' : 'border-slate-300'
                          }`}
                        />
                      </div>
                      <div>
                        <label htmlFor="sched-end-time" className="block text-slate-700 font-medium mb-1">
                          {isAr ? 'إلى الساعة' : 'End Time'}
                        </label>
                        <input
                          id="sched-end-time"
                          type="time"
                          required
                          value={endTime}
                          onChange={(e) => setEndTime(e.target.value)}
                          className={`w-full rounded-lg border bg-white px-2.5 py-2 font-mono tabular-nums ${
                            livePreview?.hasConflict ? 'border-red-400 text-red-900' : 'border-slate-300'
                          }`}
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="sched-title-ar" className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'عنوان الجلسة (عربي)' : 'Session Title (Arabic)'}
                      </label>
                      <input
                        id="sched-title-ar"
                        type="text"
                        required
                        minLength={4}
                        value={titleAr}
                        onChange={(e) => setTitleAr(e.target.value)}
                        placeholder={isAr ? 'عنوان الجلسة الامتحانية...' : 'Arabic title...'}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                      />
                    </div>

                    <div>
                      <label htmlFor="sched-title-en" className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'العنوان بالإنجليزية (اختياري)' : 'Session Title (English)'}
                      </label>
                      <input
                        id="sched-title-en"
                        type="text"
                        value={titleEn}
                        onChange={(e) => setTitleEn(e.target.value)}
                        placeholder={isAr ? 'English title (optional)...' : 'English title...'}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label htmlFor="sched-attendees" className="block text-slate-700 font-medium mb-1">
                          {isAr ? 'عدد الحضور' : 'Attendees'}
                        </label>
                        <input
                          id="sched-attendees"
                          type="number"
                          min={1}
                          max={1000}
                          required
                          value={expectedAttendees}
                          onChange={(e) => setExpectedAttendees(Number(e.target.value))}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="sched-decree-ref" className="block text-slate-700 font-medium mb-1">
                          {isAr ? 'مرجع القرار' : 'Decree Ref'}
                        </label>
                        <input
                          id="sched-decree-ref"
                          type="text"
                          value={decreeRef}
                          onChange={(e) => setDecreeRef(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono"
                        />
                      </div>
                    </div>

                    <div>
                      <label htmlFor="sched-term-code" className="block text-slate-700 font-medium mb-1">
                        {isAr ? 'الفصل الدراسي' : 'Academic Term'}
                      </label>
                      <input
                        id="sched-term-code"
                        type="text"
                        value={termCode}
                        onChange={(e) => setTermCode(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="sched-logistics-notes" className="block text-slate-700 font-medium mb-1">
                      {isAr ? 'ملاحظات التجهيز (اختياري)' : 'Logistics Notes (Optional)'}
                    </label>
                    <input
                      id="sched-logistics-notes"
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder={
                        isAr
                          ? 'متطلبات العرض المرئي، رابط الممتحن الخارجي، أو الترتيبات...'
                          : 'Projector setup, external examiner bridge, seating instructions...'
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                    />
                  </div>

                  <div className="flex justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setBookingFormOpen(false)}
                      className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 font-medium"
                    >
                      {isAr ? 'إلغاء' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={busy || Boolean(livePreview?.hasConflict)}
                      className="rounded-lg bg-emerald-800 px-4 py-2 font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                    >
                      {busy
                        ? isAr
                          ? 'جاري التحقق والحجز...'
                          : 'Booking...'
                        : isAr
                          ? 'تأكيد الحجز وخلو التعارض'
                          : 'Confirm Conflict-Free Booking'}
                    </button>
                  </div>
                </div>

                {/* Busy Member & Room Schedule Side-by-Side */}
                <div className="lg:col-span-5">
                  <ScheduleConflictSidePanel
                    preview={livePreview}
                    loading={previewLoading}
                    eventDate={eventDate}
                    startTime={startTime}
                    endTime={endTime}
                    isAr={isAr}
                    onApplySuggestedSlot={(slot) => {
                      setStartTime(slot.startTime);
                      setEndTime(slot.endTime);
                    }}
                  />
                </div>
              </div>
            </form>
          )}

          {/* Reschedule Inline Panel + Side-by-Side Conflict Check */}
          {rescheduleTarget && (
            <form
              onSubmit={handleConfirmReschedule}
              className="rounded-lg border border-amber-300 bg-amber-50/40 p-4 space-y-3 text-xs"
            >
              <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                <span className="font-semibold text-slate-900">
                  {isAr ? 'تعديل موعد أو قاعة:' : 'Reschedule:'}{' '}
                  {isAr ? rescheduleTarget.titleAr : rescheduleTarget.titleEn}
                </span>
                <button
                  type="button"
                  onClick={() => setRescheduleTarget(null)}
                  aria-label={isAr ? 'إغلاق لوحة إعادة الجدولة' : 'Close reschedule panel'}
                  className="text-slate-600 hover:text-slate-900"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                <div className="lg:col-span-7 space-y-3">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 items-end">
                    <div className="md:col-span-2">
                      <label className="block text-slate-700 mb-1">{isAr ? 'القاعة' : 'Room'}</label>
                      <SearchableSelect
                        value={reschedRoomId}
                        onChange={setReschedRoomId}
                        options={roomOptions}
                        ariaLabel={isAr ? 'القاعة الجديدة' : 'New Room'}
                      />
                    </div>
                    <div>
                      <label htmlFor="resched-date" className="block text-slate-700 mb-1">{isAr ? 'التاريخ' : 'Date'}</label>
                      <input
                        id="resched-date"
                        type="date"
                        required
                        value={reschedDate}
                        onChange={(e) => setReschedDate(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 font-mono tabular-nums"
                      />
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label htmlFor="resched-start" className="block text-slate-700 mb-1">{isAr ? 'من' : 'Start'}</label>
                        <input
                          id="resched-start"
                          type="time"
                          required
                          value={reschedStart}
                          onChange={(e) => setReschedStart(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 font-mono tabular-nums"
                        />
                      </div>
                      <div>
                        <label htmlFor="resched-end" className="block text-slate-700 mb-1">{isAr ? 'إلى' : 'End'}</label>
                        <input
                          id="resched-end"
                          type="time"
                          required
                          value={reschedEnd}
                          onChange={(e) => setReschedEnd(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-2 py-2 font-mono tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setRescheduleTarget(null)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 font-medium"
                    >
                      {isAr ? 'إلغاء' : 'Cancel'}
                    </button>
                    <button
                      type="submit"
                      disabled={busy || Boolean(reschedPreview?.hasConflict)}
                      className="rounded-lg bg-emerald-800 px-3.5 py-2 font-medium text-white hover:bg-emerald-900 disabled:opacity-50"
                    >
                      {isAr ? 'حفظ التعديل' : 'Save'}
                    </button>
                  </div>
                </div>
                <div className="lg:col-span-5">
                  <ScheduleConflictSidePanel
                    preview={reschedPreview}
                    eventDate={reschedDate}
                    startTime={reschedStart}
                    endTime={reschedEnd}
                    isAr={isAr}
                    onApplySuggestedSlot={(slot) => {
                      setReschedStart(slot.startTime);
                      setReschedEnd(slot.endTime);
                    }}
                  />
                </div>
              </div>
            </form>
          )}

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search
            className="w-4 h-4 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            aria-label={isAr ? 'بحث في جدول القاعات والجلسات' : 'Search room schedules'}
            placeholder={
              isAr
                ? 'ابحث بعنوان الجلسة أو الطالب أو القاعة...'
                : 'Search session title, candidate, room, or decree ref...'
            }
            className="w-full rounded-lg border border-slate-300 bg-white ps-9 pe-8 py-2 text-xs placeholder:text-slate-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label={isAr ? 'مسح البحث' : 'Clear search'}
              className="absolute top-1/2 -translate-y-1/2 end-2.5 text-slate-500 hover:text-slate-800"
            >
              <X className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <select
          value={eventTypeFilter}
          onChange={(e) =>
            setEventTypeFilter(e.target.value as 'ALL' | ScheduledSessionEventType)
          }
          aria-label={isAr ? 'تصفية حسب نوع الجلسة' : 'Filter by session type'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
        >
          <option value="ALL">{isAr ? 'جميع أنواع الجلسات' : 'All Session Types'}</option>
          <option value="THESIS_VIVA">
            {isAr ? SCHEDULE_EVENT_TYPE_LABELS.THESIS_VIVA.ar : SCHEDULE_EVENT_TYPE_LABELS.THESIS_VIVA.en}
          </option>
          <option value="COMPREHENSIVE_EXAM">
            {isAr
              ? SCHEDULE_EVENT_TYPE_LABELS.COMPREHENSIVE_EXAM.ar
              : SCHEDULE_EVENT_TYPE_LABELS.COMPREHENSIVE_EXAM.en}
          </option>
          <option value="COURSE_EXAM">
            {isAr ? SCHEDULE_EVENT_TYPE_LABELS.COURSE_EXAM.ar : SCHEDULE_EVENT_TYPE_LABELS.COURSE_EXAM.en}
          </option>
        </select>

        <select
          value={roomFilter}
          onChange={(e) => setRoomFilter(e.target.value)}
          aria-label={isAr ? 'تصفية حسب القاعة' : 'Filter by room'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
        >
          <option value="">{isAr ? 'جميع القاعات' : 'All Rooms'}</option>
          {(workspace?.rooms || []).map((r) => (
            <option key={r.id} value={r.id}>
              {r.code} · {isAr ? r.nameAr : r.nameEn}
            </option>
          ))}
        </select>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ScheduledSessionStatus)}
          aria-label={isAr ? 'تصفية حسب الحالة' : 'Filter by status'}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs"
        >
          <option value="ALL">{isAr ? 'كل الحالات' : 'All Statuses'}</option>
          <option value="SCHEDULED">{isAr ? 'مجدول ومؤكد' : 'Scheduled'}</option>
          <option value="COMPLETED">{isAr ? 'مكتمل' : 'Completed'}</option>
          <option value="CANCELLED">{isAr ? 'ملغى' : 'Cancelled'}</option>
        </select>
      </div>

      {/* Schedule Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-x-auto">
        {loading && !workspace ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {isAr ? 'جاري تحميل جدول القاعات...' : 'Loading room schedules...'}
          </div>
        ) : filteredSchedules.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            {isAr
              ? 'لا توجد جلسات مطابقة للتصفية الحالية.'
              : 'No scheduled sessions match the selected filters.'}
          </div>
        ) : (
          <table className="w-full text-xs text-start border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th scope="col" className="py-2.5 px-3.5 text-start whitespace-nowrap">
                  {isAr ? 'التاريخ والوقت' : 'Date & Slot'}
                </th>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'القاعة والسعة' : 'Hall & Capacity'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-start">{isAr ? 'الجلسة والمستفيد' : 'Session & Candidate'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-start whitespace-nowrap">
                  {isAr ? 'رئيس الجلسة / المراقب' : 'Chair / Proctor'}
                </th>
                <th scope="col" className="py-2.5 px-3.5 text-start whitespace-nowrap">{isAr ? 'الحالة' : 'Status'}</th>
                <th scope="col" className="py-2.5 px-3.5 text-end whitespace-nowrap">{isAr ? 'إجراءات' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredSchedules.map((item) => {
                const typeMeta = SCHEDULE_EVENT_TYPE_LABELS[item.eventType];
                const stMeta = SCHEDULE_STATUS_LABELS[item.status];
                return (
                  <tr key={item.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-3.5 font-mono tabular-nums whitespace-nowrap align-top">
                      <div className="font-semibold text-slate-900">{item.eventDate}</div>
                      <div className="text-slate-600">
                        {item.startTime}–{item.endTime}
                      </div>
                    </td>

                    <td className="py-3 px-3.5 align-top">
                      <div className="font-medium text-slate-900">
                        {isAr ? item.roomNameAr : item.roomNameEn}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {item.roomCode} · {formatNumberEn(item.expectedAttendees)}/
                        {formatNumberEn(item.roomCapacity)}
                        {item.isVirtualRoom ? (isAr ? ' · افتراضي' : ' · Virtual') : ''}
                      </div>
                    </td>

                    <td className="py-3 px-3.5 align-top max-w-xs">
                      <div className={`text-[11px] font-semibold ${typeMeta.textClass}`}>
                        {isAr ? typeMeta.ar : typeMeta.en}
                      </div>
                      <div className="font-medium text-slate-900 mt-0.5">
                        {isAr ? item.titleAr : item.titleEn}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {item.studentRegNo && (
                          <span className="font-mono">{item.studentRegNo} · </span>
                        )}
                        {item.courseCode && <span className="font-mono">{item.courseCode} · </span>}
                        <span className="font-mono">{item.decreeRef || '—'}</span>
                      </div>
                    </td>

                    <td className="py-3 px-3.5 align-top whitespace-nowrap text-slate-700">
                      {item.leadFacultyNameAr
                        ? isAr
                          ? item.leadFacultyNameAr
                          : item.leadFacultyNameEn
                        : '—'}
                    </td>

                    <td className="py-3 px-3.5 align-top whitespace-nowrap">
                      <span className={`font-semibold ${stMeta.textClass}`}>
                        {isAr ? stMeta.ar : stMeta.en}
                      </span>
                    </td>

                    <td className="py-3 px-3.5 align-top text-end whitespace-nowrap">
                      {item.status === 'SCHEDULED' && (
                        <PermissionGate
                          allowedRoles={[
                            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
                            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
                            RoleCode.HEAD_OF_DEPARTMENT,
                            RoleCode.GRAD_REGISTRAR,
                          ]}
                          requiredPermission="EXAM_DEFENSE_SCHEDULE_MANAGE"
                        >
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setRescheduleTarget(item);
                                setReschedRoomId(item.roomId);
                                setReschedDate(item.eventDate);
                                setReschedStart(item.startTime);
                                setReschedEnd(item.endTime);
                              }}
                              title={isAr ? 'تعديل الموعد أو القاعة' : 'Reschedule'}
                              className="rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1"
                            >
                              <CalendarClock className="w-3 h-3" aria-hidden="true" />
                              <span>{isAr ? 'تعديل' : 'Move'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleUpdateStatus(item.id, 'COMPLETED')}
                              title={isAr ? 'تحديد كمكتمل' : 'Mark Completed'}
                              className="rounded border border-emerald-300 bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-900 hover:bg-emerald-100 inline-flex items-center gap-1"
                            >
                              <CheckCircle2 className="w-3 h-3" aria-hidden="true" />
                              <span>{isAr ? 'إنهاء' : 'Done'}</span>
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => handleUpdateStatus(item.id, 'CANCELLED')}
                              title={isAr ? 'إلغاء الحجز' : 'Cancel Slot'}
                              className="rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100 inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3 h-3" aria-hidden="true" />
                              <span>{isAr ? 'إلغاء' : 'Cancel'}</span>
                            </button>
                          </div>
                        </PermissionGate>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
        </>
      )}
    </div>
  );
};
