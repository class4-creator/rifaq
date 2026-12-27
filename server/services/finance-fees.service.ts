import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DegreeTrack,
  FinancialFeeCategory,
  FinancialFeeTypeRecord,
  ImposeFeeRequestPayload,
  ImposeFeeResponse,
  StudentLifecycleState,
  TuitionLedgerEntryType,
} from '../../src/types/sis';
import { writeAuditLog, type AuthenticatedActor } from '../auth';
import { Decree501Error } from './decree501.service';
import { NotificationOutboxService } from './outbox.service';

const ALLOWED_CATEGORIES = new Set<FinancialFeeCategory>([
  'TUITION',
  'EXAM_DEFENSE',
  'ADMINISTRATIVE',
  'PENALTY',
  'DOCUMENT',
]);

const ALLOWED_TRACKS = new Set<string>([
  'ALL',
  DegreeTrack.HIGH_DIPLOMA_MASTERS,
  DegreeTrack.DOCTORATE,
]);

function mapCategoryToLedgerEntryType(
  category: FinancialFeeCategory,
  code?: string | null
): TuitionLedgerEntryType {
  if (category === 'TUITION') return 'TUITION_ASSESSMENT';
  if (category === 'PENALTY') return 'ADJUSTMENT';
  if (code && code.includes('SUPERVISION')) return 'SUPERVISION_FEE';
  return 'COURSE_FEE';
}

function maskEmail(email: string | null | undefined): string {
  if (!email) return 'PORTAL_INBOX';
  const trimmed = email.trim();
  const at = trimmed.indexOf('@');
  if (at <= 1) return '***';
  return `${trimmed.slice(0, 2)}***${trimmed.slice(at)}`;
}

export class FinancialFeeService {
  constructor(private readonly db: Database.Database) {}

