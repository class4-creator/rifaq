import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AdvisingComplianceOutcome,
  AdvisingComplianceStatus,
  AdvisingDeliveryMode,
  AdvisingMeetingLogItem,
  AdvisingSessionType,
  CampusRoomRecord,
  CampusRoomType,
  CommitteeMemberScheduleStatus,
  DegreeTrack,
  ExamDefenseScheduleItem,
  ExamDefenseWorkspaceResponse,
  MemberBusySlot,
  RoleCode,
  RoomDayScheduleSlot,
  ScheduleConflictDetail,
  ScheduleConflictPreviewResponse,
  ScheduledSessionEventType,
  ScheduledSessionStatus,
  StudentAdvisingWorkspaceResponse,
  StudentLifecycleState,
  SuggestedFreeSlot,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { TERMINAL_STUDENT_STATES, getAcademicParameters } from './academic-params';
import { Decree501Error } from './decree501.service';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HHMM_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function stripControlChars(val: string): string {
  return val.replace(/[\u0000-\u001F\u007F]/g, '').trim();
}

function isValidCalendarDate(dateStr: string): boolean {
  if (!ISO_DATE_RE.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === dateStr;
}

function addDaysIso(dateStr: string, days: number): string {
  const base = new Date(`${dateStr}T00:00:00Z`);
  return new Date(base.getTime() + days * 86400000).toISOString().slice(0, 10);
}

function parseTimeToMinutes(hhmm: string): number {
  const match = TIME_HHMM_RE.exec(hhmm);
  if (!match) return -1;
  return Number(match[1]) * 60 + Number(match[2]);
}

function minutesToTimeHHMM(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function diffDaysFromToday(targetDateStr: string): number {
  const todayIso = new Date().toISOString().slice(0, 10);
  const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
  const targetMs = new Date(`${targetDateStr}T00:00:00Z`).getTime();
  return Math.round((targetMs - todayMs) / 86400000);
}

function normalizePersonName(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/(?:أ\.د\.|أ\.د|د\.|أ\.|prof\.|dr\.|eng\.|mr\.|ms\.)/gi, ' ')
    .replace(/[.,/\\\-_()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

const VALID_ROOM_TYPES: CampusRoomType[] = [
  'LECTURE_HALL',
  'DEFENSE_HALL',
  'SEMINAR_ROOM',
  'LAB',
  'VIRTUAL',
];

const VALID_EQUIPMENT_CODES = new Set([
  'PROJECTOR',
  'VIDEO_CONF',
  'AUDIO_SYSTEM',
  'LIVE_STREAM',
  'WHITEBOARD',
  'SMART_PODIUM',
]);

function parseEquipmentList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return Array.from(
      new Set(
        raw
          .map((item) => stripControlChars(String(item)).toUpperCase())
          .filter((code) => VALID_EQUIPMENT_CODES.has(code))
      )
    );
  }
  if (typeof raw === 'string' && raw.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(
          new Set(
            parsed
              .map((item) => stripControlChars(String(item)).toUpperCase())
              .filter((code) => VALID_EQUIPMENT_CODES.has(code))
          )
        );
      }
    } catch {
      return [];
    }
  }
  return [];
}

const VALID_SESSION_TYPES: AdvisingSessionType[] = [
  'THESIS_SUPERVISION',
  'COURSEWORK_ADVISING',
  'COMPREHENSIVE_PREP',
  'REVISION_REVIEW',
];

const VALID_DELIVERY_MODES: AdvisingDeliveryMode[] = ['IN_PERSON', 'ONLINE', 'HYBRID'];

const VALID_OUTCOMES: AdvisingComplianceOutcome[] = ['ON_TRACK', 'NEEDS_FOLLOWUP', 'AT_RISK'];

const VALID_EVENT_TYPES: ScheduledSessionEventType[] = [
  'COMPREHENSIVE_EXAM',
  'THESIS_VIVA',
  'COURSE_EXAM',
];

export class AdvisingSchedulingService {
  constructor(private readonly db: Database.Database) {}

  getStudentAdvisingWorkspace(studentId: string): StudentAdvisingWorkspaceResponse {
    const student = this.db
      .prepare('SELECT id, current_state FROM students WHERE id = ?')
      .get(studentId) as { id: string; current_state: StudentLifecycleState } | undefined;

    if (!student) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student record not found.');
    }

    const rows = this.db
      .prepare(
        `SELECT a.*,
                u.full_name_ar AS advisor_name_ar,
                u.full_name_en AS advisor_name_en,
                u.academic_rank_ar AS advisor_rank_ar,
                u.academic_rank_en AS advisor_rank_en
         FROM advising_meeting_logs a
         JOIN users u ON u.id = a.advisor_user_id
         WHERE a.student_id = ?
         ORDER BY a.meeting_date DESC, a.created_at DESC`
      )
      .all(studentId) as Array<Record<string, unknown>>;

    const meetings: AdvisingMeetingLogItem[] = rows.map((r) => ({
      id: String(r.id),
      studentId: String(r.student_id),
      thesisId: r.thesis_id ? String(r.thesis_id) : null,
      advisorUserId: String(r.advisor_user_id),
      advisorNameAr: String(r.advisor_name_ar),
      advisorNameEn: String(r.advisor_name_en),
      advisorRankAr: String(r.advisor_rank_ar),
      advisorRankEn: String(r.advisor_rank_en),
      sessionType: String(r.session_type) as AdvisingSessionType,
      deliveryMode: String(r.delivery_mode) as AdvisingDeliveryMode,
      meetingDate: String(r.meeting_date),
      durationMinutes: Number(r.duration_minutes),
      nextComplianceDueDate: String(r.next_compliance_due_date),
      complianceOutcome: String(r.compliance_outcome) as AdvisingComplianceOutcome,
      topicsAr: String(r.topics_ar),
      topicsEn: String(r.topics_en),
      actionItemsAr: r.action_items_ar ? String(r.action_items_ar) : null,
      actionItemsEn: r.action_items_en ? String(r.action_items_en) : null,
      decreeRef: r.decree_ref ? String(r.decree_ref) : null,
      studentAcknowledgedAt: r.student_acknowledged_at ? String(r.student_acknowledged_at) : null,
      createdByUserId: String(r.created_by_user_id),
      createdAt: String(r.created_at),
    }));

    const isResearchStage = [
      StudentLifecycleState.THESIS_PROPOSAL_PENDING,
      StudentLifecycleState.ACTIVE_RESEARCH,
      StudentLifecycleState.DEFENSE_SCHEDULED,
      StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
      StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
    ].includes(student.current_state);

    const statutoryIntervalDays = isResearchStage ? 30 : 45;
    const latest = meetings[0] ?? null;
    const nextDueDate = latest ? latest.nextComplianceDueDate : null;
    const daysUntilDue = nextDueDate ? diffDaysFromToday(nextDueDate) : null;

    let complianceStatus: AdvisingComplianceStatus = 'UNLOGGED';
    if (latest && daysUntilDue !== null) {
      if (daysUntilDue < 0) {
        complianceStatus = 'OVERDUE';
      } else if (daysUntilDue <= 7) {
        complianceStatus = 'DUE_SOON';
      } else {
        complianceStatus = 'COMPLIANT';
      }
    }

