import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  AcademicTermRecord,
  AcademicTermSeason,
  AcademicTermStatus,
  AcademicTermWorkspaceResponse,
  RoleCode,
  TermMilestonePillar,
  TermReadinessReport,
  TermWindowEvaluation,
  TermWindowOverrideRecord,
  TermWindowType,
  WindowPhaseStatus,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { Decree501Error } from './decree501.service';

export interface AcademicTermRow {
  id: string;
  code: string;
  academic_year: string;
  season: AcademicTermSeason;
  label_ar: string;
  label_en: string;
  sort_order: number;
  status: AcademicTermStatus;
  is_current: number;
  start_date: string;
  end_date: string;
  admissions_start: string;
  admissions_end: string;
  registration_start: string;
  registration_end: string;
  add_drop_end: string;
  suspension_deadline: string;
  withdrawal_deadline: string;
  classes_start: string;
  classes_end: string;
  attendance_finalize_deadline: string;
  final_exams_start: string;
  final_exams_end: string;
  grade_entry_deadline: string;
  grade_lock_deadline: string;
  periodic_report_start: string;
  periodic_report_end: string;
  defense_scheduling_deadline: string;
  decree_ref: string | null;
  notes: string | null;
  closed_at: string | null;
  closed_by_user_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface TermCalendarInput {
  code?: string;
  academicYear: string;
  season: AcademicTermSeason;
  labelAr: string;
  labelEn: string;
  startDate: string;
  endDate: string;
  admissionsStart: string;
  admissionsEnd: string;
  registrationStart: string;
  registrationEnd: string;
  addDropEnd: string;
  suspensionDeadline: string;
  withdrawalDeadline: string;
  classesStart: string;
  classesEnd: string;
  attendanceFinalizeDeadline: string;
  finalExamsStart: string;
  finalExamsEnd: string;
  gradeEntryDeadline: string;
  gradeLockDeadline: string;
  periodicReportStart: string;
  periodicReportEnd: string;
  defenseSchedulingDeadline: string;
  decreeRef?: string | null;
  notes?: string | null;
  initialStatus?: AcademicTermStatus;
  setAsCurrent?: boolean;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TERM_CODE_RE = /^[A-Z0-9-]{4,32}$/;

const VALID_SEASONS = new Set<AcademicTermSeason>(['FALL', 'SPRING', 'SUMMER']);
const VALID_STATUSES = new Set<AcademicTermStatus>([
  'PLANNING',
  'ADMISSIONS_OPEN',
  'REGISTRATION_OPEN',
  'IN_PROGRESS',
  'EXAMS_GRADING',
  'CLOSED',
  'ARCHIVED',
]);

export const TERM_ALLOWED_TRANSITIONS: Record<AcademicTermStatus, AcademicTermStatus[]> = {
  PLANNING: ['ADMISSIONS_OPEN', 'REGISTRATION_OPEN', 'IN_PROGRESS'],
  ADMISSIONS_OPEN: ['PLANNING', 'REGISTRATION_OPEN', 'IN_PROGRESS', 'CLOSED'],
  REGISTRATION_OPEN: ['ADMISSIONS_OPEN', 'IN_PROGRESS', 'EXAMS_GRADING', 'CLOSED'],
  IN_PROGRESS: ['REGISTRATION_OPEN', 'EXAMS_GRADING', 'CLOSED'],
  EXAMS_GRADING: ['IN_PROGRESS', 'CLOSED'],
  CLOSED: ['ARCHIVED'],
  ARCHIVED: [],
};

interface WindowRuleSpec {
  pillar: TermMilestonePillar;
  labelAr: string;
  labelEn: string;
  allowedStatuses: AcademicTermStatus[];
  getRange: (row: AcademicTermRow) => { startDate: string; endDate: string };
}

export const TERM_WINDOW_RULES: Record<TermWindowType, WindowRuleSpec> = {
  ADMISSIONS: {
    pillar: 'ADMISSIONS_REGISTRATION',
    labelAr: 'نافذة القبول الإلكتروني',
    labelEn: 'Online Admissions Intake',
    allowedStatuses: ['ADMISSIONS_OPEN', 'REGISTRATION_OPEN', 'IN_PROGRESS'],
    getRange: (r) => ({ startDate: r.admissions_start, endDate: r.admissions_end }),
  },
  REGISTRATION: {
    pillar: 'ADMISSIONS_REGISTRATION',
    labelAr: 'نافذة تسجيل المقررات',
    labelEn: 'Course Registration Window',
    allowedStatuses: ['REGISTRATION_OPEN', 'IN_PROGRESS'],
    getRange: (r) => ({ startDate: r.registration_start, endDate: r.registration_end }),
  },
  ADD_DROP: {
    pillar: 'ADMISSIONS_REGISTRATION',
    labelAr: 'نافذة الإضافة والسحب للمقررات',
    labelEn: 'Course Add / Drop Window',
    allowedStatuses: ['REGISTRATION_OPEN', 'IN_PROGRESS'],
    getRange: (r) => ({ startDate: r.registration_start, endDate: r.add_drop_end }),
  },
  SUSPENSION: {
    pillar: 'SUSPENSION_WITHDRAWAL',
    labelAr: 'المهلة النظامية لإيقاف القيد الفصلي',
    labelEn: 'Semester Suspension Petition Deadline',
    allowedStatuses: ['REGISTRATION_OPEN', 'IN_PROGRESS'],
    getRange: (r) => ({ startDate: r.start_date, endDate: r.suspension_deadline }),
  },
  WITHDRAWAL: {
    pillar: 'SUSPENSION_WITHDRAWAL',
    labelAr: 'المهلة النظامية لسحب الملف',
    labelEn: 'Permanent Withdrawal Deadline',
    allowedStatuses: ['ADMISSIONS_OPEN', 'REGISTRATION_OPEN', 'IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.start_date, endDate: r.withdrawal_deadline }),
  },
  ATTENDANCE_MANAGE: {
    pillar: 'ATTENDANCE_GRADING',
    labelAr: 'نافذة رصد واعتماد الحضور الذكي',
    labelEn: 'Smart Attendance Session & Finalize Window',
    allowedStatuses: ['IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.classes_start, endDate: r.attendance_finalize_deadline }),
  },
  GRADE_ENTRY: {
    pillar: 'ATTENDANCE_GRADING',
    labelAr: 'نافذة رصد واعتماد الدرجات (الأستاذ / القسم)',
    labelEn: 'Grade Entry & Department Approval Window',
    allowedStatuses: ['IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.classes_start, endDate: r.grade_entry_deadline }),
  },
  GRADE_LOCK: {
    pillar: 'ATTENDANCE_GRADING',
    labelAr: 'نافذة القفل النهائي للدرجات بالكلية',
    labelEn: 'College Final Grade Lock Window',
    allowedStatuses: ['IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.classes_start, endDate: r.grade_lock_deadline }),
  },
  PERIODIC_REPORT: {
    pillar: 'THESIS_DEFENSE',
    labelAr: 'نافذة تقارير المتابعة الدورية للرسائل',
    labelEn: 'Periodic Thesis Progress Report Window',
    allowedStatuses: ['IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.periodic_report_start, endDate: r.periodic_report_end }),
  },
  DEFENSE_SCHEDULE: {
    pillar: 'THESIS_DEFENSE',
    labelAr: 'مهلة جدولة المناقشات وتشكيل اللجان',
    labelEn: 'Thesis Defense Scheduling Deadline',
    allowedStatuses: ['REGISTRATION_OPEN', 'IN_PROGRESS', 'EXAMS_GRADING'],
    getRange: (r) => ({ startDate: r.start_date, endDate: r.defense_scheduling_deadline }),
  },
};

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function diffDays(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function computeSortOrder(academicYear: string, season: AcademicTermSeason, startDate: string): number {
  const yearMatch = academicYear.match(/^(\d{4})/);
  const baseYear = yearMatch ? Number(yearMatch[1]) : Number(startDate.slice(0, 4)) || 2026;
  const seasonOffset = season === 'SPRING' ? 1 : season === 'SUMMER' ? 2 : 3;
  return baseYear * 10 + seasonOffset;
}

function assertValidIsoDate(val: unknown, fieldLabelAr: string, fieldLabelEn: string): string {
  if (typeof val !== 'string' || !ISO_DATE_RE.test(val.trim())) {
    throw new Decree501Error(
      400,
      'INVALID_DATE_FORMAT',
      `صيغة التاريخ غير صالحة لحقل (${fieldLabelAr}) — يجب أن تكون YYYY-MM-DD.`,
      `Invalid ISO date format for ${fieldLabelEn} (expected YYYY-MM-DD).`
    );
  }
  const trimmed = val.trim();
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  if (Number.isNaN(parsed)) {
    throw new Decree501Error(
      400,
      'INVALID_DATE_VALUE',
      `قيمة التاريخ غير صحيحة لحقل (${fieldLabelAr}).`,
      `Invalid calendar date value for ${fieldLabelEn}.`
    );
  }
  return trimmed;
}

export function validateTermCalendarDates(input: TermCalendarInput): TermCalendarInput {
  if (!VALID_SEASONS.has(input.season)) {
    throw new Decree501Error(
      400,
      'INVALID_TERM_SEASON',
      'نوع الفصل الدراسي يجب أن يكون خريف (FALL) أو ربيع (SPRING) أو صيف (SUMMER).',
      'Academic term season must be FALL, SPRING, or SUMMER.'
    );
  }

  const academicYear = String(input.academicYear || '').trim();
  if (!/^\d{4}(-\d{4})?$/.test(academicYear)) {
    throw new Decree501Error(
      400,
      'INVALID_ACADEMIC_YEAR',
      'صيغة العام الجامعي غير صالحة (مثال: 2026-2027).',
      'Invalid academic year format (expected YYYY-YYYY, e.g., 2026-2027).'
    );
  }

  const labelAr = String(input.labelAr || '').trim();
  const labelEn = String(input.labelEn || '').trim();
  if (labelAr.length < 4 || labelEn.length < 4) {
    throw new Decree501Error(
      400,
      'INVALID_TERM_LABELS',
      'يرجى إدخال اسم الفصل الدراسي باللغتين العربية والإنجليزية (4 أحرف فأكثر).',
      'Arabic and English term labels (at least 4 characters each) are required.'
    );
  }

  const startDate = assertValidIsoDate(input.startDate, 'بداية الفصل', 'Term Start Date');
  const endDate = assertValidIsoDate(input.endDate, 'نهاية الفصل', 'Term End Date');
  const admissionsStart = assertValidIsoDate(input.admissionsStart, 'بدء القبول', 'Admissions Start');
  const admissionsEnd = assertValidIsoDate(input.admissionsEnd, 'انتهاء القبول', 'Admissions End');
  const registrationStart = assertValidIsoDate(
    input.registrationStart,
    'بدء التسجيل',
    'Registration Start'
  );
  const registrationEnd = assertValidIsoDate(
    input.registrationEnd,
    'انتهاء التسجيل',
    'Registration End'
  );
  const addDropEnd = assertValidIsoDate(input.addDropEnd, 'نهاية الإضافة والسحب', 'Add/Drop End');
  const suspensionDeadline = assertValidIsoDate(
    input.suspensionDeadline,
    'آخر موعد لإيقاف القيد',
    'Suspension Deadline'
  );
  const withdrawalDeadline = assertValidIsoDate(
    input.withdrawalDeadline,
    'آخر موعد لسحب الملف',
    'Withdrawal Deadline'
  );
  const classesStart = assertValidIsoDate(input.classesStart, 'بدء الدراسة', 'Classes Start');
  const classesEnd = assertValidIsoDate(input.classesEnd, 'انتهاء الدراسة', 'Classes End');
  const attendanceFinalizeDeadline = assertValidIsoDate(
    input.attendanceFinalizeDeadline,
    'مهلة اعتماد الحضور',
    'Attendance Finalize Deadline'
  );
  const finalExamsStart = assertValidIsoDate(
    input.finalExamsStart,
    'بدء الامتحانات النهائية',
    'Final Exams Start'
  );
  const finalExamsEnd = assertValidIsoDate(
    input.finalExamsEnd,
    'انتهاء الامتحانات النهائية',
    'Final Exams End'
  );
  const gradeEntryDeadline = assertValidIsoDate(
    input.gradeEntryDeadline,
    'مهلة رصد الدرجات',
    'Grade Entry Deadline'
  );
  const gradeLockDeadline = assertValidIsoDate(
    input.gradeLockDeadline,
    'مهلة القفل النهائي للدرجات',
    'Grade Lock Deadline'
  );
  const periodicReportStart = assertValidIsoDate(
    input.periodicReportStart,
    'بدء تقارير المتابعة الدورية',
    'Periodic Report Start'
  );
  const periodicReportEnd = assertValidIsoDate(
    input.periodicReportEnd,
    'انتهاء تقارير المتابعة الدورية',
    'Periodic Report End'
  );
  const defenseSchedulingDeadline = assertValidIsoDate(
    input.defenseSchedulingDeadline,
    'مهلة جدولة المناقشات',
    'Defense Scheduling Deadline'
  );

  const checks: Array<[boolean, string, string]> = [
    [startDate < endDate, 'يجب أن يسبق تاريخ بداية الفصل تاريخ نهايته.', 'Term start date must precede term end date.'],
    [admissionsStart <= admissionsEnd, 'تاريخ بدء القبول يجب أن يسبق تاريخ انتهائه.', 'Admissions start must not follow admissions end.'],
    [registrationStart <= registrationEnd, 'تاريخ بدء التسجيل يجب أن يسبق تاريخ انتهائه.', 'Registration start must not follow registration end.'],
    [registrationEnd <= addDropEnd, 'نهاية الإضافة والسحب يجب أن توافق أو تلي نهاية التسجيل.', 'Add/Drop end must be on or after registration end.'],
    [classesStart <= classesEnd, 'بدء الدراسة يجب أن يسبق انتهاء الدراسة.', 'Classes start must precede classes end.'],
    [classesStart <= suspensionDeadline && suspensionDeadline <= endDate, 'مهلة إيقاف القيد يجب أن تقع بين بدء الدراسة ونهاية الفصل.', 'Suspension deadline must fall between classes start and term end.'],
    [classesStart <= withdrawalDeadline && withdrawalDeadline <= endDate, 'مهلة سحب الملف يجب أن تقع بين بدء الدراسة ونهاية الفصل.', 'Withdrawal deadline must fall between classes start and term end.'],
    [classesStart <= attendanceFinalizeDeadline && attendanceFinalizeDeadline <= endDate, 'مهلة اعتماد الحضور يجب أن تقع ضمن نطاق الفصل الدراسي.', 'Attendance finalize deadline must fall within term bounds.'],
    [classesEnd <= finalExamsStart && finalExamsStart <= finalExamsEnd && finalExamsEnd <= endDate, 'تسلسل تواريخ نهاية الدراسة والامتحانات النهائية غير متناسق.', 'Classes end, final exams start, final exams end, and term end must follow chronological order.'],
    [classesStart <= gradeEntryDeadline && gradeEntryDeadline <= gradeLockDeadline && gradeLockDeadline <= endDate, 'مهلة القفل النهائي للدرجات يجب أن تلي مهلة الرصد وتقع قبل نهاية الفصل.', 'Grade lock deadline must follow grade entry deadline and precede or equal term end.'],
    [periodicReportStart <= periodicReportEnd && periodicReportEnd <= endDate, 'نافذة تقارير المتابعة الدورية غير متناسقة مع حدود الفصل.', 'Periodic report window dates must be ordered and within term end.'],
    [startDate <= defenseSchedulingDeadline && defenseSchedulingDeadline <= endDate, 'مهلة جدولة المناقشات يجب أن تقع ضمن نطاق الفصل.', 'Defense scheduling deadline must fall within term bounds.'],
  ];

  for (const [ok, msgAr, msgEn] of checks) {
    if (!ok) {
      throw new Decree501Error(400, 'CHRONOLOGICAL_CALENDAR_CONFLICT', msgAr, msgEn);
    }
  }

  return {
    ...input,
    academicYear,
    labelAr,
    labelEn,
    startDate,
    endDate,
    admissionsStart,
    admissionsEnd,
    registrationStart,
    registrationEnd,
    addDropEnd,
    suspensionDeadline,
    withdrawalDeadline,
    classesStart,
    classesEnd,
    attendanceFinalizeDeadline,
    finalExamsStart,
    finalExamsEnd,
    gradeEntryDeadline,
    gradeLockDeadline,
    periodicReportStart,
    periodicReportEnd,
    defenseSchedulingDeadline,
  };
}

export class AcademicTermService {
  constructor(private readonly db: Database.Database) {}

  resolveTerm(termCodeOrId: string): AcademicTermRow | undefined {
    const clean = termCodeOrId.trim();
    if (!clean) return undefined;
    return this.db
      .prepare(
        `SELECT * FROM academic_terms
         WHERE id = ?
            OR UPPER(code) = UPPER(?)
            OR label_ar = ?
            OR LOWER(label_en) = LOWER(?)
         LIMIT 1`
      )
      .get(clean, clean, clean, clean) as AcademicTermRow | undefined;
  }

  getCurrentActiveTerm(): AcademicTermRow | undefined {
    const flagged = this.db
      .prepare('SELECT * FROM academic_terms WHERE is_current = 1 LIMIT 1')
      .get() as AcademicTermRow | undefined;
    if (flagged) return flagged;
    return this.db
      .prepare(
        `SELECT * FROM academic_terms
         WHERE status NOT IN ('CLOSED', 'ARCHIVED')
         ORDER BY sort_order DESC
         LIMIT 1`
      )
      .get() as AcademicTermRow | undefined;
  }

  private getActiveOverridesForTerm(termId: string): Array<{
    window_type: TermWindowType;
    target_id: string | null;
    expires_at: string;
  }> {
    return this.db
      .prepare(
        `SELECT window_type, target_id, expires_at
         FROM term_window_overrides
         WHERE term_id = ?
           AND revoked_at IS NULL
           AND datetime(expires_at) > datetime('now')`
      )
      .all(termId) as Array<{
      window_type: TermWindowType;
      target_id: string | null;
      expires_at: string;
    }>;
  }

  evaluateTermWindows(
    row: AcademicTermRow,
    overrides: Array<{ window_type: TermWindowType; target_id: string | null }>,
    serverDate: string = todayIsoDate()
  ): TermWindowEvaluation[] {
    const windowTypes = Object.keys(TERM_WINDOW_RULES) as TermWindowType[];
    return windowTypes.map((windowType) => {
      const rule = TERM_WINDOW_RULES[windowType];
      const { startDate, endDate } = rule.getRange(row);
      const statusAllowed = rule.allowedStatuses.includes(row.status);
      const dateOpen = serverDate >= startDate && serverDate <= endDate;
      const overrideActive = overrides.some((o) => o.window_type === windowType);
      const isOpen = overrideActive || (statusAllowed && dateOpen);

      let phase: WindowPhaseStatus = 'CLOSED';
      let daysRemaining: number | null = null;
      let daysUntilStart: number | null = null;

      if (overrideActive) {
        phase = 'OPEN';
        daysRemaining = Math.max(0, diffDays(serverDate, endDate));
      } else if (row.status === 'CLOSED' || row.status === 'ARCHIVED') {
        phase = 'CLOSED';
      } else if (serverDate < startDate) {
        phase = 'UPCOMING';
        daysUntilStart = diffDays(serverDate, startDate);
      } else if (serverDate > endDate) {
        phase = 'CLOSED';
      } else if (!statusAllowed) {
        // Date is within range, check if term is earlier than allowedStatuses or past them
        const order: AcademicTermStatus[] = [
          'PLANNING',
          'ADMISSIONS_OPEN',
          'REGISTRATION_OPEN',
          'IN_PROGRESS',
          'EXAMS_GRADING',
          'CLOSED',
          'ARCHIVED',
        ];
        const currentIdx = order.indexOf(row.status);
        const minAllowedIdx = Math.min(...rule.allowedStatuses.map((s) => order.indexOf(s)));
        phase = currentIdx < minAllowedIdx ? 'UPCOMING' : 'CLOSED';
      } else {
        daysRemaining = diffDays(serverDate, endDate);
        phase = daysRemaining <= 7 ? 'CLOSING_SOON' : 'OPEN';
      }

      return {
        windowType,
        pillar: rule.pillar,
        labelAr: rule.labelAr,
        labelEn: rule.labelEn,
        startDate,
        endDate,
        allowedStatuses: rule.allowedStatuses,
        statusAllowed,
        dateOpen,
        overrideActive,
        isOpen,
        phase,
        daysRemaining,
        daysUntilStart,
      };
    });
  }

  private formatTermRow(row: AcademicTermRow, serverDate = todayIsoDate()): AcademicTermRecord {
    const overrides = this.getActiveOverridesForTerm(row.id);
    const windows = this.evaluateTermWindows(row, overrides, serverDate);
    return {
      id: row.id,
      code: row.code,
      academicYear: row.academic_year,
      season: row.season,
      labelAr: row.label_ar,
      labelEn: row.label_en,
      sortOrder: Number(row.sort_order),
      status: row.status,
      isCurrent: Boolean(row.is_current),
      startDate: row.start_date,
      endDate: row.end_date,
      admissionsStart: row.admissions_start,
      admissionsEnd: row.admissions_end,
      registrationStart: row.registration_start,
      registrationEnd: row.registration_end,
      addDropEnd: row.add_drop_end,
      suspensionDeadline: row.suspension_deadline,
      withdrawalDeadline: row.withdrawal_deadline,
      classesStart: row.classes_start,
      classesEnd: row.classes_end,
      attendanceFinalizeDeadline: row.attendance_finalize_deadline,
      finalExamsStart: row.final_exams_start,
      finalExamsEnd: row.final_exams_end,
      gradeEntryDeadline: row.grade_entry_deadline,
      gradeLockDeadline: row.grade_lock_deadline,
      periodicReportStart: row.periodic_report_start,
      periodicReportEnd: row.periodic_report_end,
      defenseSchedulingDeadline: row.defense_scheduling_deadline,
      decreeRef: row.decree_ref,
      notes: row.notes,
      closedAt: row.closed_at,
      closedByUserId: row.closed_by_user_id,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      windows,
      activeOverridesCount: overrides.length,
    };
  }

  /**
   * Central Strict Lifecycle & Calendar Window Enforcement Guard.
   * Rejects out-of-window mutations with HTTP 409 unless an active Decree-backed
   * window override exists for that term/window/target.
   */
  assertTermWindowOpen(params: {
    termCode?: string | null;
    windowType: TermWindowType;
    targetId?: string | null;
    requireCataloguedTerm?: boolean;
  }): { enforced: boolean; overridden: boolean; term: AcademicTermRow | null } {
    const rawTerm = params.termCode?.trim() || '';
    const term = rawTerm ? this.resolveTerm(rawTerm) : this.getCurrentActiveTerm();

    if (!term) {
      if (params.requireCataloguedTerm) {
        throw new Decree501Error(
          400,
          'UNKNOWN_ACADEMIC_TERM',
          `الفصل الدراسي (${rawTerm || 'الحالي'}) غير معرّف في منظومة التقويم الأكاديمي.`,
          `Academic term (${rawTerm || 'current'}) is not defined in the Academic Calendar.`
        );
      }
      return { enforced: false, overridden: false, term: null };
    }

    // Check active non-revoked overrides for this term + windowType (+ optional targetId)
    const activeOverride = params.targetId
      ? (this.db
          .prepare(
            `SELECT id FROM term_window_overrides
             WHERE term_id = ?
               AND window_type = ?
               AND (target_id IS NULL OR target_id = ?)
               AND revoked_at IS NULL
               AND datetime(expires_at) > datetime('now')
             LIMIT 1`
          )
          .get(term.id, params.windowType, params.targetId) as { id: string } | undefined)
      : (this.db
          .prepare(
            `SELECT id FROM term_window_overrides
             WHERE term_id = ?
               AND window_type = ?
               AND target_id IS NULL
               AND revoked_at IS NULL
               AND datetime(expires_at) > datetime('now')
             LIMIT 1`
          )
          .get(term.id, params.windowType) as { id: string } | undefined);

    if (activeOverride) {
      return { enforced: true, overridden: true, term };
    }

    const rule = TERM_WINDOW_RULES[params.windowType];
    const { startDate, endDate } = rule.getRange(term);
    const today = todayIsoDate();

    if (!rule.allowedStatuses.includes(term.status)) {
      throw new Decree501Error(
        409,
        'TERM_STATUS_BLOCKED',
        `تم إغلاق "${rule.labelAr}" لفصل (${term.label_ar}) لأن حالة الفصل الحالية هي (${term.status}).`,
        `Action blocked: "${rule.labelEn}" is closed for ${term.label_en} while term status is ${term.status}.`
      );
    }

    if (today < startDate || today > endDate) {
      throw new Decree501Error(
        409,
        'TERM_WINDOW_CLOSED',
        `خارج النطاق الزمني المعتمد لـ "${rule.labelAr}" في فصل (${term.label_ar}) [${startDate} إلى ${endDate}]. يمكن طلب استثناء بقرار من القيادة الأكاديمية.`,
        `Outside calendar window for "${rule.labelEn}" in ${term.label_en} (${startDate} to ${endDate}). An audited Decree override is required.`
      );
    }

    return { enforced: true, overridden: false, term };
  }

  getTermReadiness(termIdOrCode: string): TermReadinessReport {
    const term = this.resolveTerm(termIdOrCode);
    if (!term) {
      throw new Decree501Error(
        404,
        'TERM_NOT_FOUND',
        'الفصل الدراسي غير موجود.',
        'Academic term not found.'
      );
    }

    const keys = [term.code, term.label_ar, term.label_en];

    const gradeStats = this.db
      .prepare(
        `SELECT
           SUM(CASE WHEN g.status = 'DRAFT' THEN 1 ELSE 0 END) as draft_cnt,
           SUM(CASE WHEN g.status = 'SUBMITTED_BY_INSTRUCTOR' THEN 1 ELSE 0 END) as submitted_cnt,
           SUM(CASE WHEN g.status = 'APPROVED_BY_DEPT' THEN 1 ELSE 0 END) as dept_cnt
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         WHERE ce.term_code IN (?, ?, ?)`
      )
      .get(...keys) as {
      draft_cnt: number | null;
      submitted_cnt: number | null;
      dept_cnt: number | null;
    };

    const openSessionsRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt FROM attendance_sessions
         WHERE term_code IN (?, ?, ?) AND status = 'OPEN'`
      )
      .get(...keys) as { cnt: number };

    const pendingExcusesRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         WHERE s.term_code IN (?, ?, ?) AND er.status = 'PENDING'`
      )
      .get(...keys) as { cnt: number };

    const pendingRequestsRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM student_requests
         WHERE status = 'PENDING' AND ? = 1`
      )
      .get(term.is_current ? 1 : 0) as { cnt: number };

    const draftGradesCount = Number(gradeStats?.draft_cnt ?? 0);
    const submittedGradesCount = Number(gradeStats?.submitted_cnt ?? 0);
    const deptApprovedGradesCount = Number(gradeStats?.dept_cnt ?? 0);
    const openAttendanceSessionsCount = Number(openSessionsRow?.cnt ?? 0);
    const pendingExcuseRequestsCount = Number(pendingExcusesRow?.cnt ?? 0);
    const pendingStudentRequestsCount = Number(pendingRequestsRow?.cnt ?? 0);

    const totalBlockers =
      draftGradesCount +
      submittedGradesCount +
      deptApprovedGradesCount +
      openAttendanceSessionsCount +
      pendingExcuseRequestsCount;

    return {
      termId: term.id,
      termCode: term.code,
      labelAr: term.label_ar,
      labelEn: term.label_en,
      canCleanClose: totalBlockers === 0,
      draftGradesCount,
      submittedGradesCount,
      deptApprovedGradesCount,
      openAttendanceSessionsCount,
      pendingExcuseRequestsCount,
      pendingStudentRequestsCount,
      totalBlockers,
    };
  }

  listWorkspace(filters?: {
    academicYear?: string;
    season?: string;
    status?: string;
    q?: string;
  }): AcademicTermWorkspaceResponse {
    const serverDate = todayIsoDate();
    const allRows = this.db
      .prepare('SELECT * FROM academic_terms ORDER BY sort_order DESC, start_date DESC')
      .all() as AcademicTermRow[];

    const allFormatted = allRows.map((r) => this.formatTermRow(r, serverDate));
    const currentTerm =
      allFormatted.find((t) => t.isCurrent) ??
      allFormatted.find((t) => t.status !== 'CLOSED' && t.status !== 'ARCHIVED') ??
      null;

    const cleanQ = (filters?.q || '').trim().toLowerCase();
    const filteredTerms = allFormatted.filter((t) => {
      if (filters?.academicYear && t.academicYear !== filters.academicYear) return false;
      if (filters?.season && t.season !== filters.season) return false;
      if (filters?.status && t.status !== filters.status) return false;
      if (!cleanQ) return true;
      return (
        t.code.toLowerCase().includes(cleanQ) ||
        t.labelAr.toLowerCase().includes(cleanQ) ||
        t.labelEn.toLowerCase().includes(cleanQ) ||
        t.academicYear.toLowerCase().includes(cleanQ)
      );
    });

    const overrideRows = this.db
      .prepare(
        `SELECT o.*, at.code as term_code, at.label_ar as term_label_ar, at.label_en as term_label_en,
                u.full_name_ar as granted_by_name_ar, u.full_name_en as granted_by_name_en
         FROM term_window_overrides o
         JOIN academic_terms at ON at.id = o.term_id
         JOIN users u ON u.id = o.granted_by_user_id
         ORDER BY o.created_at DESC
         LIMIT 50`
      )
      .all() as Record<string, unknown>[];

    const nowMs = Date.now();
    const overrides: TermWindowOverrideRecord[] = overrideRows.map((o) => {
      const expiresAt = String(o.expires_at);
      const revokedAt = o.revoked_at ? String(o.revoked_at) : null;
      const isActive = !revokedAt && Date.parse(expiresAt) > nowMs;
      return {
        id: String(o.id),
        termId: String(o.term_id),
        termCode: String(o.term_code),
        termLabelAr: String(o.term_label_ar),
        termLabelEn: String(o.term_label_en),
        windowType: String(o.window_type) as TermWindowType,
        targetId: o.target_id ? String(o.target_id) : null,
        expiresAt,
        decreeRef: String(o.decree_ref),
        reason: String(o.reason),
        grantedByUserId: String(o.granted_by_user_id),
        grantedByNameAr: String(o.granted_by_name_ar),
        grantedByNameEn: String(o.granted_by_name_en),
        revokedAt,
        isActive,
        createdAt: String(o.created_at),
      };
    });

    const openTermsCount = allFormatted.filter(
      (t) => t.status !== 'CLOSED' && t.status !== 'ARCHIVED' && t.status !== 'PLANNING'
    ).length;
    const currentTermOpenWindowsCount = currentTerm
      ? currentTerm.windows.filter((w) => w.isOpen).length
      : 0;
    const activeOverridesCount = overrides.filter((o) => o.isActive).length;
    const upcomingDeadlinesCount = currentTerm
      ? currentTerm.windows.filter((w) => w.phase === 'CLOSING_SOON').length
      : 0;

    return {
      serverDate,
      currentTerm,
      terms: filteredTerms,
      overrides,
      stats: {
        totalTerms: allFormatted.length,
        openTermsCount,
        currentTermOpenWindowsCount,
        activeOverridesCount,
        upcomingDeadlinesCount,
      },
    };
  }

  getPublicAdmissionTerms(): Array<{
    id: string;
    code: string;
    labelAr: string;
    labelEn: string;
    admissionsStart: string;
    admissionsEnd: string;
    status: AcademicTermStatus;
  }> {
    const today = todayIsoDate();
    const rows = this.db
      .prepare(
        `SELECT * FROM academic_terms
         WHERE status IN ('ADMISSIONS_OPEN', 'REGISTRATION_OPEN', 'IN_PROGRESS')
         ORDER BY sort_order ASC`
      )
      .all() as AcademicTermRow[];
    return rows
      .filter((r) => today >= r.admissions_start && today <= r.admissions_end)
      .map((r) => ({
        id: r.id,
        code: r.code,
        labelAr: r.label_ar,
        labelEn: r.label_en,
        admissionsStart: r.admissions_start,
        admissionsEnd: r.admissions_end,
        status: r.status,
      }));
  }

  createTerm(
    input: TermCalendarInput,
    actor: { userId: string; activeRole: RoleCode | string },
    ipAddress?: string
  ): AcademicTermRecord {
    const clean = validateTermCalendarDates(input);
    const derivedYear = clean.startDate.slice(0, 4);
    const code = (clean.code?.trim() || `${derivedYear}-${clean.season}`).toUpperCase();
    if (!TERM_CODE_RE.test(code)) {
      throw new Decree501Error(
        400,
        'INVALID_TERM_CODE',
        'رمز الفصل غير صالح (مثال: 2027-SPRING).',
        'Invalid term code format (e.g., 2027-SPRING).'
      );
    }

    const dup = this.db
      .prepare(
        `SELECT id FROM academic_terms
         WHERE UPPER(code) = ? OR label_ar = ? OR LOWER(label_en) = LOWER(?)
         LIMIT 1`
      )
      .get(code, clean.labelAr, clean.labelEn) as { id: string } | undefined;
    if (dup) {
      throw new Decree501Error(
        409,
        'DUPLICATE_ACADEMIC_TERM',
        'يوجد فصل دراسي مسجل مسبقاً بنفس الرمز أو المسمى.',
        'An academic term with this code or label already exists.'
      );
    }

    const initialStatus: AcademicTermStatus =
      clean.initialStatus && VALID_STATUSES.has(clean.initialStatus) && clean.initialStatus !== 'CLOSED' && clean.initialStatus !== 'ARCHIVED'
        ? clean.initialStatus
        : 'PLANNING';

    const setAsCurrent = Boolean(clean.setAsCurrent) && initialStatus !== 'PLANNING';
    const termId = `term-${code.toLowerCase()}`;
    const sortOrder = computeSortOrder(clean.academicYear, clean.season, clean.startDate);
    const decreeRef = clean.decreeRef?.trim() || null;
    const notes = clean.notes?.trim() || null;

    this.db.transaction(() => {
      if (setAsCurrent) {
        this.db.prepare('UPDATE academic_terms SET is_current = 0 WHERE is_current = 1').run();
      }
      this.db
        .prepare(
          `INSERT INTO academic_terms (
            id, code, academic_year, season, label_ar, label_en, sort_order,
            status, is_current, start_date, end_date,
            admissions_start, admissions_end,
            registration_start, registration_end, add_drop_end,
            suspension_deadline, withdrawal_deadline,
            classes_start, classes_end, attendance_finalize_deadline,
            final_exams_start, final_exams_end, grade_entry_deadline, grade_lock_deadline,
            periodic_report_start, periodic_report_end, defense_scheduling_deadline,
            decree_ref, notes, created_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          termId,
          code,
          clean.academicYear,
          clean.season,
          clean.labelAr,
          clean.labelEn,
          sortOrder,
          initialStatus,
          setAsCurrent ? 1 : 0,
          clean.startDate,
          clean.endDate,
          clean.admissionsStart,
          clean.admissionsEnd,
          clean.registrationStart,
          clean.registrationEnd,
          clean.addDropEnd,
          clean.suspensionDeadline,
          clean.withdrawalDeadline,
          clean.classesStart,
          clean.classesEnd,
          clean.attendanceFinalizeDeadline,
          clean.finalExamsStart,
          clean.finalExamsEnd,
          clean.gradeEntryDeadline,
          clean.gradeLockDeadline,
          clean.periodicReportStart,
          clean.periodicReportEnd,
          clean.defenseSchedulingDeadline,
          decreeRef,
          notes,
          actor.userId
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_ACADEMIC_TERM',
        entityType: 'AcademicTerm',
        entityId: termId,
        oldValues: null,
        newValues: {
          code,
          labelAr: clean.labelAr,
          labelEn: clean.labelEn,
          status: initialStatus,
          isCurrent: setAsCurrent,
        },
        decreeRef: decreeRef || 'Academic-Calendar-Setup',
        ipAddress,
      });
    })();

    return this.formatTermRow(this.resolveTerm(termId)!);
  }

  updateTermCalendar(
    termIdOrCode: string,
    input: TermCalendarInput,
    actor: { userId: string; activeRole: RoleCode | string },
    ipAddress?: string
  ): AcademicTermRecord {
    const existing = this.resolveTerm(termIdOrCode);
    if (!existing) {
      throw new Decree501Error(404, 'TERM_NOT_FOUND', 'الفصل الدراسي غير موجود.', 'Academic term not found.');
    }
    if (existing.status === 'CLOSED' || existing.status === 'ARCHIVED') {
      throw new Decree501Error(
        423,
        'TERM_LOCKED',
        'لا يمكن تعديل تقويم فصل دراسي مغلق أو مؤرشف.',
        'Cannot modify calendar dates of a CLOSED or ARCHIVED academic term.'
      );
    }

    const clean = validateTermCalendarDates(input);
    const conflict = this.db
      .prepare(
        `SELECT id FROM academic_terms
         WHERE id != ? AND (label_ar = ? OR LOWER(label_en) = LOWER(?))
         LIMIT 1`
      )
      .get(existing.id, clean.labelAr, clean.labelEn) as { id: string } | undefined;
    if (conflict) {
      throw new Decree501Error(
        409,
        'DUPLICATE_ACADEMIC_TERM',
        'يوجد فصل دراسي آخر مسجل بنفس المسمى.',
        'Another academic term already uses this label.'
      );
    }

    const sortOrder = computeSortOrder(clean.academicYear, clean.season, clean.startDate);
    const decreeRef = clean.decreeRef?.trim() || existing.decree_ref;
    const notes = clean.notes !== undefined ? (clean.notes?.trim() || null) : existing.notes;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE academic_terms
           SET academic_year = ?, season = ?, label_ar = ?, label_en = ?, sort_order = ?,
               start_date = ?, end_date = ?,
               admissions_start = ?, admissions_end = ?,
               registration_start = ?, registration_end = ?, add_drop_end = ?,
               suspension_deadline = ?, withdrawal_deadline = ?,
               classes_start = ?, classes_end = ?, attendance_finalize_deadline = ?,
               final_exams_start = ?, final_exams_end = ?, grade_entry_deadline = ?, grade_lock_deadline = ?,
               periodic_report_start = ?, periodic_report_end = ?, defense_scheduling_deadline = ?,
               decree_ref = ?, notes = ?, updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          clean.academicYear,
          clean.season,
          clean.labelAr,
          clean.labelEn,
          sortOrder,
          clean.startDate,
          clean.endDate,
          clean.admissionsStart,
          clean.admissionsEnd,
          clean.registrationStart,
          clean.registrationEnd,
          clean.addDropEnd,
          clean.suspensionDeadline,
          clean.withdrawalDeadline,
          clean.classesStart,
          clean.classesEnd,
          clean.attendanceFinalizeDeadline,
          clean.finalExamsStart,
          clean.finalExamsEnd,
          clean.gradeEntryDeadline,
          clean.gradeLockDeadline,
          clean.periodicReportStart,
          clean.periodicReportEnd,
          clean.defenseSchedulingDeadline,
          decreeRef,
          notes,
          existing.id
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_TERM_CALENDAR',
        entityType: 'AcademicTerm',
        entityId: existing.id,
        oldValues: {
          startDate: existing.start_date,
          endDate: existing.end_date,
          registrationEnd: existing.registration_end,
          addDropEnd: existing.add_drop_end,
          gradeEntryDeadline: existing.grade_entry_deadline,
          gradeLockDeadline: existing.grade_lock_deadline,
        },
        newValues: {
          startDate: clean.startDate,
          endDate: clean.endDate,
          registrationEnd: clean.registrationEnd,
          addDropEnd: clean.addDropEnd,
          gradeEntryDeadline: clean.gradeEntryDeadline,
          gradeLockDeadline: clean.gradeLockDeadline,
        },
        decreeRef: decreeRef || 'Academic-Calendar-Update',
        ipAddress,
      });
    })();

    return this.formatTermRow(this.resolveTerm(existing.id)!);
  }

