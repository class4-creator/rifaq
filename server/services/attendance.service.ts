import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import QRCode from 'qrcode';
import {
  type AcademicParameters,
  getAcademicParameters,
  TERMINAL_STUDENT_STATES,
} from './academic-params';
import { AcademicTermService } from './academic-terms.service';
import { Decree501Error, mapLibyanGradeLabel } from './decree501.service';
import { NotificationService } from './notification.service';
import { OfficialReportsService } from './reports.service';
import { type AuthenticatedActor, writeAuditLog } from '../auth';
import {
  AttendanceCheckInMethod,
  AttendanceCourseSummary,
  AttendanceExcuseCategory,
  AttendanceExcuseCertificateInput,
  AttendanceExcuseRequest,
  AttendanceExcuseStatus,
  AttendanceLifecycleUpdate,
  AttendanceRotatingToken,
  AttendanceScanResult,
  AttendanceSession,
  AttendanceSessionDetail,
  AttendanceSessionType,
  AttendanceStatus,
  AttendanceVerificationFlag,
  GradeAttendancePetitionSummary,
  GradeStatus,
  RoleCode,
  ScopeLevel,
  StudentAttendanceCourseStat,
  StudentAttendanceOverview,
  StudentAttendanceSessionItem,
  StudentLifecycleState,
} from '../../src/types/sis';

const ATD_QR_TOKEN_RE = /^ATDQR1\.([A-Za-z0-9_-]{3,80})\.(\d{1,12})\.([A-Za-z0-9_-]{20,64})$/;
const SECTION_CODE_RE = /^[A-Z0-9_-]{2,24}$/;
const GRACE_WINDOW_MS = 10_000;
const MAX_CERTIFICATE_BYTES = 2 * 1024 * 1024;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

const TERMINAL_STATE_SET = new Set<StudentLifecycleState>(TERMINAL_STUDENT_STATES);
const ATTENDANCE_DISMISSAL_ELIGIBLE_STATES = new Set<StudentLifecycleState>([
  StudentLifecycleState.ACTIVE_COURSEWORK,
  StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING,
  StudentLifecycleState.THESIS_PROPOSAL_PENDING,
  StudentLifecycleState.ACTIVE_RESEARCH,
  StudentLifecycleState.SUSPENDED,
  StudentLifecycleState.INTERRUPTED,
  StudentLifecycleState.DEFENSE_SCHEDULED,
  StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
]);

function normalizeSectionCode(raw?: string | null): string {
  if (!raw || !raw.trim()) return 'ALL';
  const upper = raw.trim().toUpperCase();
  if (upper === 'ALL') return 'ALL';
  if (!SECTION_CODE_RE.test(upper)) {
    throw new Decree501Error(
      400,
      'INVALID_SECTION_CODE',
      'رمز الشعبة غير صالح (يسمح بـ 2 إلى 24 حرفاً إنجليزياً أو رقماً أو شرطة).',
      'Invalid course section code (use 2-24 alphanumeric characters, hyphen, or underscore).'
    );
  }
  return upper;
}

function normalizeSpecificSectionCode(raw: string): string {
  const code = normalizeSectionCode(raw);
  if (code === 'ALL') {
    throw new Decree501Error(
      400,
      'INVALID_SECTION_CODE',
      'يرجى تحديد رمز شعبة محدد (مثل SEC-A أو SEC-B).',
      'Please specify a concrete section code (e.g., SEC-A or SEC-B).'
    );
  }
  return code;
}

type AllowedCertMime = 'application/pdf' | 'image/png' | 'image/jpeg' | 'image/webp';

function detectCertificateMime(buf: Buffer): AllowedCertMime | null {
  if (buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-') {
    return 'application/pdf';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 12 &&
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

function sanitizeCertificateFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() || 'certificate';
  const cleaned = base.replace(/[^\w.\-\u0600-\u06FF ]+/g, '_').trim();
  return (cleaned || 'certificate').slice(0, 140);
}

function validateCertificateUpload(cert: AttendanceExcuseCertificateInput): {
  fileName: string;
  mimeType: AllowedCertMime;
  sizeBytes: number;
  sha256Digest: string;
  contentBase64: string;
} {
  if (!cert || typeof cert.contentBase64 !== 'string' || !cert.contentBase64.trim()) {
    throw new Decree501Error(
      400,
      'INVALID_CERTIFICATE_FILE',
      'ملف الشهادة الرقمية فارغ أو غير صالح.',
      'Uploaded digital certificate payload is empty or invalid.'
    );
  }
  const rawB64 = cert.contentBase64.trim().replace(/^data:[^;]+;base64,/i, '');
  if (!/^[A-Za-z0-9+/=]+$/.test(rawB64)) {
    throw new Decree501Error(
      400,
      'INVALID_CERTIFICATE_FILE',
      'ترميز ملف الشهادة الرقمية غير صالح.',
      'Invalid base64 encoding for digital certificate.'
    );
  }
  const buffer = Buffer.from(rawB64, 'base64');
  if (buffer.length === 0) {
    throw new Decree501Error(
      400,
      'INVALID_CERTIFICATE_FILE',
      'ملف الشهادة الرقمية فارغ.',
      'Digital certificate file cannot be empty.'
    );
  }
  if (buffer.length > MAX_CERTIFICATE_BYTES) {
    throw new Decree501Error(
      400,
      'CERTIFICATE_TOO_LARGE',
      'حجم الشهادة الرقمية يتجاوز الحد المسموح (2 ميجابايت).',
      'Digital certificate exceeds the 2 MB maximum size limit.'
    );
  }

  const detectedMime = detectCertificateMime(buffer);
  if (!detectedMime) {
    throw new Decree501Error(
      400,
      'INVALID_CERTIFICATE_FILE',
      'صيغة الملف غير مدعومة. يرجى رفع شهادة PDF أو صورة (PNG / JPG / WebP) صالحة.',
      'Unsupported file format. Please upload a valid PDF, PNG, JPEG, or WebP certificate.'
    );
  }

  const fileName = sanitizeCertificateFileName(cert.fileName || 'certificate');
  const sha256Digest = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    fileName,
    mimeType: detectedMime,
    sizeBytes: buffer.length,
    sha256Digest,
    contentBase64: buffer.toString('base64'),
  };
}

function parseAffectedRecordIds(raw: unknown, fallbackRecordId?: string): string[] {
  let list: string[] = [];
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0);
      }
    } catch {
      list = [];
    }
  }
  if (list.length === 0 && fallbackRecordId) {
    list = [fallbackRecordId];
  }
  return Array.from(new Set(list));
}

export function parseDbTimestampMs(ts: string | null | undefined): number {
  if (!ts) return 0;
  const trimmed = ts.trim();
  const normalized = trimmed.includes('T')
    ? trimmed
    : `${trimmed.replace(' ', 'T')}Z`;
  const parsed = Date.parse(normalized);
  return Number.isFinite(parsed) ? parsed : Date.now();
}

export class AttendanceService {
  private readonly reportsService: OfficialReportsService;
  private readonly notificationService: NotificationService;

  constructor(private readonly db: Database.Database) {
    this.reportsService = new OfficialReportsService(db);
    this.notificationService = new NotificationService(db);
  }

  private getBucketMaterial(
    sessionSecret: string,
    sessionId: string,
    courseId: string,
    sectionCode: string,
    bucket: number
  ): { qrToken: string; sixDigitCode: string } {
    const hmac = crypto
      .createHmac('sha256', sessionSecret)
      .update(`${sessionId}:${courseId}:${sectionCode}:${bucket}`)
      .digest();
    const sigB64 = hmac.toString('base64url');
    const numeric = hmac.readUInt32BE(0) % 1_000_000;
    const sixDigitCode = String(numeric).padStart(6, '0');
    return {
      qrToken: `ATDQR1.${sessionId}.${bucket}.${sigB64}`,
      sixDigitCode,
    };
  }

  private safeEqualStrings(a: string, b: string): boolean {
    const bufA = Buffer.from(a, 'utf8');
    const bufB = Buffer.from(b, 'utf8');
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  private verifyTokenOrCode(params: {
    sessionSecret: string;
    sessionId: string;
    courseId: string;
    sectionCode: string;
    rotationSeconds: number;
    qrToken?: string;
    sixDigitCode?: string;
    nowMs?: number;
  }): { valid: boolean; method: 'SESSION_QR' | 'SIX_DIGIT_CODE' } {
    const nowMs = params.nowMs ?? Date.now();
    const periodMs = Math.max(10, params.rotationSeconds) * 1000;
    const currentBucket = Math.floor(nowMs / periodMs);
    const elapsedInBucketMs = nowMs % periodMs;
    const graceMs = Math.min(GRACE_WINDOW_MS, Math.floor(periodMs / 2));
    const candidateBuckets =
      elapsedInBucketMs <= graceMs && currentBucket > 0
        ? [currentBucket, currentBucket - 1]
        : [currentBucket];

    const rawQr = params.qrToken?.trim() ?? '';
    if (rawQr) {
      const match = ATD_QR_TOKEN_RE.exec(rawQr);
      if (!match) {
        return { valid: false, method: 'SESSION_QR' };
      }
      const [, tokenSessionId, bucketStr] = match;
      if (tokenSessionId !== params.sessionId) {
        return { valid: false, method: 'SESSION_QR' };
      }
      const tokenBucket = Number(bucketStr);
      if (!candidateBuckets.includes(tokenBucket)) {
        return { valid: false, method: 'SESSION_QR' };
      }
      const expected = this.getBucketMaterial(
        params.sessionSecret,
        params.sessionId,
        params.courseId,
        params.sectionCode,
        tokenBucket
      );
      return {
        valid: this.safeEqualStrings(rawQr, expected.qrToken),
        method: 'SESSION_QR',
      };
    }

    const rawCode = params.sixDigitCode?.trim() ?? '';
    if (rawCode && /^\d{6}$/.test(rawCode)) {
      for (const b of candidateBuckets) {
        const expected = this.getBucketMaterial(
          params.sessionSecret,
          params.sessionId,
          params.courseId,
          params.sectionCode,
          b
        );
        if (this.safeEqualStrings(rawCode, expected.sixDigitCode)) {
          return { valid: true, method: 'SIX_DIGIT_CODE' };
        }
      }
      return { valid: false, method: 'SIX_DIGIT_CODE' };
    }

    return { valid: false, method: 'SIX_DIGIT_CODE' };
  }

  getCourseMeta(courseId: string): {
    id: string;
    code: string;
    titleAr: string;
    titleEn: string;
    departmentId: string;
    collegeId: string;
    instructorUserId: string | null;
  } {
    const row = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.department_id, c.instructor_user_id, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'COURSE_NOT_FOUND', 'المقرر غير موجود.', 'Course not found.');
    }