    return {
      studentId,
      summary: {
        totalMeetings: meetings.length,
        acknowledgedCount: meetings.filter((m) => Boolean(m.studentAcknowledgedAt)).length,
        lastMeetingDate: latest ? latest.meetingDate : null,
        nextDueDate,
        complianceStatus,
        daysUntilDue,
        statutoryIntervalDays,
      },
      meetings,
    };
  }

  logAdvisingMeeting(params: {
    studentId: string;
    advisorUserId?: string;
    sessionType: string;
    deliveryMode?: string;
    meetingDate: string;
    durationMinutes?: number;
    nextComplianceDueDate?: string;
    complianceOutcome?: string;
    topicsAr: string;
    topicsEn?: string;
    actionItemsAr?: string;
    actionItemsEn?: string;
    decreeRef?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const student = this.db
      .prepare('SELECT id, current_state FROM students WHERE id = ?')
      .get(params.studentId) as { id: string; current_state: StudentLifecycleState } | undefined;

    if (!student) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student record not found.');
    }

    if (TERMINAL_STUDENT_STATES.includes(student.current_state)) {
      throw new Decree501Error(
        423,
        'TERMINAL_STATE_IMMUTABLE',
        'ملف الطالب في حالة نهائية مغلقة ولا يمكن إضافة جلسات إشراف جديدة.',
        'Student is in a terminal state; new advising logs are blocked.'
      );
    }

    const sessionType = stripControlChars(params.sessionType) as AdvisingSessionType;
    if (!VALID_SESSION_TYPES.includes(sessionType)) {
      throw new Decree501Error(
        400,
        'INVALID_SESSION_TYPE',
        'نوع جلسة الإشراف أو الإرشاد غير صالح.',
        'Invalid advising session type.'
      );
    }

    const deliveryMode = (stripControlChars(params.deliveryMode || 'IN_PERSON') ||
      'IN_PERSON') as AdvisingDeliveryMode;
    if (!VALID_DELIVERY_MODES.includes(deliveryMode)) {
      throw new Decree501Error(
        400,
        'INVALID_DELIVERY_MODE',
        'نمط انعقاد الجلسة غير صالح.',
        'Invalid session delivery mode.'
      );
    }

    const complianceOutcome = (stripControlChars(params.complianceOutcome || 'ON_TRACK') ||
      'ON_TRACK') as AdvisingComplianceOutcome;
    if (!VALID_OUTCOMES.includes(complianceOutcome)) {
      throw new Decree501Error(
        400,
        'INVALID_COMPLIANCE_OUTCOME',
        'نتيجة التقييم الدوري غير صالحة.',
        'Invalid advising compliance outcome.'
      );
    }

    const meetingDate = stripControlChars(params.meetingDate);
    if (!isValidCalendarDate(meetingDate)) {
      throw new Decree501Error(
        400,
        'INVALID_MEETING_DATE',
        'يرجى إدخال تاريخ جلسة صحيح بصيغة YYYY-MM-DD.',
        'Meeting date must be a valid calendar date (YYYY-MM-DD).'
      );
    }

    const defaultInterval =
      sessionType === 'THESIS_SUPERVISION' || sessionType === 'REVISION_REVIEW' ? 30 : 45;
    const rawNextDue = stripControlChars(params.nextComplianceDueDate || '');
    const nextComplianceDueDate = rawNextDue || addDaysIso(meetingDate, defaultInterval);
    if (!isValidCalendarDate(nextComplianceDueDate) || nextComplianceDueDate < meetingDate) {
      throw new Decree501Error(
        400,
        'INVALID_NEXT_DUE_DATE',
        'تاريخ الاستحقاق اللائحي القادم يجب أن يكون تاريخاً صحيحاً ولا يسبق تاريخ الجلسة.',
        'Next Decree 501 compliance due date must be valid and on or after the meeting date.'
      );
    }

    const durationRaw = params.durationMinutes ?? 45;
    if (
      !Number.isFinite(durationRaw) ||
      !Number.isInteger(durationRaw) ||
      durationRaw < 10 ||
      durationRaw > 360
    ) {
      throw new Decree501Error(
        400,
        'INVALID_DURATION',
        'مدة الجلسة يجب أن تكون رقماً صحيحاً بين 10 و360 دقيقة.',
        'Session duration must be between 10 and 360 minutes.'
      );
    }

    const advisorUserId = stripControlChars(params.advisorUserId || '') || params.actorUserId;
    const advisorExists = this.db
      .prepare('SELECT id FROM users WHERE id = ?')
      .get(advisorUserId) as { id: string } | undefined;
    if (!advisorExists) {
      throw new Decree501Error(
        404,
        'ADVISOR_NOT_FOUND',
        'حساب المرشد أو المشرف العلمي غير موجود.',
        'Specified advisor or supervisor account not found.'
      );
    }

    const topicsAr = stripControlChars(params.topicsAr);
    const topicsEn = stripControlChars(params.topicsEn || '') || topicsAr;
    if (topicsAr.length < 4 || topicsAr.length > 500 || topicsEn.length > 500) {
      throw new Decree501Error(
        400,
        'INVALID_MEETING_TOPICS',
        'يرجى إدخال ملخص محاور الجلسة (4 إلى 500 حرف).',
        'Session topics summary must be between 4 and 500 characters.'
      );
    }

    const actionItemsAr = stripControlChars(params.actionItemsAr || '') || null;
    const actionItemsEn = stripControlChars(params.actionItemsEn || '') || actionItemsAr;
    const decreeRef = stripControlChars(params.decreeRef || '') || 'Decree-501-Advising-Log';

    const thesisRow = this.db
      .prepare('SELECT id FROM theses WHERE student_id = ? LIMIT 1')
      .get(params.studentId) as { id: string } | undefined;

    const id = `adv-${crypto.randomUUID().slice(0, 10)}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO advising_meeting_logs (
            id, student_id, thesis_id, advisor_user_id, session_type, delivery_mode,
            meeting_date, duration_minutes, next_compliance_due_date, compliance_outcome,
            topics_ar, topics_en, action_items_ar, action_items_en, decree_ref,
            created_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.studentId,
          thesisRow?.id ?? null,
          advisorUserId,
          sessionType,
          deliveryMode,
          meetingDate,
          durationRaw,
          nextComplianceDueDate,
          complianceOutcome,
          topicsAr,
          topicsEn,
          actionItemsAr,
          actionItemsEn,
          decreeRef,
          params.actorUserId
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'LOG_ADVISING_MEETING',
        entityType: 'AdvisingMeetingLog',
        entityId: id,
        newValues: {
          studentId: params.studentId,
          advisorUserId,
          sessionType,
          meetingDate,
          nextComplianceDueDate,
          complianceOutcome,
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    return {
      meetingId: id,
      workspace: this.getStudentAdvisingWorkspace(params.studentId),
    };
  }

  acknowledgeAdvisingMeeting(params: {
    studentId: string;
    meetingId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const existing = this.db
      .prepare(
        'SELECT id, student_id, student_acknowledged_at FROM advising_meeting_logs WHERE id = ? AND student_id = ?'
      )
      .get(params.meetingId, params.studentId) as
      | { id: string; student_id: string; student_acknowledged_at: string | null }
      | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'ADVISING_MEETING_NOT_FOUND',
        'سجل الجلسة الإرشادية غير موجود.',
        'Advising meeting record not found.'
      );
    }

    const ackIso = existing.student_acknowledged_at || new Date().toISOString();
    if (!existing.student_acknowledged_at) {
      this.db.transaction(() => {
        this.db
          .prepare('UPDATE advising_meeting_logs SET student_acknowledged_at = ? WHERE id = ?')
          .run(ackIso, existing.id);

        writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'ACKNOWLEDGE_ADVISING_MEETING',
          entityType: 'AdvisingMeetingLog',
          entityId: existing.id,
          newValues: { studentId: params.studentId, studentAcknowledgedAt: ackIso },
          decreeRef: 'Decree-501-Advising-Ack',
          ipAddress: params.ipAddress,
        });
      })();
    }

    return {
      meetingId: existing.id,
      studentAcknowledgedAt: ackIso,
      workspace: this.getStudentAdvisingWorkspace(params.studentId),
    };
  }

  deleteAdvisingMeeting(params: {
    meetingId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const existing = this.db
      .prepare(
        'SELECT id, student_id, created_by_user_id, meeting_date, session_type FROM advising_meeting_logs WHERE id = ?'
      )
      .get(params.meetingId) as
      | {
          id: string;
          student_id: string;
          created_by_user_id: string;
          meeting_date: string;
          session_type: string;
        }
      | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'ADVISING_MEETING_NOT_FOUND',
        'سجل الجلسة غير موجود.',
        'Advising meeting log not found.'
      );
    }

    const isLeadership = [
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
    ].includes(params.actorRole);

    if (existing.created_by_user_id !== params.actorUserId && !isLeadership) {
      throw new Decree501Error(
        403,
        'MEETING_DELETE_FORBIDDEN',
        'يمكن لمنشئ المحضر أو قيادة الدراسات العليا فقط حذف سجل الجلسة.',
        'Only the session author or graduate studies leadership may delete this meeting log.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM advising_meeting_logs WHERE id = ?').run(existing.id);
      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'DELETE_ADVISING_MEETING',
        entityType: 'AdvisingMeetingLog',
        entityId: existing.id,
        oldValues: {
          studentId: existing.student_id,
          meetingDate: existing.meeting_date,
          sessionType: existing.session_type,
        },
        decreeRef: 'Decree-501-Advising-Log',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      deleted: true,
      studentId: existing.student_id,
      workspace: this.getStudentAdvisingWorkspace(existing.student_id),
    };
  }

  // ---------------------------------------------------------------------------
  // Exam & Defense Room Scheduling
  // ---------------------------------------------------------------------------

  listCampusRooms(): CampusRoomRecord[] {
    const todayIso = new Date().toISOString().slice(0, 10);
    const rows = this.db
      .prepare(
        `SELECT r.*, c.name_ar AS college_name_ar, c.name_en AS college_name_en,
                (SELECT COUNT(*)
                 FROM exam_defense_schedules s
                 WHERE s.room_id = r.id AND s.status = 'SCHEDULED' AND s.event_date >= ?) AS upcoming_bookings_count
         FROM campus_rooms r
         LEFT JOIN colleges c ON c.id = r.college_id
         ORDER BY r.is_active DESC, r.is_virtual ASC, r.code ASC`
      )
      .all(todayIso) as Array<Record<string, unknown>>;

    return rows.map((r) => {
      const isVirtual = Number(r.is_virtual) === 1;
      const rawType = String(r.room_type ?? (isVirtual ? 'VIRTUAL' : 'LECTURE_HALL')) as CampusRoomType;
      const roomType = VALID_ROOM_TYPES.includes(rawType)
        ? rawType
        : isVirtual
          ? 'VIRTUAL'
          : 'LECTURE_HALL';
      return {
        id: String(r.id),
        code: String(r.code),
        nameAr: String(r.name_ar),
        nameEn: String(r.name_en),
        buildingAr: String(r.building_ar),
        buildingEn: String(r.building_en),
        roomType,
        floorLabel: r.floor_label ? String(r.floor_label) : null,
        equipment: parseEquipmentList(r.equipment_json),
        notes: r.notes ? String(r.notes) : null,
        collegeId: r.college_id ? String(r.college_id) : null,
        collegeNameAr: r.college_name_ar ? String(r.college_name_ar) : null,
        collegeNameEn: r.college_name_en ? String(r.college_name_en) : null,
        capacity: Number(r.capacity),
        isVirtual,
        isActive: Number(r.is_active) === 1,
        upcomingBookingsCount: Number(r.upcoming_bookings_count ?? 0),
      };
    });
  }

  createCampusRoom(params: {
    code: string;
    nameAr: string;
    nameEn?: string;
    buildingAr: string;
    buildingEn?: string;
    roomType?: string;
    floorLabel?: string | null;
    equipment?: string[];
    notes?: string | null;
    collegeId?: string | null;
    capacity: number;
    isVirtual?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): CampusRoomRecord {
    const code = stripControlChars(params.code).toUpperCase();
    if (!/^[A-Z0-9-]{2,24}$/.test(code)) {
      throw new Decree501Error(
        400,
        'INVALID_ROOM_CODE',
        'رمز القاعة يجب أن يكون بالأحرف الإنجليزية أو الأرقام (2 إلى 24 خانة).',
        'Room code must be 2–24 alphanumeric/hyphen characters.'
      );
    }

    const duplicate = this.db.prepare('SELECT id FROM campus_rooms WHERE code = ?').get(code);
    if (duplicate) {
      throw new Decree501Error(
        409,
        'ROOM_CODE_EXISTS',
        'رمز القاعة مسجل مسبقاً.',
        'A room with this code already exists.'
      );
    }

    const nameAr = stripControlChars(params.nameAr);
    const nameEn = stripControlChars(params.nameEn || '') || nameAr;
    const buildingAr = stripControlChars(params.buildingAr);
    const buildingEn = stripControlChars(params.buildingEn || '') || buildingAr;
    if (nameAr.length < 3 || buildingAr.length < 2) {
      throw new Decree501Error(
        400,
        'INVALID_ROOM_DETAILS',
        'يرجى إدخال اسم القاعة والمبنى.',
        'Room name and building are required.'
      );
    }

    if (
      !Number.isFinite(params.capacity) ||
      !Number.isInteger(params.capacity) ||
      params.capacity < 2 ||
      params.capacity > 1000
    ) {
      throw new Decree501Error(
        400,
        'INVALID_ROOM_CAPACITY',
        'سعة القاعة يجب أن تكون بين 2 و1000 مقعد.',
        'Room capacity must be an integer between 2 and 1000.'
      );
    }

    let roomType: CampusRoomType = params.isVirtual ? 'VIRTUAL' : 'LECTURE_HALL';
    if (params.roomType) {
      const candidateType = stripControlChars(params.roomType).toUpperCase() as CampusRoomType;
      if (!VALID_ROOM_TYPES.includes(candidateType)) {
        throw new Decree501Error(
          400,
          'INVALID_ROOM_TYPE',
          'تصنيف القاعة غير صالح.',
          'Invalid room category.'
        );
      }
      roomType = candidateType;
    }
    const isVirtual = Boolean(params.isVirtual || roomType === 'VIRTUAL');
    if (isVirtual) roomType = 'VIRTUAL';

    const floorLabel = params.floorLabel ? stripControlChars(params.floorLabel) : null;
    const notes = params.notes ? stripControlChars(params.notes) : null;
    const equipment = parseEquipmentList(params.equipment ?? []);

    const collegeId = params.collegeId ? stripControlChars(params.collegeId) : null;
    if (collegeId) {
      const col = this.db.prepare('SELECT id FROM colleges WHERE id = ?').get(collegeId);
      if (!col) {
        throw new Decree501Error(404, 'COLLEGE_NOT_FOUND', 'الكلية المحددة غير موجودة.', 'College not found.');
      }
    }

    const id = `rm-${crypto.randomUUID().slice(0, 8)}`;
    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO campus_rooms (
            id, code, name_ar, name_en, building_ar, building_en,
            room_type, floor_label, equipment_json, notes,
            college_id, capacity, is_virtual, is_active
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
        )
        .run(
          id,
          code,
          nameAr,
          nameEn,
          buildingAr,
          buildingEn,
          roomType,
          floorLabel,
          JSON.stringify(equipment),
          notes,
          collegeId,
          params.capacity,
          isVirtual ? 1 : 0
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CREATE_CAMPUS_ROOM',
        entityType: 'CampusRoom',
        entityId: id,
        newValues: {
          code,
          nameAr,
          roomType,
          capacity: params.capacity,
          isVirtual,
          equipment,
        },
        decreeRef: 'Room-Scheduling-Registry',
        ipAddress: params.ipAddress,
      });
    })();

    return this.listCampusRooms().find((r) => r.id === id)!;
  }

  updateCampusRoom(params: {
    roomId: string;
    nameAr?: string;
    nameEn?: string;
    buildingAr?: string;
    buildingEn?: string;
    roomType?: string;
    floorLabel?: string | null;
    equipment?: string[];
    notes?: string | null;
    collegeId?: string | null;
    capacity?: number;
    isVirtual?: boolean;
    isActive?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): CampusRoomRecord {
    const existing = this.db
      .prepare('SELECT * FROM campus_rooms WHERE id = ?')
      .get(stripControlChars(params.roomId)) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'ROOM_NOT_FOUND', 'القاعة المحددة غير موجودة.', 'Campus room not found.');
    }

    const nameAr =
      params.nameAr !== undefined ? stripControlChars(params.nameAr) : String(existing.name_ar);
    const nameEn =
      params.nameEn !== undefined
        ? stripControlChars(params.nameEn) || nameAr
        : String(existing.name_en);
    const buildingAr =
      params.buildingAr !== undefined
        ? stripControlChars(params.buildingAr)
        : String(existing.building_ar);
    const buildingEn =
      params.buildingEn !== undefined
        ? stripControlChars(params.buildingEn) || buildingAr
        : String(existing.building_en);

    if (nameAr.length < 3 || buildingAr.length < 2) {
      throw new Decree501Error(
        400,
        'INVALID_ROOM_DETAILS',
        'يرجى إدخال اسم القاعة والمبنى.',
        'Room name and building are required.'
      );
    }

    const capacity = params.capacity !== undefined ? Number(params.capacity) : Number(existing.capacity);
    if (!Number.isFinite(capacity) || !Number.isInteger(capacity) || capacity < 2 || capacity > 1000) {
      throw new Decree501Error(
        400,
        'INVALID_ROOM_CAPACITY',
        'سعة القاعة يجب أن تكون بين 2 و1000 مقعد.',
        'Room capacity must be an integer between 2 and 1000.'
      );
    }

    let roomType = (existing.room_type ? String(existing.room_type) : 'LECTURE_HALL') as CampusRoomType;
    if (params.roomType !== undefined) {
      const candidate = stripControlChars(params.roomType).toUpperCase() as CampusRoomType;
      if (!VALID_ROOM_TYPES.includes(candidate)) {
        throw new Decree501Error(400, 'INVALID_ROOM_TYPE', 'تصنيف القاعة غير صالح.', 'Invalid room category.');
      }
      roomType = candidate;
    }

    const isVirtual =
      params.isVirtual !== undefined
        ? Boolean(params.isVirtual || roomType === 'VIRTUAL')
        : roomType === 'VIRTUAL' || Number(existing.is_virtual) === 1;
    if (isVirtual && params.roomType === undefined) {
      roomType = 'VIRTUAL';
    }

    if (!isVirtual) {
      const todayIso = new Date().toISOString().slice(0, 10);
      const maxAttRow = this.db
        .prepare(
          `SELECT COALESCE(MAX(expected_attendees), 0) AS max_att
           FROM exam_defense_schedules
           WHERE room_id = ? AND status = 'SCHEDULED' AND event_date >= ?`
        )
        .get(existing.id, todayIso) as { max_att: number };
      if (maxAttRow.max_att > capacity) {
        throw new Decree501Error(
          409,
          'ROOM_CAPACITY_CONFLICT',
          `توجد جلسة قادمة محجوزة بعدد حضور (${maxAttRow.max_att}) يتجاوز السعة الجديدة (${capacity}).`,
          `An upcoming scheduled session requires ${maxAttRow.max_att} seats, exceeding new capacity (${capacity}).`
        );
      }
    }

    let collegeId = existing.college_id ? String(existing.college_id) : null;
    if (params.collegeId !== undefined) {
      collegeId = params.collegeId ? stripControlChars(params.collegeId) : null;
      if (collegeId) {
        const col = this.db.prepare('SELECT id FROM colleges WHERE id = ?').get(collegeId);
        if (!col) {
          throw new Decree501Error(404, 'COLLEGE_NOT_FOUND', 'الكلية المحددة غير موجودة.', 'College not found.');
        }
      }
    }

    const floorLabel =
      params.floorLabel !== undefined
        ? params.floorLabel
          ? stripControlChars(params.floorLabel)
          : null
        : existing.floor_label
          ? String(existing.floor_label)
          : null;
    const notes =
      params.notes !== undefined
        ? params.notes
          ? stripControlChars(params.notes)
          : null
        : existing.notes
          ? String(existing.notes)
          : null;
    const equipment =
      params.equipment !== undefined
        ? parseEquipmentList(params.equipment)
        : parseEquipmentList(existing.equipment_json);
    const isActive =
      params.isActive !== undefined ? (params.isActive ? 1 : 0) : Number(existing.is_active);

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE campus_rooms
           SET name_ar = ?, name_en = ?, building_ar = ?, building_en = ?,
               room_type = ?, floor_label = ?, equipment_json = ?, notes = ?,
               college_id = ?, capacity = ?, is_virtual = ?, is_active = ?
           WHERE id = ?`
        )
        .run(
          nameAr,
          nameEn,
          buildingAr,
          buildingEn,
          roomType,
          floorLabel,
          JSON.stringify(equipment),
          notes,
          collegeId,
          capacity,
          isVirtual ? 1 : 0,
          isActive,
          existing.id
        );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'UPDATE_CAMPUS_ROOM',
        entityType: 'CampusRoom',
        entityId: String(existing.id),
        oldValues: {
          nameAr: existing.name_ar,
          roomType: existing.room_type,
          capacity: existing.capacity,
          isActive: Number(existing.is_active) === 1,
        },
        newValues: {
          nameAr,
          roomType,
          capacity,
          isActive: isActive === 1,
          equipment,
        },
        decreeRef: 'Room-Scheduling-Registry',
        ipAddress: params.ipAddress,
      });
    })();

    return this.listCampusRooms().find((r) => r.id === String(existing.id))!;
  }

  deleteCampusRoom(params: {
    roomId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): { deleted: boolean; roomId: string } {
    const existing = this.db
      .prepare('SELECT id, code, name_ar FROM campus_rooms WHERE id = ?')
      .get(stripControlChars(params.roomId)) as
      | { id: string; code: string; name_ar: string }
      | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'ROOM_NOT_FOUND', 'القاعة المحددة غير موجودة.', 'Campus room not found.');
    }

    const refRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM exam_defense_schedules WHERE room_id = ?')
      .get(existing.id) as { cnt: number };

    if (refRow.cnt > 0) {
      throw new Decree501Error(
        409,
        'ROOM_HAS_SCHEDULES',
        'لا يمكن حذف القاعة لارتباطها بجلسات مجدولة أو سابقة؛ يمكنك تعطيلها من حالة التفعيل بدلاً من الحذف.',
        'Cannot delete a room linked to scheduled or historical sessions; deactivate it instead.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM campus_rooms WHERE id = ?').run(existing.id);
      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'DELETE_CAMPUS_ROOM',
        entityType: 'CampusRoom',
        entityId: existing.id,
        oldValues: { code: existing.code, nameAr: existing.name_ar },
        decreeRef: 'Room-Scheduling-Registry',
        ipAddress: params.ipAddress,
      });
    })();

    return { deleted: true, roomId: existing.id };
  }

  inspectScheduleAvailability(params: {
    roomId: string;
    eventDate: string;
    startTime: string;
    endTime: string;
    studentId?: string | null;
    thesisId?: string | null;
    leadFacultyUserId?: string | null;
    excludeScheduleId?: string | null;
  }): ScheduleConflictPreviewResponse {
    const selectedRoomRow = params.roomId
      ? (this.db
          .prepare(
            'SELECT id, code, name_ar, name_en, room_type, capacity, is_virtual, is_active FROM campus_rooms WHERE id = ?'
          )
          .get(stripControlChars(params.roomId)) as Record<string, unknown> | undefined)
      : undefined;

    const selectedRoom = selectedRoomRow
      ? {
          id: String(selectedRoomRow.id),
          code: String(selectedRoomRow.code),
          nameAr: String(selectedRoomRow.name_ar),
          nameEn: String(selectedRoomRow.name_en),
          roomType: String(
            selectedRoomRow.room_type ||
              (Number(selectedRoomRow.is_virtual) === 1 ? 'VIRTUAL' : 'LECTURE_HALL')
          ) as CampusRoomType,
          capacity: Number(selectedRoomRow.capacity),
          isVirtual: Number(selectedRoomRow.is_virtual) === 1,
          isActive: Number(selectedRoomRow.is_active) === 1,
        }
      : null;

    if (!isValidCalendarDate(params.eventDate)) {
      return {
        hasConflict: false,
        roomOccupied: false,
        hasCommitteeConflict: false,
        hasStudentConflict: false,
        selectedRoom,
        conflicts: [],
        roomDaySchedules: [],
        memberSchedules: [],
        suggestedFreeSlots: [],
      };
    }

    const startMin = parseTimeToMinutes(params.startTime);
    const endMin = parseTimeToMinutes(params.endTime);
    const hasValidWindow = startMin >= 0 && endMin > startMin;

    // Load user directory for matching committee member names/emails to user accounts
    const allUsers = this.db
      .prepare('SELECT id, email, full_name_ar, full_name_en FROM users')
      .all() as Array<{
      id: string;
      email: string | null;
      full_name_ar: string;
      full_name_en: string;
    }>;
    const userById = new Map<string, (typeof allUsers)[number]>();
    const userByEmailNorm = new Map<string, (typeof allUsers)[number]>();
    const userByNameArNorm = new Map<string, (typeof allUsers)[number]>();
    const userByNameEnNorm = new Map<string, (typeof allUsers)[number]>();
    for (const u of allUsers) {
      userById.set(u.id, u);
      if (u.email) userByEmailNorm.set(u.email.trim().toLowerCase(), u);
      const arN = normalizePersonName(u.full_name_ar);
      const enN = normalizePersonName(u.full_name_en);
      if (arN.length >= 4) userByNameArNorm.set(arN, u);
      if (enN.length >= 4) userByNameEnNorm.set(enN, u);
    }

    const resolveMatchedUser = (opts: {
      userId?: string | null;
      email?: string | null;
      nameAr?: string | null;
      nameEn?: string | null;
    }) => {
      if (opts.userId && userById.has(opts.userId)) return userById.get(opts.userId)!;
      if (opts.email) {
        const byMail = userByEmailNorm.get(opts.email.trim().toLowerCase());
        if (byMail) return byMail;
      }
      const arN = normalizePersonName(opts.nameAr);
      if (arN.length >= 4 && userByNameArNorm.has(arN)) return userByNameArNorm.get(arN)!;
      const enN = normalizePersonName(opts.nameEn);
      if (enN.length >= 4 && userByNameEnNorm.has(enN)) return userByNameEnNorm.get(enN)!;
      return null;
    };

    interface ParticipantIdentity {
      memberKey: string;
      userId: string | null;
      emailNorm: string | null;
      nameArNorm: string | null;
      nameEnNorm: string | null;
      memberNameAr: string;
      memberNameEn: string;
      roleLabel: string;
      source: 'LEAD_FACULTY' | 'PRIMARY_SUPERVISOR' | 'CO_SUPERVISOR' | 'DEFENSE_COMMITTEE';
    }

    const thesisIdByStudentStmt = this.db.prepare('SELECT id FROM theses WHERE student_id = ?');
    const supByThesisStmt = this.db.prepare(
      `SELECT sa.supervisor_user_id, sa.role_type, u.email, u.full_name_ar, u.full_name_en
       FROM supervisor_assignments sa
       JOIN users u ON u.id = sa.supervisor_user_id
       WHERE sa.thesis_id = ?`
    );
    const committeeByThesisStmt = this.db.prepare(
      `SELECT id, member_name_ar, member_name_en, role_label, email
       FROM defense_committee_members
       WHERE thesis_id = ?
       ORDER BY CASE role_label
         WHEN 'CHAIR' THEN 1
         WHEN 'EXTERNAL_EXAMINER' THEN 2
         WHEN 'INTERNAL_EXAMINER' THEN 3
         ELSE 4
       END, member_name_en ASC`
    );

    const collectParticipants = (ctx: {
      studentId?: string | null;
      thesisId?: string | null;
      leadFacultyUserId?: string | null;
    }): ParticipantIdentity[] => {
      const list: ParticipantIdentity[] = [];
      const addParticipant = (cand: ParticipantIdentity) => {
        const existing = list.find(
          (p) =>
            (cand.userId && p.userId && p.userId === cand.userId) ||
            (cand.emailNorm && p.emailNorm && p.emailNorm === cand.emailNorm) ||
            (cand.nameArNorm &&
              cand.nameArNorm.length >= 4 &&
              p.nameArNorm === cand.nameArNorm) ||
            (cand.nameEnNorm &&
              cand.nameEnNorm.length >= 4 &&
              p.nameEnNorm === cand.nameEnNorm)
        );
        if (existing) {
          // Prefer more specific defense committee role label over generic LEAD_FACULTY
          if (existing.source === 'LEAD_FACULTY' && cand.source !== 'LEAD_FACULTY') {
            existing.roleLabel = cand.roleLabel;
            existing.source = cand.source;
          }
          if (!existing.userId && cand.userId) existing.userId = cand.userId;
          if (!existing.emailNorm && cand.emailNorm) existing.emailNorm = cand.emailNorm;
          return;
        }
        list.push(cand);
      };

      let resolvedThesisId = ctx.thesisId ? stripControlChars(ctx.thesisId) : null;
      if (!resolvedThesisId && ctx.studentId) {
        const thRow = thesisIdByStudentStmt.get(stripControlChars(ctx.studentId)) as
          | { id: string }
          | undefined;
        if (thRow) resolvedThesisId = thRow.id;
      }

      if (resolvedThesisId) {
        const commRows = committeeByThesisStmt.all(resolvedThesisId) as Array<{
          id: string;
          member_name_ar: string;
          member_name_en: string;
          role_label: string;
          email: string | null;
        }>;
        for (const m of commRows) {
          const matchedUser = resolveMatchedUser({
            email: m.email,
            nameAr: m.member_name_ar,
            nameEn: m.member_name_en,
          });
          const emailNorm = (m.email || matchedUser?.email || '').trim().toLowerCase() || null;
          const arNorm = normalizePersonName(m.member_name_ar || matchedUser?.full_name_ar) || null;
          const enNorm = normalizePersonName(m.member_name_en || matchedUser?.full_name_en) || null;
          addParticipant({
            memberKey: matchedUser?.id || `dcm:${emailNorm || arNorm || m.id}`,
            userId: matchedUser?.id ?? null,
            emailNorm,
            nameArNorm: arNorm,
            nameEnNorm: enNorm,
            memberNameAr: m.member_name_ar,
            memberNameEn: m.member_name_en,
            roleLabel: m.role_label,
            source: 'DEFENSE_COMMITTEE',
          });
        }

        const supRows = supByThesisStmt.all(resolvedThesisId) as Array<{
          supervisor_user_id: string;
          role_type: string;
          email: string | null;
          full_name_ar: string;
          full_name_en: string;
        }>;
        for (const sp of supRows) {
          addParticipant({
            memberKey: sp.supervisor_user_id,
            userId: sp.supervisor_user_id,
            emailNorm: sp.email ? sp.email.trim().toLowerCase() : null,
            nameArNorm: normalizePersonName(sp.full_name_ar) || null,
            nameEnNorm: normalizePersonName(sp.full_name_en) || null,
            memberNameAr: sp.full_name_ar,
            memberNameEn: sp.full_name_en,
            roleLabel: sp.role_type === 'CO_SUPERVISOR' ? 'CO_SUPERVISOR' : 'PRIMARY_SUPERVISOR',
            source: sp.role_type === 'CO_SUPERVISOR' ? 'CO_SUPERVISOR' : 'PRIMARY_SUPERVISOR',
          });
        }
      }

      if (ctx.leadFacultyUserId) {
        const u = userById.get(stripControlChars(ctx.leadFacultyUserId));
        if (u) {
          addParticipant({
            memberKey: u.id,
            userId: u.id,
            emailNorm: u.email ? u.email.trim().toLowerCase() : null,
            nameArNorm: normalizePersonName(u.full_name_ar) || null,
            nameEnNorm: normalizePersonName(u.full_name_en) || null,
            memberNameAr: u.full_name_ar,
            memberNameEn: u.full_name_en,
            roleLabel: 'LEAD_FACULTY',
            source: 'LEAD_FACULTY',
          });
        }
      }

      return list;
    };

    const participantsMatch = (a: ParticipantIdentity, b: ParticipantIdentity): boolean => {
      if (a.userId && b.userId && a.userId === b.userId) return true;
      if (a.emailNorm && b.emailNorm && a.emailNorm === b.emailNorm) return true;
      if (a.nameArNorm && b.nameArNorm && a.nameArNorm.length >= 4 && a.nameArNorm === b.nameArNorm) {
        return true;
      }
      if (a.nameEnNorm && b.nameEnNorm && a.nameEnNorm.length >= 4 && a.nameEnNorm === b.nameEnNorm) {
        return true;
      }
      return false;
    };

    const targetParticipants = collectParticipants({
      studentId: params.studentId,
      thesisId: params.thesisId,
      leadFacultyUserId: params.leadFacultyUserId,
    });

    const dayRows = this.db
      .prepare(
        `SELECT s.id, s.event_type, s.title_ar, s.title_en, s.room_id, s.student_id, s.thesis_id,
                s.lead_faculty_user_id, s.event_date, s.start_time, s.end_time,
                r.code AS room_code, r.name_ar AS room_name_ar, r.name_en AS room_name_en,
                u_fac.full_name_ar AS lead_faculty_name_ar, u_fac.full_name_en AS lead_faculty_name_en,
                u_stu.full_name_ar AS student_name_ar, u_stu.full_name_en AS student_name_en
         FROM exam_defense_schedules s
         JOIN campus_rooms r ON r.id = s.room_id
         LEFT JOIN users u_fac ON u_fac.id = s.lead_faculty_user_id
         LEFT JOIN students st ON st.id = s.student_id
         LEFT JOIN users u_stu ON u_stu.id = st.user_id
         WHERE s.status = 'SCHEDULED'
           AND s.event_date = ?
           AND (? IS NULL OR s.id != ?)
         ORDER BY s.start_time ASC, s.end_time ASC`
      )
      .all(
        params.eventDate,
        params.excludeScheduleId ?? null,
        params.excludeScheduleId ?? null
      ) as Array<Record<string, unknown>>;

    const conflicts: ScheduleConflictDetail[] = [];
    const roomDaySchedules: RoomDayScheduleSlot[] = [];
    const memberSlotsMap = new Map<string, MemberBusySlot[]>();
    for (const tp of targetParticipants) {
      memberSlotsMap.set(tp.memberKey, []);
    }

    const busyIntervalsForSuggestion: Array<[number, number]> = [];

    for (const row of dayRows) {
      const schedId = String(row.id);
      const rowStart = String(row.start_time);
      const rowEnd = String(row.end_time);
      const rowStartMin = parseTimeToMinutes(rowStart);
      const rowEndMin = parseTimeToMinutes(rowEnd);
      const isOverlapping =
        hasValidWindow && rowStart < params.endTime && rowEnd > params.startTime;

      const base = {
        conflictingScheduleId: schedId,
        conflictingTitleAr: String(row.title_ar),
        conflictingTitleEn: String(row.title_en),
        eventDate: String(row.event_date),
        startTime: rowStart,
        endTime: rowEnd,
        roomNameAr: String(row.room_name_ar),
        roomNameEn: String(row.room_name_en),
        roomCode: row.room_code ? String(row.room_code) : null,
      };

      const isSameRoom = Boolean(params.roomId && String(row.room_id) === params.roomId);
      if (isSameRoom) {
        roomDaySchedules.push({
          scheduleId: schedId,
          eventType: String(row.event_type) as ScheduledSessionEventType,
          titleAr: String(row.title_ar),
          titleEn: String(row.title_en),
          startTime: rowStart,
          endTime: rowEnd,
          leadFacultyNameAr: row.lead_faculty_name_ar ? String(row.lead_faculty_name_ar) : null,
          leadFacultyNameEn: row.lead_faculty_name_en ? String(row.lead_faculty_name_en) : null,
          studentNameAr: row.student_name_ar ? String(row.student_name_ar) : null,
          studentNameEn: row.student_name_en ? String(row.student_name_en) : null,
          isOverlapping,
        });
        if (rowStartMin >= 0 && rowEndMin > rowStartMin) {
          busyIntervalsForSuggestion.push([rowStartMin, rowEndMin]);
        }
        if (isOverlapping) {
          conflicts.push({ conflictType: 'ROOM', ...base });
        }
      }

      const isSameStudent = Boolean(
        params.studentId && row.student_id && String(row.student_id) === params.studentId
      );
      if (isSameStudent) {
        if (rowStartMin >= 0 && rowEndMin > rowStartMin) {
          busyIntervalsForSuggestion.push([rowStartMin, rowEndMin]);
        }
        if (isOverlapping) {
          conflicts.push({ conflictType: 'STUDENT', ...base });
        }
      }

      const rowParticipants = collectParticipants({
        studentId: row.student_id ? String(row.student_id) : null,
        thesisId: row.thesis_id ? String(row.thesis_id) : null,
        leadFacultyUserId: row.lead_faculty_user_id ? String(row.lead_faculty_user_id) : null,
      });

      for (const tp of targetParticipants) {
        const matchedExisting = rowParticipants.find((ep) => participantsMatch(tp, ep));
        if (!matchedExisting) continue;

        if (rowStartMin >= 0 && rowEndMin > rowStartMin) {
          busyIntervalsForSuggestion.push([rowStartMin, rowEndMin]);
        }

        const existingSlots = memberSlotsMap.get(tp.memberKey) ?? [];
        if (!existingSlots.some((s) => s.scheduleId === schedId)) {
          existingSlots.push({
            scheduleId: schedId,
            eventType: String(row.event_type) as ScheduledSessionEventType,
            titleAr: String(row.title_ar),
            titleEn: String(row.title_en),
            eventDate: String(row.event_date),
            startTime: rowStart,
            endTime: rowEnd,
            roomCode: row.room_code ? String(row.room_code) : null,
            roomNameAr: String(row.room_name_ar),
            roomNameEn: String(row.room_name_en),
            roleInSession: matchedExisting.roleLabel,
            isOverlapping,
          });
          memberSlotsMap.set(tp.memberKey, existingSlots);
        }

        if (isOverlapping) {
          const isPureLeadFaculty =
            tp.source === 'LEAD_FACULTY' && matchedExisting.source === 'LEAD_FACULTY';
          conflicts.push({
            conflictType: isPureLeadFaculty ? 'FACULTY' : 'COMMITTEE_MEMBER',
            ...base,
            conflictingMemberNameAr: tp.memberNameAr,
            conflictingMemberNameEn: tp.memberNameEn,
            conflictingMemberRole: tp.roleLabel,
          });
        }
      }
    }

    const memberSchedules: CommitteeMemberScheduleStatus[] = targetParticipants
      .map((tp) => {
        const busySlots = memberSlotsMap.get(tp.memberKey) ?? [];
        return {
          memberKey: tp.memberKey,
          userId: tp.userId,
          memberNameAr: tp.memberNameAr,
          memberNameEn: tp.memberNameEn,
          roleLabel: tp.roleLabel,
          source: tp.source,
          hasConflict: busySlots.some((b) => b.isOverlapping),
          busySlots,
        };
      })
      .sort((a, b) => {
        if (a.hasConflict !== b.hasConflict) return a.hasConflict ? -1 : 1;
        if (a.busySlots.length !== b.busySlots.length) {
          return b.busySlots.length - a.busySlots.length;
        }
        return a.memberNameEn.localeCompare(b.memberNameEn);
      });

    // Compute up to 4 conflict-free candidate windows on eventDate (08:00–18:00)
    const suggestedFreeSlots: SuggestedFreeSlot[] = [];
    const targetDuration = hasValidWindow
      ? Math.min(240, Math.max(60, endMin - startMin))
      : 120;
    for (let cursor = 8 * 60; cursor + targetDuration <= 18 * 60; cursor += 60) {
      const candEnd = cursor + targetDuration;
      if (hasValidWindow && cursor === startMin && candEnd === endMin) continue;
      const blocked = busyIntervalsForSuggestion.some(
        ([bStart, bEnd]) => cursor < bEnd && candEnd > bStart
      );
      if (!blocked) {
        suggestedFreeSlots.push({
          startTime: minutesToTimeHHMM(cursor),
          endTime: minutesToTimeHHMM(candEnd),
        });
        if (suggestedFreeSlots.length >= 4) break;
      }
    }

    return {
      hasConflict: conflicts.length > 0,
      roomOccupied: conflicts.some((c) => c.conflictType === 'ROOM'),
      hasCommitteeConflict: conflicts.some(
        (c) => c.conflictType === 'FACULTY' || c.conflictType === 'COMMITTEE_MEMBER'
      ),
      hasStudentConflict: conflicts.some((c) => c.conflictType === 'STUDENT'),
      selectedRoom,
      conflicts,
      roomDaySchedules,
      memberSchedules,
      suggestedFreeSlots,
    };
  }

  detectScheduleConflicts(params: {
    roomId: string;
    eventDate: string;
    startTime: string;
    endTime: string;
    studentId?: string | null;
    thesisId?: string | null;
    leadFacultyUserId?: string | null;
    excludeScheduleId?: string | null;
  }): ScheduleConflictDetail[] {
    return this.inspectScheduleAvailability(params).conflicts;
  }

  getExamDefenseWorkspace(filters?: {
    collegeId?: string;
    departmentId?: string;
    studentId?: string;
  }): ExamDefenseWorkspaceResponse {
    const rooms = this.listCampusRooms();

    const conditions: string[] = [];
    const bindings: unknown[] = [];
    if (filters?.collegeId) {
      conditions.push('(s.college_id = ? OR s.college_id IS NULL)');
      bindings.push(filters.collegeId);
    }
    if (filters?.departmentId) {
      conditions.push('(s.department_id = ? OR s.department_id IS NULL)');
      bindings.push(filters.departmentId);
    }
    if (filters?.studentId) {
      conditions.push('s.student_id = ?');
      bindings.push(filters.studentId);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const rows = this.db
      .prepare(
        `SELECT s.*,
                r.code AS room_code, r.name_ar AS room_name_ar, r.name_en AS room_name_en,
                r.capacity AS room_capacity, r.is_virtual AS room_is_virtual,
                st.registration_no AS student_reg_no, u_st.full_name_ar AS student_name_ar, u_st.full_name_en AS student_name_en,
                c.code AS course_code, c.title_ar AS course_title_ar, c.title_en AS course_title_en,
                u_fac.full_name_ar AS lead_faculty_name_ar, u_fac.full_name_en AS lead_faculty_name_en
         FROM exam_defense_schedules s
         JOIN campus_rooms r ON r.id = s.room_id
         LEFT JOIN students st ON st.id = s.student_id
         LEFT JOIN users u_st ON u_st.id = st.user_id
         LEFT JOIN courses c ON c.id = s.course_id
         LEFT JOIN users u_fac ON u_fac.id = s.lead_faculty_user_id
         ${whereClause}
         ORDER BY CASE WHEN s.status = 'SCHEDULED' THEN 0 ELSE 1 END ASC, s.event_date ASC, s.start_time ASC`
      )
      .all(...bindings) as Array<Record<string, unknown>>;

    const schedules: ExamDefenseScheduleItem[] = rows.map((r) => ({
      id: String(r.id),
      eventType: String(r.event_type) as ScheduledSessionEventType,
      status: String(r.status) as ScheduledSessionStatus,
      termCode: r.term_code ? String(r.term_code) : null,
      titleAr: String(r.title_ar),
      titleEn: String(r.title_en),
      roomId: String(r.room_id),
      roomCode: String(r.room_code),
      roomNameAr: String(r.room_name_ar),
      roomNameEn: String(r.room_name_en),
      roomCapacity: Number(r.room_capacity),
      isVirtualRoom: Number(r.room_is_virtual) === 1,
      collegeId: r.college_id ? String(r.college_id) : null,
      departmentId: r.department_id ? String(r.department_id) : null,
      studentId: r.student_id ? String(r.student_id) : null,
      studentRegNo: r.student_reg_no ? String(r.student_reg_no) : null,
      studentNameAr: r.student_name_ar ? String(r.student_name_ar) : null,
      studentNameEn: r.student_name_en ? String(r.student_name_en) : null,
      thesisId: r.thesis_id ? String(r.thesis_id) : null,
      courseId: r.course_id ? String(r.course_id) : null,
      courseCode: r.course_code ? String(r.course_code) : null,
      courseTitleAr: r.course_title_ar ? String(r.course_title_ar) : null,
      courseTitleEn: r.course_title_en ? String(r.course_title_en) : null,
      leadFacultyUserId: r.lead_faculty_user_id ? String(r.lead_faculty_user_id) : null,
      leadFacultyNameAr: r.lead_faculty_name_ar ? String(r.lead_faculty_name_ar) : null,
      leadFacultyNameEn: r.lead_faculty_name_en ? String(r.lead_faculty_name_en) : null,
      eventDate: String(r.event_date),
      startTime: String(r.start_time),
      endTime: String(r.end_time),
      expectedAttendees: Number(r.expected_attendees),
      decreeRef: r.decree_ref ? String(r.decree_ref) : null,
      notes: r.notes ? String(r.notes) : null,
      createdByUserId: String(r.created_by_user_id),
      createdAt: String(r.created_at),
    }));

    const todayIso = new Date().toISOString().slice(0, 10);
    const activeScheduled = schedules.filter((s) => s.status === 'SCHEDULED');

    return {
      rooms,
      schedules,
      summary: {
        totalScheduled: activeScheduled.length,
        upcomingCount: activeScheduled.filter((s) => s.eventDate >= todayIso).length,
        vivaCount: activeScheduled.filter((s) => s.eventType === 'THESIS_VIVA').length,
        comprehensiveCount: activeScheduled.filter((s) => s.eventType === 'COMPREHENSIVE_EXAM').length,
        courseExamCount: activeScheduled.filter((s) => s.eventType === 'COURSE_EXAM').length,
        activeRoomsCount: rooms.filter((r) => r.isActive).length,
      },
    };
  }

  createExamDefenseSchedule(params: {
    eventType: string;
    termCode?: string;
    titleAr: string;
    titleEn?: string;
    roomId: string;
    studentId?: string | null;
    courseId?: string | null;
    leadFacultyUserId?: string | null;
    eventDate: string;
    startTime: string;
    endTime: string;
    expectedAttendees?: number;
    decreeRef?: string;
    notes?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const eventType = stripControlChars(params.eventType) as ScheduledSessionEventType;
    if (!VALID_EVENT_TYPES.includes(eventType)) {
      throw new Decree501Error(
        400,
        'INVALID_SCHEDULE_EVENT_TYPE',
        'نوع الجلسة الامتحانية أو المناقشة غير صالح.',
        'Invalid exam or defense session type.'
      );
    }

    const eventDate = stripControlChars(params.eventDate);
    if (!isValidCalendarDate(eventDate)) {
      throw new Decree501Error(
        400,
        'INVALID_SCHEDULE_DATE',
        'تاريخ الجلسة غير صالح (YYYY-MM-DD).',
        'Session date must be valid (YYYY-MM-DD).'
      );
    }

    const startTime = stripControlChars(params.startTime);
    const endTime = stripControlChars(params.endTime);
    const startMin = parseTimeToMinutes(startTime);
    const endMin = parseTimeToMinutes(endTime);
    if (startMin < 0 || endMin < 0 || endMin <= startMin) {
      throw new Decree501Error(
        400,
        'INVALID_TIME_RANGE',
        'وقت النهاية يجب أن يكون بعد وقت البداية بصيغة HH:MM.',
        'End time must be after start time in HH:MM format.'
      );
    }
    const span = endMin - startMin;
    if (span < 30 || span > 480) {
      throw new Decree501Error(
        400,
        'INVALID_TIME_DURATION',
        'مدة حجز القاعة يجب أن تتراوح بين 30 دقيقة و8 ساعات.',
        'Room booking duration must be between 30 minutes and 8 hours.'
      );
    }

    const room = this.db
      .prepare('SELECT id, name_ar, name_en, capacity, is_virtual, is_active, college_id FROM campus_rooms WHERE id = ?')
      .get(stripControlChars(params.roomId)) as
      | {
          id: string;
          name_ar: string;
          name_en: string;
          capacity: number;
          is_virtual: number;
          is_active: number;
          college_id: string | null;
        }
      | undefined;

    if (!room || room.is_active !== 1) {
      throw new Decree501Error(
        404,
        'ROOM_NOT_FOUND',
        'القاعة المختارة غير موجودة أو غير مفعلة.',
        'Selected room does not exist or is inactive.'
      );
    }

    const expectedAttendees = params.expectedAttendees ?? 15;
    if (
      !Number.isFinite(expectedAttendees) ||
      !Number.isInteger(expectedAttendees) ||
      expectedAttendees < 1 ||
      (room.is_virtual === 0 && expectedAttendees > room.capacity)
    ) {
      throw new Decree501Error(
        400,
        'ROOM_CAPACITY_EXCEEDED',
        `عدد الحضور المتوقع (${expectedAttendees}) يتجاوز سعة القاعة (${room.capacity} مقعد).`,
        `Expected attendees (${expectedAttendees}) exceeds room capacity (${room.capacity}).`
      );
    }

    const titleAr = stripControlChars(params.titleAr);
    const titleEn = stripControlChars(params.titleEn || '') || titleAr;
    if (titleAr.length < 4 || titleAr.length > 200 || titleEn.length > 200) {
      throw new Decree501Error(
        400,
        'INVALID_SCHEDULE_TITLE',
        'يرجى إدخال عنوان الجلسة (4 إلى 200 حرف).',
        'Session title must be between 4 and 200 characters.'
      );
    }

    const studentId = params.studentId ? stripControlChars(params.studentId) : null;
    const courseId = params.courseId ? stripControlChars(params.courseId) : null;
    const leadFacultyUserId = params.leadFacultyUserId
      ? stripControlChars(params.leadFacultyUserId)
      : null;

    let collegeId: string | null = room.college_id;
    let departmentId: string | null = null;
    let thesisId: string | null = null;

    if (studentId) {
      const stu = this.db
        .prepare(
          `SELECT s.id, s.current_state, p.degree_track, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as
        | {
            id: string;
            current_state: StudentLifecycleState;
            degree_track: DegreeTrack;
            department_id: string;
            college_id: string;
          }
        | undefined;
      if (!stu) {
        throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
      }
      if (TERMINAL_STUDENT_STATES.includes(stu.current_state)) {
        throw new Decree501Error(
          423,
          'TERMINAL_STATE_IMMUTABLE',
          'لا يمكن جدولة جلسة لطالب في حالة نهائية مغلقة.',
          'Cannot schedule a session for a student in a terminal state.'
        );
      }
      collegeId = stu.college_id;
      departmentId = stu.department_id;

      if (eventType === 'COMPREHENSIVE_EXAM' && stu.degree_track !== DegreeTrack.DOCTORATE) {
        throw new Decree501Error(
          400,
          'COMP_EXAM_DOCTORAL_ONLY',
          'الامتحان الشامل مخصص لطلبة مسار الدكتوراه فقط وفق القرار 501.',
          'Comprehensive examination scheduling applies to Ph.D. candidates only under Decree 501.'
        );
      }

      if (eventType === 'THESIS_VIVA') {
        const ths = this.db
          .prepare('SELECT id, plagiarism_pct, is_ready_for_defense FROM theses WHERE student_id = ?')
          .get(studentId) as
          | { id: string; plagiarism_pct: number | null; is_ready_for_defense: number }
          | undefined;
        if (!ths) {
          throw new Decree501Error(
            409,
            'THESIS_REQUIRED_FOR_VIVA',
            'يجب تسجيل عنوان الرسالة أولاً قبل جدولة قاعة المناقشة (الفايفا).',
            'Thesis proposal must be registered before booking a Viva room.'
          );
        }
        const maxPlag = getAcademicParameters(this.db).maxPlagiarismPct;
        if (ths.is_ready_for_defense !== 1 || (ths.plagiarism_pct !== null && ths.plagiarism_pct > maxPlag)) {
          throw new Decree501Error(
            409,
            'THESIS_NOT_READY_FOR_VIVA',
            `يجب اجتياز فحص الاستلال (≤ ${maxPlag}%) وتأهيل الرسالة قبل حجز قاعة المناقشة.`,
            `Plagiarism audit (<= ${maxPlag}%) and defense readiness sign-off are required before Viva room scheduling.`
          );
        }
        const members = this.db
          .prepare('SELECT role_label FROM defense_committee_members WHERE thesis_id = ?')
          .all(ths.id) as { role_label: string }[];
        const hasChair = members.some((m) => m.role_label === 'CHAIR');
        const hasExternal = members.some((m) => m.role_label === 'EXTERNAL_EXAMINER');
        if (members.length < 2 || !hasChair || !hasExternal) {
          throw new Decree501Error(
            409,
            'VIVA_COMMITTEE_INCOMPLETE',
            'يشترط القرار 501 تشكيل لجنة المناقشة (رئيس لجنة + ممتحن خارجي) قبل حجز قاعة الفايفا.',
            'Decree 501 requires Chair + External Examiner committee formation before Viva room booking.'
          );
        }
        thesisId = ths.id;
      }
    } else if (eventType === 'THESIS_VIVA') {
      throw new Decree501Error(
        400,
        'STUDENT_REQUIRED_FOR_VIVA',
        'يرجى تحديد الطالب الباحث عند جدولة جلسة مناقشة الفايفا.',
        'A student must be selected when booking a Viva defense session.'
      );
    }

    if (courseId) {
      const course = this.db
        .prepare(
          `SELECT c.id, c.code, c.department_id, d.college_id, COALESCE(c.is_archived, 0) as is_archived
           FROM courses c
           JOIN departments d ON d.id = c.department_id
           WHERE c.id = ?`
        )
        .get(courseId) as
        | { id: string; code: string; department_id: string; college_id: string; is_archived: number }
        | undefined;
      if (!course) {
        throw new Decree501Error(404, 'COURSE_NOT_FOUND', 'المقرر المحدد غير موجود.', 'Selected course not found.');
      }
      if (Number(course.is_archived) === 1) {
        throw new Decree501Error(
          409,
          'COURSE_ARCHIVED',
          `لا يمكن جدولة جلسة لمقرر مؤرشف (${course.code}).`,
          `Cannot schedule a session for an archived course (${course.code}).`
        );
      }
      if (!departmentId) departmentId = course.department_id;
      if (!collegeId) collegeId = course.college_id;
    }

    if (leadFacultyUserId) {
      const fac = this.db.prepare('SELECT id FROM users WHERE id = ?').get(leadFacultyUserId);
      if (!fac) {
        throw new Decree501Error(
          404,
          'FACULTY_NOT_FOUND',
          'عضو هيئة التدريس / الممتحن المحدد غير موجود.',
          'Specified lead faculty member not found.'
        );
      }
    }

    const conflicts = this.detectScheduleConflicts({
      roomId: room.id,
      eventDate,
      startTime,
      endTime,
      studentId,
      thesisId,
      leadFacultyUserId,
    });

    if (conflicts.length > 0) {
      const first = conflicts[0];
      const memberAr = first.conflictingMemberNameAr || 'عضو لجنة المناقشة';
      const memberEn = first.conflictingMemberNameEn || 'Defense committee member';
      const reasonAr =
        first.conflictType === 'ROOM'
          ? `تعارض حجز القاعة (${first.roomNameAr}) مع "${first.conflictingTitleAr}" من ${first.startTime} إلى ${first.endTime}.`
          : first.conflictType === 'STUDENT'
            ? `تعارض جدول الطالب في نفس التوقيت (${first.startTime}–${first.endTime}) مع "${first.conflictingTitleAr}".`
            : first.conflictType === 'COMMITTEE_MEMBER'
              ? `تعارض جدول عضو اللجنة (${memberAr}) في نفس التوقيت (${first.startTime}–${first.endTime}) مع "${first.conflictingTitleAr}".`
              : `تعارض جدول عضو هيئة التدريس / المراقب (${first.startTime}–${first.endTime}) مع "${first.conflictingTitleAr}".`;
      const reasonEn =
        first.conflictType === 'ROOM'
          ? `Room conflict in ${first.roomNameEn} with "${first.conflictingTitleEn}" (${first.startTime}–${first.endTime}).`
          : first.conflictType === 'STUDENT'
            ? `Student schedule conflict (${first.startTime}–${first.endTime}) with "${first.conflictingTitleEn}".`
            : first.conflictType === 'COMMITTEE_MEMBER'
              ? `Committee member (${memberEn}) schedule conflict (${first.startTime}–${first.endTime}) with "${first.conflictingTitleEn}".`
              : `Faculty/proctor schedule conflict (${first.startTime}–${first.endTime}) with "${first.conflictingTitleEn}".`;

      throw new Decree501Error(409, 'SCHEDULE_CONFLICT', reasonAr, reasonEn);
    }

    const id = `eds-${crypto.randomUUID().slice(0, 10)}`;
    const termCode = stripControlChars(params.termCode || '') || null;
    const decreeRef = stripControlChars(params.decreeRef || '') || 'Decree-501-Room-Schedule';
    const notes = stripControlChars(params.notes || '') || null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO exam_defense_schedules (
            id, event_type, status, term_code, title_ar, title_en, room_id,
            college_id, department_id, student_id, thesis_id, course_id,
            lead_faculty_user_id, event_date, start_time, end_time,
            expected_attendees, decree_ref, notes, created_by_user_id
          ) VALUES (?, ?, 'SCHEDULED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          eventType,
          termCode,
          titleAr,
          titleEn,
          room.id,
          collegeId,
          departmentId,
          studentId,
          thesisId,
          courseId,
          leadFacultyUserId,
          eventDate,
          startTime,
          endTime,
          expectedAttendees,
          decreeRef,
          notes,
          params.actorUserId
        );

      if (thesisId) {
        this.db
          .prepare('UPDATE theses SET defense_date = ?, defense_venue = ?, decree_ref = ? WHERE id = ?')
          .run(eventDate, `${room.name_ar} (${startTime}–${endTime})`, decreeRef, thesisId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CREATE_EXAM_DEFENSE_SCHEDULE',
        entityType: 'ExamDefenseSchedule',
        entityId: id,
        newValues: {
          eventType,
          roomId: room.id,
          studentId,
          eventDate,
          startTime,
          endTime,
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    const workspace = this.getExamDefenseWorkspace();
    return {
      schedule: workspace.schedules.find((s) => s.id === id)!,
      workspace,
    };
  }

  updateExamDefenseSchedule(params: {
    scheduleId: string;
    status?: ScheduledSessionStatus;
    roomId?: string;
    eventDate?: string;
    startTime?: string;
    endTime?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const existing = this.db
      .prepare('SELECT * FROM exam_defense_schedules WHERE id = ?')
      .get(params.scheduleId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'SCHEDULE_NOT_FOUND',
        'حجز الجلسة غير موجود.',
        'Schedule record not found.'
      );
    }

    const nextStatus = (params.status || String(existing.status)) as ScheduledSessionStatus;
    if (!['SCHEDULED', 'COMPLETED', 'CANCELLED'].includes(nextStatus)) {
      throw new Decree501Error(400, 'INVALID_SCHEDULE_STATUS', 'حالة الحجز غير صالحة.', 'Invalid schedule status.');
    }

    const nextRoomId = params.roomId ? stripControlChars(params.roomId) : String(existing.room_id);
    const nextDate = params.eventDate ? stripControlChars(params.eventDate) : String(existing.event_date);
    const nextStart = params.startTime ? stripControlChars(params.startTime) : String(existing.start_time);
    const nextEnd = params.endTime ? stripControlChars(params.endTime) : String(existing.end_time);

    if (!isValidCalendarDate(nextDate)) {
      throw new Decree501Error(400, 'INVALID_SCHEDULE_DATE', 'تاريخ الجلسة غير صالح.', 'Invalid schedule date.');
    }
    const startMin = parseTimeToMinutes(nextStart);
    const endMin = parseTimeToMinutes(nextEnd);
    if (startMin < 0 || endMin <= startMin || endMin - startMin < 30) {
      throw new Decree501Error(400, 'INVALID_TIME_RANGE', 'الفترة الزمنية غير صالحة.', 'Invalid time slot.');
    }

    if (nextStatus === 'SCHEDULED') {
      const conflicts = this.detectScheduleConflicts({
        roomId: nextRoomId,
        eventDate: nextDate,
        startTime: nextStart,
        endTime: nextEnd,
        studentId: existing.student_id ? String(existing.student_id) : null,
        thesisId: existing.thesis_id ? String(existing.thesis_id) : null,
        leadFacultyUserId: existing.lead_faculty_user_id ? String(existing.lead_faculty_user_id) : null,
        excludeScheduleId: String(existing.id),
      });
      if (conflicts.length > 0) {
        const first = conflicts[0];
        throw new Decree501Error(
          409,
          'SCHEDULE_CONFLICT',
          first.conflictType === 'COMMITTEE_MEMBER'
            ? `تعارض جدول عضو اللجنة (${first.conflictingMemberNameAr || 'عضو لجنة'}) مع "${first.conflictingTitleAr}" (${first.startTime}–${first.endTime}).`
            : `تعارض زمني مع "${first.conflictingTitleAr}" (${first.startTime}–${first.endTime}).`,
          first.conflictType === 'COMMITTEE_MEMBER'
            ? `Committee member (${first.conflictingMemberNameEn || 'Committee member'}) schedule conflict with "${first.conflictingTitleEn}" (${first.startTime}–${first.endTime}).`
            : `Time conflict with "${first.conflictingTitleEn}" (${first.startTime}–${first.endTime}).`
        );
      }
    }

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE exam_defense_schedules
           SET status = ?, room_id = ?, event_date = ?, start_time = ?, end_time = ?
           WHERE id = ?`
        )
        .run(nextStatus, nextRoomId, nextDate, nextStart, nextEnd, existing.id);

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'UPDATE_EXAM_DEFENSE_SCHEDULE',
        entityType: 'ExamDefenseSchedule',
        entityId: String(existing.id),
        oldValues: {
          status: existing.status,
          roomId: existing.room_id,
          eventDate: existing.event_date,
          startTime: existing.start_time,
          endTime: existing.end_time,
        },
        newValues: {
          status: nextStatus,
          roomId: nextRoomId,
          eventDate: nextDate,
          startTime: nextStart,
          endTime: nextEnd,
        },
        decreeRef: 'Decree-501-Room-Schedule',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getExamDefenseWorkspace();
  }
}