  transitionTermStatus(
    termIdOrCode: string,
    params: {
      nextStatus: AcademicTermStatus;
      setAsCurrent?: boolean;
      decreeRef?: string;
      notes?: string;
      forceCloseWithBlockers?: boolean;
    },
    actor: { userId: string; activeRole: RoleCode | string; effectivePermissions?: string[] },
    ipAddress?: string
  ): { term: AcademicTermRecord; readiness: TermReadinessReport } {
    const existing = this.resolveTerm(termIdOrCode);
    if (!existing) {
      throw new Decree501Error(404, 'TERM_NOT_FOUND', 'الفصل الدراسي غير موجود.', 'Academic term not found.');
    }

    if (!VALID_STATUSES.has(params.nextStatus)) {
      throw new Decree501Error(400, 'INVALID_TERM_STATUS', 'حالة الفصل المطلوبة غير صالحة.', 'Invalid target term status.');
    }

    const allowedNext = TERM_ALLOWED_TRANSITIONS[existing.status] ?? [];
    if (!allowedNext.includes(params.nextStatus)) {
      throw new Decree501Error(
        409,
        'INVALID_TERM_TRANSITION',
        `لا يمكن الانتقال من حالة (${existing.status}) إلى (${params.nextStatus}) في دورة حياة الفصل الدراسي.`,
        `Invalid term status transition from ${existing.status} to ${params.nextStatus}.`
      );
    }

    const cleanDecree = typeof params.decreeRef === 'string' ? params.decreeRef.trim() : '';
    const readiness = this.getTermReadiness(existing.id);

    if (params.nextStatus === 'CLOSED') {
      if (cleanDecree.length < 4) {
        throw new Decree501Error(
          400,
          'DECREE_REF_REQUIRED',
          'يتطلب إغلاق الفصل الدراسي إدخال مرجع قرار رسمي معتمد (4 أحرف فأكثر).',
          'Closing an academic term requires an official decree reference (at least 4 characters).'
        );
      }

      if (readiness.totalBlockers > 0) {
        if (!params.forceCloseWithBlockers) {
          throw new Decree501Error(
            409,
            'TERM_READINESS_BLOCKERS',
            `يتعذر إغلاق الفصل (${existing.label_ar}) لوجود ${readiness.totalBlockers} معلقات (درجات غير مقفلة أو جلسات حضور أو أعذار معلقة).`,
            `Cannot close ${existing.label_en}: ${readiness.totalBlockers} open readiness blocker(s) remain (unlocked grades, open attendance sessions, or pending excuses).`
          );
        }
        const canOverrideClose =
          actor.activeRole === RoleCode.UNIVERSITY_VP_ACADEMIC ||
          actor.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR ||
          (actor.effectivePermissions ?? []).includes('ACADEMIC_TERM_CLOSE_OVERRIDE');
        if (!canOverrideClose) {
          throw new Decree501Error(
            403,
            'CLOSE_OVERRIDE_FORBIDDEN',
            'تجاوز معلقات إغلاق الفصل محصور بوكيل الجامعة للشؤون العلمية أو مدير إدارة الدراسات العليا.',
            'Force-closing a term with remaining blockers is restricted to VP Academic or Graduate Studies Director.'
          );
        }
      }
    }

    const willBeClosedOrArchived = params.nextStatus === 'CLOSED' || params.nextStatus === 'ARCHIVED';
    const nextIsCurrent = willBeClosedOrArchived
      ? 0
      : params.setAsCurrent === true
        ? 1
        : params.setAsCurrent === false
          ? 0
          : existing.is_current;

    const nextNotes =
      typeof params.notes === 'string' && params.notes.trim() ? params.notes.trim() : existing.notes;
    const nextDecree = cleanDecree || existing.decree_ref;

    this.db.transaction(() => {
      if (nextIsCurrent === 1) {
        this.db.prepare('UPDATE academic_terms SET is_current = 0 WHERE is_current = 1 AND id != ?').run(existing.id);
      }

      this.db
        .prepare(
          `UPDATE academic_terms
           SET status = ?,
               is_current = ?,
               decree_ref = ?,
               notes = ?,
               closed_at = CASE WHEN ? = 'CLOSED' THEN datetime('now') ELSE closed_at END,
               closed_by_user_id = CASE WHEN ? = 'CLOSED' THEN ? ELSE closed_by_user_id END,
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .run(
          params.nextStatus,
          nextIsCurrent,
          nextDecree,
          nextNotes,
          params.nextStatus,
          params.nextStatus,
          actor.userId,
          existing.id
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'TRANSITION_TERM_STATUS',
        entityType: 'AcademicTerm',
        entityId: existing.id,
        oldValues: {
          status: existing.status,
          isCurrent: Boolean(existing.is_current),
        },
        newValues: {
          status: params.nextStatus,
          isCurrent: Boolean(nextIsCurrent),
          forceCloseWithBlockers: Boolean(params.forceCloseWithBlockers),
          readinessBlockers: readiness.totalBlockers,
          notes: params.notes || null,
        },
        decreeRef: nextDecree || 'Academic-Term-Lifecycle',
        ipAddress,
      });
    })();

    return {
      term: this.formatTermRow(this.resolveTerm(existing.id)!),
      readiness: this.getTermReadiness(existing.id),
    };
  }

  grantWindowOverride(
    termIdOrCode: string,
    params: {
      windowType: TermWindowType;
      targetId?: string | null;
      expiresAt: string;
      decreeRef: string;
      reason: string;
    },
    actor: { userId: string; activeRole: RoleCode | string },
    ipAddress?: string
  ): TermWindowOverrideRecord {
    const term = this.resolveTerm(termIdOrCode);
    if (!term) {
      throw new Decree501Error(404, 'TERM_NOT_FOUND', 'الفصل الدراسي غير موجود.', 'Academic term not found.');
    }
    if (!TERM_WINDOW_RULES[params.windowType]) {
      throw new Decree501Error(400, 'INVALID_WINDOW_TYPE', 'نوع النافذة غير صالح.', 'Invalid calendar window type.');
    }
    const cleanDecree = String(params.decreeRef || '').trim();
    const cleanReason = String(params.reason || '').trim();
    if (cleanDecree.length < 4 || cleanReason.length < 5) {
      throw new Decree501Error(
        400,
        'OVERRIDE_JUSTIFICATION_REQUIRED',
        'يتطلب منح استثناء زمني إدخال رقم القرار والمبرر الأكاديمي.',
        'A valid Decree Reference and academic justification are required for window overrides.'
      );
    }

    const expMs = Date.parse(params.expiresAt);
    if (Number.isNaN(expMs) || expMs <= Date.now()) {
      throw new Decree501Error(
        400,
        'INVALID_EXPIRY_TIMESTAMP',
        'تاريخ انتهاء صلاحية الاستثناء يجب أن يكون في المستقبل.',
        'Override expiration timestamp must be in the future.'
      );
    }

    const overrideId = `ovrd-${crypto.randomUUID().slice(0, 10)}`;
    const targetId = params.targetId?.trim() || null;
    const expiresIso = new Date(expMs).toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO term_window_overrides (
            id, term_id, window_type, target_id, expires_at, decree_ref, reason, granted_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          overrideId,
          term.id,
          params.windowType,
          targetId,
          expiresIso,
          cleanDecree,
          cleanReason,
          actor.userId
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'GRANT_TERM_WINDOW_OVERRIDE',
        entityType: 'AcademicTerm',
        entityId: term.id,
        oldValues: null,
        newValues: {
          overrideId,
          windowType: params.windowType,
          targetId,
          expiresAt: expiresIso,
          reason: cleanReason,
        },
        decreeRef: cleanDecree,
        ipAddress,
      });
    })();

    const saved = this.listWorkspace().overrides.find((o) => o.id === overrideId)!;
    return saved;
  }

  revokeWindowOverride(
    overrideId: string,
    actor: { userId: string; activeRole: RoleCode | string },
    ipAddress?: string
  ): { id: string; revokedAt: string } {
    const existing = this.db
      .prepare('SELECT * FROM term_window_overrides WHERE id = ?')
      .get(overrideId) as { id: string; term_id: string; window_type: string; revoked_at: string | null } | undefined;

    if (!existing) {
      throw new Decree501Error(404, 'OVERRIDE_NOT_FOUND', 'سجل الاستثناء غير موجود.', 'Window override record not found.');
    }
    if (existing.revoked_at) {
      throw new Decree501Error(409, 'OVERRIDE_ALREADY_REVOKED', 'تم إلغاء هذا الاستثناء مسبقاً.', 'This window override has already been revoked.');
    }

    const revokedAt = new Date().toISOString();
    this.db.transaction(() => {
      this.db
        .prepare('UPDATE term_window_overrides SET revoked_at = ? WHERE id = ?')
        .run(revokedAt, overrideId);

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'REVOKE_TERM_WINDOW_OVERRIDE',
        entityType: 'AcademicTerm',
        entityId: existing.term_id,
        oldValues: { overrideId, windowType: existing.window_type, revokedAt: null },
        newValues: { overrideId, windowType: existing.window_type, revokedAt },
        decreeRef: 'Academic-Term-Override-Revoke',
        ipAddress,
      });
    })();

    return { id: overrideId, revokedAt };
  }
}