    return {
      id: String(row.id),
      code: String(row.code),
      titleAr: String(row.title_ar),
      titleEn: String(row.title_en),
      departmentId: String(row.department_id),
      collegeId: String(row.college_id),
      instructorUserId: row.instructor_user_id ? String(row.instructor_user_id) : null,
    };
  }

  getSessionMeta(sessionId: string): {
    id: string;
    courseId: string;
    termCode: string;
    sectionCode: string;
    status: string;
    departmentId: string;
    collegeId: string;
    instructorUserId: string | null;
  } {
    const row = this.db
      .prepare(
        `SELECT s.id, s.course_id, s.term_code, s.section_code, s.status, c.department_id, c.instructor_user_id, d.college_id
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         JOIN departments d ON d.id = c.department_id
         WHERE s.id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    return {
      id: String(row.id),
      courseId: String(row.course_id),
      termCode: String(row.term_code),
      sectionCode: row.section_code ? String(row.section_code) : 'ALL',
      status: String(row.status),
      departmentId: String(row.department_id),
      collegeId: String(row.college_id),
      instructorUserId: row.instructor_user_id ? String(row.instructor_user_id) : null,
    };
  }

  private canActorAccessCourse(actor: AuthenticatedActor, course: {
    id: string;
    departmentId: string;
    collegeId: string;
    instructorUserId: string | null;
  }): boolean {
    if (
      actor.activeRole === RoleCode.UNIVERSITY_VP_ACADEMIC ||
      actor.activeRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR ||
      actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      actor.activeRole === RoleCode.SYSTEM_ADMIN
    ) {
      return true;
    }

    if (actor.activeRole === RoleCode.COURSE_INSTRUCTOR) {
      if (course.instructorUserId === actor.userId) return true;
      return actor.scopes.some(
        (s) =>
          (s.scopeLevel === ScopeLevel.COURSE && s.targetId === course.id) ||
          s.scopeLevel === ScopeLevel.UNIVERSITY
      );
    }

    if (actor.activeRole === RoleCode.HEAD_OF_DEPARTMENT) {
      return actor.scopes.some(
        (s) =>
          s.scopeLevel === ScopeLevel.UNIVERSITY ||
          (s.scopeLevel === ScopeLevel.DEPARTMENT && s.targetId === course.departmentId) ||
          (s.scopeLevel === ScopeLevel.COLLEGE && s.targetId === course.collegeId)
      );
    }

    if (
      actor.activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
      actor.activeRole === RoleCode.GRAD_REGISTRAR
    ) {
      return actor.scopes.some(
        (s) =>
          s.scopeLevel === ScopeLevel.UNIVERSITY ||
          (s.scopeLevel === ScopeLevel.COLLEGE && s.targetId === course.collegeId)
      );
    }

    return false;
  }

  syncExpiredSessionsSync(courseId?: string, nowMs: number = Date.now()): string[] {
    const query = courseId
      ? `SELECT id, course_id, term_code, section_code, opened_by_user_id, expires_at
         FROM attendance_sessions
         WHERE status = 'OPEN' AND expires_at IS NOT NULL AND course_id = ?`
      : `SELECT id, course_id, term_code, section_code, opened_by_user_id, expires_at
         FROM attendance_sessions
         WHERE status = 'OPEN' AND expires_at IS NOT NULL`;

    const candidates = (
      courseId ? this.db.prepare(query).all(courseId) : this.db.prepare(query).all()
    ) as Array<{
      id: string;
      course_id: string;
      term_code: string;
      section_code: string | null;
      opened_by_user_id: string;
      expires_at: string;
    }>;

    const expiredIds: string[] = [];
    for (const row of candidates) {
      const expMs = parseDbTimestampMs(row.expires_at);
      if (expMs > 0 && nowMs >= expMs) {
        const finalizedAt = new Date(nowMs).toISOString();
        this.db.transaction(() => {
          this.db
            .prepare(
              `UPDATE attendance_records
               SET verification_flag = 'VERIFIED', updated_at = ?
               WHERE session_id = ? AND verification_flag = 'PENDING_REVIEW'`
            )
            .run(finalizedAt, row.id);

          const info = this.db
            .prepare(
              `UPDATE attendance_sessions
               SET status = 'FINALIZED', finalized_at = ?
               WHERE id = ? AND status = 'OPEN'`
            )
            .run(finalizedAt, row.id);

          if (info.changes > 0) {
            const syncResult = this.recalculateEnrollmentsForCourseTerm(
              row.course_id,
              row.term_code,
              undefined,
              {
                actorUserId: row.opened_by_user_id,
                actorRole: RoleCode.COURSE_INSTRUCTOR,
              }
            );
            writeAuditLog(this.db, {
              userId: row.opened_by_user_id,
              roleUsed: RoleCode.COURSE_INSTRUCTOR,
              action: 'AUTO_FINALIZE_EXPIRED_ATTENDANCE_SESSION',
              entityType: 'AttendanceSession',
              entityId: row.id,
              oldValues: { status: 'OPEN', expiresAt: row.expires_at },
              newValues: {
                status: 'FINALIZED',
                sectionCode: row.section_code || 'ALL',
                totalFinalizedSessions: syncResult.totalFinalizedSessions,
                updatedEnrollments: syncResult.updated.length,
                barredCount: syncResult.updated.filter((u) => u.nextBarred).length,
                lifecycleUpdatesCount: syncResult.lifecycleUpdates.length,
              },
              decreeRef: 'Decree-501-Attendance-AutoSync',
            });
          }
        })();
        expiredIds.push(row.id);
      }
    }

    return expiredIds;
  }

  listAttendanceCourses(actor: AuthenticatedActor): AttendanceCourseSummary[] {
    this.syncExpiredSessionsSync();
    const rows = this.db
      .prepare(
        `SELECT c.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                u.full_name_ar as instructor_name_ar, u.full_name_en as instructor_name_en,
                (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = c.id) as enrolled_count,
                (SELECT s.id FROM attendance_sessions s WHERE s.course_id = c.id AND s.status = 'OPEN' ORDER BY s.opened_at DESC LIMIT 1) as open_session_id,
                (SELECT COUNT(*) FROM attendance_sessions s WHERE s.course_id = c.id AND s.status = 'FINALIZED') as finalized_sessions_count,
                (SELECT COUNT(*) FROM attendance_excuse_requests er
                   JOIN attendance_records ar ON ar.id = er.attendance_record_id
                   JOIN attendance_sessions s ON s.id = ar.session_id
                  WHERE s.course_id = c.id AND er.status = 'PENDING') as pending_excuses_count,
                (SELECT COUNT(DISTINCT er.id) FROM attendance_excuse_requests er
                   JOIN attendance_records ar ON (
                     ar.recalc_flagged_excuse_id = er.id OR ar.id = er.attendance_record_id
                   )
                   JOIN attendance_sessions s ON s.id = ar.session_id
                  WHERE s.course_id = c.id AND er.status = 'PENDING' AND er.recalculation_flagged = 1) as flagged_recalc_count
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN colleges col ON col.id = d.college_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         ORDER BY c.is_remedial ASC, c.code ASC`
      )
      .all() as Record<string, unknown>[];

    const termRows = this.db
      .prepare(
        `SELECT DISTINCT course_id, term_code
         FROM course_enrollments
         UNION
         SELECT DISTINCT course_id, term_code
         FROM attendance_sessions`
      )
      .all() as { course_id: string; term_code: string }[];

    const sectionRows = this.db
      .prepare(
        `SELECT DISTINCT course_id, UPPER(COALESCE(section_code, 'SEC-A')) as section_code
         FROM course_enrollments
         UNION
         SELECT DISTINCT course_id, UPPER(COALESCE(section_code, 'ALL')) as section_code
         FROM attendance_sessions`
      )
      .all() as { course_id: string; section_code: string }[];

    const sectionsByCourse = new Map<string, Set<string>>();
    for (const sr of sectionRows) {
      if (!sr.section_code || sr.section_code === 'ALL') continue;
      const set = sectionsByCourse.get(sr.course_id) ?? new Set<string>();
      set.add(sr.section_code);
      sectionsByCourse.set(sr.course_id, set);
    }

    const openSessionRows = this.db
      .prepare(
        `SELECT id, course_id, UPPER(COALESCE(section_code, 'ALL')) as section_code
         FROM attendance_sessions
         WHERE status = 'OPEN'
         ORDER BY opened_at DESC`
      )
      .all() as { id: string; course_id: string; section_code: string }[];

    const openSessionsByCourse = new Map<string, Record<string, string>>();
    const openCountByCourse = new Map<string, number>();
    for (const os of openSessionRows) {
      const map = openSessionsByCourse.get(os.course_id) ?? {};
      if (!map[os.section_code]) {
        map[os.section_code] = os.id;
      }
      openSessionsByCourse.set(os.course_id, map);
      openCountByCourse.set(os.course_id, (openCountByCourse.get(os.course_id) ?? 0) + 1);
    }

    const termsByCourse = new Map<string, string[]>();
    for (const tr of termRows) {
      const arr = termsByCourse.get(tr.course_id) ?? [];
      if (!arr.includes(tr.term_code)) arr.push(tr.term_code);
      termsByCourse.set(tr.course_id, arr);
    }

    const governedTermRows = this.db
      .prepare(
        `SELECT label_ar, status, is_current
         FROM academic_terms
         ORDER BY sort_order DESC, start_date DESC`
      )
      .all() as Array<{ label_ar: string; status: string; is_current: number }>;

    const currentGovernedLabel =
      governedTermRows.find((t) => t.is_current === 1)?.label_ar ||
      governedTermRows.find((t) => t.status === 'IN_PROGRESS' || t.status === 'EXAMS_GRADING')
        ?.label_ar ||
      governedTermRows[0]?.label_ar ||
      '';
    const openAttendanceTermLabels = new Set(
      governedTermRows
        .filter((t) => t.status === 'IN_PROGRESS' || t.status === 'EXAMS_GRADING')
        .map((t) => t.label_ar)
    );

    const result: AttendanceCourseSummary[] = [];
    for (const r of rows) {
      const courseCtx = {
        id: String(r.id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
        instructorUserId: r.instructor_user_id ? String(r.instructor_user_id) : null,
      };
      if (!this.canActorAccessCourse(actor, courseCtx)) continue;

      const rawTerms = termsByCourse.get(courseCtx.id) ?? [];
      const terms =
        rawTerms.length > 0
          ? rawTerms
          : currentGovernedLabel
            ? [currentGovernedLabel]
            : [];
      const defaultTerm =
        currentGovernedLabel && terms.includes(currentGovernedLabel)
          ? currentGovernedLabel
          : terms.find((t) => openAttendanceTermLabels.has(t)) ?? terms[terms.length - 1] ?? '';

      const rawSectionSet = sectionsByCourse.get(courseCtx.id) ?? new Set<string>();
      if (rawSectionSet.size === 0) rawSectionSet.add('SEC-A');
      const sections = Array.from(rawSectionSet).sort();
      const openSessionIdsBySection = openSessionsByCourse.get(courseCtx.id) ?? {};
      const openSessionsCount = openCountByCourse.get(courseCtx.id) ?? 0;

      result.push({
        id: String(r.id),
        code: String(r.code),
        titleAr: String(r.title_ar),
        titleEn: String(r.title_en),
        credits: Number(r.credits),
        isRemedial: Number(r.is_remedial) === 1,
        departmentId: String(r.department_id),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        collegeId: String(r.college_id),
        collegeNameAr: String(r.college_name_ar),
        collegeNameEn: String(r.college_name_en),
        instructorUserId: r.instructor_user_id ? String(r.instructor_user_id) : null,
        instructorNameAr: r.instructor_name_ar ? String(r.instructor_name_ar) : null,
        instructorNameEn: r.instructor_name_en ? String(r.instructor_name_en) : null,
        terms,
        defaultTerm,
        sections,
        enrolledCount: Number(r.enrolled_count ?? 0),
        openSessionId: r.open_session_id ? String(r.open_session_id) : null,
        openSessionsCount,
        openSessionIdsBySection,
        finalizedSessionsCount: Number(r.finalized_sessions_count ?? 0),
        pendingExcusesCount: Number(r.pending_excuses_count ?? 0),
        flaggedRecalcCount: Number(r.flagged_recalc_count ?? 0),
      });
    }

    return result;
  }

  private mapSessionRow(r: Record<string, unknown>): AttendanceSession {
    return {
      id: String(r.id),
      courseId: String(r.course_id),
      courseCode: String(r.course_code),
      courseTitleAr: String(r.course_title_ar),
      courseTitleEn: String(r.course_title_en),
      termCode: String(r.term_code),
      sectionCode: r.section_code ? String(r.section_code) : 'ALL',
      sessionNumber: Number(r.session_number),
      sessionType: String(r.session_type) as AttendanceSessionType,
      topicAr: r.topic_ar ? String(r.topic_ar) : null,
      topicEn: r.topic_en ? String(r.topic_en) : null,
      openedByUserId: String(r.opened_by_user_id),
      openedByNameAr: String(r.opened_by_name_ar),
      openedByNameEn: String(r.opened_by_name_en),
      status: String(r.status) as AttendanceSession['status'],
      rotationSeconds: Number(r.rotation_seconds),
      lateGraceMinutes: Number(r.late_grace_minutes),
      qrDurationMinutes:
        r.qr_duration_minutes !== null && r.qr_duration_minutes !== undefined
          ? Number(r.qr_duration_minutes)
          : null,
      openedAt: String(r.opened_at),
      expiresAt: r.expires_at ? String(r.expires_at) : null,
      finalizedAt: r.finalized_at ? String(r.finalized_at) : null,
      totalRoster: Number(r.total_roster ?? 0),
      presentCount: Number(r.present_count ?? 0),
      lateCount: Number(r.late_count ?? 0),
      absentCount: Number(r.absent_count ?? 0),
      excusedCount: Number(r.excused_count ?? 0),
      pendingReviewCount: Number(r.pending_review_count ?? 0),
      flaggedCount: Number(r.flagged_count ?? 0),
    };
  }

  listCourseSessions(courseId: string, termCode?: string, sectionCode?: string): AttendanceSession[] {
    this.getCourseMeta(courseId);
    this.syncExpiredSessionsSync(courseId);
    const clauses: string[] = ['s.course_id = ?'];
    const args: string[] = [courseId];
    if (termCode) {
      clauses.push('s.term_code = ?');
      args.push(termCode);
    }
    const normalizedSection = sectionCode ? normalizeSectionCode(sectionCode) : 'ALL';
    if (normalizedSection !== 'ALL') {
      clauses.push('UPPER(COALESCE(s.section_code, \'ALL\')) = ?');
      args.push(normalizedSection);
    }
    const whereClause = `WHERE ${clauses.join(' AND ')}`;

    const rows = this.db
      .prepare(
        `SELECT s.id, s.course_id, s.term_code, s.section_code, s.session_number, s.session_type,
                s.topic_ar, s.topic_en, s.opened_by_user_id, s.rotation_seconds,
                s.late_grace_minutes, s.qr_duration_minutes, s.status, s.opened_at, s.expires_at, s.finalized_at,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                u.full_name_ar as opened_by_name_ar, u.full_name_en as opened_by_name_en,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id) as total_roster,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'PRESENT') as present_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'LATE') as late_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'ABSENT') as absent_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'EXCUSED') as excused_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.verification_flag = 'PENDING_REVIEW') as pending_review_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.verification_flag = 'FLAGGED') as flagged_count
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         JOIN users u ON u.id = s.opened_by_user_id
         ${whereClause}
         ORDER BY s.session_number DESC, s.opened_at DESC`
      )
      .all(...args) as Record<string, unknown>[];

    return rows.map((r) => this.mapSessionRow(r));
  }

  getSessionDetail(sessionId: string): AttendanceSessionDetail {
    this.syncExpiredSessionsSync();
    const sessRow = this.db
      .prepare(
        `SELECT s.id, s.course_id, s.term_code, s.section_code, s.session_number, s.session_type,
                s.topic_ar, s.topic_en, s.opened_by_user_id, s.rotation_seconds,
                s.late_grace_minutes, s.qr_duration_minutes, s.status, s.opened_at, s.expires_at, s.finalized_at,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                u.full_name_ar as opened_by_name_ar, u.full_name_en as opened_by_name_en,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id) as total_roster,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'PRESENT') as present_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'LATE') as late_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'ABSENT') as absent_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.status = 'EXCUSED') as excused_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.verification_flag = 'PENDING_REVIEW') as pending_review_count,
                (SELECT COUNT(*) FROM attendance_records ar WHERE ar.session_id = s.id AND ar.verification_flag = 'FLAGGED') as flagged_count
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         JOIN users u ON u.id = s.opened_by_user_id
         WHERE s.id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!sessRow) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    const recordRows = this.db
      .prepare(
        `SELECT ar.*,
                st.registration_no, st.current_state as student_lifecycle_state,
                st.academic_warnings_count,
                u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                ce.section_code as enrollment_section_code,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.status as grade_status
         FROM attendance_records ar
         JOIN students st ON st.id = ar.student_id
         JOIN users u ON u.id = st.user_id
         JOIN academic_programs p ON p.id = st.program_id
         JOIN course_enrollments ce ON ce.id = ar.enrollment_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ar.session_id = ?
         ORDER BY st.registration_no ASC`
      )
      .all(sessionId) as Record<string, unknown>[];

    const acadParams = getAcademicParameters(this.db);

    return {
      session: this.mapSessionRow(sessRow),
      records: recordRows.map((r) => ({
        id: String(r.id),
        sessionId: String(r.session_id),
        enrollmentId: String(r.enrollment_id),
        studentId: String(r.student_id),
        registrationNo: String(r.registration_no),
        fullNameAr: String(r.full_name_ar),
        fullNameEn: String(r.full_name_en),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        sectionCode: r.enrollment_section_code ? String(r.enrollment_section_code) : 'SEC-A',
        studentLifecycleState: String(r.student_lifecycle_state) as StudentLifecycleState,
        academicWarningsCount: Number(r.academic_warnings_count ?? 0),
        status: String(r.status) as AttendanceStatus,
        checkInMethod: String(r.check_in_method) as AttendanceCheckInMethod,
        verificationFlag: String(r.verification_flag) as AttendanceVerificationFlag,
        checkedInAt: r.checked_in_at ? String(r.checked_in_at) : null,
        markedByUserId: r.marked_by_user_id ? String(r.marked_by_user_id) : null,
        notes: r.notes ? String(r.notes) : null,
        recalcFlaggedExcuseId: r.recalc_flagged_excuse_id ? String(r.recalc_flagged_excuse_id) : null,
        gradeStatus: String(r.grade_status) as GradeStatus,
        currentAbsencePercentage: Number(r.absence_percentage),
        hasApprovedExcuse: Number(r.has_approved_excuse) === 1,
        isBarredFromExam: Number(r.is_barred_from_exam) === 1,
        updatedAt: String(r.updated_at),
      })),
      policy: {
        qrRotationSeconds: acadParams.qrRotationSeconds,
        lateGraceMinutes: acadParams.lateGraceMinutes,
        lateToAbsentRatio: acadParams.lateToAbsentRatio,
        absenceWarningPct: acadParams.absenceWarningPct,
        maxAbsencePct: acadParams.maxAbsencePct,
        maxAcademicWarnings: acadParams.maxAcademicWarnings,
      },
    };
  }

  openSession(params: {
    courseId: string;
    termCode: string;
    sectionCode?: string;
    sessionType: AttendanceSessionType;
    topicAr?: string;
    topicEn?: string;
    lateGraceMinutes?: number;
    qrDurationMinutes?: number;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): AttendanceSessionDetail {
    const course = this.getCourseMeta(params.courseId);
    const termCode = params.termCode.trim();
    if (!termCode) {
      throw new Decree501Error(400, 'TERM_REQUIRED', 'يرجى تحديد الفصل الدراسي.', 'Term code is required.');
    }
    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode,
      windowType: 'ATTENDANCE_MANAGE',
      targetId: course.id,
      requireCataloguedTerm: false,
    });
    const sectionCode = normalizeSectionCode(params.sectionCode);

    this.syncExpiredSessionsSync(course.id);

    const openSessions = this.db
      .prepare(
        `SELECT id, UPPER(COALESCE(section_code, 'ALL')) as section_code
         FROM attendance_sessions
         WHERE course_id = ? AND term_code = ? AND status = 'OPEN'`
      )
      .all(course.id, termCode) as Array<{ id: string; section_code: string }>;

    const conflictingOpen =
      sectionCode === 'ALL'
        ? openSessions[0]
        : openSessions.find(
            (os) => os.section_code === 'ALL' || os.section_code === sectionCode
          );

    if (conflictingOpen) {
      throw new Decree501Error(
        409,
        'OPEN_SESSION_ALREADY_EXISTS',
        sectionCode === 'ALL'
          ? 'توجد جلسة حضور مفتوحة حالياً لهذا المقرر في هذا الفصل. يرجى استكمالها أو اعتمادها أولاً.'
          : `توجد جلسة حضور مفتوحة حالياً للشعبة (${conflictingOpen.section_code}) في هذا المقرر. يرجى اعتمادها أولاً أو اختيار شعبة أخرى.`,
        sectionCode === 'ALL'
          ? 'An OPEN attendance session already exists for this course and term. Finalize it before opening another.'
          : `An OPEN attendance session already exists for section ${conflictingOpen.section_code} in this course and term.`
      );
    }

    const enrollments = (
      sectionCode === 'ALL'
        ? this.db
            .prepare(
              `SELECT ce.id as enrollment_id, ce.student_id
               FROM course_enrollments ce
               WHERE ce.course_id = ? AND ce.term_code = ?
               ORDER BY ce.id ASC`
            )
            .all(course.id, termCode)
        : this.db
            .prepare(
              `SELECT ce.id as enrollment_id, ce.student_id
               FROM course_enrollments ce
               WHERE ce.course_id = ? AND ce.term_code = ? AND UPPER(COALESCE(ce.section_code, 'SEC-A')) = ?
               ORDER BY ce.id ASC`
            )
            .all(course.id, termCode, sectionCode)
    ) as { enrollment_id: string; student_id: string }[];

    if (enrollments.length === 0) {
      throw new Decree501Error(
        400,
        sectionCode === 'ALL' ? 'NO_ENROLLMENTS_FOR_TERM' : 'NO_ENROLLMENTS_FOR_SECTION',
        sectionCode === 'ALL'
          ? `لا يوجد طلبة مسجلون في المقرر (${course.code}) للفصل (${termCode}).`
          : `لا يوجد طلبة مسجلون في الشعبة (${sectionCode}) للمقرر (${course.code}) في الفصل (${termCode}).`,
        sectionCode === 'ALL'
          ? `No enrolled students found for course ${course.code} in term ${termCode}.`
          : `No enrolled students found in section ${sectionCode} of course ${course.code} for term ${termCode}.`
      );
    }

    const maxRow = this.db
      .prepare(
        `SELECT COALESCE(MAX(session_number), 0) as max_num
         FROM attendance_sessions
         WHERE course_id = ? AND term_code = ?`
      )
      .get(course.id, termCode) as { max_num: number };
    const sessionNumber = Number(maxRow.max_num) + 1;

    const acadParams = getAcademicParameters(this.db);
    const rotationSeconds = acadParams.qrRotationSeconds;
    const lateGraceMinutes =
      typeof params.lateGraceMinutes === 'number' && Number.isFinite(params.lateGraceMinutes)
        ? Math.min(60, Math.max(1, Math.round(params.lateGraceMinutes)))
        : acadParams.lateGraceMinutes;
    const qrDurationMinutes =
      typeof params.qrDurationMinutes === 'number' && Number.isFinite(params.qrDurationMinutes)
        ? Math.min(240, Math.max(5, Math.round(params.qrDurationMinutes)))
        : 30;

    const sessionId = `att-sess-${crypto.randomUUID().slice(0, 12)}`;
    const sessionSecret = crypto.randomBytes(32).toString('hex');
    const nowMs = Date.now();
    const openedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + qrDurationMinutes * 60_000).toISOString();
    const validTypes = new Set<AttendanceSessionType>(['LECTURE', 'SEMINAR', 'LAB']);
    const sessionType: AttendanceSessionType = validTypes.has(params.sessionType)
      ? params.sessionType
      : 'LECTURE';

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO attendance_sessions (
             id, course_id, term_code, section_code, session_number, session_type,
             topic_ar, topic_en, opened_by_user_id, session_secret,
             rotation_seconds, late_grace_minutes, qr_duration_minutes, status, opened_at, expires_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?, ?)`
        )
        .run(
          sessionId,
          course.id,
          termCode,
          sectionCode,
          sessionNumber,
          sessionType,
          params.topicAr?.trim() || null,
          params.topicEn?.trim() || null,
          params.actorUserId,
          sessionSecret,
          rotationSeconds,
          lateGraceMinutes,
          qrDurationMinutes,
          openedAt,
          expiresAt
        );

      const insertRec = this.db.prepare(
        `INSERT INTO attendance_records (
           id, session_id, enrollment_id, student_id, status,
           check_in_method, verification_flag, checked_in_at, marked_by_user_id, updated_at
         ) VALUES (?, ?, ?, ?, 'ABSENT', 'MANUAL', 'VERIFIED', NULL, NULL, ?)`
      );

      for (const enr of enrollments) {
        insertRec.run(
          `att-rec-${crypto.randomUUID().slice(0, 12)}`,
          sessionId,
          enr.enrollment_id,
          enr.student_id,
          openedAt
        );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'OPEN_ATTENDANCE_SESSION',
        entityType: 'AttendanceSession',
        entityId: sessionId,
        oldValues: null,
        newValues: {
          code: course.code,
          courseId: course.id,
          termCode,
          sectionCode,
          sessionNumber,
          sessionType,
          qrDurationMinutes,
          expiresAt,
          rosterCount: enrollments.length,
        },
        decreeRef: 'Decree-501-Attendance',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getSessionDetail(sessionId);
  }

  async getRotatingToken(
    sessionId: string,
    nowMs: number = Date.now()
  ): Promise<AttendanceRotatingToken> {
    this.syncExpiredSessionsSync(undefined, nowMs);
    const row = this.db
      .prepare(
        `SELECT s.id, s.course_id, s.term_code, s.section_code, s.session_number, s.session_secret,
                s.rotation_seconds, s.status, s.expires_at, c.code as course_code
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         WHERE s.id = ?`
      )
      .get(sessionId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    if (String(row.status) !== 'OPEN') {
      throw new Decree501Error(
        409,
        'SESSION_NOT_OPEN',
        'انتهت مدة نافذة التحضير بالـ QR وتم اعتماد الجلسة ومزامنة القرار 501 تلقائياً.',
        'Timed QR window ended or session was finalized and synced to Decree 501.'
      );
    }

    const rotationSeconds = Math.max(10, Number(row.rotation_seconds || 30));
    const periodMs = rotationSeconds * 1000;
    const bucket = Math.floor(nowMs / periodMs);
    const bucketExpiresMs = (bucket + 1) * periodMs;
    const remainingSeconds = Math.max(1, Math.ceil((bucketExpiresMs - nowMs) / 1000));
    const sectionCode = row.section_code ? String(row.section_code) : 'ALL';

    const material = this.getBucketMaterial(
      String(row.session_secret),
      String(row.id),
      String(row.course_id),
      sectionCode,
      bucket
    );

    const qrDataUrl = await QRCode.toDataURL(material.qrToken, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 260,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    return {
      sessionId: String(row.id),
      courseId: String(row.course_id),
      courseCode: String(row.course_code),
      termCode: String(row.term_code),
      sectionCode,
      sessionNumber: Number(row.session_number),
      qrToken: material.qrToken,
      sixDigitCode: material.sixDigitCode,
      qrDataUrl,
      rotationSeconds,
      remainingSeconds,
      bucket,
      bucketExpiresAt: new Date(bucketExpiresMs).toISOString(),
    };
  }

  studentSelfCheckIn(params: {
    studentId: string;
    sessionId?: string;
    qrToken?: string;
    sixDigitCode?: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
    nowMs?: number;
  }): {
    sessionId: string;
    recordId: string;
    courseCode: string;
    courseTitleAr: string;
    courseTitleEn: string;
    sessionNumber: number;
    termCode: string;
    sectionCode: string;
    status: AttendanceStatus;
    checkInMethod: AttendanceCheckInMethod;
    verificationFlag: AttendanceVerificationFlag;
    checkedInAt: string;
  } {
    const nowMs = params.nowMs ?? Date.now();
    let targetSessionId = params.sessionId?.trim() ?? '';

    const rawQr = params.qrToken?.trim() ?? '';
    if (rawQr) {
      const match = ATD_QR_TOKEN_RE.exec(rawQr);
      if (!match) {
        throw new Decree501Error(
          400,
          'INVALID_ATTENDANCE_TOKEN',
          'صيغة رمز QR للحضور غير صالحة أو تالفة.',
          'Malformed attendance QR token.'
        );
      }
      const tokenSessionId = match[1];
      if (targetSessionId && targetSessionId !== tokenSessionId) {
        throw new Decree501Error(
          400,
          'SESSION_TOKEN_MISMATCH',
          'رمز QR الممسوح يخص جلسة حضور مختلفة.',
          'Scanned QR token belongs to a different attendance session.'
        );
      }
      targetSessionId = tokenSessionId;
    }

    if (!targetSessionId) {
      throw new Decree501Error(
        400,
        'SESSION_ID_REQUIRED',
        'يرجى تحديد جلسة الحضور أو مسح رمز QR صالح.',
        'Attendance session ID or QR token is required.'
      );
    }

    this.syncExpiredSessionsSync(undefined, nowMs);

    const session = this.db
      .prepare(
        `SELECT s.*, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         WHERE s.id = ?`
      )
      .get(targetSessionId) as Record<string, unknown> | undefined;

    if (!session) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    if (String(session.status) !== 'OPEN') {
      throw new Decree501Error(
        409,
        'SESSION_NOT_OPEN',
        'تم إغلاق نافذة التحضير بالـ QR ومزامنة الجلسة مع سجل القرار 501. تواصل مع أستاذ المقرر للرصد اليدوي.',
        'Timed QR session has closed and synced to Decree 501. Contact your instructor for manual roster fallback.'
      );
    }

    const enrollment = this.db
      .prepare(
        `SELECT ce.id as enrollment_id, ce.student_id, ce.section_code,
                g.status as grade_status, st.registration_no
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN students st ON st.id = ce.student_id
         WHERE ce.student_id = ? AND ce.course_id = ? AND ce.term_code = ?
         ORDER BY ce.attempt_number DESC
         LIMIT 1`
      )
      .get(params.studentId, String(session.course_id), String(session.term_code)) as
      | {
          enrollment_id: string;
          student_id: string;
          section_code: string | null;
          grade_status: GradeStatus;
          registration_no: string;
        }
      | undefined;

    if (!enrollment) {
      throw new Decree501Error(
        403,
        'NOT_ENROLLED_IN_COURSE',
        'الطالب غير مسجل في هذا المقرر لهذا الفصل الدراسي.',
        'Student is not enrolled in this course and term.'
      );
    }

    const sessionSection = String(session.section_code || 'ALL').toUpperCase();
    const enrollmentSection = String(enrollment.section_code || 'SEC-A').toUpperCase();
    if (sessionSection !== 'ALL' && enrollmentSection !== sessionSection) {
      throw new Decree501Error(
        403,
        'SECTION_MISMATCH',
        `أنت مسجل في الشعبة (${enrollmentSection}) ولا يمكنك تسجيل الحضور في جلسة الشعبة (${sessionSection}).`,
        `You are enrolled in section ${enrollmentSection} and cannot check in to a session for section ${sessionSection}.`
      );
    }

    if (enrollment.grade_status === GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'تم قفل درجات هذا المقرر نهائياً من عميد الكلية (HTTP 423 Locked).',
        'Course grade is LOCKED_BY_COLLEGE (423 Locked).'
      );
    }

    const verification = this.verifyTokenOrCode({
      sessionSecret: String(session.session_secret),
      sessionId: targetSessionId,
      courseId: String(session.course_id),
      sectionCode: sessionSection,
      rotationSeconds: Number(session.rotation_seconds || 30),
      qrToken: rawQr || undefined,
      sixDigitCode: params.sixDigitCode,
      nowMs,
    });

    if (!verification.valid) {
      throw new Decree501Error(
        401,
        'ATTENDANCE_TOKEN_EXPIRED_OR_INVALID',
        'رمز الحضور منتهي الصلاحية أو غير صحيح. يرجى استخدام الرمز الظاهر حالياً على شاشة الأستاذ.',
        'Attendance QR token or 6-digit code is expired or invalid. Use the currently active code.'
      );
    }

    let record = this.db
      .prepare(
        `SELECT * FROM attendance_records
         WHERE session_id = ? AND enrollment_id = ?`
      )
      .get(targetSessionId, enrollment.enrollment_id) as Record<string, unknown> | undefined;

    if (
      record &&
      (String(record.status) === 'PRESENT' || String(record.status) === 'LATE') &&
      String(record.check_in_method) !== 'MANUAL'
    ) {
      throw new Decree501Error(
        409,
        'ALREADY_CHECKED_IN',
        'تم تسجيل حضورك في هذه الجلسة مسبقاً.',
        'You have already checked in for this session.'
      );
    }

    const openedAtMs = parseDbTimestampMs(String(session.opened_at));
    const elapsedMinutes = Math.max(0, (nowMs - openedAtMs) / 60_000);
    const lateGraceMinutes = Number(session.late_grace_minutes || 15);
    const nextStatus: AttendanceStatus =
      elapsedMinutes <= lateGraceMinutes ? 'PRESENT' : 'LATE';
    const checkedInAt = new Date(nowMs).toISOString();
    const verificationFlag: AttendanceVerificationFlag = 'PENDING_REVIEW';
    const recordId = record
      ? String(record.id)
      : `att-rec-${crypto.randomUUID().slice(0, 12)}`;

    this.db.transaction(() => {
      if (record) {
        this.db
          .prepare(
            `UPDATE attendance_records
             SET status = ?, check_in_method = ?, verification_flag = ?,
                 checked_in_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nextStatus,
            verification.method,
            verificationFlag,
            checkedInAt,
            checkedInAt,
            recordId
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO attendance_records (
               id, session_id, enrollment_id, student_id, status,
               check_in_method, verification_flag, checked_in_at, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            recordId,
            targetSessionId,
            enrollment.enrollment_id,
            params.studentId,
            nextStatus,
            verification.method,
            verificationFlag,
            checkedInAt,
            checkedInAt
          );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'STUDENT_ATTENDANCE_CHECKIN',
        entityType: 'AttendanceRecord',
        entityId: recordId,
        oldValues: record ? { status: String(record.status) } : null,
        newValues: {
          sessionId: targetSessionId,
          code: String(session.course_code),
          sectionCode: sessionSection,
          registrationNo: enrollment.registration_no,
          status: nextStatus,
          method: verification.method,
          verificationFlag,
        },
        decreeRef: 'Decree-501-Attendance',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      sessionId: targetSessionId,
      recordId,
      courseCode: String(session.course_code),
      courseTitleAr: String(session.course_title_ar),
      courseTitleEn: String(session.course_title_en),
      sessionNumber: Number(session.session_number),
      termCode: String(session.term_code),
      sectionCode: sessionSection,
      status: nextStatus,
      checkInMethod: verification.method,
      verificationFlag,
      checkedInAt,
    };
  }

  scanStudentBadge(params: {
    sessionId: string;
    badgeTokenOrRegNo: string;
    overrideStatus?: 'PRESENT' | 'LATE' | 'FLAGGED';
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
    nowMs?: number;
  }): AttendanceScanResult {
    const raw = params.badgeTokenOrRegNo.trim();
    if (!raw) {
      throw new Decree501Error(
        400,
        'BADGE_OR_REG_REQUIRED',
        'يرجى مسح بطاقة QR للطالب أو إدخال رقم القيد.',
        'Student badge QR token or registration number is required.'
      );
    }

    const session = this.db
      .prepare(
        `SELECT s.*, c.code as course_code
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         WHERE s.id = ?`
      )
      .get(params.sessionId) as Record<string, unknown> | undefined;

    if (!session) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    if (String(session.status) !== 'OPEN') {
      throw new Decree501Error(
        409,
        'SESSION_NOT_OPEN',
        'الجلسة مغلقة/معتمدة — استخدم التعديل اليدوي بدلاً من المسح المباشر.',
        'Session is already finalized. Use manual override to adjust records.'
      );
    }

    let extractedInput = raw;
    if (raw.includes('verify=')) {
      try {
        const parsedUrl = new URL(raw.startsWith('http') ? raw : `http://local/${raw.replace(/^\/+/, '')}`);
        const v = parsedUrl.searchParams.get('verify');
        if (v) extractedInput = v.trim();
      } catch {
        const idx = raw.indexOf('verify=');
        if (idx >= 0) {
          extractedInput = raw.slice(idx + 7).split('&')[0].trim();
        }
      }
    }

    let targetRegNo = '';
    let isBadgeQr = false;

    if (extractedInput.startsWith('STUQR1.')) {
      isBadgeQr = true;
      const verified = this.reportsService.verifyStudentProfileQrToken(extractedInput);
      if (!verified.result.valid || !verified.result.registrationNo) {
        throw new Decree501Error(
          verified.httpStatus || 401,
          verified.result.status || 'INVALID_BADGE_QR',
          verified.result.messageAr || 'بطاقة الطالب الممسوحة غير صالحة أو ملغاة.',
          verified.result.messageEn || 'Scanned student QR badge is invalid, expired, or revoked.'
        );
      }
      targetRegNo = verified.result.registrationNo;
    } else {
      targetRegNo = extractedInput.toUpperCase();
    }

    const enrollment = this.db
      .prepare(
        `SELECT ce.id as enrollment_id, ce.section_code, ce.absence_percentage, ce.is_barred_from_exam,
                st.id as student_id, st.registration_no, st.current_state, st.academic_warnings_count,
                u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                g.status as grade_status
         FROM course_enrollments ce
         JOIN students st ON st.id = ce.student_id
         JOIN users u ON u.id = st.user_id
         JOIN academic_programs p ON p.id = st.program_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE UPPER(st.registration_no) = ? AND ce.course_id = ? AND ce.term_code = ?
         ORDER BY ce.attempt_number DESC
         LIMIT 1`
      )
      .get(targetRegNo.toUpperCase(), String(session.course_id), String(session.term_code)) as
      | {
          enrollment_id: string;
          section_code: string | null;
          absence_percentage: number;
          is_barred_from_exam: number;
          student_id: string;
          registration_no: string;
          current_state: StudentLifecycleState;
          academic_warnings_count: number;
          full_name_ar: string;
          full_name_en: string;
          program_name_ar: string;
          program_name_en: string;
          grade_status: GradeStatus;
        }
      | undefined;

    if (!enrollment) {
      throw new Decree501Error(
        404,
        'STUDENT_NOT_ENROLLED_IN_COURSE',
        `الطالب (${targetRegNo}) غير مسجل في هذا المقرر (${String(session.course_code)}) للفصل الحالي.`,
        `Student (${targetRegNo}) is not enrolled in ${String(session.course_code)} for this term.`
      );
    }

    const sessionSection = String(session.section_code || 'ALL').toUpperCase();
    const enrollmentSection = String(enrollment.section_code || 'SEC-A').toUpperCase();
    if (sessionSection !== 'ALL' && enrollmentSection !== sessionSection) {
      throw new Decree501Error(
        403,
        'SECTION_MISMATCH',
        `الطالب (${enrollment.registration_no}) مسجل في الشعبة (${enrollmentSection}) وليس ضمن شعبة هذه الجلسة (${sessionSection}).`,
        `Student ${enrollment.registration_no} belongs to section ${enrollmentSection}, not session section ${sessionSection}.`
      );
    }

    if (enrollment.grade_status === GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'سجل الطالب مقفل نهائياً من عميد الكلية (HTTP 423 Locked).',
        'Student grade is LOCKED_BY_COLLEGE (423 Locked).'
      );
    }

    const nowMs = params.nowMs ?? Date.now();
    const openedAtMs = parseDbTimestampMs(String(session.opened_at));
    const elapsedMinutes = Math.max(0, (nowMs - openedAtMs) / 60_000);
    const lateGraceMinutes = Number(session.late_grace_minutes || 15);
    const autoStatus: AttendanceStatus =
      elapsedMinutes <= lateGraceMinutes ? 'PRESENT' : 'LATE';

    const existingRec = this.db
      .prepare('SELECT id, status FROM attendance_records WHERE session_id = ? AND enrollment_id = ?')
      .get(params.sessionId, enrollment.enrollment_id) as
      | { id: string; status: string }
      | undefined;

    let nextStatus: AttendanceStatus = autoStatus;
    let verificationFlag: AttendanceVerificationFlag = 'VERIFIED';

    if (params.overrideStatus === 'PRESENT') {
      nextStatus = 'PRESENT';
    } else if (params.overrideStatus === 'LATE') {
      nextStatus = 'LATE';
    } else if (params.overrideStatus === 'FLAGGED') {
      nextStatus =
        existingRec && (existingRec.status === 'PRESENT' || existingRec.status === 'LATE')
          ? (existingRec.status as AttendanceStatus)
          : autoStatus;
      verificationFlag = 'FLAGGED';
    }

    const checkInMethod: AttendanceCheckInMethod = isBadgeQr ? 'STUDENT_BADGE_QR' : 'MANUAL';
    const checkedInAt = new Date(nowMs).toISOString();

    const recordId = existingRec
      ? existingRec.id
      : `att-rec-${crypto.randomUUID().slice(0, 12)}`;

    this.db.transaction(() => {
      if (existingRec) {
        this.db
          .prepare(
            `UPDATE attendance_records
             SET status = ?, check_in_method = ?, verification_flag = ?,
                 checked_in_at = ?, marked_by_user_id = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            nextStatus,
            checkInMethod,
            verificationFlag,
            checkedInAt,
            params.actorUserId,
            checkedInAt,
            recordId
          );
      } else {
        this.db
          .prepare(
            `INSERT INTO attendance_records (
               id, session_id, enrollment_id, student_id, status,
               check_in_method, verification_flag, checked_in_at, marked_by_user_id, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            recordId,
            params.sessionId,
            enrollment.enrollment_id,
            enrollment.student_id,
            nextStatus,
            checkInMethod,
            verificationFlag,
            checkedInAt,
            params.actorUserId,
            checkedInAt
          );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'INSTRUCTOR_BADGE_ATTENDANCE_SCAN',
        entityType: 'AttendanceRecord',
        entityId: recordId,
        oldValues: existingRec ? { status: existingRec.status } : null,
        newValues: {
          sessionId: params.sessionId,
          code: String(session.course_code),
          sectionCode: enrollmentSection,
          registrationNo: enrollment.registration_no,
          status: nextStatus,
          method: checkInMethod,
          verificationFlag,
        },
        decreeRef: 'Decree-501-Attendance',
        ipAddress: params.ipAddress,
      });
    })();

    const acadParams = getAcademicParameters(this.db);
    const barredRow = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM course_enrollments
         WHERE student_id = ? AND is_barred_from_exam = 1 AND has_approved_excuse = 0`
      )
      .get(enrollment.student_id) as { cnt: number };
    const barredCoursesCount = Number(barredRow?.cnt ?? 0);
    const isBarred = Number(enrollment.is_barred_from_exam) === 1;
    const warningsCount = Number(enrollment.academic_warnings_count ?? 0);
    const stState = enrollment.current_state;

    let lifecycleNoticeAr: string | null = null;
    let lifecycleNoticeEn: string | null = null;
    if (
      TERMINAL_STATE_SET.has(stState) ||
      stState === StudentLifecycleState.SUSPENDED ||
      stState === StudentLifecycleState.INTERRUPTED
    ) {
      lifecycleNoticeAr = `تنبيه الحالة الأكاديمية: الطالب في حالة (${stState}) — يرجى التحقق من سجل القيد.`;
      lifecycleNoticeEn = `Lifecycle Alert: Student is currently ${stState} — verify academic standing.`;
    } else if (isBarred) {
      lifecycleNoticeAr = `تنبيه القرار 501: الطالب محروم حالياً من الامتحان النهائي في هذا المقرر (${Number(enrollment.absence_percentage).toFixed(1)}%).`;
      lifecycleNoticeEn = `Decree 501 Alert: Student is currently barred from exam in this course (${Number(enrollment.absence_percentage).toFixed(1)}%).`;
    } else if (warningsCount > 0 && warningsCount >= acadParams.maxAcademicWarnings - 1) {
      lifecycleNoticeAr = `تنبيه الإنذارات: لدى الطالب ${warningsCount} من ${acadParams.maxAcademicWarnings} إنذارات أكاديمية مسجلة.`;
      lifecycleNoticeEn = `Warning Cap Alert: Student holds ${warningsCount} of ${acadParams.maxAcademicWarnings} allowed academic warnings.`;
    }

    return {
      recordId,
      studentId: enrollment.student_id,
      registrationNo: enrollment.registration_no,
      fullNameAr: enrollment.full_name_ar,
      fullNameEn: enrollment.full_name_en,
      programNameAr: enrollment.program_name_ar,
      programNameEn: enrollment.program_name_en,
      sectionCode: enrollmentSection,
      status: nextStatus,
      checkInMethod,
      verificationFlag,
      checkedInAt,
      currentAbsencePercentage: Number(enrollment.absence_percentage),
      isBarredFromExam: isBarred,
      studentLifecycleState: stState,
      academicWarningsCount: warningsCount,
      maxAcademicWarnings: acadParams.maxAcademicWarnings,
      barredCoursesCount,
      lifecycleNoticeAr,
      lifecycleNoticeEn,
    };
  }

  manualOverrideRecord(params: {
    sessionId: string;
    recordId: string;
    status?: AttendanceStatus;
    verificationFlag?: AttendanceVerificationFlag;
    notes?: string | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): AttendanceSessionDetail {
    const validStatuses = new Set<AttendanceStatus>(['PRESENT', 'LATE', 'ABSENT', 'EXCUSED']);
    const validFlags = new Set<AttendanceVerificationFlag>([
      'VERIFIED',
      'PENDING_REVIEW',
      'FLAGGED',
    ]);

    if (params.status !== undefined && !validStatuses.has(params.status)) {
      throw new Decree501Error(400, 'INVALID_STATUS', 'حالة الحضور غير صالحة.', 'Invalid attendance status.');
    }
    if (params.verificationFlag !== undefined && !validFlags.has(params.verificationFlag)) {
      throw new Decree501Error(400, 'INVALID_FLAG', 'علامة التحقق غير صالحة.', 'Invalid verification flag.');
    }

    const row = this.db
      .prepare(
        `SELECT ar.*, s.course_id, s.term_code, s.status as session_status,
                c.code as course_code, st.registration_no, g.status as grade_status
         FROM attendance_records ar
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN students st ON st.id = ar.student_id
         JOIN grades g ON g.enrollment_id = ar.enrollment_id
         WHERE ar.id = ? AND ar.session_id = ?`
      )
      .get(params.recordId, params.sessionId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_RECORD_NOT_FOUND',
        'سجل الحضور غير موجود في هذه الجلسة.',
        'Attendance record not found in this session.'
      );
    }

    if (String(row.grade_status) === GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'الدرجة مقفلة نهائياً من عميد الكلية (HTTP 423 Locked) ولا يمكن تعديل سجل الغياب.',
        'Grade is LOCKED_BY_COLLEGE (423 Locked); attendance record cannot be modified.'
      );
    }

    const prevStatus = String(row.status) as AttendanceStatus;
    const prevFlag = String(row.verification_flag) as AttendanceVerificationFlag;
    const prevMethod = String(row.check_in_method) as AttendanceCheckInMethod;
    const nextStatus = params.status ?? prevStatus;
    const nextFlag =
      params.verificationFlag ??
      (params.status && params.status !== prevStatus ? 'VERIFIED' : prevFlag);
    const nextMethod: AttendanceCheckInMethod =
      params.status && params.status !== prevStatus
        ? nextStatus === 'EXCUSED'
          ? 'EXCUSE_APPROVED'
          : 'MANUAL'
        : prevMethod;

    const nowIso = new Date().toISOString();
    const nextCheckedInAt =
      nextStatus === 'ABSENT'
        ? null
        : row.checked_in_at
          ? String(row.checked_in_at)
          : nextStatus === 'PRESENT' || nextStatus === 'LATE'
            ? nowIso
            : null;

    const nextNotes =
      params.notes !== undefined
        ? params.notes?.trim() || null
        : row.notes
          ? String(row.notes)
          : null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE attendance_records
           SET status = ?, check_in_method = ?, verification_flag = ?,
               checked_in_at = ?, marked_by_user_id = ?, notes = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextStatus,
          nextMethod,
          nextFlag,
          nextCheckedInAt,
          params.actorUserId,
          nextNotes,
          nowIso,
          params.recordId
        );

      if (String(row.session_status) === 'FINALIZED') {
        this.recalculateEnrollmentsForCourseTerm(
          String(row.course_id),
          String(row.term_code),
          [String(row.enrollment_id)],
          {
            actorUserId: params.actorUserId,
            actorRole: params.actorRole,
            ipAddress: params.ipAddress,
          }
        );
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'MANUAL_ATTENDANCE_OVERRIDE',
        entityType: 'AttendanceRecord',
        entityId: params.recordId,
        oldValues: { status: prevStatus, verificationFlag: prevFlag },
        newValues: {
          sessionId: params.sessionId,
          code: String(row.course_code),
          registrationNo: String(row.registration_no),
          status: nextStatus,
          verificationFlag: nextFlag,
          notes: nextNotes,
        },
        decreeRef: 'Decree-501-Attendance',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getSessionDetail(params.sessionId);
  }

  updateEnrollmentSection(params: {
    courseId: string;
    enrollmentId: string;
    sectionCode: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): {
    enrollmentId: string;
    courseId: string;
    studentId: string;
    prevSectionCode: string;
    sectionCode: string;
  } {
    const sectionCode = normalizeSpecificSectionCode(params.sectionCode);
    const enr = this.db
      .prepare(
        `SELECT ce.id, ce.course_id, ce.student_id, ce.section_code, ce.term_code,
                g.status as grade_status, st.registration_no, c.code as course_code
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN students st ON st.id = ce.student_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.id = ? AND ce.course_id = ?`
      )
      .get(params.enrollmentId, params.courseId) as Record<string, unknown> | undefined;

    if (!enr) {
      throw new Decree501Error(
        404,
        'ENROLLMENT_NOT_FOUND',
        'تسجيل الطالب في هذا المقرر غير موجود.',
        'Course enrollment not found.'
      );
    }

    if (String(enr.grade_status) === GradeStatus.LOCKED_BY_COLLEGE) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'تم قفل درجة المقرر من عميد الكلية ولا يمكن تعديل الشعبة (HTTP 423 Locked).',
        'Course grade is LOCKED_BY_COLLEGE (423 Locked); section cannot be modified.'
      );
    }

    const prevSectionCode = enr.section_code ? String(enr.section_code).toUpperCase() : 'SEC-A';
    if (prevSectionCode !== sectionCode) {
      this.db.transaction(() => {
        this.db
          .prepare('UPDATE course_enrollments SET section_code = ? WHERE id = ?')
          .run(sectionCode, params.enrollmentId);

        writeAuditLog(this.db, {
          userId: params.actorUserId,
          roleUsed: params.actorRole,
          action: 'UPDATE_COURSE_SECTION',
          entityType: 'CourseEnrollment',
          entityId: params.enrollmentId,
          oldValues: { sectionCode: prevSectionCode },
          newValues: {
            courseId: params.courseId,
            courseCode: String(enr.course_code),
            termCode: String(enr.term_code),
            registrationNo: String(enr.registration_no),
            sectionCode,
          },
          decreeRef: 'Decree-501-Attendance-Sections',
          ipAddress: params.ipAddress,
        });
      })();
    }

    return {
      enrollmentId: params.enrollmentId,
      courseId: params.courseId,
      studentId: String(enr.student_id),
      prevSectionCode,
      sectionCode,
    };
  }

  confirmAllPending(params: {
    sessionId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): { confirmedCount: number; detail: AttendanceSessionDetail } {
    const sess = this.getSessionMeta(params.sessionId);
    const nowIso = new Date().toISOString();
    let confirmedCount = 0;

    this.db.transaction(() => {
      const info = this.db
        .prepare(
          `UPDATE attendance_records
           SET verification_flag = 'VERIFIED', marked_by_user_id = ?, updated_at = ?
           WHERE session_id = ? AND verification_flag = 'PENDING_REVIEW'`
        )
        .run(params.actorUserId, nowIso, params.sessionId);
      confirmedCount = info.changes;

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CONFIRM_ATTENDANCE_VERIFICATIONS',
        entityType: 'AttendanceSession',
        entityId: params.sessionId,
        oldValues: null,
        newValues: {
          courseId: sess.courseId,
          termCode: sess.termCode,
          sectionCode: sess.sectionCode,
          confirmedCount,
        },
        decreeRef: 'Decree-501-Attendance',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      confirmedCount,
      detail: this.getSessionDetail(params.sessionId),
    };
  }

  private resolveLifecycleActor(actorCtx?: {
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): { actorUserId: string; actorRole: RoleCode; ipAddress?: string } {
    if (actorCtx?.actorUserId) return actorCtx;
    const fallback = this.db
      .prepare("SELECT id FROM users WHERE role = 'GRAD_REGISTRAR' OR id = 'usr-registrar' LIMIT 1")
      .get() as { id: string } | undefined;
    const anyUser =
      fallback ??
      (this.db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string } | undefined);
    return {
      actorUserId: anyUser?.id ?? 'usr-registrar',
      actorRole: RoleCode.GRAD_REGISTRAR,
      ipAddress: actorCtx?.ipAddress,
    };
  }

  recalculateEnrollmentsForCourseTerm(
    courseId: string,
    termCode: string,
    onlyEnrollmentIds?: string[],
    actorCtx?: {
      actorUserId: string;
      actorRole: RoleCode;
      ipAddress?: string;
    }
  ): {
    totalFinalizedSessions: number;
    params: AcademicParameters;
    updated: Array<{
      enrollmentId: string;
      studentId: string;
      registrationNo: string;
      prevAbsencePct: number;
      nextAbsencePct: number;
      prevBarred: boolean;
      nextBarred: boolean;
      hasApprovedExcuse: boolean;
    }>;
    skippedLocked: Array<{
      enrollmentId: string;
      studentId: string;
      registrationNo: string;
    }>;
    lifecycleUpdates: AttendanceLifecycleUpdate[];
  } {
    const acadParams = getAcademicParameters(this.db);
    const resolvedActor = this.resolveLifecycleActor(actorCtx);

    const finalizedSessions = this.db
      .prepare(
        `SELECT id FROM attendance_sessions
         WHERE course_id = ? AND term_code = ? AND status = 'FINALIZED'`
      )
      .all(courseId, termCode) as { id: string }[];
    const totalFinalizedSessions = finalizedSessions.length;

    const enrollments = this.db
      .prepare(
        `SELECT ce.id as enrollment_id, ce.student_id, ce.section_code,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                ce.attendance_warning_issued, ce.attendance_barring_logged,
                st.registration_no, st.current_state as student_state, st.academic_warnings_count,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en, c.is_remedial, p.min_course_pass_grade,
                g.id as grade_id, g.status as grade_status,
                g.midterm_score, g.research_activity, g.final_exam_score
         FROM course_enrollments ce
         JOIN students st ON st.id = ce.student_id
         JOIN academic_programs p ON p.id = st.program_id
         JOIN courses c ON c.id = ce.course_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.course_id = ? AND ce.term_code = ?`
      )
      .all(courseId, termCode) as Record<string, unknown>[];

    const filterSet = onlyEnrollmentIds ? new Set(onlyEnrollmentIds) : null;
    const updated: Array<{
      enrollmentId: string;
      studentId: string;
      registrationNo: string;
      prevAbsencePct: number;
      nextAbsencePct: number;
      prevBarred: boolean;
      nextBarred: boolean;
      hasApprovedExcuse: boolean;
    }> = [];
    const skippedLocked: Array<{
      enrollmentId: string;
      studentId: string;
      registrationNo: string;
    }> = [];
    const lifecycleUpdates: AttendanceLifecycleUpdate[] = [];
    const studentSnapshot = new Map<
      string,
      { state: StudentLifecycleState; warningsCount: number }
    >();

    for (const enr of enrollments) {
      const enrollmentId = String(enr.enrollment_id);
      if (filterSet && !filterSet.has(enrollmentId)) continue;

      const studentId = String(enr.student_id);
      const registrationNo = String(enr.registration_no);
      const courseCode = String(enr.course_code);

      if (String(enr.grade_status) === GradeStatus.LOCKED_BY_COLLEGE) {
        skippedLocked.push({ enrollmentId, studentId, registrationNo });
        continue;
      }

      const counts = this.db
        .prepare(
          `SELECT
             COUNT(*) as total_cnt,
             SUM(CASE WHEN ar.status = 'ABSENT' THEN 1 ELSE 0 END) as absent_cnt,
             SUM(CASE WHEN ar.status = 'LATE' THEN 1 ELSE 0 END) as late_cnt
           FROM attendance_records ar
           JOIN attendance_sessions s ON s.id = ar.session_id
           WHERE ar.enrollment_id = ? AND s.course_id = ? AND s.term_code = ? AND s.status = 'FINALIZED'`
        )
        .get(enrollmentId, courseId, termCode) as
        | { total_cnt: number | null; absent_cnt: number | null; late_cnt: number | null }
        | undefined;

      const enrollmentSessionsCount = Number(counts?.total_cnt ?? 0);
      const absentCount = Number(counts?.absent_cnt ?? 0);
      const lateCount = Number(counts?.late_cnt ?? 0);
      const ratio = Math.max(1, acadParams.lateToAbsentRatio);
      const effectiveAbsences = absentCount + Math.floor(lateCount / ratio);
      const nextAbsencePct =
        enrollmentSessionsCount > 0
          ? Number(Math.min(100, (effectiveAbsences / enrollmentSessionsCount) * 100).toFixed(1))
          : 0;

      const prevAbsencePct = Number(enr.absence_percentage);
      const prevBarred = Number(enr.is_barred_from_exam) === 1;
      const hasApprovedExcuse = Number(enr.has_approved_excuse) === 1;
      // Libyan Academy 2022 Regulation — Article 37: ≥ 25% unexcused absence bars from final exam
      const nextBarred = nextAbsencePct >= acadParams.maxAbsencePct && !hasApprovedExcuse;

      const prevWarnFlag = Number(enr.attendance_warning_issued ?? 0) === 1;
      const prevBarringLogged = Number(enr.attendance_barring_logged ?? 0) === 1;
      const nextWarnFlag = !nextBarred && nextAbsencePct > acadParams.absenceWarningPct;
      const nextBarringLogged = nextBarred;

      this.db
        .prepare(
          `UPDATE course_enrollments
           SET absence_percentage = ?, is_barred_from_exam = ?,
               attendance_warning_issued = ?, attendance_barring_logged = ?
           WHERE id = ?`
        )
        .run(
          nextAbsencePct,
          nextBarred ? 1 : 0,
          nextWarnFlag ? 1 : 0,
          nextBarringLogged ? 1 : 0,
          enrollmentId
        );

      if (nextBarred) {
        this.db
          .prepare(
            `UPDATE grades
             SET final_exam_score = 0, total_score = 0, is_passed = 0,
                 grade_label_ar = 'محروم (تجاوز نسبة الغياب)',
                 grade_label_en = ?
             WHERE id = ?`
          )
          .run(`Barred (Absence >= ${acadParams.maxAbsencePct}%)`, String(enr.grade_id));
      } else if (prevBarred && !nextBarred) {
        const midterm = Number(enr.midterm_score ?? 0);
        const activity = Number(enr.research_activity ?? 0);
        const finalScore = Number(enr.final_exam_score ?? 0);
        const total = Number((midterm + activity + finalScore).toFixed(2));
        const isDraftZero =
          String(enr.grade_status) === GradeStatus.DRAFT && total === 0;
        if (isDraftZero) {
          this.db
            .prepare(
              `UPDATE grades
               SET total_score = 0, is_passed = NULL,
                   grade_label_ar = 'قيد الرصد', grade_label_en = 'Pending'
               WHERE id = ?`
            )
            .run(String(enr.grade_id));
        } else {
          const isPassed = total >= Number(enr.min_course_pass_grade) ? 1 : 0;
          const labels = mapLibyanGradeLabel(total, Number(enr.is_remedial) === 1, acadParams);
          this.db
            .prepare(
              `UPDATE grades
               SET total_score = ?, is_passed = ?, grade_label_ar = ?, grade_label_en = ?
               WHERE id = ?`
            )
            .run(total, isPassed, labels.ar, labels.en, String(enr.grade_id));
        }
      }

      // Direct Student Lifecycle & Academic Warning Integration
      const curSnap = studentSnapshot.get(studentId) ?? {
        state: String(enr.student_state) as StudentLifecycleState,
        warningsCount: Number(enr.academic_warnings_count ?? 0),
      };
      const prevState = curSnap.state;
      const prevWarningsCount = curSnap.warningsCount;
      const decreeRef = `ATTENDANCE-${courseCode}-${termCode}`;

      if (nextBarringLogged && !prevBarringLogged) {
        const nextWarningsCount = prevWarningsCount + 1;
        let nextState = prevState;
        let eventName = 'ATTENDANCE_EXAM_BARRING_WARNING';

        if (
          !TERMINAL_STATE_SET.has(prevState) &&
          ATTENDANCE_DISMISSAL_ELIGIBLE_STATES.has(prevState) &&
          nextWarningsCount >= acadParams.maxAcademicWarnings
        ) {
          nextState = StudentLifecycleState.DISMISSED_ACADEMIC;
          eventName = 'AUTO_ATTENDANCE_ACADEMIC_DISMISSAL';
        }

        this.db
          .prepare('UPDATE students SET academic_warnings_count = ?, current_state = ? WHERE id = ?')
          .run(nextWarningsCount, nextState, studentId);

        const trnNotes =
          nextState === StudentLifecycleState.DISMISSED_ACADEMIC
            ? `فصل أكاديمي تلقائي وفق القرار 501 لبلوغ ${nextWarningsCount}/${acadParams.maxAcademicWarnings} إنذارات بعد الحرمان في ${courseCode} (${nextAbsencePct}%).`
            : `إنذار أكاديمي وحرمان امتحان في ${courseCode} لبلوغ أو تجاوز نسبة الغياب (${nextAbsencePct}% ≥ ${acadParams.maxAbsencePct}%). الإنذارات: ${nextWarningsCount}/${acadParams.maxAcademicWarnings}.`;

        this.db
          .prepare(
            `INSERT INTO student_state_transitions (
               id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            `trn-${crypto.randomUUID()}`,
            studentId,
            prevState,
            nextState,
            eventName,
            decreeRef,
            trnNotes,
            resolvedActor.actorUserId,
            resolvedActor.actorRole
          );

        writeAuditLog(this.db, {
          userId: resolvedActor.actorUserId,
          roleUsed: resolvedActor.actorRole,
          action: `LIFECYCLE_${eventName}`,
          entityType: 'Student',
          entityId: studentId,
          oldValues: { currentState: prevState, academicWarningsCount: prevWarningsCount },
          newValues: {
            currentState: nextState,
            academicWarningsCount: nextWarningsCount,
            courseCode,
            termCode,
            absencePercentage: nextAbsencePct,
          },
          decreeRef,
          ipAddress: resolvedActor.ipAddress,
        });

        studentSnapshot.set(studentId, { state: nextState, warningsCount: nextWarningsCount });
        lifecycleUpdates.push({
          studentId,
          registrationNo,
          courseCode,
          termCode,
          eventName,
          prevState,
          nextState,
          prevWarningsCount,
          nextWarningsCount,
          absencePercentage: nextAbsencePct,
          isBarredFromExam: true,
        });
      } else if (!nextBarringLogged && prevBarringLogged) {
        const nextWarningsCount = Math.max(0, prevWarningsCount - 1);
        this.db
          .prepare('UPDATE students SET academic_warnings_count = ? WHERE id = ?')
          .run(nextWarningsCount, studentId);

        const clearNotes = `رفع حالة الحرمان والإنذار في ${courseCode} بعد تعديل الحضور أو اعتماد عذر (نسبة الغياب: ${nextAbsencePct}%). الإنذارات: ${nextWarningsCount}/${acadParams.maxAcademicWarnings}.`;
        this.db
          .prepare(
            `INSERT INTO student_state_transitions (
               id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
             ) VALUES (?, ?, ?, ?, 'ATTENDANCE_BARRING_CLEARED', ?, ?, ?, ?)`
          )
          .run(
            `trn-${crypto.randomUUID()}`,
            studentId,
            prevState,
            prevState,
            decreeRef,
            clearNotes,
            resolvedActor.actorUserId,
            resolvedActor.actorRole
          );

        writeAuditLog(this.db, {
          userId: resolvedActor.actorUserId,
          roleUsed: resolvedActor.actorRole,
          action: 'LIFECYCLE_ATTENDANCE_BARRING_CLEARED',
          entityType: 'Student',
          entityId: studentId,
          oldValues: { currentState: prevState, academicWarningsCount: prevWarningsCount },
          newValues: {
            currentState: prevState,
            academicWarningsCount: nextWarningsCount,
            courseCode,
            termCode,
            absencePercentage: nextAbsencePct,
          },
          decreeRef,
          ipAddress: resolvedActor.ipAddress,
        });

        studentSnapshot.set(studentId, { state: prevState, warningsCount: nextWarningsCount });
        lifecycleUpdates.push({
          studentId,
          registrationNo,
          courseCode,
          termCode,
          eventName: 'ATTENDANCE_BARRING_CLEARED',
          prevState,
          nextState: prevState,
          prevWarningsCount,
          nextWarningsCount,
          absencePercentage: nextAbsencePct,
          isBarredFromExam: false,
        });
      } else if (nextWarnFlag && !prevWarnFlag) {
        const warnNotes = `تنبيه بلوغ عتبة الغياب المبكر في ${courseCode} (${nextAbsencePct}% > ${acadParams.absenceWarningPct}%).`;
        this.db
          .prepare(
            `INSERT INTO student_state_transitions (
               id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
             ) VALUES (?, ?, ?, ?, 'ATTENDANCE_THRESHOLD_WARNING', ?, ?, ?, ?)`
          )
          .run(
            `trn-${crypto.randomUUID()}`,
            studentId,
            prevState,
            prevState,
            decreeRef,
            warnNotes,
            resolvedActor.actorUserId,
            resolvedActor.actorRole
          );

        writeAuditLog(this.db, {
          userId: resolvedActor.actorUserId,
          roleUsed: resolvedActor.actorRole,
          action: 'LIFECYCLE_ATTENDANCE_THRESHOLD_WARNING',
          entityType: 'Student',
          entityId: studentId,
          oldValues: { currentState: prevState, academicWarningsCount: prevWarningsCount },
          newValues: {
            currentState: prevState,
            academicWarningsCount: prevWarningsCount,
            courseCode,
            termCode,
            absencePercentage: nextAbsencePct,
          },
          decreeRef,
          ipAddress: resolvedActor.ipAddress,
        });

        this.notificationService.dispatchAttendanceWarningAlertSync({
          studentId,
          courseId,
          courseCode,
          courseTitleAr: String(enr.course_title_ar ?? courseCode),
          courseTitleEn: String(enr.course_title_en ?? courseCode),
          termCode,
          sectionCode: enr.section_code ? String(enr.section_code) : undefined,
          absencePercentage: nextAbsencePct,
          warningThresholdPct: acadParams.absenceWarningPct,
          maxAbsencePct: acadParams.maxAbsencePct,
          actorUserId: resolvedActor.actorUserId,
          actorRole: resolvedActor.actorRole,
          ipAddress: resolvedActor.ipAddress,
        });

        lifecycleUpdates.push({
          studentId,
          registrationNo,
          courseCode,
          termCode,
          eventName: 'ATTENDANCE_THRESHOLD_WARNING',
          prevState,
          nextState: prevState,
          prevWarningsCount,
          nextWarningsCount: prevWarningsCount,
          absencePercentage: nextAbsencePct,
          isBarredFromExam: false,
        });
      }

      updated.push({
        enrollmentId,
        studentId,
        registrationNo,
        prevAbsencePct,
        nextAbsencePct,
        prevBarred,
        nextBarred,
        hasApprovedExcuse,
      });
    }

    return {
      totalFinalizedSessions,
      params: acadParams,
      updated,
      skippedLocked,
      lifecycleUpdates,
    };
  }

  async finalizeSession(params: {
    sessionId: string;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): Promise<{
    detail: AttendanceSessionDetail;
    newlyWarnedStudents: Array<{ studentId: string; registrationNo: string; absencePercentage: number }>;
    newlyBarredStudents: Array<{ studentId: string; registrationNo: string; absencePercentage: number }>;
    skippedLockedCount: number;
    lifecycleUpdates: AttendanceLifecycleUpdate[];
  }> {
    const sess = this.getSessionMeta(params.sessionId);
    if (sess.status !== 'OPEN') {
      throw new Decree501Error(
        409,
        'SESSION_ALREADY_FINALIZED',
        'تم اعتماد هذه الجلسة وإغلاقها مسبقاً.',
        'Attendance session is already finalized.'
      );
    }

    const course = this.getCourseMeta(sess.courseId);
    new AcademicTermService(this.db).assertTermWindowOpen({
      termCode: sess.termCode,
      windowType: 'ATTENDANCE_MANAGE',
      targetId: course.id,
      requireCataloguedTerm: false,
    });
    const finalizedAt = new Date().toISOString();

    let syncResult!: ReturnType<AttendanceService['recalculateEnrollmentsForCourseTerm']>;

    this.db.transaction(() => {
      // Auto-confirm any remaining PENDING_REVIEW check-ins on explicit finalization
      this.db
        .prepare(
          `UPDATE attendance_records
           SET verification_flag = 'VERIFIED', updated_at = ?
           WHERE session_id = ? AND verification_flag = 'PENDING_REVIEW'`
        )
        .run(finalizedAt, params.sessionId);

      this.db
        .prepare(
          `UPDATE attendance_sessions
           SET status = 'FINALIZED', finalized_at = ?
           WHERE id = ?`
        )
        .run(finalizedAt, params.sessionId);

      syncResult = this.recalculateEnrollmentsForCourseTerm(
        sess.courseId,
        sess.termCode,
        undefined,
        {
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        }
      );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'FINALIZE_ATTENDANCE_SESSION',
        entityType: 'AttendanceSession',
        entityId: params.sessionId,
        oldValues: { status: 'OPEN' },
        newValues: {
          status: 'FINALIZED',
          code: course.code,
          termCode: sess.termCode,
          sectionCode: sess.sectionCode,
          totalFinalizedSessions: syncResult.totalFinalizedSessions,
          updatedEnrollments: syncResult.updated.length,
          barredCount: syncResult.updated.filter((u) => u.nextBarred).length,
          skippedLockedCount: syncResult.skippedLocked.length,
          lifecycleUpdatesCount: syncResult.lifecycleUpdates.length,
        },
        decreeRef: 'Decree-501-Attendance-Sync',
        ipAddress: params.ipAddress,
      });
    })();

    const newlyBarredStudents: Array<{
      studentId: string;
      registrationNo: string;
      absencePercentage: number;
    }> = [];
    const newlyWarnedStudents: Array<{
      studentId: string;
      registrationNo: string;
      absencePercentage: number;
    }> = [];

    for (const u of syncResult.updated) {
      if (u.nextBarred && !u.prevBarred) {
        newlyBarredStudents.push({
          studentId: u.studentId,
          registrationNo: u.registrationNo,
          absencePercentage: u.nextAbsencePct,
        });
        await this.notificationService.notifyCriticalLifecycleEvent({
          studentId: u.studentId,
          eventType: 'ATTENDANCE_BARRED',
          decreeRef: `ATTENDANCE-${course.code}`,
          notes: `${course.code} (${sess.termCode} · ${sess.sectionCode}): نسبة الغياب ${u.nextAbsencePct.toFixed(1)}% (> ${syncResult.params.maxAbsencePct}%).`,
          courseId: sess.courseId,
          termCode: sess.termCode,
          absencePercentage: u.nextAbsencePct,
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        });
      } else if (
        !u.nextBarred &&
        u.nextAbsencePct > syncResult.params.absenceWarningPct &&
        u.prevAbsencePct <= syncResult.params.absenceWarningPct
      ) {
        newlyWarnedStudents.push({
          studentId: u.studentId,
          registrationNo: u.registrationNo,
          absencePercentage: u.nextAbsencePct,
        });
        // Early-warning email + in-app alert was already dispatched atomically inside recalculateEnrollmentsForCourseTerm
      }
    }

    return {
      detail: this.getSessionDetail(params.sessionId),
      newlyWarnedStudents,
      newlyBarredStudents,
      skippedLockedCount: syncResult.skippedLocked.length,
      lifecycleUpdates: syncResult.lifecycleUpdates,
    };
  }

  private mapExcuseRow(r: Record<string, unknown>): AttendanceExcuseRequest {
    const primaryRecordId = String(r.attendance_record_id);
    const affectedRecordIds = parseAffectedRecordIds(r.affected_record_ids_json, primaryRecordId);
    const certName = r.certificate_file_name ? String(r.certificate_file_name) : null;
    const certMime = r.certificate_mime_type ? String(r.certificate_mime_type) : null;
    const certSize =
      r.certificate_size_bytes !== null && r.certificate_size_bytes !== undefined
        ? Number(r.certificate_size_bytes)
        : null;
    const certSha = r.certificate_sha256 ? String(r.certificate_sha256) : null;

    return {
      id: String(r.id),
      attendanceRecordId: primaryRecordId,
      sessionId: String(r.session_id),
      sessionNumber: Number(r.session_number),
      sessionOpenedAt: String(r.session_opened_at),
      courseId: String(r.course_id),
      courseCode: String(r.course_code),
      courseTitleAr: String(r.course_title_ar),
      courseTitleEn: String(r.course_title_en),
      termCode: String(r.term_code),
      studentId: String(r.student_id),
      registrationNo: String(r.registration_no),
      studentNameAr: String(r.student_name_ar),
      studentNameEn: String(r.student_name_en),
      category: String(r.category) as AttendanceExcuseCategory,
      details: String(r.details),
      attachmentRef: r.attachment_ref ? String(r.attachment_ref) : null,
      startDate: r.start_date ? String(r.start_date) : String(r.session_opened_at).slice(0, 10),
      endDate: r.end_date ? String(r.end_date) : String(r.session_opened_at).slice(0, 10),
      affectedRecordIds,
      affectedCount: affectedRecordIds.length,
      hasCertificate: Boolean(certName && certMime),
      certificateFileName: certName,
      certificateMimeType: certMime,
      certificateSizeBytes: certSize,
      certificateSha256: certSha,
      recalculationFlagged: Number(r.recalculation_flagged ?? 0) === 1,
      recalculatedAt: r.recalculated_at ? String(r.recalculated_at) : null,
      status: String(r.status) as AttendanceExcuseStatus,
      reviewedByUserId: r.reviewed_by_user_id ? String(r.reviewed_by_user_id) : null,
      reviewedByNameAr: r.reviewed_by_name_ar ? String(r.reviewed_by_name_ar) : null,
      reviewedByNameEn: r.reviewed_by_name_en ? String(r.reviewed_by_name_en) : null,
      reviewerNotes: r.reviewer_notes ? String(r.reviewer_notes) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      createdAt: String(r.created_at),
    };
  }

  listExcuseRequests(
    actor: AuthenticatedActor,
    filters?: { courseId?: string; status?: AttendanceExcuseStatus | 'ALL' }
  ): AttendanceExcuseRequest[] {
    const clauses: string[] = [];
    const args: string[] = [];

    if (filters?.courseId) {
      clauses.push(
        `(s.course_id = ? OR EXISTS (
           SELECT 1 FROM attendance_records ar2
           JOIN attendance_sessions s2 ON s2.id = ar2.session_id
           WHERE (ar2.recalc_flagged_excuse_id = er.id OR er.affected_record_ids_json LIKE '%' || ar2.id || '%')
             AND s2.course_id = ?
         ))`
      );
      args.push(filters.courseId, filters.courseId);
    }
    if (filters?.status && filters.status !== 'ALL') {
      clauses.push('er.status = ?');
      args.push(filters.status);
    }

    const whereSql = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';

    const rows = this.db
      .prepare(
        `SELECT er.*,
                ar.session_id, s.session_number, s.opened_at as session_opened_at,
                s.course_id, s.term_code,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.department_id, c.instructor_user_id, d.college_id,
                st.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                urv.full_name_ar as reviewed_by_name_ar, urv.full_name_en as reviewed_by_name_en
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students st ON st.id = er.student_id
         JOIN users u ON u.id = st.user_id
         LEFT JOIN users urv ON urv.id = er.reviewed_by_user_id
         ${whereSql}
         ORDER BY CASE er.status WHEN 'PENDING' THEN 0 ELSE 1 END, er.recalculation_flagged DESC, er.created_at DESC`
      )
      .all(...args) as Record<string, unknown>[];

    return rows
      .filter((r) => {
        if (actor.activeRole === RoleCode.GRADUATE_STUDENT) {
          return actor.linkedStudentId ? String(r.student_id) === actor.linkedStudentId : false;
        }
        return this.canActorAccessCourse(actor, {
          id: String(r.course_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
          instructorUserId: r.instructor_user_id ? String(r.instructor_user_id) : null,
        });
      })
      .map((r) => this.mapExcuseRow(r));
  }

  getExcuseCertificate(
    excuseId: string,
    actor: AuthenticatedActor
  ): {
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    sha256Digest: string;
    buffer: Buffer;
  } {
    const meta = this.db
      .prepare(
        `SELECT er.id, er.student_id, s.course_id, c.department_id, c.instructor_user_id, d.college_id,
                cert.file_name, cert.mime_type, cert.size_bytes, cert.sha256_digest, cert.content_base64
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN attendance_excuse_certificates cert ON cert.excuse_id = er.id
         WHERE er.id = ?`
      )
      .get(excuseId) as Record<string, unknown> | undefined;

    if (!meta) {
      throw new Decree501Error(404, 'EXCUSE_NOT_FOUND', 'طلب العذر غير موجود.', 'Excuse request not found.');
    }

    if (actor.activeRole === RoleCode.GRADUATE_STUDENT) {
      if (!actor.linkedStudentId || String(meta.student_id) !== actor.linkedStudentId) {
        throw new Decree501Error(
          403,
          'STUDENT_ISOLATION',
          'لا يمكنك الاطلاع على شهادة عذر لطالب آخر.',
          'Cannot access another student excuse certificate.'
        );
      }
    } else if (
      !this.canActorAccessCourse(actor, {
        id: String(meta.course_id),
        departmentId: String(meta.department_id),
        collegeId: String(meta.college_id),
        instructorUserId: meta.instructor_user_id ? String(meta.instructor_user_id) : null,
      })
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'غير مصرح لك بعرض مرفق العذر خارج نطاقك الأكاديمي.',
        'You are not authorized to view this excuse certificate outside your scope.'
      );
    }

    if (!meta.content_base64 || !meta.mime_type) {
      throw new Decree501Error(
        404,
        'CERTIFICATE_NOT_FOUND',
        'لا توجد شهادة رقمية مرفقة بهذا العذر.',
        'No digital certificate file is attached to this excuse request.'
      );
    }

    return {
      fileName: String(meta.file_name),
      mimeType: String(meta.mime_type),
      sizeBytes: Number(meta.size_bytes),
      sha256Digest: String(meta.sha256_digest),
      buffer: Buffer.from(String(meta.content_base64), 'base64'),
    };
  }

  submitExcuseRequest(params: {
    studentId: string;
    attendanceRecordId?: string;
    attendanceRecordIds?: string[];
    startDate?: string | null;
    endDate?: string | null;
    category: AttendanceExcuseCategory;
    details: string;
    attachmentRef?: string | null;
    certificate?: AttendanceExcuseCertificateInput | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): {
    excuseId: string;
    affectedRecordIds: string[];
    affectedSessionIds: string[];
    affectedCount: number;
    startDate: string;
    endDate: string;
    flaggedForRecalculation: boolean;
  } {
    const acadParams = getAcademicParameters(this.db);
    if (
      !acadParams.allowStudentExcusePetitions &&
      params.actorRole === RoleCode.GRADUATE_STUDENT
    ) {
      throw new Decree501Error(
        403,
        'EXCUSE_PETITIONS_DISABLED',
        'تقديم طلبات أعذار الغياب عبر بوابة الطالب معطل حالياً من إعدادات سياسات النظام.',
        'Student attendance excuse petitions are currently disabled in system rules.'
      );
    }

    const validCategories = new Set<AttendanceExcuseCategory>([
      'MEDICAL',
      'OFFICIAL_MISSION',
      'EMERGENCY',
    ]);
    if (!validCategories.has(params.category)) {
      throw new Decree501Error(400, 'INVALID_EXCUSE_CATEGORY', 'نوع العذر غير صالح.', 'Invalid excuse category.');
    }

    const details = params.details.trim().slice(0, 2000);
    if (!details) {
      throw new Decree501Error(400, 'EXCUSE_DETAILS_REQUIRED', 'يرجى كتابة مبررات العذر.', 'Excuse justification details are required.');
    }

    const cleanAttachmentRef = params.attachmentRef ? params.attachmentRef.trim().slice(0, 500) : null;
    if (cleanAttachmentRef) {
      if (/^(javascript|data|vbscript|file):/i.test(cleanAttachmentRef)) {
        throw new Decree501Error(
          400,
          'INVALID_ATTACHMENT_REF',
          'مرجع المرفق غير صالح أو يحتوي على رابط غير آمن.',
          'Attachment reference contains an unsafe URI scheme.'
        );
      }
      if (cleanAttachmentRef.includes('://') && !/^https?:\/\//i.test(cleanAttachmentRef)) {
        throw new Decree501Error(
          400,
          'INVALID_ATTACHMENT_REF',
          'يُسمح فقط بروابط http/https أو أرقام المراجع النصية للمرفقات.',
          'Only http(s) URLs or plain reference codes are permitted for attachmentRef.'
        );
      }
    }

    const startDate = params.startDate?.trim() || null;
    const endDate = params.endDate?.trim() || startDate;
    if ((startDate && !ISO_DATE_RE.test(startDate)) || (endDate && !ISO_DATE_RE.test(endDate))) {
      throw new Decree501Error(
        400,
        'INVALID_DATE_RANGE',
        'صيغة تاريخ الأيام المتأثرة غير صالحة (YYYY-MM-DD).',
        'Affected day date format must be YYYY-MM-DD.'
      );
    }
    if (startDate && endDate && startDate > endDate) {
      throw new Decree501Error(
        400,
        'INVALID_DATE_RANGE',
        'تاريخ البداية يجب أن يسبق أو يساوي تاريخ النهاية.',
        'Start date must be on or before end date.'
      );
    }

    const verifiedCert = params.certificate ? validateCertificateUpload(params.certificate) : null;

    const requestedIds = Array.from(
      new Set(
        [
          ...(Array.isArray(params.attendanceRecordIds) ? params.attendanceRecordIds : []),
          ...(params.attendanceRecordId ? [params.attendanceRecordId] : []),
        ]
          .map((id) => (typeof id === 'string' ? id.trim() : ''))
          .filter(Boolean)
      )
    );
    if (requestedIds.length > 50) {
      throw new Decree501Error(
        400,
        'TOO_MANY_ATTENDANCE_RECORDS',
        'الحد الأقصى لعدد سجلات الحضور في طلب العذر الواحد هو 50 سجلاً.',
        'A single excuse petition may reference at most 50 attendance records.'
      );
    }

    type CandidateRec = {
      id: string;
      session_id: string;
      student_id: string;
      status: string;
      course_id: string;
      course_code: string;
      opened_at: string;
      registration_no: string;
      notes: string | null;
    };

    let targetRecords: CandidateRec[] = [];

    if (requestedIds.length > 0) {
      const placeholders = requestedIds.map(() => '?').join(', ');
      targetRecords = this.db
        .prepare(
          `SELECT ar.id, ar.session_id, ar.student_id, ar.status, ar.notes,
                  s.course_id, s.opened_at, c.code as course_code, st.registration_no
           FROM attendance_records ar
           JOIN attendance_sessions s ON s.id = ar.session_id
           JOIN courses c ON c.id = s.course_id
           JOIN students st ON st.id = ar.student_id
           WHERE ar.id IN (${placeholders})
           ORDER BY s.opened_at ASC`
        )
        .all(...requestedIds) as CandidateRec[];

      if (
        targetRecords.length !== requestedIds.length ||
        targetRecords.some((r) => r.student_id !== params.studentId)
      ) {
        throw new Decree501Error(
          404,
          'ATTENDANCE_RECORD_NOT_FOUND',
          'سجل الحضور المطلوب غير موجود لهذا الطالب.',
          'One or more attendance records were not found for this student.'
        );
      }

      if (targetRecords.some((r) => r.status !== 'ABSENT' && r.status !== 'LATE')) {
        throw new Decree501Error(
          400,
          'EXCUSE_ONLY_FOR_ABSENT_OR_LATE',
          'يمكن تقديم العذر لحالات الغياب أو التأخير فقط.',
          'Excuse petitions can only be submitted for ABSENT or LATE records.'
        );
      }
    } else if (startDate && endDate) {
      targetRecords = this.db
        .prepare(
          `SELECT ar.id, ar.session_id, ar.student_id, ar.status, ar.notes,
                  s.course_id, s.opened_at, c.code as course_code, st.registration_no
           FROM attendance_records ar
           JOIN attendance_sessions s ON s.id = ar.session_id
           JOIN courses c ON c.id = s.course_id
           JOIN students st ON st.id = ar.student_id
           WHERE ar.student_id = ?
             AND ar.status IN ('ABSENT', 'LATE')
             AND substr(s.opened_at, 1, 10) >= ?
             AND substr(s.opened_at, 1, 10) <= ?
           ORDER BY s.opened_at ASC`
        )
        .all(params.studentId, startDate, endDate) as CandidateRec[];

      // Filter out records that already have an active PENDING or APPROVED excuse
      if (targetRecords.length > 0) {
        const activeExcuseRows = this.db
          .prepare(
            `SELECT attendance_record_id, affected_record_ids_json
             FROM attendance_excuse_requests
             WHERE student_id = ? AND status IN ('PENDING', 'APPROVED')`
          )
          .all(params.studentId) as Array<{
          attendance_record_id: string;
          affected_record_ids_json: string;
        }>;
        const alreadyCovered = new Set<string>();
        for (const er of activeExcuseRows) {
          for (const recId of parseAffectedRecordIds(
            er.affected_record_ids_json,
            er.attendance_record_id
          )) {
            alreadyCovered.add(recId);
          }
        }
        targetRecords = targetRecords.filter((r) => !alreadyCovered.has(r.id));
      }
    }

    if (targetRecords.length === 0) {
      throw new Decree501Error(
        400,
        'NO_AFFECTED_RECORDS_FOUND',
        'لا توجد جلسات غياب أو تأخير غير مغطاة بعذر في الأيام المحددة.',
        'No eligible ABSENT or LATE sessions were found for the selected affected days.'
      );
    }

    const activeExcuseRows = this.db
      .prepare(
        `SELECT attendance_record_id, affected_record_ids_json, status
         FROM attendance_excuse_requests
         WHERE student_id = ? AND status IN ('PENDING', 'APPROVED')`
      )
      .all(params.studentId) as Array<{
      attendance_record_id: string;
      affected_record_ids_json: string;
      status: string;
    }>;
    const activeCoveredSet = new Set<string>();
    for (const er of activeExcuseRows) {
      for (const id of parseAffectedRecordIds(er.affected_record_ids_json, er.attendance_record_id)) {
        activeCoveredSet.add(id);
      }
    }
    if (targetRecords.some((r) => activeCoveredSet.has(r.id))) {
      throw new Decree501Error(
        409,
        'EXCUSE_ALREADY_PENDING',
        'يوجد طلب عذر قيد المراجعة أو معتمد بالفعل لإحدى الجلسات المحددة.',
        'A pending or approved excuse petition already covers one or more selected sessions.'
      );
    }

    const sessionDates = targetRecords.map((r) => r.opened_at.slice(0, 10)).sort();
    const effectiveStartDate = startDate || sessionDates[0];
    const effectiveEndDate = endDate || sessionDates[sessionDates.length - 1];
    const affectedRecordIds = targetRecords.map((r) => r.id);
    const affectedSessionIds = Array.from(new Set(targetRecords.map((r) => r.session_id)));
    const primaryRecord = targetRecords[0];

    const excuseId = `att-exc-${crypto.randomUUID().slice(0, 12)}`;
    const nowIso = new Date().toISOString();
    const flagNote = verifiedCert
      ? `[Certificate Uploaded: ${verifiedCert.fileName}] Flagged for Smart Attendance absence recalculation`
      : `[Excuse Submitted] Flagged for Smart Attendance absence recalculation`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO attendance_excuse_requests (
             id, attendance_record_id, student_id, category, details, attachment_ref,
             start_date, end_date, affected_record_ids_json,
             certificate_file_name, certificate_mime_type, certificate_size_bytes, certificate_sha256,
             recalculation_flagged, status
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'PENDING')`
        )
        .run(
          excuseId,
          primaryRecord.id,
          params.studentId,
          params.category,
          details,
          cleanAttachmentRef,
          effectiveStartDate,
          effectiveEndDate,
          JSON.stringify(affectedRecordIds),
          verifiedCert?.fileName ?? null,
          verifiedCert?.mimeType ?? null,
          verifiedCert?.sizeBytes ?? null,
          verifiedCert?.sha256Digest ?? null
        );

      if (verifiedCert) {
        this.db
          .prepare(
            `INSERT INTO attendance_excuse_certificates (
               excuse_id, file_name, mime_type, size_bytes, sha256_digest, content_base64, created_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?)`
          )
          .run(
            excuseId,
            verifiedCert.fileName,
            verifiedCert.mimeType,
            verifiedCert.sizeBytes,
            verifiedCert.sha256Digest,
            verifiedCert.contentBase64,
            nowIso
          );
      }

      const flagStmt = this.db.prepare(
        `UPDATE attendance_records
         SET verification_flag = 'FLAGGED',
             recalc_flagged_excuse_id = ?,
             notes = CASE
               WHEN notes IS NULL OR trim(notes) = '' THEN ?
               ELSE notes || ' · ' || ?
             END,
             updated_at = ?
         WHERE id = ?`
      );
      for (const rec of targetRecords) {
        flagStmt.run(excuseId, flagNote, flagNote, nowIso, rec.id);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'SUBMIT_ATTENDANCE_EXCUSE',
        entityType: 'AttendanceExcuseRequest',
        entityId: excuseId,
        oldValues: null,
        newValues: {
          attendanceRecordId: primaryRecord.id,
          affectedRecordIds,
          affectedSessionIds,
          startDate: effectiveStartDate,
          endDate: effectiveEndDate,
          courses: Array.from(new Set(targetRecords.map((r) => r.course_code))),
          registrationNo: primaryRecord.registration_no,
          category: params.category,
          hasCertificate: Boolean(verifiedCert),
          certificateFileName: verifiedCert?.fileName ?? null,
          certificateSha256: verifiedCert?.sha256Digest ?? null,
          flaggedForRecalculation: true,
        },
        decreeRef: 'Decree-501-Attendance-Excuse',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      excuseId,
      affectedRecordIds,
      affectedSessionIds,
      affectedCount: affectedRecordIds.length,
      startDate: effectiveStartDate,
      endDate: effectiveEndDate,
      flaggedForRecalculation: true,
    };
  }

  getExcuseMeta(excuseId: string): {
    id: string;
    courseId: string;
    departmentId: string;
    collegeId: string;
    instructorUserId: string | null;
  } {
    const row = this.db
      .prepare(
        `SELECT er.id, s.course_id, c.department_id, c.instructor_user_id, d.college_id
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN departments d ON d.id = c.department_id
         WHERE er.id = ?`
      )
      .get(excuseId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'EXCUSE_NOT_FOUND', 'طلب العذر غير موجود.', 'Excuse request not found.');
    }

    return {
      id: String(row.id),
      courseId: String(row.course_id),
      departmentId: String(row.department_id),
      collegeId: String(row.college_id),
      instructorUserId: row.instructor_user_id ? String(row.instructor_user_id) : null,
    };
  }

  resolveExcuseRequest(params: {
    excuseId: string;
    decision: 'APPROVED' | 'REJECTED';
    reviewerNotes?: string | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): {
    status: 'APPROVED' | 'REJECTED';
    recalculatedAbsencePct?: number;
    isBarredFromExam?: boolean;
    recalculatedCourses: Array<{
      courseId: string;
      courseCode: string;
      termCode: string;
      absencePercentage: number;
      isBarredFromExam: boolean;
    }>;
    affectedSessionIds: string[];
    lifecycleUpdates: AttendanceLifecycleUpdate[];
  } {
    if (params.decision !== 'APPROVED' && params.decision !== 'REJECTED') {
      throw new Decree501Error(400, 'INVALID_DECISION', 'القرار غير صالح.', 'Decision must be APPROVED or REJECTED.');
    }

    const row = this.db
      .prepare(
        `SELECT er.*, st.registration_no
         FROM attendance_excuse_requests er
         JOIN students st ON st.id = er.student_id
         WHERE er.id = ?`
      )
      .get(params.excuseId) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'EXCUSE_NOT_FOUND', 'طلب العذر غير موجود.', 'Excuse request not found.');
    }

    if (String(row.status) !== 'PENDING') {
      throw new Decree501Error(
        409,
        'EXCUSE_ALREADY_RESOLVED',
        'تم البت في هذا الطلب مسبقاً.',
        'This excuse petition has already been resolved.'
      );
    }

    const affectedRecordIds = parseAffectedRecordIds(
      row.affected_record_ids_json,
      String(row.attendance_record_id)
    );
    const placeholders = affectedRecordIds.map(() => '?').join(', ');
    const affectedRecords = this.db
      .prepare(
        `SELECT ar.id, ar.enrollment_id, ar.session_id, s.course_id, s.term_code,
                s.status as session_status, c.code as course_code, g.status as grade_status
         FROM attendance_records ar
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN grades g ON g.enrollment_id = ar.enrollment_id
         WHERE ar.id IN (${placeholders})`
      )
      .all(...affectedRecordIds) as Array<{
      id: string;
      enrollment_id: string;
      session_id: string;
      course_id: string;
      term_code: string;
      session_status: string;
      course_code: string;
      grade_status: GradeStatus;
    }>;

    if (
      params.decision === 'APPROVED' &&
      affectedRecords.some((r) => r.grade_status === GradeStatus.LOCKED_BY_COLLEGE)
    ) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'تم قفل درجة المقرر من عميد الكلية (HTTP 423 Locked) ولا يمكن تعديل الغياب بعد القفل.',
        'Grade is LOCKED_BY_COLLEGE (423 Locked); excuse cannot modify locked attendance.'
      );
    }

    const nowIso = new Date().toISOString();
    let recalculatedAbsencePct: number | undefined;
    let isBarredFromExam: boolean | undefined;
    const recalculatedCourses: Array<{
      courseId: string;
      courseCode: string;
      termCode: string;
      absencePercentage: number;
      isBarredFromExam: boolean;
    }> = [];
    const lifecycleUpdates: AttendanceLifecycleUpdate[] = [];
    const affectedSessionIds = Array.from(new Set(affectedRecords.map((r) => r.session_id)));

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE attendance_excuse_requests
           SET status = ?, reviewed_by_user_id = ?, reviewer_notes = ?, reviewed_at = ?,
               recalculation_flagged = 0, recalculated_at = ?
           WHERE id = ?`
        )
        .run(
          params.decision,
          params.actorUserId,
          params.reviewerNotes?.trim() || null,
          nowIso,
          nowIso,
          params.excuseId
        );

      if (params.decision === 'APPROVED') {
        const updateRecStmt = this.db.prepare(
          `UPDATE attendance_records
           SET status = 'EXCUSED', check_in_method = 'EXCUSE_APPROVED',
               verification_flag = 'VERIFIED', recalc_flagged_excuse_id = NULL,
               marked_by_user_id = ?, updated_at = ?
           WHERE id = ?`
        );
        for (const rec of affectedRecords) {
          updateRecStmt.run(params.actorUserId, nowIso, rec.id);
        }

        // Recalculate Decree 501 absence percentages across every affected course/term pair with finalized sessions
        const courseTermPairs = new Map<
          string,
          { courseId: string; courseCode: string; termCode: string; enrollmentIds: Set<string> }
        >();
        for (const rec of affectedRecords) {
          if (rec.session_status !== 'FINALIZED') continue;
          const key = `${rec.course_id}::${rec.term_code}`;
          const existing = courseTermPairs.get(key) ?? {
            courseId: rec.course_id,
            courseCode: rec.course_code,
            termCode: rec.term_code,
            enrollmentIds: new Set<string>(),
          };
          existing.enrollmentIds.add(rec.enrollment_id);
          courseTermPairs.set(key, existing);
        }

        for (const pair of courseTermPairs.values()) {
          const syncOut = this.recalculateEnrollmentsForCourseTerm(
            pair.courseId,
            pair.termCode,
            Array.from(pair.enrollmentIds),
            {
              actorUserId: params.actorUserId,
              actorRole: params.actorRole,
              ipAddress: params.ipAddress,
            }
          );
          lifecycleUpdates.push(...syncOut.lifecycleUpdates);
          for (const upd of syncOut.updated) {
            recalculatedCourses.push({
              courseId: pair.courseId,
              courseCode: pair.courseCode,
              termCode: pair.termCode,
              absencePercentage: upd.nextAbsencePct,
              isBarredFromExam: upd.nextBarred,
            });
            if (recalculatedAbsencePct === undefined) {
              recalculatedAbsencePct = upd.nextAbsencePct;
              isBarredFromExam = upd.nextBarred;
            }
          }
        }
      } else {
        const clearFlagStmt = this.db.prepare(
          `UPDATE attendance_records
           SET verification_flag = 'VERIFIED',
               recalc_flagged_excuse_id = NULL,
               updated_at = ?
           WHERE id = ? AND recalc_flagged_excuse_id = ?`
        );
        for (const rec of affectedRecords) {
          clearFlagStmt.run(nowIso, rec.id, params.excuseId);
        }
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'RESOLVE_ATTENDANCE_EXCUSE',
        entityType: 'AttendanceExcuseRequest',
        entityId: params.excuseId,
        oldValues: { status: 'PENDING', recalculationFlagged: true },
        newValues: {
          status: params.decision,
          affectedRecordCount: affectedRecords.length,
          courses: Array.from(new Set(affectedRecords.map((r) => r.course_code))),
          registrationNo: String(row.registration_no),
          recalculatedAbsencePct,
          isBarredFromExam,
          recalculatedCourses,
          lifecycleUpdatesCount: lifecycleUpdates.length,
        },
        decreeRef: 'Decree-501-Attendance-Excuse',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      status: params.decision,
      recalculatedAbsencePct,
      isBarredFromExam,
      recalculatedCourses,
      affectedSessionIds,
      lifecycleUpdates,
    };
  }

  getStudentAttendanceOverview(studentId: string): StudentAttendanceOverview {
    this.syncExpiredSessionsSync();
    const studentExists = this.db
      .prepare('SELECT id FROM students WHERE id = ?')
      .get(studentId);
    if (!studentExists) {
      throw new Decree501Error(404, 'STUDENT_NOT_FOUND', 'ملف الطالب غير موجود.', 'Student not found.');
    }

    const acadParams = getAcademicParameters(this.db);

    const enrollmentRows = this.db
      .prepare(
        `SELECT ce.id as enrollment_id, ce.course_id, ce.term_code, ce.section_code,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                g.status as grade_status
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ?
         ORDER BY ce.term_code DESC, c.code ASC`
      )
      .all(studentId) as Record<string, unknown>[];

    const recordRows = this.db
      .prepare(
        `SELECT ar.id as record_id, ar.session_id, ar.enrollment_id, ar.status,
                ar.check_in_method, ar.verification_flag, ar.checked_in_at, ar.notes, ar.recalc_flagged_excuse_id,
                s.course_id, s.term_code, s.section_code, s.session_number, s.session_type,
                s.status as session_status, s.topic_ar, s.topic_en, s.opened_at, s.expires_at, s.late_grace_minutes,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en
         FROM attendance_records ar
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         WHERE ar.student_id = ?
         ORDER BY s.opened_at DESC, s.session_number DESC`
      )
      .all(studentId) as Record<string, unknown>[];

    const excuseRows = this.db
      .prepare(
        `SELECT er.*,
                ar.session_id, s.session_number, s.opened_at as session_opened_at,
                s.course_id, s.term_code,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                st.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                urv.full_name_ar as reviewed_by_name_ar, urv.full_name_en as reviewed_by_name_en
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         JOIN courses c ON c.id = s.course_id
         JOIN students st ON st.id = er.student_id
         JOIN users u ON u.id = st.user_id
         LEFT JOIN users urv ON urv.id = er.reviewed_by_user_id
         WHERE er.student_id = ?
         ORDER BY er.created_at DESC`
      )
      .all(studentId) as Record<string, unknown>[];

    const mappedExcuses = excuseRows.map((r) => this.mapExcuseRow(r));
    const excuseByRecordId = new Map<string, AttendanceExcuseRequest>();
    for (const ex of mappedExcuses) {
      for (const recId of ex.affectedRecordIds) {
        if (!excuseByRecordId.has(recId)) {
          excuseByRecordId.set(recId, ex);
        }
      }
    }

    const openSessions: StudentAttendanceOverview['openSessions'] = [];
    const records: StudentAttendanceSessionItem[] = [];

    for (const r of recordRows) {
      const recId = String(r.record_id);
      const matchedExcuse = excuseByRecordId.get(recId);
      const sectionCode = r.section_code ? String(r.section_code) : 'ALL';

      if (String(r.session_status) === 'OPEN') {
        openSessions.push({
          sessionId: String(r.session_id),
          recordId: recId,
          courseId: String(r.course_id),
          courseCode: String(r.course_code),
          courseTitleAr: String(r.course_title_ar),
          courseTitleEn: String(r.course_title_en),
          termCode: String(r.term_code),
          sectionCode,
          sessionNumber: Number(r.session_number),
          sessionType: String(r.session_type) as AttendanceSessionType,
          topicAr: r.topic_ar ? String(r.topic_ar) : null,
          topicEn: r.topic_en ? String(r.topic_en) : null,
          openedAt: String(r.opened_at),
          expiresAt: r.expires_at ? String(r.expires_at) : null,
          lateGraceMinutes: Number(r.late_grace_minutes),
          myStatus: String(r.status) as AttendanceStatus,
          myCheckInMethod: String(r.check_in_method) as AttendanceCheckInMethod,
          myVerificationFlag: String(r.verification_flag) as AttendanceVerificationFlag,
          myCheckedInAt: r.checked_in_at ? String(r.checked_in_at) : null,
        });
      }

      records.push({
        recordId: recId,
        sessionId: String(r.session_id),
        courseId: String(r.course_id),
        courseCode: String(r.course_code),
        courseTitleAr: String(r.course_title_ar),
        courseTitleEn: String(r.course_title_en),
        termCode: String(r.term_code),
        sectionCode,
        sessionNumber: Number(r.session_number),
        sessionType: String(r.session_type) as AttendanceSessionType,
        sessionStatus: String(r.session_status) as StudentAttendanceSessionItem['sessionStatus'],
        topicAr: r.topic_ar ? String(r.topic_ar) : null,
        topicEn: r.topic_en ? String(r.topic_en) : null,
        openedAt: String(r.opened_at),
        lateGraceMinutes: Number(r.late_grace_minutes),
        status: String(r.status) as AttendanceStatus,
        checkInMethod: String(r.check_in_method) as AttendanceCheckInMethod,
        verificationFlag: String(r.verification_flag) as AttendanceVerificationFlag,
        checkedInAt: r.checked_in_at ? String(r.checked_in_at) : null,
        notes: r.notes ? String(r.notes) : null,
        recalcFlaggedExcuseId: r.recalc_flagged_excuse_id
          ? String(r.recalc_flagged_excuse_id)
          : null,
        excuseRequestId: matchedExcuse?.id ?? null,
        excuseStatus: matchedExcuse?.status ?? null,
      });
    }

    const courseStats: StudentAttendanceCourseStat[] = enrollmentRows.map((e) => {
      const enrId = String(e.enrollment_id);
      const finalizedRecs = recordRows.filter(
        (r) => String(r.enrollment_id) === enrId && String(r.session_status) === 'FINALIZED'
      );
      const presentCount = finalizedRecs.filter((r) => String(r.status) === 'PRESENT').length;
      const lateCount = finalizedRecs.filter((r) => String(r.status) === 'LATE').length;
      const absentCount = finalizedRecs.filter((r) => String(r.status) === 'ABSENT').length;
      const excusedCount = finalizedRecs.filter((r) => String(r.status) === 'EXCUSED').length;
      const effectiveAbsences =
        absentCount + Math.floor(lateCount / Math.max(1, acadParams.lateToAbsentRatio));

      return {
        enrollmentId: enrId,
        courseId: String(e.course_id),
        courseCode: String(e.course_code),
        courseTitleAr: String(e.course_title_ar),
        courseTitleEn: String(e.course_title_en),
        termCode: String(e.term_code),
        sectionCode: e.section_code ? String(e.section_code) : 'SEC-A',
        gradeStatus: String(e.grade_status) as GradeStatus,
        totalFinalizedSessions: finalizedRecs.length,
        presentCount,
        lateCount,
        absentCount,
        excusedCount,
        effectiveAbsences,
        absencePercentage: Number(e.absence_percentage),
        isBarredFromExam: Number(e.is_barred_from_exam) === 1,
        hasApprovedExcuse: Number(e.has_approved_excuse) === 1,
      };
    });

    return {
      studentId,
      policy: {
        lateGraceMinutes: acadParams.lateGraceMinutes,
        lateToAbsentRatio: acadParams.lateToAbsentRatio,
        absenceWarningPct: acadParams.absenceWarningPct,
        maxAbsencePct: acadParams.maxAbsencePct,
      },
      openSessions,
      courseStats,
      records,
      excuses: mappedExcuses,
    };
  }

  getEnrollmentPetitionMap(
    enrollmentIds: string[]
  ): Map<string, GradeAttendancePetitionSummary[]> {
    const out = new Map<string, GradeAttendancePetitionSummary[]>();
    if (enrollmentIds.length === 0) return out;

    const cleanIds = Array.from(new Set(enrollmentIds.filter(Boolean)));
    if (cleanIds.length === 0) return out;

    const placeholders = cleanIds.map(() => '?').join(', ');
    const recordLinks = this.db
      .prepare(
        `SELECT id as record_id, enrollment_id
         FROM attendance_records
         WHERE enrollment_id IN (${placeholders})`
      )
      .all(...cleanIds) as Array<{ record_id: string; enrollment_id: string }>;

    if (recordLinks.length === 0) return out;

    const recordToEnrollment = new Map<string, string>();
    const studentEnrollIds = cleanIds;
    for (const rl of recordLinks) {
      recordToEnrollment.set(rl.record_id, rl.enrollment_id);
    }

    const enrollStudentRows = this.db
      .prepare(
        `SELECT DISTINCT student_id FROM course_enrollments WHERE id IN (${placeholders})`
      )
      .all(...studentEnrollIds) as Array<{ student_id: string }>;
    if (enrollStudentRows.length === 0) return out;

    const studentPlaceholders = enrollStudentRows.map(() => '?').join(', ');
    const studentIds = enrollStudentRows.map((r) => r.student_id);

    const excuseRows = this.db
      .prepare(
        `SELECT er.id, er.attendance_record_id, er.affected_record_ids_json,
                er.category, er.status, er.details, er.attachment_ref,
                er.start_date, er.end_date,
                er.certificate_file_name, er.certificate_mime_type,
                er.created_at, er.reviewed_at,
                s.opened_at as session_opened_at
         FROM attendance_excuse_requests er
         JOIN attendance_records ar ON ar.id = er.attendance_record_id
         JOIN attendance_sessions s ON s.id = ar.session_id
         WHERE er.student_id IN (${studentPlaceholders})
         ORDER BY CASE er.status WHEN 'PENDING' THEN 0 WHEN 'APPROVED' THEN 1 ELSE 2 END,
                  er.created_at DESC`
      )
      .all(...studentIds) as Array<Record<string, unknown>>;

    for (const r of excuseRows) {
      const excuseId = String(r.id);
      const primaryRecId = String(r.attendance_record_id);
      const affectedIds = parseAffectedRecordIds(r.affected_record_ids_json, primaryRecId);
      const matchedEnrollments = new Set<string>();
      for (const recId of affectedIds) {
        const enrId = recordToEnrollment.get(recId);
        if (enrId) matchedEnrollments.add(enrId);
      }
      if (matchedEnrollments.size === 0) continue;

      const summary: GradeAttendancePetitionSummary = {
        excuseId,
        category: String(r.category) as AttendanceExcuseCategory,
        status: String(r.status) as AttendanceExcuseStatus,
        details: String(r.details),
        attachmentRef: r.attachment_ref ? String(r.attachment_ref) : null,
        startDate: r.start_date
          ? String(r.start_date)
          : String(r.session_opened_at).slice(0, 10),
        endDate: r.end_date
          ? String(r.end_date)
          : String(r.session_opened_at).slice(0, 10),
        affectedCount: affectedIds.filter((id) => recordToEnrollment.has(id)).length || affectedIds.length,
        hasCertificate: Boolean(r.certificate_file_name && r.certificate_mime_type),
        certificateFileName: r.certificate_file_name ? String(r.certificate_file_name) : null,
        createdAt: String(r.created_at),
        reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      };

      for (const enrId of matchedEnrollments) {
        const list = out.get(enrId) ?? [];
        list.push(summary);
        out.set(enrId, list);
      }
    }

    return out;
  }

  verifyEnrollmentExcuseFromGradeConsole(params: {
    enrollmentId: string;
    excused: boolean;
    reviewerNotes?: string | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): {
    enrollmentId: string;
    courseId: string;
    termCode: string;
    studentId: string;
    hasApprovedExcuse: boolean;
    absencePercentage: number;
    isBarredFromExam: boolean;
    resolvedExcuseIds: string[];
    revertedExcuseIds: string[];
    affectedSessionIds: string[];
    lifecycleUpdates: AttendanceLifecycleUpdate[];
  } {
    const enr = this.db
      .prepare(
        `SELECT ce.id, ce.student_id, ce.course_id, ce.term_code,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                c.code as course_code, st.registration_no, g.status as grade_status
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN students st ON st.id = ce.student_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.id = ?`
      )
      .get(params.enrollmentId) as Record<string, unknown> | undefined;

    if (!enr) {
      throw new Decree501Error(
        404,
        'ENROLLMENT_NOT_FOUND',
        'تسجيل الطالب في هذا المقرر غير موجود.',
        'Course enrollment not found.'
      );
    }

    const gradeStatus = String(enr.grade_status) as GradeStatus;
    if (
      gradeStatus === GradeStatus.LOCKED_BY_COLLEGE ||
      gradeStatus === GradeStatus.UNDER_OBJECTIVE_REVIEW
    ) {
      throw new Decree501Error(
        423,
        'GRADE_LOCKED',
        'تم قفل درجة المقرر من عميد الكلية (HTTP 423 Locked) ولا يمكن تعديل التحقق من الحضور.',
        'Grade is LOCKED_BY_COLLEGE (423 Locked); attendance verification cannot be changed.'
      );
    }

    const studentId = String(enr.student_id);
    const courseId = String(enr.course_id);
    const termCode = String(enr.term_code);
    const courseCode = String(enr.course_code);
    const prevExcused = Number(enr.has_approved_excuse) === 1;

    const enrollmentRecords = this.db
      .prepare(
        `SELECT id, session_id, status, check_in_method
         FROM attendance_records
         WHERE enrollment_id = ?`
      )
      .all(params.enrollmentId) as Array<{
      id: string;
      session_id: string;
      status: AttendanceStatus;
      check_in_method: AttendanceCheckInMethod;
    }>;

    const enrollmentRecMap = new Map(enrollmentRecords.map((r) => [r.id, r]));

    const studentExcuses = this.db
      .prepare(
        `SELECT id, attendance_record_id, affected_record_ids_json, status
         FROM attendance_excuse_requests
         WHERE student_id = ?
         ORDER BY created_at DESC`
      )
      .all(studentId) as Array<{
      id: string;
      attendance_record_id: string;
      affected_record_ids_json: string | null;
      status: AttendanceExcuseStatus;
    }>;

    const matchingExcuses = studentExcuses
      .map((er) => {
        const affectedIds = parseAffectedRecordIds(
          er.affected_record_ids_json,
          er.attendance_record_id
        );
        const matchingRecIds = affectedIds.filter((id) => enrollmentRecMap.has(id));
        return {
          ...er,
          matchingRecIds,
        };
      })
      .filter((er) => er.matchingRecIds.length > 0);

    if (matchingExcuses.length === 0) {
      throw new Decree501Error(
        409,
        'NO_DIGITAL_PETITION_SUBMITTED',
        'لا يمكن تفعيل حالة (بعذر) إلا للطلبة الذين قدموا التماساً إلكترونياً للحضور في هذا المقرر.',
        'Attendance excuse verification is only allowed for students who have submitted a digital petition for this course.'
      );
    }

    const nowIso = new Date().toISOString();
    const resolvedExcuseIds: string[] = [];
    const revertedExcuseIds: string[] = [];
    const affectedSessionSet = new Set<string>();
    const lifecycleUpdates: AttendanceLifecycleUpdate[] = [];
    const reviewNote =
      params.reviewerNotes?.trim() ||
      (params.excused
        ? 'تم التحقق من الالتماس الرقمي واعتماد الغياب بعذر من لوحة اعتماد الدرجات.'
        : 'تم إلغاء اعتماد حالة العذر من لوحة اعتماد الدرجات وإعادة احتساب الغياب.');

    let finalAbsencePct = Number(enr.absence_percentage);
    let finalBarred = Number(enr.is_barred_from_exam) === 1;

    this.db.transaction(() => {
      if (params.excused) {
        const approveExcuseStmt = this.db.prepare(
          `UPDATE attendance_excuse_requests
           SET status = 'APPROVED', reviewed_by_user_id = ?, reviewer_notes = ?,
               reviewed_at = ?, recalculation_flagged = 0, recalculated_at = ?
           WHERE id = ?`
        );
        const markRecExcusedStmt = this.db.prepare(
          `UPDATE attendance_records
           SET status = 'EXCUSED', check_in_method = 'EXCUSE_APPROVED',
               verification_flag = 'VERIFIED', recalc_flagged_excuse_id = NULL,
               marked_by_user_id = ?, updated_at = ?
           WHERE id = ?`
        );

        for (const ex of matchingExcuses) {
          if (ex.status === 'PENDING' || ex.status === 'REJECTED') {
            approveExcuseStmt.run(params.actorUserId, reviewNote, nowIso, nowIso, ex.id);
            resolvedExcuseIds.push(ex.id);
          }
          if (ex.status !== 'REJECTED' || matchingExcuses.every((m) => m.status === 'REJECTED')) {
            for (const recId of ex.matchingRecIds) {
              const rec = enrollmentRecMap.get(recId);
              if (rec && (rec.status === 'ABSENT' || rec.status === 'LATE' || rec.status === 'EXCUSED')) {
                markRecExcusedStmt.run(params.actorUserId, nowIso, recId);
                affectedSessionSet.add(rec.session_id);
              }
            }
          }
        }

        this.db
          .prepare('UPDATE course_enrollments SET has_approved_excuse = 1 WHERE id = ?')
          .run(params.enrollmentId);
      } else {
        const revertExcuseStmt = this.db.prepare(
          `UPDATE attendance_excuse_requests
           SET status = 'PENDING', reviewed_by_user_id = NULL, reviewer_notes = ?,
               reviewed_at = NULL, recalculation_flagged = 1, recalculated_at = NULL
           WHERE id = ?`
        );
        const revertRecStmt = this.db.prepare(
          `UPDATE attendance_records
           SET status = 'ABSENT', check_in_method = 'MANUAL',
               verification_flag = 'FLAGGED', recalc_flagged_excuse_id = ?,
               marked_by_user_id = ?, updated_at = ?
           WHERE id = ? AND status = 'EXCUSED' AND check_in_method = 'EXCUSE_APPROVED'`
        );

        for (const ex of matchingExcuses) {
          if (ex.status === 'APPROVED') {
            revertExcuseStmt.run(reviewNote, ex.id);
            revertedExcuseIds.push(ex.id);
            for (const recId of ex.matchingRecIds) {
              const rec = enrollmentRecMap.get(recId);
              if (rec) {
                revertRecStmt.run(ex.id, params.actorUserId, nowIso, recId);
                affectedSessionSet.add(rec.session_id);
              }
            }
          }
        }

        // Also clear any manual EXCUSE_APPROVED records left on this enrollment
        this.db
          .prepare(
            `UPDATE attendance_records
             SET status = 'ABSENT', check_in_method = 'MANUAL',
                 verification_flag = 'VERIFIED', marked_by_user_id = ?, updated_at = ?
             WHERE enrollment_id = ? AND status = 'EXCUSED' AND check_in_method = 'EXCUSE_APPROVED'`
          )
          .run(params.actorUserId, nowIso, params.enrollmentId);

        this.db
          .prepare('UPDATE course_enrollments SET has_approved_excuse = 0 WHERE id = ?')
          .run(params.enrollmentId);
      }

      const syncOut = this.recalculateEnrollmentsForCourseTerm(
        courseId,
        termCode,
        [params.enrollmentId],
        {
          actorUserId: params.actorUserId,
          actorRole: params.actorRole,
          ipAddress: params.ipAddress,
        }
      );
      lifecycleUpdates.push(...syncOut.lifecycleUpdates);
      const updatedEnr = syncOut.updated.find((u) => u.enrollmentId === params.enrollmentId);
      if (updatedEnr) {
        finalAbsencePct = updatedEnr.nextAbsencePct;
        finalBarred = updatedEnr.nextBarred;
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'GRADE_CONSOLE_ATTENDANCE_VERIFICATION',
        entityType: 'CourseEnrollment',
        entityId: params.enrollmentId,
        oldValues: {
          hasApprovedExcuse: prevExcused,
          absencePercentage: Number(enr.absence_percentage),
          isBarredFromExam: Number(enr.is_barred_from_exam) === 1,
        },
        newValues: {
          courseCode,
          termCode,
          registrationNo: String(enr.registration_no),
          hasApprovedExcuse: params.excused,
          absencePercentage: finalAbsencePct,
          isBarredFromExam: finalBarred,
          resolvedExcuseIds,
          revertedExcuseIds,
        },
        decreeRef: 'Decree-501-Attendance-Verification',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      enrollmentId: params.enrollmentId,
      courseId,
      termCode,
      studentId,
      hasApprovedExcuse: params.excused,
      absencePercentage: finalAbsencePct,
      isBarredFromExam: finalBarred,
      resolvedExcuseIds,
      revertedExcuseIds,
      affectedSessionIds: Array.from(affectedSessionSet),
      lifecycleUpdates,
    };
  }

  cancelOpenSession(params: {
    sessionId: string;
    reason?: string;
    actorUserId: string;
    actorRole: string;
    ipAddress?: string;
  }): {
    cancelled: true;
    sessionId: string;
    courseId: string;
    termCode: string;
    sectionCode: string;
    sessionNumber: number;
  } {
    const sessRow = this.db
      .prepare(
        `SELECT s.id, s.course_id, s.term_code, s.section_code, s.session_number, s.status,
                c.code as course_code
         FROM attendance_sessions s
         JOIN courses c ON c.id = s.course_id
         WHERE s.id = ?`
      )
      .get(params.sessionId) as
      | {
          id: string;
          course_id: string;
          term_code: string;
          section_code: string | null;
          session_number: number;
          status: string;
          course_code: string;
        }
      | undefined;

    if (!sessRow) {
      throw new Decree501Error(
        404,
        'ATTENDANCE_SESSION_NOT_FOUND',
        'جلسة الحضور غير موجودة.',
        'Attendance session not found.'
      );
    }

    this.syncExpiredSessionsSync(sessRow.course_id);
    const refreshed = this.db
      .prepare('SELECT status FROM attendance_sessions WHERE id = ?')
      .get(params.sessionId) as { status: string } | undefined;

    if (!refreshed || refreshed.status !== 'OPEN') {
      throw new Decree501Error(
        409,
        'SESSION_ALREADY_FINALIZED',
        'لا يمكن إلغاء جلسة حضور معتمدة أو منتهية الصلاحية.',
        'Cannot cancel an already finalized or expired attendance session.'
      );
    }

    const cleanReason =
      typeof params.reason === 'string' && params.reason.trim()
        ? params.reason.trim().slice(0, 400)
        : null;

    this.db.transaction(() => {
      const counts = this.db
        .prepare('SELECT COUNT(*) as cnt FROM attendance_records WHERE session_id = ?')
        .get(params.sessionId) as { cnt: number };

      this.db.prepare('DELETE FROM attendance_records WHERE session_id = ?').run(params.sessionId);
      this.db.prepare('DELETE FROM attendance_sessions WHERE id = ? AND status = ?').run(
        params.sessionId,
        'OPEN'
      );

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'CANCEL_ATTENDANCE_SESSION',
        entityType: 'AttendanceSession',
        entityId: params.sessionId,
        oldValues: {
          status: 'OPEN',
          courseId: sessRow.course_id,
          courseCode: sessRow.course_code,
          termCode: sessRow.term_code,
          sectionCode: sessRow.section_code || 'ALL',
          sessionNumber: sessRow.session_number,
          recordsDeleted: Number(counts?.cnt ?? 0),
        },
        newValues: {
          cancelled: true,
          reason: cleanReason,
        },
        decreeRef: 'Decree-501-Attendance-Cancel',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      cancelled: true,
      sessionId: sessRow.id,
      courseId: sessRow.course_id,
      termCode: sessRow.term_code,
      sectionCode: sessRow.section_code || 'ALL',
      sessionNumber: Number(sessRow.session_number),
    };
  }
}