  listFeeCatalog(): FinancialFeeTypeRecord[] {
    const rows = this.db
      .prepare(
        `SELECT fft.*,
                u.full_name_ar as created_by_name_ar,
                u.full_name_en as created_by_name_en,
                (SELECT COUNT(*) FROM tuition_ledger_entries tle WHERE tle.fee_type_id = fft.id) as usage_count
         FROM financial_fee_types fft
         LEFT JOIN users u ON u.id = fft.created_by_user_id
         ORDER BY fft.is_active DESC, fft.category ASC, fft.code ASC`
      )
      .all() as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      nameAr: String(r.name_ar),
      nameEn: String(r.name_en),
      category: String(r.category) as FinancialFeeCategory,
      defaultAmount: Number(r.default_amount),
      appliesToTrack: String(r.applies_to_track) as FinancialFeeTypeRecord['appliesToTrack'],
      isActive: Number(r.is_active) === 1,
      decreeRef: r.decree_ref ? String(r.decree_ref) : null,
      descriptionAr: r.description_ar ? String(r.description_ar) : null,
      descriptionEn: r.description_en ? String(r.description_en) : null,
      usageCount: Number(r.usage_count ?? 0),
      createdByNameAr: r.created_by_name_ar ? String(r.created_by_name_ar) : null,
      createdByNameEn: r.created_by_name_en ? String(r.created_by_name_en) : null,
      updatedAt: String(r.updated_at),
      createdAt: String(r.created_at),
    }));
  }

  upsertFeeType(
    actor: AuthenticatedActor,
    payload: {
      id?: string;
      code: string;
      nameAr: string;
      nameEn: string;
      category: FinancialFeeCategory;
      defaultAmount: number;
      appliesToTrack?: FinancialFeeTypeRecord['appliesToTrack'];
      decreeRef: string;
      descriptionAr?: string;
      descriptionEn?: string;
    },
    ipAddress?: string
  ): FinancialFeeTypeRecord {
    const code = String(payload.code ?? '')
      .trim()
      .toUpperCase()
      .replace(/\s+/g, '-');
    const nameAr = String(payload.nameAr ?? '').trim();
    const nameEn = String(payload.nameEn ?? '').trim();
    const category = String(payload.category ?? '').trim().toUpperCase() as FinancialFeeCategory;
    const defaultAmount = Number(payload.defaultAmount);
    const appliesToTrack = (
      String(payload.appliesToTrack ?? 'ALL').trim().toUpperCase() || 'ALL'
    ) as FinancialFeeTypeRecord['appliesToTrack'];
    const decreeRef = String(payload.decreeRef ?? '').trim().slice(0, 120);
    const descriptionAr = payload.descriptionAr ? String(payload.descriptionAr).trim().slice(0, 300) : null;
    const descriptionEn = payload.descriptionEn ? String(payload.descriptionEn).trim().slice(0, 300) : null;

    if (!/^[A-Z0-9_-]{3,40}$/.test(code)) {
      throw new Decree501Error(
        400,
        'INVALID_FEE_CODE',
        'يرجى إدخال رمز رسم صالح بالأحرف الإنجليزية والأرقام (3 إلى 40 خانة).',
        'Fee code must be 3-40 uppercase alphanumeric characters, hyphens, or underscores.'
      );
    }

    if (nameAr.length < 2 || nameEn.length < 2 || nameAr.length > 140 || nameEn.length > 140) {
      throw new Decree501Error(
        400,
        'INVALID_FEE_TITLE',
        'يرجى إدخال اسم الرسم باللغتين العربية والإنجليزية (2–140 حرفاً).',
        'Both Arabic and English fee names are required (2-140 characters).'
      );
    }

    if (!ALLOWED_CATEGORIES.has(category)) {
      throw new Decree501Error(
        400,
        'INVALID_FEE_CATEGORY',
        'فئة الرسم المالي غير صالحة.',
        'Invalid financial fee category.'
      );
    }

    if (!Number.isFinite(defaultAmount) || defaultAmount <= 0 || defaultAmount > 50000) {
      throw new Decree501Error(
        400,
        'INVALID_FEE_AMOUNT',
        'يجب أن تكون قيمة الرسم أكبر من صفر ولا تتجاوز 50,000 دينار ليبي.',
        'Default fee amount must be between 0.01 and 50,000 LYD.'
      );
    }

    if (!ALLOWED_TRACKS.has(appliesToTrack)) {
      throw new Decree501Error(
        400,
        'INVALID_DEGREE_TRACK',
        'المسار الأكاديمي المستهدف غير صالح.',
        'Invalid target degree track.'
      );
    }

    if (decreeRef.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يرجى إدخال مرجع القرار المالي المعتمد (3 أحرف على الأقل).',
        'An approved financial decree reference (min 3 characters) is required.'
      );
    }

    const existingById = payload.id
      ? (this.db
          .prepare('SELECT * FROM financial_fee_types WHERE id = ?')
          .get(payload.id.trim()) as Record<string, unknown> | undefined)
      : undefined;

    if (payload.id && !existingById) {
      throw new Decree501Error(
        404,
        'FEE_TYPE_NOT_FOUND',
        'بند الرسم المالي غير موجود.',
        'Financial fee type not found.'
      );
    }

    const duplicateCode = this.db
      .prepare('SELECT id FROM financial_fee_types WHERE LOWER(code) = LOWER(?) AND id != ?')
      .get(code, existingById ? String(existingById.id) : '') as { id: string } | undefined;

    if (duplicateCode) {
      throw new Decree501Error(
        409,
        'DUPLICATE_FEE_CODE',
        `رمز الرسم (${code}) مستخدم مسبقاً في لائحة الرسوم.`,
        `Fee code (${code}) already exists in the catalog.`
      );
    }

    const targetId = existingById
      ? String(existingById.id)
      : `fee-type-${crypto.randomUUID().slice(0, 10)}`;
    const normalizedAmount = Number(defaultAmount.toFixed(2));
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      if (existingById) {
        this.db
          .prepare(
            `UPDATE financial_fee_types
             SET code = ?, name_ar = ?, name_en = ?, category = ?,
                 default_amount = ?, applies_to_track = ?, decree_ref = ?,
                 description_ar = ?, description_en = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            code,
            nameAr,
            nameEn,
            category,
            normalizedAmount,
            appliesToTrack,
            decreeRef,
            descriptionAr,
            descriptionEn,
            nowIso,
            targetId
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO financial_fee_types (
               id, code, name_ar, name_en, category, default_amount,
               applies_to_track, is_active, decree_ref, description_ar, description_en,
               created_by_user_id, updated_at, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            targetId,
            code,
            nameAr,
            nameEn,
            category,
            normalizedAmount,
            appliesToTrack,
            decreeRef,
            descriptionAr,
            descriptionEn,
            actor.userId,
            nowIso,
            nowIso
          );
      }

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: existingById ? 'UPDATE_FINANCIAL_FEE_TYPE' : 'CREATE_FINANCIAL_FEE_TYPE',
        entityType: 'FinancialFeeType',
        entityId: targetId,
        oldValues: existingById
          ? {
              code: existingById.code,
              defaultAmount: Number(existingById.default_amount),
              category: existingById.category,
            }
          : null,
        newValues: {
          code,
          nameAr,
          nameEn,
          category,
          defaultAmount: normalizedAmount,
          appliesToTrack,
        },
        decreeRef,
        ipAddress,
      });
    })();

    const saved = this.listFeeCatalog().find((f) => f.id === targetId);
    if (!saved) {
      throw new Decree501Error(500, 'FEE_TYPE_SAVE_FAILED', 'تعذر حفظ بند الرسم.', 'Failed to save fee type.');
    }
    return saved;
  }

  toggleFeeTypeStatus(
    actor: AuthenticatedActor,
    feeTypeId: string,
    isActive: boolean,
    decreeRef: string,
    ipAddress?: string
  ): FinancialFeeTypeRecord {
    const cleanDecree = String(decreeRef ?? '').trim().slice(0, 120);
    if (cleanDecree.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يرجى إدخال مرجع القرار المالي (3 أحرف على الأقل) لتغيير حالة الرسم.',
        'Financial decree reference (min 3 characters) is required.'
      );
    }

    const row = this.db
      .prepare('SELECT id, code, is_active FROM financial_fee_types WHERE id = ?')
      .get(feeTypeId) as { id: string; code: string; is_active: number } | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'FEE_TYPE_NOT_FOUND',
        'بند الرسم المالي غير موجود.',
        'Financial fee type not found.'
      );
    }

    const nextActive = isActive ? 1 : 0;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE financial_fee_types SET is_active = ?, decree_ref = ?, updated_at = ? WHERE id = ?')
        .run(nextActive, cleanDecree, nowIso, feeTypeId);

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: nextActive === 1 ? 'ACTIVATE_FINANCIAL_FEE_TYPE' : 'DEACTIVATE_FINANCIAL_FEE_TYPE',
        entityType: 'FinancialFeeType',
        entityId: feeTypeId,
        oldValues: { code: row.code, isActive: row.is_active === 1 },
        newValues: { code: row.code, isActive: nextActive === 1 },
        decreeRef: cleanDecree,
        ipAddress,
      });
    })();

    return this.listFeeCatalog().find((f) => f.id === feeTypeId)!;
  }

  deleteFeeType(
    actor: AuthenticatedActor,
    feeTypeId: string,
    decreeRef: string,
    ipAddress?: string
  ): { deletedId: string; code: string } {
    const cleanDecree = String(decreeRef ?? '').trim().slice(0, 120);
    if (cleanDecree.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يرجى إدخال مرجع القرار المالي (3 أحرف على الأقل) لحذف بند الرسم.',
        'Financial decree reference (min 3 characters) is required to delete a fee type.'
      );
    }

    const row = this.db
      .prepare(
        `SELECT fft.id, fft.code, fft.name_ar, fft.name_en, fft.category, fft.default_amount,
                (SELECT COUNT(*) FROM tuition_ledger_entries tle WHERE tle.fee_type_id = fft.id) as usage_count
         FROM financial_fee_types fft
         WHERE fft.id = ?`
      )
      .get(feeTypeId) as
      | {
          id: string;
          code: string;
          name_ar: string;
          name_en: string;
          category: string;
          default_amount: number;
          usage_count: number;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'FEE_TYPE_NOT_FOUND',
        'بند الرسم المالي غير موجود.',
        'Financial fee type not found.'
      );
    }

    if (Number(row.usage_count) > 0) {
      throw new Decree501Error(
        409,
        'FEE_TYPE_IN_USE',
        `لا يمكن حذف بند الرسم (${row.code}) لأنه مرتبط بـ ${row.usage_count} قيد مالي مسجل؛ يرجى إيقاف تفعيله بدلاً من الحذف للحفاظ على سلامة السجل المحاسبي.`,
        `Cannot delete fee type (${row.code}) because it is referenced by ${row.usage_count} ledger entry(ies). Deactivate it instead to preserve audit integrity.`
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM financial_fee_types WHERE id = ?').run(feeTypeId);
      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_FINANCIAL_FEE_TYPE',
        entityType: 'FinancialFeeType',
        entityId: feeTypeId,
        oldValues: {
          code: row.code,
          nameAr: row.name_ar,
          nameEn: row.name_en,
          category: row.category,
          defaultAmount: Number(row.default_amount),
        },
        newValues: null,
        decreeRef: cleanDecree,
        ipAddress,
      });
    })();

    return { deletedId: row.id, code: row.code };
  }

  imposeFees(
    actor: AuthenticatedActor,
    payload: ImposeFeeRequestPayload,
    ipAddress?: string
  ): ImposeFeeResponse {
    const impositionMode = payload.impositionMode;
    const targetScope = payload.targetScope;
    const termCode = String(payload.termCode ?? '').trim();
    const decreeRef = String(payload.decreeRef ?? '').trim().slice(0, 120);
    const dueDate =
      typeof payload.dueDate === 'string' && payload.dueDate.trim()
        ? payload.dueDate.trim()
        : null;
    const notes = typeof payload.notes === 'string' ? payload.notes.trim().slice(0, 240) : '';
    const applyHoldIfDue = Boolean(payload.applyHoldIfDue);
    const skipDuplicateInTerm = payload.skipDuplicateInTerm !== false;
    const notifyStudents = payload.notifyStudents !== false;
    const includeSupervision = Boolean(payload.includeSupervision);

    if (!['CATALOG_FEE', 'TERM_TUITION', 'CUSTOM_FEE'].includes(impositionMode)) {
      throw new Decree501Error(
        400,
        'INVALID_IMPOSITION_MODE',
        'وضع فرض الرسوم غير صالح.',
        'Invalid fee imposition mode.'
      );
    }
    if (!['STUDENT', 'PROGRAM', 'TRACK', 'ALL_ACTIVE'].includes(targetScope)) {
      throw new Decree501Error(
        400,
        'INVALID_TARGET_SCOPE',
        'نطاق الطلبة المستهدفين غير صالح.',
        'Invalid target student scope.'
      );
    }
    if (!termCode) {
      throw new Decree501Error(
        400,
        'TERM_CODE_REQUIRED',
        'يرجى تحديد الفصل الدراسي المرتبط بالرسم.',
        'Academic term is required.'
      );
    }
    if (decreeRef.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يتطلب فرض الرسوم إدخال مرجع القرار المالي أو الإذن الإداري (3 أحرف على الأقل).',
        'Financial decree reference (min 3 characters) is required when imposing fees.'
      );
    }
    if (dueDate && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
      throw new Decree501Error(
        400,
        'INVALID_DUE_DATE',
        'صيغة تاريخ الاستحقاق غير صالحة (YYYY-MM-DD).',
        'Due date must follow YYYY-MM-DD format.'
      );
    }

    // Resolve fee specification
    let feeTypeRow: FinancialFeeTypeRecord | null = null;
    let customEntryType: TuitionLedgerEntryType = 'COURSE_FEE';
    let customTitleAr = '';
    let customTitleEn = '';
    let fixedAmount: number | null = null;

    if (impositionMode === 'CATALOG_FEE') {
      const feeTypeId = String(payload.feeTypeId ?? '').trim();
      feeTypeRow = this.listFeeCatalog().find((f) => f.id === feeTypeId) ?? null;
      if (!feeTypeRow) {
        throw new Decree501Error(
          404,
          'FEE_TYPE_NOT_FOUND',
          'بند الرسم المالي المحدد غير موجود.',
          'Selected financial fee type was not found.'
        );
      }
      if (!feeTypeRow.isActive) {
        throw new Decree501Error(
          409,
          'FEE_TYPE_INACTIVE',
          `بند الرسم (${feeTypeRow.nameAr}) موقوف حالياً ولا يمكن فرضه.`,
          `Fee type (${feeTypeRow.code}) is currently inactive.`
        );
      }
      const overrideAmt =
        payload.customAmount !== undefined && payload.customAmount !== null
          ? Number(payload.customAmount)
          : feeTypeRow.defaultAmount;
      if (!Number.isFinite(overrideAmt) || overrideAmt <= 0 || overrideAmt > 50000) {
        throw new Decree501Error(
          400,
          'INVALID_FEE_AMOUNT',
          'قيمة الرسم يجب أن تكون بين 0.01 و 50,000 د.ل.',
          'Fee amount must be between 0.01 and 50,000 LYD.'
        );
      }
      fixedAmount = Number(overrideAmt.toFixed(2));
      customEntryType = mapCategoryToLedgerEntryType(feeTypeRow.category, feeTypeRow.code);
    } else if (impositionMode === 'CUSTOM_FEE') {
      customTitleAr = String(payload.titleAr ?? '').trim();
      customTitleEn = String(payload.titleEn ?? '').trim() || customTitleAr;
      const amt = Number(payload.customAmount);
      const reqType = String(payload.entryType ?? 'COURSE_FEE').trim().toUpperCase() as TuitionLedgerEntryType;
      if (
        !['TUITION_ASSESSMENT', 'COURSE_FEE', 'SUPERVISION_FEE', 'ADJUSTMENT'].includes(reqType)
      ) {
        throw new Decree501Error(
          400,
          'INVALID_ENTRY_TYPE',
          'نوع القيد المالي غير صالح للفرض.',
          'Invalid debit ledger entry type.'
        );
      }
      if (customTitleAr.length < 3 || customTitleAr.length > 160) {
        throw new Decree501Error(
          400,
          'INVALID_FEE_TITLE',
          'يرجى إدخال بيان الرسم المفروض (3 أحرف على الأقل).',
          'Fee title/description must be 3-160 characters.'
        );
      }
      if (!Number.isFinite(amt) || amt <= 0 || amt > 50000) {
        throw new Decree501Error(
          400,
          'INVALID_FEE_AMOUNT',
          'قيمة الرسم المفروض يجب أن تكون أكبر من صفر ولا تتجاوز 50,000 د.ل.',
          'Imposed fee amount must be between 0.01 and 50,000 LYD.'
        );
      }
      customEntryType = reqType;
      fixedAmount = Number(amt.toFixed(2));
    }

    // Resolve target students
    let targetStudentsQuery = `
      SELECT s.id, s.user_id, s.registration_no, s.program_id, s.current_state,
             u.full_name_ar, u.full_name_en, u.email,
             p.code as program_code, p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en,
             tfs.registration_fee, tfs.per_credit_fee, tfs.supervision_fee
      FROM students s
      JOIN users u ON u.id = s.user_id
      JOIN academic_programs p ON p.id = s.program_id
      LEFT JOIN tuition_fee_schedules tfs ON tfs.program_id = s.program_id
    `;
    const queryParams: unknown[] = [];

    if (targetScope === 'STUDENT') {
      const requestedIds = Array.from(
        new Set(
          (Array.isArray(payload.studentIds) ? payload.studentIds : [])
            .map((id) => String(id).trim())
            .filter(Boolean)
        )
      );
      if (requestedIds.length === 0) {
        throw new Decree501Error(
          400,
          'STUDENTS_REQUIRED',
          'يرجى اختيار طالب واحد على الأقل لفرض الرسم عليه.',
          'Please select at least one student.'
        );
      }
      const placeholders = requestedIds.map(() => '?').join(', ');
      targetStudentsQuery += ` WHERE s.id IN (${placeholders})`;
      queryParams.push(...requestedIds);
    } else if (targetScope === 'PROGRAM') {
      const programId = String(payload.programId ?? '').trim();
      if (!programId) {
        throw new Decree501Error(
          400,
          'PROGRAM_REQUIRED',
          'يرجى اختيار البرنامج الأكاديمي المستهدف.',
          'Target academic program is required.'
        );
      }
      targetStudentsQuery += ` WHERE s.program_id = ? AND s.current_state NOT IN (?, ?, ?, ?)`;
      queryParams.push(
        programId,
        StudentLifecycleState.GRADUATED,
        StudentLifecycleState.WITHDRAWN,
        StudentLifecycleState.DISMISSED_ACADEMIC,
        StudentLifecycleState.DISMISSED_PLAGIARISM
      );
    } else if (targetScope === 'TRACK') {
      const track = String(payload.degreeTrack ?? '').trim().toUpperCase();
      if (!ALLOWED_TRACKS.has(track) || track === 'ALL') {
        throw new Decree501Error(
          400,
          'TRACK_REQUIRED',
          'يرجى اختيار الدرجة العلمية المستهدفة.',
          'Target degree track is required.'
        );
      }
      targetStudentsQuery += ` WHERE p.degree_track = ? AND s.current_state NOT IN (?, ?, ?, ?)`;
      queryParams.push(
        track,
        StudentLifecycleState.GRADUATED,
        StudentLifecycleState.WITHDRAWN,
        StudentLifecycleState.DISMISSED_ACADEMIC,
        StudentLifecycleState.DISMISSED_PLAGIARISM
      );
    } else {
      targetStudentsQuery += ` WHERE s.current_state NOT IN (?, ?, ?, ?)`;
      queryParams.push(
        StudentLifecycleState.GRADUATED,
        StudentLifecycleState.WITHDRAWN,
        StudentLifecycleState.DISMISSED_ACADEMIC,
        StudentLifecycleState.DISMISSED_PLAGIARISM
      );
    }

    targetStudentsQuery += ' ORDER BY s.registration_no ASC';

    const students = this.db.prepare(targetStudentsQuery).all(...queryParams) as Array<{
      id: string;
      user_id: string;
      registration_no: string;
      program_id: string;
      current_state: string;
      full_name_ar: string;
      full_name_en: string;
      email: string | null;
      program_code: string;
      degree_track: string;
      program_name_ar: string;
      program_name_en: string;
      registration_fee: number | null;
      per_credit_fee: number | null;
      supervision_fee: number | null;
    }>;

    if (students.length === 0) {
      throw new Decree501Error(
        404,
        'NO_ELIGIBLE_STUDENTS',
        'لا يوجد طلبة مطابقون للنطاق المحدد لفرض الرسم.',
        'No eligible students match the selected imposition scope.'
      );
    }

    const batchId = `feebatch-${crypto.randomUUID().slice(0, 8)}`;
    const insertedEntryIds: string[] = [];
    const skippedStudents: Array<{ studentId: string; registrationNo: string; reason: string }> = [];
    let totalImposedAmount = 0;
    let holdsAppliedCount = 0;

    const dupByFeeTypeStmt = this.db.prepare(
      `SELECT id FROM tuition_ledger_entries
       WHERE student_id = ? AND term_code = ? AND fee_type_id = ? AND direction = 'DEBIT'
       LIMIT 1`
    );
    const dupTuitionStmt = this.db.prepare(
      `SELECT id FROM tuition_ledger_entries
       WHERE student_id = ? AND term_code = ? AND entry_type = 'TUITION_ASSESSMENT' AND direction = 'DEBIT'
       LIMIT 1`
    );
    const creditsStmt = this.db.prepare(
      `SELECT COALESCE(SUM(c.credits), 0) as total_credits, COUNT(*) as course_count
       FROM course_enrollments ce
       JOIN courses c ON c.id = ce.course_id
       WHERE ce.student_id = ? AND ce.term_code = ?`
    );
    const insertLedgerStmt = this.db.prepare(
      `INSERT INTO tuition_ledger_entries (
         id, student_id, term_code, entry_type, direction, amount,
         description_ar, description_en, receipt_no, decree_ref, fee_type_id, due_date, created_by_user_id
       ) VALUES (?, ?, ?, ?, 'DEBIT', ?, ?, ?, NULL, ?, ?, ?, ?)`
    );
    const balanceAggStmt = this.db.prepare(
      `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) as debits,
              COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) as credits
       FROM tuition_ledger_entries
       WHERE student_id = ?`
    );
    const insertNotifStmt = this.db.prepare(
      `INSERT INTO notification_logs (
         id, student_id, recipient_user_id, event_type, channel, subject,
         recipient_phone_masked, recipient_email_masked, term_code,
         message_preview, provider, status, triggered_by_user_id
       ) VALUES (?, ?, ?, 'FINANCIAL_FEE_IMPOSED', ?, ?, 'PORTAL_INBOX', ?, ?, ?, 'builtin_portal_inbox', 'SENT', ?)`
    );

    const outbox = new NotificationOutboxService(this.db);

    this.db.transaction(() => {
      for (const stu of students) {
        // Track compatibility check when imposing a track-specific catalog fee in batch scopes
        if (
          impositionMode === 'CATALOG_FEE' &&
          feeTypeRow &&
          feeTypeRow.appliesToTrack !== 'ALL' &&
          targetScope !== 'STUDENT' &&
          stu.degree_track !== feeTypeRow.appliesToTrack
        ) {
          skippedStudents.push({
            studentId: stu.id,
            registrationNo: stu.registration_no,
            reason: `Track mismatch (${stu.degree_track} != ${feeTypeRow.appliesToTrack})`,
          });
          continue;
        }

        if (skipDuplicateInTerm) {
          if (impositionMode === 'CATALOG_FEE' && feeTypeRow) {
            const existing = dupByFeeTypeStmt.get(stu.id, termCode, feeTypeRow.id);
            if (existing) {
              skippedStudents.push({
                studentId: stu.id,
                registrationNo: stu.registration_no,
                reason: `Already imposed (${feeTypeRow.code}) in ${termCode}`,
              });
              continue;
            }
          } else if (impositionMode === 'TERM_TUITION') {
            const existing = dupTuitionStmt.get(stu.id, termCode);
            if (existing) {
              skippedStudents.push({
                studentId: stu.id,
                registrationNo: stu.registration_no,
                reason: `Term tuition already assessed for ${termCode}`,
              });
              continue;
            }
          }
        }

        let entryType: TuitionLedgerEntryType = customEntryType;
        let amount = fixedAmount ?? 0;
        let descAr = '';
        let descEn = '';
        let feeTypeId: string | null = null;

        if (impositionMode === 'TERM_TUITION') {
          const regFee = Number(stu.registration_fee ?? 250);
          const perCredit = Number(stu.per_credit_fee ?? 150);
          const supFee = Number(stu.supervision_fee ?? 300);
          const cr = creditsStmt.get(stu.id, termCode) as {
            total_credits: number;
            course_count: number;
          };
          const totalCredits = Number(cr?.total_credits ?? 0);
          const courseCount = Number(cr?.course_count ?? 0);
          amount = Number(
            (regFee + totalCredits * perCredit + (includeSupervision ? supFee : 0)).toFixed(2)
          );
          if (amount <= 0) {
            skippedStudents.push({
              studentId: stu.id,
              registrationNo: stu.registration_no,
              reason: 'Computed tuition amount is zero',
            });
            continue;
          }
          entryType = 'TUITION_ASSESSMENT';
          descAr = `فرض رسوم فصلية (${termCode}): قيد ${regFee} د.ل + ${totalCredits} وحدة (${courseCount} مقررات)${includeSupervision ? ` + إشراف ${supFee} د.ل` : ''}${notes ? ` — ${notes}` : ''}`;
          descEn = `Imposed term tuition (${termCode}): Reg. ${regFee} LYD + ${totalCredits} cr (${courseCount} courses)${includeSupervision ? ` + Supervision ${supFee} LYD` : ''}${notes ? ` — ${notes}` : ''}`;
        } else if (impositionMode === 'CATALOG_FEE' && feeTypeRow) {
          feeTypeId = feeTypeRow.id;
          descAr = `فرض رسم مالي: ${feeTypeRow.nameAr} (${termCode})${notes ? ` — ${notes}` : ''}`;
          descEn = `Imposed fee: ${feeTypeRow.nameEn} (${termCode})${notes ? ` — ${notes}` : ''}`;
        } else {
          descAr = `${customTitleAr} (${termCode})${notes ? ` — ${notes}` : ''}`;
          descEn = `${customTitleEn} (${termCode})${notes ? ` — ${notes}` : ''}`;
        }

        const entryId = `tle-${crypto.randomUUID().slice(0, 10)}`;
        insertLedgerStmt.run(
          entryId,
          stu.id,
          termCode,
          entryType,
          amount,
          descAr.slice(0, 240),
          descEn.slice(0, 240),
          decreeRef,
          feeTypeId,
          dueDate,
          actor.userId
        );

        insertedEntryIds.push(entryId);
        totalImposedAmount = Number((totalImposedAmount + amount).toFixed(2));

        const agg = balanceAggStmt.get(stu.id) as { debits: number; credits: number };
        const balanceDue = Number((Number(agg.debits) - Number(agg.credits)).toFixed(2));

        if (applyHoldIfDue && balanceDue > 0) {
          const holdUpd = this.db
            .prepare('UPDATE students SET financial_hold = 1 WHERE id = ? AND financial_hold = 0')
            .run(stu.id);
          if (holdUpd.changes > 0) holdsAppliedCount += 1;
        }

        if (notifyStudents) {
          const notifId = `notif-${crypto.randomUUID()}`;
          const channel = stu.email ? 'EMAIL_AND_IN_APP' : 'IN_APP';
          const subject = `إشعار فرض رسم مالي (${amount.toFixed(2)} د.ل) — ${termCode} | Financial Fee Notice`;
          const preview = `تم قيد رسم مالي بقيمة ${amount.toFixed(2)} د.ل على حسابك (${descAr})${dueDate ? ` · تاريخ الاستحقاق: ${dueDate}` : ''} · الرصيد المستحق الحالي: ${balanceDue.toFixed(2)} د.ل.`;

          insertNotifStmt.run(
            notifId,
            stu.id,
            stu.user_id,
            channel,
            subject,
            maskEmail(stu.email),
            termCode,
            preview.slice(0, 500),
            actor.userId
          );

          outbox.enqueue({
            notificationLogId: notifId,
            studentId: stu.id,
            eventType: 'FINANCIAL_FEE_IMPOSED',
            channel: 'IN_APP',
            recipient: stu.user_id,
            subject,
            payloadText: preview,
            idempotencyKey: `fee-impose-inapp-${entryId}`,
          });

          if (stu.email) {
            outbox.enqueue({
              notificationLogId: notifId,
              studentId: stu.id,
              eventType: 'FINANCIAL_FEE_IMPOSED',
              channel: 'EMAIL',
              recipient: stu.email,
              subject,
              payloadText: preview,
              idempotencyKey: `fee-impose-email-${entryId}`,
            });
          }
        }
      }

      if (insertedEntryIds.length === 0) {
        throw new Decree501Error(
          409,
          'ALL_STUDENTS_SKIPPED',
          'تم تخطي جميع الطلبة في النطاق المحدد لأن الرسم مفروض عليهم مسبقاً لهذا الفصل أو غير منطبق على مسارهم.',
          'All target students were skipped (already imposed in this term or ineligible).'
        );
      }

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: insertedEntryIds.length > 1 ? 'BATCH_IMPOSE_FINANCIAL_FEE' : 'IMPOSE_FINANCIAL_FEE',
        entityType: 'TuitionLedgerEntry',
        entityId: insertedEntryIds.length === 1 ? insertedEntryIds[0] : batchId,
        newValues: {
          batchId,
          impositionMode,
          targetScope,
          termCode,
          feeTypeId: feeTypeRow?.id ?? null,
          feeCode: feeTypeRow?.code ?? null,
          imposedCount: insertedEntryIds.length,
          skippedCount: skippedStudents.length,
          totalImposedAmount,
          holdsAppliedCount,
          dueDate,
        },
        decreeRef,
        ipAddress,
      });
    })();

    return {
      batchId,
      imposedCount: insertedEntryIds.length,
      skippedCount: skippedStudents.length,
      totalImposedAmount,
      holdsAppliedCount,
      entryIds: insertedEntryIds,
      skippedStudents,
    };
  }

  resolveDebitLedgerEntry(
    actor: AuthenticatedActor,
    entryId: string,
    payload: {
      mode: 'WAIVER' | 'REVERSAL';
      amount?: number;
      decreeRef: string;
      reason: string;
    },
    ipAddress?: string
  ): {
    creditEntryId: string;
    studentId: string;
    amount: number;
    balanceDue: number;
    mode: 'WAIVER' | 'REVERSAL';
    holdAutoCleared: boolean;
  } {
    const mode = String(payload.mode ?? '').trim().toUpperCase() as 'WAIVER' | 'REVERSAL';
    const decreeRef = String(payload.decreeRef ?? '').trim().slice(0, 120);
    const reason = String(payload.reason ?? '').trim().slice(0, 240);

    if (mode !== 'WAIVER' && mode !== 'REVERSAL') {
      throw new Decree501Error(
        400,
        'INVALID_RESOLUTION_MODE',
        'نوع المعالجة يجب أن يكون إعفاء (WAIVER) أو عكس/إلغاء قيد (REVERSAL).',
        'Resolution mode must be WAIVER or REVERSAL.'
      );
    }
    if (decreeRef.length < 3) {
      throw new Decree501Error(
        400,
        'DECREE_REF_REQUIRED',
        'يتطلب الإعفاء أو عكس القيد إدخال مرجع قرار مالي/إداري صريح (3 أحرف على الأقل).',
        'An explicit decree reference (min 3 characters) is required.'
      );
    }
    if (reason.length < 5) {
      throw new Decree501Error(
        400,
        'REASON_REQUIRED',
        'يرجى كتابة سبب الإعفاء أو العكس (5 أحرف على الأقل).',
        'A documented reason (min 5 characters) is required.'
      );
    }

    const row = this.db
      .prepare(
        `SELECT tle.*, s.user_id, s.registration_no, s.financial_hold
         FROM tuition_ledger_entries tle
         JOIN students s ON s.id = tle.student_id
         WHERE tle.id = ?`
      )
      .get(entryId) as
      | {
          id: string;
          student_id: string;
          user_id: string;
          registration_no: string;
          financial_hold: number;
          term_code: string;
          entry_type: string;
          direction: string;
          amount: number;
          description_ar: string;
          description_en: string;
          fee_type_id: string | null;
        }
      | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'LEDGER_ENTRY_NOT_FOUND',
        'القيد المالي غير موجود.',
        'Financial ledger entry not found.'
      );
    }
    if (row.direction !== 'DEBIT') {
      throw new Decree501Error(
        409,
        'ONLY_DEBIT_RESOLVABLE',
        'يمكن تطبيق الإعفاء أو العكس على قيود الرسوم المفروضة (المدينة) فقط.',
        'Waiver or reversal can only be applied against DEBIT fee entries.'
      );
    }

    const resolveAmount =
      payload.amount !== undefined && payload.amount !== null
        ? Number(payload.amount)
        : Number(row.amount);

    if (!Number.isFinite(resolveAmount) || resolveAmount <= 0 || resolveAmount > Number(row.amount)) {
      throw new Decree501Error(
        400,
        'INVALID_RESOLUTION_AMOUNT',
        `يجب أن يكون مبلغ المعالجة أكبر من صفر ولا يتجاوز قيمة الرسم الأصلي (${Number(row.amount).toFixed(2)} د.ل).`,
        `Resolution amount must be > 0 and <= original fee (${Number(row.amount).toFixed(2)} LYD).`
      );
    }

    const normalizedAmount = Number(resolveAmount.toFixed(2));
    const creditEntryId = `tle-${crypto.randomUUID().slice(0, 10)}`;
    const creditEntryType: TuitionLedgerEntryType =
      mode === 'WAIVER' ? 'SCHOLARSHIP_WAIVER' : 'ADJUSTMENT';
    const descAr =
      mode === 'WAIVER'
        ? `إعفاء مالي معتمد على القيد (${row.id}): ${reason}`
        : `عكس/إلغاء رسم مالي (${row.id}): ${reason}`;
    const descEn =
      mode === 'WAIVER'
        ? `Authorized fee waiver against (${row.id}): ${reason}`
        : `Fee reversal adjustment against (${row.id}): ${reason}`;

    let balanceDue = 0;
    let holdAutoCleared = false;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO tuition_ledger_entries (
             id, student_id, term_code, entry_type, direction, amount,
             description_ar, description_en, receipt_no, decree_ref, fee_type_id, created_by_user_id
           ) VALUES (?, ?, ?, ?, 'CREDIT', ?, ?, ?, NULL, ?, ?, ?)`
        )
        .run(
          creditEntryId,
          row.student_id,
          row.term_code,
          creditEntryType,
          normalizedAmount,
          descAr.slice(0, 240),
          descEn.slice(0, 240),
          decreeRef,
          row.fee_type_id,
          actor.userId
        );

      const agg = this.db
        .prepare(
          `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) as debits,
                  COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) as credits
           FROM tuition_ledger_entries
           WHERE student_id = ?`
        )
        .get(row.student_id) as { debits: number; credits: number };
      balanceDue = Number((Number(agg.debits) - Number(agg.credits)).toFixed(2));

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: mode === 'WAIVER' ? 'WAIVE_FINANCIAL_FEE' : 'REVERSE_FINANCIAL_FEE',
        entityType: 'TuitionLedgerEntry',
        entityId: creditEntryId,
        oldValues: {
          originalEntryId: row.id,
          originalAmount: Number(row.amount),
        },
        newValues: {
          studentId: row.student_id,
          registrationNo: row.registration_no,
          mode,
          creditedAmount: normalizedAmount,
          balanceDue,
          reason,
        },
        decreeRef,
        ipAddress,
      });

      if (balanceDue <= 0.009 && Number(row.financial_hold) === 1) {
        const clr = this.db
          .prepare('UPDATE students SET financial_hold = 0 WHERE id = ? AND financial_hold = 1')
          .run(row.student_id);
        if (clr.changes > 0) {
          holdAutoCleared = true;
          writeAuditLog(this.db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'CLEAR_FINANCIAL_HOLD',
            entityType: 'Student',
            entityId: row.student_id,
            oldValues: { financialHold: true },
            newValues: {
              financialHold: false,
              reason: 'Tuition balance settled via full waiver/reversal',
              creditEntryId,
              balanceDue,
            },
            decreeRef,
            ipAddress,
          });
        }
      }
    })();

    return {
      creditEntryId,
      studentId: row.student_id,
      amount: normalizedAmount,
      balanceDue,
      mode,
      holdAutoCleared,
    };
  }

  enforceOverdueFinancialHolds(
    actor: AuthenticatedActor,
    ipAddress?: string
  ): {
    evaluatedDate: string;
    holdsAppliedCount: number;
    impactedStudents: Array<{
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      balanceDue: number;
      earliestOverdueDate: string;
      overdueDebitCount: number;
    }>;
  } {
    const todayIso = new Date().toISOString().slice(0, 10);
    const candidates = this.db
      .prepare(
        `SELECT s.id,
                s.user_id,
                s.registration_no,
                u.email,
                u.full_name_ar,
                u.full_name_en,
                ROUND(
                  COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                  COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                  2
                ) AS balance_due,
                MIN(CASE WHEN tle.direction = 'DEBIT' AND tle.due_date IS NOT NULL AND tle.due_date < ? THEN tle.due_date ELSE NULL END) AS earliest_overdue_date,
                COUNT(CASE WHEN tle.direction = 'DEBIT' AND tle.due_date IS NOT NULL AND tle.due_date < ? THEN 1 ELSE NULL END) AS overdue_debit_count
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN tuition_ledger_entries tle ON tle.student_id = s.id
         WHERE s.financial_hold = 0
           AND s.current_state NOT IN (
             '${StudentLifecycleState.GRADUATED}',
             '${StudentLifecycleState.WITHDRAWN}',
             '${StudentLifecycleState.DISMISSED_ACADEMIC}',
             '${StudentLifecycleState.DISMISSED_PLAGIARISM}'
           )
         GROUP BY s.id
         HAVING overdue_debit_count > 0 AND balance_due > 0.009`
      )
      .all(todayIso, todayIso) as Array<{
      id: string;
      user_id: string;
      registration_no: string;
      email: string | null;
      full_name_ar: string;
      full_name_en: string;
      balance_due: number;
      earliest_overdue_date: string;
      overdue_debit_count: number;
    }>;

    const impactedStudents: Array<{
      studentId: string;
      registrationNo: string;
      fullNameAr: string;
      fullNameEn: string;
      balanceDue: number;
      earliestOverdueDate: string;
      overdueDebitCount: number;
    }> = [];

    if (candidates.length === 0) {
      return {
        evaluatedDate: todayIso,
        holdsAppliedCount: 0,
        impactedStudents,
      };
    }

    const applyHoldStmt = this.db.prepare(
      'UPDATE students SET financial_hold = 1 WHERE id = ? AND financial_hold = 0'
    );
    const insertNotifStmt = this.db.prepare(
      `INSERT INTO notification_logs (
         id, student_id, recipient_user_id, event_type, channel, subject,
         recipient_phone_masked, recipient_email_masked, term_code,
         message_preview, provider, status, triggered_by_user_id
       ) VALUES (?, ?, ?, 'OVERDUE_FINANCIAL_HOLD_APPLIED', ?, ?, 'PORTAL_INBOX', ?, NULL, ?, 'builtin_portal_inbox', 'SENT', ?)`
    );
    const outbox = new NotificationOutboxService(this.db);

    this.db.transaction(() => {
      for (const stu of candidates) {
        const upd = applyHoldStmt.run(stu.id);
        if (upd.changes === 0) continue;

        const balanceDue = Number(Number(stu.balance_due).toFixed(2));
        const overdueDebitCount = Number(stu.overdue_debit_count);
        const earliestOverdueDate = String(stu.earliest_overdue_date);

        impactedStudents.push({
          studentId: stu.id,
          registrationNo: stu.registration_no,
          fullNameAr: stu.full_name_ar,
          fullNameEn: stu.full_name_en,
          balanceDue,
          earliestOverdueDate,
          overdueDebitCount,
        });

        writeAuditLog(this.db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'SET_FINANCIAL_HOLD',
          entityType: 'Student',
          entityId: stu.id,
          oldValues: { financialHold: false },
          newValues: {
            financialHold: true,
            automatedOverdueSweep: true,
            balanceDue,
            earliestOverdueDate,
            overdueDebitCount,
            reason: `Auto-applied overdue fee balance hold (due since ${earliestOverdueDate})`,
          },
          decreeRef: 'AUTO-OVERDUE-HOLD-SWEEP',
          ipAddress,
        });

        const notifId = `notif-${crypto.randomUUID()}`;
        const channel = stu.email ? 'EMAIL_AND_IN_APP' : 'IN_APP';
        const subject = `تطبيق حجز مالي تلقائي لوجود ذمم متأخرة (${balanceDue.toFixed(2)} د.ل) | Overdue Financial Hold Applied`;
        const preview = `تم تفعيل الحجز المالي تلقائياً على ملفك (${stu.registration_no}) لوجود رصيد مستحق متأخر السداد منذ ${earliestOverdueDate} بقيمة ${balanceDue.toFixed(2)} د.ل.`;

        insertNotifStmt.run(
          notifId,
          stu.id,
          stu.user_id,
          channel,
          subject,
          maskEmail(stu.email),
          preview.slice(0, 500),
          actor.userId
        );

        outbox.enqueue({
          notificationLogId: notifId,
          studentId: stu.id,
          eventType: 'OVERDUE_FINANCIAL_HOLD_APPLIED',
          channel: 'IN_APP',
          recipient: stu.user_id,
          subject,
          payloadText: preview,
          idempotencyKey: `overdue-hold-inapp-${stu.id}-${todayIso}`,
        });

        if (stu.email) {
          outbox.enqueue({
            notificationLogId: notifId,
            studentId: stu.id,
            eventType: 'OVERDUE_FINANCIAL_HOLD_APPLIED',
            channel: 'EMAIL',
            recipient: stu.email,
            subject,
            payloadText: preview,
            idempotencyKey: `overdue-hold-email-${stu.id}-${todayIso}`,
          });
        }
      }

      if (impactedStudents.length > 0) {
        writeAuditLog(this.db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'AUTO_APPLY_FINANCIAL_HOLD',
          entityType: 'FinancialHoldSweep',
          entityId: `hold-sweep-${todayIso}`,
          newValues: {
            evaluatedDate: todayIso,
            holdsAppliedCount: impactedStudents.length,
            studentIds: impactedStudents.map((s) => s.studentId),
          },
          decreeRef: 'AUTO-OVERDUE-HOLD-SWEEP',
          ipAddress,
        });
      }
    })();

    return {
      evaluatedDate: todayIso,
      holdsAppliedCount: impactedStudents.length,
      impactedStudents,
    };
  }
}
