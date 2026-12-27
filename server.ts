import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express, { type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  DefenseVerdict,
  DegreeTrack,
  ReportFormType,
  RoleCode,
  ScopeLevel,
  StudentLifecycleState,
  type PublicAdmissionsConfig,
  type VisualIdentityConfig,
} from './src/types/sis';
import {
  DEFAULT_VISUAL_IDENTITY,
  HEX_COLOR_RE,
  isSafeLogoDataUrl,
  mergeVisualIdentity,
} from './src/utils/branding';
import { computeLetterGrade } from './src/utils/grades';
import {
  authenticateMiddleware,
  bumpUserTokenVersion,
  checkRbacAndScope,
  DUMMY_SCRYPT_HASH,
  getEffectiveRoleCode,
  getJwtSecret,
  hashPasscode,
  isUserAccountSuspended,
  issueAuthToken,
  issueMfaChallengeToken,
  loadActorForUser,
  MAX_PASSCODE_LENGTH,
  resetUserPasswordByAdmin,
  resolveEffectiveScopeTarget,
  resolveOptionalActor,
  RESTRICTED_SYSTEM_ADMIN_PERMS,
  type RequestWithActor,
  validatePermissionCombinationSoD,
  validateRoleCombinationSoD,
  validateUserOverrideCompatibility,
  verifyMfaChallengePayload,
  verifyPasscode,
  writeAuditLog,
} from './server/auth';
import { createDatabase } from './server/db';
import {
  buildTotpEnrollmentPayload,
  generateBackupCodes,
  isTwilioConfigured,
  isWhatsAppCloudConfigured,
  normalizeBackupCode,
  sendSmsOtp,
  sendWhatsAppFreeOtp,
  verifyTotpCodeWithStep,
} from './server/mfa';
import { runDecree501ComplianceSuite } from './server/services/compliance-runner.service';
import {
  DEFAULT_ACADEMIC_PARAMS,
  TERMINAL_STUDENT_STATES,
  getAcademicParameters,
  getFacultyEffectiveTeachingWorkload,
  sanitizeAcademicParameters,
  validateAcademicParametersRelationships,
} from './server/services/academic-params';
import { Decree501Error, Decree501RulesService } from './server/services/decree501.service';
import { GradeWorkflowService } from './server/services/grades.service';
import { StudentLifecycleService } from './server/services/lifecycle.service';
import {
  buildFreeWhatsAppShareUrl,
  type CriticalLifecycleNotificationEvent,
  enqueueGraduationReadinessNotificationIfEligible,
  NotificationService,
} from './server/services/notification.service';
import { AttendanceService } from './server/services/attendance.service';
import { FacultyPerformanceService } from './server/services/faculty-performance.service';
import { FacultyAssignmentFormsService } from './server/services/faculty-assignment-forms.service';
import {
  evaluateGraduationDocumentEligibility,
  OfficialReportsService,
  verifyDocumentHmacDigest,
} from './server/services/reports.service';
import { AcademicTermService } from './server/services/academic-terms.service';
import { GraduatedArchiveService } from './server/services/archive.service';
import { QaAccreditationService } from './server/services/qa.service';
import { ThesisResearchService } from './server/services/thesis.service';
import { ThesisMilestonesService } from './server/services/thesis-milestones.service';
import { CreditTransferEquivalencyService } from './server/services/transfer-equivalency.service';
import { WarningsEngineService } from './server/services/warnings-engine.service';
import { AdvisingSchedulingService } from './server/services/advising-scheduling.service';
import { AnnouncementsService } from './server/services/announcements.service';
import { DefenseCommitteeFormService } from './server/services/defense-committee-form.service';
import { StudyPlanError, StudyPlanService } from './server/services/study-plan.service';
import {
  FACULTY_COURSE_ASSIGN_ROLES,
  FACULTY_MANAGEMENT_MUTATE_ROLES,
  FACULTY_MANAGEMENT_VIEW_ROLES,
  FacultyManagementService,
} from './server/services/faculty-management.service';
import { DocumentReissueService } from './server/services/document-reissue.service';
import { FinancialFeeService } from './server/services/finance-fees.service';
import { CommandCenterService } from './server/services/command-center.service';
import { NotificationOutboxService } from './server/services/outbox.service';
import {
  LegacySisImportService,
  type DuplicateMode,
  type ErrorMode,
  type LegacyDatasetKey,
  type TemplateTargetKey,
} from './server/services/legacy-import.service';
import type { AuthenticatedActor } from './server/auth';

function getResolvedDbFilePath(): string {
  return process.env.SIS_DB_PATH?.trim()
    ? path.resolve(process.env.SIS_DB_PATH.trim())
    : path.resolve(process.cwd(), 'data', 'alrifaq_sis_501.db');
}

const db = createDatabase(process.env.SIS_DB_PATH || undefined);
const rulesService = new Decree501RulesService(db);
const gradeWorkflow = new GradeWorkflowService(db);
const lifecycleService = new StudentLifecycleService(db);
const reportsService = new OfficialReportsService(db);
const termService = new AcademicTermService(db);
const archiveService = new GraduatedArchiveService(db);
const notificationService = new NotificationService(db);
const thesisService = new ThesisResearchService(db);
const thesisMilestonesService = new ThesisMilestonesService(db);
const attendanceService = new AttendanceService(db);
const facultyPerformanceService = new FacultyPerformanceService(db);
const facultyAssignmentFormsService = new FacultyAssignmentFormsService(db);
const qaService = new QaAccreditationService(db);
const legacyImportService = new LegacySisImportService(db);
const transferEquivService = new CreditTransferEquivalencyService(db);
const warningsEngineService = new WarningsEngineService(db);
const advisingSchedulingService = new AdvisingSchedulingService(db);
const defenseCommitteeFormService = new DefenseCommitteeFormService(db);
const announcementsService = new AnnouncementsService(db);
const studyPlanService = new StudyPlanService(db);
const facultyManagementService = new FacultyManagementService(db);
const documentReissueService = new DocumentReissueService(db);
const financialFeeService = new FinancialFeeService(db);
const commandCenterService = new CommandCenterService(db);
const outboxService = new NotificationOutboxService(db);

const attendanceStreamClients = new Map<string, Set<Response>>();
const workflowStreamClients = new Set<{
  res: Response;
  isInScope: (ctx: {
    studentId?: string | null;
    collegeId?: string | null;
    departmentId?: string | null;
    courseId?: string | null;
    thesisId?: string | null;
  }) => boolean;
}>();

function publishWorkflowEvent(event: {
  eventType: string;
  departmentId?: string | null;
  collegeId?: string | null;
  studentId?: string | null;
  courseId?: string | null;
  thesisId?: string | null;
  meta?: Record<string, unknown>;
}): void {
  if (workflowStreamClients.size === 0) return;
  const hasScopeHint = Boolean(
    event.departmentId || event.collegeId || event.studentId || event.courseId || event.thesisId
  );
  const serialized = `event: workflow_update\ndata: ${JSON.stringify({
    eventType: event.eventType,
    emittedAt: new Date().toISOString(),
    meta: event.meta ?? null,
  })}\n\n`;

  for (const client of workflowStreamClients) {
    if (
      hasScopeHint &&
      !client.isInScope({
        departmentId: event.departmentId,
        collegeId: event.collegeId,
        studentId: event.studentId,
        courseId: event.courseId,
        thesisId: event.thesisId,
      })
    ) {
      continue;
    }
    try {
      client.res.write(serialized);
    } catch {
      workflowStreamClients.delete(client);
    }
  }
}

function broadcastAttendanceEvent(
  sessionId: string,
  eventName: string,
  payload: Record<string, unknown>
): void {
  const subscribers = attendanceStreamClients.get(sessionId);
  if (!subscribers || subscribers.size === 0) return;
  const serialized = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const clientRes of subscribers) {
    try {
      clientRes.write(serialized);
    } catch {
      subscribers.delete(clientRes);
    }
  }
}

function handleServiceError(res: Response, err: unknown): void {
  if (err instanceof Decree501Error || err instanceof StudyPlanError) {
    res.status(err.status).json({
      error: err.code,
      code: err.code,
      messageAr: err.messageAr,
      messageEn: err.messageEn,
    });
    return;
  }
  console.error('Unhandled API error:', err);
  res.status(500).json({
    error: 'INTERNAL_SERVER_ERROR',
    messageAr: 'حدث خطأ داخلي في الخادم.',
    messageEn: 'Internal server error.',
  });
}

function getConfiguredPasscodeHash(): { mode: 'env' | 'db' | 'unclaimed'; hashOrRaw?: string } {
  const envPass = process.env.SIS_PORTAL_PASSCODE?.trim();
  if (envPass && envPass.length >= 6) {
    return { mode: 'env', hashOrRaw: envPass };
  }
  const row = db
    .prepare("SELECT value FROM system_config WHERE key = 'portal_passcode_hash'")
    .get() as { value: string } | undefined;
  if (row) {
    return { mode: 'db', hashOrRaw: row.value };
  }
  return { mode: 'unclaimed' };
}

function getPublicDemoDirectoryPolicy(): { hidden: boolean; source: 'env' | 'db' | 'default' } {
  const envVal = process.env.SIS_HIDE_DEMO_DIRECTORY?.trim().toLowerCase();
  if (envVal === 'true' || envVal === '1') {
    return { hidden: true, source: 'env' };
  }
  if (envVal === 'false' || envVal === '0') {
    return { hidden: false, source: 'env' };
  }
  const row = db
    .prepare("SELECT value FROM system_config WHERE key = 'production_hide_demo_directory'")
    .get() as { value: string } | undefined;
  if (row) {
    return {
      hidden: row.value === '1' || row.value.toLowerCase() === 'true',
      source: 'db',
    };
  }
  return { hidden: false, source: 'default' };
}

function getSecondaryModulesEnabled(): boolean {
  const row = db
    .prepare("SELECT value FROM system_config WHERE key = 'secondary_modules_enabled'")
    .get() as { value: string } | undefined;
  return Boolean(row && (row.value === '1' || row.value.toLowerCase() === 'true'));
}

function getUnusedBackupCodeCount(userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as c FROM mfa_backup_codes WHERE user_id = ? AND used = 0')
    .get(userId) as { c: number } | undefined;
  return Number(row?.c ?? 0);
}

const UNIVERSITY_WIDE_VIEW_ROLES = new Set<string>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.FINANCE_OFFICER,
]);

function getActorAccessScopeHelper(actor: AuthenticatedActor) {
  const effectiveBaseRole = getEffectiveRoleCode(actor);
  const hasUniversityAccess =
    UNIVERSITY_WIDE_VIEW_ROLES.has(actor.activeRole) ||
    UNIVERSITY_WIDE_VIEW_ROLES.has(effectiveBaseRole) ||
    actor.scopes.some(
      (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
    );
  const collegeScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COLLEGE).map((s) => s.targetId)
  );
  const deptScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT).map((s) => s.targetId)
  );
  const courseScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COURSE).map((s) => s.targetId)
  );
  const thesisScopes = new Set(
    actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.THESIS).map((s) => s.targetId)
  );

  let taughtCourseIds: Set<string> | null = null;
  let taughtStudentIds: Set<string> | null = null;
  let supervisedStudentIds: Set<string> | null = null;
  let thesisScopedStudentIds: Set<string> | null = null;

  const ensureTaughtSets = () => {
    if (taughtCourseIds && taughtStudentIds) return;
    const crsRows = db
      .prepare('SELECT id FROM courses WHERE instructor_user_id = ?')
      .all(actor.userId) as Array<{ id: string }>;
    taughtCourseIds = new Set(crsRows.map((c) => String(c.id)));
    const stuRows = db
      .prepare(
        `SELECT DISTINCT ce.student_id
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         WHERE c.instructor_user_id = ?`
      )
      .all(actor.userId) as Array<{ student_id: string }>;
    taughtStudentIds = new Set(stuRows.map((s) => String(s.student_id)));
  };

  const ensureSupervisedSet = () => {
    if (supervisedStudentIds) return;
    const rows = db
      .prepare(
        `SELECT DISTINCT t.student_id
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         WHERE sa.supervisor_user_id = ?`
      )
      .all(actor.userId) as Array<{ student_id: string }>;
    supervisedStudentIds = new Set(rows.map((r) => String(r.student_id)));
  };

  const ensureThesisStudentSet = () => {
    if (thesisScopedStudentIds) return;
    if (thesisScopes.size === 0) {
      thesisScopedStudentIds = new Set();
      return;
    }
    const placeholders = Array.from(thesisScopes)
      .map(() => '?')
      .join(', ');
    const rows = db
      .prepare(`SELECT DISTINCT student_id FROM theses WHERE id IN (${placeholders})`)
      .all(...Array.from(thesisScopes)) as Array<{ student_id: string }>;
    thesisScopedStudentIds = new Set(rows.map((r) => String(r.student_id)));
  };

  const isInScope = (ctx: {
    studentId?: string | null;
    collegeId?: string | null;
    departmentId?: string | null;
    courseId?: string | null;
    thesisId?: string | null;
  }): boolean => {
    if (
      actor.activeRole === RoleCode.GRADUATE_STUDENT ||
      effectiveBaseRole === RoleCode.GRADUATE_STUDENT
    ) {
      return Boolean(actor.linkedStudentId && ctx.studentId === actor.linkedStudentId);
    }
    if (hasUniversityAccess) return true;
    if (ctx.collegeId && collegeScopes.has(ctx.collegeId)) return true;
    if (ctx.departmentId && deptScopes.has(ctx.departmentId)) return true;
    if (ctx.courseId && courseScopes.has(ctx.courseId)) return true;
    if (ctx.thesisId && thesisScopes.has(ctx.thesisId)) return true;
    if (
      actor.activeRole === RoleCode.COURSE_INSTRUCTOR ||
      effectiveBaseRole === RoleCode.COURSE_INSTRUCTOR
    ) {
      ensureTaughtSets();
      if (ctx.courseId && taughtCourseIds!.has(ctx.courseId)) return true;
      if (ctx.studentId && taughtStudentIds!.has(ctx.studentId)) return true;
    }
    if (
      actor.activeRole === RoleCode.ACADEMIC_SUPERVISOR ||
      effectiveBaseRole === RoleCode.ACADEMIC_SUPERVISOR
    ) {
      ensureSupervisedSet();
      if (ctx.studentId && supervisedStudentIds!.has(ctx.studentId)) return true;
    }
    if (!ctx.thesisId && ctx.studentId && thesisScopes.size > 0) {
      ensureThesisStudentSet();
      if (thesisScopedStudentIds!.has(ctx.studentId)) return true;
    }
    if (!ctx.courseId && ctx.studentId && courseScopes.size > 0) {
      const coursePlaceholders = Array.from(courseScopes)
        .map(() => '?')
        .join(', ');
      const matched = db
        .prepare(
          `SELECT 1 FROM course_enrollments WHERE student_id = ? AND course_id IN (${coursePlaceholders}) LIMIT 1`
        )
        .get(ctx.studentId, ...Array.from(courseScopes));
      if (matched) return true;
    }
    return false;
  };

  return { isInScope, hasUniversityAccess };
}

function resolveStudentLatestThesisId(studentId: string): string {
  const row = db
    .prepare('SELECT id FROM theses WHERE student_id = ? LIMIT 1')
    .get(studentId) as { id: string } | undefined;
  return row?.id ? String(row.id) : '__UNASSIGNED_THESIS__';
}

const PRIVILEGED_MFA_REQUIRED_PERMISSIONS = new Set([
  'SYSTEM_ADMIN_MANAGE',
  'GRADE_ENTRY_SUBMIT',
  'GRADE_DEPT_APPROVE',
  'GRADE_COLLEGE_LOCK',
  'GRADE_REVIEW_OPEN',
  'GRADE_REVIEW_COMMIT',
  'FINANCE_HOLD_MANAGE',
  'DEFENSE_COMMITTEE_FORM',
  'DEFENSE_VERDICT_RECORD',
  'LIFECYCLE_TRANSITION',
  'STUDENT_ADMIT',
  'GRADUATE_ARCHIVE_MANAGE',
  'ACADEMIC_TERM_MANAGE',
  'ACADEMIC_TERM_CLOSE_OVERRIDE',
  'OFFICIAL_REPORT_ISSUE',
  'THESIS_PROPOSAL_MANAGE',
  'PUBLIC_ADMISSIONS_MANAGE',
  'COURSE_CATALOG_MANAGE',
  'STUDENT_REQUEST_RESOLVE',
  'FACULTY_ADMIN_DUTY_MANAGE',
  'GRADUATION_CLEARANCE_MANAGE',
]);

function checkPrivilegedMfaPolicy(
  actor: AuthenticatedActor,
  requiredPermission?: string,
  options?: { forceCheck?: boolean }
):
  | { allowed: true }
  | { allowed: false; status: number; code: string; messageAr: string; messageEn: string } {
  const shouldGate =
    Boolean(options?.forceCheck) ||
    Boolean(requiredPermission && PRIVILEGED_MFA_REQUIRED_PERMISSIONS.has(requiredPermission));
  if (!shouldGate) return { allowed: true };
  if (!getAcademicParameters(db).requirePrivilegedMfa) return { allowed: true };
  if (actor.hasVerifiedMfa) return { allowed: true };
  return {
    allowed: false,
    status: 403,
    code: 'MFA_ENROLLMENT_REQUIRED',
    messageAr:
      'تتطلب سياسة الحوكمة تفعيل المصادقة الثنائية (MFA) قبل تنفيذ هذا الإجراء الحساس.',
    messageEn:
      'Security policy requires verified MFA enrollment before performing this privileged action.',
  };
}

function formatStudentRow(
  r: Record<string, unknown>,
  maskFinancialHold: boolean,
  integrityMeta?: { verified: boolean; lockedCoursesCount: number }
) {
  const financialHold = Number(r.financial_hold) === 1;
  const shouldMask = maskFinancialHold && financialHold;
  return {
    id: String(r.id),
    registrationNo: String(r.registration_no),
    userId: String(r.user_id),
    fullNameAr: String(r.full_name_ar),
    fullNameEn: String(r.full_name_en),
    nationalId: String(r.national_id),
    programId: String(r.program_id),
    programNameAr: String(r.program_name_ar),
    programNameEn: String(r.program_name_en),
    degreeTrack: String(r.degree_track),
    departmentId: String(r.department_id),
    departmentNameAr: String(r.department_name_ar),
    departmentNameEn: String(r.department_name_en),
    collegeId: String(r.college_id),
    collegeNameAr: String(r.college_name_ar),
    collegeNameEn: String(r.college_name_en),
    currentState: String(r.current_state),
    cumulativeGpa: shouldMask ? 'MASKED_FINANCIAL_HOLD' : Number(r.cumulative_gpa),
    earnedCredits: Number(r.earned_credits),
    requiredCredits: Number(r.required_credits),
    retakenCreditsUsed: Number(r.retaken_credits_used),
    maxRetakeCreditsCap: Number(r.max_retake_credits_cap),
    academicWarningsCount: Number(r.academic_warnings_count),
    usedSuspensionTerms: Number(r.used_suspension_terms),
    maxSuspensionTerms: Number(r.max_suspension_terms),
    consecutiveInterrupted: Number(r.consecutive_interrupted),
    comprehensiveExamPassed: Number(r.comprehensive_exam_passed) === 1,
    financialHold,
    enrolledTerm: String(r.enrolled_term),
    minGraduationGpa: Number(r.min_graduation_gpa),
    minCoursePassGrade: Number(r.min_course_pass_grade),
    email: r.email ? String(r.email) : undefined,
    phoneNumber: r.phone_number ? String(r.phone_number) : null,
    clearanceCompleted: Number(r.clearance_completed ?? 0) === 1,
    clearanceCompletedAt: r.clearance_completed_at ? String(r.clearance_completed_at) : null,
    clearanceDecreeRef: r.clearance_decree_ref ? String(r.clearance_decree_ref) : null,
    clearanceNotes: r.clearance_notes ? String(r.clearance_notes) : null,
    feeBalanceDue:
      r.tuition_balance_due !== undefined && r.tuition_balance_due !== null
        ? Math.round(Number(r.tuition_balance_due) * 100) / 100
        : undefined,
    gpaIntegrityVerified: integrityMeta ? integrityMeta.verified : undefined,
    lockedCoursesCount: integrityMeta ? integrityMeta.lockedCoursesCount : undefined,
  };
}

const SAFE_HOST_RE = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/;

function isLoopbackHost(hostWithoutPort: string): boolean {
  return (
    hostWithoutPort === 'localhost' ||
    hostWithoutPort === '127.0.0.1' ||
    hostWithoutPort === '0.0.0.0'
  );
}

function isAllowedHostHeader(rawHost: string): boolean {
  if (!SAFE_HOST_RE.test(rawHost)) return false;
  const hostWithoutPort = rawHost.split(':')[0].toLowerCase();
  if (isLoopbackHost(hostWithoutPort)) return true;

  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && !envUrl.includes('MY_APP_URL')) {
    try {
      const parsed = new URL(envUrl);
      if (parsed.host.toLowerCase() === rawHost.toLowerCase()) return true;
    } catch {
      // ignore invalid APP_URL
    }
  }

  const extraAllowed = (process.env.ALLOWED_HOSTS || '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (extraAllowed.includes(rawHost.toLowerCase()) || extraAllowed.includes(hostWithoutPort)) {
    return true;
  }

  return (
    hostWithoutPort.endsWith('.run.app') ||
    hostWithoutPort.endsWith('.aistudio.google.com') ||
    hostWithoutPort.endsWith('.web.app') ||
    hostWithoutPort.endsWith('.firebaseapp.com') ||
    hostWithoutPort.endsWith('.googleusercontent.com') ||
    hostWithoutPort.endsWith('.edu.ly')
  );
}

function resolveSafeBaseUrl(req: express.Request): string {
  const envUrl = process.env.APP_URL?.trim();
  if (envUrl && !envUrl.includes('MY_APP_URL')) {
    try {
      const parsed = new URL(envUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return envUrl.replace(/\/+$/, '');
      }
    } catch {
      // Ignore malformed APP_URL
    }
  }
  const rawHost = (req.get('host') || '').trim();
  const safeHost = isAllowedHostHeader(rawHost) ? rawHost : 'localhost:3000';
  const safeHostOnly = safeHost.split(':')[0].toLowerCase();
  const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const proto =
    isLoopbackHost(safeHostOnly)
      ? Boolean((req.socket as { encrypted?: boolean } | undefined)?.encrypted)
        ? 'https'
        : 'http'
      : forwardedProto === 'https' || req.protocol === 'https'
        ? 'https'
        : 'http';
  return `${proto}://${safeHost}`;
}

function safeJsonParse(raw: unknown): unknown {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function parseFiniteNumber(raw: unknown, fallback?: number): number {
  if (raw === undefined || raw === null) {
    return fallback !== undefined ? fallback : Number.NaN;
  }
  if (typeof raw === 'string' && !raw.trim()) {
    return Number.NaN;
  }
  return Number(raw);
}

const VALID_EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseOptionalIsoDate(
  raw: unknown
): { ok: true; value: string | null } | { ok: false } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null };
  }
  const trimmed = String(raw).trim();
  if (!trimmed) {
    return { ok: true, value: null };
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    return { ok: false };
  }
  return { ok: true, value: parsed.toISOString() };
}

function sanitizeGatewayErrorCode(rawError: unknown, fallbackCode: string): string {
  const s = typeof rawError === 'string' ? rawError.trim() : '';
  return /^[A-Z0-9_]{3,64}$/.test(s) ? s : fallbackCode;
}

function createSlidingWindowLimiter(opts: {
  windowMs: number;
  maxRequests: number;
  keyFn?: (req: express.Request) => string;
}) {
  const hits = new Map<string, number[]>();
  const cleanupThreshold = 2000;
  return {
    check(req: express.Request): boolean {
      const now = Date.now();
      const cutoff = now - opts.windowMs;
      const key = opts.keyFn ? opts.keyFn(req) : req.ip || 'unknown';
      const arr = (hits.get(key) ?? []).filter((ts) => ts > cutoff);
      if (arr.length >= opts.maxRequests) {
        hits.set(key, arr);
        return false;
      }
      arr.push(now);
      hits.set(key, arr);
      if (hits.size > cleanupThreshold) {
        for (const [k, list] of hits.entries()) {
          if (list.length === 0 || list[list.length - 1] <= cutoff) {
            hits.delete(k);
          }
        }
      }
      return true;
    },
    middleware(): express.RequestHandler {
      return (req, res, next) => {
        if (!this.check(req)) {
          res.status(429).json({
            error: 'RATE_LIMIT_EXCEEDED',
            messageAr: 'تم تجاوز الحد المسموح به من المحاولات. يرجى الانتظار قليلاً ثم المحاولة مرة أخرى.',
            messageEn: 'Too many requests. Please wait before trying again.',
          });
          return;
        }
        next();
      };
    },
  };
}

function createFailureTracker(windowMs: number, maxFailures: number) {
  const failures = new Map<string, number[]>();
  return {
    isBlocked(key: string): boolean {
      const cutoff = Date.now() - windowMs;
      const arr = (failures.get(key) ?? []).filter((ts) => ts > cutoff);
      if (arr.length === 0) {
        failures.delete(key);
        return false;
      }
      failures.set(key, arr);
      return arr.length >= maxFailures;
    },
    recordFailure(key: string): void {
      const now = Date.now();
      const cutoff = now - windowMs;
      const arr = (failures.get(key) ?? []).filter((ts) => ts > cutoff);
      arr.push(now);
      failures.set(key, arr);
    },
    clear(key: string): void {
      failures.delete(key);
    },
  };
}

export async function createApp(options?: { skipVite?: boolean }) {
  const app = express();
  app.set('trust proxy', 'loopback, linklocal, uniquelocal');
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), payment=(), usb=()');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin-allow-popups');
    const forwardedProto = req.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
    if (process.env.NODE_ENV === 'production' && (req.secure || forwardedProto === 'https')) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (req.path.startsWith('/api/v1/')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });
  const defaultJsonParser = express.json({ limit: '1mb' });
  const largeUploadJsonParser = express.json({ limit: '16mb' });
  const LARGE_JSON_UPLOAD_PREFIXES = [
    '/api/v1/grad-studies/admin/import/',
    '/api/v1/grad-studies/admin/migration/',
    '/api/v1/grad-studies/admin/visual-identity',
    '/api/v1/grad-studies/qa/evidence',
    '/api/v1/grad-studies/attendance/excuses',
    '/api/v1/public/admissions/apply',
  ];
  app.use((req, res, next) => {
    const isLargeUploadRoute = LARGE_JSON_UPLOAD_PREFIXES.some((prefix) =>
      req.path.startsWith(prefix)
    );
    if (isLargeUploadRoute) {
      largeUploadJsonParser(req, res, next);
      return;
    }
    defaultJsonParser(req, res, next);
  });
  app.use((err: unknown, _req: express.Request, res: Response, next: express.NextFunction) => {
    if (err instanceof SyntaxError && 'body' in (err as object)) {
      res.status(400).json({
        error: 'INVALID_JSON',
        messageAr: 'صيغة بيانات الطلب (JSON) غير صالحة.',
        messageEn: 'Malformed JSON request body.',
      });
      return;
    }
    next(err);
  });

  const claimLimiter = createSlidingWindowLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 15 });
  const forgotPasscodeLimiter = createSlidingWindowLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 10 });
  const resetPasscodeLimiter = createSlidingWindowLimiter({ windowMs: 15 * 60 * 1000, maxRequests: 20 });
  const mfaSendLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 25 });
  const mfaVerifyLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 40 });
  const publicApplyLimiter = createSlidingWindowLimiter({ windowMs: 10 * 60 * 1000, maxRequests: 30 });
  const publicTrackLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 40 });
  const publicVerifyLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 120 });
  const roleSwitchLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 60 });
  const mfaManageLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 30 });
  const attendanceCheckinLimiter = createSlidingWindowLimiter({
    windowMs: 2 * 60 * 1000,
    maxRequests: 25,
    keyFn: (req) => `att:${(req as RequestWithActor).actor?.userId || req.ip || 'unknown'}`,
  });
  const loginRequestLimiter = createSlidingWindowLimiter({ windowMs: 5 * 60 * 1000, maxRequests: 120 });
  const loginEmailFailureTracker = createFailureTracker(5 * 60 * 1000, 10);
  const loginIpFailureTracker = createFailureTracker(5 * 60 * 1000, 30);
  const resetPasscodeFailureTracker = createFailureTracker(15 * 60 * 1000, 10);
  const attendanceCheckinFailureTracker = createFailureTracker(5 * 60 * 1000, 6);

  // Real runtime API metrics tracker
  const runtimeMetrics = {
    startedAt: new Date().toISOString(),
    totalApiRequests: 0,
    apiErrors: 0,
    recentLatenciesMs: [] as number[],
  };

  app.use('/api', (_req, res, next) => {
    const start = performance.now();
    runtimeMetrics.totalApiRequests += 1;
    res.on('finish', () => {
      const elapsed = Number((performance.now() - start).toFixed(2));
      runtimeMetrics.recentLatenciesMs.push(elapsed);
      if (runtimeMetrics.recentLatenciesMs.length > 100) {
        runtimeMetrics.recentLatenciesMs.shift();
      }
      if (res.statusCode >= 500) {
        runtimeMetrics.apiErrors += 1;
      }
    });
    next();
  });

  // ============================================================
  // 1. Public Overview, First-Run Setup & Document QR Verification
  // ============================================================
  const handleHealthProbe = (_req: express.Request, res: Response) => {
    try {
      const ping = db.prepare('SELECT 1 as ok').get() as { ok: number } | undefined;
      if (!ping || ping.ok !== 1) {
        res.status(503).json({ ok: false, status: 'unhealthy', db: 'error' });
        return;
      }
      res.json({
        ok: true,
        status: 'healthy',
        db: 'connected',
        mode: process.env.NODE_ENV || 'development',
        uptimeSeconds: Math.floor(process.uptime()),
      });
    } catch {
      res.status(503).json({ ok: false, status: 'unhealthy', db: 'unreachable' });
    }
  };

  app.get('/api/health', handleHealthProbe);
  app.get('/api/ready', handleHealthProbe);

  app.get('/api/v1/public/status', (_req, res) => {
    const authState = getConfiguredPasscodeHash();
    const demoDirectoryPolicy = getPublicDemoDirectoryPolicy();
    const canonicalDemoAccountIds = [
      'usr-sysadmin',
      'usr-vp',
      'usr-graddir',
      'usr-dean-eng',
      'usr-dept-head-cs',
      'usr-registrar',
      'usr-instructor-cs',
      'usr-review-comm',
      'usr-supervisor',
      'usr-defense-active',
      'usr-finance',
      'usr-qa',
      'usr-stu-tareq',
    ];
    const demoPlaceholders = canonicalDemoAccountIds.map(() => '?').join(', ');
    const accounts = demoDirectoryPolicy.hidden
      ? ([] as Record<string, unknown>[])
      : (db
          .prepare(
            `SELECT u.id, u.email, u.full_name_ar, u.full_name_en, u.academic_rank_ar, u.academic_rank_en,
                    ur.role_code, ur.expires_at,
                    us.scope_level, us.target_id
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id
             LEFT JOIN user_scopes us ON us.user_id = u.id
             WHERE COALESCE(u.is_active, 1) = 1
               AND u.id IN (${demoPlaceholders})
               AND (ur.expires_at IS NULL OR ur.expires_at > datetime('now'))
             GROUP BY u.id
             ORDER BY CASE ur.role_code
               WHEN 'SYSTEM_ADMIN' THEN 1
               WHEN 'UNIVERSITY_VP_ACADEMIC' THEN 2
               WHEN 'UNIVERSITY_GRAD_DIRECTOR' THEN 3
               WHEN 'COLLEGE_DEAN_GRAD_CHAIR' THEN 4
               WHEN 'HEAD_OF_DEPARTMENT' THEN 5
               WHEN 'GRAD_REGISTRAR' THEN 6
               WHEN 'COURSE_INSTRUCTOR' THEN 7
               WHEN 'GRADE_REVIEW_COMMITTEE' THEN 8
               WHEN 'ACADEMIC_SUPERVISOR' THEN 9
               WHEN 'DEFENSE_COMMITTEE' THEN 10
               WHEN 'FINANCE_OFFICER' THEN 11
               WHEN 'QUALITY_ASSURANCE_OFFICER' THEN 12
               ELSE 13
             END, u.id ASC`
          )
          .all(...canonicalDemoAccountIds) as Record<string, unknown>[]);

    const stats = {
      totalStudents: (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c,
      activeResearch: (
        db
          .prepare(
            "SELECT COUNT(*) as c FROM students WHERE current_state IN ('ACTIVE_RESEARCH', 'DEFENSE_SCHEDULED', 'DEFENSE_MINOR_REVISIONS', 'DEFENSE_MAJOR_REVISIONS')"
          )
          .get() as { c: number }
      ).c,
      lockedGrades: (
        db
          .prepare("SELECT COUNT(*) as c FROM grades WHERE status = 'LOCKED_BY_COLLEGE'")
          .get() as { c: number }
      ).c,
      verifiedDocs: (
        db.prepare('SELECT COUNT(*) as c FROM document_verifications').get() as { c: number }
      ).c,
    };

    const colleges = db.prepare('SELECT id, name_ar, name_en, code FROM colleges').all();
    const visualIdentity = getVisualIdentity();
    const publicAdmissions = getPublicAdmissionsConfig();

    const allUserRoles = db
      .prepare(
        `SELECT user_id, role_code
         FROM user_roles
         WHERE user_id IN (${demoPlaceholders})
         ORDER BY rowid ASC`
      )
      .all(...canonicalDemoAccountIds) as { user_id: string; role_code: string }[];
    const rolesByUser = new Map<string, string[]>();
    for (const r of allUserRoles) {
      const list = rolesByUser.get(r.user_id) ?? [];
      if (!list.includes(r.role_code)) list.push(r.role_code);
      rolesByUser.set(r.user_id, list);
    }

    const rolesCatalog = db
      .prepare(
        `SELECT code, name_ar, name_en, category, is_system, is_read_only, base_role_code
         FROM roles
         ORDER BY is_system DESC, code ASC`
      )
      .all() as Record<string, unknown>[];

    const currentTermRow = termService.getCurrentActiveTerm();
    const admissionTerms = termService.getPublicAdmissionTerms();

    res.json({
      passcodeInitialized: authState.mode !== 'unclaimed',
      passcodeSource: authState.mode,
      publicDemoDirectoryEnabled: !demoDirectoryPolicy.hidden,
      secondaryModulesEnabled: getSecondaryModulesEnabled(),
      smtpConfigured: notificationService.isSmtpConfigured(),
      visualIdentity,
      publicAdmissions,
      academicParams: getAcademicParameters(db),
      activeTerm: currentTermRow
        ? {
            id: currentTermRow.id,
            code: currentTermRow.code,
            academicYear: currentTermRow.academic_year,
            season: currentTermRow.season,
            labelAr: currentTermRow.label_ar,
            labelEn: currentTermRow.label_en,
            status: currentTermRow.status,
            startDate: currentTermRow.start_date,
            endDate: currentTermRow.end_date,
          }
        : null,
      admissionTerms,
      stats,
      colleges,
      rolesCatalog: rolesCatalog.map((r) => ({
        code: String(r.code),
        nameAr: String(r.name_ar),
        nameEn: String(r.name_en),
        category: String(r.category),
        isSystem: Number(r.is_system) === 1,
        isReadOnly: Number(r.is_read_only) === 1,
        baseRoleCode: r.base_role_code ? String(r.base_role_code) : null,
      })),
      accounts: accounts.map((a) => {
        const uid = String(a.id);
        const primaryRole = String(a.role_code);
        return {
          id: uid,
          email: String(a.email),
          fullNameAr: String(a.full_name_ar),
          fullNameEn: String(a.full_name_en),
          academicRankAr: String(a.academic_rank_ar),
          academicRankEn: String(a.academic_rank_en),
          roleCode: primaryRole,
          roles: rolesByUser.get(uid) ?? [primaryRole],
          expiresAt: a.expires_at ? String(a.expires_at) : null,
          scopeLevel: a.scope_level ? String(a.scope_level) : null,
          targetId: a.target_id ? String(a.target_id) : null,
        };
      }),
    });
  });

  function sanitizeBrandField(val: unknown, fallback: string, maxLen = 120): string {
    if (typeof val !== 'string') return fallback;
    const cleaned = val.replace(/[<>]/g, '').trim().slice(0, maxLen);
    return cleaned.length >= 2 ? cleaned : fallback;
  }

  function getVisualIdentity(): VisualIdentityConfig {
    const row = db
      .prepare("SELECT value, updated_at FROM system_config WHERE key = 'visual_identity'")
      .get() as { value: string; updated_at: string } | undefined;
    if (!row) return { ...DEFAULT_VISUAL_IDENTITY };
    try {
      const parsed = JSON.parse(row.value) as Partial<VisualIdentityConfig>;
      return mergeVisualIdentity({ ...parsed, updatedAt: row.updated_at });
    } catch {
      return { ...DEFAULT_VISUAL_IDENTITY };
    }
  }

  function summarizeIdentityForAudit(cfg: VisualIdentityConfig) {
    return {
      ...cfg,
      customLogoDataUrl: cfg.customLogoDataUrl
        ? `[IMAGE_DATA_URL:${cfg.customLogoDataUrl.length}_chars]`
        : null,
    };
  }

  const DEFAULT_PUBLIC_ADMISSIONS_CONFIG: PublicAdmissionsConfig = {
    enabled: false,
    intakeTermAr: '',
    intakeTermEn: '',
    closedNoticeAr:
      'التقديم الإلكتروني للطلبة الجدد مغلق حالياً؛ يُتاح للجمهور فور تفعيله من قبل مدير النظام أو المسجل العام.',
    closedNoticeEn:
      'Online admission applications are currently closed. They become publicly available once enabled by the System Administrator or General Registrar.',
    updatedByUserId: null,
    updatedByNameAr: null,
    updatedByNameEn: null,
    updatedByRole: null,
    updatedAt: null,
  };

  function getPublicAdmissionsConfig(): PublicAdmissionsConfig {
    const activeTerm = termService.getCurrentActiveTerm();
    const dynamicBase: PublicAdmissionsConfig = {
      ...DEFAULT_PUBLIC_ADMISSIONS_CONFIG,
      intakeTermAr: activeTerm?.label_ar ? String(activeTerm.label_ar) : '',
      intakeTermEn: activeTerm?.label_en ? String(activeTerm.label_en) : '',
    };
    const row = db
      .prepare("SELECT value, updated_at FROM system_config WHERE key = 'public_admissions_config'")
      .get() as { value: string; updated_at: string } | undefined;
    if (!row) {
      return dynamicBase;
    }
    try {
      const parsed = JSON.parse(row.value) as Partial<PublicAdmissionsConfig>;
      return {
        ...dynamicBase,
        ...parsed,
        intakeTermAr: parsed.intakeTermAr?.trim() || dynamicBase.intakeTermAr,
        intakeTermEn: parsed.intakeTermEn?.trim() || dynamicBase.intakeTermEn,
        enabled: Boolean(parsed.enabled),
        updatedAt: parsed.updatedAt ?? row.updated_at,
      };
    } catch {
      return dynamicBase;
    }
  }

  app.post('/api/v1/auth/claim-passcode', claimLimiter.middleware(), (req, res) => {
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    if (passcode.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب أن لا يقل رمز الدخول عن 6 أحرف.',
        messageEn: 'Passcode must be at least 6 characters.',
      });
      return;
    }
    if (passcode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    const hash = hashPasscode(passcode);
    try {
      const claimed = db.transaction(() => {
        const current = getConfiguredPasscodeHash();
        if (current.mode !== 'unclaimed') {
          return false;
        }
        const inserted = db
          .prepare(
            "INSERT OR IGNORE INTO system_config (key, value) VALUES ('portal_passcode_hash', ?)"
          )
          .run(hash);
        return inserted.changes === 1;
      })();

      if (!claimed) {
        res.status(409).json({
          error: 'ALREADY_INITIALIZED',
          messageAr: 'تم تفعيل رمز الدخول مسبقاً.',
          messageEn: 'Portal passcode has already been initialized.',
        });
        return;
      }

      res.json({
        initialized: true,
        messageAr: 'تم تفعيل رمز الدخول وتشفيره بنجاح.',
        messageEn: 'Portal passcode initialized and encrypted.',
      });
    } catch {
      res.status(409).json({
        error: 'ALREADY_INITIALIZED',
        messageAr: 'تم تفعيل رمز الدخول مسبقاً.',
        messageEn: 'Portal passcode has already been initialized.',
      });
    }
  });

  function hashResetCode(userId: string, code: string): string {
    return crypto
      .createHmac('sha256', getJwtSecret())
      .update(`passcode-reset:${userId}:${code}`)
      .digest('hex');
  }

  app.post('/api/v1/auth/forgot-passcode', forgotPasscodeLimiter.middleware(), async (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    if (!email || email.length > 254 || !VALID_EMAIL_RE.test(email)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'يرجى إدخال بريد إلكتروني جامعي صالح.',
        messageEn: 'Please provide a valid university email address.',
      });
      return;
    }

    const uniformResponse = {
      resetRequested: true,
      smtpConfigured: notificationService.isSmtpConfigured(),
      messageAr:
        'إذا كان البريد الإلكتروني مسجلاً ونشطاً ومربوطاً بخدمة البريد، فسيتم إرسال رمز إعادة تعيين صالح لمدة 15 دقيقة.',
      messageEn:
        'If an active account matches this email and mail delivery is configured, a 15-minute reset code has been dispatched.',
    };

    if (!notificationService.isSmtpConfigured()) {
      res.json(uniformResponse);
      return;
    }

    const userRow = db
      .prepare('SELECT id, email, full_name_ar, full_name_en, COALESCE(is_active, 1) as is_active FROM users WHERE LOWER(email) = ?')
      .get(email) as
      | { id: string; email: string; full_name_ar: string; full_name_en: string; is_active: number }
      | undefined;

    if (!userRow || Number(userRow.is_active) === 0) {
      res.json(uniformResponse);
      return;
    }

    const code = String(crypto.randomInt(100000, 1000000));
    const tokenId = `rst-${crypto.randomUUID()}`;
    const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
    const codeHash = hashResetCode(userRow.id, code);

    db.transaction(() => {
      db.prepare('UPDATE passcode_reset_tokens SET consumed = 1 WHERE user_id = ? AND consumed = 0').run(
        userRow.id
      );
      db.prepare(
        `INSERT INTO passcode_reset_tokens (id, user_id, code_hash, expires_at)
         VALUES (?, ?, ?, ?)`
      ).run(tokenId, userRow.id, codeHash, expiresAt);

      writeAuditLog(db, {
        userId: userRow.id,
        roleUsed: 'SELF_SERVICE_AUTH',
        action: 'PASSCODE_RESET_REQUESTED',
        entityType: 'User',
        entityId: userRow.id,
        oldValues: null,
        newValues: { expiresAt },
        decreeRef: 'Self-Service-Passcode-Reset',
        ipAddress: req.ip,
      });
    })();

    const mailRes = await notificationService.sendSmtpEmailIfConfigured({
      to: userRow.email,
      subject: 'Al-Rifaq Graduate SIS — Passcode Reset Verification Code | رمز إعادة تعيين الدخول',
      text: [
        `مرحباً ${userRow.full_name_ar} / Hello ${userRow.full_name_en},`,
        '',
        `رمز التحقق لإعادة تعيين كلمة المرور الخاصة بك هو: ${code}`,
        `Your passcode reset verification code is: ${code}`,
        '',
        'الرمز صالح لمدة 15 دقيقة وللمرة الواحدة فقط. إذا لم تطلب هذا الإجراء، يُرجى تجاهل الرسالة.',
        'This code expires in 15 minutes and can only be used once.',
      ].join('\n'),
    });

    if (!mailRes.sent) {
      db.prepare('UPDATE passcode_reset_tokens SET consumed = 1 WHERE id = ?').run(tokenId);
    }

    res.json(uniformResponse);
  });

  app.post('/api/v1/auth/reset-passcode', resetPasscodeLimiter.middleware(), (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const rawCode = typeof req.body?.code === 'string' ? req.body.code.trim() : '';
    const newPasscode = typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';
    const clientIp = req.ip || 'unknown';
    const failKey = `${clientIp}:${email || 'unknown'}`;

    if (resetPasscodeFailureTracker.isBlocked(failKey)) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        messageAr: 'تم تجاوز الحد المسموح لمحاولات إعادة التعيين. يرجى المحاولة لاحقاً.',
        messageEn: 'Too many failed reset attempts. Please try again later.',
      });
      return;
    }

    const normalizedCode = rawCode
      .replace(/[٠-٩]/g, (d: string) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d: string) => String(d.charCodeAt(0) - 0x06f0));

    if (!email || email.length > 254 || !VALID_EMAIL_RE.test(email)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'يرجى إدخال بريد إلكتروني جامعي صالح.',
        messageEn: 'Please provide a valid university email address.',
      });
      return;
    }

    if (!/^\d{6}$/.test(normalizedCode)) {
      res.status(400).json({
        error: 'INVALID_RESET_CODE_FORMAT',
        messageAr: 'يجب أن يتكون رمز التحقق من 6 أرقام.',
        messageEn: 'Verification code must be 6 digits.',
      });
      return;
    }

    if (newPasscode.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب ألا يقل رمز الدخول الجديد عن 6 أحرف.',
        messageEn: 'New passcode must be at least 6 characters.',
      });
      return;
    }

    if (newPasscode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    const userRow = db
      .prepare('SELECT id, COALESCE(is_active, 1) as is_active FROM users WHERE LOWER(email) = ?')
      .get(email) as { id: string; is_active: number } | undefined;

    const nowIso = new Date().toISOString();
    const tokenRow = userRow
      ? (db
          .prepare(
            `SELECT id, code_hash, attempts
             FROM passcode_reset_tokens
             WHERE user_id = ? AND consumed = 0 AND expires_at > ?
             ORDER BY created_at DESC LIMIT 1`
          )
          .get(userRow.id, nowIso) as
          | { id: string; code_hash: string; attempts: number }
          | undefined)
      : undefined;

    const candidateHash = hashResetCode(userRow?.id ?? 'unknown-user', normalizedCode);
    const storedHash = tokenRow?.code_hash ?? hashResetCode('dummy-user', '000000');
    const a = Buffer.from(candidateHash, 'utf8');
    const b = Buffer.from(storedHash, 'utf8');
    const codeMatches = Boolean(userRow && tokenRow && a.length === b.length && crypto.timingSafeEqual(a, b));

    if (!codeMatches) {
      resetPasscodeFailureTracker.recordFailure(failKey);
      if (tokenRow) {
        db.prepare(
          `UPDATE passcode_reset_tokens
           SET attempts = attempts + 1,
               consumed = CASE WHEN attempts + 1 >= 5 THEN 1 ELSE consumed END
           WHERE id = ?`
        ).run(tokenRow.id);
      }
      res.status(400).json({
        error: 'INVALID_OR_EXPIRED_RESET_CODE',
        messageAr: 'رمز التحقق غير صحيح أو منتهي الصلاحية.',
        messageEn: 'The verification code is invalid or has expired.',
      });
      return;
    }

    if (Number(userRow!.is_active) === 0) {
      res.status(403).json({
        error: 'ACCOUNT_SUSPENDED',
        messageAr: 'تم تعليق هذا الحساب من قبل مدير النظام. يرجى مراجعة الإدارة.',
        messageEn: 'This account has been suspended by the System Administrator.',
      });
      return;
    }

    resetPasscodeFailureTracker.clear(failKey);
    const nextHash = hashPasscode(newPasscode);

    db.transaction(() => {
      const updated = db
        .prepare('UPDATE passcode_reset_tokens SET consumed = 1 WHERE id = ? AND consumed = 0')
        .run(tokenRow!.id);
      if (updated.changes !== 1) {
        throw new Decree501Error(
          400,
          'INVALID_OR_EXPIRED_RESET_CODE',
          'رمز التحقق غير صحيح أو منتهي الصلاحية.',
          'The verification code is invalid or has expired.'
        );
      }
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, userRow!.id);
      bumpUserTokenVersion(db, userRow!.id);
      writeAuditLog(db, {
        userId: userRow!.id,
        roleUsed: 'SELF_SERVICE_AUTH',
        action: 'PASSCODE_RESET_COMPLETED',
        entityType: 'User',
        entityId: userRow!.id,
        oldValues: null,
        newValues: { resetCompleted: true },
        decreeRef: 'Self-Service-Passcode-Reset',
        ipAddress: req.ip,
      });
    })();

    res.json({
      reset: true,
      messageAr: 'تم تعيين رمز الدخول الجديد بنجاح وتحديث جلسات الأمان. يمكنك تسجيل الدخول الآن.',
      messageEn: 'Your new passcode has been set and prior sessions revoked. You can now sign in.',
    });
  });

  app.post('/api/v1/auth/login', loginRequestLimiter.middleware(), (req, res) => {
    const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
    const clientIp = req.ip || 'unknown';
    const failKey = `${clientIp}:${email || 'unknown'}`;

    if (loginIpFailureTracker.isBlocked(clientIp) || loginEmailFailureTracker.isBlocked(failKey)) {
      res.status(429).json({
        error: 'RATE_LIMIT_EXCEEDED',
        messageAr: 'تم تجاوز الحد المسموح لمحاولات تسجيل الدخول الفاشلة. يرجى الانتظار 5 دقائق.',
        messageEn: 'Too many failed login attempts. Please wait 5 minutes before trying again.',
      });
      return;
    }

    if (!email || !passcode) {
      res.status(400).json({
        error: 'MISSING_CREDENTIALS',
        messageAr: 'يرجى إدخال البريد الجامعي ورمز الدخول.',
        messageEn: 'Email and passcode are required.',
      });
      return;
    }

    if (passcode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    const authConfig = getConfiguredPasscodeHash();
    if (authConfig.mode === 'unclaimed') {
      res.status(400).json({
        error: 'PORTAL_UNINITIALIZED',
        messageAr: 'يرجى تعيين رمز الدخول الموحد للمنظومة أولاً.',
        messageEn: 'Please initialize the portal passcode first.',
      });
      return;
    }

    const userRow = db
      .prepare('SELECT id, password_hash, COALESCE(is_active, 1) as is_active FROM users WHERE LOWER(email) = ?')
      .get(email) as { id: string; password_hash: string | null; is_active: number } | undefined;

    const asciiPasscode = passcode
      .replace(/[٠-٩]/g, (d: string) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d: string) => String(d.charCodeAt(0) - 0x06f0));
    const candidates =
      asciiPasscode !== passcode ? [passcode, asciiPasscode] : [passcode];

    // Constant-time verification before checking account existence or suspension status
    let valid = false;
    if (!userRow) {
      verifyPasscode(candidates[0], DUMMY_SCRYPT_HASH);
      valid = false;
    } else {
      for (const candidate of candidates) {
        if (userRow.password_hash) {
          if (verifyPasscode(candidate, userRow.password_hash)) {
            valid = true;
            break;
          }
        } else if (authConfig.mode === 'env') {
          const a = Buffer.from(candidate);
          const b = Buffer.from(authConfig.hashOrRaw!);
          if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
            valid = true;
            break;
          }
        } else if (authConfig.mode === 'db') {
          if (verifyPasscode(candidate, authConfig.hashOrRaw!)) {
            valid = true;
            break;
          }
        }
      }
    }

    if (!userRow || !valid) {
      loginEmailFailureTracker.recordFailure(failKey);
      loginIpFailureTracker.recordFailure(clientIp);
      res.status(401).json({
        error: 'INVALID_CREDENTIALS',
        messageAr: 'بيانات الدخول غير صحيحة.',
        messageEn: 'Invalid credentials.',
      });
      return;
    }

    loginEmailFailureTracker.clear(failKey);

    if (Number(userRow.is_active) === 0) {
      res.status(403).json({
        error: 'ACCOUNT_SUSPENDED',
        messageAr: 'تم تعليق هذا الحساب من قبل مدير النظام. يرجى مراجعة الإدارة.',
        messageEn: 'This account has been suspended by the System Administrator.',
      });
      return;
    }

    const userRoleRows = db
      .prepare('SELECT role_code, expires_at FROM user_roles WHERE user_id = ?')
      .all(userRow.id) as { role_code: string; expires_at: string | null }[];
    const loginNowMs = Date.now();
    const hasUnexpiredRole = userRoleRows.some(
      (r) => !r.expires_at || new Date(r.expires_at).getTime() > loginNowMs
    );
    if (userRoleRows.length === 0 || !hasUnexpiredRole) {
      res.status(403).json({
        error: 'TEMPORARY_ROLE_EXPIRED',
        messageAr:
          'انتهت الصلاحية الزمنية لجميع الأدوار أو العضويات المؤقتة المسندة لهذا الحساب.',
        messageEn: 'All assigned roles or temporary committee appointments for this account have expired.',
      });
      return;
    }

    const rawPrefRole =
      typeof req.body?.preferredRole === 'string' ? req.body.preferredRole.trim() : '';
    const validPrefRole = rawPrefRole
      ? (db.prepare('SELECT code FROM roles WHERE code = ?').get(rawPrefRole) as { code: string } | undefined)
      : undefined;
    const preferredRole = validPrefRole ? (validPrefRole.code as RoleCode) : undefined;
    const actor = loadActorForUser(db, userRow.id, preferredRole);
    if (!actor) {
      res.status(403).json({
        error: 'ACCOUNT_SUSPENDED',
        messageAr: 'تعذر تحميل الحساب أو الحساب معلق.',
        messageEn: 'Account unavailable or suspended.',
      });
      return;
    }

    const mfaDevices = db
      .prepare(
        'SELECT id, device_type, label, phone_number FROM user_mfa_devices WHERE user_id = ? AND is_verified = 1'
      )
      .all(userRow.id) as { id: string; device_type: string; label: string; phone_number: string | null }[];
    const unusedBackupCount = getUnusedBackupCodeCount(userRow.id);

    if (mfaDevices.length > 0 || unusedBackupCount > 0) {
      const challengeSessionId = `mfases-${crypto.randomUUID()}`;
      const challengeExpiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
      db.prepare(
        `INSERT INTO mfa_challenge_sessions (id, user_id, preferred_role, expires_at)
         VALUES (?, ?, ?, ?)`
      ).run(challengeSessionId, userRow.id, preferredRole ?? null, challengeExpiresAt);

      const mfaChallengeToken = issueMfaChallengeToken(userRow.id, {
        jti: challengeSessionId,
        preferredRole,
      });
      const challengeDevices = mfaDevices.map((d) => ({
        id: d.id,
        deviceType: d.device_type,
        label: d.label,
        maskedPhone: d.phone_number
          ? `${d.phone_number.slice(0, 4)}***${d.phone_number.slice(-3)}`
          : null,
      }));
      if (unusedBackupCount > 0) {
        challengeDevices.push({
          id: 'backup-codes',
          deviceType: 'BACKUP_CODES',
          label: 'Built-in Recovery Codes',
          maskedPhone: `${unusedBackupCount} left`,
        });
      }
      res.json({
        mfaRequired: true,
        mfaChallengeToken,
        twilioConfigured: isTwilioConfigured(),
        whatsappCloudConfigured: isWhatsAppCloudConfigured(),
        devices: challengeDevices,
      });
      return;
    }

    const token = issueAuthToken(actor);
    res.json({ mfaRequired: false, token, actor });
  });

  function getActiveMfaChallengeSession(token: string) {
    const payload = verifyMfaChallengePayload(token);
    if (!payload || !payload.jti) return null;
    const session = db
      .prepare(
        `SELECT * FROM mfa_challenge_sessions
         WHERE id = ? AND user_id = ? AND consumed = 0 AND expires_at > ?`
      )
      .get(payload.jti, payload.userId, new Date().toISOString()) as
      | {
          id: string;
          user_id: string;
          preferred_role: string | null;
          failed_attempts: number;
          send_count: number;
          last_sent_at: string | null;
          consumed: number;
          expires_at: string;
        }
      | undefined;
    if (!session) return null;
    return { payload, session };
  }

  app.post('/api/v1/auth/mfa/send-whatsapp', mfaSendLimiter.middleware(), async (req, res) => {
    const challengeToken = String(req.body?.mfaChallengeToken ?? '');
    const deviceId = String(req.body?.deviceId ?? '');
    const active = getActiveMfaChallengeSession(challengeToken);
    if (!active) {
      res.status(401).json({
        error: 'INVALID_MFA_CHALLENGE',
        messageAr: 'انتهت صلاحية جلسة التحقق الثنائي.',
        messageEn: 'MFA challenge session expired.',
      });
      return;
    }
    const { payload, session } = active;
    if (session.send_count >= 5) {
      res.status(429).json({
        error: 'MFA_SEND_LIMIT_REACHED',
        messageAr: 'تم استنفاد الحد الأقصى لإرسال رموز التحقق لهذه الجلسة. يرجى إعادة تسجيل الدخول.',
        messageEn: 'Maximum OTP send attempts reached for this session. Please sign in again.',
      });
      return;
    }
    if (session.last_sent_at && Date.now() - new Date(session.last_sent_at).getTime() < 20_000) {
      res.status(429).json({
        error: 'MFA_SEND_COOLDOWN',
        messageAr: 'يرجى الانتظار 20 ثانية قبل طلب رمز تحقق جديد.',
        messageEn: 'Please wait 20 seconds before requesting another OTP code.',
      });
      return;
    }

    const device = db
      .prepare(
        "SELECT id, phone_number, whatsapp_api_key FROM user_mfa_devices WHERE id = ? AND user_id = ? AND device_type = 'WHATSAPP' AND is_verified = 1"
      )
      .get(deviceId, payload.userId) as
      | { id: string; phone_number: string | null; whatsapp_api_key: string | null }
      | undefined;

    if (!device || !device.phone_number) {
      res.status(404).json({ error: 'WHATSAPP_DEVICE_NOT_FOUND' });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const codeHash = hashPasscode(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const challengeId = `mfa-${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE mfa_challenges SET consumed = 1 WHERE user_id = ? AND device_id = ? AND consumed = 0').run(
        payload.userId,
        device.id
      );
      db.prepare('UPDATE mfa_challenge_sessions SET send_count = send_count + 1, last_sent_at = ? WHERE id = ?').run(
        nowIso,
        session.id
      );
      db.prepare(
        'INSERT INTO mfa_challenges (id, user_id, device_id, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(challengeId, payload.userId, device.id, codeHash, expiresAt);
    })();

    const waResult = await sendWhatsAppFreeOtp(
      device.phone_number,
      otpCode,
      device.whatsapp_api_key
    );
    if (!waResult.sent) {
      res.status(503).json({
        error: sanitizeGatewayErrorCode(waResult.error, 'WHATSAPP_DELIVERY_FAILED'),
        messageAr:
          'تعذر إرسال رمز واتساب. تأكد من إدخال مفتاح CallMeBot المجاني أو ضبط Meta WhatsApp Cloud API.',
        messageEn:
          'WhatsApp delivery failed. Ensure a free CallMeBot API key or Meta WhatsApp Cloud API credentials are configured.',
      });
      return;
    }

    res.json({ sent: true, challengeId, provider: waResult.provider });
  });

  app.post('/api/v1/auth/mfa/send-sms', mfaSendLimiter.middleware(), async (req, res) => {
    const challengeToken = String(req.body?.mfaChallengeToken ?? '');
    const deviceId = String(req.body?.deviceId ?? '');
    const active = getActiveMfaChallengeSession(challengeToken);
    if (!active) {
      res.status(401).json({
        error: 'INVALID_MFA_CHALLENGE',
        messageAr: 'انتهت صلاحية جلسة التحقق الثنائي.',
        messageEn: 'MFA challenge session expired.',
      });
      return;
    }
    const { payload, session } = active;
    if (session.send_count >= 5) {
      res.status(429).json({
        error: 'MFA_SEND_LIMIT_REACHED',
        messageAr: 'تم استنفاد الحد الأقصى لإرسال رموز التحقق لهذه الجلسة. يرجى إعادة تسجيل الدخول.',
        messageEn: 'Maximum OTP send attempts reached for this session. Please sign in again.',
      });
      return;
    }
    if (session.last_sent_at && Date.now() - new Date(session.last_sent_at).getTime() < 20_000) {
      res.status(429).json({
        error: 'MFA_SEND_COOLDOWN',
        messageAr: 'يرجى الانتظار 20 ثانية قبل طلب رمز تحقق جديد.',
        messageEn: 'Please wait 20 seconds before requesting another OTP code.',
      });
      return;
    }

    const device = db
      .prepare(
        "SELECT id, phone_number FROM user_mfa_devices WHERE id = ? AND user_id = ? AND device_type = 'SMS' AND is_verified = 1"
      )
      .get(deviceId, payload.userId) as { id: string; phone_number: string | null } | undefined;

    if (!device || !device.phone_number) {
      res.status(404).json({ error: 'SMS_DEVICE_NOT_FOUND' });
      return;
    }

    const otpCode = String(crypto.randomInt(100000, 999999));
    const codeHash = hashPasscode(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    const challengeId = `mfa-${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    db.transaction(() => {
      db.prepare('UPDATE mfa_challenges SET consumed = 1 WHERE user_id = ? AND device_id = ? AND consumed = 0').run(
        payload.userId,
        device.id
      );
      db.prepare('UPDATE mfa_challenge_sessions SET send_count = send_count + 1, last_sent_at = ? WHERE id = ?').run(
        nowIso,
        session.id
      );
      db.prepare(
        'INSERT INTO mfa_challenges (id, user_id, device_id, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)'
      ).run(challengeId, payload.userId, device.id, codeHash, expiresAt);
    })();

    const smsResult = await sendSmsOtp(device.phone_number, otpCode);
    if (!smsResult.sent) {
      res.status(503).json({
        error: sanitizeGatewayErrorCode(smsResult.error, 'SMS_DELIVERY_FAILED'),
        messageAr:
          'تعذر إرسال رسالة SMS عبر المزود الخارجي حالياً. استخدم واتساب المجاني أو TOTP.',
        messageEn:
          'External SMS gateway delivery is currently unavailable. Use Free WhatsApp OTP or TOTP.',
      });
      return;
    }

    res.json({ sent: true, challengeId, provider: smsResult.provider });
  });

  app.post('/api/v1/auth/mfa/verify', mfaVerifyLimiter.middleware(), (req, res) => {
    const challengeToken = String(req.body?.mfaChallengeToken ?? '');
    const deviceId = String(req.body?.deviceId ?? '');
    const code = String(req.body?.code ?? '').trim();

    const active = getActiveMfaChallengeSession(challengeToken);
    if (!active) {
      res.status(401).json({
        error: 'INVALID_MFA_CHALLENGE',
        messageAr: 'انتهت صلاحية رمز التحقق الثنائي أو تم استخدامه مسبقاً.',
        messageEn: 'Invalid, expired, or already used MFA challenge token.',
      });
      return;
    }
    const { payload, session } = active;
    const userId = payload.userId;

    if (session.failed_attempts >= 5) {
      db.prepare('UPDATE mfa_challenge_sessions SET consumed = 1 WHERE id = ?').run(session.id);
      res.status(429).json({
        error: 'MFA_CHALLENGE_LOCKED',
        messageAr: 'تم استنفاد محاولات التحقق الثنائي المسموح بها. يرجى إعادة تسجيل الدخول.',
        messageEn: 'Maximum MFA verification attempts exceeded. Please sign in again.',
      });
      return;
    }

    if (code.length > 64) {
      res.status(400).json({
        error: 'INVALID_MFA_CODE',
        messageAr: 'صيغة رمز التحقق الثنائي غير صالحة.',
        messageEn: 'Invalid MFA verification code format.',
      });
      return;
    }

    if (isUserAccountSuspended(db, userId)) {
      res.status(403).json({
        error: 'ACCOUNT_SUSPENDED',
        messageAr: 'تم تعليق هذا الحساب من قبل مدير النظام. يرجى مراجعة الإدارة.',
        messageEn: 'This account has been suspended by the System Administrator.',
      });
      return;
    }

    const recordChallengeFailure = (messageAr: string, messageEn: string) => {
      const updatedCount = session.failed_attempts + 1;
      db.prepare(
        'UPDATE mfa_challenge_sessions SET failed_attempts = failed_attempts + 1, consumed = CASE WHEN failed_attempts + 1 >= 5 THEN 1 ELSE consumed END WHERE id = ?'
      ).run(session.id);
      res.status(updatedCount >= 5 ? 429 : 401).json({
        error: updatedCount >= 5 ? 'MFA_CHALLENGE_LOCKED' : 'INVALID_MFA_CODE',
        messageAr:
          updatedCount >= 5
            ? 'تم استنفاد محاولات التحقق الثنائي المسموح بها. يرجى إعادة تسجيل الدخول.'
            : messageAr,
        messageEn:
          updatedCount >= 5
            ? 'Maximum MFA verification attempts exceeded. Please sign in again.'
            : messageEn,
      });
    };

    if (deviceId === 'backup-codes') {
      const normalized = normalizeBackupCode(code);
      if (normalized.length < 6) {
        recordChallengeFailure('رمز الاسترداد غير صحيح.', 'Invalid recovery code.');
        return;
      }

      const candidates = db
        .prepare('SELECT id, code_hash FROM mfa_backup_codes WHERE user_id = ? AND used = 0')
        .all(userId) as { id: string; code_hash: string }[];

      let matchedId: string | null = null;
      for (const cand of candidates) {
        if (verifyPasscode(normalized, cand.code_hash)) {
          matchedId = cand.id;
          break;
        }
      }

      if (!matchedId) {
        recordChallengeFailure(
          'رمز الاسترداد غير صحيح أو مستخدم مسبقاً.',
          'Invalid or already used recovery code.'
        );
        return;
      }

      const consumedOk = db.transaction(() => {
        const sessUpd = db
          .prepare('UPDATE mfa_challenge_sessions SET consumed = 1 WHERE id = ? AND consumed = 0')
          .run(session.id);
        if (sessUpd.changes !== 1) return false;
        const upd = db
          .prepare("UPDATE mfa_backup_codes SET used = 1, used_at = datetime('now') WHERE id = ? AND used = 0")
          .run(matchedId);
        return upd.changes === 1;
      })();

      if (!consumedOk) {
        res.status(401).json({
          error: 'INVALID_MFA_CODE',
          messageAr: 'رمز الاسترداد مستخدم مسبقاً أو انتهت الجلسة.',
          messageEn: 'Recovery code or MFA session has already been used.',
        });
        return;
      }

      const preferredRole = (session.preferred_role || payload.preferredRole) as RoleCode | undefined;
      const actor = loadActorForUser(db, userId, preferredRole);
      if (!actor) {
        res.status(403).json({ error: 'ACCOUNT_SUSPENDED' });
        return;
      }
      const token = issueAuthToken(actor);
      res.json({ token, actor });
      return;
    }

    const device = db
      .prepare('SELECT * FROM user_mfa_devices WHERE id = ? AND user_id = ? AND is_verified = 1')
      .get(deviceId, userId) as
      | {
          id: string;
          device_type: 'TOTP' | 'SMS' | 'WHATSAPP';
          totp_secret: string | null;
          last_totp_step: number | null;
        }
      | undefined;

    if (!device) {
      res.status(404).json({ error: 'MFA_DEVICE_NOT_FOUND' });
      return;
    }

    let verified = false;
    let verifiedTotpStep: number | null = null;
    if (device.device_type === 'TOTP' && device.totp_secret) {
      const totpRes = verifyTotpCodeWithStep(device.totp_secret, code);
      if (
        totpRes.valid &&
        totpRes.step !== null &&
        (device.last_totp_step === null || totpRes.step > Number(device.last_totp_step))
      ) {
        verified = true;
        verifiedTotpStep = totpRes.step;
      }
    } else if (device.device_type === 'SMS' || device.device_type === 'WHATSAPP') {
      const challenge = db
        .prepare(
          `SELECT * FROM mfa_challenges
           WHERE user_id = ? AND device_id = ? AND consumed = 0 AND expires_at > ?
           ORDER BY rowid DESC LIMIT 1`
        )
        .get(userId, device.id, new Date().toISOString()) as
        | { id: string; code_hash: string; attempts: number }
        | undefined;
      if (challenge && challenge.attempts < 5) {
        if (verifyPasscode(code, challenge.code_hash)) {
          const otpClaimed = db
            .prepare('UPDATE mfa_challenges SET consumed = 1 WHERE id = ? AND consumed = 0')
            .run(challenge.id);
          verified = otpClaimed.changes === 1;
        } else {
          db.prepare('UPDATE mfa_challenges SET attempts = attempts + 1 WHERE id = ?').run(
            challenge.id
          );
        }
      }
    }

    if (!verified) {
      recordChallengeFailure(
        'رمز التحقق الثنائي غير صحيح أو منتهي الصلاحية.',
        'Invalid or expired MFA verification code.'
      );
      return;
    }

    const sessionConsumed = db.transaction(() => {
      const sessUpd = db
        .prepare('UPDATE mfa_challenge_sessions SET consumed = 1 WHERE id = ? AND consumed = 0')
        .run(session.id);
      if (sessUpd.changes !== 1) return false;
      if (verifiedTotpStep !== null) {
        const devUpd = db
          .prepare(
            "UPDATE user_mfa_devices SET last_totp_step = ?, last_used_at = datetime('now') WHERE id = ? AND (last_totp_step IS NULL OR last_totp_step < ?)"
          )
          .run(verifiedTotpStep, device.id, verifiedTotpStep);
        if (devUpd.changes !== 1) return false;
      } else {
        db.prepare("UPDATE user_mfa_devices SET last_used_at = datetime('now') WHERE id = ?").run(
          device.id
        );
      }
      return true;
    })();

    if (!sessionConsumed) {
      res.status(401).json({
        error: 'INVALID_MFA_CHALLENGE',
        messageAr: 'تم استخدام جلسة أو رمز التحقق الثنائي مسبقاً.',
        messageEn: 'MFA challenge or TOTP code has already been used.',
      });
      return;
    }

    const preferredRole = (session.preferred_role || payload.preferredRole) as RoleCode | undefined;
    const actor = loadActorForUser(db, userId, preferredRole);
    if (!actor) {
      res.status(403).json({ error: 'ACCOUNT_SUSPENDED' });
      return;
    }
    const token = issueAuthToken(actor);
    res.json({ token, actor });
  });

  app.get('/api/v1/public/verify-doc/:hash', publicVerifyLimiter.middleware(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = String(req.params.hash ?? '').trim();
    if (!token || token.length > 1024) {
      res.status(400).json({
        valid: false,
        status: 'NOT_FOUND',
        messageAr: 'صيغة رمز التحقق غير صالحة.',
        messageEn: 'Invalid verification hash or serial format.',
      });
      return;
    }

    if (token.startsWith('STUQR1.')) {
      const verified = reportsService.verifyStudentProfileQrToken(token);
      res.status(verified.httpStatus).json(verified.result);
      return;
    }

    const record = db
      .prepare(
        `SELECT dv.*, s.registration_no, s.current_state, s.cumulative_gpa, s.earned_credits, s.financial_hold,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track, p.required_credits,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.name_ar as college_name_ar, col.name_en as college_name_en,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         LEFT JOIN students s ON s.id = dv.student_id
         LEFT JOIN users u_stu ON u_stu.id = s.user_id
         LEFT JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN departments d ON d.id = p.department_id
         LEFT JOIN colleges col ON col.id = d.college_id
         LEFT JOIN courses c ON c.id = dv.course_id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.hash = ? OR UPPER(COALESCE(dv.serial_no, '')) = UPPER(?)`
      )
      .get(token, token) as Record<string, unknown> | undefined;

    if (!record) {
      res.status(404).json({
        valid: false,
        status: 'NOT_FOUND',
        messageAr: 'رمز التحقق غير موجود في السجل الرسمي لجامعة الرفاق.',
        messageEn: 'Verification hash or serial not found in Al-Rifaq University official registry.',
      });
      return;
    }

    let snapshot: Record<string, unknown> = {};
    if (record.snapshot_json) {
      try {
        snapshot = JSON.parse(String(record.snapshot_json)) as Record<string, unknown>;
      } catch {
        snapshot = {};
      }
    }

    const docHash = String(record.hash);
    const formType = String(record.form_type);
    const serialNo = record.serial_no ? String(record.serial_no) : '';
    const hmacDigest = typeof snapshot.hmacDigest === 'string' ? snapshot.hmacDigest : null;
    let signatureVerified: boolean | undefined =
      formType === 'student_profile_credential' ? true : undefined;

    if (hmacDigest) {
      const batchTargetId =
        formType === 'batch_student_profiles' && Array.isArray(snapshot.studentIds)
          ? snapshot.studentIds.map(String).join(',')
          : typeof snapshot.targetId === 'string'
            ? snapshot.targetId
            : '';
      const targetId = record.student_id
        ? String(record.student_id)
        : record.course_id
          ? String(record.course_id)
          : batchTargetId;
      const okSig = verifyDocumentHmacDigest({
        hash: docHash,
        serialNo,
        formType,
        targetId,
        issuedAt: String(record.issued_at),
        providedDigest: hmacDigest,
      });
      if (!okSig) {
        res.status(401).json({
          valid: false,
          status: 'INVALID_SIGNATURE',
          signatureVerified: false,
          signatureAlgorithm:
            typeof snapshot.algorithm === 'string' ? snapshot.algorithm : 'HMAC-SHA256',
          hash: docHash,
          serialNo: serialNo || null,
          messageAr:
            'فشل التحقق التشفيري (HMAC-SHA256): التوقيع الرقمي للوثيقة غير متطابق أو تعرضت البيانات للتعديل.',
          messageEn:
            'Cryptographic signature verification failed (HMAC-SHA256): document digest mismatch.',
        });
        return;
      }
      signatureVerified = true;
    }

    const verifiedAt = new Date().toISOString();
    const verificationCount = Number(record.verification_count ?? 0) + 1;
    db.prepare(
      'UPDATE document_verifications SET verification_count = ?, last_verified_at = ? WHERE hash = ?'
    ).run(verificationCount, verifiedAt, docHash);

    const isDraftWatermark = Number(record.is_draft_watermark) === 1;
    const revokedAt = record.revoked_at ? String(record.revoked_at) : null;
    const revokedReason = record.revoked_reason ? String(record.revoked_reason) : null;
    const isRevoked = Boolean(revokedAt);
    const status = isRevoked ? 'REVOKED' : isDraftWatermark ? 'DRAFT' : 'VALID';

    const gpaMasked =
      Boolean(snapshot.gpaMasked) || Number(record.financial_hold) === 1;
    const rawGpa =
      typeof snapshot.cumulativeGpa === 'number'
        ? snapshot.cumulativeGpa
        : record.cumulative_gpa !== null && record.cumulative_gpa !== undefined
          ? Number(record.cumulative_gpa)
          : null;

    let liveDbMatched = true;
    let liveDbNoteAr = 'السجل متطابق لحظياً مع قاعدة بيانات منظومة الدراسات العليا';
    let liveDbNoteEn = 'Snapshot verified against live university database record';

    if (record.student_id) {
      const liveState = record.current_state ? String(record.current_state) : null;
      const liveCredits =
        record.earned_credits !== null && record.earned_credits !== undefined
          ? Number(record.earned_credits)
          : null;
      const liveGpa =
        record.cumulative_gpa !== null && record.cumulative_gpa !== undefined
          ? Number(record.cumulative_gpa)
          : null;
      const snapState =
        typeof snapshot.studentState === 'string' ? snapshot.studentState : null;
      const snapCredits =
        typeof snapshot.earnedCredits === 'number' ? snapshot.earnedCredits : null;
      const snapGpa =
        typeof snapshot.cumulativeGpa === 'number' ? snapshot.cumulativeGpa : null;

      const diffs: string[] = [];
      if (snapState && liveState && snapState !== liveState) {
        diffs.push('lifecycle state');
      }
      if (snapCredits !== null && liveCredits !== null && snapCredits !== liveCredits) {
        diffs.push('earned credits');
      }
      if (!gpaMasked && snapGpa !== null && liveGpa !== null && Math.abs(snapGpa - liveGpa) > 0.01) {
        diffs.push('cumulative GPA');
      }

      if (diffs.length > 0) {
        liveDbMatched = false;
        liveDbNoteAr =
          'الوثيقة أصلية وقت الإصدار، وقد طرأ تحديث أكاديمي لاحق على السجل الحي في قاعدة البيانات';
        liveDbNoteEn = `Authentic snapshot at issuance; live DB updated since issuance (${diffs.join(', ')})`;
      }
    }

    res.json({
      valid: !isRevoked,
      revoked: isRevoked,
      status,
      signatureVerified,
      signatureAlgorithm:
        typeof snapshot.algorithm === 'string' ? snapshot.algorithm : undefined,
      verifiedAt,
      verificationCount,
      lastVerifiedAt: verifiedAt,
      liveDbMatched,
      liveDbNoteAr,
      liveDbNoteEn,
      hash: docHash,
      serialNo: record.serial_no ? String(record.serial_no) : null,
      formType,
      registrationNo: record.registration_no ? String(record.registration_no) : null,
      studentNameAr: record.student_name_ar ? String(record.student_name_ar) : null,
      studentNameEn: record.student_name_en ? String(record.student_name_en) : null,
      programNameAr: record.program_name_ar ? String(record.program_name_ar) : null,
      programNameEn: record.program_name_en ? String(record.program_name_en) : null,
      degreeTrack:
        typeof snapshot.degreeTrack === 'string'
          ? snapshot.degreeTrack
          : record.degree_track
            ? String(record.degree_track)
            : null,
      collegeNameAr:
        typeof snapshot.collegeNameAr === 'string'
          ? snapshot.collegeNameAr
          : record.college_name_ar
            ? String(record.college_name_ar)
            : null,
      collegeNameEn:
        typeof snapshot.collegeNameEn === 'string'
          ? snapshot.collegeNameEn
          : record.college_name_en
            ? String(record.college_name_en)
            : null,
      departmentNameAr:
        typeof snapshot.departmentNameAr === 'string'
          ? snapshot.departmentNameAr
          : record.department_name_ar
            ? String(record.department_name_ar)
            : null,
      departmentNameEn:
        typeof snapshot.departmentNameEn === 'string'
          ? snapshot.departmentNameEn
          : record.department_name_en
            ? String(record.department_name_en)
            : null,
      cumulativeGpa: gpaMasked ? null : rawGpa,
      gpaMasked,
      appreciationAr:
        !gpaMasked && typeof snapshot.appreciationAr === 'string'
          ? snapshot.appreciationAr
          : null,
      appreciationEn:
        !gpaMasked && typeof snapshot.appreciationEn === 'string'
          ? snapshot.appreciationEn
          : null,
      earnedCredits:
        typeof snapshot.earnedCredits === 'number'
          ? snapshot.earnedCredits
          : record.earned_credits !== null && record.earned_credits !== undefined
            ? Number(record.earned_credits)
            : null,
      requiredCredits:
        typeof snapshot.requiredCredits === 'number'
          ? snapshot.requiredCredits
          : record.required_credits !== null && record.required_credits !== undefined
            ? Number(record.required_credits)
            : null,
      studentState:
        typeof snapshot.studentState === 'string'
          ? snapshot.studentState
          : record.current_state
            ? String(record.current_state)
            : null,
      thesisTitleAr:
        typeof snapshot.thesisTitleAr === 'string' ? snapshot.thesisTitleAr : null,
      thesisTitleEn:
        typeof snapshot.thesisTitleEn === 'string' ? snapshot.thesisTitleEn : null,
      defenseVerdict:
        typeof snapshot.defenseVerdict === 'string' ? snapshot.defenseVerdict : null,
      courseCode: record.course_code
        ? String(record.course_code)
        : snapshot.formMeta && typeof (snapshot.formMeta as { courseCode?: unknown }).courseCode === 'string'
          ? String((snapshot.formMeta as { courseCode?: unknown }).courseCode)
          : null,
      courseTitleAr: record.course_title_ar
        ? String(record.course_title_ar)
        : snapshot.formMeta && typeof (snapshot.formMeta as { courseTitleAr?: unknown }).courseTitleAr === 'string'
          ? String((snapshot.formMeta as { courseTitleAr?: unknown }).courseTitleAr)
          : null,
      courseTitleEn: record.course_title_en
        ? String(record.course_title_en)
        : snapshot.formMeta && typeof (snapshot.formMeta as { courseTitleEn?: unknown }).courseTitleEn === 'string'
          ? String((snapshot.formMeta as { courseTitleEn?: unknown }).courseTitleEn)
          : null,
      formMeta:
        snapshot.formMeta && typeof snapshot.formMeta === 'object'
          ? {
              ...(snapshot.formMeta as Record<string, unknown>),
              midtermScore:
                gpaMasked && (snapshot.formMeta as Record<string, unknown>).midtermScore !== undefined
                  ? 'MASKED_FINANCIAL_HOLD'
                  : (snapshot.formMeta as Record<string, unknown>).midtermScore,
              researchActivity:
                gpaMasked && (snapshot.formMeta as Record<string, unknown>).researchActivity !== undefined
                  ? 'MASKED_FINANCIAL_HOLD'
                  : (snapshot.formMeta as Record<string, unknown>).researchActivity,
            }
          : null,
      batchItemCount:
        formType === 'batch_student_profiles' && typeof snapshot.studentCount === 'number'
          ? snapshot.studentCount
          : formType === 'course_results_roster' && typeof snapshot.totalStudents === 'number'
            ? snapshot.totalStudents
            : (formType === 'faculty_assignment_303' ||
                  formType === 'faculty_comprehensive_assignment') &&
                typeof snapshot.totalSemesterHours === 'number'
              ? snapshot.totalSemesterHours
              : null,
      batchTargetSummaryAr:
        formType === 'batch_student_profiles' && typeof snapshot.studentCount === 'number'
          ? `${snapshot.studentCount} ملفات طلبة`
          : formType === 'course_results_roster' && record.course_code
            ? `${String(record.course_code)}${typeof snapshot.totalStudents === 'number' ? ` · ${snapshot.totalStudents} طالب` : ''}`
            : (formType === 'faculty_assignment_303' ||
                  formType === 'faculty_comprehensive_assignment') &&
                typeof snapshot.facultyNameAr === 'string'
              ? `${snapshot.facultyNameAr}${typeof snapshot.termCode === 'string' ? ` (${snapshot.termCode})` : ''}${typeof snapshot.totalSemesterHours === 'number' ? ` · ${snapshot.totalSemesterHours} ساعة` : ''}`
              : null,
      batchTargetSummaryEn:
        formType === 'batch_student_profiles' && typeof snapshot.studentCount === 'number'
          ? `${snapshot.studentCount} student profile(s)`
          : formType === 'course_results_roster' && record.course_code
            ? `${String(record.course_code)}${typeof snapshot.totalStudents === 'number' ? ` · ${snapshot.totalStudents} students` : ''}`
            : (formType === 'faculty_assignment_303' ||
                  formType === 'faculty_comprehensive_assignment') &&
                typeof snapshot.facultyNameEn === 'string'
              ? `${snapshot.facultyNameEn}${typeof snapshot.termCode === 'string' ? ` (${snapshot.termCode})` : ''}${typeof snapshot.totalSemesterHours === 'number' ? ` · ${snapshot.totalSemesterHours} hrs` : ''}`
              : null,
      isDraftWatermark,
      decreeRef: record.decree_ref ? String(record.decree_ref) : null,
      issuedByNameAr: String(record.issuer_name_ar),
      issuedByNameEn: String(record.issuer_name_en),
      issuedAt: String(record.issued_at),
      expiresAt: typeof snapshot.expiresAt === 'string' ? snapshot.expiresAt : null,
      revokedAt,
      revokedReason,
    });
  });

  app.get('/api/v1/public/verify-student-qr', publicVerifyLimiter.middleware(), (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const token = typeof req.query.token === 'string' ? req.query.token.trim() : '';
    if (!token || token.length > 1024) {
      res.status(400).json({
        valid: false,
        status: 'INVALID_SIGNATURE',
        signatureVerified: false,
        signatureAlgorithm: 'HMAC-SHA256',
        messageAr: 'يرجى تمرير رمز البطاقة الموقّع للتحقق.',
        messageEn: 'A signed student credential token query parameter is required.',
      });
      return;
    }
    const verified = reportsService.verifyStudentProfileQrToken(token);
    res.status(verified.httpStatus).json(verified.result);
  });

  const ALLOWED_ADMISSION_DOC_KEYS = new Set([
    'NATIONAL_ID',
    'GRAD_CERT',
    'TRANSCRIPT',
    'RECOMMENDATIONS',
    'EMPLOYER_NOC',
    'PHOTO',
  ]);

  function parseJsonDocList(raw: unknown): string[] {
    try {
      const parsed = JSON.parse(String(raw || '[]'));
      if (Array.isArray(parsed)) {
        return parsed.map((d) => String(d)).filter((d) => ALLOWED_ADMISSION_DOC_KEYS.has(d));
      }
    } catch {
      // ignore invalid json
    }
    return [];
  }

  function formatAdmissionApplication(r: Record<string, unknown>) {
    const docs = parseJsonDocList(r.documents_checklist);
    const verifiedDocs = parseJsonDocList(r.verified_documents);
    return {
      id: String(r.id),
      trackingCode: String(r.tracking_code),
      programId: String(r.program_id),
      programCode: String(r.program_code),
      programNameAr: String(r.program_name_ar),
      programNameEn: String(r.program_name_en),
      degreeTrack: String(r.degree_track),
      departmentId: String(r.department_id),
      departmentNameAr: String(r.department_name_ar),
      departmentNameEn: String(r.department_name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
      fullNameAr: String(r.full_name_ar),
      fullNameEn: String(r.full_name_en),
      nationalId: String(r.national_id),
      email: String(r.email),
      phoneNumber: String(r.phone_number),
      gender: String(r.gender) === 'F' ? 'F' : 'M',
      city: String(r.city),
      priorDegreeTitle: String(r.prior_degree_title),
      priorUniversity: String(r.prior_university),
      priorGraduationYear: Number(r.prior_graduation_year),
      priorGpa: Number(r.prior_gpa),
      targetTerm: String(r.target_term),
      studyMode: String(r.study_mode) === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME',
      researchInterest: String(r.research_interest || ''),
      documentsChecklist: docs,
      verifiedDocuments: verifiedDocs,
      hasApplicantPasscode: Boolean(r.applicant_passcode_hash),
      status: String(r.status),
      remedialRequired: Number(r.remedial_required) === 1,
      remedialNotes: r.remedial_notes ? String(r.remedial_notes) : null,
      interviewDate: r.interview_date ? String(r.interview_date) : null,
      interviewLocation: r.interview_location ? String(r.interview_location) : null,
      reviewerNotes: r.reviewer_notes ? String(r.reviewer_notes) : null,
      decreeRef: r.decree_ref ? String(r.decree_ref) : null,
      reviewedByNameAr: r.reviewed_by_name_ar ? String(r.reviewed_by_name_ar) : null,
      reviewedByNameEn: r.reviewed_by_name_en ? String(r.reviewed_by_name_en) : null,
      reviewedAt: r.reviewed_at ? String(r.reviewed_at) : null,
      withdrawnAt: r.withdrawn_at ? String(r.withdrawn_at) : null,
      convertedStudentId: r.converted_student_id ? String(r.converted_student_id) : null,
      convertedRegistrationNo: r.converted_registration_no
        ? String(r.converted_registration_no)
        : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  function buildApplicantStatusNotice(app: ReturnType<typeof formatAdmissionApplication>): string {
    const header = `جامعة الرفاق الأهلية — القبول الإلكتروني | Al-Rifaq Admissions\nالمتقدم/Applicant: ${app.fullNameAr} (${app.trackingCode})\nالبرنامج/Program: ${app.programNameAr}`;
    if (app.status === 'INTERVIEW_SCHEDULED') {
      return `${header}\n[موعد المقابلة العلمية] تم تحديد موعد مقابلتك في: ${app.interviewDate || '—'}${
        app.interviewLocation ? ` (${app.interviewLocation})` : ''
      }.${app.reviewerNotes ? `\nملاحظات: ${app.reviewerNotes}` : ''}`;
    }
    if (app.status === 'ADMITTED') {
      return `${header}\n[إشعار القبول الرسمي] مبروك! تم اعتماد قبولك بالدراسات العليا وإصدار رقم القيد الجامعي: ${
        app.convertedRegistrationNo || '—'
      }${app.decreeRef ? ` (القرار: ${app.decreeRef})` : ''}.`;
    }
    if (app.status === 'WAITLISTED') {
      return `${header}\n[قائمة الانتظار] تم إدراج طلبك في قائمة الانتظار للمفاضلة.${
        app.reviewerNotes ? `\nملاحظات: ${app.reviewerNotes}` : ''
      }`;
    }
    if (app.status === 'REJECTED') {
      return `${header}\n[نتيجة الفرز] نعتذر لعدم استيفاء شروط القبول في هذا الفصل.${
        app.reviewerNotes ? `\nملاحظات: ${app.reviewerNotes}` : ''
      }`;
    }
    return `${header}\n[تحديث حالة الطلب] حالة طلبك الحالية: ${app.status}.${
      app.reviewerNotes ? `\nملاحظات: ${app.reviewerNotes}` : ''
    }`;
  }

  app.get('/api/v1/public/admissions/programs', (req, res) => {
    const pubCfg = getPublicAdmissionsConfig();
    const optionalActor = resolveOptionalActor(db, req.headers.authorization);
    const isStaffPreview = Boolean(
      optionalActor && optionalActor.activeRole !== RoleCode.GRADUATE_STUDENT
    );

    if (!pubCfg.enabled && !isStaffPreview) {
      res.status(403).json({
        error: 'PUBLIC_ADMISSIONS_DISABLED',
        publicAdmissionsEnabled: false,
        messageAr: pubCfg.closedNoticeAr,
        messageEn: pubCfg.closedNoticeEn,
      });
      return;
    }

    const programs = db
      .prepare(
        `SELECT p.*,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                (SELECT COUNT(*) FROM courses crs WHERE crs.department_id = d.id AND crs.is_remedial = 0) as courses_count,
                (SELECT COUNT(*) FROM courses crs WHERE crs.department_id = d.id AND crs.is_remedial = 1) as remedial_courses_count
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         ORDER BY p.degree_track ASC, p.code ASC`
      )
      .all() as Record<string, unknown>[];

    res.json({
      enabled: pubCfg.enabled,
      intakeTerm: pubCfg.intakeTermAr,
      intakeTermEn: pubCfg.intakeTermEn,
      admissionTerms: termService.getPublicAdmissionTerms(),
      programs: programs.map((p) => ({
        id: String(p.id),
        code: String(p.code),
        nameAr: String(p.name_ar),
        nameEn: String(p.name_en),
        degreeTrack: String(p.degree_track),
        requiredCredits: Number(p.required_credits),
        minCoursePassGrade: Number(p.min_course_pass_grade),
        minGraduationGpa: Number(p.min_graduation_gpa),
        minDurationMonths: Number(p.min_duration_months),
        maxDurationMonths: Number(p.max_duration_months),
        maxExtensionMonths: Number(p.max_extension_months),
        maxSuspensionTerms: Number(p.max_suspension_terms),
        maxRetakeCreditsCap: Number(p.max_retake_credits_cap),
        departmentId: String(p.department_id),
        departmentNameAr: String(p.department_name_ar),
        departmentNameEn: String(p.department_name_en),
        collegeId: String(p.college_id),
        collegeNameAr: String(p.college_name_ar),
        collegeNameEn: String(p.college_name_en),
        coursesCount: Number(p.courses_count ?? 0),
        remedialCoursesCount: Number(p.remedial_courses_count ?? 0),
      })),
    });
  });

  app.post('/api/v1/public/admissions/apply', publicApplyLimiter.middleware(), (req, res) => {
    const pubCfg = getPublicAdmissionsConfig();
    if (!pubCfg.enabled) {
      res.status(403).json({
        error: 'PUBLIC_ADMISSIONS_DISABLED',
        messageAr: pubCfg.closedNoticeAr,
        messageEn: pubCfg.closedNoticeEn,
      });
      return;
    }

    const body = req.body ?? {};
    const programId = typeof body.programId === 'string' ? body.programId.trim().slice(0, 64) : '';
    const fullNameAr = typeof body.fullNameAr === 'string' ? body.fullNameAr.trim().slice(0, 120) : '';
    const fullNameEn = typeof body.fullNameEn === 'string' ? body.fullNameEn.trim().slice(0, 120) : '';
    const nationalId = typeof body.nationalId === 'string' ? body.nationalId.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 150) : '';
    const phoneNumber = typeof body.phoneNumber === 'string' ? body.phoneNumber.trim().slice(0, 30) : '';
    const gender = body.gender === 'F' ? 'F' : 'M';
    const city =
      typeof body.city === 'string' && body.city.trim() ? body.city.trim().slice(0, 80) : '';
    const priorDegreeTitle =
      typeof body.priorDegreeTitle === 'string' ? body.priorDegreeTitle.trim().slice(0, 150) : '';
    const priorUniversity =
      typeof body.priorUniversity === 'string' ? body.priorUniversity.trim().slice(0, 150) : '';
    const priorGraduationYear = Number(body.priorGraduationYear);
    const priorGpa = Number(body.priorGpa);
    const targetTerm =
      typeof body.targetTerm === 'string' && body.targetTerm.trim()
        ? body.targetTerm.trim().slice(0, 40)
        : pubCfg.intakeTermAr || termService.getCurrentActiveTerm()?.label_ar || '';
    if (!targetTerm) {
      res.status(400).json({
        error: 'TERM_REQUIRED',
        messageAr: 'يرجى تحديد الفصل الدراسي المستهدف للقبول.',
        messageEn: 'Target admission term is required.',
      });
      return;
    }
    const studyMode = body.studyMode === 'PART_TIME' ? 'PART_TIME' : 'FULL_TIME';
    const researchInterest =
      typeof body.researchInterest === 'string'
        ? body.researchInterest.trim().slice(0, 1000)
        : '';
    const rawPasscode = typeof body.passcode === 'string' ? body.passcode.trim() : '';
    const documentsChecklist = Array.isArray(body.documentsChecklist)
      ? Array.from(
          new Set(
            body.documentsChecklist
              .slice(0, 20)
              .map((item: unknown) => String(item))
              .filter((item: string) => ALLOWED_ADMISSION_DOC_KEYS.has(item))
          )
        )
      : [];

    if (
      !programId ||
      !fullNameAr ||
      !fullNameEn ||
      !nationalId ||
      !email ||
      !phoneNumber ||
      !priorDegreeTitle ||
      !priorUniversity
    ) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr:
          'يرجى استيفاء جميع البيانات الأساسية والمؤهل العلمي السابق ووسيلة التواصل.',
        messageEn:
          'Please complete all personal identity, contact, and prior academic qualification fields.',
      });
      return;
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'صيغة البريد الإلكتروني غير صحيحة.',
        messageEn: 'Invalid email address format.',
      });
      return;
    }

    if (!/^[A-Za-z0-9-]{8,20}$/.test(nationalId)) {
      res.status(400).json({
        error: 'INVALID_NATIONAL_ID',
        messageAr: 'يرجى إدخال الرقم الوطني أو رقم الجواز بشكل صحيح (8 إلى 20 خانة).',
        messageEn: 'Please provide a valid National ID or Passport number (8–20 characters).',
      });
      return;
    }

    if (!Number.isFinite(priorGpa) || priorGpa < 50 || priorGpa > 100) {
      res.status(400).json({
        error: 'INVALID_PRIOR_GPA',
        messageAr: 'يجب أن يكون المعدل التراكمي للمؤهل السابق بين 50% و 100%.',
        messageEn: 'Prior GPA / percentage must be between 50% and 100%.',
      });
      return;
    }

    if (
      !Number.isInteger(priorGraduationYear) ||
      priorGraduationYear < 1980 ||
      priorGraduationYear > 2030
    ) {
      res.status(400).json({
        error: 'INVALID_GRAD_YEAR',
        messageAr: 'يرجى إدخال سنة تخرج صحيحة.',
        messageEn: 'Please provide a valid graduation year.',
      });
      return;
    }

    if (rawPasscode && rawPasscode.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب ألا يقل رمز الدخول المقترح عن 6 أحرف.',
        messageEn: 'Optional portal passcode must be at least 6 characters.',
      });
      return;
    }
    if (rawPasscode && rawPasscode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    try {
      termService.assertTermWindowOpen({
        termCode: targetTerm,
        windowType: 'ADMISSIONS',
        requireCataloguedTerm: true,
      });
    } catch (err) {
      handleServiceError(res, err);
      return;
    }

    const programRow = db
      .prepare('SELECT id, degree_track, name_ar, name_en FROM academic_programs WHERE id = ?')
      .get(programId) as
      | { id: string; degree_track: string; name_ar: string; name_en: string }
      | undefined;

    if (!programRow) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي المختار غير موجود.',
        messageEn: 'Selected academic program was not found.',
      });
      return;
    }

    const existingApp = db
      .prepare(
        `SELECT tracking_code FROM admission_applications
         WHERE (national_id = ? OR LOWER(email) = ?) AND program_id = ? AND status NOT IN ('REJECTED', 'WITHDRAWN')`
      )
      .get(nationalId, email, programId) as { tracking_code: string } | undefined;

    if (existingApp) {
      res.status(409).json({
        error: 'DUPLICATE_APPLICATION',
        messageAr: `يوجد طلب التحاق نشط مسجل مسبقاً لهذا البرنامج برقم متابعة (${existingApp.tracking_code}).`,
        messageEn: `An active application for this program already exists under tracking code (${existingApp.tracking_code}).`,
      });
      return;
    }

    const minStandardGpa = programRow.degree_track === 'DOCTORATE' ? 75 : 65;
    const needsRemedial = priorGpa < minStandardGpa ? 1 : 0;
    const remedialNotes = needsRemedial
      ? programRow.degree_track === 'DOCTORATE'
        ? `المعدل السابق (${priorGpa}%) أقل من 75% لبرنامج الدكتوراه — يخضع لتقييم مجلس القسم ومقررات استدراكية وفق القرار 501.`
        : `المعدل السابق (${priorGpa}%) أقل من 65% لبرنامج الماجستير — قد يتطلب قبولاً مشروطاً بمقررات استدراكية وفق المادة (14) من القرار 501.`
      : null;

    const appId = `app-${crypto.randomUUID().slice(0, 8)}`;
    const year = new Date().getFullYear();
    const yearPrefix = `APP-${year}-`;
    const passcodeHash = rawPasscode ? hashPasscode(rawPasscode) : null;

    db.transaction(() => {
      const maxSeqRow = db
        .prepare(
          `SELECT MAX(CAST(SUBSTR(tracking_code, LENGTH(?) + 1, 4) AS INTEGER)) as max_seq
           FROM admission_applications
           WHERE tracking_code LIKE ?`
        )
        .get(yearPrefix, `${yearPrefix}%`) as { max_seq: number | null };
      const seq = String((maxSeqRow?.max_seq ?? 0) + 1).padStart(4, '0');
      const randSuffix = crypto.randomBytes(2).toString('hex').toUpperCase();
      const trackingCode = `${yearPrefix}${seq}-${randSuffix}`;

      db.prepare(
        `INSERT INTO admission_applications (
          id, tracking_code, program_id, full_name_ar, full_name_en,
          national_id, email, phone_number, gender, city,
          prior_degree_title, prior_university, prior_graduation_year, prior_gpa,
          target_term, study_mode, research_interest, documents_checklist,
          applicant_passcode_hash, status, remedial_required, remedial_notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SUBMITTED', ?, ?)`
      ).run(
        appId,
        trackingCode,
        programId,
        fullNameAr,
        fullNameEn,
        nationalId,
        email,
        phoneNumber,
        gender,
        city,
        priorDegreeTitle,
        priorUniversity,
        priorGraduationYear,
        priorGpa,
        targetTerm,
        studyMode,
        researchInterest,
        JSON.stringify(documentsChecklist),
        passcodeHash,
        needsRemedial,
        remedialNotes
      );
    })();

    const created = db
      .prepare(
        `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                NULL as reviewed_by_name_ar, NULL as reviewed_by_name_en, NULL as converted_registration_no
         FROM admission_applications a
         JOIN academic_programs p ON p.id = a.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         WHERE a.id = ?`
      )
      .get(appId) as Record<string, unknown>;

    res.status(201).json({
      application: formatAdmissionApplication(created),
    });
  });

  app.post('/api/v1/public/admissions/track', publicTrackLimiter.middleware(), (req, res) => {
    const trackingCode =
      typeof req.body?.trackingCode === 'string' ? req.body.trackingCode.trim().toUpperCase().slice(0, 40) : '';
    const nationalId =
      typeof req.body?.nationalId === 'string' ? req.body.nationalId.trim().slice(0, 30) : '';

    if (!trackingCode || !nationalId) {
      res.status(400).json({
        error: 'MISSING_TRACKING_FIELDS',
        messageAr: 'يرجى إدخال رقم متابعة الطلب والرقم الوطني للتحقق.',
        messageEn: 'Please enter both your Application Tracking Code and National ID.',
      });
      return;
    }

    const row = db
      .prepare(
        `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                s.registration_no as converted_registration_no
         FROM admission_applications a
         JOIN academic_programs p ON p.id = a.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
         LEFT JOIN students s ON s.id = a.converted_student_id
         WHERE UPPER(a.tracking_code) = ? AND a.national_id = ?`
      )
      .get(trackingCode, nationalId) as Record<string, unknown> | undefined;

    if (!row) {
      res.status(404).json({
        error: 'APPLICATION_NOT_FOUND',
        messageAr: 'لم يتم العثور على طلب التحاق مطابق لرقم المتابعة والرقم الوطني المدخلين.',
        messageEn: 'No application matched the provided tracking code and National ID.',
      });
      return;
    }

    res.json({
      application: formatAdmissionApplication(row),
    });
  });

  app.patch('/api/v1/public/admissions/track/update', publicTrackLimiter.middleware(), (req, res) => {
    const trackingCode =
      typeof req.body?.trackingCode === 'string' ? req.body.trackingCode.trim().toUpperCase().slice(0, 40) : '';
    const nationalId =
      typeof req.body?.nationalId === 'string' ? req.body.nationalId.trim().slice(0, 30) : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

    if (!trackingCode || !nationalId) {
      res.status(400).json({
        error: 'MISSING_TRACKING_FIELDS',
        messageAr: 'يرجى إدخال رقم متابعة الطلب والرقم الوطني.',
        messageEn: 'Tracking code and National ID are required.',
      });
      return;
    }
    if (passcode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    const existing = db
      .prepare(
        `SELECT * FROM admission_applications WHERE UPPER(tracking_code) = ? AND national_id = ?`
      )
      .get(trackingCode, nationalId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'APPLICATION_NOT_FOUND',
        messageAr: 'لم يتم العثور على طلب مطابق للبيانات المدخلة.',
        messageEn: 'No application matched the tracking code and National ID.',
      });
      return;
    }

    if (!existing.applicant_passcode_hash) {
      res.status(403).json({
        error: 'APPLICANT_PASSCODE_REQUIRED',
        messageAr:
          'يتطلب التعديل الذاتي للطلب تعيين رمز دخول خاص عند تقديم الطلب. يرجى مراجعة مسجل الدراسات العليا.',
        messageEn:
          'Self-service edits are only permitted for applications protected by an applicant passcode set at submission.',
      });
      return;
    }

    if (!passcode || !verifyPasscode(passcode, String(existing.applicant_passcode_hash))) {
      res.status(401).json({
        error: 'PASSCODE_REQUIRED',
        messageAr: 'يرجى إدخال رمز الدخول الذي اخترته عند تقديم الطلب لتعديل البيانات.',
        messageEn: 'Please enter the valid applicant passcode set during submission to edit this dossier.',
      });
      return;
    }

    const currentStatus = String(existing.status);
    if (currentStatus !== 'SUBMITTED' && currentStatus !== 'DEPT_SCREENING') {
      res.status(423).json({
        error: 'APPLICATION_LOCKED_FOR_EDIT',
        messageAr: 'لا يمكن تعديل الطلب بعد جدولة المقابلة أو صدور القرار النهائي.',
        messageEn: 'Applications cannot be edited once an interview is scheduled or a final decision is issued.',
      });
      return;
    }

    const nextEmail =
      typeof req.body?.email === 'string' && req.body.email.trim()
        ? req.body.email.trim().toLowerCase().slice(0, 150)
        : String(existing.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'صيغة البريد الإلكتروني غير صحيحة.',
        messageEn: 'Invalid email address format.',
      });
      return;
    }

    const nextPhone =
      typeof req.body?.phoneNumber === 'string' && req.body.phoneNumber.trim()
        ? req.body.phoneNumber.trim().slice(0, 30)
        : String(existing.phone_number);
    const nextCity =
      typeof req.body?.city === 'string' && req.body.city.trim()
        ? req.body.city.trim().slice(0, 80)
        : String(existing.city);
    const nextResearchInterest =
      typeof req.body?.researchInterest === 'string'
        ? req.body.researchInterest.trim().slice(0, 1000)
        : String(existing.research_interest || '');
    const nextDocs = Array.isArray(req.body?.documentsChecklist)
      ? Array.from(
          new Set(
            req.body.documentsChecklist
              .slice(0, 20)
              .map((item: unknown) => String(item))
              .filter((item: string) => ALLOWED_ADMISSION_DOC_KEYS.has(item))
          )
        )
      : parseJsonDocList(existing.documents_checklist);

    db.prepare(
      `UPDATE admission_applications
       SET email = ?, phone_number = ?, city = ?, research_interest = ?, documents_checklist = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      nextEmail,
      nextPhone,
      nextCity,
      nextResearchInterest,
      JSON.stringify(nextDocs),
      String(existing.id)
    );

    const updated = db
      .prepare(
        `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                s.registration_no as converted_registration_no
         FROM admission_applications a
         JOIN academic_programs p ON p.id = a.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
         LEFT JOIN students s ON s.id = a.converted_student_id
         WHERE a.id = ?`
      )
      .get(String(existing.id)) as Record<string, unknown>;

    res.json({ application: formatAdmissionApplication(updated) });
  });

  app.post('/api/v1/public/admissions/track/withdraw', publicTrackLimiter.middleware(), (req, res) => {
    const trackingCode =
      typeof req.body?.trackingCode === 'string' ? req.body.trackingCode.trim().toUpperCase().slice(0, 40) : '';
    const nationalId =
      typeof req.body?.nationalId === 'string' ? req.body.nationalId.trim().slice(0, 30) : '';
    const passcode = typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';

    if (!trackingCode || !nationalId) {
      res.status(400).json({
        error: 'MISSING_TRACKING_FIELDS',
        messageAr: 'يرجى إدخال رقم متابعة الطلب والرقم الوطني.',
        messageEn: 'Tracking code and National ID are required.',
      });
      return;
    }
    if (passcode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }

    const existing = db
      .prepare(
        `SELECT * FROM admission_applications WHERE UPPER(tracking_code) = ? AND national_id = ?`
      )
      .get(trackingCode, nationalId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'APPLICATION_NOT_FOUND',
        messageAr: 'لم يتم العثور على طلب مطابق للبيانات المدخلة.',
        messageEn: 'No application matched the tracking code and National ID.',
      });
      return;
    }

    if (!existing.applicant_passcode_hash) {
      res.status(403).json({
        error: 'APPLICANT_PASSCODE_REQUIRED',
        messageAr:
          'يتطلب سحب الطلب إلكترونياً وجود رمز دخول محدد عند تقديم الطلب. يرجى مراجعة مسجل الدراسات العليا.',
        messageEn:
          'Self-service withdrawal is only permitted for applications protected by an applicant passcode set at submission.',
      });
      return;
    }

    if (!passcode || !verifyPasscode(passcode, String(existing.applicant_passcode_hash))) {
      res.status(401).json({
        error: 'PASSCODE_REQUIRED',
        messageAr: 'يرجى إدخال رمز الدخول الذي اخترته عند التقديم لتأكيد سحب الطلب.',
        messageEn: 'Please enter the valid applicant passcode set during submission to confirm withdrawal.',
      });
      return;
    }

    const currentStatus = String(existing.status);
    if (currentStatus === 'ADMITTED' || currentStatus === 'REJECTED' || currentStatus === 'WITHDRAWN') {
      res.status(423).json({
        error: 'CANNOT_WITHDRAW_APPLICATION',
        messageAr: 'لا يمكن سحب الطلب بعد صدور القرار النهائي أو السحب المسبق.',
        messageEn: 'Cannot withdraw an application that already has a final outcome or was withdrawn.',
      });
      return;
    }

    db.prepare(
      `UPDATE admission_applications
       SET status = 'WITHDRAWN', withdrawn_at = datetime('now'), updated_at = datetime('now')
       WHERE id = ?`
    ).run(String(existing.id));

    const updated = db
      .prepare(
        `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                s.registration_no as converted_registration_no
         FROM admission_applications a
         JOIN academic_programs p ON p.id = a.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
         LEFT JOIN students s ON s.id = a.converted_student_id
         WHERE a.id = ?`
      )
      .get(String(existing.id)) as Record<string, unknown>;

    res.json({ application: formatAdmissionApplication(updated) });
  });

  // ============================================================
  // 2. Protected Graduate Studies Endpoints (/api/v1/grad-studies/*)
  // ============================================================
  const authGuard = authenticateMiddleware(db);

  app.post('/api/v1/auth/change-passcode', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const currentPasscode =
      typeof req.body?.currentPasscode === 'string' ? req.body.currentPasscode.trim() : '';
    const newPasscode =
      typeof req.body?.newPasscode === 'string' ? req.body.newPasscode.trim() : '';

    if (!currentPasscode || !newPasscode) {
      res.status(400).json({
        error: 'MISSING_PASSCODE_FIELDS',
        messageAr: 'يرجى إدخال رمز الدخول الحالي والرمز الجديد.',
        messageEn: 'Current passcode and new passcode are required.',
      });
      return;
    }
    if (newPasscode.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب ألا يقل رمز الدخول الجديد عن 6 أحرف.',
        messageEn: 'New passcode must be at least 6 characters.',
      });
      return;
    }
    if (newPasscode.length > MAX_PASSCODE_LENGTH || currentPasscode.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول يتجاوز الحد الأقصى المسموح به (128 حرفاً).',
        messageEn: 'Passcode exceeds maximum length of 128 characters.',
      });
      return;
    }
    if (newPasscode === currentPasscode) {
      res.status(400).json({
        error: 'SAME_PASSCODE',
        messageAr: 'يجب أن يختلف رمز الدخول الجديد عن الرمز الحالي.',
        messageEn: 'New passcode must differ from the current passcode.',
      });
      return;
    }

    const authConfig = getConfiguredPasscodeHash();
    const userRow = db
      .prepare('SELECT id, password_hash, COALESCE(is_active, 1) as is_active FROM users WHERE id = ?')
      .get(actor.userId) as { id: string; password_hash: string | null; is_active: number } | undefined;

    if (!userRow || Number(userRow.is_active) === 0) {
      res.status(403).json({
        error: 'ACCOUNT_SUSPENDED',
        messageAr: 'الحساب غير نشط.',
        messageEn: 'Account is inactive.',
      });
      return;
    }

    const asciiCurrent = currentPasscode
      .replace(/[٠-٩]/g, (d: string) => String(d.charCodeAt(0) - 0x0660))
      .replace(/[۰-۹]/g, (d: string) => String(d.charCodeAt(0) - 0x06f0));
    const candidates =
      asciiCurrent !== currentPasscode ? [currentPasscode, asciiCurrent] : [currentPasscode];

    let currentValid = false;
    for (const candidate of candidates) {
      if (userRow.password_hash) {
        if (verifyPasscode(candidate, userRow.password_hash)) {
          currentValid = true;
          break;
        }
      } else if (authConfig.mode === 'env' && authConfig.hashOrRaw) {
        const a = Buffer.from(candidate);
        const b = Buffer.from(authConfig.hashOrRaw);
        if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
          currentValid = true;
          break;
        }
      } else if (authConfig.mode === 'db' && authConfig.hashOrRaw) {
        if (verifyPasscode(candidate, authConfig.hashOrRaw)) {
          currentValid = true;
          break;
        }
      }
    }

    if (!currentValid) {
      res.status(401).json({
        error: 'INVALID_CURRENT_PASSCODE',
        messageAr: 'رمز الدخول الحالي غير صحيح.',
        messageEn: 'Current passcode is incorrect.',
      });
      return;
    }

    const nextHash = hashPasscode(newPasscode);
    db.transaction(() => {
      db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(nextHash, actor.userId);
      bumpUserTokenVersion(db, actor.userId);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CHANGE_OWN_PASSCODE',
        entityType: 'User',
        entityId: actor.userId,
        oldValues: { hadPersonalPasscode: Boolean(userRow.password_hash) },
        newValues: { updatedBySelf: true },
        decreeRef: 'Self-Service-Passcode-Update',
        ipAddress: req.ip,
      });
    })();

    const refreshedActor = loadActorForUser(db, actor.userId, actor.activeRole);
    const nextToken = refreshedActor ? issueAuthToken(refreshedActor) : undefined;

    res.json({
      updated: true,
      token: nextToken,
      messageAr: 'تم تحديث رمز الدخول الشخصي وتشفيره بنجاح.',
      messageEn: 'Personal passcode updated and encrypted successfully.',
    });
  });

  app.get('/api/v1/grad-studies/me', authGuard, (req: RequestWithActor, res) => {
    res.json({ actor: req.actor });
  });

  app.post('/api/v1/auth/switch-role', roleSwitchLimiter.middleware(), authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const requestedRole = String(req.body?.roleCode ?? '').trim() as RoleCode;

    const knownRole = db.prepare('SELECT code FROM roles WHERE code = ?').get(requestedRole) as
      | { code: string }
      | undefined;
    if (!knownRole) {
      res.status(400).json({
        error: 'INVALID_ROLE_CODE',
        messageAr: 'رمز الدور الوظيفي المطلوب غير صالح.',
        messageEn: 'Invalid target role code.',
      });
      return;
    }

    const assignedRole = actor.roles.find((r) => r.roleCode === requestedRole);
    if (!assignedRole) {
      res.status(403).json({
        error: 'ROLE_NOT_ASSIGNED',
        messageAr: 'هذا الدور غير مسند إلى حسابك الجامعي.',
        messageEn: 'This role is not assigned to your account.',
      });
      return;
    }

    if (assignedRole.expiresAt && new Date(assignedRole.expiresAt).getTime() <= Date.now()) {
      res.status(403).json({
        error: 'TEMPORARY_ROLE_EXPIRED',
        messageAr: 'انتهت الصلاحية الزمنية للدور المطلوب.',
        messageEn: 'The requested role assignment has expired.',
      });
      return;
    }

    const nextActor = loadActorForUser(db, actor.userId, requestedRole);
    if (!nextActor) {
      res.status(404).json({ error: 'ACCOUNT_NOT_FOUND' });
      return;
    }

    writeAuditLog(db, {
      userId: nextActor.userId,
      roleUsed: nextActor.activeRole,
      action: 'SWITCH_ACTIVE_ROLE',
      entityType: 'users',
      entityId: nextActor.userId,
      oldValues: { activeRole: actor.activeRole },
      newValues: { activeRole: nextActor.activeRole },
      ipAddress: req.ip || 'unknown',
    });

    const token = issueAuthToken(nextActor);
    res.json({ token, actor: nextActor });
  });

  app.get('/api/v1/grad-studies/students', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rows = db
      .prepare(
        `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                p.min_graduation_gpa, p.min_course_pass_grade,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                COALESCE((
                  SELECT ROUND(
                    COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                    COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                    2
                  )
                  FROM tuition_ledger_entries tle
                  WHERE tle.student_id = s.id
                ), 0) as tuition_balance_due
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         ORDER BY s.registration_no ASC`
      )
      .all() as Record<string, unknown>[];

    const isStudentRole = getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT;
    const acadParamsForList = getAcademicParameters(db);
    const maskForStudentsList = isStudentRole && acadParamsForList.enforceFinancialHoldMasking;
    const { isInScope } = getActorAccessScopeHelper(actor);
    const filtered = rows.filter((r) =>
      isInScope({
        studentId: String(r.id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      })
    );

    const allLockedCoreRows = db
      .prepare(
        `SELECT ce.student_id, ce.course_id, c.credits, g.total_score, g.is_passed
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         JOIN courses c ON c.id = ce.course_id
         WHERE c.is_remedial = 0
           AND g.status = 'LOCKED_BY_COLLEGE'
         ORDER BY ce.student_id ASC, ce.course_id ASC, ce.attempt_number DESC, COALESCE(g.locked_at, '') DESC, ce.rowid DESC`
      )
      .all() as Array<{
      student_id: string;
      course_id: string;
      credits: number;
      total_score: number;
      is_passed: number;
    }>;
    const latestByStudentCourse = new Map<
      string,
      Map<string, { credits: number; totalScore: number; isPassed: boolean }>
    >();
    for (const lr of allLockedCoreRows) {
      let stuMap = latestByStudentCourse.get(lr.student_id);
      if (!stuMap) {
        stuMap = new Map();
        latestByStudentCourse.set(lr.student_id, stuMap);
      }
      if (!stuMap.has(lr.course_id)) {
        stuMap.set(lr.course_id, {
          credits: lr.credits,
          totalScore: lr.total_score,
          isPassed: lr.is_passed === 1,
        });
      }
    }
    const transferRows = db
      .prepare(
        `SELECT student_id, COALESCE(SUM(credited_hours), 0) as transfer_credits
         FROM credit_transfer_equivalencies
         WHERE status = 'APPROVED'
         GROUP BY student_id`
      )
      .all() as Array<{ student_id: string; transfer_credits: number }>;
    const transferByStudent = new Map(
      transferRows.map((tr) => [tr.student_id, Number(tr.transfer_credits ?? 0)])
    );

    res.json({
      students: filtered.map((r) => {
        const sid = String(r.id);
        const stuMap = latestByStudentCourse.get(sid);
        if (!stuMap || stuMap.size === 0) {
          return formatStudentRow(r, maskForStudentsList, {
            verified: true,
            lockedCoursesCount: 0,
          });
        }
        let wSum = 0;
        let attCr = 0;
        let earnedCr = transferByStudent.get(sid) ?? 0;
        for (const entry of stuMap.values()) {
          wSum += entry.totalScore * entry.credits;
          attCr += entry.credits;
          if (entry.isPassed) earnedCr += entry.credits;
        }
        const computedGpa = attCr > 0 ? Number((wSum / attCr).toFixed(2)) : 0;
        const storedGpa = Number(r.cumulative_gpa ?? 0);
        const storedEarned = Number(r.earned_credits ?? 0);
        const verified =
          Math.abs(storedGpa - computedGpa) < 0.005 && storedEarned === earnedCr;
        return formatStudentRow(r, maskForStudentsList, {
          verified,
          lockedCoursesCount: stuMap.size,
        });
      }),
    });
  });

  app.get('/api/v1/grad-studies/student-registry/saved-views', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rows = db
      .prepare(
        `SELECT id, name, college_id, department_id, state_filter, created_at
         FROM student_registry_saved_views
         WHERE user_id = ?
         ORDER BY created_at ASC`
      )
      .all(actor.userId) as Array<Record<string, unknown>>;

    res.json({
      views: rows.map((r) => ({
        id: String(r.id),
        name: String(r.name),
        collegeId: String(r.college_id ?? ''),
        departmentId: String(r.department_id ?? ''),
        stateFilter: String(r.state_filter ?? ''),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/v1/grad-studies/student-registry/saved-views', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'POST', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rawName = typeof req.body?.name === 'string' ? req.body.name : '';
    const name = rawName.replace(/[\u0000-\u001F\u007F]/g, '').trim();
    const collegeId = typeof req.body?.collegeId === 'string' ? req.body.collegeId.trim() : '';
    const departmentId =
      typeof req.body?.departmentId === 'string' ? req.body.departmentId.trim() : '';
    const stateFilter =
      typeof req.body?.stateFilter === 'string' ? req.body.stateFilter.trim() : '';

    if (name.length < 2 || name.length > 60) {
      res.status(400).json({
        error: 'INVALID_SAVED_VIEW_NAME',
        messageAr: 'يجب أن يتراوح اسم العرض المحفوظ بين حرفين و60 حرفاً.',
        messageEn: 'Saved view name must be between 2 and 60 characters.',
      });
      return;
    }

    if (!collegeId && !departmentId && !stateFilter) {
      res.status(400).json({
        error: 'EMPTY_SAVED_VIEW_FILTERS',
        messageAr: 'يرجى تحديد معيار تصفية واحد على الأقل (الكلية أو القسم أو حالة القيد).',
        messageEn: 'Select at least one filter (college, department, or state) before saving.',
      });
      return;
    }

    if (collegeId) {
      const colExists = db.prepare('SELECT id FROM colleges WHERE id = ?').get(collegeId);
      if (!colExists) {
        res.status(400).json({
          error: 'INVALID_COLLEGE_FILTER',
          messageAr: 'الكلية المحددة غير موجودة.',
          messageEn: 'Selected college filter does not exist.',
        });
        return;
      }
    }

    if (departmentId) {
      const deptRow = db
        .prepare('SELECT id, college_id FROM departments WHERE id = ?')
        .get(departmentId) as { id: string; college_id: string } | undefined;
      if (!deptRow) {
        res.status(400).json({
          error: 'INVALID_DEPARTMENT_FILTER',
          messageAr: 'القسم العلمي المحدد غير موجود.',
          messageEn: 'Selected department filter does not exist.',
        });
        return;
      }
      if (collegeId && deptRow.college_id !== collegeId) {
        res.status(400).json({
          error: 'DEPARTMENT_COLLEGE_MISMATCH',
          messageAr: 'القسم العلمي المحدد لا يتبع الكلية المختارة.',
          messageEn: 'Selected department does not belong to the chosen college.',
        });
        return;
      }
    }

    if (
      stateFilter &&
      !(Object.values(StudentLifecycleState) as string[]).includes(stateFilter)
    ) {
      res.status(400).json({
        error: 'INVALID_STATE_FILTER',
        messageAr: 'حالة القيد المحددة غير صالحة.',
        messageEn: 'Selected lifecycle state filter is invalid.',
      });
      return;
    }

    const existingForUser = db
      .prepare('SELECT id, name FROM student_registry_saved_views WHERE user_id = ?')
      .all(actor.userId) as Array<{ id: string; name: string }>;

    if (existingForUser.length >= 20) {
      res.status(400).json({
        error: 'SAVED_VIEWS_LIMIT_REACHED',
        messageAr: 'تم بلوغ الحد الأقصى للعروض المحفوظة (20 عرضاً). احذف عرضاً غير مستخدم أولاً.',
        messageEn: 'Maximum saved views limit (20) reached. Delete an existing view first.',
      });
      return;
    }

    if (existingForUser.some((v) => v.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({
        error: 'SAVED_VIEW_DUPLICATE_NAME',
        messageAr: 'يوجد عرض محفوظ بهذا الاسم مسبقاً. اختر اسماً آخر.',
        messageEn: 'A saved view with this name already exists.',
      });
      return;
    }

    const id = `sv-${crypto.randomUUID()}`;
    const createdAt = new Date().toISOString();

    db.transaction(() => {
      db.prepare(
        `INSERT INTO student_registry_saved_views (
           id, user_id, name, college_id, department_id, state_filter, created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(id, actor.userId, name, collegeId, departmentId, stateFilter, createdAt);

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_REGISTRY_SAVED_VIEW',
        entityType: 'StudentRegistrySavedView',
        entityId: id,
        newValues: { name, collegeId, departmentId, stateFilter },
        decreeRef: 'Registry-SavedViews',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({
      view: { id, name, collegeId, departmentId, stateFilter, createdAt },
    });
  });

  app.delete(
    '/api/v1/grad-studies/student-registry/saved-views/:viewId',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'DELETE', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const viewId = String(req.params.viewId ?? '').trim();
      const existing = db
        .prepare(
          'SELECT id, name, college_id, department_id, state_filter FROM student_registry_saved_views WHERE id = ? AND user_id = ?'
        )
        .get(viewId, actor.userId) as
        | {
            id: string;
            name: string;
            college_id: string;
            department_id: string;
            state_filter: string;
          }
        | undefined;

      if (!existing) {
        res.status(404).json({
          error: 'SAVED_VIEW_NOT_FOUND',
          messageAr: 'العرض المحفوظ غير موجود أو لا يخص حسابك.',
          messageEn: 'Saved view not found.',
        });
        return;
      }

      db.transaction(() => {
        db.prepare('DELETE FROM student_registry_saved_views WHERE id = ? AND user_id = ?').run(
          viewId,
          actor.userId
        );

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'DELETE_REGISTRY_SAVED_VIEW',
          entityType: 'StudentRegistrySavedView',
          entityId: viewId,
          oldValues: {
            name: existing.name,
            collegeId: existing.college_id,
            departmentId: existing.department_id,
            stateFilter: existing.state_filter,
          },
          decreeRef: 'Registry-SavedViews',
          ipAddress: req.ip,
        });
      })();

      res.json({ deleted: true, id: viewId });
    }
  );

  app.post('/api/v1/grad-studies/students', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const body = req.body ?? {};
    if (
      body.cumulativeGpa !== undefined ||
      body.cumulative_gpa !== undefined ||
      body.earnedCredits !== undefined ||
      body.earned_credits !== undefined
    ) {
      res.status(403).json({
        error: 'GPA_TAMPER_PROTECTED',
        messageAr:
          'المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، ولا يمكن التلاعب به أو تعديله يدوياً.',
        messageEn:
          'The Grade Point Average (GPA) is automatically calculated from the most recent official grades recorded for each course and is strictly protected against unauthorized manual adjustments or tampering.',
      });
      return;
    }

    const {
      programId,
      email,
      nationalId,
      fullNameAr,
      fullNameEn,
      phoneNumber,
      enrolledTerm,
      initialState,
      registrationNo: requestedRegNo,
      decreeRef,
      passcode,
    } = body;

    if (!programId || !email || !nationalId || !fullNameAr || !fullNameEn) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr: 'يرجى تعبئة البرنامج الأكاديمي والبريد والرقم الوطني والاسم بالعربية والإنجليزية.',
        messageEn: 'Program, email, national ID, and bilingual full name are required.',
      });
      return;
    }

    const programRow = db
      .prepare(
        `SELECT p.id, p.code, p.department_id, d.college_id, d.code as dept_code
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         WHERE p.id = ?`
      )
      .get(String(programId)) as
      | { id: string; code: string; department_id: string; college_id: string; dept_code: string }
      | undefined;

    if (!programRow) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي المحدد غير موجود.',
        messageEn: 'Specified academic program not found.',
      });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: programRow.department_id,
      collegeId: programRow.college_id,
    });

    const check = checkRbacAndScope(
      actor,
      'POST',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ],
      scopeTarget,
      'STUDENT_ADMIT'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const allowedInitialStates = new Set<string>([
      StudentLifecycleState.APPLICANT,
      StudentLifecycleState.ADMITTED_PROVISIONAL,
      StudentLifecycleState.ENROLLED_REMEDIAL,
    ]);
    const resolvedState =
      typeof initialState === 'string' && allowedInitialStates.has(initialState)
        ? initialState
        : StudentLifecycleState.ADMITTED_PROVISIONAL;

    const rawPass = typeof passcode === 'string' ? passcode.trim() : '';
    if (rawPass && rawPass.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب ألا يقل رمز الدخول الخاص بالطالب عن 6 أحرف.',
        messageEn: 'Student passcode must be at least 6 characters.',
      });
      return;
    }
    if (rawPass && rawPass.length > MAX_PASSCODE_LENGTH) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Student passcode exceeds maximum length of 128 characters.',
      });
      return;
    }
    const pwHash = rawPass ? hashPasscode(rawPass) : null;

    const cleanEmail = String(email).trim().toLowerCase();
    const cleanNid = String(nationalId).trim();
    const cleanPhone = typeof phoneNumber === 'string' && phoneNumber.trim() ? phoneNumber.trim() : null;
    const cleanTerm =
      typeof enrolledTerm === 'string' && enrolledTerm.trim()
        ? enrolledTerm.trim()
        : (termService.getCurrentActiveTerm()?.label_ar ?? '');
    if (!cleanTerm) {
      res.status(400).json({
        error: 'TERM_REQUIRED',
        messageAr: 'يرجى تحديد فصل القيد الدراسي أو تفعيل فصل حالي في التقويم الأكاديمي.',
        messageEn: 'Enrolled term is required (or activate a current term in the academic calendar).',
      });
      return;
    }
    const cleanDecree = typeof decreeRef === 'string' ? decreeRef.trim() : '';
    if (!cleanDecree) {
      res.status(400).json({
        error: 'MISSING_DECREE_REF',
        messageAr: 'يرجى إدخال رقم قرار القيد / القبول الإداري.',
        messageEn: 'Administrative decree reference (decreeRef) is required.',
      });
      return;
    }

    let finalRegNo = typeof requestedRegNo === 'string' && requestedRegNo.trim() ? requestedRegNo.trim().toUpperCase() : '';
    if (!finalRegNo) {
      const cntRow = db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number };
      const year = new Date().getFullYear();
      const seq = String(cntRow.cnt + 1).padStart(3, '0');
      const deptPrefix = programRow.dept_code.replace(/[^A-Z0-9]/gi, '').slice(0, 4).toUpperCase() || 'GRAD';
      finalRegNo = `${year}-${deptPrefix}-${seq}`;
    }

    const userId = `usr-stu-${crypto.randomUUID().slice(0, 8)}`;
    const studentId = `stu-${crypto.randomUUID().slice(0, 8)}`;

    try {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, password_hash, phone_number)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          userId,
          cleanEmail,
          cleanNid,
          String(fullNameAr).trim(),
          String(fullNameEn).trim(),
          'طالب دراسات عليا',
          'Graduate Student',
          pwHash,
          cleanPhone
        );

        db.prepare(
          'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)'
        ).run(`role-${crypto.randomUUID().slice(0, 8)}`, userId, RoleCode.GRADUATE_STUDENT);

        db.prepare(
          `INSERT INTO students (
            id, registration_no, user_id, program_id, current_state,
            cumulative_gpa, earned_credits, retaken_credits_used,
            academic_warnings_count, used_suspension_terms, consecutive_interrupted,
            comprehensive_exam_passed, financial_hold, enrolled_term
          ) VALUES (?, ?, ?, ?, ?, 0.00, 0, 0, 0, 0, 0, 0, 0, ?)`
        ).run(studentId, finalRegNo, userId, programRow.id, resolvedState, cleanTerm);

        db.prepare(
          `INSERT INTO student_state_transitions (
            id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          `trn-${crypto.randomUUID().slice(0, 8)}`,
          studentId,
          StudentLifecycleState.APPLICANT,
          resolvedState,
          'ADMIT_GRADUATE_STUDENT',
          cleanDecree,
          `Initial admission into ${programRow.code}`,
          actor.userId,
          actor.activeRole
        );

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'ADMIT_GRADUATE_STUDENT',
          entityType: 'Student',
          entityId: studentId,
          oldValues: null,
          newValues: {
            registrationNo: finalRegNo,
            programId: programRow.id,
            initialState: resolvedState,
            enrolledTerm: cleanTerm,
          },
          decreeRef: cleanDecree,
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({
        id: studentId,
        userId,
        registrationNo: finalRegNo,
        currentState: resolvedState,
      });
    } catch {
      res.status(409).json({
        error: 'DUPLICATE_STUDENT',
        messageAr: 'البريد الإلكتروني أو الرقم الوطني أو رقم القيد مسجل مسبقاً.',
        messageEn: 'Email, National ID, or Registration No. already exists.',
      });
    }
  });

  app.put('/api/v1/grad-studies/students/:studentId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const studentId = req.params.studentId;
    const existing = db
      .prepare(
        `SELECT s.*, u.email, u.national_id, u.full_name_ar, u.full_name_en, u.phone_number,
                p.department_id, p.code as program_code, d.college_id
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.id = ?`
      )
      .get(studentId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'STUDENT_NOT_FOUND',
        messageAr: 'ملف الطالب غير موجود.',
        messageEn: 'Student record not found.',
      });
      return;
    }

    const oldScope = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });

    const allowedRoles = [
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
      RoleCode.HEAD_OF_DEPARTMENT,
      RoleCode.GRAD_REGISTRAR,
    ];
    const check = checkRbacAndScope(actor, 'PUT', allowedRoles, oldScope, 'STUDENT_ADMIT');
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const body = req.body ?? {};
    if (
      body.cumulativeGpa !== undefined ||
      body.cumulative_gpa !== undefined ||
      body.earnedCredits !== undefined ||
      body.earned_credits !== undefined
    ) {
      res.status(403).json({
        error: 'GPA_TAMPER_PROTECTED',
        messageAr:
          'المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، ولا يمكن التلاعب به أو تعديله يدوياً.',
        messageEn:
          'The Grade Point Average (GPA) is automatically calculated from the most recent official grades recorded for each course and is strictly protected against unauthorized manual adjustments or tampering.',
      });
      return;
    }
    const nextFullNameAr =
      typeof body.fullNameAr === 'string' && body.fullNameAr.trim()
        ? body.fullNameAr.trim().slice(0, 140)
        : String(existing.full_name_ar);
    const nextFullNameEn =
      typeof body.fullNameEn === 'string' && body.fullNameEn.trim()
        ? body.fullNameEn.trim().slice(0, 140)
        : String(existing.full_name_en);
    const nextEmail =
      typeof body.email === 'string' && body.email.trim()
        ? body.email.trim().toLowerCase().slice(0, 160)
        : String(existing.email);
    const nextNationalId =
      typeof body.nationalId === 'string' && body.nationalId.trim()
        ? body.nationalId.trim().slice(0, 40)
        : String(existing.national_id);
    const nextPhone =
      body.phoneNumber === null
        ? null
        : typeof body.phoneNumber === 'string'
          ? body.phoneNumber.trim().slice(0, 32) || null
          : existing.phone_number
            ? String(existing.phone_number)
            : null;
    const nextRegNo =
      typeof body.registrationNo === 'string' && body.registrationNo.trim()
        ? body.registrationNo.trim().toUpperCase().slice(0, 40)
        : String(existing.registration_no);
    const nextEnrolledTerm =
      typeof body.enrolledTerm === 'string' && body.enrolledTerm.trim()
        ? body.enrolledTerm.trim().slice(0, 120)
        : String(existing.enrolled_term);
    const nextProgramId =
      typeof body.programId === 'string' && body.programId.trim()
        ? body.programId.trim()
        : String(existing.program_id);
    const cleanDecree =
      typeof body.decreeRef === 'string' && body.decreeRef.trim()
        ? body.decreeRef.trim().slice(0, 120)
        : 'Admin-Profile-Update';

    if (!nextFullNameAr || !nextFullNameEn || !nextEmail || !nextNationalId || !nextRegNo) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr: 'يرجى استيفاء الاسم الثنائي اللغة والبريد الإلكتروني والرقم الوطني ورقم القيد.',
        messageEn: 'Bilingual name, email, national ID, and registration number are required.',
      });
      return;
    }

    const targetProgram = db
      .prepare(
        `SELECT p.id, p.code, p.department_id, d.college_id
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         WHERE p.id = ?`
      )
      .get(nextProgramId) as
      | { id: string; code: string; department_id: string; college_id: string }
      | undefined;

    if (!targetProgram) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي المستهدف غير موجود.',
        messageEn: 'Target academic program not found.',
      });
      return;
    }

    if (nextProgramId !== String(existing.program_id)) {
      const targetScope = resolveEffectiveScopeTarget(actor, {
        departmentId: targetProgram.department_id,
        collegeId: targetProgram.college_id,
      });
      const targetCheck = checkRbacAndScope(
        actor,
        'PUT',
        allowedRoles,
        targetScope,
        'STUDENT_ADMIT'
      );
      if (!targetCheck.allowed) {
        res.status(targetCheck.status).json(targetCheck);
        return;
      }
    }

    try {
      db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET full_name_ar = ?, full_name_en = ?, email = ?, national_id = ?, phone_number = ?
           WHERE id = ?`
        ).run(
          nextFullNameAr,
          nextFullNameEn,
          nextEmail,
          nextNationalId,
          nextPhone,
          String(existing.user_id)
        );

        db.prepare(
          `UPDATE students
           SET registration_no = ?, program_id = ?, enrolled_term = ?
           WHERE id = ?`
        ).run(nextRegNo, nextProgramId, nextEnrolledTerm, studentId);

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action:
            nextProgramId !== String(existing.program_id)
              ? 'TRANSFER_STUDENT_PROGRAM'
              : 'UPDATE_STUDENT_PROFILE',
          entityType: 'Student',
          entityId: studentId,
          oldValues: {
            registrationNo: String(existing.registration_no),
            programId: String(existing.program_id),
            fullNameAr: String(existing.full_name_ar),
            fullNameEn: String(existing.full_name_en),
            email: String(existing.email),
            nationalId: String(existing.national_id),
            enrolledTerm: String(existing.enrolled_term),
          },
          newValues: {
            registrationNo: nextRegNo,
            programId: nextProgramId,
            fullNameAr: nextFullNameAr,
            fullNameEn: nextFullNameEn,
            email: nextEmail,
            nationalId: nextNationalId,
            phoneNumber: nextPhone,
            enrolledTerm: nextEnrolledTerm,
          },
          decreeRef: cleanDecree,
          ipAddress: req.ip,
        });
      })();

      const refreshed = db
        .prepare(
          `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                  p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                  p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                  p.min_graduation_gpa, p.min_course_pass_grade,
                  d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                  c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                  COALESCE((
                    SELECT ROUND(
                      COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                      COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                      2
                    )
                    FROM tuition_ledger_entries tle
                    WHERE tle.student_id = s.id
                  ), 0) as tuition_balance_due
           FROM students s
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           WHERE s.id = ?`
        )
        .get(studentId) as Record<string, unknown>;

      res.json({
        student: formatStudentRow(refreshed, false),
        transferredProgram: nextProgramId !== String(existing.program_id),
      });
    } catch {
      res.status(409).json({
        error: 'DUPLICATE_STUDENT',
        messageAr: 'البريد الإلكتروني أو الرقم الوطني أو رقم القيد مسجل لطالب آخر.',
        messageEn: 'Email, National ID, or Registration No. already belongs to another account.',
      });
    }
  });

  app.get(
    '/api/v1/grad-studies/admissions/public-settings',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', [
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      res.json({ config: getPublicAdmissionsConfig() });
    }
  );

  app.put(
    '/api/v1/grad-studies/admissions/public-settings',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'PUT',
        [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
        undefined,
        'PUBLIC_ADMISSIONS_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'PUBLIC_ADMISSIONS_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const body = req.body ?? {};
      if (body.enabled !== undefined && typeof body.enabled !== 'boolean') {
        res.status(400).json({
          error: 'INVALID_ENABLED_FLAG',
          messageAr: 'قيمة حالة التفعيل غير صالحة.',
          messageEn: 'The enabled flag must be a boolean value.',
        });
        return;
      }

      const previous = getPublicAdmissionsConfig();
      const nowIso = new Date().toISOString();
      const nextConfig: PublicAdmissionsConfig = {
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : previous.enabled,
        intakeTermAr: sanitizeBrandField(body.intakeTermAr, previous.intakeTermAr, 80),
        intakeTermEn: sanitizeBrandField(body.intakeTermEn, previous.intakeTermEn, 80),
        closedNoticeAr: sanitizeBrandField(body.closedNoticeAr, previous.closedNoticeAr, 400),
        closedNoticeEn: sanitizeBrandField(body.closedNoticeEn, previous.closedNoticeEn, 400),
        updatedByUserId: actor.userId,
        updatedByNameAr: actor.fullNameAr,
        updatedByNameEn: actor.fullNameEn,
        updatedByRole: actor.activeRole,
        updatedAt: nowIso,
      };

      db.transaction(() => {
        db.prepare(
          `INSERT INTO system_config (key, value, updated_at)
           VALUES ('public_admissions_config', ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        ).run(JSON.stringify(nextConfig));

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action:
            nextConfig.enabled !== previous.enabled
              ? nextConfig.enabled
                ? 'ENABLE_PUBLIC_ADMISSIONS'
                : 'DISABLE_PUBLIC_ADMISSIONS'
              : 'UPDATE_PUBLIC_ADMISSIONS_CONFIG',
          entityType: 'SystemConfig',
          entityId: 'public_admissions_config',
          oldValues: {
            enabled: previous.enabled,
            intakeTermAr: previous.intakeTermAr,
            intakeTermEn: previous.intakeTermEn,
          },
          newValues: {
            enabled: nextConfig.enabled,
            intakeTermAr: nextConfig.intakeTermAr,
            intakeTermEn: nextConfig.intakeTermEn,
          },
          decreeRef:
            typeof body.decreeRef === 'string' && body.decreeRef.trim()
              ? body.decreeRef.trim().slice(0, 80)
              : 'ADMISSIONS-PORTAL-POLICY',
          ipAddress: req.ip,
        });
      })();

      res.json({ config: nextConfig });
    }
  );

  app.get(
    '/api/v1/grad-studies/admissions/applications',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', [
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const rows = db
        .prepare(
          `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                  d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                  c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                  u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                  s.registration_no as converted_registration_no
           FROM admission_applications a
           JOIN academic_programs p ON p.id = a.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
           LEFT JOIN students s ON s.id = a.converted_student_id
           ORDER BY a.created_at DESC`
        )
        .all() as Record<string, unknown>[];

      const { isInScope } = getActorAccessScopeHelper(actor);
      const filtered = rows.filter((r) =>
        isInScope({
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
        })
      );

      res.json({
        applications: filtered.map((r) => formatAdmissionApplication(r)),
      });
    }
  );

  app.patch(
    '/api/v1/grad-studies/admissions/applications/:appId/review',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const appId = req.params.appId;

      const existing = db
        .prepare(
          `SELECT a.*, p.department_id, d.college_id
           FROM admission_applications a
           JOIN academic_programs p ON p.id = a.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE a.id = ?`
        )
        .get(appId) as Record<string, unknown> | undefined;

      if (!existing) {
        res.status(404).json({ error: 'APPLICATION_NOT_FOUND' });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: String(existing.department_id),
        collegeId: String(existing.college_id),
      });

      const check = checkRbacAndScope(
        actor,
        'PATCH',
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeTarget,
        'STUDENT_ADMIT'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      if (String(existing.status) === 'ADMITTED') {
        res.status(423).json({
          error: 'APPLICATION_ALREADY_ENROLLED',
          messageAr: 'تم قبول وتسكين هذا الطلب مسبقاً في سجل الطلبة ولا يمكن تعديل حالته.',
          messageEn: 'This application has already been enrolled as a student record.',
        });
        return;
      }

      const allowedStatuses = new Set([
        'SUBMITTED',
        'DEPT_SCREENING',
        'INTERVIEW_SCHEDULED',
        'WAITLISTED',
        'REJECTED',
      ]);
      const nextStatus =
        typeof req.body?.status === 'string' && allowedStatuses.has(req.body.status)
          ? req.body.status
          : String(existing.status);
      const remedialRequired =
        req.body?.remedialRequired !== undefined
          ? Boolean(req.body.remedialRequired)
            ? 1
            : 0
          : Number(existing.remedial_required);
      const remedialNotes =
        req.body?.remedialNotes !== undefined
          ? typeof req.body.remedialNotes === 'string' && req.body.remedialNotes.trim()
            ? req.body.remedialNotes.trim().slice(0, 500)
            : null
          : existing.remedial_notes
            ? String(existing.remedial_notes)
            : null;
      const interviewDate =
        req.body?.interviewDate !== undefined
          ? typeof req.body.interviewDate === 'string' && req.body.interviewDate.trim()
            ? req.body.interviewDate.trim().slice(0, 80)
            : null
          : existing.interview_date
            ? String(existing.interview_date)
            : null;
      const interviewLocation =
        req.body?.interviewLocation !== undefined
          ? typeof req.body.interviewLocation === 'string' && req.body.interviewLocation.trim()
            ? req.body.interviewLocation.trim().slice(0, 200)
            : null
          : existing.interview_location
            ? String(existing.interview_location)
            : null;
      const reviewerNotes =
        req.body?.reviewerNotes !== undefined
          ? typeof req.body.reviewerNotes === 'string' && req.body.reviewerNotes.trim()
            ? req.body.reviewerNotes.trim().slice(0, 800)
            : null
          : existing.reviewer_notes
            ? String(existing.reviewer_notes)
            : null;
      const decreeRef =
        typeof req.body?.decreeRef === 'string' && req.body.decreeRef.trim()
          ? req.body.decreeRef.trim().slice(0, 80)
          : existing.decree_ref
            ? String(existing.decree_ref)
            : null;
      const verifiedDocuments = Array.isArray(req.body?.verifiedDocuments)
        ? req.body.verifiedDocuments
            .map((item: unknown) => String(item))
            .filter((item: string) => ALLOWED_ADMISSION_DOC_KEYS.has(item))
        : parseJsonDocList(existing.verified_documents);

      db.transaction(() => {
        db.prepare(
          `UPDATE admission_applications
           SET status = ?, remedial_required = ?, remedial_notes = ?,
               interview_date = ?, interview_location = ?, reviewer_notes = ?,
               decree_ref = ?, verified_documents = ?, reviewed_by_user_id = ?,
               reviewed_at = datetime('now'), updated_at = datetime('now')
           WHERE id = ?`
        ).run(
          nextStatus,
          remedialRequired,
          remedialNotes,
          interviewDate,
          interviewLocation,
          reviewerNotes,
          decreeRef,
          JSON.stringify(verifiedDocuments),
          actor.userId,
          appId
        );

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'REVIEW_ADMISSION_APPLICATION',
          entityType: 'AdmissionApplication',
          entityId: appId,
          oldValues: {
            status: existing.status,
            remedialRequired: Boolean(existing.remedial_required),
            verifiedDocuments: parseJsonDocList(existing.verified_documents),
          },
          newValues: {
            status: nextStatus,
            remedialRequired: Boolean(remedialRequired),
            interviewDate,
            verifiedDocuments,
          },
          decreeRef: decreeRef || undefined,
          ipAddress: req.ip,
        });
      })();

      const updated = db
        .prepare(
          `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                  d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                  c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                  u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                  s.registration_no as converted_registration_no
           FROM admission_applications a
           JOIN academic_programs p ON p.id = a.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
           LEFT JOIN students s ON s.id = a.converted_student_id
           WHERE a.id = ?`
        )
        .get(appId) as Record<string, unknown>;

      const formatted = formatAdmissionApplication(updated);
      const notificationPreview = buildApplicantStatusNotice(formatted);
      const whatsappShareUrl = buildFreeWhatsAppShareUrl(formatted.phoneNumber, notificationPreview);

      res.json({
        application: formatted,
        notificationPreview,
        whatsappShareUrl,
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/admissions/applications/:appId/enroll',
    authGuard,
    async (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const appId = req.params.appId;

      const appRow = db
        .prepare(
          `SELECT a.*, p.code as prog_code, p.department_id, d.college_id, d.code as dept_code
           FROM admission_applications a
           JOIN academic_programs p ON p.id = a.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE a.id = ?`
        )
        .get(appId) as Record<string, unknown> | undefined;

      if (!appRow) {
        res.status(404).json({ error: 'APPLICATION_NOT_FOUND' });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: String(appRow.department_id),
        collegeId: String(appRow.college_id),
      });

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeTarget,
        'STUDENT_ADMIT'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      if (String(appRow.status) === 'ADMITTED' || appRow.converted_student_id) {
        res.status(409).json({
          error: 'ALREADY_ENROLLED',
          messageAr: 'تم قبول وتسكين هذا المتقدم كطالب دراسات عليا مسبقاً.',
          messageEn: 'This applicant has already been admitted and enrolled.',
        });
        return;
      }

      const requestedState = req.body?.initialState;
      const resolvedState =
        requestedState === StudentLifecycleState.ENROLLED_REMEDIAL
          ? StudentLifecycleState.ENROLLED_REMEDIAL
          : Number(appRow.remedial_required) === 1 &&
              requestedState !== StudentLifecycleState.ADMITTED_PROVISIONAL
            ? StudentLifecycleState.ENROLLED_REMEDIAL
            : StudentLifecycleState.ADMITTED_PROVISIONAL;

      const rawOverridePass =
        typeof req.body?.passcode === 'string' ? req.body.passcode.trim() : '';
      if (rawOverridePass && rawOverridePass.length < 6) {
        res.status(400).json({
          error: 'WEAK_PASSCODE',
          messageAr: 'يجب ألا يقل رمز الدخول عن 6 أحرف.',
          messageEn: 'Passcode must be at least 6 characters.',
        });
        return;
      }
      if (rawOverridePass && rawOverridePass.length > MAX_PASSCODE_LENGTH) {
        res.status(400).json({
          error: 'PASSWORD_TOO_LONG',
          messageAr: 'رمز الدخول طويل جداً (الحد الأقصى 128 حرفاً).',
          messageEn: 'Passcode exceeds maximum length of 128 characters.',
        });
        return;
      }

      const pwHash = rawOverridePass
        ? hashPasscode(rawOverridePass)
        : appRow.applicant_passcode_hash
          ? String(appRow.applicant_passcode_hash)
          : null;

      const cleanDecree =
        typeof req.body?.decreeRef === 'string' && req.body.decreeRef.trim()
          ? req.body.decreeRef.trim().slice(0, 80)
          : appRow.decree_ref
            ? String(appRow.decree_ref).trim().slice(0, 80)
            : '';
      if (!cleanDecree) {
        res.status(400).json({
          error: 'MISSING_DECREE_REF',
          messageAr: 'يرجى إدخال رقم قرار القبول لاعتماد قيد الطالب.',
          messageEn: 'Administrative decree reference (decreeRef) is required to enroll applicant.',
        });
        return;
      }

      const reviewerNotes =
        typeof req.body?.reviewerNotes === 'string' && req.body.reviewerNotes.trim()
          ? req.body.reviewerNotes.trim().slice(0, 800)
          : appRow.reviewer_notes
            ? String(appRow.reviewer_notes)
            : 'تم اعتماد القبول وإصدار رقم القيد الجامعي وفق اللائحة 501.';

      let finalRegNo =
        typeof req.body?.registrationNo === 'string' && req.body.registrationNo.trim()
          ? req.body.registrationNo.trim().toUpperCase()
          : '';
      if (!finalRegNo) {
        const cntRow = db.prepare('SELECT COUNT(*) as cnt FROM students').get() as { cnt: number };
        const year = new Date().getFullYear();
        const seq = String(cntRow.cnt + 1).padStart(3, '0');
        const deptPrefix =
          String(appRow.dept_code)
            .replace(/[^A-Z0-9]/gi, '')
            .slice(0, 4)
            .toUpperCase() || 'GRAD';
        finalRegNo = `${year}-${deptPrefix}-${seq}`;
      }

      const userId = `usr-stu-${crypto.randomUUID().slice(0, 8)}`;
      const studentId = `stu-${crypto.randomUUID().slice(0, 8)}`;

      try {
        db.transaction(() => {
          db.prepare(
            `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, password_hash, phone_number)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            userId,
            String(appRow.email).toLowerCase(),
            String(appRow.national_id),
            String(appRow.full_name_ar),
            String(appRow.full_name_en),
            'طالب دراسات عليا',
            'Graduate Student',
            pwHash,
            String(appRow.phone_number)
          );

          db.prepare(
            'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, NULL)'
          ).run(`role-${crypto.randomUUID().slice(0, 8)}`, userId, RoleCode.GRADUATE_STUDENT);

          db.prepare(
            `INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'DEPARTMENT', ?)`
          ).run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, String(appRow.department_id));

          db.prepare(
            `INSERT INTO students (
              id, registration_no, user_id, program_id, current_state,
              cumulative_gpa, earned_credits, retaken_credits_used,
              academic_warnings_count, used_suspension_terms, consecutive_interrupted,
              comprehensive_exam_passed, financial_hold, enrolled_term
            ) VALUES (?, ?, ?, ?, ?, 0.00, 0, 0, 0, 0, 0, 0, 0, ?)`
          ).run(
            studentId,
            finalRegNo,
            userId,
            String(appRow.program_id),
            resolvedState,
            String(appRow.target_term)
          );

          db.prepare(
            `INSERT OR IGNORE INTO student_notification_preferences (student_id, email_enabled, in_app_enabled, updated_at)
             VALUES (?, 1, 1, datetime('now'))`
          ).run(studentId);

          db.prepare(
            `INSERT INTO student_state_transitions (
              id, student_id, from_state, to_state, event_name, decree_ref, notes, actor_user_id, actor_role
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            `trn-${crypto.randomUUID().slice(0, 8)}`,
            studentId,
            StudentLifecycleState.APPLICANT,
            resolvedState,
            'ADMIT_FROM_PORTAL_APPLICATION',
            cleanDecree,
            `Enrolled from portal application ${String(appRow.tracking_code)}`,
            actor.userId,
            actor.activeRole
          );

          db.prepare(
            `UPDATE admission_applications
             SET status = 'ADMITTED',
                 decree_ref = ?,
                 reviewer_notes = ?,
                 reviewed_by_user_id = ?,
                 reviewed_at = datetime('now'),
                 converted_student_id = ?,
                 updated_at = datetime('now')
             WHERE id = ?`
          ).run(cleanDecree, reviewerNotes, actor.userId, studentId, appId);

          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'ADMIT_PORTAL_APPLICANT',
            entityType: 'AdmissionApplication',
            entityId: appId,
            oldValues: { status: appRow.status, trackingCode: appRow.tracking_code },
            newValues: {
              status: 'ADMITTED',
              studentId,
              registrationNo: finalRegNo,
              initialState: resolvedState,
            },
            decreeRef: cleanDecree,
            ipAddress: req.ip,
          });
        })();

        const updated = db
          .prepare(
            `SELECT a.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                    d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                    c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                    u_rev.full_name_ar as reviewed_by_name_ar, u_rev.full_name_en as reviewed_by_name_en,
                    s.registration_no as converted_registration_no
             FROM admission_applications a
             JOIN academic_programs p ON p.id = a.program_id
             JOIN departments d ON d.id = p.department_id
             JOIN colleges c ON c.id = d.college_id
             LEFT JOIN users u_rev ON u_rev.id = a.reviewed_by_user_id
             LEFT JOIN students s ON s.id = a.converted_student_id
             WHERE a.id = ?`
          )
          .get(appId) as Record<string, unknown>;

        const starterPlanRows = db
          .prepare(
            `SELECT psp.course_id, c.code, c.title_ar, c.title_en, c.credits,
                    psp.requirement_type, psp.recommended_semester
             FROM program_study_plan_courses psp
             JOIN courses c ON c.id = psp.course_id
             WHERE psp.program_id = ?
             ORDER BY psp.recommended_semester ASC, psp.is_mandatory DESC, c.code ASC
             LIMIT 12`
          )
          .all(String(appRow.program_id)) as Array<Record<string, unknown>>;

        const formattedApp = formatAdmissionApplication(updated);
        const welcomeNotice = buildApplicantStatusNotice(formattedApp);
        let whatsappShareUrl = buildFreeWhatsAppShareUrl(formattedApp.phoneNumber, welcomeNotice);

        try {
          const notifResult = await notificationService.notifyCriticalLifecycleEvent({
            studentId,
            eventType: 'CUSTOM_LIFECYCLE_ALERT',
            overridePhoneNumber: formattedApp.phoneNumber,
            customMessage: welcomeNotice,
            decreeRef: cleanDecree,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          });
          whatsappShareUrl = notifResult.whatsappShareUrl;
        } catch {
          // Non-blocking portal welcome inbox dispatch
        }

        publishWorkflowEvent({
          eventType: 'APPLICATION_ENROLLED',
          departmentId: String(appRow.department_id),
          collegeId: String(appRow.college_id),
          studentId,
          meta: { registrationNo: finalRegNo },
        });

        res.status(201).json({
          studentId,
          registrationNo: finalRegNo,
          application: formattedApp,
          notificationPreview: welcomeNotice,
          whatsappShareUrl,
          onboardingSummary: {
            notificationsInitialized: true,
            starterPlanCoursesCount: starterPlanRows.length,
            starterCourses: starterPlanRows.map((c) => ({
              courseId: String(c.course_id),
              code: String(c.code),
              titleAr: String(c.title_ar),
              titleEn: String(c.title_en),
              credits: Number(c.credits),
              requirementType: String(c.requirement_type),
              recommendedSemester: Number(c.recommended_semester),
            })),
          },
        });
      } catch (err: unknown) {
        const sqliteCode =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: unknown }).code ?? '')
            : '';
        if (sqliteCode.startsWith('SQLITE_CONSTRAINT')) {
          res.status(409).json({
            error: 'DUPLICATE_STUDENT',
            messageAr: 'البريد الإلكتروني أو الرقم الوطني أو رقم القيد مسجل مسبقاً في سجل الطلبة.',
            messageEn: 'Email, National ID, or Registration No. already exists in the student registry.',
          });
          return;
        }
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/gpa-integrity',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const studentId = req.params.studentId;

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب فحص سجل المعدل العام لطالب آخر.',
          messageEn: 'Students can only inspect their own GPA integrity record.',
        });
        return;
      }

      const studentRow = db
        .prepare(
          `SELECT s.id, s.registration_no, s.cumulative_gpa, s.earned_credits,
                  d.id as department_id, c.id as college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           WHERE s.id = ?`
        )
        .get(studentId) as
        | {
            id: string;
            registration_no: string;
            cumulative_gpa: number;
            earned_credits: number;
            department_id: string;
            college_id: string;
          }
        | undefined;

      if (!studentRow) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      if (
        !isInScope({
          studentId: studentRow.id,
          departmentId: studentRow.department_id,
          collegeId: studentRow.college_id,
        })
      ) {
        res.status(403).json({
          error: 'SCOPE_ISOLATION_VIOLATION',
          messageAr: 'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
          messageEn: 'Hierarchical scope isolation: student is outside your assigned scope.',
        });
        return;
      }

      const lockedCoreRows = db
        .prepare(
          `SELECT ce.course_id, ce.attempt_number, c.credits, g.total_score, g.is_passed
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           JOIN courses c ON c.id = ce.course_id
           WHERE ce.student_id = ?
             AND c.is_remedial = 0
             AND g.status = 'LOCKED_BY_COLLEGE'
           ORDER BY ce.course_id ASC, ce.attempt_number DESC, COALESCE(g.locked_at, '') DESC, ce.rowid DESC`
        )
        .all(studentId) as {
        course_id: string;
        attempt_number: number;
        credits: number;
        total_score: number;
        is_passed: number;
      }[];

      const latestByCourse = new Map<
        string,
        { credits: number; totalScore: number; isPassed: boolean }
      >();
      for (const row of lockedCoreRows) {
        if (!latestByCourse.has(row.course_id)) {
          latestByCourse.set(row.course_id, {
            credits: row.credits,
            totalScore: row.total_score,
            isPassed: row.is_passed === 1,
          });
        }
      }

      let weightedSum = 0;
      let totalAttemptedCredits = 0;
      let computedEarnedCredits = 0;
      for (const entry of latestByCourse.values()) {
        weightedSum += entry.totalScore * entry.credits;
        totalAttemptedCredits += entry.credits;
        if (entry.isPassed) {
          computedEarnedCredits += entry.credits;
        }
      }
      const transferRow = db
        .prepare(
          `SELECT COALESCE(SUM(credited_hours), 0) as transfer_credits
           FROM credit_transfer_equivalencies
           WHERE student_id = ? AND status = 'APPROVED'`
        )
        .get(studentId) as { transfer_credits: number } | undefined;
      computedEarnedCredits += Number(transferRow?.transfer_credits ?? 0);

      const computedGpa =
        totalAttemptedCredits > 0 ? Number((weightedSum / totalAttemptedCredits).toFixed(2)) : 0;
      const storedGpa = Number(studentRow.cumulative_gpa ?? 0);
      const storedEarnedCredits = Number(studentRow.earned_credits ?? 0);
      const hasLockedCourses = latestByCourse.size > 0;
      const verified =
        !hasLockedCourses ||
        (Math.abs(storedGpa - computedGpa) < 0.005 &&
          storedEarnedCredits === computedEarnedCredits);

      res.json({
        studentId: studentRow.id,
        registrationNo: studentRow.registration_no,
        storedGpa,
        computedGpa,
        storedEarnedCredits,
        computedEarnedCredits,
        lockedCoursesCount: latestByCourse.size,
        verified,
        policyMessageAr:
          'المعدل العام يتم احتسابه تلقائياً من واقع سجل الدرجات المعتمدة لآخر محاولات الطالب في المواد الدراسية، ولا يمكن التلاعب به أو تعديله يدوياً.',
        policyMessageEn:
          'The Grade Point Average (GPA) is automatically calculated from the most recent official grades recorded for each course and is strictly protected against unauthorized manual adjustments or tampering.',
      });
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/transcript-summary',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const studentId = req.params.studentId;

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب الاطلاع على كشف درجات طالب آخر.',
          messageEn: 'Students can only access their own transcript summary.',
        });
        return;
      }

      const studentRow = db
        .prepare(
          `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                  p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                  p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                  p.min_graduation_gpa, p.min_course_pass_grade,
                  d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                  c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                  COALESCE((
                    SELECT ROUND(
                      COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                      COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                      2
                    )
                    FROM tuition_ledger_entries tle
                    WHERE tle.student_id = s.id
                  ), 0) as tuition_balance_due
           FROM students s
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           JOIN colleges c ON c.id = d.college_id
           WHERE s.id = ?`
        )
        .get(studentId) as Record<string, unknown> | undefined;

      if (!studentRow) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      if (
        !isInScope({
          studentId: String(studentRow.id),
          departmentId: String(studentRow.department_id),
          collegeId: String(studentRow.college_id),
        })
      ) {
        res.status(403).json({
          error: 'SCOPE_ISOLATION_VIOLATION',
          messageAr: 'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
          messageEn: 'Hierarchical scope isolation: student is outside your assigned scope.',
        });
        return;
      }

      const academicParams = getAcademicParameters(db);
      const isStudentRole = getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT;
      const mask =
        isStudentRole &&
        academicParams.enforceFinancialHoldMasking &&
        Number(studentRow.financial_hold) === 1;

      const gradeRows = db
        .prepare(
          `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                  s.registration_no as student_reg_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                  c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                  ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                  c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                  ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                  g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                  g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
           FROM course_enrollments ce
           JOIN grades g ON g.enrollment_id = ce.id
           JOIN courses c ON c.id = ce.course_id
           JOIN departments d ON d.id = c.department_id
           JOIN students s ON s.id = ce.student_id
           JOIN users u ON u.id = s.user_id
           WHERE ce.student_id = ?
           ORDER BY c.is_remedial ASC, ce.term_code ASC, ce.attempt_number ASC`
        )
        .all(studentId) as Record<string, unknown>[];

      const academicLoad = rulesService.calculateStudentAcademicLoad(studentId);
      const transferWorkspace = transferEquivService.getWorkspace({
        actorRole: getEffectiveRoleCode(actor),
        linkedStudentId: actor.linkedStudentId,
        isInScope,
        studentId,
      });
      const transferQuota = transferEquivService.getStudentTransferQuota(studentId);

      res.json({
        student: formatStudentRow(studentRow, isStudentRole && academicParams.enforceFinancialHoldMasking),
        academicLoad,
        transferEquivalencies: transferWorkspace.equivalencies,
        transferQuota,
        enrollments: gradeRows.map((g) => {
          const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
          const isRemedial = Number(g.is_remedial) === 1;
          const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
          const totalScore = mask ? ('MASKED_FINANCIAL_HOLD' as const) : Number(g.total_score);
          const status = String(g.status);
          return {
            gradeId: String(g.grade_id),
            enrollmentId: String(g.enrollment_id),
            studentId: String(g.student_id),
            studentRegNo: String(g.student_reg_no),
            studentNameAr: String(g.student_name_ar),
            studentNameEn: String(g.student_name_en),
            departmentId: String(g.department_id),
            departmentNameAr: String(g.department_name_ar),
            departmentNameEn: String(g.department_name_en),
            collegeId: String(g.college_id),
            courseId: String(g.course_id),
            courseCode: String(g.course_code),
            courseTitleAr: String(g.course_title_ar),
            courseTitleEn: String(g.course_title_en),
            credits: Number(g.credits),
            isRemedial,
            termCode: String(g.term_code),
            attemptNumber: Number(g.attempt_number),
            isRetakeForImprovement: Number(g.is_retake_for_improvement) === 1,
            absencePercentage: Number(g.absence_percentage),
            hasApprovedExcuse: Number(g.has_approved_excuse) === 1,
            isBarredFromExam,
            midtermScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.midterm_score),
            researchActivity: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.research_activity),
            finalExamScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.final_exam_score),
            totalScore,
            gradeLabelAr: mask ? 'محجوب لوجود حجز مالي' : String(g.grade_label_ar),
            gradeLabelEn: mask ? 'MASKED_FINANCIAL_HOLD' : String(g.grade_label_en),
            letterGrade: computeLetterGrade({
              totalScore,
              isPassed,
              isRemedial,
              isBarredFromExam,
              status,
              thresholds: academicParams,
            }).code,
            isPassed,
            status,
            lockedAt: g.locked_at ? String(g.locked_at) : null,
            decreeRef: g.decree_ref ? String(g.decree_ref) : null,
          };
        }),
      });
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/academic-load',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const studentId = String(req.params.studentId ?? '').trim();

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب الاطلاع على العبء الأكاديمي لطالب آخر.',
          messageEn: 'Students can only inspect their own academic credit load.',
        });
        return;
      }

      const studentCtx = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

      if (!studentCtx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      if (
        !isInScope({
          studentId: studentCtx.id,
          departmentId: studentCtx.department_id,
          collegeId: studentCtx.college_id,
        })
      ) {
        res.status(403).json({
          error: 'SCOPE_ISOLATION_VIOLATION',
          messageAr: 'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
          messageEn: 'Hierarchical scope isolation: student is outside your assigned scope.',
        });
        return;
      }

      const termCode =
        typeof req.query.termCode === 'string' && req.query.termCode.trim()
          ? req.query.termCode.trim()
          : undefined;
      res.json(rulesService.calculateStudentAcademicLoad(studentId, termCode));
    }
  );

  app.get('/api/v1/grad-studies/catalog-lookups', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const departments = db
      .prepare(
        `SELECT d.id, d.code, d.name_ar, d.name_en, d.college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         ORDER BY d.code ASC`
      )
      .all() as Record<string, unknown>[];

    const programs = db
      .prepare(
        `SELECT p.id, p.code, p.name_ar, p.name_en, p.degree_track, p.required_credits,
                p.min_course_pass_grade, p.min_graduation_gpa,
                p.min_duration_months, p.max_duration_months, p.max_extension_months,
                p.max_suspension_terms, p.max_retake_credits_cap,
                p.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id, c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         ORDER BY p.code ASC`
      )
      .all() as Record<string, unknown>[];

    const acadParams = getAcademicParameters(db);
    const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
    const instructors = db
      .prepare(
        `SELECT u.id, u.full_name_ar, u.full_name_en, u.academic_rank_ar, u.academic_rank_en,
                GROUP_CONCAT(DISTINCT ur.role_code) as role_codes,
                (SELECT COUNT(*) FROM courses c WHERE c.instructor_user_id = u.id) as taught_courses_count,
                (SELECT COUNT(*) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_duties_count,
                (SELECT COALESCE(SUM(fad.course_equivalent_load), 0) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_course_equiv_load,
                (SELECT COALESCE(SUM(fad.weekly_hours), 0) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_weekly_hours,
                (SELECT COUNT(DISTINCT t.student_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 WHERE sa.supervisor_user_id = u.id
                   AND s.current_state NOT IN (${terminalPlaceholders})) as active_supervised_count,
                (SELECT COUNT(DISTINCT sa.thesis_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 JOIN academic_programs ap ON ap.id = s.program_id
                 WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'HIGH_DIPLOMA_MASTERS') as masters_theses_count,
                (SELECT COUNT(DISTINCT sa.thesis_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 JOIN academic_programs ap ON ap.id = s.program_id
                 WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'DOCTORATE') as doctorate_theses_count
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE ur.role_code IN ('COURSE_INSTRUCTOR', 'ACADEMIC_SUPERVISOR', 'HEAD_OF_DEPARTMENT', 'COLLEGE_DEAN_GRAD_CHAIR')
         GROUP BY u.id
         ORDER BY u.full_name_en ASC`
      )
      .all(...TERMINAL_STUDENT_STATES) as Record<string, unknown>[];

    res.json({
      limits: {
        maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
        maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
      },
      departments: departments.map((d) => ({
        id: String(d.id),
        code: String(d.code),
        nameAr: String(d.name_ar),
        nameEn: String(d.name_en),
        collegeId: String(d.college_id),
        collegeNameAr: String(d.college_name_ar),
        collegeNameEn: String(d.college_name_en),
      })),
      programs: programs.map((p) => ({
        id: String(p.id),
        code: String(p.code),
        nameAr: String(p.name_ar),
        nameEn: String(p.name_en),
        degreeTrack: String(p.degree_track),
        requiredCredits: Number(p.required_credits),
        minCoursePassGrade: Number(p.min_course_pass_grade),
        minGraduationGpa: Number(p.min_graduation_gpa),
        minDurationMonths: Number(p.min_duration_months),
        maxDurationMonths: Number(p.max_duration_months),
        maxExtensionMonths: Number(p.max_extension_months),
        maxSuspensionTerms: Number(p.max_suspension_terms),
        maxRetakeCreditsCap: Number(p.max_retake_credits_cap),
        departmentId: String(p.department_id),
        departmentNameAr: String(p.department_name_ar),
        departmentNameEn: String(p.department_name_en),
        collegeId: String(p.college_id),
        collegeNameAr: String(p.college_name_ar),
        collegeNameEn: String(p.college_name_en),
      })),
      instructors: instructors.map((u) => {
        const taught = Number(u.taught_courses_count ?? 0);
        const adminEquiv = Number(Number(u.admin_course_equiv_load ?? 0).toFixed(2));
        return {
          id: String(u.id),
          fullNameAr: String(u.full_name_ar),
          fullNameEn: String(u.full_name_en),
          academicRankAr: String(u.academic_rank_ar),
          academicRankEn: String(u.academic_rank_en),
          roles: String(u.role_codes ?? '')
            .split(',')
            .filter(Boolean),
          taughtCoursesCount: taught,
          adminDutiesCount: Number(u.admin_duties_count ?? 0),
          adminCourseEquivalentLoad: adminEquiv,
          adminWeeklyHours: Number(u.admin_weekly_hours ?? 0),
          effectiveTeachingLoad: Number((taught + adminEquiv).toFixed(2)),
          activeSupervisedCount: Number(u.active_supervised_count ?? 0),
          mastersThesesCount: Number(u.masters_theses_count ?? 0),
          doctorateThesesCount: Number(u.doctorate_theses_count ?? 0),
          maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
          maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
        };
      }),
    });
  });

  const TERMINAL_STATES_SQL_PLACEHOLDERS = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');

  function formatAcademicProgramRow(r: Record<string, unknown>) {
    return {
      id: String(r.id),
      departmentId: String(r.department_id),
      departmentNameAr: String(r.department_name_ar),
      departmentNameEn: String(r.department_name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
      code: String(r.code),
      nameAr: String(r.name_ar),
      nameEn: String(r.name_en),
      degreeTrack: String(r.degree_track),
      requiredCredits: Number(r.required_credits),
      requiredElectiveCredits: Number(r.required_elective_credits ?? 0),
      maxElectiveCredits: Number(r.max_elective_credits ?? 0),
      minCoursePassGrade: Number(r.min_course_pass_grade),
      minGraduationGpa: Number(r.min_graduation_gpa),
      minDurationMonths: Number(r.min_duration_months),
      maxDurationMonths: Number(r.max_duration_months),
      maxExtensionMonths: Number(r.max_extension_months),
      maxSuspensionTerms: Number(r.max_suspension_terms),
      maxRetakeCreditsCap: Number(r.max_retake_credits_cap),
      studentsCount: Number(r.students_count ?? 0),
      activeStudentsCount: Number(r.active_students_count ?? 0),
      coursesCount: Number(r.courses_count ?? 0),
      applicationsCount: Number(r.applications_count ?? 0),
      studyPlanCoursesCount: Number(r.study_plan_courses_count ?? 0),
      studyPlanCredits: Number(r.study_plan_credits ?? 0),
    };
  }

  function fetchAcademicProgramById(programId: string) {
    const row = db
      .prepare(
        `SELECT p.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id) as students_count,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id AND s.current_state NOT IN (${TERMINAL_STATES_SQL_PLACEHOLDERS})) as active_students_count,
                (SELECT COUNT(*) FROM courses c WHERE c.department_id = p.department_id AND c.is_remedial = 0 AND COALESCE(c.is_archived, 0) = 0) as courses_count,
                (SELECT COUNT(*) FROM admission_applications aa WHERE aa.program_id = p.id) as applications_count,
                (SELECT COUNT(*) FROM program_study_plan_courses psp WHERE psp.program_id = p.id) as study_plan_courses_count,
                (SELECT COALESCE(SUM(CASE WHEN c.is_remedial = 0 AND psp.requirement_type NOT IN ('REMEDIAL', 'THESIS') THEN c.credits ELSE 0 END), 0)
                 FROM program_study_plan_courses psp
                 JOIN courses c ON c.id = psp.course_id
                 WHERE psp.program_id = p.id) as study_plan_credits
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         JOIN colleges col ON col.id = d.college_id
         WHERE p.id = ?`
      )
      .get(...TERMINAL_STUDENT_STATES, programId) as Record<string, unknown> | undefined;
    return row ? formatAcademicProgramRow(row) : null;
  }

  function parseAndValidateProgramPayload(
    body: Record<string, unknown>,
    existing?: Record<string, unknown>
  ):
    | {
        ok: true;
        data: {
          departmentId: string;
          collegeId: string;
          code: string;
          nameAr: string;
          nameEn: string;
          degreeTrack: 'HIGH_DIPLOMA_MASTERS' | 'DOCTORATE';
          requiredCredits: number;
          minCoursePassGrade: number;
          minGraduationGpa: number;
          minDurationMonths: number;
          maxDurationMonths: number;
          maxExtensionMonths: number;
          maxSuspensionTerms: number;
          maxRetakeCreditsCap: number;
        };
      }
    | {
        ok: false;
        status: number;
        error: string;
        messageAr: string;
        messageEn: string;
      } {
    const departmentId =
      typeof body.departmentId === 'string' && body.departmentId.trim()
        ? body.departmentId.trim()
        : existing
          ? String(existing.department_id)
          : '';
    const codeRaw =
      typeof body.code === 'string' && body.code.trim()
        ? body.code.trim().toUpperCase()
        : existing
          ? String(existing.code)
          : '';
    const nameAr =
      typeof body.nameAr === 'string' && body.nameAr.trim()
        ? body.nameAr.trim()
        : existing
          ? String(existing.name_ar)
          : '';
    const nameEn =
      typeof body.nameEn === 'string' && body.nameEn.trim()
        ? body.nameEn.trim()
        : existing
          ? String(existing.name_en)
          : '';
    const degreeTrackRaw =
      typeof body.degreeTrack === 'string' && body.degreeTrack.trim()
        ? body.degreeTrack.trim()
        : existing
          ? String(existing.degree_track)
          : '';

    if (!departmentId || !codeRaw || !nameAr || !nameEn || !degreeTrackRaw) {
      return {
        ok: false,
        status: 400,
        error: 'MISSING_FIELDS',
        messageAr: 'يرجى تحديد القسم العلمي ورمز البرنامج واسمه بالعربية والإنجليزية والدرجة العلمية.',
        messageEn: 'Department, program code, bilingual names, and degree track are required.',
      };
    }

    if (degreeTrackRaw !== 'HIGH_DIPLOMA_MASTERS' && degreeTrackRaw !== 'DOCTORATE') {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_DEGREE_TRACK',
        messageAr: 'الدرجة العلمية غير صالحة؛ يجب اختيار الماجستير/الدبلوم العالي أو الدكتوراه.',
        messageEn: 'Invalid degree track; must be HIGH_DIPLOMA_MASTERS or DOCTORATE.',
      };
    }

    const dept = db
      .prepare('SELECT id, college_id FROM departments WHERE id = ?')
      .get(departmentId) as { id: string; college_id: string } | undefined;
    if (!dept) {
      return {
        ok: false,
        status: 404,
        error: 'DEPARTMENT_NOT_FOUND',
        messageAr: 'القسم العلمي المختار غير موجود.',
        messageEn: 'Selected department was not found.',
      };
    }

    const isDoctorate = degreeTrackRaw === 'DOCTORATE';
    const acadParams = getAcademicParameters(db);

    const parseIntField = (
      raw: unknown,
      fallback: number,
      min: number,
      max: number
    ): number | null => {
      if (raw === undefined || raw === null || raw === '') return fallback;
      const num = Number(raw);
      if (!Number.isFinite(num)) return null;
      const rounded = Math.round(num);
      if (rounded < min || rounded > max) return null;
      return rounded;
    };

    const parseFloatField = (
      raw: unknown,
      fallback: number,
      min: number,
      max: number
    ): number | null => {
      if (raw === undefined || raw === null || raw === '') return fallback;
      const num = Number(raw);
      if (!Number.isFinite(num)) return null;
      const fixed = Number(num.toFixed(2));
      if (fixed < min || fixed > max) return null;
      return fixed;
    };

    const requiredCredits = parseIntField(
      body.requiredCredits,
      existing ? Number(existing.required_credits) : isDoctorate ? 18 : 24,
      6,
      90
    );
    const minDurationMonths = parseIntField(
      body.minDurationMonths,
      existing ? Number(existing.min_duration_months) : isDoctorate ? 24 : 18,
      6,
      72
    );
    const maxDurationMonths = parseIntField(
      body.maxDurationMonths,
      existing ? Number(existing.max_duration_months) : isDoctorate ? 48 : 36,
      6,
      120
    );
    const maxExtensionMonths = parseIntField(
      body.maxExtensionMonths,
      existing ? Number(existing.max_extension_months) : 12,
      0,
      36
    );
    const maxSuspensionTerms = parseIntField(
      body.maxSuspensionTerms,
      existing ? Number(existing.max_suspension_terms) : acadParams.maxSuspensionTerms,
      0,
      10
    );
    const maxRetakeCreditsCap = parseIntField(
      body.maxRetakeCreditsCap,
      existing ? Number(existing.max_retake_credits_cap) : acadParams.maxRetakeCreditsCap,
      0,
      30
    );
    const minCoursePassGrade = parseFloatField(
      body.minCoursePassGrade,
      existing ? Number(existing.min_course_pass_grade) : acadParams.minCoursePassGrade,
      50,
      100
    );
    const minGraduationGpa = parseFloatField(
      body.minGraduationGpa,
      existing ? Number(existing.min_graduation_gpa) : acadParams.minGraduationGpa,
      50,
      100
    );

    if (
      requiredCredits === null ||
      minDurationMonths === null ||
      maxDurationMonths === null ||
      maxExtensionMonths === null ||
      maxSuspensionTerms === null ||
      maxRetakeCreditsCap === null ||
      minCoursePassGrade === null ||
      minGraduationGpa === null
    ) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_PROGRAM_LIMITS',
        messageAr: 'إحدى قيم مدة الدراسة أو حدود الوحدات أو النسب خارج النطاق المسموح به.',
        messageEn: 'One or more study duration, credit limit, or grade threshold values are out of range.',
      };
    }

    if (minDurationMonths > maxDurationMonths) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_DURATION_RANGE',
        messageAr: 'الحد الأدنى لمدة الدراسة (بالأشهر) لا يجوز أن يتجاوز الحد الأقصى لمدة الدراسة.',
        messageEn: 'Minimum study duration (months) cannot exceed maximum study duration.',
      };
    }

    if (maxRetakeCreditsCap > requiredCredits) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_RETAKE_CREDITS_CAP',
        messageAr: 'سقف وحدات الإعادة لا يجوز أن يتجاوز إجمالي الوحدات المطلوبة للبرنامج.',
        messageEn: 'Maximum retake credits cap cannot exceed the program required credits.',
      };
    }

    if (minCoursePassGrade > minGraduationGpa) {
      return {
        ok: false,
        status: 400,
        error: 'INVALID_GPA_THRESHOLDS',
        messageAr: 'الحد الأدنى لمعدل التخرج لا يجوز أن يقل عن حد النجاح في المقرر.',
        messageEn: 'Minimum graduation GPA cannot be lower than minimum course pass grade.',
      };
    }

    return {
      ok: true,
      data: {
        departmentId: dept.id,
        collegeId: dept.college_id,
        code: codeRaw.slice(0, 32),
        nameAr: nameAr.slice(0, 140),
        nameEn: nameEn.slice(0, 140),
        degreeTrack: degreeTrackRaw,
        requiredCredits,
        minCoursePassGrade,
        minGraduationGpa,
        minDurationMonths,
        maxDurationMonths,
        maxExtensionMonths,
        maxSuspensionTerms,
        maxRetakeCreditsCap,
      },
    };
  }

  function checkProgramManageRbac(
    actor: AuthenticatedActor,
    method: 'POST' | 'PUT' | 'DELETE',
    departmentId: string,
    collegeId: string
  ) {
    if (getEffectiveRoleCode(actor) === RoleCode.SYSTEM_ADMIN) {
      const adminCheck = checkRbacAndScope(
        actor,
        method,
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!adminCheck.allowed) return adminCheck;
      return checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    }
    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId,
      collegeId,
    });
    const catalogCheck = checkRbacAndScope(
      actor,
      method,
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!catalogCheck.allowed) return catalogCheck;
    return checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
  }

  app.get('/api/v1/grad-studies/programs', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const rows = db
      .prepare(
        `SELECT p.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id) as students_count,
                (SELECT COUNT(*) FROM students s WHERE s.program_id = p.id AND s.current_state NOT IN (${TERMINAL_STATES_SQL_PLACEHOLDERS})) as active_students_count,
                (SELECT COUNT(*) FROM courses c WHERE c.department_id = p.department_id AND c.is_remedial = 0 AND COALESCE(c.is_archived, 0) = 0) as courses_count,
                (SELECT COUNT(*) FROM admission_applications aa WHERE aa.program_id = p.id) as applications_count,
                (SELECT COUNT(*) FROM program_study_plan_courses psp WHERE psp.program_id = p.id) as study_plan_courses_count,
                (SELECT COALESCE(SUM(CASE WHEN c.is_remedial = 0 AND psp.requirement_type NOT IN ('REMEDIAL', 'THESIS') THEN c.credits ELSE 0 END), 0)
                 FROM program_study_plan_courses psp
                 JOIN courses c ON c.id = psp.course_id
                 WHERE psp.program_id = p.id) as study_plan_credits
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         JOIN colleges col ON col.id = d.college_id
         ORDER BY p.degree_track ASC, p.code ASC`
      )
      .all(...TERMINAL_STUDENT_STATES) as Record<string, unknown>[];

    res.json({
      programs: rows.map(formatAcademicProgramRow),
    });
  });

  app.post('/api/v1/grad-studies/programs', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const parsed = parseAndValidateProgramPayload((req.body ?? {}) as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(parsed.status).json({
        error: parsed.error,
        messageAr: parsed.messageAr,
        messageEn: parsed.messageEn,
      });
      return;
    }

    const check = checkProgramManageRbac(
      actor,
      'POST',
      parsed.data.departmentId,
      parsed.data.collegeId
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM academic_programs WHERE UPPER(code) = UPPER(?)')
      .get(parsed.data.code) as { id: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: 'DUPLICATE_PROGRAM_CODE',
        messageAr: `رمز البرنامج (${parsed.data.code}) مسجل مسبقاً في دليل البرامج الأكاديمية.`,
        messageEn: `Academic program code (${parsed.data.code}) already exists.`,
      });
      return;
    }

    const programId = `prog-${crypto.randomUUID().slice(0, 8)}`;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO academic_programs (
          id, department_id, code, name_ar, name_en, degree_track,
          required_credits, min_course_pass_grade, min_graduation_gpa,
          min_duration_months, max_duration_months, max_extension_months,
          max_suspension_terms, max_retake_credits_cap
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        programId,
        parsed.data.departmentId,
        parsed.data.code,
        parsed.data.nameAr,
        parsed.data.nameEn,
        parsed.data.degreeTrack,
        parsed.data.requiredCredits,
        parsed.data.minCoursePassGrade,
        parsed.data.minGraduationGpa,
        parsed.data.minDurationMonths,
        parsed.data.maxDurationMonths,
        parsed.data.maxExtensionMonths,
        parsed.data.maxSuspensionTerms,
        parsed.data.maxRetakeCreditsCap
      );

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_ACADEMIC_PROGRAM',
        entityType: 'AcademicProgram',
        entityId: programId,
        oldValues: null,
        newValues: parsed.data,
        decreeRef: 'Decree-501-Program-Catalog',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({
      program: fetchAcademicProgramById(programId),
    });
  });

  app.put('/api/v1/grad-studies/programs/:programId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const programId = req.params.programId;
    const existing = db
      .prepare(
        `SELECT p.*, d.college_id
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         WHERE p.id = ?`
      )
      .get(programId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
        messageEn: 'Academic program was not found.',
      });
      return;
    }

    const existingCheck = checkProgramManageRbac(
      actor,
      'PUT',
      String(existing.department_id),
      String(existing.college_id)
    );
    if (!existingCheck.allowed) {
      res.status(existingCheck.status).json(existingCheck);
      return;
    }

    const parsed = parseAndValidateProgramPayload(
      (req.body ?? {}) as Record<string, unknown>,
      existing
    );
    if (!parsed.ok) {
      res.status(parsed.status).json({
        error: parsed.error,
        messageAr: parsed.messageAr,
        messageEn: parsed.messageEn,
      });
      return;
    }

    if (parsed.data.departmentId !== String(existing.department_id)) {
      const targetCheck = checkProgramManageRbac(
        actor,
        'PUT',
        parsed.data.departmentId,
        parsed.data.collegeId
      );
      if (!targetCheck.allowed) {
        res.status(targetCheck.status).json(targetCheck);
        return;
      }
    }

    const duplicate = db
      .prepare('SELECT id FROM academic_programs WHERE UPPER(code) = UPPER(?) AND id != ?')
      .get(parsed.data.code, programId) as { id: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: 'DUPLICATE_PROGRAM_CODE',
        messageAr: `رمز البرنامج (${parsed.data.code}) مستخدم بالفعل لبرنامج آخر.`,
        messageEn: `Academic program code (${parsed.data.code}) is already used by another program.`,
      });
      return;
    }

    const oldSnapshot = {
      departmentId: String(existing.department_id),
      code: String(existing.code),
      nameAr: String(existing.name_ar),
      nameEn: String(existing.name_en),
      degreeTrack: String(existing.degree_track),
      requiredCredits: Number(existing.required_credits),
      minCoursePassGrade: Number(existing.min_course_pass_grade),
      minGraduationGpa: Number(existing.min_graduation_gpa),
      minDurationMonths: Number(existing.min_duration_months),
      maxDurationMonths: Number(existing.max_duration_months),
      maxExtensionMonths: Number(existing.max_extension_months),
      maxSuspensionTerms: Number(existing.max_suspension_terms),
      maxRetakeCreditsCap: Number(existing.max_retake_credits_cap),
    };

    db.transaction(() => {
      db.prepare(
        `UPDATE academic_programs
         SET department_id = ?, code = ?, name_ar = ?, name_en = ?, degree_track = ?,
             required_credits = ?, min_course_pass_grade = ?, min_graduation_gpa = ?,
             min_duration_months = ?, max_duration_months = ?, max_extension_months = ?,
             max_suspension_terms = ?, max_retake_credits_cap = ?
         WHERE id = ?`
      ).run(
        parsed.data.departmentId,
        parsed.data.code,
        parsed.data.nameAr,
        parsed.data.nameEn,
        parsed.data.degreeTrack,
        parsed.data.requiredCredits,
        parsed.data.minCoursePassGrade,
        parsed.data.minGraduationGpa,
        parsed.data.minDurationMonths,
        parsed.data.maxDurationMonths,
        parsed.data.maxExtensionMonths,
        parsed.data.maxSuspensionTerms,
        parsed.data.maxRetakeCreditsCap,
        programId
      );

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_ACADEMIC_PROGRAM',
        entityType: 'AcademicProgram',
        entityId: programId,
        oldValues: oldSnapshot,
        newValues: parsed.data,
        decreeRef: 'Decree-501-Program-Catalog',
        ipAddress: req.ip,
      });
    })();

    res.json({
      program: fetchAcademicProgramById(programId),
    });
  });

  app.delete('/api/v1/grad-studies/programs/:programId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const programId = req.params.programId;
    const existing = db
      .prepare(
        `SELECT p.*, d.college_id
         FROM academic_programs p
         JOIN departments d ON d.id = p.department_id
         WHERE p.id = ?`
      )
      .get(programId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي غير موجود.',
        messageEn: 'Academic program was not found.',
      });
      return;
    }

    const check = checkProgramManageRbac(
      actor,
      'DELETE',
      String(existing.department_id),
      String(existing.college_id)
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    try {
      db.transaction(() => {
        db.prepare('DELETE FROM academic_programs WHERE id = ?').run(programId);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'DELETE_ACADEMIC_PROGRAM',
          entityType: 'AcademicProgram',
          entityId: programId,
          oldValues: {
            code: String(existing.code),
            nameAr: String(existing.name_ar),
            nameEn: String(existing.name_en),
          },
          decreeRef: 'Decree-501-Program-Catalog',
          ipAddress: req.ip,
        });
      })();
      res.json({ deleted: true });
    } catch {
      res.status(409).json({
        error: 'PROGRAM_IN_USE',
        messageAr: 'لا يمكن حذف برنامج مرتبط بطلبة مسجلين أو طلبات قبول نشطة.',
        messageEn: 'Cannot delete a program linked to enrolled students or admission applications.',
      });
    }
  });

  app.get(
    '/api/v1/grad-studies/programs/:programId/study-plan',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const programId = req.params.programId;
        const progRow = db
          .prepare(
            `SELECT p.id, p.department_id, d.college_id
             FROM academic_programs p
             JOIN departments d ON d.id = p.department_id
             WHERE p.id = ?`
          )
          .get(programId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!progRow) {
          res.status(404).json({
            error: 'PROGRAM_NOT_FOUND',
            messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
            messageEn: 'Academic program was not found.',
          });
          return;
        }

        const requestedStudentId =
          typeof req.query.studentId === 'string' && req.query.studentId.trim()
            ? req.query.studentId.trim()
            : undefined;

        let studentIdForProgress = requestedStudentId;
        if (getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT) {
          if (requestedStudentId && requestedStudentId !== actor.linkedStudentId) {
            res.status(403).json({
              error: 'STUDENT_ISOLATION',
              code: 'STUDENT_ISOLATION',
              messageAr: 'لا يجوز للطالب الاطلاع على تقدم طالب آخر في الخطة الدراسية.',
              messageEn: 'Students may only view their own study plan progress.',
            });
            return;
          }
          studentIdForProgress = actor.linkedStudentId || undefined;
        }

        const canManage = checkProgramManageRbac(
          actor,
          'POST',
          String(progRow.department_id),
          String(progRow.college_id)
        ).allowed;

        const workspace = studyPlanService.getProgramStudyPlan(programId, {
          studentId: studentIdForProgress,
          canManage,
        });
        res.json(workspace);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/programs/:programId/study-plan/courses',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const programId = req.params.programId;
        const progRow = db
          .prepare(
            `SELECT p.id, p.department_id, d.college_id
             FROM academic_programs p
             JOIN departments d ON d.id = p.department_id
             WHERE p.id = ?`
          )
          .get(programId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!progRow) {
          res.status(404).json({
            error: 'PROGRAM_NOT_FOUND',
            messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
            messageEn: 'Academic program was not found.',
          });
          return;
        }

        const check = checkProgramManageRbac(
          actor,
          'POST',
          String(progRow.department_id),
          String(progRow.college_id)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const result = studyPlanService.addCourseToStudyPlan(
          programId,
          {
            courseId: body.courseId,
            requirementType: body.requirementType,
            recommendedSemester: body.recommendedSemester,
            isMandatory: body.isMandatory,
            notes: body.notes,
            prerequisiteIds: body.prerequisiteIds,
          },
          actor,
          req.ip
        );
        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/programs/:programId/study-plan/courses/:itemId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const { programId, itemId } = req.params;
        const progRow = db
          .prepare(
            `SELECT p.id, p.department_id, d.college_id
             FROM academic_programs p
             JOIN departments d ON d.id = p.department_id
             WHERE p.id = ?`
          )
          .get(programId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!progRow) {
          res.status(404).json({
            error: 'PROGRAM_NOT_FOUND',
            messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
            messageEn: 'Academic program was not found.',
          });
          return;
        }

        const check = checkProgramManageRbac(
          actor,
          'PUT',
          String(progRow.department_id),
          String(progRow.college_id)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const body = (req.body ?? {}) as Record<string, unknown>;
        const result = studyPlanService.updateStudyPlanCourse(
          programId,
          itemId,
          {
            requirementType: body.requirementType,
            recommendedSemester: body.recommendedSemester,
            isMandatory: body.isMandatory,
            notes: body.notes,
            prerequisiteIds: body.prerequisiteIds,
          },
          actor,
          req.ip
        );
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/programs/:programId/study-plan/courses/:itemId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const { programId, itemId } = req.params;
        const progRow = db
          .prepare(
            `SELECT p.id, p.department_id, d.college_id
             FROM academic_programs p
             JOIN departments d ON d.id = p.department_id
             WHERE p.id = ?`
          )
          .get(programId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!progRow) {
          res.status(404).json({
            error: 'PROGRAM_NOT_FOUND',
            messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
            messageEn: 'Academic program was not found.',
          });
          return;
        }

        const check = checkProgramManageRbac(
          actor,
          'DELETE',
          String(progRow.department_id),
          String(progRow.college_id)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = studyPlanService.removeStudyPlanCourse(programId, itemId, actor, req.ip);
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/programs/:programId/study-plan/copy-from',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const programId = req.params.programId;
        const progRow = db
          .prepare(
            `SELECT p.id, p.department_id, d.college_id
             FROM academic_programs p
             JOIN departments d ON d.id = p.department_id
             WHERE p.id = ?`
          )
          .get(programId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!progRow) {
          res.status(404).json({
            error: 'PROGRAM_NOT_FOUND',
            messageAr: 'البرنامج الأكاديمي المطلوب غير موجود.',
            messageEn: 'Academic program was not found.',
          });
          return;
        }

        const check = checkProgramManageRbac(
          actor,
          'POST',
          String(progRow.department_id),
          String(progRow.college_id)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const sourceProgramId =
          typeof req.body?.sourceProgramId === 'string' ? req.body.sourceProgramId : '';
        const result = studyPlanService.copyStudyPlanFromProgram(
          programId,
          sourceProgramId,
          actor,
          req.ip
        );
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/courses', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const includeArchived =
      String(req.query.includeArchived ?? '').toLowerCase() === 'true' ||
      req.query.includeArchived === '1';
    const archiveClause = includeArchived ? '' : 'WHERE COALESCE(c.is_archived, 0) = 0';
    const courses = db
      .prepare(
        `SELECT c.*,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                col.id as college_id, col.name_ar as college_name_ar, col.name_en as college_name_en,
                u.full_name_ar as instructor_name_ar, u.full_name_en as instructor_name_en,
                (SELECT COUNT(*) FROM course_enrollments ce WHERE ce.course_id = c.id) as enrolled_count
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         JOIN colleges col ON col.id = d.college_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         ${archiveClause}
         ORDER BY c.is_remedial DESC, c.code ASC`
      )
      .all() as Record<string, unknown>[];

    const prereqRows = db
      .prepare(
        `SELECT cp.course_id, p.id as prereq_id, p.code, p.title_ar, p.title_en, p.is_remedial
         FROM course_prerequisites cp
         JOIN courses p ON p.id = cp.prerequisite_course_id
         ORDER BY p.code ASC`
      )
      .all() as Array<{
      course_id: string;
      prereq_id: string;
      code: string;
      title_ar: string;
      title_en: string;
      is_remedial: number;
    }>;

    const prereqMap = new Map<
      string,
      Array<{ id: string; code: string; titleAr: string; titleEn: string; isRemedial: boolean }>
    >();
    for (const row of prereqRows) {
      const list = prereqMap.get(row.course_id) ?? [];
      list.push({
        id: row.prereq_id,
        code: row.code,
        titleAr: row.title_ar,
        titleEn: row.title_en,
        isRemedial: row.is_remedial === 1,
      });
      prereqMap.set(row.course_id, list);
    }

    res.json({
      courses: courses.map((c) => {
        const courseId = String(c.id);
        return {
          id: courseId,
          departmentId: String(c.department_id),
          departmentNameAr: String(c.department_name_ar),
          departmentNameEn: String(c.department_name_en),
          collegeId: String(c.college_id),
          collegeNameAr: String(c.college_name_ar),
          collegeNameEn: String(c.college_name_en),
          code: String(c.code),
          titleAr: String(c.title_ar),
          titleEn: String(c.title_en),
          credits: Number(c.credits),
          theoryHours:
            c.theory_hours !== undefined && c.theory_hours !== null
              ? Number(c.theory_hours)
              : Number(c.credits),
          practicalHours:
            c.practical_hours !== undefined && c.practical_hours !== null
              ? Number(c.practical_hours)
              : 0,
          isRemedial: Number(c.is_remedial) === 1,
          isArchived: Number(c.is_archived ?? 0) === 1,
          instructorUserId: c.instructor_user_id ? String(c.instructor_user_id) : null,
          instructorNameAr: c.instructor_name_ar ? String(c.instructor_name_ar) : null,
          instructorNameEn: c.instructor_name_en ? String(c.instructor_name_en) : null,
          enrolledCount: Number(c.enrolled_count ?? 0),
          prerequisites: prereqMap.get(courseId) ?? [],
        };
      }),
    });
  });

  app.post('/api/v1/grad-studies/courses', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const {
      departmentId,
      code,
      titleAr,
      titleEn,
      credits,
      isRemedial,
      instructorUserId,
      prerequisiteIds,
    } = req.body ?? {};

    if (!departmentId || !code || !titleAr || !titleEn) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr: 'يرجى تحديد القسم العلمي ورمز المقرر واسمه بالعربية والإنجليزية.',
        messageEn: 'Department, course code, and bilingual titles are required.',
      });
      return;
    }

    const dept = db
      .prepare('SELECT id, college_id FROM departments WHERE id = ?')
      .get(String(departmentId)) as { id: string; college_id: string } | undefined;

    if (!dept) {
      res.status(404).json({ error: 'DEPARTMENT_NOT_FOUND' });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: dept.id,
      collegeId: dept.college_id,
    });

    const check = checkRbacAndScope(
      actor,
      'POST',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const cleanCode = String(code).trim().toUpperCase();
    const cleanTitleAr = String(titleAr).trim();
    const cleanTitleEn = String(titleEn).trim();
    if (cleanCode.length > 40 || cleanTitleAr.length > 200 || cleanTitleEn.length > 200) {
      res.status(400).json({
        error: 'INPUT_TOO_LONG',
        messageAr: 'تجاوز رمز المقرر أو عنوانه الطول المسموح به.',
        messageEn: 'Course code or title exceeds maximum allowed length.',
      });
      return;
    }
    const parsedCredits = parseFiniteNumber(credits, 3);
    if (!Number.isFinite(parsedCredits) || parsedCredits < 1 || parsedCredits > 6) {
      res.status(400).json({
        error: 'INVALID_CREDITS',
        messageAr: 'يجب أن يكون عدد الوحدات بين 1 و 6 وحدات.',
        messageEn: 'Course credits must be a finite number between 1 and 6.',
      });
      return;
    }
    const numericCredits = parsedCredits;
    const remedialFlag = Boolean(isRemedial) ? 1 : 0;
    const assignedInstructorId =
      typeof instructorUserId === 'string' && instructorUserId.trim()
        ? instructorUserId.trim()
        : null;

    if (assignedInstructorId) {
      const userExists = db.prepare('SELECT id FROM users WHERE id = ?').get(assignedInstructorId);
      if (!userExists) {
        res.status(404).json({ error: 'INSTRUCTOR_NOT_FOUND' });
        return;
      }
      const acadParams = getAcademicParameters(db);
      const effLoad = getFacultyEffectiveTeachingWorkload(db, assignedInstructorId);
      if (effLoad.effectiveTeachingLoad + 1 > acadParams.maxCoursesPerLecturer) {
        res.status(409).json({
          error: 'LECTURER_COURSE_LIMIT_EXCEEDED',
          currentCount: effLoad.taughtCoursesCount,
          adminCourseEquivalentLoad: effLoad.adminCourseEquivalentLoad,
          effectiveTeachingLoad: effLoad.effectiveTeachingLoad,
          maxAllowed: acadParams.maxCoursesPerLecturer,
          messageAr:
            effLoad.adminCourseEquivalentLoad > 0
              ? `تجاوز عضو هيئة التدريس النصاب الأقصى المسموح به بعد احتساب المهام الإدارية (${effLoad.taughtCoursesCount} مقررات + ${effLoad.adminCourseEquivalentLoad} معادل مهام إدارية = ${effLoad.effectiveTeachingLoad} من أصل ${acadParams.maxCoursesPerLecturer}).`
              : `تجاوز أستاذ المقرر الحد الأقصى لعدد المقررات المسندة له في الدراسات العليا (${effLoad.taughtCoursesCount}/${acadParams.maxCoursesPerLecturer}).`,
          messageEn:
            effLoad.adminCourseEquivalentLoad > 0
              ? `Faculty member exceeds maximum workload cap after accounting for administrative duties (${effLoad.taughtCoursesCount} courses + ${effLoad.adminCourseEquivalentLoad} admin equivalent = ${effLoad.effectiveTeachingLoad} / ${acadParams.maxCoursesPerLecturer}).`
              : `Lecturer has reached the maximum graduate courses limit (${effLoad.taughtCoursesCount}/${acadParams.maxCoursesPerLecturer}).`,
        });
        return;
      }
    }

    const cleanPrerequisiteIds: string[] = Array.isArray(prerequisiteIds)
      ? Array.from(
          new Set(
            prerequisiteIds
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim())
          )
        )
      : [];

    for (const pid of cleanPrerequisiteIds) {
      const prereqExists = db.prepare('SELECT id FROM courses WHERE id = ?').get(pid);
      if (!prereqExists) {
        res.status(404).json({
          error: 'PREREQUISITE_COURSE_NOT_FOUND',
          messageAr: 'أحد المقررات المختارة كمتطلب سابق غير موجود.',
          messageEn: 'One of the selected prerequisite courses was not found.',
        });
        return;
      }
    }

    const courseId = `crs-${crypto.randomUUID().slice(0, 8)}`;

    try {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO courses (id, department_id, code, title_ar, title_en, credits, is_remedial, instructor_user_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          courseId,
          dept.id,
          cleanCode,
          String(titleAr).trim(),
          String(titleEn).trim(),
          numericCredits,
          remedialFlag,
          assignedInstructorId
        );

        if (cleanPrerequisiteIds.length > 0) {
          const insertPrereq = db.prepare(
            'INSERT OR IGNORE INTO course_prerequisites (course_id, prerequisite_course_id) VALUES (?, ?)'
          );
          for (const pid of cleanPrerequisiteIds) {
            insertPrereq.run(courseId, pid);
          }
        }

        if (assignedInstructorId) {
          const hasCourseScope = db
            .prepare(
              `SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
            )
            .get(assignedInstructorId, courseId);
          if (!hasCourseScope) {
            db.prepare(
              `INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'COURSE', ?)`
            ).run(`scope-${crypto.randomUUID().slice(0, 8)}`, assignedInstructorId, courseId);
          }
        }

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'CREATE_COURSE',
          entityType: 'Course',
          entityId: courseId,
          oldValues: null,
          newValues: {
            code: cleanCode,
            departmentId: dept.id,
            credits: numericCredits,
            isRemedial: Boolean(remedialFlag),
            instructorUserId: assignedInstructorId,
            prerequisiteIds: cleanPrerequisiteIds,
          },
          decreeRef: 'Decree-501-Curriculum',
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({ id: courseId, code: cleanCode });
    } catch {
      res.status(409).json({
        error: 'DUPLICATE_COURSE_CODE',
        messageAr: `رمز المقرر (${cleanCode}) مسجل مسبقاً في دليل الدراسات العليا.`,
        messageEn: `Course code (${cleanCode}) already exists.`,
      });
    }
  });

  const syncEnrolledStudentsAcademicLoadAfterCreditChange = (
    courseId: string,
    courseCode: string,
    actor: AuthenticatedActor,
    ipAddress?: string
  ) => {
    const placeholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
    const enrolledPairs = db
      .prepare(
        `SELECT DISTINCT ce.student_id, ce.term_code
         FROM course_enrollments ce
         JOIN students s ON s.id = ce.student_id
         WHERE ce.course_id = ?
           AND s.current_state NOT IN (${placeholders})`
      )
      .all(courseId, ...TERMINAL_STUDENT_STATES) as Array<{
      student_id: string;
      term_code: string;
    }>;

    let overloadedAlertsCount = 0;
    const overloadedStudents: Array<{
      studentId: string;
      termCode: string;
      totalCredits: number;
      maxAllowedCredits: number;
    }> = [];

    for (const pair of enrolledPairs) {
      const load = rulesService.calculateStudentAcademicLoad(pair.student_id, pair.term_code);
      if (load.focusTermLoad?.isOverloaded) {
        overloadedStudents.push({
          studentId: pair.student_id,
          termCode: pair.term_code,
          totalCredits: load.focusTermLoad.totalCredits,
          maxAllowedCredits: load.focusTermLoad.maxAllowedCredits,
        });
        const alert = notificationService.dispatchAcademicLoadOverloadAlertSync({
          studentId: pair.student_id,
          termCode: pair.term_code,
          totalCredits: load.focusTermLoad.totalCredits,
          maxAllowedCredits: load.focusTermLoad.maxAllowedCredits,
          courseId,
          courseCode,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress,
        });
        if (alert) {
          overloadedAlertsCount += 1;
        }
      }
    }

    return { overloadedAlertsCount, overloadedStudents };
  };

  app.get('/api/v1/grad-studies/courses/credit-load-overview', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const acadParams = getAcademicParameters(db);
    const { isInScope } = getActorAccessScopeHelper(actor);

    const courseRows = db
      .prepare(
        `SELECT c.id, c.credits, c.is_remedial, c.department_id, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id`
      )
      .all() as Array<{
      id: string;
      credits: number;
      is_remedial: number;
      department_id: string;
      college_id: string;
    }>;

    const visibleCourses = courseRows.filter((c) =>
      isInScope({
        courseId: c.id,
        departmentId: c.department_id,
        collegeId: c.college_id,
      })
    );

    const totalCourses = visibleCourses.length;
    const coreCoursesCount = visibleCourses.filter((c) => c.is_remedial === 0).length;
    const remedialCoursesCount = totalCourses - coreCoursesCount;
    const totalCredits = visibleCourses.reduce((sum, c) => sum + Number(c.credits ?? 0), 0);
    const averageCredits =
      totalCourses > 0 ? Number((totalCredits / totalCourses).toFixed(2)) : 0;

    const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
    const loadRows = db
      .prepare(
        `SELECT ce.student_id, ce.term_code,
                s.registration_no, u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id,
                SUM(c.credits) as total_credits,
                SUM(CASE WHEN c.is_remedial = 0 THEN c.credits ELSE 0 END) as core_credits,
                SUM(CASE WHEN c.is_remedial = 1 THEN c.credits ELSE 0 END) as remedial_credits,
                COUNT(*) as courses_count
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         WHERE s.current_state NOT IN (${terminalPlaceholders})
         GROUP BY ce.student_id, ce.term_code
         HAVING SUM(c.credits) > ?
         ORDER BY total_credits DESC, ce.term_code DESC`
      )
      .all(...TERMINAL_STUDENT_STATES, acadParams.maxTermCreditsLoad) as Array<Record<string, unknown>>;

    const overloadedStudentTerms = loadRows
      .filter((r) => {
        if (getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT) {
          return String(r.student_id) === actor.linkedStudentId;
        }
        return isInScope({
          studentId: String(r.student_id),
          departmentId: String(r.department_id),
          collegeId: String(r.college_id),
        });
      })
      .map((r) => {
        const total = Number(r.total_credits ?? 0);
        return {
          studentId: String(r.student_id),
          registrationNo: String(r.registration_no),
          fullNameAr: String(r.full_name_ar),
          fullNameEn: String(r.full_name_en),
          programNameAr: String(r.program_name_ar),
          programNameEn: String(r.program_name_en),
          departmentNameAr: String(r.department_name_ar),
          departmentNameEn: String(r.department_name_en),
          termCode: String(r.term_code),
          totalCredits: total,
          coreCredits: Number(r.core_credits ?? 0),
          remedialCredits: Number(r.remedial_credits ?? 0),
          coursesCount: Number(r.courses_count ?? 0),
          maxTermCreditsLoad: acadParams.maxTermCreditsLoad,
          excessCredits: Math.max(0, total - acadParams.maxTermCreditsLoad),
        };
      });

    res.json({
      stats: {
        totalCourses,
        coreCoursesCount,
        remedialCoursesCount,
        totalCredits,
        averageCredits,
        maxTermCreditsLoad: acadParams.maxTermCreditsLoad,
        minTermCreditsLoad: acadParams.minTermCreditsLoad,
        overloadedStudentTermsCount: overloadedStudentTerms.length,
      },
      overloadedStudentTerms,
    });
  });

  app.patch('/api/v1/grad-studies/courses/:courseId/credits', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const courseId = req.params.courseId;
    const existing = db
      .prepare(
        `SELECT c.*, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'COURSE_NOT_FOUND' });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });

    const check = checkRbacAndScope(
      actor,
      'PUT',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const parsedCredits = parseFiniteNumber(req.body?.credits);
    if (
      !Number.isFinite(parsedCredits) ||
      !Number.isInteger(parsedCredits) ||
      parsedCredits < 1 ||
      parsedCredits > 6
    ) {
      res.status(400).json({
        error: 'INVALID_CREDITS',
        messageAr: 'يجب أن يكون عدد الساعات المعتمدة عدداً صحيحاً بين 1 و 6 وحدات.',
        messageEn: 'Course credits must be an integer between 1 and 6.',
      });
      return;
    }

    const prevCredits = Number(existing.credits);
    if (parsedCredits < prevCredits) {
      const impacted = db
        .prepare(
          `SELECT ap.id, ap.name_ar, ap.name_en,
                  COALESCE(ap.required_elective_credits, 0) as required_elective_credits,
                  (SELECT COALESCE(SUM(c2.credits), 0)
                   FROM program_study_plan_courses psp2
                   JOIN courses c2 ON c2.id = psp2.course_id
                   WHERE psp2.program_id = ap.id
                     AND psp2.course_id != ?
                     AND psp2.requirement_type = 'ELECTIVE'
                     AND COALESCE(c2.is_archived, 0) = 0
                     AND COALESCE(c2.is_remedial, 0) = 0) as other_elective_credits
           FROM program_study_plan_courses psp
           JOIN academic_programs ap ON ap.id = psp.program_id
           WHERE psp.course_id = ?
             AND psp.requirement_type = 'ELECTIVE'
             AND COALESCE(ap.required_elective_credits, 0) > 0`
        )
        .all(courseId, courseId) as Array<{
        id: string;
        name_ar: string;
        name_en: string;
        required_elective_credits: number;
        other_elective_credits: number;
      }>;
      for (const prog of impacted) {
        const projected = Number(prog.other_elective_credits) + parsedCredits;
        if (projected < Number(prog.required_elective_credits)) {
          res.status(409).json({
            error: 'ELECTIVE_QUOTA_VIOLATION',
            messageAr: `لا يمكن خفض ساعات المقرر الاختياري (${existing.code}) إلى (${parsedCredits}) وحدة: سيصبح مجموع الساعات الاختيارية المتاحة لبرنامج (${prog.name_ar}) (${projected}) وحدة وهو أقل من الحد الإلزامي (${prog.required_elective_credits}) وحدة.`,
            messageEn: `Cannot reduce elective course (${existing.code}) to ${parsedCredits} credits: program (${prog.name_en}) elective pool (${projected} cr) would fall below required minimum (${prog.required_elective_credits} cr).`,
          });
          return;
        }
      }
    }
    if (parsedCredits !== prevCredits) {
      db.transaction(() => {
        db.prepare('UPDATE courses SET credits = ? WHERE id = ?').run(parsedCredits, courseId);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'UPDATE_COURSE_CREDITS',
          entityType: 'Course',
          entityId: courseId,
          oldValues: { code: existing.code, credits: prevCredits },
          newValues: { code: existing.code, credits: parsedCredits },
          decreeRef: 'Decree-501-CreditHours',
          ipAddress: req.ip,
        });
      })();
    }

    const loadSync = syncEnrolledStudentsAcademicLoadAfterCreditChange(
      courseId,
      String(existing.code),
      actor,
      req.ip
    );

    res.json({
      id: courseId,
      code: String(existing.code),
      credits: parsedCredits,
      overloadedAlertsCount: loadSync.overloadedAlertsCount,
      overloadedStudents: loadSync.overloadedStudents,
    });
  });

  app.get('/api/v1/grad-studies/transfer-equivalencies', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const studentIdQuery =
        typeof req.query?.studentId === 'string' && req.query.studentId.trim()
          ? req.query.studentId.trim()
          : undefined;
      const statusQuery =
        typeof req.query?.status === 'string' && req.query.status.trim()
          ? req.query.status.trim()
          : undefined;

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        studentIdQuery &&
        actor.linkedStudentId !== studentIdQuery
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب استعراض معادلات طالب آخر.',
          messageEn: 'Students may only inspect their own credit transfer equivalencies.',
        });
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      const workspace = transferEquivService.getWorkspace({
        actorRole: getEffectiveRoleCode(actor),
        linkedStudentId: actor.linkedStudentId,
        isInScope,
        studentId:
          getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
            ? (actor.linkedStudentId ?? undefined)
            : studentIdQuery,
        status: statusQuery,
      });
      res.json(workspace);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/transfer-equivalencies', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const body = req.body ?? {};
      const studentId = typeof body.studentId === 'string' ? body.studentId.trim() : '';
      if (!studentId) {
        res.status(400).json({
          error: 'STUDENT_ID_REQUIRED',
          messageAr: 'يرجى اختيار الطالب المعني بطلب المعادلة.',
          messageEn: 'Student ID is required.',
        });
        return;
      }

      const studentRow = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

      if (!studentRow) {
        res.status(404).json({
          error: 'STUDENT_NOT_FOUND',
          messageAr: 'ملف الطالب غير موجود.',
          messageEn: 'Student not found.',
        });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: studentRow.department_id,
        collegeId: studentRow.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeTarget,
        'STUDENT_ADMIT'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      const record = transferEquivService.createRequest({
        studentId,
        sourceInstitutionAr: String(body.sourceInstitutionAr ?? ''),
        sourceInstitutionEn: typeof body.sourceInstitutionEn === 'string' ? body.sourceInstitutionEn : undefined,
        sourceCountry: typeof body.sourceCountry === 'string' ? body.sourceCountry : undefined,
        sourceProgram: String(body.sourceProgram ?? ''),
        sourceCourseCode: String(body.sourceCourseCode ?? ''),
        sourceCourseTitleAr: String(body.sourceCourseTitleAr ?? ''),
        sourceCourseTitleEn: typeof body.sourceCourseTitleEn === 'string' ? body.sourceCourseTitleEn : undefined,
        sourceCredits: Number(body.sourceCredits),
        sourceGrade: Number(body.sourceGrade),
        sourceCompletionYear: String(body.sourceCompletionYear ?? ''),
        equivalentCourseId: String(body.equivalentCourseId ?? ''),
        creditedHours: Number(body.creditedHours),
        syllabusMatchPct: Number(body.syllabusMatchPct),
        committeeNotes: typeof body.committeeNotes === 'string' ? body.committeeNotes : undefined,
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });

      res.status(201).json({
        record,
        transferQuota: transferEquivService.getStudentTransferQuota(studentId),
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/transfer-equivalencies/:id/evaluate', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const equivalencyId = String(req.params.id ?? '').trim();
      const action = typeof req.body?.action === 'string' ? req.body.action.trim() : '';
      if (!['MARK_UNDER_REVIEW', 'APPROVE', 'REJECT', 'REVOKE'].includes(action)) {
        res.status(400).json({
          error: 'INVALID_EQUIVALENCY_ACTION',
          messageAr: 'إجراء التقييم غير صالح.',
          messageEn: 'Invalid equivalency evaluation action.',
        });
        return;
      }

      const existingRow = db
        .prepare(
          `SELECT teq.id, teq.student_id, p.department_id, d.college_id
           FROM credit_transfer_equivalencies teq
           JOIN students s ON s.id = teq.student_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE teq.id = ?`
        )
        .get(equivalencyId) as
        | { id: string; student_id: string; department_id: string; college_id: string }
        | undefined;

      if (!existingRow) {
        res.status(404).json({
          error: 'EQUIVALENCY_NOT_FOUND',
          messageAr: 'طلب معادلة المقرر غير موجود.',
          messageEn: 'Transfer equivalency record not found.',
        });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: existingRow.department_id,
        collegeId: existingRow.college_id,
      });

      const isReviewTransfer = action === 'MARK_UNDER_REVIEW';
      const check = checkRbacAndScope(
        actor,
        'POST',
        isReviewTransfer
          ? [
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.HEAD_OF_DEPARTMENT,
              RoleCode.GRAD_REGISTRAR,
            ]
          : [
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.HEAD_OF_DEPARTMENT,
            ],
        scopeTarget,
        isReviewTransfer ? 'STUDENT_ADMIT' : 'COURSE_CATALOG_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      if (isReviewTransfer) {
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_ADMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = transferEquivService.evaluateRequest({
        equivalencyId,
        action: action as 'MARK_UNDER_REVIEW' | 'APPROVE' | 'REJECT' | 'REVOKE',
        decreeRef: typeof req.body?.decreeRef === 'string' ? req.body.decreeRef : undefined,
        reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
        committeeNotes: typeof req.body?.committeeNotes === 'string' ? req.body.committeeNotes : undefined,
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });

      res.json({
        ...outcome,
        transferQuota: transferEquivService.getStudentTransferQuota(existingRow.student_id),
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // ============================================================
  // 2A-bis. Academic Warnings & Early-Alert Engine (Decree 501)
  // ============================================================
  const WARNINGS_VIEW_ROLES: RoleCode[] = [
    RoleCode.SYSTEM_ADMIN,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ];
  const WARNINGS_ENFORCE_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
  ];

  app.get('/api/v1/grad-studies/warnings-engine', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', WARNINGS_VIEW_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const workspace = warningsEngineService.getWorkspace({
        actorRole: getEffectiveRoleCode(actor),
        linkedStudentId: actor.linkedStudentId,
        isInScope,
        severity: typeof req.query?.severity === 'string' ? req.query.severity : undefined,
        trigger: typeof req.query?.trigger === 'string' ? req.query.trigger : undefined,
        search: typeof req.query?.search === 'string' ? req.query.search : undefined,
      });
      res.json(workspace);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/warnings-engine/scan-dispatch', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        WARNINGS_ENFORCE_ROLES,
        undefined,
        'LIFECYCLE_TRANSITION'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.runAutoScanAndDispatch({
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/warnings-engine/issue', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      if (!studentId) {
        res.status(400).json({ error: 'STUDENT_ID_REQUIRED', messageAr: 'يرجى تحديد الطالب.', messageEn: 'Student ID is required.' });
        return;
      }
      const stuScopeRow = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;
      if (!stuScopeRow) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND', messageAr: 'الطالب غير موجود.', messageEn: 'Student not found.' });
        return;
      }
      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: stuScopeRow.department_id,
        collegeId: stuScopeRow.college_id,
      });
      const check = checkRbacAndScope(
        actor,
        'POST',
        WARNINGS_ENFORCE_ROLES,
        scopeTarget,
        'LIFECYCLE_TRANSITION'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.issueWarning({
        studentId,
        decreeRef: String(req.body?.decreeRef ?? ''),
        reason: String(req.body?.reason ?? ''),
        autoDismissOnMax: Boolean(req.body?.autoDismissOnMax),
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/warnings-engine/waive', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      if (!studentId) {
        res.status(400).json({ error: 'STUDENT_ID_REQUIRED', messageAr: 'يرجى تحديد الطالب.', messageEn: 'Student ID is required.' });
        return;
      }
      const stuScopeRow = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;
      if (!stuScopeRow) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND', messageAr: 'الطالب غير موجود.', messageEn: 'Student not found.' });
        return;
      }
      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: stuScopeRow.department_id,
        collegeId: stuScopeRow.college_id,
      });
      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
        ],
        scopeTarget,
        'LIFECYCLE_TRANSITION'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = warningsEngineService.waiveWarning({
        studentId,
        decreeRef: String(req.body?.decreeRef ?? ''),
        reason: String(req.body?.reason ?? ''),
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  const WARNINGS_ADVISE_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
    RoleCode.COURSE_INSTRUCTOR,
  ];

  app.post('/api/v1/grad-studies/warnings-engine/advise', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      if (!studentId) {
        res.status(400).json({
          error: 'STUDENT_ID_REQUIRED',
          messageAr: 'يرجى تحديد الطالب.',
          messageEn: 'Student ID is required.',
        });
        return;
      }
      const stuScopeRow = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;
      if (!stuScopeRow) {
        res.status(404).json({
          error: 'STUDENT_NOT_FOUND',
          messageAr: 'الطالب غير موجود.',
          messageEn: 'Student not found.',
        });
        return;
      }
      const studentThesisId = resolveStudentLatestThesisId(studentId);
      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: stuScopeRow.department_id,
        collegeId: stuScopeRow.college_id,
        thesisId: studentThesisId,
      });
      const check = checkRbacAndScope(actor, 'POST', WARNINGS_ADVISE_ROLES, scopeTarget);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.sendStudentAdvice({
        studentId,
        subject: typeof req.body?.subject === 'string' ? req.body.subject : undefined,
        adviceMessage: String(req.body?.adviceMessage ?? ''),
        actionPlan: typeof req.body?.actionPlan === 'string' ? req.body.actionPlan : undefined,
        followUpDueDate:
          typeof req.body?.followUpDueDate === 'string' ? req.body.followUpDueDate : undefined,
        deliveryMode:
          req.body?.deliveryMode === 'ONLINE' || req.body?.deliveryMode === 'HYBRID'
            ? req.body.deliveryMode
            : 'IN_PERSON',
        logAdvisingSession: Boolean(req.body?.logAdvisingSession),
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/warnings-engine/advise-batch', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', [
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.sendBatchAtRiskAdvice({
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
        onlyHighAndCritical: Boolean(req.body?.onlyHighAndCritical),
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/students/:studentId/advising-plans', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = String(req.params.studentId ?? '').trim();
      const effRole = getEffectiveRoleCode(actor);
      if (effRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId !== studentId) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'يمكنك الاطلاع على خطط الإرشاد الخاصة بك فقط.',
          messageEn: 'Students can only view their own advising plans.',
        });
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const plans = warningsEngineService.listAdvisingPlans({
        actorRole: effRole,
        linkedStudentId: actor.linkedStudentId,
        isInScope,
        studentId,
      });
      const requests = warningsEngineService.listAdvisingMeetingRequests({
        actorRole: effRole,
        linkedStudentId: actor.linkedStudentId,
        isInScope,
        studentId,
      });
      res.json({ plans, requests });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/advising-plans/:planId/acknowledge', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const effRole = getEffectiveRoleCode(actor);
      if (effRole !== RoleCode.GRADUATE_STUDENT || !actor.linkedStudentId) {
        res.status(403).json({
          error: 'STUDENT_ACK_ONLY',
          messageAr: 'يمكن للطالب صاحب الخطة فقط تأكيد الاستلام والرد.',
          messageEn: 'Only the owning student can acknowledge an advising plan.',
        });
        return;
      }
      const outcome = warningsEngineService.acknowledgeAdvisingPlan({
        planId: String(req.params.planId ?? '').trim(),
        studentId: actor.linkedStudentId,
        studentReply: typeof req.body?.studentReply === 'string' ? req.body.studentReply : undefined,
        actorUserId: actor.userId,
        actorRole: effRole,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/advising-plans/:planId/resolve', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', WARNINGS_ADVISE_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = warningsEngineService.resolveAdvisingPlan({
        planId: String(req.params.planId ?? '').trim(),
        resolutionNote: typeof req.body?.resolutionNote === 'string' ? req.body.resolutionNote : undefined,
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/warnings-engine/escalate-overdue', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', [
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.escalateOverdueAdvisingPlans({
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/students/:studentId/advising-meeting-requests', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = String(req.params.studentId ?? '').trim();
      const effRole = getEffectiveRoleCode(actor);
      if (effRole !== RoleCode.GRADUATE_STUDENT || actor.linkedStudentId !== studentId) {
        res.status(403).json({
          error: 'STUDENT_ONLY',
          messageAr: 'يمكن للطالب صاحب الملف فقط إرسال طلب اجتماع إرشادي عاجل.',
          messageEn: 'Only the owning student can submit an urgent advising meeting request.',
        });
        return;
      }
      const outcome = warningsEngineService.createAdvisingMeetingRequest({
        studentId,
        preferredMode:
          req.body?.preferredMode === 'ONLINE' || req.body?.preferredMode === 'HYBRID'
            ? req.body.preferredMode
            : 'IN_PERSON',
        reasonText: String(req.body?.reasonText ?? ''),
        actorUserId: actor.userId,
        actorRole: effRole,
        ipAddress: req.ip,
      });
      res.status(201).json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/advising-meeting-requests/:requestId/respond', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', WARNINGS_ADVISE_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = await warningsEngineService.respondAdvisingMeetingRequest({
        requestId: String(req.params.requestId ?? '').trim(),
        status: req.body?.status === 'CLOSED' ? 'CLOSED' : 'SCHEDULED',
        scheduledFor: typeof req.body?.scheduledFor === 'string' ? req.body.scheduledFor : undefined,
        advisorNotes: typeof req.body?.advisorNotes === 'string' ? req.body.advisorNotes : undefined,
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/executive-kpi-summary', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', WARNINGS_VIEW_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const summary = warningsEngineService.getExecutiveKpiSummary({
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
      });
      res.json(summary);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  const THESIS_MILESTONE_REVIEW_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
    RoleCode.COURSE_INSTRUCTOR,
  ];

  const THESIS_MILESTONE_LEAD_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
  ];

  app.get('/api/v1/grad-studies/students/:studentId/thesis-milestones', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = String(req.params.studentId ?? '').trim();
      const { isInScope } = getActorAccessScopeHelper(actor);
      const data = thesisMilestonesService.getStudentMilestones({
        studentId,
        actorRole: getEffectiveRoleCode(actor),
        linkedStudentId: actor.linkedStudentId,
        isInScope,
      });
      res.json(data);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/thesis-milestones/:milestoneId/submit', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const effRole = getEffectiveRoleCode(actor);
      if (effRole !== RoleCode.GRADUATE_STUDENT || !actor.linkedStudentId) {
        res.status(403).json({
          error: 'STUDENT_SUBMIT_ONLY',
          messageAr: 'يمكن للطالب صاحب الرسالة فقط تسليم المرحلة البحثية.',
          messageEn: 'Only the owning graduate student can submit a thesis milestone.',
        });
        return;
      }
      const rawSim = req.body?.declaredSimilarityPct;
      const declaredSimilarityPct =
        rawSim === '' || rawSim === null || rawSim === undefined ? null : Number(rawSim);
      const item = thesisMilestonesService.submitMilestone({
        milestoneId: String(req.params.milestoneId ?? '').trim(),
        studentId: actor.linkedStudentId,
        summaryText: String(req.body?.summaryText ?? ''),
        documentRef: typeof req.body?.documentRef === 'string' ? req.body.documentRef : undefined,
        declaredSimilarityPct,
        plagiarismDeclared: Boolean(req.body?.plagiarismDeclared),
        actorUserId: actor.userId,
        actorRole: effRole,
        ipAddress: req.ip,
      });
      res.json(item);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/thesis-milestones/review-queue', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', THESIS_MILESTONE_REVIEW_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const data = thesisMilestonesService.listReviewQueue({
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        departmentId: typeof req.query.departmentId === 'string' && req.query.departmentId ? req.query.departmentId : undefined,
        statusFilter: typeof req.query.status === 'string' ? req.query.status : undefined,
        stageFilter: typeof req.query.stage === 'string' ? req.query.stage : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
      });
      res.json(data);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/thesis-milestones/:milestoneId/review', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', THESIS_MILESTONE_REVIEW_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const rawDecision = String(req.body?.decision ?? '').toUpperCase();
      const decision: 'APPROVED' | 'NEEDS_REVISION' | 'REJECTED' =
        rawDecision === 'APPROVED' || rawDecision === 'REJECTED' ? rawDecision : 'NEEDS_REVISION';
      const { isInScope } = getActorAccessScopeHelper(actor);
      const item = thesisMilestonesService.reviewMilestone({
        milestoneId: String(req.params.milestoneId ?? '').trim(),
        decision,
        reviewerFeedback: typeof req.body?.reviewerFeedback === 'string' ? req.body.reviewerFeedback : undefined,
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(item);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch('/api/v1/grad-studies/thesis-milestones/:milestoneId/due-date', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'PATCH', THESIS_MILESTONE_REVIEW_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const item = thesisMilestonesService.updateDueDate({
        milestoneId: String(req.params.milestoneId ?? '').trim(),
        dueDate: String(req.body?.dueDate ?? ''),
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        ipAddress: req.ip,
      });
      res.json(item);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/thesis-milestones/send-reminders', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'POST', THESIS_MILESTONE_LEAD_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const { isInScope } = getActorAccessScopeHelper(actor);
      const outcome = thesisMilestonesService.sendAutomatedReminders({
        actorUserId: actor.userId,
        actorRole: getEffectiveRoleCode(actor),
        isInScope,
        departmentId: typeof req.body?.departmentId === 'string' && req.body.departmentId ? req.body.departmentId : undefined,
        ipAddress: req.ip,
      });
      res.json(outcome);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.put('/api/v1/grad-studies/courses/:courseId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const courseId = req.params.courseId;
    const existing = db
      .prepare(
        `SELECT c.*, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'COURSE_NOT_FOUND' });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });

    const check = checkRbacAndScope(
      actor,
      'PUT',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const { titleAr, titleEn, credits, isRemedial, instructorUserId, prerequisiteIds } =
      req.body ?? {};
    const nextTitleAr = typeof titleAr === 'string' && titleAr.trim() ? titleAr.trim() : String(existing.title_ar);
    const nextTitleEn = typeof titleEn === 'string' && titleEn.trim() ? titleEn.trim() : String(existing.title_en);
    if (nextTitleAr.length > 200 || nextTitleEn.length > 200) {
      res.status(400).json({
        error: 'INPUT_TOO_LONG',
        messageAr: 'عنوان المقرر يتجاوز الطول المسموح به.',
        messageEn: 'Course title exceeds maximum allowed length.',
      });
      return;
    }
    const nextCredits =
      credits !== undefined ? parseFiniteNumber(credits) : Number(existing.credits);
    if (!Number.isFinite(nextCredits) || nextCredits < 1 || nextCredits > 6) {
      res.status(400).json({
        error: 'INVALID_CREDITS',
        messageAr: 'يجب أن يكون عدد الوحدات بين 1 و 6 وحدات.',
        messageEn: 'Course credits must be a finite number between 1 and 6.',
      });
      return;
    }
    const nextRemedial =
      isRemedial !== undefined ? (Boolean(isRemedial) ? 1 : 0) : Number(existing.is_remedial);
    const nextInstructor =
      instructorUserId === undefined
        ? existing.instructor_user_id
          ? String(existing.instructor_user_id)
          : null
        : typeof instructorUserId === 'string' && instructorUserId.trim()
          ? instructorUserId.trim()
          : null;

    if (nextInstructor) {
      const userExists = db.prepare('SELECT id FROM users WHERE id = ?').get(nextInstructor);
      if (!userExists) {
        res.status(404).json({ error: 'INSTRUCTOR_NOT_FOUND' });
        return;
      }
    }

    const prevInstructor = existing.instructor_user_id ? String(existing.instructor_user_id) : null;
    if (nextInstructor && nextInstructor !== prevInstructor) {
      const acadParams = getAcademicParameters(db);
      const effLoad = getFacultyEffectiveTeachingWorkload(db, nextInstructor, courseId);
      if (effLoad.effectiveTeachingLoad + 1 > acadParams.maxCoursesPerLecturer) {
        res.status(409).json({
          error: 'LECTURER_COURSE_LIMIT_EXCEEDED',
          currentCount: effLoad.taughtCoursesCount,
          adminCourseEquivalentLoad: effLoad.adminCourseEquivalentLoad,
          effectiveTeachingLoad: effLoad.effectiveTeachingLoad,
          maxAllowed: acadParams.maxCoursesPerLecturer,
          messageAr:
            effLoad.adminCourseEquivalentLoad > 0
              ? `تجاوز عضو هيئة التدريس النصاب الأقصى المسموح به بعد احتساب المهام الإدارية (${effLoad.taughtCoursesCount} مقررات + ${effLoad.adminCourseEquivalentLoad} معادل مهام إدارية = ${effLoad.effectiveTeachingLoad} من أصل ${acadParams.maxCoursesPerLecturer}).`
              : `تجاوز أستاذ المقرر الحد الأقصى لعدد المقررات المسندة له في الدراسات العليا (${effLoad.taughtCoursesCount}/${acadParams.maxCoursesPerLecturer}).`,
          messageEn:
            effLoad.adminCourseEquivalentLoad > 0
              ? `Faculty member exceeds maximum workload cap after accounting for administrative duties (${effLoad.taughtCoursesCount} courses + ${effLoad.adminCourseEquivalentLoad} admin equivalent = ${effLoad.effectiveTeachingLoad} / ${acadParams.maxCoursesPerLecturer}).`
              : `Lecturer has reached the maximum graduate courses limit (${effLoad.taughtCoursesCount}/${acadParams.maxCoursesPerLecturer}).`,
        });
        return;
      }
    }

    const hasPrereqUpdate = Array.isArray(prerequisiteIds);
    const nextPrerequisiteIds: string[] = hasPrereqUpdate
      ? Array.from(
          new Set(
            prerequisiteIds
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim())
          )
        )
      : [];

    if (hasPrereqUpdate) {
      if (nextPrerequisiteIds.includes(courseId)) {
        res.status(400).json({
          error: 'SELF_PREREQUISITE_FORBIDDEN',
          messageAr: 'لا يمكن تحديد المقرر نفسه كمتطلب سابق لذاته.',
          messageEn: 'A course cannot list itself as a prerequisite.',
        });
        return;
      }
      for (const pid of nextPrerequisiteIds) {
        const prereqExists = db.prepare('SELECT id FROM courses WHERE id = ?').get(pid);
        if (!prereqExists) {
          res.status(404).json({
            error: 'PREREQUISITE_COURSE_NOT_FOUND',
            messageAr: 'أحد المقررات المختارة كمتطلب سابق غير موجود.',
            messageEn: 'One of the selected prerequisite courses was not found.',
          });
          return;
        }
      }
      // Circular dependency check: ensure courseId is not a transitive prerequisite of any pid
      const allEdges = db
        .prepare('SELECT course_id, prerequisite_course_id FROM course_prerequisites')
        .all() as Array<{ course_id: string; prerequisite_course_id: string }>;
      const adj = new Map<string, string[]>();
      for (const edge of allEdges) {
        if (edge.course_id === courseId) continue;
        const list = adj.get(edge.course_id) ?? [];
        list.push(edge.prerequisite_course_id);
        adj.set(edge.course_id, list);
      }
      const visited = new Set<string>();
      const queue = [...nextPrerequisiteIds];
      while (queue.length > 0) {
        const curr = queue.shift()!;
        if (curr === courseId) {
          res.status(400).json({
            error: 'CIRCULAR_PREREQUISITE',
            messageAr: 'تعذر الحفظ: يوجد تعارض دائري في سلسلة المتطلبات السابقة للمقررات.',
            messageEn: 'Circular prerequisite dependency detected across course chain.',
          });
          return;
        }
        if (visited.has(curr)) continue;
        visited.add(curr);
        for (const dep of adj.get(curr) ?? []) {
          if (!visited.has(dep)) queue.push(dep);
        }
      }
    }

    const prevPrerequisiteIds = (
      db
        .prepare('SELECT prerequisite_course_id FROM course_prerequisites WHERE course_id = ?')
        .all(courseId) as Array<{ prerequisite_course_id: string }>
    ).map((r) => r.prerequisite_course_id);

    if (nextCredits < Number(existing.credits)) {
      const impacted = db
        .prepare(
          `SELECT ap.id, ap.name_ar, ap.name_en,
                  COALESCE(ap.required_elective_credits, 0) as required_elective_credits,
                  (SELECT COALESCE(SUM(c2.credits), 0)
                   FROM program_study_plan_courses psp2
                   JOIN courses c2 ON c2.id = psp2.course_id
                   WHERE psp2.program_id = ap.id
                     AND psp2.course_id != ?
                     AND psp2.requirement_type = 'ELECTIVE'
                     AND COALESCE(c2.is_archived, 0) = 0
                     AND COALESCE(c2.is_remedial, 0) = 0) as other_elective_credits
           FROM program_study_plan_courses psp
           JOIN academic_programs ap ON ap.id = psp.program_id
           WHERE psp.course_id = ?
             AND psp.requirement_type = 'ELECTIVE'
             AND COALESCE(ap.required_elective_credits, 0) > 0`
        )
        .all(courseId, courseId) as Array<{
        id: string;
        name_ar: string;
        name_en: string;
        required_elective_credits: number;
        other_elective_credits: number;
      }>;
      for (const prog of impacted) {
        const projected = Number(prog.other_elective_credits) + nextCredits;
        if (projected < Number(prog.required_elective_credits)) {
          res.status(409).json({
            error: 'ELECTIVE_QUOTA_VIOLATION',
            messageAr: `لا يمكن خفض ساعات المقرر الاختياري (${existing.code}) إلى (${nextCredits}) وحدة: سيصبح مجموع الساعات الاختيارية المتاحة لبرنامج (${prog.name_ar}) (${projected}) وحدة وهو أقل من الحد الإلزامي (${prog.required_elective_credits}) وحدة.`,
            messageEn: `Cannot reduce elective course (${existing.code}) to ${nextCredits} credits: program (${prog.name_en}) elective pool (${projected} cr) would fall below required minimum (${prog.required_elective_credits} cr).`,
          });
          return;
        }
      }
    }

    if (hasPrereqUpdate) {
      const prevSet = new Set(prevPrerequisiteIds);
      for (const pid of nextPrerequisiteIds) {
        if (prevSet.has(pid)) continue;
        const pRow = db
          .prepare('SELECT code, COALESCE(is_archived, 0) as is_archived FROM courses WHERE id = ?')
          .get(pid) as { code: string; is_archived: number } | undefined;
        if (pRow && Number(pRow.is_archived) === 1) {
          res.status(409).json({
            error: 'COURSE_ARCHIVED',
            messageAr: `لا يمكن ربط المقرر المؤرشف (${pRow.code}) كمتطلب سابق جديد.`,
            messageEn: `Cannot link archived course (${pRow.code}) as a new prerequisite.`,
          });
          return;
        }
      }
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE courses
         SET title_ar = ?, title_en = ?, credits = ?, is_remedial = ?, instructor_user_id = ?
         WHERE id = ?`
      ).run(nextTitleAr, nextTitleEn, nextCredits, nextRemedial, nextInstructor, courseId);

      if (hasPrereqUpdate) {
        db.prepare('DELETE FROM course_prerequisites WHERE course_id = ?').run(courseId);
        const insertPrereq = db.prepare(
          'INSERT OR IGNORE INTO course_prerequisites (course_id, prerequisite_course_id) VALUES (?, ?)'
        );
        for (const pid of nextPrerequisiteIds) {
          insertPrereq.run(courseId, pid);
        }
      }

      if (prevInstructor && prevInstructor !== nextInstructor) {
        db.prepare(
          `DELETE FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
        ).run(prevInstructor, courseId);
      }
      if (nextInstructor) {
        const hasScope = db
          .prepare(
            `SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
          )
          .get(nextInstructor, courseId);
        if (!hasScope) {
          db.prepare(
            `INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, 'COURSE', ?)`
          ).run(`scope-${crypto.randomUUID().slice(0, 8)}`, nextInstructor, courseId);
        }
      }

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_COURSE_CATALOG',
        entityType: 'Course',
        entityId: courseId,
        oldValues: {
          titleAr: existing.title_ar,
          credits: existing.credits,
          instructorUserId: prevInstructor,
          prerequisiteIds: prevPrerequisiteIds,
        },
        newValues: {
          titleAr: nextTitleAr,
          credits: nextCredits,
          isRemedial: Boolean(nextRemedial),
          instructorUserId: nextInstructor,
          prerequisiteIds: hasPrereqUpdate ? nextPrerequisiteIds : prevPrerequisiteIds,
        },
        decreeRef: 'Decree-501-Curriculum',
        ipAddress: req.ip,
      });
    })();

    const loadSync =
      nextCredits !== Number(existing.credits)
        ? syncEnrolledStudentsAcademicLoadAfterCreditChange(
            courseId,
            String(existing.code),
            actor,
            req.ip
          )
        : { overloadedAlertsCount: 0, overloadedStudents: [] };

    res.json({
      id: courseId,
      instructorUserId: nextInstructor,
      credits: nextCredits,
      overloadedAlertsCount: loadSync.overloadedAlertsCount,
      overloadedStudents: loadSync.overloadedStudents,
    });
  });

  app.patch('/api/v1/grad-studies/courses/:courseId/archive', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const courseId = req.params.courseId;
    const existing = db
      .prepare(
        `SELECT c.*, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'COURSE_NOT_FOUND' });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });

    const check = checkRbacAndScope(
      actor,
      'PUT',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const isArchivedNext = Boolean(req.body?.isArchived);
    const prevArchived = Number(existing.is_archived ?? 0) === 1;

    if (isArchivedNext) {
      const linkedPlans = db
        .prepare(
          `SELECT ap.name_ar, ap.name_en, ap.code
           FROM program_study_plan_courses psp
           JOIN academic_programs ap ON ap.id = psp.program_id
           WHERE psp.course_id = ?`
        )
        .all(courseId) as Array<{ name_ar: string; name_en: string; code: string }>;
      if (linkedPlans.length > 0) {
        const namesAr = linkedPlans.map((p) => p.name_ar).join('، ');
        const namesEn = linkedPlans.map((p) => p.name_en).join(', ');
        res.status(409).json({
          error: 'COURSE_IN_ACTIVE_STUDY_PLAN',
          messageAr: `لا يمكن أرشفة المقرر (${existing.code}) لأنه مرتبط حالياً بخطة دراسية نشطة (${namesAr}). يرجى إزالته من الخطة الدراسية أولاً.`,
          messageEn: `Cannot archive course (${existing.code}) because it is currently part of an active study plan (${namesEn}). Remove it from the study plan first.`,
        });
        return;
      }
    }

    if (isArchivedNext !== prevArchived) {
      db.transaction(() => {
        db.prepare('UPDATE courses SET is_archived = ? WHERE id = ?').run(
          isArchivedNext ? 1 : 0,
          courseId
        );
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: isArchivedNext ? 'ARCHIVE_COURSE' : 'RESTORE_COURSE',
          entityType: 'Course',
          entityId: courseId,
          oldValues: { code: existing.code, isArchived: prevArchived },
          newValues: { code: existing.code, isArchived: isArchivedNext },
          decreeRef: 'Decree-501-Curriculum',
          ipAddress: req.ip,
        });
      })();
    }

    res.json({
      id: courseId,
      code: String(existing.code),
      isArchived: isArchivedNext,
    });
  });

  app.delete('/api/v1/grad-studies/courses/:courseId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const courseId = req.params.courseId;
    const existing = db
      .prepare(
        `SELECT c.*, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'COURSE_NOT_FOUND',
        messageAr: 'المقرر غير موجود.',
        messageEn: 'Course not found.',
      });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });

    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
      ],
      scopeTarget,
      'COURSE_CATALOG_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const enrollmentsCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM course_enrollments WHERE course_id = ?').get(courseId) as {
        cnt: number;
      }
    ).cnt;
    const studyPlanCount = (
      db
        .prepare('SELECT COUNT(*) as cnt FROM program_study_plan_courses WHERE course_id = ?')
        .get(courseId) as { cnt: number }
    ).cnt;
    const attendanceCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM attendance_sessions WHERE course_id = ?').get(courseId) as {
        cnt: number;
      }
    ).cnt;
    const dependentPrereqCount = (
      db
        .prepare('SELECT COUNT(*) as cnt FROM course_prerequisites WHERE prerequisite_course_id = ?')
        .get(courseId) as { cnt: number }
    ).cnt;
    const transferCount = (
      db
        .prepare(
          'SELECT COUNT(*) as cnt FROM credit_transfer_equivalencies WHERE equivalent_course_id = ?'
        )
        .get(courseId) as { cnt: number }
    ).cnt;
    const examSchedCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM exam_defense_schedules WHERE course_id = ?').get(courseId) as {
        cnt: number;
      }
    ).cnt;

    if (
      enrollmentsCount > 0 ||
      studyPlanCount > 0 ||
      attendanceCount > 0 ||
      dependentPrereqCount > 0 ||
      transferCount > 0 ||
      examSchedCount > 0
    ) {
      res.status(409).json({
        error: 'COURSE_IN_USE',
        dependencies: {
          enrollmentsCount,
          studyPlanCount,
          attendanceCount,
          dependentPrereqCount,
          transferCount,
          examSchedCount,
        },
        messageAr:
          'لا يمكن حذف المقرر لارتباطه بسجلات تسجيل أو خطط دراسية أو جلسات حضور أو متطلبات سابقة لمقررات أخرى.',
        messageEn:
          'Cannot delete course because it is referenced by enrollments, study plans, attendance sessions, transfer equivalencies, or prerequisites.',
      });
      return;
    }

    db.transaction(() => {
      db.prepare('DELETE FROM course_prerequisites WHERE course_id = ?').run(courseId);
      db.prepare('DELETE FROM course_schedules WHERE course_id = ?').run(courseId);
      db.prepare(
        "DELETE FROM user_scopes WHERE scope_level = 'COURSE' AND target_id = ?"
      ).run(courseId);
      db.prepare('DELETE FROM courses WHERE id = ?').run(courseId);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_COURSE_CATALOG',
        entityType: 'Course',
        entityId: courseId,
        oldValues: {
          code: String(existing.code),
          titleAr: String(existing.title_ar),
          titleEn: String(existing.title_en),
          departmentId: String(existing.department_id),
        },
        newValues: { deleted: true },
        decreeRef: 'Decree-501-Curriculum',
        ipAddress: req.ip,
      });
    })();

    res.json({ deleted: true, id: courseId });
  });

  app.get('/api/v1/grad-studies/course-schedules', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const termCodeFilter =
      typeof req.query?.termCode === 'string' && req.query.termCode.trim()
        ? req.query.termCode.trim()
        : '';
    const courseIdFilter =
      typeof req.query?.courseId === 'string' && req.query.courseId.trim()
        ? req.query.courseId.trim()
        : '';
    const studentIdFilter =
      typeof req.query?.studentId === 'string' && req.query.studentId.trim()
        ? req.query.studentId.trim()
        : '';

    const isStudent = getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT;
    if (isStudent && studentIdFilter && actor.linkedStudentId !== studentIdFilter) {
      res.status(403).json({
        error: 'STUDENT_ISOLATION',
        messageAr: 'لا يمكن عرض الجدول الدراسي لطالب آخر.',
        messageEn: 'Cannot inspect weekly timetable of another student.',
      });
      return;
    }

    const targetStudentId = isStudent ? actor.linkedStudentId : studentIdFilter || null;
    let studentEnrollments: Set<string> | null = null;
    if (targetStudentId) {
      const enrRows = db
        .prepare('SELECT course_id, term_code FROM course_enrollments WHERE student_id = ?')
        .all(targetStudentId) as Array<{ course_id: string; term_code: string }>;
      studentEnrollments = new Set(enrRows.map((r) => `${r.course_id}::${r.term_code}`));
    }

    const rows = db
      .prepare(
        `SELECT cs.*,
                c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.department_id, c.instructor_user_id,
                d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                iu.full_name_ar as instructor_name_ar, iu.full_name_en as instructor_name_en,
                cr.code as room_code, cr.name_ar as room_name_ar, cr.name_en as room_name_en
         FROM course_schedules cs
         JOIN courses c ON c.id = cs.course_id
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN users iu ON iu.id = c.instructor_user_id
         LEFT JOIN campus_rooms cr ON cr.id = cs.room_id
         ORDER BY
           CASE cs.day_of_week
             WHEN 'SAT' THEN 1
             WHEN 'SUN' THEN 2
             WHEN 'MON' THEN 3
             WHEN 'TUE' THEN 4
             WHEN 'WED' THEN 5
             WHEN 'THU' THEN 6
             ELSE 7
           END ASC,
           cs.start_time ASC,
           c.code ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const { isInScope } = getActorAccessScopeHelper(actor);
    const filtered = rows.filter((r) => {
      if (termCodeFilter && String(r.term_code) !== termCodeFilter) return false;
      if (courseIdFilter && String(r.course_id) !== courseIdFilter) return false;
      if (studentEnrollments) {
        return studentEnrollments.has(`${String(r.course_id)}::${String(r.term_code)}`);
      }
      return isInScope({
        courseId: String(r.course_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      });
    });

    res.json({
      schedules: filtered.map((r) => ({
        id: String(r.id),
        courseId: String(r.course_id),
        courseCode: String(r.course_code),
        courseTitleAr: String(r.course_title_ar),
        courseTitleEn: String(r.course_title_en),
        departmentId: String(r.department_id),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        collegeId: String(r.college_id),
        instructorUserId: r.instructor_user_id ? String(r.instructor_user_id) : null,
        instructorNameAr: r.instructor_name_ar ? String(r.instructor_name_ar) : null,
        instructorNameEn: r.instructor_name_en ? String(r.instructor_name_en) : null,
        termCode: String(r.term_code),
        sectionCode: String(r.section_code || 'SEC-A'),
        dayOfWeek: String(r.day_of_week),
        startTime: String(r.start_time),
        endTime: String(r.end_time),
        roomId: r.room_id ? String(r.room_id) : null,
        roomCode: r.room_code ? String(r.room_code) : null,
        roomNameAr: r.room_name_ar ? String(r.room_name_ar) : null,
        roomNameEn: r.room_name_en ? String(r.room_name_en) : null,
        roomLabel: r.room_label ? String(r.room_label) : null,
        notes: r.notes ? String(r.notes) : null,
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post('/api/v1/grad-studies/course-schedules', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const courseId = typeof req.body?.courseId === 'string' ? req.body.courseId.trim() : '';
    const courseRow = db
      .prepare(
        `SELECT c.id, c.code, c.department_id, c.instructor_user_id, d.college_id
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.id = ?`
      )
      .get(courseId) as
      | {
          id: string;
          code: string;
          department_id: string;
          instructor_user_id: string | null;
          college_id: string;
        }
      | undefined;

    if (!courseRow) {
      res.status(404).json({
        error: 'COURSE_NOT_FOUND',
        messageAr: 'المقرر غير موجود.',
        messageEn: 'Course not found.',
      });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: courseRow.department_id,
      collegeId: courseRow.college_id,
    });
    const check = checkRbacAndScope(
      actor,
      'POST',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ],
      scopeTarget,
      'EXAM_DEFENSE_SCHEDULE_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const termCode =
      typeof req.body?.termCode === 'string' && req.body.termCode.trim()
        ? req.body.termCode.trim()
        : (termService.getCurrentActiveTerm()?.label_ar ?? '');
    const sectionCode =
      typeof req.body?.sectionCode === 'string' && req.body.sectionCode.trim()
        ? req.body.sectionCode.trim().toUpperCase().slice(0, 16)
        : 'SEC-A';
    const dayOfWeek =
      typeof req.body?.dayOfWeek === 'string' ? req.body.dayOfWeek.trim().toUpperCase() : '';
    const startTime = typeof req.body?.startTime === 'string' ? req.body.startTime.trim() : '';
    const endTime = typeof req.body?.endTime === 'string' ? req.body.endTime.trim() : '';
    const roomId =
      typeof req.body?.roomId === 'string' && req.body.roomId.trim() ? req.body.roomId.trim() : null;
    const roomLabel =
      typeof req.body?.roomLabel === 'string' && req.body.roomLabel.trim()
        ? req.body.roomLabel.trim().slice(0, 120)
        : null;
    const notes =
      typeof req.body?.notes === 'string' && req.body.notes.trim()
        ? req.body.notes.trim().slice(0, 300)
        : null;

    const ALLOWED_DAYS = new Set(['SAT', 'SUN', 'MON', 'TUE', 'WED', 'THU']);
    const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
    if (
      !termCode ||
      !ALLOWED_DAYS.has(dayOfWeek) ||
      !TIME_RE.test(startTime) ||
      !TIME_RE.test(endTime) ||
      startTime >= endTime
    ) {
      res.status(400).json({
        error: 'INVALID_SCHEDULE_SLOT',
        messageAr: 'يرجى تحديد الفصل الدراسي واليوم (السبت-الخميس) ووقت بداية ونهاية صحيحين.',
        messageEn: 'Valid term code, weekday (SAT–THU), and time range (start < end) are required.',
      });
      return;
    }

    if (roomId) {
      const roomExists = db.prepare('SELECT id FROM campus_rooms WHERE id = ?').get(roomId);
      if (!roomExists) {
        res.status(404).json({
          error: 'ROOM_NOT_FOUND',
          messageAr: 'القاعة المحددة غير موجودة.',
          messageEn: 'Selected campus room not found.',
        });
        return;
      }
    } else if (!roomLabel) {
      res.status(400).json({
        error: 'ROOM_REQUIRED',
        messageAr: 'يرجى اختيار قاعة دراسية أو كتابة اسم القاعة.',
        messageEn: 'Please select a campus room or provide a room label.',
      });
      return;
    }

    // Conflict check: overlapping slot on same term + day for same room OR same instructor
    const sameDaySlots = db
      .prepare(
        `SELECT cs.id, cs.course_id, cs.section_code, cs.start_time, cs.end_time, cs.room_id,
                c.code as course_code, c.instructor_user_id
         FROM course_schedules cs
         JOIN courses c ON c.id = cs.course_id
         WHERE cs.term_code = ? AND cs.day_of_week = ?`
      )
      .all(termCode, dayOfWeek) as Array<{
      id: string;
      course_id: string;
      section_code: string;
      start_time: string;
      end_time: string;
      room_id: string | null;
      course_code: string;
      instructor_user_id: string | null;
    }>;

    for (const slot of sameDaySlots) {
      const overlaps = startTime < slot.end_time && endTime > slot.start_time;
      if (!overlaps) continue;

      if (roomId && slot.room_id === roomId) {
        res.status(409).json({
          error: 'SCHEDULE_CONFLICT_ROOM',
          messageAr: `تعارض زمني في القاعة المختارة مع مقرر (${slot.course_code}) من ${slot.start_time} إلى ${slot.end_time}.`,
          messageEn: `Room schedule conflict with ${slot.course_code} (${slot.start_time}–${slot.end_time}).`,
        });
        return;
      }
      if (
        courseRow.instructor_user_id &&
        slot.instructor_user_id === courseRow.instructor_user_id
      ) {
        res.status(409).json({
          error: 'SCHEDULE_CONFLICT_INSTRUCTOR',
          messageAr: `تعارض زمني لأستاذ المقرر مع محاضرة (${slot.course_code}) من ${slot.start_time} إلى ${slot.end_time}.`,
          messageEn: `Instructor schedule conflict with ${slot.course_code} (${slot.start_time}–${slot.end_time}).`,
        });
        return;
      }
      if (slot.course_id === courseRow.id && slot.section_code === sectionCode) {
        res.status(409).json({
          error: 'SCHEDULE_CONFLICT_SECTION',
          messageAr: `توجد حصة متداخلة لنفس المقرر والشعبة (${sectionCode}) في هذا التوقيت.`,
          messageEn: `Overlapping slot already exists for ${courseRow.code} section ${sectionCode}.`,
        });
        return;
      }
    }

    const scheduleId = `csched-${crypto.randomUUID().slice(0, 10)}`;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO course_schedules (
           id, course_id, term_code, section_code, day_of_week, start_time, end_time,
           room_id, room_label, notes, created_by_user_id
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        scheduleId,
        courseRow.id,
        termCode,
        sectionCode,
        dayOfWeek,
        startTime,
        endTime,
        roomId,
        roomLabel,
        notes,
        actor.userId
      );

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_COURSE_SCHEDULE',
        entityType: 'CourseSchedule',
        entityId: scheduleId,
        newValues: {
          courseId: courseRow.id,
          courseCode: courseRow.code,
          termCode,
          sectionCode,
          dayOfWeek,
          startTime,
          endTime,
          roomId,
          roomLabel,
        },
        decreeRef: 'Decree-501-Timetable',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({ id: scheduleId });
  });

  app.delete('/api/v1/grad-studies/course-schedules/:scheduleId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const existing = db
      .prepare(
        `SELECT cs.*, c.code as course_code, c.department_id, d.college_id
         FROM course_schedules cs
         JOIN courses c ON c.id = cs.course_id
         JOIN departments d ON d.id = c.department_id
         WHERE cs.id = ?`
      )
      .get(req.params.scheduleId) as Record<string, unknown> | undefined;

    if (!existing) {
      res.status(404).json({ error: 'SCHEDULE_NOT_FOUND' });
      return;
    }

    const scopeTarget = resolveEffectiveScopeTarget(actor, {
      departmentId: String(existing.department_id),
      collegeId: String(existing.college_id),
    });
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
      ],
      scopeTarget,
      'EXAM_DEFENSE_SCHEDULE_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    db.transaction(() => {
      db.prepare('DELETE FROM course_schedules WHERE id = ?').run(req.params.scheduleId);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_COURSE_SCHEDULE',
        entityType: 'CourseSchedule',
        entityId: req.params.scheduleId,
        oldValues: {
          courseCode: String(existing.course_code),
          termCode: String(existing.term_code),
          sectionCode: String(existing.section_code),
          dayOfWeek: String(existing.day_of_week),
          startTime: String(existing.start_time),
          endTime: String(existing.end_time),
        },
        newValues: { deleted: true },
        decreeRef: 'Decree-501-Timetable',
        ipAddress: req.ip,
      });
    })();

    res.json({ deleted: true, id: req.params.scheduleId });
  });

  app.post('/api/v1/grad-studies/enrollments', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const {
        studentId,
        courseId,
        termCode,
        isRetakeForImprovement,
        overridePrerequisite,
        overrideDecreeRef,
        overrideNotes,
      } = req.body ?? {};
      const student = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

      if (!student) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'غير مسموح بالتسجيل لطالب آخر.',
          messageEn: 'Cannot register courses for another student.',
        });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: student.department_id,
        collegeId: student.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.GRAD_REGISTRAR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRADUATE_STUDENT,
        ],
        scopeTarget,
        'COURSE_REGISTER'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const resolvedTerm =
        typeof termCode === 'string' && termCode.trim()
          ? termCode.trim()
          : (termService.getCurrentActiveTerm()?.label_ar ?? '');
      if (!resolvedTerm) {
        throw new Decree501Error(
          400,
          'TERM_REQUIRED',
          'يرجى تحديد الفصل الدراسي للتسجيل أو تفعيل فصل حالي في التقويم الأكاديمي.',
          'Term code is required or an active academic term must be set.'
        );
      }

      termService.assertTermWindowOpen({
        termCode: resolvedTerm,
        windowType: 'REGISTRATION',
        targetId: studentId,
        requireCataloguedTerm: true,
      });

      const result = rulesService.registerCourse({
        studentId,
        courseId,
        termCode: resolvedTerm,
        isRetakeForImprovement: Boolean(isRetakeForImprovement),
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
        overridePrerequisite: Boolean(overridePrerequisite),
        overrideDecreeRef:
          typeof overrideDecreeRef === 'string' ? overrideDecreeRef : undefined,
        overrideNotes: typeof overrideNotes === 'string' ? overrideNotes : undefined,
        canOverridePrerequisite: getEffectiveRoleCode(actor) === RoleCode.HEAD_OF_DEPARTMENT,
      });
      res.status(201).json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.delete('/api/v1/grad-studies/enrollments/:enrollmentId', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const enrollmentRow = db
        .prepare(
          `SELECT ce.id, ce.student_id, p.department_id, d.college_id
           FROM course_enrollments ce
           JOIN students s ON s.id = ce.student_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE ce.id = ?`
        )
        .get(req.params.enrollmentId) as
        | { id: string; student_id: string; department_id: string; college_id: string }
        | undefined;

      if (!enrollmentRow) {
        res.status(404).json({
          error: 'ENROLLMENT_NOT_FOUND',
          messageAr: 'سجل تسجيل المقرر غير موجود.',
          messageEn: 'Course enrollment record not found.',
        });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== enrollmentRow.student_id
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'غير مسموح بإسقاط مقررات لطالب آخر.',
          messageEn: 'Cannot drop courses for another student.',
        });
        return;
      }

      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: enrollmentRow.department_id,
        collegeId: enrollmentRow.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'DELETE',
        [
          RoleCode.GRAD_REGISTRAR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRADUATE_STUDENT,
        ],
        scopeTarget,
        'COURSE_REGISTER'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
      const out = rulesService.dropCourseEnrollment({
        enrollmentId: enrollmentRow.id,
        reason,
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });
      res.json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // ============================================================
  // 2B. Smart Attendance Module (Rotating QR, Roster, Decree 501 Sync & Excuses)
  // ============================================================
  const ATTENDANCE_STAFF_ROLES: RoleCode[] = [
    RoleCode.COURSE_INSTRUCTOR,
    RoleCode.HEAD_OF_DEPARTMENT,
  ];
  const ATTENDANCE_READ_ROLES: RoleCode[] = [
    ...ATTENDANCE_STAFF_ROLES,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.SYSTEM_ADMIN,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
  ];

  const resolveCourseScopeTarget = (
    actor: AuthenticatedActor,
    ctx: { id: string; departmentId: string; collegeId: string }
  ) =>
    resolveEffectiveScopeTarget(actor, {
      courseId: ctx.id,
      departmentId: ctx.departmentId,
      collegeId: ctx.collegeId,
    });

  app.get('/api/v1/grad-studies/attendance/courses', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', ATTENDANCE_READ_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      res.json({
        courses: attendanceService.listAttendanceCourses(actor),
        policy: getAcademicParameters(db),
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/attendance/courses/:courseId/sessions',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = attendanceService.getCourseMeta(req.params.courseId);
        const check = checkRbacAndScope(
          actor,
          'GET',
          ATTENDANCE_READ_ROLES,
          resolveCourseScopeTarget(actor, course)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const termCode =
          typeof req.query.termCode === 'string' && req.query.termCode.trim()
            ? req.query.termCode.trim()
            : undefined;
        const sectionCode =
          typeof req.query.sectionCode === 'string' && req.query.sectionCode.trim()
            ? req.query.sectionCode.trim()
            : undefined;
        res.json({
          course,
          sessions: attendanceService.listCourseSessions(course.id, termCode, sectionCode),
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/attendance/courses/:courseId/enrollments/:enrollmentId/section',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = attendanceService.getCourseMeta(req.params.courseId);
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const rawSection = typeof req.body?.sectionCode === 'string' ? req.body.sectionCode : '';
        const result = attendanceService.updateEnrollmentSection({
          courseId: course.id,
          enrollmentId: req.params.enrollmentId,
          sectionCode: rawSection,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/attendance/sessions', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const {
        courseId,
        termCode,
        sectionCode,
        sessionType,
        topicAr,
        topicEn,
        lateGraceMinutes,
        qrDurationMinutes,
      } = req.body ?? {};
      if (typeof courseId !== 'string' || !courseId.trim()) {
        res.status(400).json({
          error: 'COURSE_ID_REQUIRED',
          messageAr: 'يرجى تحديد المقرر الدراسي.',
          messageEn: 'Course ID is required.',
        });
        return;
      }
      const course = attendanceService.getCourseMeta(courseId.trim());
      const check = checkRbacAndScope(
        actor,
        'POST',
        ATTENDANCE_STAFF_ROLES,
        resolveCourseScopeTarget(actor, course),
        'ATTENDANCE_SESSION_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const resolvedTerm =
        typeof termCode === 'string' && termCode.trim()
          ? termCode.trim()
          : (termService.getCurrentActiveTerm()?.label_ar ?? '');
      if (!resolvedTerm) {
        throw new Decree501Error(
          400,
          'TERM_REQUIRED',
          'يرجى تحديد الفصل الدراسي لجلسة الحضور أو تفعيل فصل حالي في التقويم الأكاديمي.',
          'Term code is required or an active academic term must be set.'
        );
      }

      termService.assertTermWindowOpen({
        termCode: resolvedTerm,
        windowType: 'ATTENDANCE_MANAGE',
        targetId: course.id,
        requireCataloguedTerm: true,
      });

      const detail = attendanceService.openSession({
        courseId: course.id,
        termCode: resolvedTerm,
        sectionCode: typeof sectionCode === 'string' ? sectionCode : undefined,
        sessionType: sessionType || 'LECTURE',
        topicAr: typeof topicAr === 'string' ? topicAr : undefined,
        topicEn: typeof topicEn === 'string' ? topicEn : undefined,
        lateGraceMinutes:
          lateGraceMinutes !== undefined ? Number(lateGraceMinutes) : undefined,
        qrDurationMinutes:
          qrDurationMinutes !== undefined ? Number(qrDurationMinutes) : undefined,
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });

      res.status(201).json(detail);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/attendance/sessions/:sessionId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'GET',
          ATTENDANCE_READ_ROLES,
          resolveCourseScopeTarget(actor, course)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        res.json(attendanceService.getSessionDetail(sess.id));
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/token',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'GET',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const tokenPayload = await attendanceService.getRotatingToken(sess.id);
        res.json(tokenPayload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/stream',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'GET',
          ATTENDANCE_READ_ROLES,
          resolveCourseScopeTarget(actor, course)
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
        res.setHeader('Cache-Control', 'no-cache, no-transform');
        res.setHeader('Connection', 'keep-alive');
        res.setHeader('X-Accel-Buffering', 'no');
        res.flushHeaders?.();

        let subs = attendanceStreamClients.get(sess.id);
        if (!subs) {
          subs = new Set<Response>();
          attendanceStreamClients.set(sess.id, subs);
        }
        subs.add(res);

        res.write(
          `event: connected\ndata: ${JSON.stringify({
            sessionId: sess.id,
            connectedAt: new Date().toISOString(),
          })}\n\n`
        );

        const heartbeat = setInterval(() => {
          try {
            res.write(`: heartbeat ${Date.now()}\n\n`);
          } catch {
            clearInterval(heartbeat);
          }
        }, 20_000);

        req.on('close', () => {
          clearInterval(heartbeat);
          const current = attendanceStreamClients.get(sess.id);
          if (current) {
            current.delete(res);
            if (current.size === 0) {
              attendanceStreamClients.delete(sess.id);
            }
          }
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/checkin-qr',
    authGuard,
    attendanceCheckinLimiter.middleware(),
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      let checkinLockKey = '';
      try {
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.GRADUATE_STUDENT],
          undefined,
          'ATTENDANCE_CHECKIN'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        if (!actor.linkedStudentId) {
          res.status(403).json({
            error: 'STUDENT_PROFILE_REQUIRED',
            messageAr: 'حسابك غير مرتبط بملف طالب دراسات عليا.',
            messageEn: 'Account is not linked to a graduate student profile.',
          });
          return;
        }

        const { sessionId, qrToken, sixDigitCode } = req.body ?? {};
        const cleanSessionId = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim() : undefined;
        checkinLockKey = `${actor.userId}:${cleanSessionId || 'qr'}`;
        if (attendanceCheckinFailureTracker.isBlocked(checkinLockKey)) {
          res.status(429).json({
            error: 'ATTENDANCE_CHECKIN_LOCKED',
            messageAr: 'تم تعليق محاولات تسجيل الحضور مؤقتاً لكثرة الرموز غير الصحيحة. يرجى مراجعة أستاذ المقرر أو المحاولة بعد 5 دقائق.',
            messageEn: 'Attendance check-in temporarily locked due to repeated invalid codes. Please try again in 5 minutes or ask the instructor.',
          });
          return;
        }

        const out = attendanceService.studentSelfCheckIn({
          studentId: actor.linkedStudentId,
          sessionId: cleanSessionId,
          qrToken: typeof qrToken === 'string' ? qrToken : undefined,
          sixDigitCode: typeof sixDigitCode === 'string' ? sixDigitCode : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        attendanceCheckinFailureTracker.clear(checkinLockKey);

        const detail = attendanceService.getSessionDetail(out.sessionId);
        broadcastAttendanceEvent(out.sessionId, 'record_updated', {
          sessionId: out.sessionId,
          recordId: out.recordId,
          status: out.status,
          detail,
        });

        res.json(out);
      } catch (err) {
        if (
          checkinLockKey &&
          err instanceof Decree501Error &&
          err.code === 'ATTENDANCE_TOKEN_EXPIRED_OR_INVALID'
        ) {
          attendanceCheckinFailureTracker.recordFailure(checkinLockKey);
        }
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/checkin',
    authGuard,
    attendanceCheckinLimiter.middleware(),
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const checkinLockKey = `${actor.userId}:${String(req.params.sessionId || 'qr')}`;
      try {
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.GRADUATE_STUDENT],
          undefined,
          'ATTENDANCE_CHECKIN'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        if (!actor.linkedStudentId) {
          res.status(403).json({
            error: 'STUDENT_PROFILE_REQUIRED',
            messageAr: 'حسابك غير مرتبط بملف طالب دراسات عليا.',
            messageEn: 'Account is not linked to a graduate student profile.',
          });
          return;
        }
        if (attendanceCheckinFailureTracker.isBlocked(checkinLockKey)) {
          res.status(429).json({
            error: 'ATTENDANCE_CHECKIN_LOCKED',
            messageAr: 'تم تعليق محاولات تسجيل الحضور مؤقتاً لكثرة الرموز غير الصحيحة. يرجى مراجعة أستاذ المقرر أو المحاولة بعد 5 دقائق.',
            messageEn: 'Attendance check-in temporarily locked due to repeated invalid codes. Please try again in 5 minutes or ask the instructor.',
          });
          return;
        }

        const { qrToken, sixDigitCode } = req.body ?? {};
        const out = attendanceService.studentSelfCheckIn({
          studentId: actor.linkedStudentId,
          sessionId: req.params.sessionId,
          qrToken: typeof qrToken === 'string' ? qrToken : undefined,
          sixDigitCode: typeof sixDigitCode === 'string' ? sixDigitCode : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        attendanceCheckinFailureTracker.clear(checkinLockKey);

        const detail = attendanceService.getSessionDetail(out.sessionId);
        broadcastAttendanceEvent(out.sessionId, 'record_updated', {
          sessionId: out.sessionId,
          recordId: out.recordId,
          status: out.status,
          detail,
        });

        res.json(out);
      } catch (err) {
        if (err instanceof Decree501Error && err.code === 'ATTENDANCE_TOKEN_EXPIRED_OR_INVALID') {
          attendanceCheckinFailureTracker.recordFailure(checkinLockKey);
        }
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/scan-badge',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const badgeInput =
          typeof req.body?.badgeTokenOrRegNo === 'string'
            ? req.body.badgeTokenOrRegNo
            : typeof req.body?.token === 'string'
              ? req.body.token
              : '';
        const rawOverride = req.body?.overrideStatus;
        const overrideStatus =
          rawOverride === 'PRESENT' || rawOverride === 'LATE' || rawOverride === 'FLAGGED'
            ? rawOverride
            : undefined;
        const scanned = attendanceService.scanStudentBadge({
          sessionId: sess.id,
          badgeTokenOrRegNo: badgeInput,
          overrideStatus,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        const detail = attendanceService.getSessionDetail(sess.id);
        broadcastAttendanceEvent(sess.id, 'record_updated', {
          sessionId: sess.id,
          recordId: scanned.recordId,
          scanned,
          detail,
        });

        res.json({ scanned, detail });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/records/:recordId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const { status, verificationFlag, notes } = req.body ?? {};
        const detail = attendanceService.manualOverrideRecord({
          sessionId: sess.id,
          recordId: req.params.recordId,
          status,
          verificationFlag,
          notes,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        broadcastAttendanceEvent(sess.id, 'record_updated', {
          sessionId: sess.id,
          recordId: req.params.recordId,
          detail,
        });

        res.json(detail);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/confirm-all',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const out = attendanceService.confirmAllPending({
          sessionId: sess.id,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        broadcastAttendanceEvent(sess.id, 'roster_bulk_confirmed', {
          sessionId: sess.id,
          confirmedCount: out.confirmedCount,
          detail: out.detail,
        });

        res.json(out);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/sessions/:sessionId/finalize',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const out = await attendanceService.finalizeSession({
          sessionId: sess.id,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        broadcastAttendanceEvent(sess.id, 'session_finalized', {
          sessionId: sess.id,
          detail: out.detail,
          newlyWarnedStudents: out.newlyWarnedStudents,
          newlyBarredStudents: out.newlyBarredStudents,
          lifecycleUpdates: out.lifecycleUpdates,
        });

        res.json(out);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/attendance/sessions/:sessionId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const sess = attendanceService.getSessionMeta(req.params.sessionId);
        const course = attendanceService.getCourseMeta(sess.courseId);
        const check = checkRbacAndScope(
          actor,
          'DELETE',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, course),
          'ATTENDANCE_SESSION_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
        const out = attendanceService.cancelOpenSession({
          sessionId: sess.id,
          reason,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        broadcastAttendanceEvent(sess.id, 'session_cancelled', {
          sessionId: sess.id,
          courseId: out.courseId,
        });

        res.json(out);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/attendance/excuses', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', [
        ...ATTENDANCE_READ_ROLES,
        RoleCode.GRADUATE_STUDENT,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const courseId =
        typeof req.query.courseId === 'string' && req.query.courseId.trim()
          ? req.query.courseId.trim()
          : undefined;
      const statusRaw =
        typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : 'ALL';
      const status =
        statusRaw === 'PENDING' || statusRaw === 'APPROVED' || statusRaw === 'REJECTED'
          ? statusRaw
          : 'ALL';

      res.json({
        excuses: attendanceService.listExcuseRequests(actor, { courseId, status }),
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/attendance/excuses', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.GRADUATE_STUDENT],
        undefined,
        'ATTENDANCE_CHECKIN'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      if (!actor.linkedStudentId) {
        res.status(403).json({
          error: 'STUDENT_PROFILE_REQUIRED',
          messageAr: 'حسابك غير مرتبط بملف طالب دراسات عليا.',
          messageEn: 'Account is not linked to a graduate student profile.',
        });
        return;
      }

      const {
        attendanceRecordId,
        attendanceRecordIds,
        startDate,
        endDate,
        category,
        details,
        attachmentRef,
        certificate,
      } = req.body ?? {};
      const out = attendanceService.submitExcuseRequest({
        studentId: actor.linkedStudentId,
        attendanceRecordId: typeof attendanceRecordId === 'string' ? attendanceRecordId : undefined,
        attendanceRecordIds: Array.isArray(attendanceRecordIds) ? attendanceRecordIds : undefined,
        startDate: typeof startDate === 'string' ? startDate : null,
        endDate: typeof endDate === 'string' ? endDate : null,
        category: category || 'MEDICAL',
        details: typeof details === 'string' ? details : '',
        attachmentRef: typeof attachmentRef === 'string' ? attachmentRef : null,
        certificate:
          certificate && typeof certificate === 'object' ? certificate : null,
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });

      for (const sessionId of out.affectedSessionIds) {
        try {
          const detail = attendanceService.getSessionDetail(sessionId);
          broadcastAttendanceEvent(sessionId, 'record_updated', {
            sessionId,
            excuseId: out.excuseId,
            detail,
          });
        } catch {
          // Ignore SSE broadcast error if no subscribers
        }
      }

      res.status(201).json(out);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/attendance/excuses/:excuseId/certificate',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', [
          ...ATTENDANCE_READ_ROLES,
          RoleCode.GRADUATE_STUDENT,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const cert = attendanceService.getExcuseCertificate(req.params.excuseId, actor);
        const safeAsciiName = cert.fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
        const forceDownload = req.query.download === '1';

        res.setHeader('Content-Type', cert.mimeType);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Content-Security-Policy', "sandbox; default-src 'none';");
        res.setHeader('Cache-Control', 'private, no-store');
        res.setHeader(
          'Content-Disposition',
          `${forceDownload ? 'attachment' : 'inline'}; filename="${safeAsciiName || 'certificate'}"`
        );
        res.send(cert.buffer);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/excuses/:excuseId/resolve',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const excuseMeta = attendanceService.getExcuseMeta(req.params.excuseId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, {
            id: excuseMeta.courseId,
            departmentId: excuseMeta.departmentId,
            collegeId: excuseMeta.collegeId,
          }),
          'ATTENDANCE_EXCUSE_RESOLVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const { decision, reviewerNotes } = req.body ?? {};
        const out = attendanceService.resolveExcuseRequest({
          excuseId: excuseMeta.id,
          decision,
          reviewerNotes: typeof reviewerNotes === 'string' ? reviewerNotes : null,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        for (const sessionId of out.affectedSessionIds) {
          try {
            const detail = attendanceService.getSessionDetail(sessionId);
            broadcastAttendanceEvent(sessionId, 'record_updated', {
              sessionId,
              excuseId: excuseMeta.id,
              detail,
            });
          } catch {
            // Ignore SSE broadcast error
          }
        }

        res.json(out);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/attendance/excuses/:excuseId/recalculate',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const excuseMeta = attendanceService.getExcuseMeta(req.params.excuseId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ATTENDANCE_STAFF_ROLES,
          resolveCourseScopeTarget(actor, {
            id: excuseMeta.courseId,
            departmentId: excuseMeta.departmentId,
            collegeId: excuseMeta.collegeId,
          }),
          'ATTENDANCE_EXCUSE_RESOLVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const { reviewerNotes } = req.body ?? {};
        const out = attendanceService.resolveExcuseRequest({
          excuseId: excuseMeta.id,
          decision: 'APPROVED',
          reviewerNotes:
            typeof reviewerNotes === 'string' && reviewerNotes.trim()
              ? reviewerNotes
              : 'Recalculated absence status for affected days from Smart Attendance',
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        for (const sessionId of out.affectedSessionIds) {
          try {
            const detail = attendanceService.getSessionDetail(sessionId);
            broadcastAttendanceEvent(sessionId, 'record_updated', {
              sessionId,
              excuseId: excuseMeta.id,
              detail,
            });
          } catch {
            // Ignore SSE broadcast error
          }
        }

        res.json(out);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/attendance',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const studentId = req.params.studentId;
        if (
          getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
          actor.linkedStudentId !== studentId
        ) {
          res.status(403).json({
            error: 'STUDENT_ISOLATION',
            messageAr: 'لا يمكن الاطلاع على سجل حضور طالب آخر.',
            messageEn: 'Cannot inspect another student attendance profile.',
          });
          return;
        }

        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;
        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const stuThesisId = resolveStudentLatestThesisId(studentId);
        if (
          !getActorAccessScopeHelper(actor).isInScope({
            studentId,
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
            thesisId: stuThesisId,
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بالاطلاع على سجل حضور طالب خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: student falls outside your assigned academic scope.',
          });
          return;
        }

        res.json(attendanceService.getStudentAttendanceOverview(studentId));
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/grades', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rows = db
      .prepare(
        `SELECT g.id as grade_id, ce.id as enrollment_id, ce.student_id,
                s.registration_no as student_reg_no, s.financial_hold,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                c.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                ce.course_id, c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                c.credits, c.is_remedial, ce.term_code, ce.attempt_number, ce.is_retake_for_improvement,
                ce.absence_percentage, ce.has_approved_excuse, ce.is_barred_from_exam,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status, g.locked_at, g.decree_ref
         FROM grades g
         JOIN course_enrollments ce ON ce.id = g.enrollment_id
         JOIN courses c ON c.id = ce.course_id
         JOIN departments d ON d.id = c.department_id
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         ORDER BY g.status ASC, c.code ASC, s.registration_no ASC`
      )
      .all() as Record<string, unknown>[];

    const isStudentRole = getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT;
    const { isInScope } = getActorAccessScopeHelper(actor);
    const filtered = rows.filter((r) =>
      isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
        courseId: String(r.course_id),
      })
    );

    const academicParams = getAcademicParameters(db);
    const petitionMap = attendanceService.getEnrollmentPetitionMap(
      filtered.map((g) => String(g.enrollment_id))
    );

    res.json({
      grades: filtered.map((g) => {
        const mask =
          isStudentRole &&
          academicParams.enforceFinancialHoldMasking &&
          Number(g.financial_hold) === 1;
        const isPassed = g.is_passed === null ? null : Number(g.is_passed) === 1;
        const isRemedial = Number(g.is_remedial) === 1;
        const isBarredFromExam = Number(g.is_barred_from_exam) === 1;
        const totalScore = mask ? ('MASKED_FINANCIAL_HOLD' as const) : Number(g.total_score);
        const status = String(g.status);
        const enrollmentId = String(g.enrollment_id);
        return {
          gradeId: String(g.grade_id),
          enrollmentId,
          studentId: String(g.student_id),
          studentRegNo: String(g.student_reg_no),
          studentNameAr: String(g.student_name_ar),
          studentNameEn: String(g.student_name_en),
          departmentId: String(g.department_id),
          departmentNameAr: String(g.department_name_ar),
          departmentNameEn: String(g.department_name_en),
          collegeId: String(g.college_id),
          courseId: String(g.course_id),
          courseCode: String(g.course_code),
          courseTitleAr: String(g.course_title_ar),
          courseTitleEn: String(g.course_title_en),
          credits: Number(g.credits),
          isRemedial,
          termCode: String(g.term_code),
          attemptNumber: Number(g.attempt_number),
          isRetakeForImprovement: Number(g.is_retake_for_improvement) === 1,
          absencePercentage: Number(g.absence_percentage),
          hasApprovedExcuse: Number(g.has_approved_excuse) === 1,
          isBarredFromExam,
          midtermScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.midterm_score),
          researchActivity: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.research_activity),
          finalExamScore: mask ? 'MASKED_FINANCIAL_HOLD' : Number(g.final_exam_score),
          totalScore,
          gradeLabelAr: mask ? 'محجوب لوجود حجز مالي' : String(g.grade_label_ar),
          gradeLabelEn: mask ? 'MASKED_FINANCIAL_HOLD' : String(g.grade_label_en),
          letterGrade: computeLetterGrade({
            totalScore,
            isPassed,
            isRemedial,
            isBarredFromExam,
            status,
            thresholds: academicParams,
          }).code,
          isPassed,
          status,
          lockedAt: g.locked_at ? String(g.locked_at) : null,
          decreeRef: g.decree_ref ? String(g.decree_ref) : null,
          attendancePetitions: petitionMap.get(enrollmentId) ?? [],
        };
      }),
    });
  });

  app.put(
    '/api/v1/grad-studies/enrollments/:enrollmentId/grade',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const enrollmentId = req.params.enrollmentId;
        const ctx = db
          .prepare('SELECT course_id FROM course_enrollments WHERE id = ?')
          .get(enrollmentId) as { course_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({ error: 'ENROLLMENT_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'PUT',
          [RoleCode.COURSE_INSTRUCTOR],
          { level: ScopeLevel.COURSE, targetId: ctx.course_id },
          'GRADE_ENTRY_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = rulesService.evaluateAndSaveGrade({
          enrollmentId,
          midtermScore: parseFiniteNumber(req.body?.midtermScore, 0),
          researchActivity: parseFiniteNumber(req.body?.researchActivity, 0),
          finalExamScore: parseFiniteNumber(req.body?.finalExamScore, 0),
          absencePercentage: parseFiniteNumber(req.body?.absencePercentage, 0),
          hasApprovedExcuse: Boolean(req.body?.hasApprovedExcuse),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/enrollments/:enrollmentId/attendance-verification',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const enrollmentId = req.params.enrollmentId;
        const ctx = db
          .prepare('SELECT course_id FROM course_enrollments WHERE id = ?')
          .get(enrollmentId) as { course_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({
            error: 'ENROLLMENT_NOT_FOUND',
            messageAr: 'تسجيل الطالب في هذا المقرر غير موجود.',
            messageEn: 'Course enrollment not found.',
          });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COURSE_INSTRUCTOR],
          { level: ScopeLevel.COURSE, targetId: ctx.course_id },
          'GRADE_ENTRY_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        if (typeof req.body?.excused !== 'boolean') {
          res.status(400).json({
            error: 'INVALID_PAYLOAD',
            messageAr: 'يجب تحديد حالة التحقق من العذر (excused: true/false).',
            messageEn: 'Boolean excused flag is required.',
          });
          return;
        }

        const result = attendanceService.verifyEnrollmentExcuseFromGradeConsole({
          enrollmentId,
          excused: req.body.excused,
          reviewerNotes:
            typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes : null,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        for (const sessionId of result.affectedSessionIds) {
          try {
            const detail = attendanceService.getSessionDetail(sessionId);
            broadcastAttendanceEvent(sessionId, 'record_updated', {
              sessionId,
              enrollmentId,
              detail,
            });
          } catch {
            // Ignore SSE broadcast errors when no stream subscribers exist
          }
        }

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/grades/:gradeId/submit', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const ctx = db
        .prepare(
          `SELECT ce.course_id FROM grades g JOIN course_enrollments ce ON ce.id = g.enrollment_id WHERE g.id = ?`
        )
        .get(req.params.gradeId) as { course_id: string } | undefined;
      if (!ctx) {
        res.status(404).json({ error: 'GRADE_NOT_FOUND' });
        return;
      }

      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.COURSE_INSTRUCTOR],
        { level: ScopeLevel.COURSE, targetId: ctx.course_id },
        'GRADE_ENTRY_SUBMIT'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const submitResult = gradeWorkflow.submitByInstructor(
        req.params.gradeId,
        actor.userId,
        actor.activeRole,
        req.ip
      );
      publishWorkflowEvent({ eventType: 'GRADE_SUBMITTED', courseId: ctx.course_id });
      res.json(submitResult);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/grades/:gradeId/approve-dept',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT c.department_id
             FROM grades g
             JOIN course_enrollments ce ON ce.id = g.enrollment_id
             JOIN courses c ON c.id = ce.course_id
             WHERE g.id = ?`
          )
          .get(req.params.gradeId) as { department_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({ error: 'GRADE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.HEAD_OF_DEPARTMENT],
          { level: ScopeLevel.DEPARTMENT, targetId: ctx.department_id },
          'GRADE_DEPT_APPROVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_DEPT_APPROVE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const approveResult = gradeWorkflow.approveByDepartment(
          req.params.gradeId,
          actor.userId,
          actor.activeRole,
          req.ip
        );
        publishWorkflowEvent({ eventType: 'GRADE_DEPT_APPROVED', departmentId: ctx.department_id });
        res.json(approveResult);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/grades/:gradeId/lock-college',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT d.college_id
             FROM grades g
             JOIN course_enrollments ce ON ce.id = g.enrollment_id
             JOIN courses c ON c.id = ce.course_id
             JOIN departments d ON d.id = c.department_id
             WHERE g.id = ?`
          )
          .get(req.params.gradeId) as { college_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({ error: 'GRADE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
          { level: ScopeLevel.COLLEGE, targetId: ctx.college_id },
          'GRADE_COLLEGE_LOCK'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_COLLEGE_LOCK');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const decreeRef = String(req.body?.decreeRef ?? '');
        const lockResult = gradeWorkflow.lockByCollegeDean(
          req.params.gradeId,
          decreeRef,
          actor.userId,
          actor.activeRole,
          req.ip
        );
        publishWorkflowEvent({ eventType: 'GRADE_LOCKED', collegeId: ctx.college_id });
        res.json(lockResult);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // Batch Course-Level Score Entry & Certification Endpoints (All Students in Course Together)
  app.put(
    '/api/v1/grad-studies/courses/:courseId/grades/batch',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = db
          .prepare('SELECT id FROM courses WHERE id = ?')
          .get(req.params.courseId) as { id: string } | undefined;
        if (!course) {
          res.status(404).json({ error: 'COURSE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'PUT',
          [RoleCode.COURSE_INSTRUCTOR],
          { level: ScopeLevel.COURSE, targetId: course.id },
          'GRADE_ENTRY_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
        const entries = rawEntries.map((item: Record<string, unknown>) => ({
          enrollmentId: String(item?.enrollmentId ?? ''),
          midtermScore: Number(item?.midtermScore ?? 0),
          researchActivity: Number(item?.researchActivity ?? 0),
          finalExamScore: Number(item?.finalExamScore ?? 0),
          absencePercentage: Number(item?.absencePercentage ?? 0),
          hasApprovedExcuse: Boolean(item?.hasApprovedExcuse),
        }));

        res.json(
          gradeWorkflow.batchEvaluateCourseGrades({
            courseId: course.id,
            entries,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/courses/:courseId/grades/submit',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = db
          .prepare('SELECT id FROM courses WHERE id = ?')
          .get(req.params.courseId) as { id: string } | undefined;
        if (!course) {
          res.status(404).json({ error: 'COURSE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COURSE_INSTRUCTOR],
          { level: ScopeLevel.COURSE, targetId: course.id },
          'GRADE_ENTRY_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const termCode =
          typeof req.body?.termCode === 'string' && req.body.termCode.trim()
            ? req.body.termCode.trim()
            : undefined;
        res.json(
          gradeWorkflow.submitCourseByInstructor({
            courseId: course.id,
            termCode,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/courses/:courseId/grades/approve-dept',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = db
          .prepare('SELECT id, department_id FROM courses WHERE id = ?')
          .get(req.params.courseId) as { id: string; department_id: string } | undefined;
        if (!course) {
          res.status(404).json({ error: 'COURSE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.HEAD_OF_DEPARTMENT],
          { level: ScopeLevel.DEPARTMENT, targetId: course.department_id },
          'GRADE_DEPT_APPROVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_DEPT_APPROVE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const termCode =
          typeof req.body?.termCode === 'string' && req.body.termCode.trim()
            ? req.body.termCode.trim()
            : undefined;
        res.json(
          gradeWorkflow.approveCourseByDepartment({
            courseId: course.id,
            termCode,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/courses/:courseId/grades/lock-college',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const course = db
          .prepare(
            `SELECT c.id, d.college_id
             FROM courses c
             JOIN departments d ON d.id = c.department_id
             WHERE c.id = ?`
          )
          .get(req.params.courseId) as { id: string; college_id: string } | undefined;
        if (!course) {
          res.status(404).json({ error: 'COURSE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
          { level: ScopeLevel.COLLEGE, targetId: course.college_id },
          'GRADE_COLLEGE_LOCK'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_COLLEGE_LOCK');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const decreeRef = String(req.body?.decreeRef ?? '');
        const termCode =
          typeof req.body?.termCode === 'string' && req.body.termCode.trim()
            ? req.body.termCode.trim()
            : undefined;
        res.json(
          gradeWorkflow.lockCourseByCollegeDean({
            courseId: course.id,
            termCode,
            decreeRef,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/grade-overrides', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', [
        RoleCode.COURSE_INSTRUCTOR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
        RoleCode.SYSTEM_ADMIN,
      ]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const courseId =
        typeof req.query.courseId === 'string' && req.query.courseId.trim()
          ? req.query.courseId.trim()
          : undefined;
      const departmentId =
        typeof req.query.departmentId === 'string' && req.query.departmentId.trim()
          ? req.query.departmentId.trim()
          : undefined;
      const status =
        typeof req.query.status === 'string' && req.query.status.trim()
          ? req.query.status.trim()
          : undefined;

      const requests = gradeWorkflow.listGradeOverrideRequests(actor, {
        courseId,
        departmentId,
        status,
      });
      res.json({ requests });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/grades/:gradeId/override-request',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT ce.course_id, c.department_id
             FROM grades g
             JOIN course_enrollments ce ON ce.id = g.enrollment_id
             JOIN courses c ON c.id = ce.course_id
             WHERE g.id = ?`
          )
          .get(req.params.gradeId) as { course_id: string; department_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'GRADE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COURSE_INSTRUCTOR],
          { level: ScopeLevel.COURSE, targetId: ctx.course_id },
          'GRADE_ENTRY_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_ENTRY_SUBMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const parseOptionalScore = (raw: unknown): number | null => {
          if (raw === undefined || raw === null || raw === '') return null;
          const num = Number(raw);
          return num;
        };

        const result = gradeWorkflow.requestGradeOverride({
          gradeId: req.params.gradeId,
          reason: String(req.body?.reason ?? ''),
          proposedMidtermScore: parseOptionalScore(req.body?.proposedMidtermScore),
          proposedResearchActivity: parseOptionalScore(req.body?.proposedResearchActivity),
          proposedFinalExamScore: parseOptionalScore(req.body?.proposedFinalExamScore),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        publishWorkflowEvent({
          eventType: 'GRADE_OVERRIDE_REQUESTED',
          courseId: ctx.course_id,
          departmentId: ctx.department_id,
        });

        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/grade-overrides/:requestId/resolve',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT gor.department_id, gor.course_id, d.college_id
             FROM grade_override_requests gor
             JOIN departments d ON d.id = gor.department_id
             WHERE gor.id = ?`
          )
          .get(req.params.requestId) as
          | { department_id: string; course_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({
            error: 'OVERRIDE_REQUEST_NOT_FOUND',
            messageAr: 'طلب تعديل الدرجة غير موجود.',
            messageEn: 'Grade override request not found.',
          });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.HEAD_OF_DEPARTMENT],
          { level: ScopeLevel.DEPARTMENT, targetId: ctx.department_id },
          'GRADE_DEPT_APPROVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_DEPT_APPROVE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const decisionRaw = String(req.body?.decision ?? '').trim().toUpperCase();
        if (decisionRaw !== 'APPROVED' && decisionRaw !== 'REJECTED') {
          res.status(400).json({
            error: 'INVALID_OVERRIDE_DECISION',
            messageAr: 'يجب تحديد القرار (APPROVED أو REJECTED).',
            messageEn: 'Decision must be APPROVED or REJECTED.',
          });
          return;
        }

        const result = gradeWorkflow.resolveGradeOverrideRequest({
          requestId: req.params.requestId,
          decision: decisionRaw,
          reviewerNotes:
            typeof req.body?.reviewerNotes === 'string' ? req.body.reviewerNotes : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        publishWorkflowEvent({
          eventType: 'GRADE_OVERRIDE_RESOLVED',
          courseId: ctx.course_id,
          departmentId: ctx.department_id,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/grades/:gradeId/open-review',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT d.college_id
             FROM grades g
             JOIN course_enrollments ce ON ce.id = g.enrollment_id
             JOIN courses c ON c.id = ce.course_id
             JOIN departments d ON d.id = c.department_id
             WHERE g.id = ?`
          )
          .get(req.params.gradeId) as { college_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({ error: 'GRADE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.COLLEGE_DEAN_GRAD_CHAIR, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
          resolveEffectiveScopeTarget(actor, { collegeId: ctx.college_id }),
          'GRADE_REVIEW_OPEN'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_REVIEW_OPEN');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const requestRef = String(req.body?.requestRef ?? '');
        res.json(
          gradeWorkflow.openObjectiveReview(
            req.params.gradeId,
            requestRef,
            actor.userId,
            actor.activeRole,
            req.ip
          )
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/grades/:gradeId/commit-review',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT d.college_id
             FROM grades g
             JOIN course_enrollments ce ON ce.id = g.enrollment_id
             JOIN courses c ON c.id = ce.course_id
             JOIN departments d ON d.id = c.department_id
             WHERE g.id = ?`
          )
          .get(req.params.gradeId) as { college_id: string } | undefined;
        if (!ctx) {
          res.status(404).json({ error: 'GRADE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.GRADE_REVIEW_COMMITTEE],
          { level: ScopeLevel.COLLEGE, targetId: ctx.college_id },
          'GRADE_REVIEW_COMMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADE_REVIEW_COMMIT');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        res.json(
          gradeWorkflow.commitObjectiveReviewDecision({
            gradeId: req.params.gradeId,
            newFinalExamScore: parseFiniteNumber(req.body?.newFinalExamScore),
            committeeReportRef: String(req.body?.committeeReportRef ?? ''),
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/lifecycle',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const studentId = req.params.studentId;
      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب الاطلاع على السجل المرحلي لطالب آخر.',
          messageEn: 'Students can only inspect their own lifecycle timeline.',
        });
        return;
      }
      const stuScopeRow = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;
      if (stuScopeRow) {
        const { isInScope } = getActorAccessScopeHelper(actor);
        if (
          !isInScope({
            studentId: stuScopeRow.id,
            departmentId: stuScopeRow.department_id,
            collegeId: stuScopeRow.college_id,
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_ISOLATION_VIOLATION',
            messageAr: 'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
            messageEn: 'Hierarchical scope isolation: student is outside your assigned scope.',
          });
          return;
        }
      }
      const transitions = db
        .prepare(
          `SELECT t.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
           FROM student_state_transitions t
           JOIN users u ON u.id = t.actor_user_id
           WHERE t.student_id = ?
           ORDER BY t.created_at DESC`
        )
        .all(studentId) as Record<string, unknown>[];

      const thesisRow = db
        .prepare(
          `SELECT t.*, ev.full_name_ar as midterm_eval_by_name_ar, ev.full_name_en as midterm_eval_by_name_en
           FROM theses t
           LEFT JOIN users ev ON ev.id = t.midterm_eval_by_user_id
           WHERE t.student_id = ?`
        )
        .get(studentId) as Record<string, unknown> | undefined;

      let thesis = null;
      if (thesisRow) {
        const supervisors = db
          .prepare(
            `SELECT sa.id, u.full_name_ar as name_ar, u.full_name_en as name_en,
                    u.academic_rank_ar, u.academic_rank_en, sa.role_type
             FROM supervisor_assignments sa
             JOIN users u ON u.id = sa.supervisor_user_id
             WHERE sa.thesis_id = ?`
          )
          .all(String(thesisRow.id)) as Record<string, unknown>[];

        const periodicReports = db
          .prepare('SELECT * FROM periodic_reports WHERE thesis_id = ? ORDER BY submitted_at DESC')
          .all(String(thesisRow.id)) as Record<string, unknown>[];

        const defenseCommittee = db
          .prepare('SELECT * FROM defense_committee_members WHERE thesis_id = ?')
          .all(String(thesisRow.id)) as Record<string, unknown>[];

        thesis = {
          id: String(thesisRow.id),
          studentId: String(thesisRow.student_id),
          titleAr: String(thesisRow.title_ar),
          titleEn: String(thesisRow.title_en),
          proposalApprovedAt: thesisRow.proposal_approved_at
            ? String(thesisRow.proposal_approved_at)
            : null,
          plagiarismPct: thesisRow.plagiarism_pct !== null ? Number(thesisRow.plagiarism_pct) : null,
          isReadyForDefense: Number(thesisRow.is_ready_for_defense) === 1,
          defenseDate: thesisRow.defense_date ? String(thesisRow.defense_date) : null,
          defenseVenue: thesisRow.defense_venue ? String(thesisRow.defense_venue) : null,
          defenseNotes: thesisRow.defense_notes ? String(thesisRow.defense_notes) : null,
          revisionsCompletedAt: thesisRow.revisions_completed_at
            ? String(thesisRow.revisions_completed_at)
            : null,
          revisionsDecreeRef: thesisRow.revisions_decree_ref
            ? String(thesisRow.revisions_decree_ref)
            : null,
          verdict: thesisRow.verdict ? String(thesisRow.verdict) : null,
          decreeRef: thesisRow.decree_ref ? String(thesisRow.decree_ref) : null,
          midtermEvalStatus: thesisRow.midterm_eval_status
            ? String(thesisRow.midterm_eval_status)
            : 'PENDING',
          midtermEvalScore:
            thesisRow.midterm_eval_score !== null && thesisRow.midterm_eval_score !== undefined
              ? Number(thesisRow.midterm_eval_score)
              : null,
          midtermEvalDate: thesisRow.midterm_eval_date ? String(thesisRow.midterm_eval_date) : null,
          midtermEvalDecreeRef: thesisRow.midterm_eval_decree_ref
            ? String(thesisRow.midterm_eval_decree_ref)
            : null,
          midtermEvalRemarksAr: thesisRow.midterm_eval_remarks_ar
            ? String(thesisRow.midterm_eval_remarks_ar)
            : null,
          midtermEvalRemarksEn: thesisRow.midterm_eval_remarks_en
            ? String(thesisRow.midterm_eval_remarks_en)
            : null,
          midtermEvalByNameAr: thesisRow.midterm_eval_by_name_ar
            ? String(thesisRow.midterm_eval_by_name_ar)
            : null,
          midtermEvalByNameEn: thesisRow.midterm_eval_by_name_en
            ? String(thesisRow.midterm_eval_by_name_en)
            : null,
          supervisors: supervisors.map((sp) => ({
            id: String(sp.id),
            nameAr: String(sp.name_ar),
            nameEn: String(sp.name_en),
            academicRankAr: String(sp.academic_rank_ar),
            academicRankEn: String(sp.academic_rank_en),
            roleType: sp.role_type,
          })),
          periodicReports: periodicReports.map((pr) => ({
            id: String(pr.id),
            reportTerm: String(pr.report_term),
            completionPct: Number(pr.completion_pct),
            isSatisfactory: Number(pr.is_satisfactory) === 1,
            remarksAr: String(pr.remarks_ar),
            remarksEn: String(pr.remarks_en),
            submittedAt: String(pr.submitted_at),
          })),
          defenseCommittee: defenseCommittee.map((dc) => ({
            id: String(dc.id),
            memberNameAr: String(dc.member_name_ar),
            memberNameEn: String(dc.member_name_en),
            affiliationAr: String(dc.affiliation_ar),
            affiliationEn: String(dc.affiliation_en),
            roleLabel: dc.role_label,
            expiresAt: dc.expires_at ? String(dc.expires_at) : null,
          })),
        };
      }

      res.json({
        transitions: transitions.map((t) => ({
          id: String(t.id),
          studentId: String(t.student_id),
          fromState: String(t.from_state),
          toState: String(t.to_state),
          eventName: String(t.event_name),
          decreeRef: t.decree_ref ? String(t.decree_ref) : null,
          notes: t.notes ? String(t.notes) : null,
          actorNameAr: String(t.actor_name_ar),
          actorNameEn: String(t.actor_name_en),
          actorRole: String(t.actor_role),
          createdAt: String(t.created_at),
        })),
        thesis,
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/transitions',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = req.params.studentId;
        const ctx = db
          .prepare(
            `SELECT p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { department_id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
          thesisId: resolveStudentLatestThesisId(studentId),
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.DEFENSE_COMMITTEE,
          ],
          scopeCheck,
          'LIFECYCLE_TRANSITION'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = lifecycleService.transitionState({
          studentId,
          eventName: String(req.body?.eventName ?? ''),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          decreeRef: req.body?.decreeRef ? String(req.body.decreeRef) : undefined,
          notes: req.body?.notes ? String(req.body.notes) : undefined,
          ipAddress: req.ip,
        });

        const criticalEventMap: Record<string, CriticalLifecycleNotificationEvent> = {
          SCHEDULE_DEFENSE: 'DEFENSE_SCHEDULED',
          AWARD_DEGREE: 'DEGREE_AWARDED',
          TRIGGER_ACADEMIC_DISMISSAL: 'ACADEMIC_WARNING',
        };
        const notifEvent = criticalEventMap[String(req.body?.eventName ?? '')];
        if (notifEvent) {
          void notificationService
            .notifyCriticalLifecycleEvent({
              studentId,
              eventType: notifEvent,
              decreeRef: req.body?.decreeRef ? String(req.body.decreeRef) : null,
              notes: req.body?.notes ? String(req.body.notes) : null,
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              ipAddress: req.ip,
            })
            .catch((err) => console.error('Background WhatsApp lifecycle notification failed:', err));
        }

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/batch-transition',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const allowedRoles = [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.DEFENSE_COMMITTEE,
        ];

        const topCheck = checkRbacAndScope(
          actor,
          'POST',
          allowedRoles,
          undefined,
          'LIFECYCLE_TRANSITION'
        );
        if (!topCheck.allowed) {
          res.status(topCheck.status).json(topCheck);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const rawIds: unknown[] = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
        const studentIds: string[] = Array.from(
          new Set<string>(
            rawIds
              .filter((id): id is string => typeof id === 'string')
              .map((id) => id.trim())
              .filter(Boolean)
          )
        );
        const eventName =
          typeof req.body?.eventName === 'string' ? req.body.eventName.trim() : '';
        const decreeRef =
          typeof req.body?.decreeRef === 'string' && req.body.decreeRef.trim()
            ? req.body.decreeRef.trim().slice(0, 120)
            : undefined;
        const notes =
          typeof req.body?.notes === 'string' && req.body.notes.trim()
            ? req.body.notes.trim().slice(0, 500)
            : undefined;

        if (studentIds.length === 0 || studentIds.length > 50 || !eventName) {
          res.status(400).json({
            error: 'INVALID_BATCH_PAYLOAD',
            messageAr: 'يرجى تحديد طالب واحد على الأقل (حد أقصى 50) واختيار إجراء انتقال صالح.',
            messageEn: 'Provide 1 to 50 studentIds and a valid lifecycle eventName.',
          });
          return;
        }

        const criticalEventMap: Record<string, CriticalLifecycleNotificationEvent> = {
          SCHEDULE_DEFENSE: 'DEFENSE_SCHEDULED',
          AWARD_DEGREE: 'DEGREE_AWARDED',
          TRIGGER_ACADEMIC_DISMISSAL: 'ACADEMIC_WARNING',
        };

        const ctxStmt = db.prepare(
          `SELECT s.id, s.registration_no, u.full_name_ar, u.full_name_en, p.department_id, d.college_id
           FROM students s
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        );

        const results: Array<{
          studentId: string;
          registrationNo: string;
          fullNameAr: string;
          fullNameEn: string;
          ok: boolean;
          fromState?: string;
          toState?: string;
          auditLogId?: string;
          errorCode?: string;
          messageAr?: string;
          messageEn?: string;
        }> = [];
        const itemAuditLogIds: string[] = [];

        for (const studentId of studentIds) {
          const ctx = ctxStmt.get(studentId) as
            | {
                id: string;
                registration_no: string;
                full_name_ar: string;
                full_name_en: string;
                department_id: string;
                college_id: string;
              }
            | undefined;

          if (!ctx) {
            results.push({
              studentId,
              registrationNo: '—',
              fullNameAr: studentId,
              fullNameEn: studentId,
              ok: false,
              errorCode: 'STUDENT_NOT_FOUND',
              messageAr: 'ملف الطالب غير موجود.',
              messageEn: 'Student record not found.',
            });
            continue;
          }

          const scopeCheck = resolveEffectiveScopeTarget(actor, {
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
            thesisId: resolveStudentLatestThesisId(studentId),
          });

          const itemCheck = checkRbacAndScope(
            actor,
            'POST',
            allowedRoles,
            scopeCheck,
            'LIFECYCLE_TRANSITION'
          );

          if (!itemCheck.allowed) {
            results.push({
              studentId,
              registrationNo: ctx.registration_no,
              fullNameAr: ctx.full_name_ar,
              fullNameEn: ctx.full_name_en,
              ok: false,
              errorCode: itemCheck.code,
              messageAr: itemCheck.messageAr,
              messageEn: itemCheck.messageEn,
            });
            continue;
          }

          try {
            const transitionRes = lifecycleService.transitionState({
              studentId,
              eventName,
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              decreeRef,
              notes,
              ipAddress: req.ip,
            });

            const notifEvent = criticalEventMap[eventName];
            if (notifEvent) {
              void notificationService
                .notifyCriticalLifecycleEvent({
                  studentId,
                  eventType: notifEvent,
                  decreeRef: decreeRef ?? null,
                  notes: notes ?? null,
                  actorUserId: actor.userId,
                  actorRole: actor.activeRole,
                  ipAddress: req.ip,
                })
                .catch((err) =>
                  console.error('Background WhatsApp lifecycle notification failed:', err)
                );
            }

            itemAuditLogIds.push(transitionRes.auditLogId);
            results.push({
              studentId,
              registrationNo: ctx.registration_no,
              fullNameAr: ctx.full_name_ar,
              fullNameEn: ctx.full_name_en,
              ok: true,
              fromState: transitionRes.fromState,
              toState: transitionRes.toState,
              auditLogId: transitionRes.auditLogId,
            });
          } catch (err) {
            if (err instanceof Decree501Error) {
              results.push({
                studentId,
                registrationNo: ctx.registration_no,
                fullNameAr: ctx.full_name_ar,
                fullNameEn: ctx.full_name_en,
                ok: false,
                errorCode: err.code,
                messageAr: err.messageAr,
                messageEn: err.messageEn,
              });
            } else {
              results.push({
                studentId,
                registrationNo: ctx.registration_no,
                fullNameAr: ctx.full_name_ar,
                fullNameEn: ctx.full_name_en,
                ok: false,
                errorCode: 'TRANSITION_FAILED',
                messageAr: 'تعذر تنفيذ الانتقال لهذا الطالب.',
                messageEn: 'Failed to execute transition for this student.',
              });
            }
          }
        }

        const succeededCount = results.filter((r) => r.ok).length;
        const failedCount = results.length - succeededCount;

        let batchAuditLogId: string | null = null;
        if (succeededCount > 0) {
          const batchEntityId = `batch-${crypto.randomUUID()}`;
          batchAuditLogId = writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'BATCH_LIFECYCLE_UPDATE',
            entityType: 'BatchLifecycleUpdate',
            entityId: batchEntityId,
            oldValues: {
              eventName,
              totalRequested: studentIds.length,
            },
            newValues: {
              eventName,
              succeededCount,
              failedCount,
              itemAuditLogIds,
              transitions: results
                .filter((r) => r.ok)
                .map((r) => ({
                  studentId: r.studentId,
                  registrationNo: r.registrationNo,
                  fromState: r.fromState,
                  toState: r.toState,
                  auditLogId: r.auditLogId,
                })),
            },
            decreeRef: decreeRef ?? 'Decree-501-Batch-Lifecycle',
            ipAddress: req.ip,
          });
        }

        res.json({
          batchAuditLogId,
          summary: {
            total: results.length,
            succeededCount,
            failedCount,
          },
          results,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/batch-transition/revert',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const allowedRoles = [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.DEFENSE_COMMITTEE,
        ];

        const topCheck = checkRbacAndScope(
          actor,
          'POST',
          allowedRoles,
          undefined,
          'LIFECYCLE_TRANSITION'
        );
        if (!topCheck.allowed) {
          res.status(topCheck.status).json(topCheck);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'LIFECYCLE_TRANSITION');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const batchAuditLogId =
          typeof req.body?.batchAuditLogId === 'string' ? req.body.batchAuditLogId.trim() : '';
        if (!batchAuditLogId || batchAuditLogId.length > 120) {
          res.status(400).json({
            error: 'INVALID_REVERT_PAYLOAD',
            messageAr: 'معرّف سجل التدقيق للتحديث الجماعي مطلوب وغير صالح.',
            messageEn: 'A valid batchAuditLogId is required to revert the batch lifecycle update.',
          });
          return;
        }

        let studentIds: string[] | undefined;
        if (req.body?.studentIds !== undefined) {
          if (!Array.isArray(req.body.studentIds)) {
            res.status(400).json({
              error: 'INVALID_REVERT_PAYLOAD',
              messageAr: 'قائمة معرفات الطلبة غير صالحة.',
              messageEn: 'studentIds must be an array of valid student IDs.',
            });
            return;
          }
          const cleanedIds = Array.from(
            new Set<string>(
              req.body.studentIds
                .filter((id: unknown): id is string => typeof id === 'string')
                .map((id: string) => id.trim())
                .filter((id: string) => id.length > 0 && id.length <= 120)
            )
          );
          if (
            cleanedIds.length === 0 ||
            cleanedIds.length > 50 ||
            cleanedIds.length !== req.body.studentIds.length
          ) {
            res.status(400).json({
              error: 'INVALID_REVERT_PAYLOAD',
              messageAr: 'يرجى تحديد طالب واحد إلى 50 طالباً بمعرفات صالحة.',
              messageEn: 'Provide 1 to 50 valid non-empty studentIds.',
            });
            return;
          }
          studentIds = cleanedIds;
        }

        const revertResult = lifecycleService.revertBatchFromAuditLogs({
          batchAuditLogId,
          studentIds,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
          verifyStudentScope: ({ studentId, departmentId, collegeId }) => {
            const scopeCheck = resolveEffectiveScopeTarget(actor, {
              departmentId,
              collegeId,
              thesisId: resolveStudentLatestThesisId(studentId),
            });

            const itemCheck = checkRbacAndScope(
              actor,
              'POST',
              allowedRoles,
              scopeCheck,
              'LIFECYCLE_TRANSITION'
            );

            if (!itemCheck.allowed) {
              throw new Decree501Error(
                itemCheck.status,
                itemCheck.code,
                itemCheck.messageAr,
                itemCheck.messageEn
              );
            }
          },
        });

        res.json(revertResult);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/comprehensive-exam',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = req.params.studentId;
        const ctx = db
          .prepare(
            `SELECT p.department_id, d.college_id, p.degree_track
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { department_id: string; college_id: string; degree_track: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          ],
          resolveEffectiveScopeTarget(actor, {
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
          }),
          'COMPREHENSIVE_EXAM_RECORD'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const passed = Boolean(req.body?.passed);
        db.transaction(() => {
          db.prepare('UPDATE students SET comprehensive_exam_passed = ? WHERE id = ?').run(
            passed ? 1 : 0,
            studentId
          );
          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'RECORD_COMPREHENSIVE_EXAM',
            entityType: 'Student',
            entityId: studentId,
            oldValues: null,
            newValues: { comprehensiveExamPassed: passed },
            decreeRef: req.body?.decreeRef || 'Decree-501-PhD-CompExam',
            ipAddress: req.ip,
          });
        })();

        res.json({ studentId, comprehensiveExamPassed: passed });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/financial-hold',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const studentId = req.params.studentId;
      const existingStu = db
        .prepare('SELECT id, financial_hold FROM students WHERE id = ?')
        .get(studentId) as { id: string; financial_hold: number } | undefined;
      if (!existingStu) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const financialHold = Boolean(req.body?.financialHold);
      const decreeRef =
        typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim() : '';
      if (!decreeRef) {
        res.status(400).json({
          error: 'DECREE_REF_REQUIRED',
          messageAr: 'يرجى إدخال رقم الإيصال أو مرجع القرار المالي.',
          messageEn: 'Financial receipt or decree reference is required.',
        });
        return;
      }
      const reason =
        typeof req.body?.reason === 'string' && req.body.reason.trim()
          ? req.body.reason.trim()
          : null;

      db.transaction(() => {
        db.prepare('UPDATE students SET financial_hold = ? WHERE id = ?').run(
          financialHold ? 1 : 0,
          studentId
        );
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: financialHold ? 'SET_FINANCIAL_HOLD' : 'CLEAR_FINANCIAL_HOLD',
          entityType: 'Student',
          entityId: studentId,
          oldValues: { financialHold: Number(existingStu.financial_hold) === 1 },
          newValues: { financialHold, reason },
          decreeRef,
          ipAddress: req.ip,
        });
      })();

      res.json({ studentId, financialHold, decreeRef, reason });
    }
  );

  app.get('/api/v1/grad-studies/financial-clearance/history', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rows = db
      .prepare(
        `SELECT a.id, a.entity_id as student_id, a.action, a.new_values, a.decree_ref, a.created_at,
                s.registration_no, su.full_name_ar as student_name_ar, su.full_name_en as student_name_en,
                au.full_name_ar as actor_name_ar, au.full_name_en as actor_name_en,
                p.department_id, d.college_id
         FROM audit_logs a
         JOIN students s ON s.id = a.entity_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN users su ON su.id = s.user_id
         JOIN users au ON au.id = a.user_id
         WHERE a.action IN ('SET_FINANCIAL_HOLD', 'CLEAR_FINANCIAL_HOLD')
         ORDER BY a.created_at DESC
         LIMIT 50`
      )
      .all() as Record<string, unknown>[];

    const { isInScope } = getActorAccessScopeHelper(actor);
    const filtered = rows.filter((r) =>
      isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      })
    );

    res.json({
      history: filtered.map((r) => {
        let reason: string | null = null;
        if (typeof r.new_values === 'string') {
          try {
            const parsed = JSON.parse(r.new_values) as { reason?: string | null };
            reason = parsed.reason ?? null;
          } catch {
            reason = null;
          }
        }
        return {
          id: String(r.id),
          studentId: String(r.student_id),
          registrationNo: String(r.registration_no),
          studentNameAr: String(r.student_name_ar),
          studentNameEn: String(r.student_name_en),
          action: String(r.action) as 'SET_FINANCIAL_HOLD' | 'CLEAR_FINANCIAL_HOLD',
          actorNameAr: String(r.actor_name_ar),
          actorNameEn: String(r.actor_name_en),
          decreeRef: r.decree_ref ? String(r.decree_ref) : null,
          reason,
          createdAt: String(r.created_at),
        };
      }),
    });
  });

  function ensureTuitionSchedulesSeeded() {
    db.prepare(
      `INSERT OR IGNORE INTO tuition_fee_schedules (
         program_id, registration_fee, per_credit_fee, supervision_fee, currency
       )
       SELECT id,
              CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 350 WHEN degree_track IN ('HIGH_DIPLOMA_MASTERS', 'MASTERS') THEN 250 ELSE 200 END,
              CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 200 WHEN degree_track IN ('HIGH_DIPLOMA_MASTERS', 'MASTERS') THEN 150 ELSE 120 END,
              CASE WHEN degree_track IN ('DOCTORATE', 'PHD') THEN 450 ELSE 300 END,
              'LYD'
       FROM academic_programs`
    ).run();
  }

  app.get('/api/v1/grad-studies/finance/tuition', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    ensureTuitionSchedulesSeeded();

    const effectiveRole = getEffectiveRoleCode(actor);
    const isStudent = effectiveRole === RoleCode.GRADUATE_STUDENT;
    const studentIdFilter =
      typeof req.query?.studentId === 'string' && req.query.studentId.trim()
        ? req.query.studentId.trim()
        : '';

    if (isStudent && studentIdFilter && actor.linkedStudentId !== studentIdFilter) {
      res.status(403).json({
        error: 'STUDENT_ISOLATION',
        messageAr: 'لا يمكن استعراض الكشف المالي لطالب آخر.',
        messageEn: 'Cannot inspect financial tuition ledger of another student.',
      });
      return;
    }

    const { isInScope } = getActorAccessScopeHelper(actor);

    const scheduleRows = db
      .prepare(
        `SELECT tfs.*, p.code as program_code, p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.degree_track, p.department_id, p.required_credits,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id
         FROM tuition_fee_schedules tfs
         JOIN academic_programs p ON p.id = tfs.program_id
         JOIN departments d ON d.id = p.department_id
         ORDER BY p.degree_track ASC, p.code ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const studentRows = db
      .prepare(
        `SELECT s.id as student_id, s.registration_no, s.program_id, s.financial_hold,
                u.full_name_ar, u.full_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.department_id, d.college_id,
                COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) as total_debits,
                COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0) as total_credits
         FROM students s
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         LEFT JOIN tuition_ledger_entries tle ON tle.student_id = s.id
         GROUP BY s.id
         ORDER BY s.registration_no ASC`
      )
      .all() as Array<Record<string, unknown>>;

    const visibleStudents = studentRows.filter((r) => {
      if (studentIdFilter && String(r.student_id) !== studentIdFilter) return false;
      if (isStudent) return String(r.student_id) === actor.linkedStudentId;
      return isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      });
    });

    const visibleStudentIds = new Set(visibleStudents.map((s) => String(s.student_id)));

    const ledgerRows = db
      .prepare(
        `SELECT tle.*, s.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                p.name_ar as program_name_ar, p.name_en as program_name_en,
                cu.full_name_ar as created_by_name_ar, cu.full_name_en as created_by_name_en
         FROM tuition_ledger_entries tle
         JOIN students s ON s.id = tle.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         LEFT JOIN users cu ON cu.id = tle.created_by_user_id
         ORDER BY tle.created_at DESC, tle.id DESC
         LIMIT 250`
      )
      .all() as Array<Record<string, unknown>>;

    res.json({
      canManage:
        effectiveRole === RoleCode.FINANCE_OFFICER &&
        actor.effectivePermissions.includes('FINANCE_HOLD_MANAGE'),
      schedules: scheduleRows.map((r) => ({
        programId: String(r.program_id),
        programCode: String(r.program_code),
        programNameAr: String(r.program_name_ar),
        programNameEn: String(r.program_name_en),
        degreeTrack: String(r.degree_track),
        departmentId: String(r.department_id),
        departmentNameAr: String(r.department_name_ar),
        departmentNameEn: String(r.department_name_en),
        requiredCredits: Number(r.required_credits ?? 30),
        registrationFee: Number(r.registration_fee),
        perCreditFee: Number(r.per_credit_fee),
        supervisionFee: Number(r.supervision_fee),
        currency: 'LYD' as const,
        updatedAt: r.updated_at ? String(r.updated_at) : null,
      })),
      feeCatalog: financialFeeService.listFeeCatalog(),
      studentSummaries: visibleStudents.map((r) => {
        const totalDebits = Number(Number(r.total_debits ?? 0).toFixed(2));
        const totalCredits = Number(Number(r.total_credits ?? 0).toFixed(2));
        return {
          studentId: String(r.student_id),
          registrationNo: String(r.registration_no),
          fullNameAr: String(r.full_name_ar),
          fullNameEn: String(r.full_name_en),
          programId: String(r.program_id),
          programNameAr: String(r.program_name_ar),
          programNameEn: String(r.program_name_en),
          financialHold: Number(r.financial_hold) === 1,
          totalDebits,
          totalCredits,
          balanceDue: Number((totalDebits - totalCredits).toFixed(2)),
          currency: 'LYD' as const,
        };
      }),
      entries: ledgerRows
        .filter((r) => visibleStudentIds.has(String(r.student_id)))
        .map((r) => ({
          id: String(r.id),
          studentId: String(r.student_id),
          registrationNo: String(r.registration_no),
          studentNameAr: String(r.student_name_ar),
          studentNameEn: String(r.student_name_en),
          programNameAr: String(r.program_name_ar),
          programNameEn: String(r.program_name_en),
          termCode: String(r.term_code),
          entryType: String(r.entry_type),
          direction: String(r.direction) as 'DEBIT' | 'CREDIT',
          amount: Number(r.amount),
          descriptionAr: String(r.description_ar),
          descriptionEn: String(r.description_en),
          receiptNo: r.receipt_no ? String(r.receipt_no) : null,
          decreeRef: r.decree_ref ? String(r.decree_ref) : null,
          feeTypeId: r.fee_type_id ? String(r.fee_type_id) : null,
          dueDate: r.due_date ? String(r.due_date) : null,
          createdByNameAr: r.created_by_name_ar ? String(r.created_by_name_ar) : null,
          createdByNameEn: r.created_by_name_en ? String(r.created_by_name_en) : null,
          createdAt: String(r.created_at),
        })),
    });
  });

  app.put(
    '/api/v1/grad-studies/finance/tuition/schedules/:programId',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'PUT',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const programId = req.params.programId;
      const prog = db
        .prepare('SELECT id, code FROM academic_programs WHERE id = ?')
        .get(programId) as { id: string; code: string } | undefined;
      if (!prog) {
        res.status(404).json({ error: 'PROGRAM_NOT_FOUND' });
        return;
      }

      ensureTuitionSchedulesSeeded();

      const registrationFee = parseFiniteNumber(req.body?.registrationFee);
      const perCreditFee = parseFiniteNumber(req.body?.perCreditFee);
      const supervisionFee = parseFiniteNumber(req.body?.supervisionFee);

      if (
        !Number.isFinite(registrationFee) ||
        registrationFee < 0 ||
        !Number.isFinite(perCreditFee) ||
        perCreditFee < 0 ||
        !Number.isFinite(supervisionFee) ||
        supervisionFee < 0
      ) {
        res.status(400).json({
          error: 'INVALID_FEE_AMOUNTS',
          messageAr: 'يجب أن تكون جميع قيم الرسوم الدراسية أرقاماً صالحة ≥ 0.',
          messageEn: 'All tuition fee amounts must be valid non-negative numbers.',
        });
        return;
      }

      const decreeRef =
        typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim().slice(0, 120) : '';
      if (decreeRef.length < 3) {
        res.status(400).json({
          error: 'DECREE_REF_REQUIRED',
          messageAr: 'يرجى إدخال مرجع القرار المالي المعتمد (3 أحرف على الأقل) لتعديل لائحة الرسوم.',
          messageEn: 'An approved financial decree reference (min 3 characters) is required to update fee schedules.',
        });
        return;
      }

      const prevSchedule = db
        .prepare(
          'SELECT registration_fee, per_credit_fee, supervision_fee FROM tuition_fee_schedules WHERE program_id = ?'
        )
        .get(programId) as
        | { registration_fee: number; per_credit_fee: number; supervision_fee: number }
        | undefined;

      const nowIso = new Date().toISOString();
      db.transaction(() => {
        db.prepare(
          `INSERT INTO tuition_fee_schedules (
             program_id, registration_fee, per_credit_fee, supervision_fee, currency, updated_by_user_id, updated_at
           ) VALUES (?, ?, ?, ?, 'LYD', ?, ?)
           ON CONFLICT(program_id) DO UPDATE SET
             registration_fee = excluded.registration_fee,
             per_credit_fee = excluded.per_credit_fee,
             supervision_fee = excluded.supervision_fee,
             updated_by_user_id = excluded.updated_by_user_id,
             updated_at = excluded.updated_at`
        ).run(programId, registrationFee, perCreditFee, supervisionFee, actor.userId, nowIso);

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'UPDATE_TUITION_FEE_SCHEDULE',
          entityType: 'TuitionFeeSchedule',
          entityId: programId,
          oldValues: prevSchedule
            ? {
                programCode: prog.code,
                registrationFee: Number(prevSchedule.registration_fee),
                perCreditFee: Number(prevSchedule.per_credit_fee),
                supervisionFee: Number(prevSchedule.supervision_fee),
              }
            : null,
          newValues: { programCode: prog.code, registrationFee, perCreditFee, supervisionFee },
          decreeRef,
          ipAddress: req.ip,
        });
      })();

      res.json({
        programId,
        registrationFee,
        perCreditFee,
        supervisionFee,
        currency: 'LYD',
        decreeRef,
        updatedAt: nowIso,
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/finance/tuition/assess-term',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      ensureTuitionSchedulesSeeded();

      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      const termCode =
        typeof req.body?.termCode === 'string' && req.body.termCode.trim()
          ? req.body.termCode.trim()
          : (termService.getCurrentActiveTerm()?.label_ar ?? '');
      const includeSupervision = Boolean(req.body?.includeSupervision);
      const applyHoldIfDue = Boolean(req.body?.applyHoldIfDue);
      const decreeRef =
        typeof req.body?.decreeRef === 'string' && req.body.decreeRef.trim()
          ? req.body.decreeRef.trim().slice(0, 120)
          : `TUITION-${Date.now()}`;

      if (!studentId || !termCode) {
        res.status(400).json({
          error: 'MISSING_FIELDS',
          messageAr: 'يرجى اختيار الطالب والفصل الدراسي لاحتساب الرسوم.',
          messageEn: 'Student ID and term code are required for tuition assessment.',
        });
        return;
      }

      const stu = db
        .prepare(
          `SELECT s.id, s.registration_no, s.program_id, tfs.registration_fee, tfs.per_credit_fee, tfs.supervision_fee
           FROM students s
           JOIN tuition_fee_schedules tfs ON tfs.program_id = s.program_id
           WHERE s.id = ?`
        )
        .get(studentId) as
        | {
            id: string;
            registration_no: string;
            program_id: string;
            registration_fee: number;
            per_credit_fee: number;
            supervision_fee: number;
          }
        | undefined;

      if (!stu) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const creditsRow = db
        .prepare(
          `SELECT COALESCE(SUM(c.credits), 0) as total_credits, COUNT(*) as course_count
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           WHERE ce.student_id = ? AND ce.term_code = ?`
        )
        .get(studentId, termCode) as { total_credits: number; course_count: number };

      const totalCredits = Number(creditsRow?.total_credits ?? 0);
      const courseCount = Number(creditsRow?.course_count ?? 0);
      const totalAmount = Number(
        (
          Number(stu.registration_fee) +
          totalCredits * Number(stu.per_credit_fee) +
          (includeSupervision ? Number(stu.supervision_fee) : 0)
        ).toFixed(2)
      );

      if (totalAmount <= 0) {
        res.status(400).json({
          error: 'ZERO_TUITION_ASSESSMENT',
          messageAr: 'إجمالي الرسوم المحتسبة يساوي صفراً؛ يرجى مراجعة لائحة رسوم البرنامج.',
          messageEn: 'Computed tuition assessment is zero; check program fee schedule.',
        });
        return;
      }

      const entryId = `tle-${crypto.randomUUID().slice(0, 10)}`;
      const descriptionAr = `قيد رسوم دراسية (${termCode}): رسوم تسجيل ${stu.registration_fee} د.ل + ${totalCredits} وحدة (${courseCount} مقررات)${includeSupervision ? ` + إشراف علمي ${stu.supervision_fee} د.ل` : ''}`;
      const descriptionEn = `Term tuition assessment (${termCode}): Reg. ${stu.registration_fee} LYD + ${totalCredits} cr (${courseCount} courses)${includeSupervision ? ` + Supervision ${stu.supervision_fee} LYD` : ''}`;

      db.transaction(() => {
        db.prepare(
          `INSERT INTO tuition_ledger_entries (
             id, student_id, term_code, entry_type, direction, amount,
             description_ar, description_en, receipt_no, decree_ref, created_by_user_id
           ) VALUES (?, ?, ?, 'TUITION_ASSESSMENT', 'DEBIT', ?, ?, ?, NULL, ?, ?)`
        ).run(
          entryId,
          studentId,
          termCode,
          totalAmount,
          descriptionAr,
          descriptionEn,
          decreeRef,
          actor.userId
        );

        if (applyHoldIfDue) {
          db.prepare('UPDATE students SET financial_hold = 1 WHERE id = ?').run(studentId);
        }

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'ASSESS_TERM_TUITION',
          entityType: 'TuitionLedgerEntry',
          entityId: entryId,
          newValues: {
            studentId,
            registrationNo: stu.registration_no,
            termCode,
            totalCredits,
            includeSupervision,
            amount: totalAmount,
            applyHoldIfDue,
          },
          decreeRef,
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({
        entryId,
        studentId,
        termCode,
        totalCredits,
        amount: totalAmount,
        currency: 'LYD',
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/finance/tuition/entries',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      const termCode =
        typeof req.body?.termCode === 'string' && req.body.termCode.trim()
          ? req.body.termCode.trim()
          : (termService.getCurrentActiveTerm()?.label_ar ?? 'عام');
      const entryType =
        typeof req.body?.entryType === 'string' ? req.body.entryType.trim().toUpperCase() : '';
      const amount = parseFiniteNumber(req.body?.amount);
      const receiptNo =
        typeof req.body?.receiptNo === 'string' && req.body.receiptNo.trim()
          ? req.body.receiptNo.trim().slice(0, 80)
          : null;
      const explicitDecreeRef =
        typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim().slice(0, 120) : '';
      const entryTypeUpper =
        typeof req.body?.entryType === 'string' ? req.body.entryType.trim().toUpperCase() : '';
      if (
        (entryTypeUpper === 'SCHOLARSHIP_WAIVER' || entryTypeUpper === 'ADJUSTMENT') &&
        explicitDecreeRef.length < 3
      ) {
        res.status(400).json({
          error: 'DECREE_REF_REQUIRED',
          messageAr:
            'يتطلب الإعفاء المالي أو التعديل اليدوي إدخال رقم قرار إداري/مالي صريح (3 أحرف على الأقل).',
          messageEn:
            'Scholarship waivers and manual ledger adjustments require an explicit administrative/financial decree reference (min 3 characters).',
        });
        return;
      }
      const decreeRef = explicitDecreeRef || receiptNo || `FIN-${Date.now()}`;
      const descriptionAr =
        typeof req.body?.descriptionAr === 'string' && req.body.descriptionAr.trim()
          ? req.body.descriptionAr.trim().slice(0, 240)
          : entryType === 'PAYMENT'
            ? 'سداد نقدي / مصرفي للرسوم الدراسية'
            : entryType === 'SCHOLARSHIP_WAIVER'
              ? 'إعفاء / منحة دراسية معتمدة'
              : 'قيد مالي يدوي على حساب الطالب';
      const descriptionEn =
        typeof req.body?.descriptionEn === 'string' && req.body.descriptionEn.trim()
          ? req.body.descriptionEn.trim().slice(0, 240)
          : entryType === 'PAYMENT'
            ? 'Tuition payment received'
            : entryType === 'SCHOLARSHIP_WAIVER'
              ? 'Approved scholarship / tuition waiver'
              : 'Manual financial ledger entry';
      const autoClearHoldIfSettled = req.body?.autoClearHoldIfSettled !== false;

      const ALLOWED_TYPES = new Set([
        'TUITION_ASSESSMENT',
        'COURSE_FEE',
        'SUPERVISION_FEE',
        'SCHOLARSHIP_WAIVER',
        'PAYMENT',
        'ADJUSTMENT',
      ]);

      if (!studentId || !ALLOWED_TYPES.has(entryType) || !Number.isFinite(amount) || amount <= 0) {
        res.status(400).json({
          error: 'INVALID_TUITION_ENTRY',
          messageAr: 'يرجى تحديد الطالب ونوع القيد ومبلغ صحيح أكبر من صفر.',
          messageEn: 'Student ID, valid entry type, and positive amount are required.',
        });
        return;
      }

      if (entryType === 'PAYMENT' && !receiptNo) {
        res.status(400).json({
          error: 'RECEIPT_REQUIRED',
          messageAr: 'يرجى إدخال رقم الإيصال المالي عند تسجيل دفعة سداد.',
          messageEn: 'Receipt number is required when recording a tuition payment.',
        });
        return;
      }

      if (entryType === 'PAYMENT' && receiptNo) {
        const dupReceipt = db
          .prepare(
            `SELECT id FROM tuition_ledger_entries WHERE LOWER(receipt_no) = LOWER(?)
             UNION ALL
             SELECT id FROM document_reissue_requests WHERE LOWER(receipt_no) = LOWER(?) AND status != 'REJECTED'
             LIMIT 1`
          )
          .get(receiptNo, receiptNo) as { id: string } | undefined;
        if (dupReceipt) {
          res.status(409).json({
            error: 'DUPLICATE_RECEIPT_NO',
            messageAr: `رقم الإيصال المالي (${receiptNo}) مسجل مسبقاً في النظام ولا يجوز تكراره.`,
            messageEn: `Receipt number (${receiptNo}) has already been used in the financial ledger.`,
          });
          return;
        }
      }

      const stu = db
        .prepare('SELECT id, registration_no, financial_hold FROM students WHERE id = ?')
        .get(studentId) as { id: string; registration_no: string; financial_hold: number } | undefined;
      if (!stu) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const direction: 'DEBIT' | 'CREDIT' =
        entryType === 'PAYMENT' || entryType === 'SCHOLARSHIP_WAIVER'
          ? 'CREDIT'
          : entryType === 'ADJUSTMENT' && req.body?.direction === 'CREDIT'
            ? 'CREDIT'
            : 'DEBIT';

      const entryId = `tle-${crypto.randomUUID().slice(0, 10)}`;
      let balanceDue = 0;
      let holdAutoCleared = false;

      db.transaction(() => {
        db.prepare(
          `INSERT INTO tuition_ledger_entries (
             id, student_id, term_code, entry_type, direction, amount,
             description_ar, description_en, receipt_no, decree_ref, created_by_user_id
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          entryId,
          studentId,
          termCode,
          entryType,
          direction,
          Number(amount.toFixed(2)),
          descriptionAr,
          descriptionEn,
          receiptNo,
          decreeRef,
          actor.userId
        );

        const agg = db
          .prepare(
            `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) as debits,
                    COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) as credits
             FROM tuition_ledger_entries
             WHERE student_id = ?`
          )
          .get(studentId) as { debits: number; credits: number };
        balanceDue = Number((Number(agg.debits) - Number(agg.credits)).toFixed(2));

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'RECORD_TUITION_LEDGER_ENTRY',
          entityType: 'TuitionLedgerEntry',
          entityId: entryId,
          newValues: {
            studentId,
            registrationNo: stu.registration_no,
            entryType,
            direction,
            amount: Number(amount.toFixed(2)),
            receiptNo,
            balanceDue,
          },
          decreeRef,
          ipAddress: req.ip,
        });

        // Auto-clearing hold strictly permitted only upon verified PAYMENT settlement (not unverified waivers/adjustments)
        if (
          autoClearHoldIfSettled &&
          entryType === 'PAYMENT' &&
          direction === 'CREDIT' &&
          Number(stu.financial_hold) === 1 &&
          balanceDue <= 0
        ) {
          db.prepare('UPDATE students SET financial_hold = 0 WHERE id = ?').run(studentId);
          holdAutoCleared = true;
          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'CLEAR_FINANCIAL_HOLD',
            entityType: 'Student',
            entityId: studentId,
            oldValues: { financialHold: true },
            newValues: { financialHold: false, reason: 'Tuition balance settled via verified payment' },
            decreeRef: receiptNo || decreeRef,
            ipAddress: req.ip,
          });
        }
      })();

      res.status(201).json({
        entryId,
        studentId,
        entryType,
        direction,
        amount: Number(amount.toFixed(2)),
        balanceDue,
        holdAutoCleared,
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/finance/tuition/import-payments',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const rawRows = Array.isArray(req.body?.rows) ? req.body.rows : [];
      const defaultTerm =
        typeof req.body?.defaultTermCode === 'string' && req.body.defaultTermCode.trim()
          ? req.body.defaultTermCode.trim().slice(0, 60)
          : (termService.getCurrentActiveTerm()?.label_ar ?? 'عام');
      const autoClearHoldIfSettled = req.body?.autoClearHoldIfSettled !== false;

      if (rawRows.length === 0 || rawRows.length > 500) {
        res.status(400).json({
          error: 'INVALID_PAYMENT_BATCH',
          messageAr: 'يرجى إرسال ملف سداد يحتوي على صف واحد إلى 500 صف.',
          messageEn: 'Please provide between 1 and 500 payment rows.',
        });
        return;
      }

      const seenReceipts = new Set<string>();
      const rowErrors: Array<{ row: number; messageAr: string; messageEn: string }> = [];
      const validated: Array<{
        studentId: string;
        registrationNo: string;
        financialHold: number;
        termCode: string;
        amount: number;
        receiptNo: string;
        descriptionAr: string;
        descriptionEn: string;
      }> = [];

      const findStudentStmt = db.prepare(
        'SELECT id, registration_no, financial_hold FROM students WHERE registration_no = ?'
      );
      const findDupReceiptStmt = db.prepare(
        `SELECT id FROM tuition_ledger_entries WHERE LOWER(receipt_no) = LOWER(?)
         UNION ALL
         SELECT id FROM document_reissue_requests WHERE LOWER(receipt_no) = LOWER(?) AND status != 'REJECTED'
         LIMIT 1`
      );

      const normalizeDigits = (val: unknown) =>
        String(val ?? '')
          .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
          .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06F0))
          .trim();

      for (let i = 0; i < rawRows.length; i++) {
        const r = rawRows[i] as Record<string, unknown>;
        const rowNum = i + 1;
        const registrationNo = normalizeDigits(r?.registrationNo);
        const rawAmount = typeof r?.amount === 'string' ? normalizeDigits(r.amount).replace(/,/g, '') : r?.amount;
        const amount = parseFiniteNumber(rawAmount);
        const receiptNo =
          typeof r?.receiptNo === 'string' ? r.receiptNo.trim().slice(0, 80) : '';
        const termCode =
          typeof r?.termCode === 'string' && r.termCode.trim()
            ? r.termCode.trim().slice(0, 60)
            : defaultTerm;
        const note =
          typeof r?.description === 'string' && r.description.trim()
            ? r.description.trim().slice(0, 200)
            : '';

        if (!registrationNo) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum}: رقم القيد مفقود.`,
            messageEn: `Row ${rowNum}: Missing registration number.`,
          });
          continue;
        }
        if (!Number.isFinite(amount) || amount <= 0) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum} (${registrationNo}): مبلغ السداد غير صالح.`,
            messageEn: `Row ${rowNum} (${registrationNo}): Invalid payment amount.`,
          });
          continue;
        }
        if (!receiptNo) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum} (${registrationNo}): رقم الإيصال المالي مطلوب.`,
            messageEn: `Row ${rowNum} (${registrationNo}): Receipt number is required.`,
          });
          continue;
        }
        const rcptKey = receiptNo.toLowerCase();
        if (seenReceipts.has(rcptKey)) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum}: رقم الإيصال (${receiptNo}) مكرر داخل الملف.`,
            messageEn: `Row ${rowNum}: Duplicate receipt number (${receiptNo}) in file.`,
          });
          continue;
        }
        const dupDb = findDupReceiptStmt.get(receiptNo, receiptNo) as { id: string } | undefined;
        if (dupDb) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum}: رقم الإيصال (${receiptNo}) مسجل مسبقاً في النظام.`,
            messageEn: `Row ${rowNum}: Receipt number (${receiptNo}) already exists in ledger.`,
          });
          continue;
        }
        const stu = findStudentStmt.get(registrationNo) as
          | { id: string; registration_no: string; financial_hold: number }
          | undefined;
        if (!stu) {
          rowErrors.push({
            row: rowNum,
            messageAr: `الصف ${rowNum}: لا يوجد طالب برقم القيد (${registrationNo}).`,
            messageEn: `Row ${rowNum}: Student (${registrationNo}) not found.`,
          });
          continue;
        }

        seenReceipts.add(rcptKey);
        validated.push({
          studentId: stu.id,
          registrationNo: stu.registration_no,
          financialHold: Number(stu.financial_hold),
          termCode,
          amount: Number(amount.toFixed(2)),
          receiptNo,
          descriptionAr: note || `سداد رسوم دراسية (استيراد كشف إيصالات — إيصال ${receiptNo})`,
          descriptionEn: note || `Tuition payment (batch import — receipt ${receiptNo})`,
        });
      }

      if (rowErrors.length > 0) {
        res.status(400).json({
          error: 'PAYMENT_IMPORT_VALIDATION_FAILED',
          messageAr: `تعذر استيراد الملف لوجود ${rowErrors.length} أخطاء. لم يتم تسجيل أي قيد.`,
          messageEn: `Import aborted with ${rowErrors.length} validation error(s). No entries were recorded.`,
          errors: rowErrors.slice(0, 25),
        });
        return;
      }

      let importedCount = 0;
      let totalAmount = 0;
      let holdsClearedCount = 0;

      const insertEntryStmt = db.prepare(
        `INSERT INTO tuition_ledger_entries (
           id, student_id, term_code, entry_type, direction, amount,
           description_ar, description_en, receipt_no, decree_ref, created_by_user_id
         ) VALUES (?, ?, ?, 'PAYMENT', 'CREDIT', ?, ?, ?, ?, ?, ?)`
      );
      const balanceStmt = db.prepare(
        `SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount ELSE 0 END), 0) as debits,
                COALESCE(SUM(CASE WHEN direction = 'CREDIT' THEN amount ELSE 0 END), 0) as credits
         FROM tuition_ledger_entries
         WHERE student_id = ?`
      );

      db.transaction(() => {
        for (const item of validated) {
          const entryId = `tle-${crypto.randomUUID().slice(0, 10)}`;
          insertEntryStmt.run(
            entryId,
            item.studentId,
            item.termCode,
            item.amount,
            item.descriptionAr,
            item.descriptionEn,
            item.receiptNo,
            item.receiptNo,
            actor.userId
          );

          const agg = balanceStmt.get(item.studentId) as { debits: number; credits: number };
          const balanceDue = Number((Number(agg.debits) - Number(agg.credits)).toFixed(2));

          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: 'IMPORT_TUITION_PAYMENT_ENTRY',
            entityType: 'TuitionLedgerEntry',
            entityId: entryId,
            newValues: {
              studentId: item.studentId,
              registrationNo: item.registrationNo,
              termCode: item.termCode,
              amount: item.amount,
              receiptNo: item.receiptNo,
              balanceDue,
            },
            decreeRef: item.receiptNo,
            ipAddress: req.ip,
          });

          if (autoClearHoldIfSettled && item.financialHold === 1 && balanceDue <= 0) {
            const changed = db
              .prepare('UPDATE students SET financial_hold = 0 WHERE id = ? AND financial_hold = 1')
              .run(item.studentId);
            if (changed.changes > 0) {
              holdsClearedCount += 1;
              writeAuditLog(db, {
                userId: actor.userId,
                roleUsed: actor.activeRole,
                action: 'CLEAR_FINANCIAL_HOLD',
                entityType: 'Student',
                entityId: item.studentId,
                oldValues: { financialHold: true },
                newValues: {
                  financialHold: false,
                  reason: 'Tuition balance settled via imported payment receipt',
                },
                decreeRef: item.receiptNo,
                ipAddress: req.ip,
              });
            }
          }

          importedCount += 1;
          totalAmount = Number((totalAmount + item.amount).toFixed(2));
        }
      })();

      res.status(201).json({
        importedCount,
        totalAmount,
        holdsClearedCount,
      });
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/course-results-sheets',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const allowedRoles = [
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.COURSE_INSTRUCTOR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ];
      const check = checkRbacAndScope(actor, 'GET', allowedRoles);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const termFilter =
        typeof req.query?.termCode === 'string' && req.query.termCode.trim()
          ? req.query.termCode.trim()
          : '';
      const effectiveRole = getEffectiveRoleCode(actor);
      const { isInScope } = getActorAccessScopeHelper(actor);

      const courseGroups = db
        .prepare(
          `SELECT c.id as course_id, c.code as course_code, c.title_ar as course_title_ar,
                  c.title_en as course_title_en, c.credits, c.department_id, c.instructor_user_id,
                  d.name_ar as department_name_ar, d.name_en as department_name_en, d.college_id,
                  col.name_ar as college_name_ar, col.name_en as college_name_en,
                  iu.full_name_ar as instructor_name_ar, iu.full_name_en as instructor_name_en,
                  ce.term_code,
                  COUNT(ce.id) as student_count
           FROM course_enrollments ce
           JOIN courses c ON c.id = ce.course_id
           JOIN departments d ON d.id = c.department_id
           JOIN colleges col ON col.id = d.college_id
           LEFT JOIN users iu ON iu.id = c.instructor_user_id
           ${termFilter ? 'WHERE ce.term_code = ?' : ''}
           GROUP BY c.id, ce.term_code
           ORDER BY ce.term_code DESC, c.code ASC`
        )
        .all(...(termFilter ? [termFilter] : [])) as Array<Record<string, unknown>>;

      const visibleGroups = courseGroups.filter((g) => {
        if (effectiveRole === RoleCode.COURSE_INSTRUCTOR) {
          return String(g.instructor_user_id ?? '') === actor.userId;
        }
        return isInScope({
          departmentId: String(g.department_id),
          collegeId: String(g.college_id),
        });
      });

      const rowsStmt = db.prepare(
        `SELECT s.id as student_id, s.registration_no, u.full_name_ar, u.full_name_en,
                g.midterm_score, g.research_activity, g.final_exam_score, g.total_score,
                g.grade_label_ar, g.grade_label_en, g.is_passed, g.status as grade_status,
                g.locked_at, g.decree_ref
         FROM course_enrollments ce
         JOIN students s ON s.id = ce.student_id
         JOIN users u ON u.id = s.user_id
         LEFT JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.course_id = ? AND ce.term_code = ?
         ORDER BY s.registration_no ASC`
      );
      const roomStmt = db.prepare(
        `SELECT cr.name_ar as room_name_ar, cr.name_en as room_name_en, eds.event_date
         FROM exam_defense_schedules eds
         LEFT JOIN campus_rooms cr ON cr.id = eds.room_id
         WHERE eds.course_id = ? AND eds.term_code = ?
         ORDER BY eds.event_date DESC
         LIMIT 1`
      );
      const verifStmt = db.prepare(
        `SELECT serial_no, hash, issued_at, is_draft_watermark, snapshot_json
         FROM document_verifications
         WHERE course_id = ?
           AND form_type = 'course_results_roster'
           AND (json_extract(snapshot_json, '$.termCode') = ? OR snapshot_json IS NULL)
         ORDER BY issued_at DESC
         LIMIT 1`
      );

      const sheets = visibleGroups.map((g) => {
        const courseId = String(g.course_id);
        const termCode = String(g.term_code);
        const rawRows = rowsStmt.all(courseId, termCode) as Array<Record<string, unknown>>;
        const roomRow = roomStmt.get(courseId, termCode) as
          | { room_name_ar: string | null; room_name_en: string | null; event_date: string | null }
          | undefined;
        const verifRow = verifStmt.get(courseId, termCode) as
          | {
              serial_no: string;
              hash: string;
              issued_at: string;
              is_draft_watermark: number;
              snapshot_json: string | null;
            }
          | undefined;

        let snapshotRoomAr: string | null = null;
        let snapshotInstructorAr: string | null = null;
        let snapshotDeptHeadAr: string | null = null;
        let snapshotGradDirectorAr: string | null = null;
        let snapshotGroupLabel: string | null = null;
        if (verifRow?.snapshot_json) {
          try {
            const parsed = JSON.parse(verifRow.snapshot_json) as {
              roomAr?: string | null;
              instructorAr?: string | null;
              deptHeadAr?: string | null;
              gradDirectorAr?: string | null;
              group?: string | null;
            };
            snapshotRoomAr = parsed.roomAr ?? null;
            snapshotInstructorAr = parsed.instructorAr ?? null;
            snapshotDeptHeadAr = parsed.deptHeadAr ?? null;
            snapshotGradDirectorAr = parsed.gradDirectorAr ?? null;
            snapshotGroupLabel = parsed.group ?? null;
          } catch {
            snapshotRoomAr = null;
          }
        }

        const students = rawRows.map((r) => {
          const mid = Number(r.midterm_score ?? 0);
          const resAct = Number(r.research_activity ?? 0);
          const coursework = Number((mid + resAct).toFixed(2));
          const finalScore = r.final_exam_score !== null && r.final_exam_score !== undefined
            ? Number(r.final_exam_score)
            : null;
          const totalScore = r.total_score !== null && r.total_score !== undefined
            ? Number(r.total_score)
            : null;
          return {
            studentId: String(r.student_id),
            registrationNo: String(r.registration_no),
            fullNameAr: String(r.full_name_ar),
            fullNameEn: String(r.full_name_en),
            courseworkScore: r.midterm_score !== null && r.midterm_score !== undefined ? coursework : null,
            finalExamScore: finalScore,
            totalScore,
            gradeLabelAr: r.grade_label_ar ? String(r.grade_label_ar) : null,
            gradeLabelEn: r.grade_label_en ? String(r.grade_label_en) : null,
            isPassed: r.is_passed !== null && r.is_passed !== undefined ? Number(r.is_passed) === 1 : null,
            gradeStatus: r.grade_status ? String(r.grade_status) : 'PENDING',
            lockedAt: r.locked_at ? String(r.locked_at) : null,
          };
        });

        const graded = students.filter((s) => s.totalScore !== null);
        const passedCount = graded.filter((s) => s.isPassed === true).length;
        const failedCount = graded.filter((s) => s.isPassed === false).length;
        const averageScore =
          graded.length > 0
            ? Number(
                (graded.reduce((sum, s) => sum + Number(s.totalScore ?? 0), 0) / graded.length).toFixed(2)
              )
            : null;
        const isLockedSheet =
          students.length > 0 && students.every((s) => s.gradeStatus === 'LOCKED_BY_COLLEGE');

        return {
          courseId,
          courseCode: String(g.course_code),
          courseTitleAr: String(g.course_title_ar),
          courseTitleEn: String(g.course_title_en),
          credits: Number(g.credits ?? 3),
          termCode,
          departmentId: String(g.department_id),
          departmentNameAr: String(g.department_name_ar),
          departmentNameEn: String(g.department_name_en),
          collegeNameAr: String(g.college_name_ar),
          collegeNameEn: String(g.college_name_en),
          instructorNameAr: snapshotInstructorAr ?? (g.instructor_name_ar ? String(g.instructor_name_ar) : null),
          instructorNameEn: g.instructor_name_en ? String(g.instructor_name_en) : null,
          deptHeadNameAr: snapshotDeptHeadAr,
          gradDirectorNameAr: snapshotGradDirectorAr,
          groupLabel: snapshotGroupLabel,
          roomNameAr: roomRow?.room_name_ar ?? snapshotRoomAr ?? null,
          roomNameEn: roomRow?.room_name_en ?? null,
          examDate: roomRow?.event_date ?? null,
          serialNo: verifRow?.serial_no ?? null,
          verificationHash: verifRow?.hash ?? null,
          issuedAt: verifRow?.issued_at ?? null,
          isOfficial: isLockedSheet && verifRow?.is_draft_watermark === 0,
          stats: {
            totalStudents: students.length,
            gradedCount: graded.length,
            passedCount,
            failedCount,
            averageScore,
          },
          students,
        };
      });

      res.json({ sheets });
    }
  );

  app.get(
    '/api/v1/grad-studies/enrollments/retake-readiness',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const allowedRoles = [
        RoleCode.SYSTEM_ADMIN,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.FINANCE_OFFICER,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
      ];
      const check = checkRbacAndScope(actor, 'GET', allowedRoles);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const activeTerm = termService.getCurrentActiveTerm();
      const targetTermCode =
        typeof req.query?.termCode === 'string' && req.query.termCode.trim()
          ? req.query.termCode.trim()
          : activeTerm?.label_ar ?? 'خريف 2026';

      const { isInScope } = getActorAccessScopeHelper(actor);

      const studentsRaw = db
        .prepare(
          `SELECT s.id as student_id, s.registration_no, s.current_state, s.financial_hold,
                  s.program_id, u.full_name_ar, u.full_name_en,
                  p.name_ar as program_name_ar, p.name_en as program_name_en,
                  p.department_id, d.name_ar as department_name_ar, d.college_id,
                  COALESCE((
                    SELECT SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE -tle.amount END)
                    FROM tuition_ledger_entries tle WHERE tle.student_id = s.id
                  ), 0) as balance_due
           FROM students s
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.current_state NOT IN ('GRADUATED', 'WITHDRAWN', 'DISMISSED_ACADEMIC', 'DISMISSED_PLAGIARISM')
           ORDER BY s.registration_no ASC`
        )
        .all() as Array<Record<string, unknown>>;

      const visibleStudents = studentsRaw.filter((s) =>
        isInScope({
          studentId: String(s.student_id),
          departmentId: String(s.department_id),
          collegeId: String(s.college_id),
        })
      );

      const termEnrStmt = db.prepare(
        `SELECT COALESCE(SUM(c.credits), 0) as credits, COUNT(ce.id) as cnt
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         WHERE ce.student_id = ? AND ce.term_code = ?`
      );
      const passedCoursesStmt = db.prepare(
        `SELECT DISTINCT ce.course_id
         FROM course_enrollments ce
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ? AND g.is_passed = 1`
      );
      const targetEnrCoursesStmt = db.prepare(
        `SELECT DISTINCT ce.course_id
         FROM course_enrollments ce
         WHERE ce.student_id = ? AND ce.term_code = ?`
      );
      const failedStmt = db.prepare(
        `SELECT c.id as course_id, c.code, c.title_ar, c.title_en, c.credits,
                ce.term_code, g.total_score, g.grade_label_ar
         FROM course_enrollments ce
         JOIN courses c ON c.id = ce.course_id
         JOIN grades g ON g.enrollment_id = ce.id
         WHERE ce.student_id = ? AND g.is_passed = 0 AND ce.term_code != ?
         ORDER BY ce.term_code DESC, c.code ASC`
      );

      const items = visibleStudents.map((s) => {
        const studentId = String(s.student_id);
        const enrAgg = termEnrStmt.get(studentId, targetTermCode) as {
          credits: number;
          cnt: number;
        };
        const passedIds = new Set(
          (passedCoursesStmt.all(studentId) as Array<{ course_id: string }>).map((r) => r.course_id)
        );
        const targetIds = new Set(
          (targetEnrCoursesStmt.all(studentId, targetTermCode) as Array<{ course_id: string }>).map(
            (r) => r.course_id
          )
        );
        const failedRows = failedStmt.all(studentId, targetTermCode) as Array<Record<string, unknown>>;
        const seenFailedCourseIds = new Set<string>();
        const pendingRetakes = failedRows
          .filter((f) => {
            const cid = String(f.course_id);
            if (passedIds.has(cid) || seenFailedCourseIds.has(cid)) return false;
            seenFailedCourseIds.add(cid);
            return true;
          })
          .map((f) => ({
            courseId: String(f.course_id),
            code: String(f.code),
            titleAr: String(f.title_ar),
            titleEn: String(f.title_en),
            credits: Number(f.credits ?? 3),
            failedTermCode: String(f.term_code),
            lastScore: f.total_score !== null ? Number(f.total_score) : null,
            gradeLabelAr: f.grade_label_ar ? String(f.grade_label_ar) : 'F',
            reEnrolledInTarget: targetIds.has(String(f.course_id)),
          }));

        const currentState = String(s.current_state);
        const needsEnrollment = Number(enrAgg?.cnt ?? 0) === 0;
        const needsRetake = pendingRetakes.some((r) => !r.reEnrolledInTarget);
        const needsResumption = currentState === 'INTERRUPTED';
        const priorityAction: 'RESUME' | 'RETAKE' | 'ENROLL' | 'READY' = needsResumption
          ? 'RESUME'
          : needsRetake
            ? 'RETAKE'
            : needsEnrollment
              ? 'ENROLL'
              : 'READY';

        return {
          studentId,
          registrationNo: String(s.registration_no),
          fullNameAr: String(s.full_name_ar),
          fullNameEn: String(s.full_name_en),
          programNameAr: String(s.program_name_ar),
          programNameEn: String(s.program_name_en),
          departmentNameAr: String(s.department_name_ar),
          currentState,
          financialHold: Number(s.financial_hold) === 1,
          balanceDue: Number(Number(s.balance_due ?? 0).toFixed(2)),
          targetTermEnrolledCount: Number(enrAgg?.cnt ?? 0),
          targetTermCredits: Number(enrAgg?.credits ?? 0),
          pendingRetakes,
          needsEnrollment,
          needsRetake,
          needsResumption,
          priorityAction,
        };
      });

      const autoHoldEnabled = false;

      res.json({
        targetTermCode,
        autoHoldEnabled,
        summary: {
          totalStudents: items.length,
          notEnrolledCount: items.filter((i) => i.needsEnrollment).length,
          enrolledCount: items.filter((i) => !i.needsEnrollment).length,
          resumptionCount: items.filter((i) => i.needsResumption).length,
          retakeStudentsCount: items.filter((i) => i.needsRetake).length,
          actionQueueCount: items.filter((i) => i.priorityAction !== 'READY').length,
          totalPendingRetakes: items.reduce(
            (acc, i) => acc + i.pendingRetakes.filter((r) => !r.reEnrolledInTarget).length,
            0
          ),
          financialHoldCount: items.filter((i) => i.financialHold).length,
        },
        items,
      });
    }
  );

  // Statutory Financial Fee Catalog & Imposition Endpoints (FINANCE_OFFICER exclusive writes)
  app.get('/api/v1/grad-studies/finance/fees/catalog', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    res.json({
      feeCatalog: financialFeeService.listFeeCatalog(),
    });
  });

  app.post('/api/v1/grad-studies/finance/fees/catalog', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const feeType = financialFeeService.upsertFeeType(
        actor,
        {
          id: typeof req.body?.id === 'string' ? req.body.id : undefined,
          code: String(req.body?.code ?? ''),
          nameAr: String(req.body?.nameAr ?? ''),
          nameEn: String(req.body?.nameEn ?? ''),
          category: String(req.body?.category ?? 'ADMINISTRATIVE') as any,
          defaultAmount: Number(req.body?.defaultAmount ?? 0),
          appliesToTrack: (req.body?.appliesToTrack ?? 'ALL') as any,
          decreeRef: String(req.body?.decreeRef ?? ''),
          descriptionAr:
            typeof req.body?.descriptionAr === 'string' ? req.body.descriptionAr : undefined,
          descriptionEn:
            typeof req.body?.descriptionEn === 'string' ? req.body.descriptionEn : undefined,
        },
        req.ip
      );

      res.status(req.body?.id ? 200 : 201).json({ feeType });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/finance/fees/catalog/:feeTypeId/status',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const feeType = financialFeeService.toggleFeeTypeStatus(
          actor,
          req.params.feeTypeId,
          Boolean(req.body?.isActive),
          String(req.body?.decreeRef ?? ''),
          req.ip
        );

        res.json({ feeType });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/finance/fees/catalog/:feeTypeId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'DELETE',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const decreeRef = String(
          req.body?.decreeRef ?? req.query?.decreeRef ?? ''
        );
        const result = financialFeeService.deleteFeeType(
          actor,
          req.params.feeTypeId,
          decreeRef,
          req.ip
        );
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/finance/fees/impose', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.FINANCE_OFFICER],
        undefined,
        'FINANCE_HOLD_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      ensureTuitionSchedulesSeeded();

      const fallbackTerm = termService.getCurrentActiveTerm()?.label_ar ?? '';
      const result = financialFeeService.imposeFees(
        actor,
        {
          impositionMode: String(req.body?.impositionMode ?? 'CATALOG_FEE') as any,
          targetScope: String(req.body?.targetScope ?? 'STUDENT') as any,
          studentIds: Array.isArray(req.body?.studentIds) ? req.body.studentIds : undefined,
          programId: typeof req.body?.programId === 'string' ? req.body.programId : undefined,
          degreeTrack: typeof req.body?.degreeTrack === 'string' ? (req.body.degreeTrack as any) : undefined,
          termCode:
            typeof req.body?.termCode === 'string' && req.body.termCode.trim()
              ? req.body.termCode.trim()
              : fallbackTerm,
          feeTypeId: typeof req.body?.feeTypeId === 'string' ? req.body.feeTypeId : undefined,
          customAmount:
            req.body?.customAmount !== undefined && req.body?.customAmount !== null && req.body?.customAmount !== ''
              ? Number(req.body.customAmount)
              : undefined,
          titleAr: typeof req.body?.titleAr === 'string' ? req.body.titleAr : undefined,
          titleEn: typeof req.body?.titleEn === 'string' ? req.body.titleEn : undefined,
          entryType: typeof req.body?.entryType === 'string' ? (req.body.entryType as any) : undefined,
          includeSupervision: Boolean(req.body?.includeSupervision),
          applyHoldIfDue: Boolean(req.body?.applyHoldIfDue),
          skipDuplicateInTerm: req.body?.skipDuplicateInTerm !== false,
          notifyStudents: req.body?.notifyStudents !== false,
          dueDate: typeof req.body?.dueDate === 'string' ? req.body.dueDate : undefined,
          decreeRef: String(req.body?.decreeRef ?? ''),
          notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        },
        req.ip
      );

      publishWorkflowEvent({ eventType: 'FINANCIAL_FEE_IMPOSED' });
      res.status(201).json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/finance/tuition/entries/:entryId/resolve',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = financialFeeService.resolveDebitLedgerEntry(
          actor,
          req.params.entryId,
          {
            mode: String(req.body?.mode ?? '') as any,
            amount:
              req.body?.amount !== undefined && req.body?.amount !== null && req.body?.amount !== ''
                ? Number(req.body.amount)
                : undefined,
            decreeRef: String(req.body?.decreeRef ?? ''),
            reason: String(req.body?.reason ?? ''),
          },
          req.ip
        );

        publishWorkflowEvent({ eventType: 'FINANCIAL_LEDGER_UPDATED' });
        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/finance/fees/enforce-overdue-holds',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = financialFeeService.enforceOverdueFinancialHolds(actor, req.ip);
        if (result.holdsAppliedCount > 0) {
          publishWorkflowEvent({ eventType: 'FINANCIAL_LEDGER_UPDATED' });
        }
        res.status(200).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/requests', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rows = db
      .prepare(
        `SELECT r.*, s.registration_no, u.full_name_ar, u.full_name_en,
                p.department_id, d.college_id
         FROM student_requests r
         JOIN students s ON s.id = r.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         ORDER BY CASE WHEN r.status = 'PENDING' THEN 0 ELSE 1 END, r.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const { isInScope } = getActorAccessScopeHelper(actor);
    const filtered = rows.filter((r) =>
      isInScope({
        studentId: String(r.student_id),
        departmentId: String(r.department_id),
        collegeId: String(r.college_id),
      })
    );

    res.json({
      requests: filtered.map((r) => ({
        id: String(r.id),
        studentId: String(r.student_id),
        registrationNo: String(r.registration_no),
        studentNameAr: String(r.full_name_ar),
        studentNameEn: String(r.full_name_en),
        requestType: String(r.request_type),
        targetId: r.target_id ? String(r.target_id) : null,
        details: String(r.details),
        status: String(r.status),
        createdAt: String(r.created_at),
      })),
    });
  });

  app.post(
    '/api/v1/grad-studies/students/:studentId/requests',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== req.params.studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يمكن تقديم طلب إلكتروني باسم طالب آخر.',
          messageEn: 'Cannot submit electronic requests on behalf of another student.',
        });
        return;
      }

      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.GRADUATE_STUDENT],
        undefined,
        'STUDENT_REQUEST_SUBMIT'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const id = `req-${crypto.randomUUID()}`;
      const ALLOWED_REQUEST_TYPES = new Set([
        'COURSE_RETAKE',
        'OBJECTIVE_GRADE_REVIEW',
        'OBJECTIVE_REVIEW',
        'SEMESTER_SUSPENSION',
        'THESIS_EXTENSION',
        'COURSE_WITHDRAWAL',
        'REINSTATE_INQUIRY',
        'OTHER',
      ]);
      const rawRequestType = String(req.body?.requestType || 'COURSE_RETAKE').trim().toUpperCase();
      if (!ALLOWED_REQUEST_TYPES.has(rawRequestType)) {
        res.status(400).json({
          error: 'INVALID_REQUEST_TYPE',
          messageAr: 'نوع الطلب الإلكتروني غير مدعوم.',
          messageEn: 'Unsupported electronic request type.',
        });
        return;
      }
      const requestType =
        rawRequestType === 'OBJECTIVE_REVIEW' ? 'OBJECTIVE_GRADE_REVIEW' : rawRequestType;
      const details = String(req.body?.details || 'طلب إلكتروني وفق اللائحة 501').trim().slice(0, 2000);
      const targetId = req.body?.targetId ? String(req.body.targetId).trim().slice(0, 120) : null;

      if (requestType === 'SEMESTER_SUSPENSION') {
        try {
          termService.assertTermWindowOpen({
            termCode:
              typeof req.body?.termCode === 'string' && req.body.termCode.trim()
                ? req.body.termCode.trim()
                : undefined,
            windowType: 'SUSPENSION',
            targetId: req.params.studentId,
            requireCataloguedTerm: false,
          });
        } catch (err) {
          handleServiceError(res, err);
          return;
        }
      }

      db.transaction(() => {
        db.prepare(
          `INSERT INTO student_requests (id, student_id, request_type, target_id, details, status)
           VALUES (?, ?, ?, ?, ?, 'PENDING')`
        ).run(id, req.params.studentId, requestType, targetId, details);

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'SUBMIT_STUDENT_REQUEST',
          entityType: 'StudentRequest',
          entityId: id,
          oldValues: null,
          newValues: { requestType, details },
          decreeRef: 'Student-Portal-eRequest',
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({ id, requestType, status: 'PENDING' });
    }
  );

  app.post(
    '/api/v1/grad-studies/requests/:requestId/resolve',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const requestRow = db
          .prepare(
            `SELECT r.*, s.current_state, s.user_id as student_user_id, p.department_id, d.college_id
             FROM student_requests r
             JOIN students s ON s.id = r.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE r.id = ?`
          )
          .get(req.params.requestId) as
          | {
              id: string;
              student_id: string;
              student_user_id: string;
              current_state: StudentLifecycleState;
              request_type: string;
              target_id: string | null;
              status: string;
              department_id: string;
              college_id: string;
            }
          | undefined;

        if (!requestRow) {
          res.status(404).json({ error: 'REQUEST_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          departmentId: requestRow.department_id,
          collegeId: requestRow.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
          ],
          scopeCheck,
          'STUDENT_REQUEST_RESOLVE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'STUDENT_REQUEST_RESOLVE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const ACADEMIC_ONLY_REQUEST_TYPES = new Set([
          'OBJECTIVE_GRADE_REVIEW',
          'SEMESTER_SUSPENSION',
          'THESIS_EXTENSION',
        ]);
        if (
          getEffectiveRoleCode(actor) === RoleCode.GRAD_REGISTRAR &&
          ACADEMIC_ONLY_REQUEST_TYPES.has(String(requestRow.request_type))
        ) {
          res.status(403).json({
            error: 'FORBIDDEN_ROLE',
            messageAr:
              'فصل السلطات: البت في طلبات إيقاف القيد أو المراجعة الموضوعية للدرجات أو تمديد الرسالة محصور بالقيادة الأكاديمية فقط (رئيس القسم / العميد / مدير الدراسات العليا).',
            messageEn:
              'Separation of Powers: Graduate Registrar cannot approve or reject academic petitions (suspension, objective grade review, or thesis extension).',
          });
          return;
        }

        if (requestRow.status !== 'PENDING') {
          res.status(409).json({
            error: 'REQUEST_ALREADY_RESOLVED',
            messageAr: 'تم البت في هذا الطلب مسبقاً.',
            messageEn: 'This request has already been resolved.',
          });
          return;
        }

        const decision = String(req.body?.decision ?? '').toUpperCase();
        if (decision !== 'APPROVED' && decision !== 'REJECTED') {
          res.status(400).json({
            error: 'INVALID_DECISION',
            messageAr: 'يجب اختيار القرار (APPROVED أو REJECTED).',
            messageEn: 'Decision must be APPROVED or REJECTED.',
          });
          return;
        }

        const resolutionNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
        const autoExecute = Boolean(req.body?.autoExecute);
        const decreeRef =
          typeof req.body?.decreeRef === 'string' && req.body.decreeRef.trim()
            ? req.body.decreeRef.trim().slice(0, 120)
            : `EREQ-${requestRow.id.slice(0, 8).toUpperCase()}`;

        let executedAction: string | null = null;
        let autoExecuted: { action: string; detail: string } | null = null;

        if (decision === 'APPROVED' && autoExecute) {
          if (requestRow.request_type === 'SEMESTER_SUSPENSION') {
            const transitionOut = lifecycleService.transitionState({
              studentId: requestRow.student_id,
              eventName: 'APPROVE_SUSPENSION',
              decreeRef,
              notes: resolutionNotes || 'تنفيذ تلقائي لطلب إيقاف قيد معتمد',
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              ipAddress: req.ip,
            });
            executedAction = `STATE_TRANSITION:${transitionOut.toState}`;
            autoExecuted = { action: 'LIFECYCLE_SUSPENDED', detail: executedAction };
          } else if (
            requestRow.request_type === 'COURSE_WITHDRAWAL' &&
            requestRow.target_id
          ) {
            const dropOut = rulesService.dropCourseEnrollment({
              enrollmentId: requestRow.target_id,
              reason: resolutionNotes || 'اعتماد طلب إسقاط مقرر',
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              ipAddress: req.ip,
            });
            executedAction = `COURSE_DROPPED:${dropOut.courseCode}`;
            autoExecuted = { action: 'COURSE_DROPPED', detail: executedAction };
          }
        }

        db.transaction(() => {
          db.prepare('UPDATE student_requests SET status = ? WHERE id = ?').run(
            decision,
            requestRow.id
          );

          db.prepare(
            `INSERT INTO notification_logs (
               id, student_id, event_type, channel, subject,
               recipient_phone_masked, recipient_email_masked,
               message_preview, provider, status, triggered_by_user_id
             ) VALUES (?, ?, 'EREQUEST_RESOLVED', 'IN_APP', ?, 'PORTAL_INBOX', NULL, ?, 'PORTAL_INTERNAL', 'SENT', ?)`
          ).run(
            `ntf-${crypto.randomUUID().slice(0, 12)}`,
            requestRow.student_id,
            decision === 'APPROVED'
              ? `اعتماد الطلب الإلكتروني (${requestRow.request_type})`
              : `رفض الطلب الإلكتروني (${requestRow.request_type})`,
            decision === 'APPROVED'
              ? `تم اعتماد طلبك (${requestRow.request_type}) بالمرجع (${decreeRef})${executedAction ? ` · ${executedAction}` : ''}.`
              : `تم رفض طلبك (${requestRow.request_type})${resolutionNotes ? `: ${resolutionNotes}` : '.'}`,
            actor.userId
          );

          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: decision === 'APPROVED' ? 'APPROVE_STUDENT_REQUEST' : 'REJECT_STUDENT_REQUEST',
            entityType: 'StudentRequest',
            entityId: requestRow.id,
            oldValues: { status: requestRow.status },
            newValues: {
              status: decision,
              requestType: requestRow.request_type,
              notes: resolutionNotes || null,
              executedAction,
            },
            decreeRef,
            ipAddress: req.ip,
          });
        })();

        res.json({ id: requestRow.id, status: decision, executedAction, autoExecuted });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // 2A-1B. Document Re-issuance (Enrollment Cert & Transcript) & Finance Fees
  // ============================================================
  app.get(
    '/api/v1/grad-studies/document-reissues/fees',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        res.json({ feeSchedule: documentReissueService.getFeeSchedule() });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.put(
    '/api/v1/grad-studies/document-reissues/fees',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PUT',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const feeSchedule = documentReissueService.updateFeeSchedule({
          actor,
          enrollmentCertificateFee: Number(req.body?.enrollmentCertificateFee ?? 0),
          officialTranscriptFee: Number(req.body?.officialTranscriptFee ?? 0),
          bothFee: Number(req.body?.bothFee ?? 0),
          ipAddress: req.ip,
        });
        res.json({ feeSchedule });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/document-reissues',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const studentId =
          typeof req.query.studentId === 'string' ? req.query.studentId.trim() : undefined;
        const status =
          typeof req.query.status === 'string' ? req.query.status.trim() : undefined;
        res.json(
          documentReissueService.listWorkspace({
            actor,
            studentId,
            status,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/document-reissues',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'POST', [
          RoleCode.GRADUATE_STUDENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const request = documentReissueService.createRequest({
          actor,
          studentId: String(req.body?.studentId ?? ''),
          reissueType: String(req.body?.reissueType ?? '') as any,
          copyCount:
            req.body?.copyCount !== undefined ? Number(req.body.copyCount) : 1,
          reason: String(req.body?.reason ?? ''),
          ipAddress: req.ip,
        });
        res.status(201).json({ request });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/document-reissues/:requestId/assess-fee',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const request = documentReissueService.assessFee({
          actor,
          requestId: String(req.params.requestId ?? ''),
          feeAmount: Number(req.body?.feeAmount ?? 0),
          financeNotes:
            typeof req.body?.financeNotes === 'string' ? req.body.financeNotes : undefined,
          ipAddress: req.ip,
        });
        res.json({ request });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/document-reissues/:requestId/pay',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.FINANCE_OFFICER],
          undefined,
          'FINANCE_HOLD_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FINANCE_HOLD_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const request = documentReissueService.recordPayment({
          actor,
          requestId: String(req.params.requestId ?? ''),
          receiptNo: String(req.body?.receiptNo ?? ''),
          feeAmount:
            req.body?.feeAmount !== undefined ? Number(req.body.feeAmount) : undefined,
          financeNotes:
            typeof req.body?.financeNotes === 'string' ? req.body.financeNotes : undefined,
          ipAddress: req.ip,
        });
        res.json({ request });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/document-reissues/:requestId/reject',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'POST', [
          RoleCode.FINANCE_OFFICER,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const request = documentReissueService.rejectRequest({
          actor,
          requestId: String(req.params.requestId ?? ''),
          reason: String(req.body?.reason ?? ''),
          ipAddress: req.ip,
        });
        res.json({ request });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/document-reissues/:requestId/issue',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.GRAD_REGISTRAR,
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ],
          undefined,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = await documentReissueService.issueDocuments({
          actor,
          requestId: String(req.params.requestId ?? ''),
          reportsService,
          baseUrl: resolveSafeBaseUrl(req),
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // 2A-2. Thesis Proposal, Periodic Progress, Plagiarism & Defense Endpoints
  // ============================================================
  app.get('/api/v1/grad-studies/supervisors', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const acadParams = getAcademicParameters(db);
    const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
    const rows = db
      .prepare(
        `SELECT u.id, u.full_name_ar, u.full_name_en, u.academic_rank_ar, u.academic_rank_en,
                GROUP_CONCAT(DISTINCT ur.role_code) as role_codes,
                (SELECT COUNT(*) FROM courses c WHERE c.instructor_user_id = u.id) as taught_courses_count,
                (SELECT COUNT(*) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_duties_count,
                (SELECT COALESCE(SUM(fad.course_equivalent_load), 0) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_course_equiv_load,
                (SELECT COALESCE(SUM(fad.weekly_hours), 0) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_weekly_hours,
                (SELECT COUNT(DISTINCT t.student_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 WHERE sa.supervisor_user_id = u.id
                   AND s.current_state NOT IN (${terminalPlaceholders})) as active_supervised_count,
                (SELECT COUNT(DISTINCT sa.thesis_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 JOIN academic_programs ap ON ap.id = s.program_id
                 WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'HIGH_DIPLOMA_MASTERS') as masters_theses_count,
                (SELECT COUNT(DISTINCT sa.thesis_id)
                 FROM supervisor_assignments sa
                 JOIN theses t ON t.id = sa.thesis_id
                 JOIN students s ON s.id = t.student_id
                 JOIN academic_programs ap ON ap.id = s.program_id
                 WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'DOCTORATE') as doctorate_theses_count
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE ur.role_code IN ('ACADEMIC_SUPERVISOR', 'HEAD_OF_DEPARTMENT', 'COLLEGE_DEAN_GRAD_CHAIR')
         GROUP BY u.id
         ORDER BY u.full_name_en ASC`
      )
      .all(...TERMINAL_STUDENT_STATES) as Record<string, unknown>[];

    res.json({
      limits: {
        maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
        maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
      },
      supervisors: rows.map((u) => {
        const taught = Number(u.taught_courses_count ?? 0);
        const adminEquiv = Number(Number(u.admin_course_equiv_load ?? 0).toFixed(2));
        return {
          id: String(u.id),
          fullNameAr: String(u.full_name_ar),
          fullNameEn: String(u.full_name_en),
          academicRankAr: String(u.academic_rank_ar),
          academicRankEn: String(u.academic_rank_en),
          roles: String(u.role_codes ?? '')
            .split(',')
            .filter(Boolean),
          taughtCoursesCount: taught,
          adminDutiesCount: Number(u.admin_duties_count ?? 0),
          adminCourseEquivalentLoad: adminEquiv,
          adminWeeklyHours: Number(u.admin_weekly_hours ?? 0),
          effectiveTeachingLoad: Number((taught + adminEquiv).toFixed(2)),
          activeSupervisedCount: Number(u.active_supervised_count ?? 0),
          mastersThesesCount: Number(u.masters_theses_count ?? 0),
          doctorateThesesCount: Number(u.doctorate_theses_count ?? 0),
          maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
          maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
        };
      }),
    });
  });

  app.post(
    '/api/v1/grad-studies/students/:studentId/thesis',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(req.params.studentId) as { department_id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ],
          scopeCheck,
          'THESIS_PROPOSAL_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'THESIS_PROPOSAL_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = thesisService.upsertThesisProposal({
          studentId: req.params.studentId,
          titleAr: String(req.body?.titleAr ?? ''),
          titleEn: String(req.body?.titleEn ?? ''),
          supervisorUserId: req.body?.supervisorUserId
            ? String(req.body.supervisorUserId)
            : undefined,
          coSupervisorUserId: req.body?.coSupervisorUserId
            ? String(req.body.coSupervisorUserId)
            : undefined,
          decreeRef: req.body?.decreeRef ? String(req.body.decreeRef) : undefined,
          approveProposal: Boolean(req.body?.approveProposal),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/supervisors',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ],
          scopeTarget,
          'THESIS_PROPOSAL_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'THESIS_PROPOSAL_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const roleType = String(req.body?.roleType ?? 'PRIMARY') as 'PRIMARY' | 'CO_SUPERVISOR';
        if (roleType !== 'PRIMARY' && roleType !== 'CO_SUPERVISOR') {
          res.status(400).json({ error: 'INVALID_SUPERVISOR_ROLE_TYPE' });
          return;
        }

        res.json(
          thesisService.assignSupervisor({
            thesisId: ctx.id,
            supervisorUserId: String(req.body?.supervisorUserId ?? ''),
            roleType,
            decreeRef: req.body?.decreeRef ? String(req.body.decreeRef) : undefined,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/theses/:thesisId/supervisors/:assignmentId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'DELETE',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ],
          scopeTarget,
          'THESIS_PROPOSAL_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'THESIS_PROPOSAL_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        res.json(
          thesisService.removeSupervisor({
            thesisId: ctx.id,
            assignmentId: req.params.assignmentId,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/periodic-reports',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          thesisId: ctx.id,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.HEAD_OF_DEPARTMENT,
          ],
          scopeCheck,
          'PERIODIC_REPORT_SUBMIT'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = thesisService.submitPeriodicReport({
          thesisId: ctx.id,
          reportTerm: String(
            req.body?.reportTerm ?? termService.getCurrentActiveTerm()?.label_ar ?? ''
          ),
          completionPct: parseFiniteNumber(req.body?.completionPct, 0),
          isSatisfactory: Boolean(req.body?.isSatisfactory),
          remarksAr: String(req.body?.remarksAr ?? ''),
          remarksEn: String(req.body?.remarksEn ?? ''),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        if (result.warningTriggered) {
          void notificationService
            .notifyCriticalLifecycleEvent({
              studentId: result.studentId,
              eventType: 'ACADEMIC_WARNING',
              decreeRef: 'Decree-501-Periodic-Progress',
              notes: `Unsatisfactory periodic progress report (Warnings: ${result.academicWarningsCount}/3)`,
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              ipAddress: req.ip,
            })
            .catch((err) => console.error('Background WhatsApp periodic warning failed:', err));
        }

        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/midterm-evaluation',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          thesisId: ctx.id,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          ],
          scopeCheck,
          'MASTERS_MIDTERM_EVAL_RECORD'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const rawScore = req.body?.score;
        const parsedScore =
          rawScore === undefined || rawScore === null || String(rawScore).trim() === ''
            ? null
            : parseFiniteNumber(rawScore, -1);

        const result = thesisService.recordMidtermEvaluation({
          thesisId: ctx.id,
          status: String(req.body?.status ?? '') as 'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED',
          score: parsedScore,
          evaluationDate: req.body?.evaluationDate ? String(req.body.evaluationDate) : undefined,
          decreeRef: String(req.body?.decreeRef ?? ''),
          remarksAr: String(req.body?.remarksAr ?? ''),
          remarksEn: req.body?.remarksEn ? String(req.body.remarksEn) : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        if (result.warningTriggered) {
          void notificationService
            .notifyCriticalLifecycleEvent({
              studentId: result.studentId,
              eventType: 'ACADEMIC_WARNING',
              decreeRef: result.midtermEvalDecreeRef,
              notes: `Failed Master's mid-term evaluation (Warnings: ${result.academicWarningsCount}/3)`,
              actorUserId: actor.userId,
              actorRole: actor.activeRole,
              ipAddress: req.ip,
            })
            .catch((err) => console.error('Background WhatsApp midterm warning failed:', err));
        }

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/plagiarism',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const scopeCheck = resolveEffectiveScopeTarget(actor, {
          thesisId: ctx.id,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.ACADEMIC_SUPERVISOR,
          ],
          scopeCheck,
          'PLAGIARISM_CHECK_RECORD'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        res.json(
          thesisService.recordPlagiarismCheck({
            thesisId: ctx.id,
            plagiarismPct: parseFiniteNumber(req.body?.plagiarismPct, 0),
            markReadyForDefense: Boolean(req.body?.markReadyForDefense),
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/defense-committee',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as { id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          ],
          resolveEffectiveScopeTarget(actor, { collegeId: ctx.college_id }),
          'DEFENSE_COMMITTEE_FORM'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'DEFENSE_COMMITTEE_FORM');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const roleLabel = String(req.body?.roleLabel ?? 'INTERNAL_EXAMINER') as
          | 'CHAIR'
          | 'INTERNAL_EXAMINER'
          | 'EXTERNAL_EXAMINER'
          | 'SUPERVISOR';

        res.status(201).json(
          thesisService.addDefenseCommitteeMember({
            thesisId: ctx.id,
            userId: typeof req.body?.userId === 'string' ? req.body.userId : null,
            memberNameAr: String(req.body?.memberNameAr ?? ''),
            memberNameEn: String(req.body?.memberNameEn ?? ''),
            affiliationAr: String(req.body?.affiliationAr ?? ''),
            affiliationEn: String(req.body?.affiliationEn ?? ''),
            roleLabel,
            email: typeof req.body?.email === 'string' ? req.body.email : null,
            expiresAt: req.body?.expiresAt ? String(req.body.expiresAt) : null,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/theses/:thesisId/defense-committee/:memberId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as { id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'DELETE',
          [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
          resolveEffectiveScopeTarget(actor, { collegeId: ctx.college_id }),
          'DEFENSE_COMMITTEE_FORM'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'DEFENSE_COMMITTEE_FORM');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        res.json(
          thesisService.removeDefenseCommitteeMember({
            thesisId: ctx.id,
            memberId: req.params.memberId,
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/theses/:thesisId/defense-readiness',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, t.student_id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | { id: string; student_id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const { isInScope } = getActorAccessScopeHelper(actor);
        if (
          !isInScope({
            thesisId: ctx.id,
            studentId: ctx.student_id,
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_ISOLATION_VIOLATION',
            messageAr: 'الرسالة العلمية خارج نطاق صلاحيتك الإدارية.',
            messageEn: 'Thesis record is outside your authorized administrative or supervision scope.',
          });
          return;
        }

        res.json({
          readiness: thesisService.validateDefensePreflightReadiness(ctx.id),
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/schedule-viva',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as { id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.COLLEGE_DEAN_GRAD_CHAIR],
          resolveEffectiveScopeTarget(actor, { collegeId: ctx.college_id }),
          'DEFENSE_COMMITTEE_FORM'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'DEFENSE_COMMITTEE_FORM');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const result = thesisService.scheduleVivaDefense({
          thesisId: ctx.id,
          defenseDate: String(req.body?.defenseDate ?? ''),
          defenseVenue: String(req.body?.defenseVenue ?? ''),
          decreeRef: String(req.body?.decreeRef ?? ''),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/verdict',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare('SELECT id FROM theses WHERE id = ?')
          .get(req.params.thesisId) as { id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.DEFENSE_COMMITTEE],
          resolveEffectiveScopeTarget(actor, { thesisId: ctx.id }),
          'DEFENSE_VERDICT_RECORD'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'DEFENSE_VERDICT_RECORD');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const verdict = String(req.body?.verdict ?? '') as DefenseVerdict;
        if (!Object.values(DefenseVerdict).includes(verdict)) {
          res.status(400).json({ error: 'INVALID_VERDICT' });
          return;
        }

        res.json(
          thesisService.recordDefenseVerdict({
            thesisId: ctx.id,
            verdict,
            defenseDate: req.body?.defenseDate ? String(req.body.defenseDate) : undefined,
            defenseNotes: req.body?.defenseNotes ? String(req.body.defenseNotes) : undefined,
            decreeRef: String(req.body?.decreeRef ?? ''),
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/theses/:thesisId/complete-revisions',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const ctx = db
          .prepare(
            `SELECT t.id, t.verdict, s.current_state, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(req.params.thesisId) as
          | {
              id: string;
              verdict: string | null;
              current_state: StudentLifecycleState;
              department_id: string;
              college_id: string;
            }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const isMajorRevisions =
          ctx.verdict === 'RESUBMIT_MAJOR_REVISIONS' ||
          ctx.current_state === StudentLifecycleState.DEFENSE_MAJOR_REVISIONS;

        const effRole = getEffectiveRoleCode(actor);
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          thesisId: ctx.id,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const requiredPermission =
          effRole === RoleCode.DEFENSE_COMMITTEE
            ? 'DEFENSE_VERDICT_RECORD'
            : effRole === RoleCode.ACADEMIC_SUPERVISOR
              ? 'PERIODIC_REPORT_SUBMIT'
              : 'THESIS_PROPOSAL_MANAGE';

        const allowedCompletionRoles = isMajorRevisions
          ? [RoleCode.DEFENSE_COMMITTEE]
          : [
              RoleCode.ACADEMIC_SUPERVISOR,
              RoleCode.DEFENSE_COMMITTEE,
              RoleCode.HEAD_OF_DEPARTMENT,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.UNIVERSITY_VP_ACADEMIC,
            ];

        const check = checkRbacAndScope(
          actor,
          'POST',
          allowedCompletionRoles,
          scopeTarget,
          requiredPermission
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, requiredPermission);
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        res.json(
          thesisService.certifyRevisionsCompletion({
            thesisId: ctx.id,
            decreeRef: String(req.body?.decreeRef ?? ''),
            notes: req.body?.notes ? String(req.body.notes) : undefined,
            actorUserId: actor.userId,
            actorRole: effRole,
            ipAddress: req.ip,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Department Governance Dashboard (Head of Academic Department Oversight)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/v1/grad-studies/department-governance',
    authGuard,
    async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const allowedRoles = [
        RoleCode.HEAD_OF_DEPARTMENT,
        RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.UNIVERSITY_VP_ACADEMIC,
      ];
      const baseCheck = checkRbacAndScope(actor, 'GET', allowedRoles);
      if (!baseCheck.allowed) {
        res.status(baseCheck.status).json(baseCheck);
        return;
      }

      const requestedDepartmentId =
        typeof req.query.departmentId === 'string' && req.query.departmentId.trim()
          ? req.query.departmentId.trim()
          : '';

      const allDepartments = db
        .prepare(
          `SELECT d.id, d.code, d.name_ar, d.name_en, d.college_id,
                  c.name_ar as college_name_ar, c.name_en as college_name_en
           FROM departments d
           JOIN colleges c ON c.id = d.college_id
           ORDER BY d.code ASC`
        )
        .all() as Array<{
        id: string;
        code: string;
        name_ar: string;
        name_en: string;
        college_id: string;
        college_name_ar: string;
        college_name_en: string;
      }>;

      const { isInScope } = getActorAccessScopeHelper(actor);
      const isGlobalRole =
        actor.scopes.some(
          (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
        ) ||
        [RoleCode.UNIVERSITY_VP_ACADEMIC, RoleCode.UNIVERSITY_GRAD_DIRECTOR].includes(
          getEffectiveRoleCode(actor) as RoleCode
        );

      const availableDepartments = isGlobalRole
        ? allDepartments
        : allDepartments.filter((d) =>
            isInScope({ departmentId: d.id, collegeId: d.college_id })
          );

      let targetDept: (typeof allDepartments)[number] | undefined;
      if (requestedDepartmentId) {
        const foundDept = allDepartments.find((d) => d.id === requestedDepartmentId);
        if (!foundDept) {
          res.status(404).json({
            error: 'DEPARTMENT_NOT_FOUND',
            messageAr: 'القسم العلمي المحدد غير موجود.',
            messageEn: 'Requested academic department was not found.',
          });
          return;
        }
        const scopeCheck = checkRbacAndScope(
          actor,
          'GET',
          allowedRoles,
          resolveEffectiveScopeTarget(actor, {
            departmentId: foundDept.id,
            collegeId: foundDept.college_id,
          })
        );
        if (!scopeCheck.allowed) {
          res.status(scopeCheck.status).json(scopeCheck);
          return;
        }
        targetDept = foundDept;
      } else {
        targetDept = availableDepartments[0];
        if (!targetDept) {
          res.status(403).json({
            allowed: false,
            status: 403,
            code: 'SCOPE_ISOLATION_VIOLATION',
            messageAr: 'لا يوجد قسم علمي مخصص لنطاق هذا الحساب.',
            messageEn: 'No academic department scope is assigned to this account.',
          });
          return;
        }
      }

      const acadParams = getAcademicParameters(db);

      const studentRows = db
        .prepare(
          `SELECT s.*, u.full_name_ar, u.full_name_en,
                  p.name_ar as program_name_ar, p.name_en as program_name_en,
                  p.degree_track, p.required_credits,
                  t.id as thesis_id,
                  EXISTS(
                    SELECT 1 FROM supervisor_assignments sa
                    WHERE sa.thesis_id = t.id AND sa.role_type = 'PRIMARY'
                  ) as has_primary_supervisor
           FROM students s
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           LEFT JOIN theses t ON t.student_id = s.id
           WHERE p.department_id = ?
           ORDER BY s.registration_no ASC`
        )
        .all(targetDept.id) as Array<Record<string, unknown>>;

      const stageCounts: Record<string, number> = {};
      const students = studentRows.map((r) => {
        const currentState = String(r.current_state) as StudentLifecycleState;
        stageCounts[currentState] = (stageCounts[currentState] ?? 0) + 1;
        return {
          id: String(r.id),
          registrationNo: String(r.registration_no),
          fullNameAr: String(r.full_name_ar),
          fullNameEn: String(r.full_name_en),
          programId: String(r.program_id),
          programNameAr: String(r.program_name_ar),
          programNameEn: String(r.program_name_en),
          degreeTrack: String(r.degree_track) as DegreeTrack,
          currentState,
          cumulativeGpa: Number(r.cumulative_gpa ?? 0),
          earnedCredits: Number(r.earned_credits ?? 0),
          requiredCredits: Number(r.required_credits ?? 0),
          academicWarningsCount: Number(r.academic_warnings_count ?? 0),
          comprehensiveExamPassed: Number(r.comprehensive_exam_passed ?? 0) === 1,
          financialHold: Number(r.financial_hold ?? 0) === 1,
          enrolledTerm: String(r.enrolled_term ?? ''),
          thesisId: r.thesis_id ? String(r.thesis_id) : null,
          hasPrimarySupervisor: Number(r.has_primary_supervisor ?? 0) === 1,
        };
      });

      const thesisRows = db
        .prepare(
          `SELECT t.*, s.registration_no, s.current_state, s.academic_warnings_count,
                  u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                  p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en
           FROM theses t
           JOIN students s ON s.id = t.student_id
           JOIN users u ON u.id = s.user_id
           JOIN academic_programs p ON p.id = s.program_id
           WHERE p.department_id = ?
           ORDER BY s.registration_no ASC`
        )
        .all(targetDept.id) as Array<Record<string, unknown>>;

      const supAssignStmt = db.prepare(
        `SELECT sa.id as assignment_id, sa.supervisor_user_id, sa.role_type,
                u.full_name_ar, u.full_name_en, u.academic_rank_ar, u.academic_rank_en
         FROM supervisor_assignments sa
         JOIN users u ON u.id = sa.supervisor_user_id
         WHERE sa.thesis_id = ?
         ORDER BY CASE WHEN sa.role_type = 'PRIMARY' THEN 0 ELSE 1 END, u.full_name_en ASC`
      );
      const reportStmt = db.prepare(
        `SELECT id, report_term, completion_pct, is_satisfactory, remarks_ar, remarks_en, submitted_at
         FROM periodic_reports
         WHERE thesis_id = ?
         ORDER BY datetime(submitted_at) DESC, id DESC`
      );
      const committeeStmt = db.prepare(
        `SELECT id, member_name_ar, member_name_en, affiliation_ar, affiliation_en, role_label, email, expires_at
         FROM defense_committee_members
         WHERE thesis_id = ?
         ORDER BY CASE role_label
           WHEN 'CHAIR' THEN 1
           WHEN 'EXTERNAL_EXAMINER' THEN 2
           WHEN 'INTERNAL_EXAMINER' THEN 3
           ELSE 4
         END, member_name_en ASC`
      );

      const theses = thesisRows.map((t) => {
        const thesisId = String(t.id);
        const supRows = supAssignStmt.all(thesisId) as Array<Record<string, unknown>>;
        const reportRows = reportStmt.all(thesisId) as Array<Record<string, unknown>>;
        const committeeRows = committeeStmt.all(thesisId) as Array<Record<string, unknown>>;
        const latest = reportRows[0];

        const hasChair = committeeRows.some((m) => String(m.role_label) === 'CHAIR');
        const hasExternal = committeeRows.some(
          (m) => String(m.role_label) === 'EXTERNAL_EXAMINER'
        );
        const hasInternal = committeeRows.some(
          (m) => String(m.role_label) === 'INTERNAL_EXAMINER'
        );
        const hasSupervisor = committeeRows.some((m) => String(m.role_label) === 'SUPERVISOR');

        return {
          id: thesisId,
          studentId: String(t.student_id),
          registrationNo: String(t.registration_no),
          studentNameAr: String(t.student_name_ar),
          studentNameEn: String(t.student_name_en),
          degreeTrack: String(t.degree_track) as DegreeTrack,
          programNameAr: String(t.program_name_ar),
          programNameEn: String(t.program_name_en),
          currentState: String(t.current_state) as StudentLifecycleState,
          academicWarningsCount: Number(t.academic_warnings_count ?? 0),
          titleAr: String(t.title_ar),
          titleEn: String(t.title_en),
          proposalApprovedAt: t.proposal_approved_at ? String(t.proposal_approved_at) : null,
          plagiarismPct:
            t.plagiarism_pct !== null && t.plagiarism_pct !== undefined
              ? Number(t.plagiarism_pct)
              : null,
          isReadyForDefense: Number(t.is_ready_for_defense ?? 0) === 1,
          defenseDate: t.defense_date ? String(t.defense_date) : null,
          defenseVenue: t.defense_venue ? String(t.defense_venue) : null,
          verdict: t.verdict ? (String(t.verdict) as DefenseVerdict) : null,
          decreeRef: t.decree_ref ? String(t.decree_ref) : null,
          midtermEvalStatus: (t.midterm_eval_status
            ? String(t.midterm_eval_status)
            : 'PENDING') as 'PENDING' | 'PASSED' | 'REMEDIATION_REQUIRED' | 'FAILED',
          midtermEvalScore:
            t.midterm_eval_score !== null && t.midterm_eval_score !== undefined
              ? Number(t.midterm_eval_score)
              : null,
          midtermEvalDate: t.midterm_eval_date ? String(t.midterm_eval_date) : null,
          midtermEvalDecreeRef: t.midterm_eval_decree_ref
            ? String(t.midterm_eval_decree_ref)
            : null,
          midtermEvalRemarksAr: t.midterm_eval_remarks_ar
            ? String(t.midterm_eval_remarks_ar)
            : null,
          midtermEvalRemarksEn: t.midterm_eval_remarks_en
            ? String(t.midterm_eval_remarks_en)
            : null,
          supervisors: supRows.map((s) => ({
            assignmentId: String(s.assignment_id),
            supervisorUserId: String(s.supervisor_user_id),
            fullNameAr: String(s.full_name_ar),
            fullNameEn: String(s.full_name_en),
            academicRankAr: String(s.academic_rank_ar),
            academicRankEn: String(s.academic_rank_en),
            roleType: (String(s.role_type) === 'CO_SUPERVISOR'
              ? 'CO_SUPERVISOR'
              : 'PRIMARY') as 'PRIMARY' | 'CO_SUPERVISOR',
          })),
          reportsCount: reportRows.length,
          latestReport: latest
            ? {
                id: String(latest.id),
                reportTerm: String(latest.report_term),
                completionPct: Number(latest.completion_pct ?? 0),
                isSatisfactory: Number(latest.is_satisfactory ?? 1) === 1,
                remarksAr: String(latest.remarks_ar ?? ''),
                remarksEn: String(latest.remarks_en ?? ''),
                submittedAt: String(latest.submitted_at),
              }
            : null,
          defenseCommittee: committeeRows.map((m) => ({
            id: String(m.id),
            memberNameAr: String(m.member_name_ar),
            memberNameEn: String(m.member_name_en),
            affiliationAr: String(m.affiliation_ar),
            affiliationEn: String(m.affiliation_en),
            roleLabel: String(m.role_label) as
              | 'CHAIR'
              | 'INTERNAL_EXAMINER'
              | 'EXTERNAL_EXAMINER'
              | 'SUPERVISOR',
            email: defenseCommitteeFormService.resolveMemberEmail({
              email: m.email ? String(m.email) : null,
              memberNameAr: String(m.member_name_ar),
              memberNameEn: String(m.member_name_en),
            }),
            expiresAt: m.expires_at ? String(m.expires_at) : null,
          })),
          committeeSummary: {
            count: committeeRows.length,
            hasChair,
            hasExternal,
            hasInternal,
            hasSupervisor,
            isDecree501Complete: committeeRows.length >= 2 && hasChair && hasExternal,
          },
        };
      });

      const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
      const supervisorRows = db
        .prepare(
          `SELECT u.id, u.full_name_ar, u.full_name_en, u.academic_rank_ar, u.academic_rank_en,
                  GROUP_CONCAT(DISTINCT ur.role_code) as role_codes,
                  (SELECT COUNT(*) FROM courses c WHERE c.instructor_user_id = u.id) as taught_courses_count,
                  (SELECT COUNT(*) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_duties_count,
                  (SELECT COALESCE(SUM(fad.course_equivalent_load), 0) FROM faculty_admin_duties fad WHERE fad.user_id = u.id AND fad.is_active = 1) as admin_course_equiv_load,
                  (SELECT COUNT(DISTINCT t.student_id)
                   FROM supervisor_assignments sa
                   JOIN theses t ON t.id = sa.thesis_id
                   JOIN students s ON s.id = t.student_id
                   WHERE sa.supervisor_user_id = u.id
                     AND s.current_state NOT IN (${terminalPlaceholders})) as active_supervised_count,
                  (SELECT COUNT(DISTINCT sa.thesis_id)
                   FROM supervisor_assignments sa
                   JOIN theses t ON t.id = sa.thesis_id
                   JOIN students s ON s.id = t.student_id
                   JOIN academic_programs ap ON ap.id = s.program_id
                   WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'HIGH_DIPLOMA_MASTERS') as masters_theses_count,
                  (SELECT COUNT(DISTINCT sa.thesis_id)
                   FROM supervisor_assignments sa
                   JOIN theses t ON t.id = sa.thesis_id
                   JOIN students s ON s.id = t.student_id
                   JOIN academic_programs ap ON ap.id = s.program_id
                   WHERE sa.supervisor_user_id = u.id AND ap.degree_track = 'DOCTORATE') as doctorate_theses_count
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           WHERE ur.role_code IN ('ACADEMIC_SUPERVISOR', 'HEAD_OF_DEPARTMENT', 'COLLEGE_DEAN_GRAD_CHAIR')
           GROUP BY u.id
           ORDER BY u.full_name_en ASC`
        )
        .all(...TERMINAL_STUDENT_STATES) as Array<Record<string, unknown>>;

      const deptThesesBySupervisorStmt = db.prepare(
        `SELECT t.id as thesis_id, s.id as student_id, s.registration_no,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                sa.role_type, s.current_state
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         JOIN students s ON s.id = t.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         WHERE sa.supervisor_user_id = ? AND p.department_id = ?
         ORDER BY s.registration_no ASC`
      );

      const supervisors = supervisorRows.map((u) => {
        const supId = String(u.id);
        const taught = Number(u.taught_courses_count ?? 0);
        const adminEquiv = Number(Number(u.admin_course_equiv_load ?? 0).toFixed(2));
        const deptAssigned = deptThesesBySupervisorStmt.all(supId, targetDept!.id) as Array<
          Record<string, unknown>
        >;
        return {
          id: supId,
          fullNameAr: String(u.full_name_ar),
          fullNameEn: String(u.full_name_en),
          academicRankAr: String(u.academic_rank_ar),
          academicRankEn: String(u.academic_rank_en),
          roles: String(u.role_codes ?? '')
            .split(',')
            .filter(Boolean),
          taughtCoursesCount: taught,
          adminDutiesCount: Number(u.admin_duties_count ?? 0),
          adminCourseEquivalentLoad: adminEquiv,
          effectiveTeachingLoad: Number((taught + adminEquiv).toFixed(2)),
          activeSupervisedCount: Number(u.active_supervised_count ?? 0),
          mastersThesesCount: Number(u.masters_theses_count ?? 0),
          doctorateThesesCount: Number(u.doctorate_theses_count ?? 0),
          maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
          maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
          departmentTheses: deptAssigned.map((row) => ({
            thesisId: String(row.thesis_id),
            studentId: String(row.student_id),
            registrationNo: String(row.registration_no),
            studentNameAr: String(row.student_name_ar),
            studentNameEn: String(row.student_name_en),
            roleType: (String(row.role_type) === 'CO_SUPERVISOR'
              ? 'CO_SUPERVISOR'
              : 'PRIMARY') as 'PRIMARY' | 'CO_SUPERVISOR',
            currentState: String(row.current_state) as StudentLifecycleState,
          })),
        };
      });

      const examWorkspace = advisingSchedulingService.getExamDefenseWorkspace();
      const deptStudentIdSet = new Set(students.map((s) => s.id));
      const deptCourseIdRows = db
        .prepare('SELECT id FROM courses WHERE department_id = ?')
        .all(targetDept.id) as Array<{ id: string }>;
      const deptCourseIdSet = new Set(deptCourseIdRows.map((c) => c.id));

      const deptSchedules = examWorkspace.schedules.filter(
        (sch) =>
          sch.departmentId === targetDept!.id ||
          (sch.studentId !== null && deptStudentIdSet.has(sch.studentId)) ||
          (sch.courseId !== null && deptCourseIdSet.has(sch.courseId))
      );

      const todayIso = new Date().toISOString().slice(0, 10);
      const activeDeptSchedules = deptSchedules.filter((sch) => sch.status === 'SCHEDULED');

      const studentsNeedingSupervisor = students.filter(
        (s) =>
          [
            StudentLifecycleState.THESIS_PROPOSAL_PENDING,
            StudentLifecycleState.ACTIVE_RESEARCH,
            StudentLifecycleState.DEFENSE_SCHEDULED,
            StudentLifecycleState.DEFENSE_MINOR_REVISIONS,
            StudentLifecycleState.DEFENSE_MAJOR_REVISIONS,
          ].includes(s.currentState) && !s.hasPrimarySupervisor
      ).length;

      const baseUrl = resolveSafeBaseUrl(req);
      const defenseSchedulingDocuments =
        await defenseCommitteeFormService.listDepartmentDefenseDocuments(targetDept.id, baseUrl);
      const smtpStatus = notificationService.getPublicSmtpProfile();

      res.json({
        department: {
          id: targetDept.id,
          code: targetDept.code,
          nameAr: targetDept.name_ar,
          nameEn: targetDept.name_en,
          collegeId: targetDept.college_id,
          collegeNameAr: targetDept.college_name_ar,
          collegeNameEn: targetDept.college_name_en,
        },
        availableDepartments: availableDepartments.map((d) => ({
          id: d.id,
          code: d.code,
          nameAr: d.name_ar,
          nameEn: d.name_en,
          collegeId: d.college_id,
        })),
        academicParams: {
          maxConcurrentSupervisedStudents: acadParams.maxConcurrentSupervisedStudents,
          maxPlagiarismPct: acadParams.maxPlagiarismPct,
          maxCoursesPerLecturer: acadParams.maxCoursesPerLecturer,
          minGraduationGpa: acadParams.minGraduationGpa,
        },
        smtpStatus,
        kpis: {
          totalStudents: students.length,
          courseworkCount:
            (stageCounts[StudentLifecycleState.ENROLLED_REMEDIAL] ?? 0) +
            (stageCounts[StudentLifecycleState.ACTIVE_COURSEWORK] ?? 0),
          comprehensivePendingCount:
            stageCounts[StudentLifecycleState.COMPREHENSIVE_EXAM_PENDING] ?? 0,
          proposalPendingCount: stageCounts[StudentLifecycleState.THESIS_PROPOSAL_PENDING] ?? 0,
          activeResearchCount: stageCounts[StudentLifecycleState.ACTIVE_RESEARCH] ?? 0,
          defenseStageCount:
            (stageCounts[StudentLifecycleState.DEFENSE_SCHEDULED] ?? 0) +
            (stageCounts[StudentLifecycleState.DEFENSE_MINOR_REVISIONS] ?? 0) +
            (stageCounts[StudentLifecycleState.DEFENSE_MAJOR_REVISIONS] ?? 0),
          suspendedInterruptedCount:
            (stageCounts[StudentLifecycleState.SUSPENDED] ?? 0) +
            (stageCounts[StudentLifecycleState.INTERRUPTED] ?? 0),
          graduatedCount: stageCounts[StudentLifecycleState.GRADUATED] ?? 0,
          totalTheses: theses.length,
          studentsNeedingSupervisor,
          defenseReadyThesesCount: theses.filter((t) => t.isReadyForDefense).length,
          committeeCompleteCount: theses.filter((t) => t.committeeSummary.isDecree501Complete)
            .length,
          upcomingSchedulesCount: activeDeptSchedules.filter((s) => s.eventDate >= todayIso)
            .length,
          vivaSchedulesCount: activeDeptSchedules.filter((s) => s.eventType === 'THESIS_VIVA')
            .length,
        },
        stageCounts,
        students,
        theses,
        supervisors,
        schedules: deptSchedules,
        rooms: examWorkspace.rooms.filter(
          (rm) => rm.isActive && (!rm.collegeId || rm.collegeId === targetDept!.college_id)
        ),
        allRooms: examWorkspace.rooms.filter(
          (rm) => !rm.collegeId || rm.collegeId === targetDept!.college_id
        ),
        defenseSchedulingDocuments,
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/department-governance/defense-scheduling-documents',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const thesisId = String(req.body?.thesisId ?? '').trim();
        if (!thesisId) {
          res.status(400).json({
            error: 'THESIS_ID_REQUIRED',
            messageAr: 'يرجى تحديد الرسالة العلمية.',
            messageEn: 'Thesis identifier is required.',
          });
          return;
        }

        const ctx = db
          .prepare(
            `SELECT t.id, p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.id = ?`
          )
          .get(thesisId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'THESIS_NOT_FOUND' });
          return;
        }

        const allowedRoles = [
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        ];
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
          thesisId: ctx.id,
        });

        const schedPermCheck = checkRbacAndScope(
          actor,
          'POST',
          allowedRoles,
          scopeTarget,
          'EXAM_DEFENSE_SCHEDULE_MANAGE'
        );
        if (!schedPermCheck.allowed) {
          res.status(schedPermCheck.status).json(schedPermCheck);
          return;
        }

        const reportPermCheck = checkRbacAndScope(
          actor,
          'POST',
          allowedRoles,
          scopeTarget,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!reportPermCheck.allowed) {
          res.status(reportPermCheck.status).json(reportPermCheck);
          return;
        }

        const result =
          await defenseCommitteeFormService.generateDefenseSchedulingDocumentAndNotify({
            thesisId: ctx.id,
            documentMode:
              req.body?.documentMode === 'DEPT_NOMINATION_DRAFT'
                ? 'DEPT_NOMINATION_DRAFT'
                : 'FORMAL_DEFENSE_ORDER',
            scheduleId:
              typeof req.body?.scheduleId === 'string' && req.body.scheduleId.trim()
                ? req.body.scheduleId.trim()
                : null,
            roomId:
              typeof req.body?.roomId === 'string' && req.body.roomId.trim()
                ? req.body.roomId.trim()
                : null,
            eventDate:
              typeof req.body?.eventDate === 'string' && req.body.eventDate.trim()
                ? req.body.eventDate.trim()
                : null,
            startTime:
              typeof req.body?.startTime === 'string' && req.body.startTime.trim()
                ? req.body.startTime.trim()
                : null,
            endTime:
              typeof req.body?.endTime === 'string' && req.body.endTime.trim()
                ? req.body.endTime.trim()
                : null,
            expectedAttendees:
              req.body?.expectedAttendees !== undefined ? Number(req.body.expectedAttendees) : 25,
            decreeRef: typeof req.body?.decreeRef === 'string' ? req.body.decreeRef : undefined,
            councilSessionRef:
              typeof req.body?.councilSessionRef === 'string'
                ? req.body.councilSessionRef
                : undefined,
            notesAr: typeof req.body?.notesAr === 'string' ? req.body.notesAr : undefined,
            notesEn: typeof req.body?.notesEn === 'string' ? req.body.notesEn : undefined,
            memberEmails: Array.isArray(req.body?.memberEmails) ? req.body.memberEmails : undefined,
            sendCommitteeEmails: req.body?.sendCommitteeEmails !== false,
            notifyStudent: Boolean(req.body?.notifyStudent),
            actorUserId: actor.userId,
            actorRole: actor.activeRole,
            baseUrl: resolveSafeBaseUrl(req),
            ipAddress: req.ip,
          });

        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/department-governance/defense-scheduling-documents/:hash/notify',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const hash = String(req.params.hash ?? '').trim();
        const ctx = db
          .prepare(
            `SELECT dv.hash, p.department_id, d.college_id, t.id as thesis_id
             FROM document_verifications dv
             JOIN students s ON s.id = dv.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             LEFT JOIN theses t ON t.student_id = s.id
             WHERE dv.hash = ? AND dv.form_type = 'defense_committee_formation'`
          )
          .get(hash) as
          | { hash: string; department_id: string; college_id: string; thesis_id: string | null }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'DOCUMENT_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          ],
          resolveEffectiveScopeTarget(actor, {
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
            thesisId: ctx.thesis_id ?? undefined,
          }),
          'EXAM_DEFENSE_SCHEDULE_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = await defenseCommitteeFormService.notifyCommitteeForExistingDocument({
          hash: ctx.hash,
          memberEmails: Array.isArray(req.body?.memberEmails) ? req.body.memberEmails : undefined,
          notifyStudent: Boolean(req.body?.notifyStudent),
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          baseUrl: resolveSafeBaseUrl(req),
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Academic Advisor / Supervisor Meeting Logs (Decree 501 Compliance Dates)
  // ---------------------------------------------------------------------------
  app.get(
    '/api/v1/grad-studies/students/:studentId/advising-meetings',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();

        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        if (
          getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
          actor.linkedStudentId !== studentId
        ) {
          res.status(403).json({
            error: 'STUDENT_ISOLATION',
            messageAr: 'يمكنك الاطلاع على جلسات الإرشاد الخاصة بك فقط.',
            messageEn: 'Students can only view their own advising meeting logs.',
          });
          return;
        }

        const studentThesisId = resolveStudentLatestThesisId(studentId);
        const check = checkRbacAndScope(
          actor,
          'GET',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.COURSE_INSTRUCTOR,
            RoleCode.DEFENSE_COMMITTEE,
            RoleCode.QUALITY_ASSURANCE_OFFICER,
            RoleCode.GRADUATE_STUDENT,
          ],
          resolveEffectiveScopeTarget(actor, {
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
            thesisId: studentThesisId,
          })
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        res.json(advisingSchedulingService.getStudentAdvisingWorkspace(studentId));
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/advising-meetings',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();

        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const studentThesisId = resolveStudentLatestThesisId(studentId);
        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.COURSE_INSTRUCTOR,
          ],
          resolveEffectiveScopeTarget(actor, {
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
            thesisId: studentThesisId,
          }),
          'ADVISING_MEETING_LOG'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const durationParsed =
          req.body?.durationMinutes !== undefined
            ? Number(req.body.durationMinutes)
            : 45;

        const result = advisingSchedulingService.logAdvisingMeeting({
          studentId,
          advisorUserId:
            typeof req.body?.advisorUserId === 'string' ? req.body.advisorUserId : actor.userId,
          sessionType: String(req.body?.sessionType ?? ''),
          deliveryMode:
            typeof req.body?.deliveryMode === 'string' ? req.body.deliveryMode : 'IN_PERSON',
          meetingDate: String(req.body?.meetingDate ?? ''),
          durationMinutes: durationParsed,
          nextComplianceDueDate:
            typeof req.body?.nextComplianceDueDate === 'string'
              ? req.body.nextComplianceDueDate
              : undefined,
          complianceOutcome:
            typeof req.body?.complianceOutcome === 'string'
              ? req.body.complianceOutcome
              : 'ON_TRACK',
          topicsAr: String(req.body?.topicsAr ?? ''),
          topicsEn: typeof req.body?.topicsEn === 'string' ? req.body.topicsEn : undefined,
          actionItemsAr:
            typeof req.body?.actionItemsAr === 'string' ? req.body.actionItemsAr : undefined,
          actionItemsEn:
            typeof req.body?.actionItemsEn === 'string' ? req.body.actionItemsEn : undefined,
          decreeRef: typeof req.body?.decreeRef === 'string' ? req.body.decreeRef : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/advising-meetings/:meetingId/acknowledge',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();
        const meetingId = String(req.params.meetingId ?? '').trim();

        if (
          getEffectiveRoleCode(actor) !== RoleCode.GRADUATE_STUDENT ||
          actor.linkedStudentId !== studentId
        ) {
          res.status(403).json({
            error: 'STUDENT_ACK_ONLY',
            messageAr: 'يمكن للطالب صاحب الملف فقط تأكيد استلام محضر الجلسة.',
            messageEn: 'Only the owning graduate student can acknowledge advising session minutes.',
          });
          return;
        }

        const check = checkRbacAndScope(actor, 'POST', [RoleCode.GRADUATE_STUDENT]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = advisingSchedulingService.acknowledgeAdvisingMeeting({
          studentId,
          meetingId,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/advising-meetings/:meetingId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const meetingId = String(req.params.meetingId ?? '').trim();

        const ctx = db
          .prepare(
            `SELECT a.student_id, p.department_id, d.college_id
             FROM advising_meeting_logs a
             JOIN students s ON s.id = a.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE a.id = ?`
          )
          .get(meetingId) as
          | { student_id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'ADVISING_MEETING_NOT_FOUND' });
          return;
        }

        const studentThesisId = resolveStudentLatestThesisId(ctx.student_id);
        const check = checkRbacAndScope(
          actor,
          'DELETE',
          [
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.ACADEMIC_SUPERVISOR,
            RoleCode.COURSE_INSTRUCTOR,
          ],
          resolveEffectiveScopeTarget(actor, {
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
            thesisId: studentThesisId,
          }),
          'ADVISING_MEETING_LOG'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = advisingSchedulingService.deleteAdvisingMeeting({
          meetingId,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ---------------------------------------------------------------------------
  // Exam & Defense Room Scheduling (Conflict Detection & Capacity Governance)
  // ---------------------------------------------------------------------------
  app.get('/api/v1/grad-studies/exam-schedules', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const workspace = advisingSchedulingService.getExamDefenseWorkspace();
      const { isInScope } = getActorAccessScopeHelper(actor);
      const isGlobalRole = [
        RoleCode.UNIVERSITY_VP_ACADEMIC,
        RoleCode.UNIVERSITY_GRAD_DIRECTOR,
        RoleCode.GRAD_REGISTRAR,
        RoleCode.QUALITY_ASSURANCE_OFFICER,
        RoleCode.SYSTEM_ADMIN,
      ].includes(getEffectiveRoleCode(actor));

      const filteredSchedules = isGlobalRole
        ? workspace.schedules
        : workspace.schedules.filter((s) =>
            isInScope({
              collegeId: s.collegeId ?? undefined,
              departmentId: s.departmentId ?? undefined,
              studentId: s.studentId ?? undefined,
              thesisId: s.thesisId ?? undefined,
              courseId: s.courseId ?? undefined,
            })
          );

      const todayIso = new Date().toISOString().slice(0, 10);
      const activeScheduled = filteredSchedules.filter((s) => s.status === 'SCHEDULED');

      res.json({
        rooms: workspace.rooms,
        schedules: filteredSchedules,
        summary: {
          totalScheduled: activeScheduled.length,
          upcomingCount: activeScheduled.filter((s) => s.eventDate >= todayIso).length,
          vivaCount: activeScheduled.filter((s) => s.eventType === 'THESIS_VIVA').length,
          comprehensiveCount: activeScheduled.filter(
            (s) => s.eventType === 'COMPREHENSIVE_EXAM'
          ).length,
          courseExamCount: activeScheduled.filter((s) => s.eventType === 'COURSE_EXAM').length,
          activeRoomsCount: workspace.rooms.filter((r) => r.isActive).length,
        },
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/exam-schedules/conflicts',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const roomId = String(req.query.roomId ?? '').trim();
        const eventDate = String(req.query.eventDate ?? '').trim();
        const startTime = String(req.query.startTime ?? '').trim();
        const endTime = String(req.query.endTime ?? '').trim();
        const studentId =
          typeof req.query.studentId === 'string' && req.query.studentId.trim()
            ? req.query.studentId.trim()
            : null;
        const thesisId =
          typeof req.query.thesisId === 'string' && req.query.thesisId.trim()
            ? req.query.thesisId.trim()
            : null;
        const leadFacultyUserId =
          typeof req.query.leadFacultyUserId === 'string' && req.query.leadFacultyUserId.trim()
            ? req.query.leadFacultyUserId.trim()
            : null;
        const excludeScheduleId =
          typeof req.query.excludeScheduleId === 'string' && req.query.excludeScheduleId.trim()
            ? req.query.excludeScheduleId.trim()
            : null;

        const preview = advisingSchedulingService.inspectScheduleAvailability({
          roomId,
          eventDate,
          startTime,
          endTime,
          studentId,
          thesisId,
          leadFacultyUserId,
          excludeScheduleId,
        });

        const isGlobalRole = [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
          RoleCode.SYSTEM_ADMIN,
        ].includes(getEffectiveRoleCode(actor));

        const { isInScope } = getActorAccessScopeHelper(actor);
        const schedStmt = db.prepare(
          'SELECT college_id, department_id, student_id, thesis_id, course_id FROM exam_defense_schedules WHERE id = ?'
        );
        const scopeCache = new Map<string, boolean>();
        const isScheduleInActorScope = (schedId: string): boolean => {
          if (isGlobalRole) return true;
          if (scopeCache.has(schedId)) return scopeCache.get(schedId)!;
          const ctxRow = schedStmt.get(schedId) as
            | {
                college_id: string | null;
                department_id: string | null;
                student_id: string | null;
                thesis_id: string | null;
                course_id: string | null;
              }
            | undefined;
          const ok = ctxRow
            ? isInScope({
                collegeId: ctxRow.college_id ?? undefined,
                departmentId: ctxRow.department_id ?? undefined,
                studentId: ctxRow.student_id ?? undefined,
                thesisId: ctxRow.thesis_id ?? undefined,
                courseId: ctxRow.course_id ?? undefined,
              })
            : false;
          scopeCache.set(schedId, ok);
          return ok;
        };

        const conflicts = isGlobalRole
          ? preview.conflicts
          : preview.conflicts.flatMap((c) => {
              if (isScheduleInActorScope(c.conflictingScheduleId)) return [c];
              if (c.conflictType === 'ROOM') {
                return [
                  {
                    ...c,
                    conflictingScheduleId: 'RESTRICTED',
                    conflictingTitleAr: 'موعد محجوز في قاعة مشتركة',
                    conflictingTitleEn: 'Reserved slot in shared campus room',
                  },
                ];
              }
              if (c.conflictType === 'FACULTY' || c.conflictType === 'COMMITTEE_MEMBER') {
                return [
                  {
                    ...c,
                    conflictingScheduleId: 'RESTRICTED',
                    conflictingTitleAr: 'ارتباط أكاديمي مجدول في وحدة أخرى',
                    conflictingTitleEn: 'Scheduled commitment in another academic unit',
                  },
                ];
              }
              return [];
            });

        const roomDaySchedules = preview.roomDaySchedules.map((slot) =>
          isScheduleInActorScope(slot.scheduleId)
            ? slot
            : {
                ...slot,
                scheduleId: 'RESTRICTED',
                titleAr: 'موعد محجوز في قاعة مشتركة',
                titleEn: 'Reserved slot in shared campus room',
                leadFacultyNameAr: null,
                leadFacultyNameEn: null,
                studentNameAr: null,
                studentNameEn: null,
                isRestricted: true,
              }
        );

        const memberSchedules = preview.memberSchedules.map((member) => ({
          ...member,
          busySlots: member.busySlots.map((slot) =>
            isScheduleInActorScope(slot.scheduleId)
              ? slot
              : {
                  ...slot,
                  scheduleId: 'RESTRICTED',
                  titleAr: 'ارتباط أكاديمي مجدول في وحدة أخرى',
                  titleEn: 'Scheduled commitment in another academic unit',
                  isRestricted: true,
                }
          ),
        }));

        res.json({
          hasConflict: conflicts.length > 0,
          roomOccupied: preview.roomOccupied,
          hasCommitteeConflict: preview.hasCommitteeConflict,
          hasStudentConflict: preview.hasStudentConflict,
          selectedRoom: preview.selectedRoom,
          conflicts,
          roomDaySchedules,
          memberSchedules,
          suggestedFreeSlots: preview.suggestedFreeSlots,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/campus-rooms', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      let collegeId =
        typeof req.body?.collegeId === 'string' && req.body.collegeId.trim()
          ? req.body.collegeId.trim()
          : null;

      // College-scoped deans adding a room without selecting a college default to their own college
      if (!collegeId) {
        const collegeScope = actor.scopes.find((s) => s.scopeLevel === ScopeLevel.COLLEGE);
        const hasUnivScope = actor.scopes.some(
          (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
        );
        if (collegeScope && !hasUnivScope) {
          collegeId = collegeScope.targetId;
        }
      }

      const requiredScope = collegeId
        ? resolveEffectiveScopeTarget(actor, { collegeId })
        : resolveEffectiveScopeTarget(actor, {});

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.GRAD_REGISTRAR,
        ],
        requiredScope,
        'EXAM_DEFENSE_SCHEDULE_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const room = advisingSchedulingService.createCampusRoom({
        code: String(req.body?.code ?? ''),
        nameAr: String(req.body?.nameAr ?? ''),
        nameEn: typeof req.body?.nameEn === 'string' ? req.body.nameEn : undefined,
        buildingAr: String(req.body?.buildingAr ?? ''),
        buildingEn: typeof req.body?.buildingEn === 'string' ? req.body.buildingEn : undefined,
        roomType: typeof req.body?.roomType === 'string' ? req.body.roomType : undefined,
        floorLabel: typeof req.body?.floorLabel === 'string' ? req.body.floorLabel : null,
        equipment: Array.isArray(req.body?.equipment) ? req.body.equipment : [],
        notes: typeof req.body?.notes === 'string' ? req.body.notes : null,
        collegeId,
        capacity: Number(req.body?.capacity ?? 30),
        isVirtual: Boolean(req.body?.isVirtual),
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });

      res.status(201).json({ room });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/campus-rooms/:roomId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const roomId = String(req.params.roomId ?? '').trim();
        const existing = db
          .prepare('SELECT id, college_id FROM campus_rooms WHERE id = ?')
          .get(roomId) as { id: string; college_id: string | null } | undefined;

        if (!existing) {
          res.status(404).json({
            error: 'ROOM_NOT_FOUND',
            messageAr: 'القاعة المحددة غير موجودة.',
            messageEn: 'Campus room not found.',
          });
          return;
        }

        const effectiveRole = getEffectiveRoleCode(actor);
        const hasUnivScope =
          actor.scopes.some(
            (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
          ) ||
          effectiveRole === RoleCode.SYSTEM_ADMIN ||
          effectiveRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR;

        const scopeTarget = existing.college_id
          ? resolveEffectiveScopeTarget(actor, { collegeId: existing.college_id })
          : !hasUnivScope
            ? { level: ScopeLevel.UNIVERSITY, targetId: 'univ-alrifaq' }
            : undefined;

        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.GRAD_REGISTRAR,
          ],
          scopeTarget,
          'EXAM_DEFENSE_SCHEDULE_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const nextCollegeId =
          req.body?.collegeId !== undefined
            ? typeof req.body.collegeId === 'string' && req.body.collegeId.trim()
              ? req.body.collegeId.trim()
              : null
            : undefined;

        if (nextCollegeId !== undefined && nextCollegeId !== existing.college_id) {
          const targetScope = nextCollegeId
            ? resolveEffectiveScopeTarget(actor, { collegeId: nextCollegeId })
            : !hasUnivScope
              ? { level: ScopeLevel.UNIVERSITY, targetId: 'univ-alrifaq' }
              : undefined;
          const reScopeCheck = checkRbacAndScope(
            actor,
            'PATCH',
            [
              RoleCode.UNIVERSITY_GRAD_DIRECTOR,
              RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
              RoleCode.GRAD_REGISTRAR,
            ],
            targetScope,
            'EXAM_DEFENSE_SCHEDULE_MANAGE'
          );
          if (!reScopeCheck.allowed) {
            res.status(reScopeCheck.status).json(reScopeCheck);
            return;
          }
        }

        const room = advisingSchedulingService.updateCampusRoom({
          roomId,
          nameAr: typeof req.body?.nameAr === 'string' ? req.body.nameAr : undefined,
          nameEn: typeof req.body?.nameEn === 'string' ? req.body.nameEn : undefined,
          buildingAr: typeof req.body?.buildingAr === 'string' ? req.body.buildingAr : undefined,
          buildingEn: typeof req.body?.buildingEn === 'string' ? req.body.buildingEn : undefined,
          roomType: typeof req.body?.roomType === 'string' ? req.body.roomType : undefined,
          floorLabel:
            req.body?.floorLabel !== undefined
              ? typeof req.body.floorLabel === 'string'
                ? req.body.floorLabel
                : null
              : undefined,
          equipment: Array.isArray(req.body?.equipment) ? req.body.equipment : undefined,
          notes:
            req.body?.notes !== undefined
              ? typeof req.body.notes === 'string'
                ? req.body.notes
                : null
              : undefined,
          collegeId: nextCollegeId,
          capacity: req.body?.capacity !== undefined ? Number(req.body.capacity) : undefined,
          isVirtual:
            typeof req.body?.isVirtual === 'boolean' ? req.body.isVirtual : undefined,
          isActive:
            typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json({ room });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/campus-rooms/:roomId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const roomId = String(req.params.roomId ?? '').trim();
        const existing = db
          .prepare('SELECT id, college_id FROM campus_rooms WHERE id = ?')
          .get(roomId) as { id: string; college_id: string | null } | undefined;

        if (!existing) {
          res.status(404).json({
            error: 'ROOM_NOT_FOUND',
            messageAr: 'القاعة المحددة غير موجودة.',
            messageEn: 'Campus room not found.',
          });
          return;
        }

        const effectiveRole = getEffectiveRoleCode(actor);
        const hasUnivScope =
          actor.scopes.some(
            (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
          ) ||
          effectiveRole === RoleCode.SYSTEM_ADMIN ||
          effectiveRole === RoleCode.UNIVERSITY_GRAD_DIRECTOR;

        const scopeTarget = existing.college_id
          ? resolveEffectiveScopeTarget(actor, { collegeId: existing.college_id })
          : !hasUnivScope
            ? { level: ScopeLevel.UNIVERSITY, targetId: 'univ-alrifaq' }
            : undefined;

        const check = checkRbacAndScope(
          actor,
          'DELETE',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.GRAD_REGISTRAR,
          ],
          scopeTarget,
          'EXAM_DEFENSE_SCHEDULE_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const result = advisingSchedulingService.deleteCampusRoom({
          roomId,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/exam-schedules', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId =
        typeof req.body?.studentId === 'string' && req.body.studentId.trim()
          ? req.body.studentId.trim()
          : null;
      const courseId =
        typeof req.body?.courseId === 'string' && req.body.courseId.trim()
          ? req.body.courseId.trim()
          : null;

      let scopeTarget: { collegeId?: string; departmentId?: string } = {};
      if (studentId) {
        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;
        if (stuCtx) {
          scopeTarget = {
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
          };
        }
      } else if (courseId) {
        const crsCtx = db
          .prepare(
            `SELECT c.department_id, d.college_id
             FROM courses c
             JOIN departments d ON d.id = c.department_id
             WHERE c.id = ?`
          )
          .get(courseId) as { department_id: string; college_id: string } | undefined;
        if (crsCtx) {
          scopeTarget = { departmentId: crsCtx.department_id, collegeId: crsCtx.college_id };
        }
      }

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        resolveEffectiveScopeTarget(actor, scopeTarget),
        'EXAM_DEFENSE_SCHEDULE_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const result = advisingSchedulingService.createExamDefenseSchedule({
        eventType: String(req.body?.eventType ?? ''),
        termCode: typeof req.body?.termCode === 'string' ? req.body.termCode : undefined,
        titleAr: String(req.body?.titleAr ?? ''),
        titleEn: typeof req.body?.titleEn === 'string' ? req.body.titleEn : undefined,
        roomId: String(req.body?.roomId ?? ''),
        studentId,
        courseId,
        leadFacultyUserId:
          typeof req.body?.leadFacultyUserId === 'string' && req.body.leadFacultyUserId.trim()
            ? req.body.leadFacultyUserId.trim()
            : null,
        eventDate: String(req.body?.eventDate ?? ''),
        startTime: String(req.body?.startTime ?? ''),
        endTime: String(req.body?.endTime ?? ''),
        expectedAttendees:
          req.body?.expectedAttendees !== undefined ? Number(req.body.expectedAttendees) : 15,
        decreeRef: typeof req.body?.decreeRef === 'string' ? req.body.decreeRef : undefined,
        notes: typeof req.body?.notes === 'string' ? req.body.notes : undefined,
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });

      res.status(201).json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/exam-schedules/:scheduleId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const scheduleId = String(req.params.scheduleId ?? '').trim();

        const ctx = db
          .prepare(
            'SELECT id, college_id, department_id, student_id FROM exam_defense_schedules WHERE id = ?'
          )
          .get(scheduleId) as
          | {
              id: string;
              college_id: string | null;
              department_id: string | null;
              student_id: string | null;
            }
          | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'SCHEDULE_NOT_FOUND' });
          return;
        }

        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
          ],
          resolveEffectiveScopeTarget(actor, {
            collegeId: ctx.college_id ?? undefined,
            departmentId: ctx.department_id ?? undefined,
          }),
          'EXAM_DEFENSE_SCHEDULE_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const workspace = advisingSchedulingService.updateExamDefenseSchedule({
          scheduleId,
          status:
            typeof req.body?.status === 'string'
              ? (req.body.status as 'SCHEDULED' | 'COMPLETED' | 'CANCELLED')
              : undefined,
          roomId: typeof req.body?.roomId === 'string' ? req.body.roomId : undefined,
          eventDate: typeof req.body?.eventDate === 'string' ? req.body.eventDate : undefined,
          startTime: typeof req.body?.startTime === 'string' ? req.body.startTime : undefined,
          endTime: typeof req.body?.endTime === 'string' ? req.body.endTime : undefined,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(workspace);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/students/:studentId/graduation-eligibility',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();
        if (!studentId || studentId.length > 120) {
          res.status(400).json({
            error: 'INVALID_STUDENT_ID',
            messageAr: 'معرّف الطالب غير صالح.',
            messageEn: 'Invalid studentId.',
          });
          return;
        }

        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const effRole = getEffectiveRoleCode(actor);
        if (effRole === RoleCode.GRADUATE_STUDENT && actor.linkedStudentId !== studentId) {
          res.status(403).json({
            error: 'STUDENT_ISOLATION',
            messageAr: 'يمكنك الاطلاع على أهلية التخرج الخاصة بملفك الشخصي فقط.',
            messageEn: 'Students may only view graduation eligibility for their own record.',
          });
          return;
        }

        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const scopeAllowed = getActorAccessScopeHelper(actor).isInScope({
          studentId,
          departmentId: stuCtx.department_id,
          collegeId: stuCtx.college_id,
          thesisId: resolveStudentLatestThesisId(studentId),
        });
        if (!scopeAllowed) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بعرض بيانات طالب خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: student falls outside your assigned academic scope.',
          });
          return;
        }

        const eligibility = evaluateGraduationDocumentEligibility(db, studentId);
        const acadParams = getAcademicParameters(db);
        if (
          effRole === RoleCode.GRADUATE_STUDENT &&
          acadParams.enforceFinancialHoldMasking &&
          eligibility.details.financialHold
        ) {
          res.json({
            eligibility: {
              ...eligibility,
              details: {
                ...eligibility.details,
                cumulativeGpa: 0,
              },
            },
          });
          return;
        }

        res.json({ eligibility });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/students/:studentId/graduation-clearance',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();
        if (!studentId || studentId.length > 120) {
          res.status(400).json({
            error: 'INVALID_STUDENT_ID',
            messageAr: 'معرّف الطالب غير صالح.',
            messageEn: 'Invalid studentId.',
          });
          return;
        }

        const stuCtx = db
          .prepare(
            `SELECT s.id, s.current_state, s.clearance_completed, s.clearance_completed_at,
                    s.clearance_decree_ref, s.clearance_notes,
                    p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as
          | {
              id: string;
              current_state: string;
              clearance_completed: number;
              clearance_completed_at: string | null;
              clearance_decree_ref: string | null;
              clearance_notes: string | null;
              department_id: string;
              college_id: string;
            }
          | undefined;

        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const allowedClearanceRoles = [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.GRAD_REGISTRAR,
        ];
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: stuCtx.department_id,
          collegeId: stuCtx.college_id,
          thesisId: resolveStudentLatestThesisId(studentId),
        });
        const check = checkRbacAndScope(
          actor,
          'POST',
          allowedClearanceRoles,
          scopeTarget,
          'GRADUATION_CLEARANCE_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADUATION_CLEARANCE_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const nowMs = Date.now();
        const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
          (ov) =>
            ov.permissionCode === 'GRADUATION_CLEARANCE_MANAGE' &&
            ov.effect === 'ALLOW' &&
            (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
        );
        if (
          !hasExplicitAllow &&
          !getActorAccessScopeHelper(actor).isInScope({
            studentId,
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
            thesisId: resolveStudentLatestThesisId(studentId),
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بتعديل إخلاء الطرف لطالب خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: student falls outside your assigned academic scope.',
          });
          return;
        }

        if (typeof req.body?.cleared !== 'boolean') {
          res.status(400).json({
            error: 'INVALID_CLEARANCE_PAYLOAD',
            messageAr: 'يجب تحديد حالة إخلاء الطرف (cleared) كقيمة منطقية صحيحة.',
            messageEn: 'Field cleared must be a boolean.',
          });
          return;
        }

        const cleared = Boolean(req.body.cleared);
        const decreeRef =
          typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim().slice(0, 120) : '';
        const notes =
          typeof req.body?.notes === 'string' && req.body.notes.trim()
            ? req.body.notes.trim().slice(0, 500)
            : null;

        if (cleared && decreeRef.length < 3) {
          res.status(400).json({
            error: 'MISSING_CLEARANCE_REF',
            messageAr: 'يرجى إدخال رقم نموذج / قرار إخلاء الطرف الإداري (3 أحرف على الأقل).',
            messageEn: 'A valid graduation clearance reference number (min 3 characters) is required.',
          });
          return;
        }

        const nowIso = new Date().toISOString();
        db.transaction(() => {
          db.prepare(
            `UPDATE students
             SET clearance_completed = ?,
                 clearance_completed_at = ?,
                 clearance_decree_ref = ?,
                 clearance_notes = ?,
                 clearance_by_user_id = ?
             WHERE id = ?`
          ).run(
            cleared ? 1 : 0,
            cleared ? nowIso : null,
            cleared ? decreeRef : decreeRef || null,
            notes,
            actor.userId,
            studentId
          );

          writeAuditLog(db, {
            userId: actor.userId,
            roleUsed: actor.activeRole,
            action: cleared ? 'CONFIRM_GRADUATION_CLEARANCE' : 'REVOKE_GRADUATION_CLEARANCE',
            entityType: 'students',
            entityId: studentId,
            oldValues: {
              clearanceCompleted: Number(stuCtx.clearance_completed) === 1,
              clearanceCompletedAt: stuCtx.clearance_completed_at,
              decreeRef: stuCtx.clearance_decree_ref,
              notes: stuCtx.clearance_notes,
            },
            newValues: {
              clearanceCompleted: cleared,
              clearanceCompletedAt: cleared ? nowIso : null,
              decreeRef: cleared ? decreeRef : decreeRef || null,
              notes,
            },
            decreeRef: decreeRef || 'GRADUATION-CLEARANCE',
            ipAddress: req.ip,
          });
        })();

        const refreshed = db
          .prepare(
            `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                    p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                    p.required_credits, p.max_retake_credits_cap, p.max_suspension_terms,
                    p.min_graduation_gpa, p.min_course_pass_grade,
                    d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                    c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                    COALESCE((
                      SELECT ROUND(
                        COALESCE(SUM(CASE WHEN tle.direction = 'DEBIT' THEN tle.amount ELSE 0 END), 0) -
                        COALESCE(SUM(CASE WHEN tle.direction = 'CREDIT' THEN tle.amount ELSE 0 END), 0),
                        2
                      )
                      FROM tuition_ledger_entries tle
                      WHERE tle.student_id = s.id
                    ), 0) as tuition_balance_due
             FROM students s
             JOIN users u ON u.id = s.user_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             JOIN colleges c ON c.id = d.college_id
             WHERE s.id = ?`
          )
          .get(studentId) as Record<string, unknown>;

        const eligibility = evaluateGraduationDocumentEligibility(db, studentId);
        const notifRes = cleared
          ? enqueueGraduationReadinessNotificationIfEligible(db, {
              studentId,
              isEligible: eligibility.eligible,
              clearanceDecreeRef: decreeRef,
              actorUserId: actor.userId,
            })
          : { enqueued: false, outboxId: null };

        res.json({
          student: formatStudentRow(refreshed, false),
          eligibility,
          readinessNotificationEnqueued: notifRes.enqueued,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/graduation-pipeline',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
          RoleCode.SYSTEM_ADMIN,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const { isInScope } = getActorAccessScopeHelper(actor);
        const pipeline = reportsService.getGraduationPipeline({
          actorRole: getEffectiveRoleCode(actor),
          isInScope,
        });
        res.json(pipeline);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/reports/issue-graduation-package',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.body?.studentId ?? '').trim();
        if (!studentId || studentId.length > 120) {
          res.status(400).json({
            error: 'INVALID_STUDENT_ID',
            messageAr: 'معرّف الطالب غير صالح.',
            messageEn: 'Invalid studentId.',
          });
          return;
        }

        const stuCtx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!stuCtx) {
          res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
          return;
        }

        const studentThesisId = resolveStudentLatestThesisId(studentId);
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: stuCtx.department_id,
          collegeId: stuCtx.college_id,
          thesisId: studentThesisId,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.GRAD_REGISTRAR,
          ],
          scopeTarget,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'OFFICIAL_REPORT_ISSUE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const nowMs = Date.now();
        const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
          (ov) =>
            ov.permissionCode === 'OFFICIAL_REPORT_ISSUE' &&
            ov.effect === 'ALLOW' &&
            (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
        );
        if (
          !hasExplicitAllow &&
          !getActorAccessScopeHelper(actor).isInScope({
            studentId,
            departmentId: stuCtx.department_id,
            collegeId: stuCtx.college_id,
            thesisId: studentThesisId,
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بإصدار حزمة التخرج لطالب خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: student falls outside your assigned academic scope.',
          });
          return;
        }

        const autoArchive = Boolean(req.body?.autoArchive);
        if (autoArchive) {
          const archiveCheck = checkRbacAndScope(
            actor,
            'POST',
            [RoleCode.UNIVERSITY_GRAD_DIRECTOR, RoleCode.GRAD_REGISTRAR],
            scopeTarget,
            'GRADUATE_ARCHIVE_MANAGE'
          );
          if (!archiveCheck.allowed) {
            res.status(archiveCheck.status).json(archiveCheck);
            return;
          }
          const archiveMfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADUATE_ARCHIVE_MANAGE');
          if (!archiveMfaCheck.allowed) {
            res.status(archiveMfaCheck.status).json(archiveMfaCheck);
            return;
          }
        }

        const decreeRefOverride =
          typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim().slice(0, 120) : undefined;
        const baseUrl = resolveSafeBaseUrl(req);
        const pkg = await reportsService.issueGraduationPackage({
          studentId,
          actorUserId: actor.userId,
          actorRole: getEffectiveRoleCode(actor),
          baseUrl,
          ipAddress: req.ip,
          decreeRefOverride,
        });

        let archivedRecord: {
          archiveId: string;
          archiveRef: string;
          alreadyArchived?: boolean;
        } | null = null;

        if (autoArchive) {
          const existingArchive = db
            .prepare('SELECT id, archive_ref FROM graduated_student_archives WHERE student_id = ?')
            .get(studentId) as { id: string; archive_ref: string } | undefined;
          if (existingArchive) {
            archivedRecord = {
              archiveId: existingArchive.id,
              archiveRef: existingArchive.archive_ref,
              alreadyArchived: true,
            };
          } else {
            const dossier = archiveService.archiveGraduatedStudent({
              actor,
              studentId,
              archiveBoxCode:
                typeof req.body?.archiveBoxCode === 'string' ? req.body.archiveBoxCode : undefined,
              archiveLocation:
                typeof req.body?.archiveLocation === 'string'
                  ? req.body.archiveLocation
                  : undefined,
              archiveNotes:
                typeof req.body?.archiveNotes === 'string' ? req.body.archiveNotes : undefined,
              ipAddress: req.ip,
            });
            archivedRecord = {
              archiveId: dossier.id,
              archiveRef: dossier.archiveRef,
              alreadyArchived: false,
            };
          }
        }

        res.status(201).json({
          ...pkg,
          archivedRecord,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/reports/issue', authGuard, async (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const studentId = String(req.body?.studentId ?? '').trim();
      const formType = String(req.body?.formType ?? 'official_transcript') as ReportFormType;
      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'يمكنك إصدار مسودة لوثائقك الشخصية فقط.',
          messageEn: 'Students can only generate drafts of their own documents.',
        });
        return;
      }

      const stuCtx = db
        .prepare(
          `SELECT s.id, p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { id: string; department_id: string; college_id: string } | undefined;

      if (!stuCtx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const studentThesisId = resolveStudentLatestThesisId(studentId);
      const scopeTarget = resolveEffectiveScopeTarget(actor, {
        departmentId: stuCtx.department_id,
        collegeId: stuCtx.college_id,
        thesisId: studentThesisId,
      });

      const effReportRole = getEffectiveRoleCode(actor);
      const requiredReportPerm =
        effReportRole === RoleCode.GRADUATE_STUDENT
          ? 'STUDENT_DRAFT_REPORT_VIEW'
          : 'OFFICIAL_REPORT_ISSUE';

      const ALL_REPORT_FORM_TYPES: ReportFormType[] = [
        'official_transcript',
        'graduation_certificate',
        'enrollment_certificate',
        'thesis_proposal_form',
        'periodic_progress_report',
        'defense_committee_formation',
        'defense_verdict_minutes',
        'course_results_roster',
        'batch_student_profiles',
        'student_profile_credential',
        'suspension_request_form',
        'course_withdrawal_form',
        'incomplete_course_form',
        'file_withdrawal_form',
      ];
      const VALID_FORM_TYPE_SET = new Set<string>(ALL_REPORT_FORM_TYPES);

      const ALLOWED_FORM_TYPES_BY_ROLE: Record<string, Set<ReportFormType>> = {
        [RoleCode.GRADUATE_STUDENT]: new Set([
          'official_transcript',
          'enrollment_certificate',
          'suspension_request_form',
          'course_withdrawal_form',
          'incomplete_course_form',
          'file_withdrawal_form',
        ]),
        [RoleCode.ACADEMIC_SUPERVISOR]: new Set([
          'thesis_proposal_form',
          'periodic_progress_report',
        ]),
        [RoleCode.DEFENSE_COMMITTEE]: new Set([
          'defense_committee_formation',
          'defense_verdict_minutes',
        ]),
        [RoleCode.HEAD_OF_DEPARTMENT]: new Set([
          'enrollment_certificate',
          'thesis_proposal_form',
          'periodic_progress_report',
          'defense_committee_formation',
          'suspension_request_form',
          'course_withdrawal_form',
          'incomplete_course_form',
        ]),
        [RoleCode.GRAD_REGISTRAR]: new Set(ALL_REPORT_FORM_TYPES),
        [RoleCode.COLLEGE_DEAN_GRAD_CHAIR]: new Set(ALL_REPORT_FORM_TYPES),
        [RoleCode.UNIVERSITY_GRAD_DIRECTOR]: new Set(ALL_REPORT_FORM_TYPES),
        [RoleCode.UNIVERSITY_VP_ACADEMIC]: new Set(ALL_REPORT_FORM_TYPES),
      };

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.ACADEMIC_SUPERVISOR,
          RoleCode.DEFENSE_COMMITTEE,
          RoleCode.GRADUATE_STUDENT,
        ],
        scopeTarget,
        requiredReportPerm
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      if (requiredReportPerm === 'OFFICIAL_REPORT_ISSUE') {
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'OFFICIAL_REPORT_ISSUE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
      }
      if (!VALID_FORM_TYPE_SET.has(formType)) {
        res.status(400).json({
          error: 'INVALID_FORM_TYPE',
          messageAr: 'نوع الوثيقة المطلوب إصدارها غير معروف.',
          messageEn: `Unknown official report formType (${formType}).`,
        });
        return;
      }
      const allowedFormSet = ALLOWED_FORM_TYPES_BY_ROLE[effReportRole];
      if (!allowedFormSet || !allowedFormSet.has(formType)) {
        res.status(403).json({
          error: 'FORBIDDEN_REPORT_FORM_TYPE',
          messageAr: `دورك الوظيفي (${effReportRole}) غير مخوّل لإصدار نموذج (${formType}).`,
          messageEn: `Role (${effReportRole}) is not permitted to issue report form type (${formType}).`,
        });
        return;
      }

      const nowMs = Date.now();
      const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
        (ov) =>
          (ov.permissionCode === requiredReportPerm ||
            ov.permissionCode === 'OFFICIAL_REPORT_ISSUE') &&
          ov.effect === 'ALLOW' &&
          (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
      );
      if (
        !hasExplicitAllow &&
        !getActorAccessScopeHelper(actor).isInScope({
          studentId,
          departmentId: stuCtx.department_id,
          collegeId: stuCtx.college_id,
          thesisId: studentThesisId,
        })
      ) {
        res.status(403).json({
          error: 'SCOPE_VIOLATION',
          messageAr: 'غير مصرح لك بإصدار وثيقة لطالب خارج نطاق صلاحياتك.',
          messageEn: 'Access denied: student falls outside your assigned academic scope.',
        });
        return;
      }

      const rawFormMeta =
        req.body?.formMeta && typeof req.body.formMeta === 'object' ? req.body.formMeta : {};
      const formMeta = {
        termCode:
          typeof rawFormMeta.termCode === 'string'
            ? rawFormMeta.termCode
            : typeof req.body?.termCode === 'string'
              ? req.body.termCode
              : undefined,
        courseId:
          typeof rawFormMeta.courseId === 'string'
            ? rawFormMeta.courseId
            : typeof req.body?.courseId === 'string'
              ? req.body.courseId
              : undefined,
        withdrawalScope:
          rawFormMeta.withdrawalScope === 'COURSE' || rawFormMeta.withdrawalScope === 'SEMESTER'
            ? (rawFormMeta.withdrawalScope as 'COURSE' | 'SEMESTER')
            : undefined,
        suspensionTerms:
          rawFormMeta.suspensionTerms !== undefined ? Number(rawFormMeta.suspensionTerms) : undefined,
        incompleteDeadline:
          typeof rawFormMeta.incompleteDeadline === 'string'
            ? rawFormMeta.incompleteDeadline
            : undefined,
        reason:
          typeof rawFormMeta.reason === 'string'
            ? rawFormMeta.reason
            : typeof req.body?.reason === 'string'
              ? req.body.reason
              : undefined,
        clearanceNotes:
          typeof rawFormMeta.clearanceNotes === 'string' ? rawFormMeta.clearanceNotes : undefined,
      };

      const baseUrl = resolveSafeBaseUrl(req);
      const payload = await reportsService.issueVerifiedReport({
        studentId,
        formType,
        actorUserId: actor.userId,
        actorRole: effReportRole,
        baseUrl,
        ipAddress: req.ip,
        formMeta,
      });

      res.json(payload);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/students/:studentId/profile-qr',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const studentId = String(req.params.studentId ?? '').trim();

        if (!studentId || studentId.length > 120) {
          res.status(400).json({
            error: 'INVALID_STUDENT_ID',
            messageAr: 'معرّف الطالب غير صالح.',
            messageEn: 'Invalid studentId.',
          });
          return;
        }

        if (
          getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
          actor.linkedStudentId !== studentId
        ) {
          res.status(403).json({
            error: 'STUDENT_ISOLATION',
            messageAr: 'يمكنك توليد رمز QR التعريفي لملفك الشخصي فقط.',
            messageEn: 'Students can only generate signed QR credentials for their own profile.',
          });
          return;
        }

        const ctx = db
          .prepare(
            `SELECT s.id, p.department_id, d.college_id
             FROM students s
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE s.id = ?`
          )
          .get(studentId) as
          | { id: string; department_id: string; college_id: string }
          | undefined;

        if (!ctx) {
          res.status(404).json({
            error: 'STUDENT_NOT_FOUND',
            messageAr: 'ملف الطالب غير موجود.',
            messageEn: 'Student record not found.',
          });
          return;
        }

        const studentThesisId = resolveStudentLatestThesisId(studentId);
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
          thesisId: studentThesisId,
        });

        const allowedRoles = [
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
          RoleCode.COURSE_INSTRUCTOR,
          RoleCode.ACADEMIC_SUPERVISOR,
          RoleCode.DEFENSE_COMMITTEE,
          RoleCode.GRADUATE_STUDENT,
        ];

        const effQrRole = getEffectiveRoleCode(actor);
        const requiredQrPerm =
          effQrRole === RoleCode.GRADUATE_STUDENT
            ? 'STUDENT_DRAFT_REPORT_VIEW'
            : 'OFFICIAL_REPORT_ISSUE';

        const check = checkRbacAndScope(
          actor,
          'POST',
          allowedRoles,
          scopeTarget,
          requiredQrPerm
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const nowMs = Date.now();
        const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
          (ov) =>
            (ov.permissionCode === requiredQrPerm ||
              ov.permissionCode === 'OFFICIAL_REPORT_ISSUE') &&
            ov.effect === 'ALLOW' &&
            (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
        );
        if (
          !hasExplicitAllow &&
          !getActorAccessScopeHelper(actor).isInScope({
            studentId,
            departmentId: ctx.department_id,
            collegeId: ctx.college_id,
            thesisId: studentThesisId,
          })
        ) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بإصدار رمز QR لطالب خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: student falls outside your assigned academic scope.',
          });
          return;
        }

        const baseUrl = resolveSafeBaseUrl(req);

        const payload = await reportsService.issueStudentProfileQr({
          studentId,
          actorUserId: actor.userId,
          actorRole: effQrRole as RoleCode,
          baseUrl,
          ipAddress: req.ip,
        });

        res.json(payload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/reports/course-roster',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const courseId = String(req.body?.courseId ?? '').trim();
        const termCode =
          typeof req.body?.termCode === 'string' && req.body.termCode.trim()
            ? req.body.termCode.trim()
            : undefined;

        if (!courseId) {
          res.status(400).json({
            error: 'COURSE_ID_REQUIRED',
            messageAr: 'يرجى تحديد معرف المقرر الدراسي.',
            messageEn: 'courseId is required.',
          });
          return;
        }

        const ctx = db
          .prepare(
            `SELECT c.id, c.department_id, d.college_id
             FROM courses c
             JOIN departments d ON d.id = c.department_id
             WHERE c.id = ?`
          )
          .get(courseId) as { id: string; department_id: string; college_id: string } | undefined;

        if (!ctx) {
          res.status(404).json({ error: 'COURSE_NOT_FOUND' });
          return;
        }

        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          courseId: ctx.id,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.COURSE_INSTRUCTOR,
          ],
          scopeTarget,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const baseUrl = resolveSafeBaseUrl(req);
        const payload = await reportsService.issueCourseRosterReport({
          courseId: ctx.id,
          termCode,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          baseUrl,
          ipAddress: req.ip,
        });

        res.json(payload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/reports/batch-profiles',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.COURSE_INSTRUCTOR,
            RoleCode.ACADEMIC_SUPERVISOR,
          ],
          undefined,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const rawStudentIds: unknown[] = Array.isArray(req.body?.studentIds)
          ? req.body.studentIds
          : [];
        const studentIds = rawStudentIds
          .filter((x): x is string => typeof x === 'string')
          .map((x) => x.trim())
          .filter(Boolean);

        const nowMs = Date.now();
        const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
          (ov) =>
            ov.permissionCode === 'OFFICIAL_REPORT_ISSUE' &&
            ov.effect === 'ALLOW' &&
            (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
        );

        const baseUrl = resolveSafeBaseUrl(req);
        const { isInScope } = getActorAccessScopeHelper(actor);
        const payload = await reportsService.issueBatchStudentProfilesReport({
          studentIds,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          baseUrl,
          ipAddress: req.ip,
          includeBundles: Boolean(req.body?.includeBundles),
          isInScope: hasExplicitAllow ? undefined : isInScope,
        });

        res.status(201).json(payload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/reports/issued', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const ALLOWED_FORM_TYPES = new Set([
        'official_transcript',
        'graduation_certificate',
        'enrollment_certificate',
        'thesis_proposal_form',
        'periodic_progress_report',
        'defense_committee_formation',
        'defense_verdict_minutes',
        'course_results_roster',
        'batch_student_profiles',
        'student_profile_credential',
      ]);

      const formTypeRaw = typeof req.query.formType === 'string' ? req.query.formType.trim() : '';
      const formType = ALLOWED_FORM_TYPES.has(formTypeRaw) ? formTypeRaw : '';
      const formTypesRaw = typeof req.query.formTypes === 'string' ? req.query.formTypes : '';
      const formTypes = formTypesRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s) => ALLOWED_FORM_TYPES.has(s));

      const studentId = typeof req.query.studentId === 'string' ? req.query.studentId.trim() : '';
      const status = typeof req.query.status === 'string' ? req.query.status.trim().toUpperCase() : '';
      const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
      const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
      const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
      const limit = Number(req.query.limit) || 40;
      const { isInScope } = getActorAccessScopeHelper(actor);

      const documents = reportsService.listIssuedDocuments({
        formType: formType || undefined,
        formTypes: formTypes.length > 0 ? formTypes : undefined,
        studentId: studentId || undefined,
        status: status || undefined,
        dateFrom: /^\d{4}-\d{2}-\d{2}$/.test(dateFrom) ? dateFrom : undefined,
        dateTo: /^\d{4}-\d{2}-\d{2}$/.test(dateTo) ? dateTo : undefined,
        q: q || undefined,
        limit,
        actorRole: getEffectiveRoleCode(actor),
        linkedStudentId: actor.linkedStudentId,
        isInScope,
      });

      res.json({ documents });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/reports/student-registry-extract',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const dateFromRaw = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
        const dateToRaw = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
        const isoDateRe = /^\d{4}-\d{2}-\d{2}$/;
        if ((dateFromRaw && !isoDateRe.test(dateFromRaw)) || (dateToRaw && !isoDateRe.test(dateToRaw))) {
          res.status(400).json({
            error: 'INVALID_DATE_RANGE',
            messageAr: 'صيغة نطاق التاريخ غير صالحة (المطلوب YYYY-MM-DD).',
            messageEn: 'Invalid date range format (expected YYYY-MM-DD).',
          });
          return;
        }

        const dateField = req.query.dateField === 'enrollment' ? 'enrollment' : 'activity';
        const stateFilter = typeof req.query.state === 'string' ? req.query.state.trim() : '';
        const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120).toLowerCase() : '';

        const rows = db
          .prepare(
            `SELECT s.*, u.national_id, u.full_name_ar, u.full_name_en, u.email, u.phone_number,
                    p.name_ar as program_name_ar, p.name_en as program_name_en, p.degree_track,
                    p.required_credits,
                    d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                    c.id as college_id, c.name_ar as college_name_ar, c.name_en as college_name_en,
                    at.start_date as term_start_date,
                    (SELECT MAX(st.created_at) FROM student_state_transitions st WHERE st.student_id = s.id) as last_transition_at,
                    (SELECT MAX(dv.issued_at) FROM document_verifications dv WHERE dv.student_id = s.id) as last_document_at
             FROM students s
             JOIN users u ON u.id = s.user_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             JOIN colleges c ON c.id = d.college_id
             LEFT JOIN academic_terms at
               ON at.code = s.enrolled_term OR at.label_ar = s.enrolled_term OR at.label_en = s.enrolled_term
             ORDER BY s.registration_no ASC`
          )
          .all() as Record<string, unknown>[];

        const deriveEnrolledDate = (enrolledTerm: string, termStartDate: unknown): string => {
          if (typeof termStartDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(termStartDate)) {
            return termStartDate.slice(0, 10);
          }
          const yearMatch = enrolledTerm.match(/\b(20\d{2})\b/);
          const year = yearMatch ? yearMatch[1] : '2025';
          const lower = enrolledTerm.toLowerCase();
          if (lower.includes('fall') || enrolledTerm.includes('خريف')) return `${year}-09-15`;
          if (lower.includes('summer') || enrolledTerm.includes('صيف')) return `${year}-07-01`;
          return `${year}-02-15`;
        };

        const isStudentRole = getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT;
        const acadParamsForExtract = getAcademicParameters(db);
        const maskForExtract = isStudentRole && acadParamsForExtract.enforceFinancialHoldMasking;
        const { isInScope } = getActorAccessScopeHelper(actor);

        const scopedItems = rows
          .filter((r) =>
            isInScope({
              studentId: String(r.id),
              departmentId: String(r.department_id),
              collegeId: String(r.college_id),
            })
          )
          .map((r) => {
            const enrolledTerm = String(r.enrolled_term ?? '');
            const enrolledDate = deriveEnrolledDate(enrolledTerm, r.term_start_date);
            const lastTransitionAt = r.last_transition_at ? String(r.last_transition_at) : null;
            const lastDocumentIssuedAt = r.last_document_at ? String(r.last_document_at) : null;
            const candidates = [enrolledDate, lastTransitionAt, lastDocumentIssuedAt].filter(
              (v): v is string => Boolean(v)
            );
            candidates.sort();
            const lastActivityAt = candidates[candidates.length - 1] || enrolledDate;
            const financialHold = Number(r.financial_hold) === 1;
            const shouldMask = maskForExtract && financialHold;

            return {
              id: String(r.id),
              registrationNo: String(r.registration_no),
              fullNameAr: String(r.full_name_ar),
              fullNameEn: String(r.full_name_en),
              nationalId: String(r.national_id),
              email: r.email ? String(r.email) : '',
              phoneNumber: r.phone_number ? String(r.phone_number) : null,
              degreeTrack: String(r.degree_track),
              programId: String(r.program_id),
              programNameAr: String(r.program_name_ar),
              programNameEn: String(r.program_name_en),
              departmentId: String(r.department_id),
              departmentNameAr: String(r.department_name_ar),
              departmentNameEn: String(r.department_name_en),
              collegeId: String(r.college_id),
              collegeNameAr: String(r.college_name_ar),
              collegeNameEn: String(r.college_name_en),
              currentState: String(r.current_state),
              cumulativeGpa: shouldMask ? ('MASKED_FINANCIAL_HOLD' as const) : Number(r.cumulative_gpa),
              earnedCredits: Number(r.earned_credits),
              requiredCredits: Number(r.required_credits),
              academicWarningsCount: Number(r.academic_warnings_count),
              comprehensiveExamPassed: Number(r.comprehensive_exam_passed) === 1,
              financialHold,
              enrolledTerm,
              enrolledDate,
              lastActivityAt,
              lastTransitionAt,
              lastDocumentIssuedAt,
            };
          });

        const filteredItems = scopedItems.filter((item) => {
          if (stateFilter && stateFilter !== 'ALL' && item.currentState !== stateFilter) {
            return false;
          }
          const compareDate = (dateField === 'enrollment' ? item.enrolledDate : item.lastActivityAt).slice(
            0,
            10
          );
          if (dateFromRaw && compareDate < dateFromRaw) return false;
          if (dateToRaw && compareDate > dateToRaw) return false;
          if (q) {
            const haystack = [
              item.registrationNo,
              item.nationalId,
              item.fullNameAr,
              item.fullNameEn,
              item.email,
              item.programNameAr,
              item.programNameEn,
              item.departmentNameAr,
              item.departmentNameEn,
              item.collegeNameAr,
              item.collegeNameEn,
              item.enrolledTerm,
            ]
              .join(' ')
              .toLowerCase();
            if (!haystack.includes(q)) return false;
          }
          return true;
        });

        res.json({
          students: filteredItems,
          totalScoped: scopedItems.length,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/document/:hash/qr',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const hash = String(req.params.hash ?? '').trim();
        const baseUrl = resolveSafeBaseUrl(req);
        const { isInScope } = getActorAccessScopeHelper(actor);
        const payload = await reportsService.getDocumentQrByHash({
          hash,
          baseUrl,
          actorRole: getEffectiveRoleCode(actor),
          linkedStudentId: actor.linkedStudentId,
          isInScope,
        });

        res.json(payload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/document/:hash',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const hash = String(req.params.hash ?? '').trim();
        const baseUrl = resolveSafeBaseUrl(req);
        const { isInScope } = getActorAccessScopeHelper(actor);
        const payload = await reportsService.getStudentDocumentByHash({
          hash,
          baseUrl,
          actorRole: getEffectiveRoleCode(actor),
          linkedStudentId: actor.linkedStudentId,
          isInScope,
        });

        res.json(payload);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/reports/:hash/revoke',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const hash = String(req.params.hash ?? '').trim();
        const docCtx = db
          .prepare(
            `SELECT dv.student_id, dv.course_id, dv.form_type, dv.snapshot_json,
                    COALESCE(sp.department_id, c.department_id) as department_id,
                    COALESCE(sd.college_id, cd.college_id) as college_id
             FROM document_verifications dv
             LEFT JOIN students s ON s.id = dv.student_id
             LEFT JOIN academic_programs sp ON sp.id = s.program_id
             LEFT JOIN departments sd ON sd.id = sp.department_id
             LEFT JOIN courses c ON c.id = dv.course_id
             LEFT JOIN departments cd ON cd.id = c.department_id
             WHERE dv.hash = ?`
          )
          .get(hash) as
          | {
              student_id: string | null;
              course_id: string | null;
              form_type: string;
              snapshot_json: string | null;
              department_id: string | null;
              college_id: string | null;
            }
          | undefined;

        if (!docCtx) {
          res.status(404).json({ error: 'DOCUMENT_NOT_FOUND' });
          return;
        }

        const studentThesisId = docCtx.student_id
          ? resolveStudentLatestThesisId(docCtx.student_id)
          : undefined;
        const scopeTarget = resolveEffectiveScopeTarget(actor, {
          courseId: docCtx.course_id ?? undefined,
          departmentId: docCtx.department_id ?? undefined,
          collegeId: docCtx.college_id ?? undefined,
          thesisId: studentThesisId,
        });

        const check = checkRbacAndScope(
          actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.GRAD_REGISTRAR,
          ],
          scopeTarget,
          'OFFICIAL_REPORT_ISSUE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const nowMs = Date.now();
        const hasExplicitAllow = (actor.permissionOverrides ?? []).some(
          (ov) =>
            ov.permissionCode === 'OFFICIAL_REPORT_ISSUE' &&
            ov.effect === 'ALLOW' &&
            (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
        );
        const scopeHelper = getActorAccessScopeHelper(actor);
        let inScope = true;
        if (!hasExplicitAllow) {
          if (!docCtx.student_id && !docCtx.course_id && docCtx.form_type === 'batch_student_profiles') {
            let snap: Record<string, unknown> = {};
            if (docCtx.snapshot_json) {
              try {
                snap = JSON.parse(docCtx.snapshot_json) as Record<string, unknown>;
              } catch {
                snap = {};
              }
            }
            const bIds = Array.isArray(snap.studentIds) ? snap.studentIds.map(String) : [];
            const bDepts = Array.isArray(snap.departmentIds)
              ? snap.departmentIds.map((x) => (x ? String(x) : null))
              : [];
            const bColleges = Array.isArray(snap.collegeIds)
              ? snap.collegeIds.map((x) => (x ? String(x) : null))
              : [];
            inScope =
              bIds.length > 0 &&
              bIds.every((sid, i) =>
                scopeHelper.isInScope({
                  studentId: sid,
                  departmentId: bDepts[i] ?? null,
                  collegeId: bColleges[i] ?? null,
                })
              );
          } else {
            inScope = scopeHelper.isInScope({
              studentId: docCtx.student_id,
              courseId: docCtx.course_id,
              departmentId: docCtx.department_id,
              collegeId: docCtx.college_id,
              thesisId: studentThesisId,
            });
          }
        }
        if (!inScope) {
          res.status(403).json({
            error: 'SCOPE_VIOLATION',
            messageAr: 'غير مصرح لك بإلغاء وثيقة تقع خارج نطاق صلاحياتك.',
            messageEn: 'Access denied: document falls outside your assigned academic scope.',
          });
          return;
        }

        const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
        const result = reportsService.revokeDocument({
          hash,
          reason,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });

        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/faculty-performance',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'GET',
          Object.values(RoleCode).filter(
            (r) => r !== RoleCode.GRADUATE_STUDENT && r !== RoleCode.FINANCE_OFFICER
          )
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const termCode = typeof req.query.termCode === 'string' ? req.query.termCode.trim() : '';
        const departmentId =
          typeof req.query.departmentId === 'string' ? req.query.departmentId.trim() : '';

        res.json(
          facultyPerformanceService.getOverview({
            actor,
            termCode: termCode || undefined,
            departmentId: departmentId || undefined,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/reports/faculty-performance/:professorId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'GET',
          Object.values(RoleCode).filter(
            (r) => r !== RoleCode.GRADUATE_STUDENT && r !== RoleCode.FINANCE_OFFICER
          )
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const professorId = String(req.params.professorId ?? '').trim();
        const termCode = typeof req.query.termCode === 'string' ? req.query.termCode.trim() : '';

        res.json(
          facultyPerformanceService.getProfessorDossier({
            actor,
            professorId,
            termCode: termCode || undefined,
          })
        );
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  const ADMIN_DUTY_MANAGE_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
  ];

  app.get(
    '/api/v1/grad-studies/faculty-assignment-forms/:professorId',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'GET',
          Object.values(RoleCode).filter(
            (r) => r !== RoleCode.GRADUATE_STUDENT && r !== RoleCode.FINANCE_OFFICER
          )
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const professorId = String(req.params.professorId ?? '').trim();
        const termCode = typeof req.query.termCode === 'string' ? req.query.termCode.trim() : '';
        const workspace = await facultyAssignmentFormsService.getWorkspace({
          actor,
          professorId,
          termCode: termCode || undefined,
          baseUrl: resolveSafeBaseUrl(req),
        });
        res.json(workspace);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/faculty-assignment-forms/:professorId',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const issueNow = Boolean(req.body?.issueNow);
        const check = checkRbacAndScope(
          actor,
          'POST',
          ADMIN_DUTY_MANAGE_ROLES,
          undefined,
          issueNow ? 'OFFICIAL_REPORT_ISSUE' : undefined
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        if (issueNow) {
          const mfaCheck = checkPrivilegedMfaPolicy(actor, 'OFFICIAL_REPORT_ISSUE');
          if (!mfaCheck.allowed) {
            res.status(mfaCheck.status).json(mfaCheck);
            return;
          }
        }

        const professorId = String(req.params.professorId ?? '').trim();
        const form = await facultyAssignmentFormsService.saveOrIssueForm({
          actor,
          professorId,
          payload: req.body ?? {},
          issueNow,
          baseUrl: resolveSafeBaseUrl(req),
          ipAddress: req.ip,
        });
        res.status(201).json({ form });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/faculty-admin-duties',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          ADMIN_DUTY_MANAGE_ROLES,
          undefined,
          'FACULTY_ADMIN_DUTY_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FACULTY_ADMIN_DUTY_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const {
          userId,
          dutyType,
          titleAr,
          titleEn,
          courseEquivalentLoad,
          weeklyHours,
          decreeRef,
          startDate,
          endDate,
          notes,
        } = req.body ?? {};
        const duty = facultyPerformanceService.assignAdminDuty({
          actor,
          userId: String(userId ?? ''),
          dutyType: String(dutyType ?? 'OTHER') as any,
          titleAr: String(titleAr ?? ''),
          titleEn: String(titleEn ?? ''),
          courseEquivalentLoad: Number(courseEquivalentLoad ?? 1),
          weeklyHours: Number(weeklyHours ?? 4),
          decreeRef: String(decreeRef ?? ''),
          startDate: String(startDate ?? ''),
          endDate: typeof endDate === 'string' ? endDate : null,
          notes: typeof notes === 'string' ? notes : null,
          ipAddress: req.ip,
        });
        res.status(201).json({ duty });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/faculty-admin-duties/:dutyId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          ADMIN_DUTY_MANAGE_ROLES,
          undefined,
          'FACULTY_ADMIN_DUTY_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FACULTY_ADMIN_DUTY_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const { isActive, courseEquivalentLoad, weeklyHours, endDate, notes, decreeRef } =
          req.body ?? {};
        const duty = facultyPerformanceService.updateAdminDuty({
          actor,
          dutyId: String(req.params.dutyId ?? ''),
          isActive: isActive !== undefined ? Boolean(isActive) : undefined,
          courseEquivalentLoad:
            courseEquivalentLoad !== undefined ? Number(courseEquivalentLoad) : undefined,
          weeklyHours: weeklyHours !== undefined ? Number(weeklyHours) : undefined,
          endDate: endDate !== undefined ? (endDate ? String(endDate) : null) : undefined,
          notes: notes !== undefined ? (notes ? String(notes) : null) : undefined,
          decreeRef: typeof decreeRef === 'string' ? decreeRef : undefined,
          ipAddress: req.ip,
        });
        res.json({ duty });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.delete(
    '/api/v1/grad-studies/faculty-admin-duties/:dutyId',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'DELETE',
          ADMIN_DUTY_MANAGE_ROLES,
          undefined,
          'FACULTY_ADMIN_DUTY_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'FACULTY_ADMIN_DUTY_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const result = facultyPerformanceService.removeAdminDuty({
          actor,
          dutyId: String(req.params.dutyId ?? ''),
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // 2F-2. Faculty Members Management (Directory CRUD, Roles, Scopes, Courses)
  // ============================================================
  app.get('/api/v1/grad-studies/faculty', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', [...FACULTY_MANAGEMENT_VIEW_ROLES]);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      res.json(
        facultyManagementService.listWorkspace({
          actor,
          departmentId:
            typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
          rank: typeof req.query.rank === 'string' ? req.query.rank : undefined,
          role: typeof req.query.role === 'string' ? req.query.role : undefined,
          status: typeof req.query.status === 'string' ? req.query.status : undefined,
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
        })
      );
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/faculty', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const member = facultyManagementService.createFacultyMember({
        actor,
        email: String(req.body?.email ?? ''),
        nationalId: String(req.body?.nationalId ?? ''),
        phoneNumber:
          typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber : null,
        fullNameAr: String(req.body?.fullNameAr ?? ''),
        fullNameEn: String(req.body?.fullNameEn ?? ''),
        academicRankAr: String(req.body?.academicRankAr ?? ''),
        academicRankEn: String(req.body?.academicRankEn ?? ''),
        academicCode: typeof req.body?.academicCode === 'string' ? req.body.academicCode : null,
        facultyCapacity:
          typeof req.body?.facultyCapacity === 'string' ? req.body.facultyCapacity : undefined,
        originalWorkplaceAr:
          typeof req.body?.originalWorkplaceAr === 'string' ? req.body.originalWorkplaceAr : null,
        originalWorkplaceEn:
          typeof req.body?.originalWorkplaceEn === 'string' ? req.body.originalWorkplaceEn : null,
        bankName: typeof req.body?.bankName === 'string' ? req.body.bankName : null,
        bankBranch: typeof req.body?.bankBranch === 'string' ? req.body.bankBranch : null,
        bankAccountNo: typeof req.body?.bankAccountNo === 'string' ? req.body.bankAccountNo : null,
        facultyRoles: Array.isArray(req.body?.facultyRoles) ? req.body.facultyRoles : [],
        roleExpirations:
          req.body?.roleExpirations && typeof req.body.roleExpirations === 'object'
            ? (req.body.roleExpirations as Record<string, string | null>)
            : undefined,
        departmentIds: Array.isArray(req.body?.departmentIds) ? req.body.departmentIds : [],
        assignedCourseIds: Array.isArray(req.body?.assignedCourseIds)
          ? req.body.assignedCourseIds
          : [],
        passcode: typeof req.body?.passcode === 'string' ? req.body.passcode : undefined,
        isActive: req.body?.isActive !== false,
        ipAddress: req.ip,
      });
      res.status(201).json({ member });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.put('/api/v1/grad-studies/faculty/:userId', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const effRole = getEffectiveRoleCode(actor);
      const check = checkRbacAndScope(
        actor,
        'PUT',
        [...FACULTY_MANAGEMENT_MUTATE_ROLES],
        undefined,
        effRole === RoleCode.SYSTEM_ADMIN ? 'SYSTEM_ADMIN_MANAGE' : undefined
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(
        actor,
        effRole === RoleCode.SYSTEM_ADMIN ? 'SYSTEM_ADMIN_MANAGE' : undefined,
        { forceCheck: true }
      );
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const member = facultyManagementService.updateFacultyMember({
        actor,
        userId: String(req.params.userId ?? ''),
        email: typeof req.body?.email === 'string' ? req.body.email : undefined,
        nationalId: typeof req.body?.nationalId === 'string' ? req.body.nationalId : undefined,
        phoneNumber:
          req.body?.phoneNumber !== undefined
            ? typeof req.body.phoneNumber === 'string'
              ? req.body.phoneNumber
              : null
            : undefined,
        fullNameAr: typeof req.body?.fullNameAr === 'string' ? req.body.fullNameAr : undefined,
        fullNameEn: typeof req.body?.fullNameEn === 'string' ? req.body.fullNameEn : undefined,
        academicRankAr:
          typeof req.body?.academicRankAr === 'string' ? req.body.academicRankAr : undefined,
        academicRankEn:
          typeof req.body?.academicRankEn === 'string' ? req.body.academicRankEn : undefined,
        academicCode:
          req.body?.academicCode !== undefined
            ? typeof req.body.academicCode === 'string'
              ? req.body.academicCode
              : null
            : undefined,
        facultyCapacity:
          typeof req.body?.facultyCapacity === 'string' ? req.body.facultyCapacity : undefined,
        originalWorkplaceAr:
          req.body?.originalWorkplaceAr !== undefined
            ? typeof req.body.originalWorkplaceAr === 'string'
              ? req.body.originalWorkplaceAr
              : null
            : undefined,
        originalWorkplaceEn:
          req.body?.originalWorkplaceEn !== undefined
            ? typeof req.body.originalWorkplaceEn === 'string'
              ? req.body.originalWorkplaceEn
              : null
            : undefined,
        bankName:
          req.body?.bankName !== undefined
            ? typeof req.body.bankName === 'string'
              ? req.body.bankName
              : null
            : undefined,
        bankBranch:
          req.body?.bankBranch !== undefined
            ? typeof req.body.bankBranch === 'string'
              ? req.body.bankBranch
              : null
            : undefined,
        bankAccountNo:
          req.body?.bankAccountNo !== undefined
            ? typeof req.body.bankAccountNo === 'string'
              ? req.body.bankAccountNo
              : null
            : undefined,
        facultyRoles: Array.isArray(req.body?.facultyRoles) ? req.body.facultyRoles : undefined,
        roleExpirations:
          req.body?.roleExpirations && typeof req.body.roleExpirations === 'object'
            ? (req.body.roleExpirations as Record<string, string | null>)
            : undefined,
        departmentIds: Array.isArray(req.body?.departmentIds) ? req.body.departmentIds : undefined,
        passcode: typeof req.body?.passcode === 'string' ? req.body.passcode : undefined,
        isActive: typeof req.body?.isActive === 'boolean' ? req.body.isActive : undefined,
        ipAddress: req.ip,
      });
      res.json({ member });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/faculty/:userId/status',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [RoleCode.SYSTEM_ADMIN],
          undefined,
          'SYSTEM_ADMIN_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const member = facultyManagementService.setFacultyStatus({
          actor,
          userId: String(req.params.userId ?? ''),
          isActive: Boolean(req.body?.isActive),
          reason: typeof req.body?.reason === 'string' ? req.body.reason : undefined,
          ipAddress: req.ip,
        });
        res.json({ member });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.patch(
    '/api/v1/grad-studies/faculty/:userId/courses',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PATCH',
          [...FACULTY_COURSE_ASSIGN_ROLES],
          undefined,
          'COURSE_CATALOG_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'COURSE_CATALOG_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const member = facultyManagementService.assignFacultyCourses({
          actor,
          userId: String(req.params.userId ?? ''),
          courseIds: Array.isArray(req.body?.courseIds) ? req.body.courseIds : [],
          ipAddress: req.ip,
        });
        res.json({ member });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/audit-logs', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 120) : '';
    const category =
      typeof req.query.category === 'string' ? req.query.category.trim().toUpperCase() : '';
    const role = typeof req.query.role === 'string' ? req.query.role.trim() : '';
    const entityType = typeof req.query.entityType === 'string' ? req.query.entityType.trim() : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom.trim() : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo.trim() : '';
    const excludeAuth =
      req.query.excludeAuth === 'true' || req.query.excludeAuth === '1';
    const rawLimit = Number(req.query.limit);
    const limit =
      Number.isFinite(rawLimit) && rawLimit >= 1
        ? Math.min(Math.floor(rawLimit), 120)
        : 120;

    const AUDIT_CATEGORY_SQL_MAP: Record<string, string> = {
      ADMISSIONS:
        "a.action IN ('ADMIT_GRADUATE_STUDENT', 'ADMIT_PORTAL_APPLICANT', 'REVIEW_ADMISSION_APPLICATION', 'ENABLE_PUBLIC_ADMISSIONS', 'DISABLE_PUBLIC_ADMISSIONS', 'UPDATE_PUBLIC_ADMISSIONS_CONFIG')",
      GRADES:
        "a.action IN ('EVALUATE_GRADE', 'EVALUATE_GRADE_BARRED_ABSENCE', 'SUBMIT_GRADE_BY_INSTRUCTOR', 'APPROVE_GRADE_BY_DEPT', 'LOCK_GRADE_BY_COLLEGE', 'BATCH_SUBMIT_COURSE_GRADES', 'BATCH_APPROVE_COURSE_BY_DEPT', 'BATCH_LOCK_COURSE_BY_COLLEGE', 'OPEN_OBJECTIVE_GRADE_REVIEW', 'COMMIT_OBJECTIVE_REVIEW_DECISION')",
      LIFECYCLE:
        "(a.action LIKE 'LIFECYCLE_%' OR a.action IN ('RECORD_COMPREHENSIVE_EXAM', 'BATCH_LIFECYCLE_UPDATE', 'REVERT_BATCH_LIFECYCLE_UPDATE', 'LIFECYCLE_REVERT'))",
      FINANCE: "a.action IN ('SET_FINANCIAL_HOLD', 'CLEAR_FINANCIAL_HOLD', 'AUTO_APPLY_FINANCIAL_HOLD')",
      THESIS:
        "(a.action IN ('REGISTER_THESIS_PROPOSAL', 'UPDATE_THESIS_PROPOSAL', 'ASSIGN_THESIS_SUPERVISOR', 'REMOVE_THESIS_SUPERVISOR', 'RECORD_PLAGIARISM_CHECK', 'ADD_DEFENSE_COMMITTEE_MEMBER', 'REMOVE_DEFENSE_COMMITTEE_MEMBER', 'SCHEDULE_VIVA_DEFENSE', 'RECORD_DEFENSE_VERDICT', 'CERTIFY_THESIS_REVISIONS') OR a.action LIKE '%PROGRESS_REPORT%' OR a.action LIKE '%PERIODIC_REPORT%')",
      CATALOG: "a.action IN ('CREATE_COURSE', 'UPDATE_COURSE_CATALOG', 'REGISTER_COURSE')",
      ATTENDANCE:
        "a.action IN ('OPEN_ATTENDANCE_SESSION', 'STUDENT_ATTENDANCE_CHECKIN', 'INSTRUCTOR_BADGE_ATTENDANCE_SCAN', 'MANUAL_ATTENDANCE_OVERRIDE', 'CONFIRM_ATTENDANCE_VERIFICATIONS', 'FINALIZE_ATTENDANCE_SESSION', 'SUBMIT_ATTENDANCE_EXCUSE', 'RESOLVE_ATTENDANCE_EXCUSE')",
      REQUESTS:
        "a.action IN ('SUBMIT_STUDENT_REQUEST', 'APPROVE_STUDENT_REQUEST', 'REJECT_STUDENT_REQUEST')",
      OFFICIAL_FORMS:
        "(a.action LIKE 'ISSUE_OFFICIAL_%' OR a.action IN ('REVOKE_OFFICIAL_DOCUMENT', 'ISSUE_STUDENT_PROFILE_QR'))",
      ARCHIVE:
        "a.action IN ('ARCHIVE_GRADUATED_STUDENT', 'BATCH_ARCHIVE_GRADUATED_STUDENTS', 'UPDATE_ARCHIVE_STORAGE_REF')",
      ACADEMIC_TERMS:
        "(a.entity_type = 'AcademicTerm' OR a.action IN ('CREATE_ACADEMIC_TERM', 'UPDATE_TERM_CALENDAR', 'TRANSITION_TERM_STATUS', 'GRANT_TERM_WINDOW_OVERRIDE', 'REVOKE_TERM_WINDOW_OVERRIDE'))",
      GOVERNANCE:
        "a.action IN ('UPDATE_ACADEMIC_PARAMETERS', 'UPDATE_VISUAL_IDENTITY', 'RESET_VISUAL_IDENTITY', 'CREATE_COLLEGE', 'DELETE_COLLEGE', 'CREATE_DEPARTMENT', 'DELETE_DEPARTMENT', 'CREATE_ACADEMIC_PROGRAM', 'DELETE_ACADEMIC_PROGRAM', 'CREATE_CUSTOM_PERMISSION', 'UPDATE_PERMISSION_POLICY', 'DELETE_CUSTOM_PERMISSION', 'ADMIN_CREATE_USER', 'ADMIN_UPDATE_USER_PERMISSIONS', 'ADMIN_SUSPEND_USER', 'ADMIN_REACTIVATE_USER', 'ADMIN_RESET_USER_PASSWORD', 'ADMIN_RESET_USER_MFA', 'ADMIN_DELETE_USER', 'GENERATE_MFA_BACKUP_CODES', 'REVOKE_MFA_BACKUP_CODES', 'ENROLL_MFA_TOTP', 'ENROLL_MFA_WHATSAPP', 'ENROLL_MFA_SMS', 'REMOVE_MFA_DEVICE', 'TRIGGER_LIFECYCLE_NOTIFICATION')",
    };

    if (category && !Object.prototype.hasOwnProperty.call(AUDIT_CATEGORY_SQL_MAP, category)) {
      res.status(400).json({
        errorCode: 'INVALID_ACTIVITY_CATEGORY',
        errorMessage: 'Unsupported activity category filter.',
      });
      return;
    }

    const { isInScope, hasUniversityAccess } = getActorAccessScopeHelper(actor);
    const effAuditRole = getEffectiveRoleCode(actor);
    const hasAuditView = actor.effectivePermissions.includes('AUDIT_COMPLIANCE_VIEW');
    const isStudentActor = effAuditRole === RoleCode.GRADUATE_STUDENT;

    if (!hasAuditView && (category === 'GOVERNANCE' || category === 'ACADEMIC_TERMS')) {
      res.status(403).json({
        error: 'AUDIT_CATEGORY_FORBIDDEN',
        messageAr: 'لا يُسمح باستعراض سجلات الحوكمة والإدارة إلا لحاملي صلاحية التدقيق والامتثال.',
        messageEn: 'Governance and administrative audit logs require AUDIT_COMPLIANCE_VIEW.',
      });
      return;
    }

    const conditions: string[] = [];
    const params: unknown[] = [];

    if (isStudentActor) {
      conditions.push('(a.user_id = ? OR a.entity_id = ?)');
      params.push(actor.userId, actor.linkedStudentId ?? '__none__');
    }
    if (!hasAuditView) {
      conditions.push(
        "a.action NOT IN ('LOGIN_SUCCESS', 'LOGIN_FAILED', 'ADMIN_RESET_USER_PASSWORD', 'ADMIN_RESET_USER_MFA', 'GENERATE_MFA_BACKUP_CODES', 'REVOKE_MFA_BACKUP_CODES', 'UPDATE_ACADEMIC_PARAMETERS', 'UPDATE_ROLE_POLICY', 'CREATE_CUSTOM_ROLE', 'DELETE_CUSTOM_ROLE', 'CREATE_CUSTOM_PERMISSION', 'UPDATE_PERMISSION_POLICY', 'DELETE_CUSTOM_PERMISSION', 'ADMIN_CREATE_USER', 'ADMIN_UPDATE_USER_PERMISSIONS', 'ADMIN_SUSPEND_USER', 'ADMIN_REACTIVATE_USER', 'ADMIN_DELETE_USER')"
      );
    } else if (excludeAuth) {
      conditions.push("a.action NOT IN ('LOGIN_SUCCESS', 'LOGIN_FAILED')");
    }
    if (category) {
      conditions.push(`(${AUDIT_CATEGORY_SQL_MAP[category]})`);
    }
    if (q) {
      conditions.push(
        "(LOWER(a.action) LIKE ? OR LOWER(a.entity_type) LIKE ? OR LOWER(a.entity_id) LIKE ? OR LOWER(COALESCE(a.decree_ref, '')) LIKE ? OR LOWER(COALESCE(a.new_values, '')) LIKE ? OR LOWER(u.full_name_ar) LIKE ? OR LOWER(u.full_name_en) LIKE ?)"
      );
      const pattern = `%${q.toLowerCase()}%`;
      params.push(pattern, pattern, pattern, pattern, pattern, pattern, pattern);
    }
    if (role) {
      conditions.push('a.role_used = ?');
      params.push(role);
    }
    if (entityType) {
      conditions.push('a.entity_type = ?');
      params.push(entityType);
    }
    if (dateFrom && /^\d{4}-\d{2}-\d{2}$/.test(dateFrom)) {
      conditions.push('a.created_at >= ?');
      params.push(dateFrom);
    }
    if (dateTo && /^\d{4}-\d{2}-\d{2}$/.test(dateTo)) {
      conditions.push('a.created_at <= ?');
      params.push(`${dateTo}T23:59:59.999Z`);
    }

    const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const needsRowFilter = (!hasUniversityAccess || !hasAuditView) && !isStudentActor;
    const fetchLimit = needsRowFilter ? Math.min(limit * 5, 500) : limit;
    const rawRows = db
      .prepare(
        `SELECT a.*, u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         ${whereSql}
         ORDER BY a.created_at DESC, a.rowid DESC
         LIMIT ?`
      )
      .all(...params, fetchLimit) as Record<string, unknown>[];

    let rows = rawRows;
    if (needsRowFilter) {
      rows = rawRows.filter((r) => {
        if (String(r.user_id) === actor.userId) return true;
        const eType = String(r.entity_type ?? '');
        const eId = String(r.entity_id ?? '');
        const actionName = String(r.action ?? '');

        if (!hasAuditView && effAuditRole === RoleCode.FINANCE_OFFICER) {
          return (
            eType === 'TuitionFeeSchedule' ||
            eType === 'TuitionLedgerEntry' ||
            eType === 'DocumentReissueRequest' ||
            actionName === 'SET_FINANCIAL_HOLD' ||
            actionName === 'CLEAR_FINANCIAL_HOLD' ||
            actionName === 'AUTO_APPLY_FINANCIAL_HOLD' ||
            actionName.includes('FEE') ||
            actionName.includes('PAYMENT')
          );
        }

        if (!hasAuditView && effAuditRole === RoleCode.GRAD_REGISTRAR) {
          return (
            eType === 'Student' ||
            eType === 'AdmissionApplication' ||
            eType === 'StudentRequest' ||
            eType === 'VerifiedDocument' ||
            eType === 'DocumentReissueRequest' ||
            eType === 'CourseEnrollment' ||
            actionName.includes('ADMIT') ||
            actionName.includes('REISSUE') ||
            actionName.includes('OFFICIAL') ||
            actionName.includes('ARCHIVE')
          );
        }

        if (eType === 'Student') {
          const s = db
            .prepare(
              `SELECT p.department_id, d.college_id FROM students st
               JOIN academic_programs p ON p.id = st.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE st.id = ?`
            )
            .get(eId) as { department_id: string; college_id: string } | undefined;
          return s ? isInScope({ studentId: eId, departmentId: s.department_id, collegeId: s.college_id }) : false;
        }
        if (eType === 'Course') {
          const c = db
            .prepare(
              `SELECT c.department_id, d.college_id FROM courses c
               JOIN departments d ON d.id = c.department_id
               WHERE c.id = ?`
            )
            .get(eId) as { department_id: string; college_id: string } | undefined;
          return c ? isInScope({ courseId: eId, departmentId: c.department_id, collegeId: c.college_id }) : false;
        }
        if (eType === 'Thesis') {
          const t = db
            .prepare(
              `SELECT t.student_id, p.department_id, d.college_id FROM theses t
               JOIN students st ON st.id = t.student_id
               JOIN academic_programs p ON p.id = st.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE t.id = ?`
            )
            .get(eId) as { student_id: string; department_id: string; college_id: string } | undefined;
          return t ? isInScope({ thesisId: eId, studentId: t.student_id, departmentId: t.department_id, collegeId: t.college_id }) : false;
        }
        if (eType === 'CourseEnrollment' || eType === 'Grade') {
          const g = db
            .prepare(
              `SELECT ce.student_id, ce.course_id, c.department_id, d.college_id
               FROM course_enrollments ce
               JOIN courses c ON c.id = ce.course_id
               JOIN departments d ON d.id = c.department_id
               LEFT JOIN grades gr ON gr.enrollment_id = ce.id
               WHERE ce.id = ? OR gr.id = ?
               LIMIT 1`
            )
            .get(eId, eId) as
            | { student_id: string; course_id: string; department_id: string; college_id: string }
            | undefined;
          return g
            ? isInScope({
                studentId: g.student_id,
                courseId: g.course_id,
                departmentId: g.department_id,
                collegeId: g.college_id,
              })
            : false;
        }
        if (eType === 'AdmissionApplication') {
          const appRow = db
            .prepare(
              `SELECT p.department_id, d.college_id FROM admission_applications aa
               JOIN academic_programs p ON p.id = aa.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE aa.id = ?`
            )
            .get(eId) as { department_id: string; college_id: string } | undefined;
          return appRow ? isInScope({ departmentId: appRow.department_id, collegeId: appRow.college_id }) : false;
        }
        if (eType === 'StudentRequest') {
          const reqRow = db
            .prepare(
              `SELECT r.student_id, p.department_id, d.college_id FROM student_requests r
               JOIN students st ON st.id = r.student_id
               JOIN academic_programs p ON p.id = st.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE r.id = ?`
            )
            .get(eId) as { student_id: string; department_id: string; college_id: string } | undefined;
          return reqRow ? isInScope({ studentId: reqRow.student_id, departmentId: reqRow.department_id, collegeId: reqRow.college_id }) : false;
        }
        return false;
      });
    }
    rows = rows.slice(0, limit);

    res.json({
      logs: rows.map((r) => ({
        id: String(r.id),
        userId: String(r.user_id),
        actorNameAr: String(r.actor_name_ar),
        actorNameEn: String(r.actor_name_en),
        roleUsed: String(r.role_used),
        action: String(r.action),
        entityType: String(r.entity_type),
        entityId: String(r.entity_id),
        oldValues: safeJsonParse(r.old_values),
        newValues: safeJsonParse(r.new_values),
        decreeRef: r.decree_ref ? String(r.decree_ref) : null,
        ipAddress: hasAuditView ? String(r.ip_address ?? '') : '—',
        createdAt: String(r.created_at),
      })),
    });
  });

  // ============================================================
  // 2B. MFA Device Enrollment & Management Endpoints
  // ============================================================
  app.get('/api/v1/grad-studies/mfa/devices', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const rows = db
      .prepare(
        `SELECT id, device_type, label, phone_number, is_verified, created_at, last_used_at
         FROM user_mfa_devices WHERE user_id = ? ORDER BY created_at DESC`
      )
      .all(actor.userId) as Record<string, unknown>[];

    res.json({
      twilioConfigured: isTwilioConfigured(),
      whatsappCloudConfigured: isWhatsAppCloudConfigured(),
      backupCodesRemaining: getUnusedBackupCodeCount(actor.userId),
      devices: rows.map((d) => ({
        id: String(d.id),
        deviceType: String(d.device_type),
        label: String(d.label),
        phoneNumber: d.phone_number ? String(d.phone_number) : null,
        isVerified: Number(d.is_verified) === 1,
        createdAt: String(d.created_at),
        lastUsedAt: d.last_used_at ? String(d.last_used_at) : null,
      })),
    });
  });

  app.post('/api/v1/grad-studies/mfa/backup-codes/generate', authGuard, mfaManageLimiter.middleware(), (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const codes = generateBackupCodes(8);

    db.transaction(() => {
      db.prepare('DELETE FROM mfa_backup_codes WHERE user_id = ?').run(actor.userId);
      const insertStmt = db.prepare(
        'INSERT INTO mfa_backup_codes (id, user_id, code_hash, used) VALUES (?, ?, ?, 0)'
      );
      for (const code of codes) {
        insertStmt.run(
          `mfa-bk-${crypto.randomUUID()}`,
          actor.userId,
          hashPasscode(normalizeBackupCode(code))
        );
      }
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'GENERATE_MFA_BACKUP_CODES',
        entityType: 'MfaBackupCodes',
        entityId: actor.userId,
        newValues: { count: codes.length },
        decreeRef: 'Security-MFA-Backup-Codes',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({ codes, count: codes.length });
  });

  app.delete('/api/v1/grad-studies/mfa/backup-codes', authGuard, mfaManageLimiter.middleware(), (req: RequestWithActor, res) => {
    const actor = req.actor!;
    db.transaction(() => {
      db.prepare('DELETE FROM mfa_backup_codes WHERE user_id = ?').run(actor.userId);
      bumpUserTokenVersion(db, actor.userId);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'REVOKE_MFA_BACKUP_CODES',
        entityType: 'MfaBackupCodes',
        entityId: actor.userId,
        decreeRef: 'Security-MFA-Backup-Codes',
        ipAddress: req.ip,
      });
    })();
    const refreshedActor = loadActorForUser(db, actor.userId, actor.activeRole);
    const nextToken = refreshedActor ? issueAuthToken(refreshedActor) : undefined;
    res.json({ deleted: true, token: nextToken });
  });

  app.post('/api/v1/grad-studies/mfa/totp/enroll', authGuard, mfaManageLimiter.middleware(), async (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const label = String(req.body?.label || 'Authenticator App').trim().slice(0, 80) || 'Authenticator App';
    const { secret, otpauthUrl, qrDataUrl } = await buildTotpEnrollmentPayload(actor.email);
    const deviceId = `mfa-dev-${crypto.randomUUID()}`;

    db.prepare(
      `INSERT INTO user_mfa_devices (id, user_id, device_type, label, totp_secret, is_verified)
       VALUES (?, ?, 'TOTP', ?, ?, 0)`
    ).run(deviceId, actor.userId, label, secret);

    res.status(201).json({ deviceId, label, secret, otpauthUrl, qrDataUrl });
  });

  app.post('/api/v1/grad-studies/mfa/totp/verify', authGuard, mfaVerifyLimiter.middleware(), (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const deviceId = String(req.body?.deviceId ?? '').trim().slice(0, 120);
    const code = String(req.body?.code ?? '').trim();
    if (!code || code.length > 32) {
      res.status(400).json({
        error: 'INVALID_OTP_FORMAT',
        messageAr: 'صيغة رمز التحقق غير صالحة.',
        messageEn: 'Verification code format is invalid.',
      });
      return;
    }
    const device = db
      .prepare(
        "SELECT id, totp_secret, COALESCE(enroll_failed_attempts, 0) as enroll_failed_attempts FROM user_mfa_devices WHERE id = ? AND user_id = ? AND device_type = 'TOTP'"
      )
      .get(deviceId, actor.userId) as
      | { id: string; totp_secret: string | null; enroll_failed_attempts: number }
      | undefined;

    if (!device || !device.totp_secret) {
      res.status(404).json({ error: 'DEVICE_NOT_FOUND' });
      return;
    }

    if (Number(device.enroll_failed_attempts) >= 5) {
      res.status(429).json({
        error: 'TOTP_ENROLLMENT_LOCKED',
        messageAr: 'تم إغلاق محاولات تفعيل تطبيق المصادقة مؤقتاً بعد 5 محاولات خاطئة. يرجى إعادة التسجيل.',
        messageEn: 'TOTP enrollment locked after 5 invalid attempts. Please remove and re-enroll.',
      });
      return;
    }

    const verification = verifyTotpCodeWithStep(device.totp_secret, code);
    if (!verification.valid || verification.step === null) {
      db.prepare(
        'UPDATE user_mfa_devices SET enroll_failed_attempts = COALESCE(enroll_failed_attempts, 0) + 1 WHERE id = ?'
      ).run(device.id);
      res.status(400).json({
        error: 'INVALID_TOTP_CODE',
        messageAr: 'رمز TOTP غير مطابق، تأكد من مزامنة وقت الجهاز.',
        messageEn: 'Invalid 6-digit TOTP code.',
      });
      return;
    }

    db.transaction(() => {
      db.prepare(
        "UPDATE user_mfa_devices SET is_verified = 1, enroll_failed_attempts = 0, last_totp_step = ?, last_used_at = datetime('now') WHERE id = ?"
      ).run(verification.step, device.id);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'ENROLL_MFA_TOTP',
        entityType: 'MfaDevice',
        entityId: device.id,
        newValues: { deviceType: 'TOTP', verified: true },
        decreeRef: 'Security-MFA-Enrollment',
        ipAddress: req.ip,
      });
    })();

    res.json({ verified: true, deviceId: device.id });
  });

  app.post('/api/v1/grad-studies/mfa/whatsapp/enroll', authGuard, mfaSendLimiter.middleware(), async (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const phoneNumber = String(req.body?.phoneNumber ?? '').trim();
    const label = String(req.body?.label || 'WhatsApp Free').trim().slice(0, 80) || 'WhatsApp Free';
    const apiKey = typeof req.body?.apiKey === 'string' ? req.body.apiKey.trim() : '';

    if (!/^\+\d{8,15}$/.test(phoneNumber)) {
      res.status(400).json({
        error: 'INVALID_PHONE',
        messageAr: 'يرجى إدخال رقم واتساب دولي صحيح (مثال: +218912345678).',
        messageEn: 'Enter a valid E.164 WhatsApp number (e.g. +218912345678).',
      });
      return;
    }

    if (apiKey && !/^[A-Za-z0-9_-]{4,64}$/.test(apiKey)) {
      res.status(400).json({
        error: 'INVALID_API_KEY',
        messageAr: 'صيغة مفتاح CallMeBot غير صالحة.',
        messageEn: 'Invalid CallMeBot API key format.',
      });
      return;
    }

    const deviceId = `mfa-dev-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO user_mfa_devices (id, user_id, device_type, label, phone_number, whatsapp_api_key, is_verified)
       VALUES (?, ?, 'WHATSAPP', ?, ?, ?, 0)`
    ).run(deviceId, actor.userId, label, phoneNumber, apiKey || null);

    const otpCode = String(crypto.randomInt(100000, 999999));
    const codeHash = hashPasscode(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO mfa_challenges (id, user_id, device_id, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(`mfa-${crypto.randomUUID()}`, actor.userId, deviceId, codeHash, expiresAt);

    const waResult = await sendWhatsAppFreeOtp(phoneNumber, otpCode, apiKey || null);
    if (!waResult.sent) {
      res.status(503).json({
        deviceId,
        error: sanitizeGatewayErrorCode(waResult.error, 'WHATSAPP_GATEWAY_NOT_CONFIGURED'),
        messageAr:
          'تم حفظ رقم الواتساب ولكن يتطلب إرسال الرمز إدخال مفتاح CallMeBot المجاني أو ضبط Meta WhatsApp Cloud API المجاني في الخادم.',
        messageEn:
          'WhatsApp number saved as pending, but sending OTP requires a free CallMeBot API key or Meta WhatsApp Cloud API credentials.',
      });
      return;
    }

    res.status(201).json({ deviceId, sent: true, provider: waResult.provider });
  });

  app.post('/api/v1/grad-studies/mfa/whatsapp/verify', authGuard, mfaVerifyLimiter.middleware(), (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const deviceId = String(req.body?.deviceId ?? '').trim().slice(0, 120);
    const code = String(req.body?.code ?? '').trim();
    if (!code || code.length > 32) {
      res.status(400).json({
        error: 'INVALID_OTP_FORMAT',
        messageAr: 'صيغة رمز التحقق غير صالحة.',
        messageEn: 'Verification code format is invalid.',
      });
      return;
    }

    const challenge = db
      .prepare(
        `SELECT * FROM mfa_challenges
         WHERE user_id = ? AND device_id = ? AND consumed = 0 AND expires_at > datetime('now')
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(actor.userId, deviceId) as
      | { id: string; code_hash: string; attempts: number }
      | undefined;

    if (!challenge || challenge.attempts >= 5 || !verifyPasscode(code, challenge.code_hash)) {
      if (challenge) {
        db.prepare('UPDATE mfa_challenges SET attempts = attempts + 1 WHERE id = ?').run(
          challenge.id
        );
      }
      res.status(400).json({
        error: 'INVALID_WHATSAPP_OTP',
        messageAr: 'رمز التحقق عبر واتساب غير صحيح أو منتهي الصلاحية.',
        messageEn: 'Invalid or expired WhatsApp OTP code.',
      });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE mfa_challenges SET consumed = 1 WHERE id = ?').run(challenge.id);
      db.prepare("UPDATE user_mfa_devices SET is_verified = 1, last_used_at = datetime('now') WHERE id = ?").run(
        deviceId
      );
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'ENROLL_MFA_WHATSAPP',
        entityType: 'MfaDevice',
        entityId: deviceId,
        newValues: { deviceType: 'WHATSAPP', verified: true },
        decreeRef: 'Security-MFA-Enrollment',
        ipAddress: req.ip,
      });
    })();

    res.json({ verified: true, deviceId });
  });

  app.post('/api/v1/grad-studies/mfa/sms/enroll', authGuard, mfaSendLimiter.middleware(), async (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const phoneNumber = String(req.body?.phoneNumber ?? '').trim();
    const label = String(req.body?.label || 'SMS Phone').trim().slice(0, 80) || 'SMS Phone';

    if (!/^\+\d{8,15}$/.test(phoneNumber)) {
      res.status(400).json({
        error: 'INVALID_PHONE',
        messageAr: 'يرجى إدخال رقم هاتف دولي صحيح (مثال: +218912345678).',
        messageEn: 'Enter a valid E.164 phone number (e.g. +218912345678).',
      });
      return;
    }

    const deviceId = `mfa-dev-${crypto.randomUUID()}`;
    db.prepare(
      `INSERT INTO user_mfa_devices (id, user_id, device_type, label, phone_number, is_verified)
       VALUES (?, ?, 'SMS', ?, ?, 0)`
    ).run(deviceId, actor.userId, label, phoneNumber);

    const otpCode = String(crypto.randomInt(100000, 999999));
    const codeHash = hashPasscode(otpCode);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000).toISOString();
    db.prepare(
      'INSERT INTO mfa_challenges (id, user_id, device_id, code_hash, expires_at) VALUES (?, ?, ?, ?, ?)'
    ).run(`mfa-${crypto.randomUUID()}`, actor.userId, deviceId, codeHash, expiresAt);

    const smsResult = await sendSmsOtp(phoneNumber, otpCode);
    if (!smsResult.sent) {
      res.status(503).json({
        deviceId,
        error: sanitizeGatewayErrorCode(smsResult.error, 'SMS_DELIVERY_FAILED'),
        messageAr:
          'تم حفظ رقم الهاتف، لكن تعذر الإرسال عبر بوابة SMS المجانية حالياً. يمكنك استخدام واتساب المجاني أو TOTP.',
        messageEn:
          'Phone saved as pending, but Free SMS API delivery is currently unavailable. Try Free WhatsApp OTP or offline TOTP.',
      });
      return;
    }

    res.status(201).json({ deviceId, sent: true, provider: smsResult.provider });
  });

  app.post('/api/v1/grad-studies/mfa/sms/verify', authGuard, mfaVerifyLimiter.middleware(), (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const deviceId = String(req.body?.deviceId ?? '').trim().slice(0, 120);
    const code = String(req.body?.code ?? '').trim();
    if (!code || code.length > 32) {
      res.status(400).json({
        error: 'INVALID_OTP_FORMAT',
        messageAr: 'صيغة رمز التحقق غير صالحة.',
        messageEn: 'Verification code format is invalid.',
      });
      return;
    }

    const challenge = db
      .prepare(
        `SELECT * FROM mfa_challenges
         WHERE user_id = ? AND device_id = ? AND consumed = 0 AND expires_at > datetime('now')
         ORDER BY rowid DESC LIMIT 1`
      )
      .get(actor.userId, deviceId) as
      | { id: string; code_hash: string; attempts: number }
      | undefined;

    if (!challenge || challenge.attempts >= 5 || !verifyPasscode(code, challenge.code_hash)) {
      if (challenge) {
        db.prepare('UPDATE mfa_challenges SET attempts = attempts + 1 WHERE id = ?').run(
          challenge.id
        );
      }
      res.status(400).json({
        error: 'INVALID_SMS_OTP',
        messageAr: 'رمز SMS غير صحيح أو منتهي الصلاحية.',
        messageEn: 'Invalid or expired SMS OTP code.',
      });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE mfa_challenges SET consumed = 1 WHERE id = ?').run(challenge.id);
      db.prepare("UPDATE user_mfa_devices SET is_verified = 1, last_used_at = datetime('now') WHERE id = ?").run(
        deviceId
      );
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'ENROLL_MFA_SMS',
        entityType: 'MfaDevice',
        entityId: deviceId,
        newValues: { deviceType: 'SMS', verified: true },
        decreeRef: 'Security-MFA-Enrollment',
        ipAddress: req.ip,
      });
    })();

    res.json({ verified: true, deviceId });
  });

  app.delete('/api/v1/grad-studies/mfa/devices/:deviceId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    let deleted = 0;
    db.transaction(() => {
      const result = db
        .prepare('DELETE FROM user_mfa_devices WHERE id = ? AND user_id = ?')
        .run(req.params.deviceId, actor.userId);
      deleted = result.changes;
      if (deleted > 0) {
        bumpUserTokenVersion(db, actor.userId);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'REMOVE_MFA_DEVICE',
          entityType: 'MfaDevice',
          entityId: req.params.deviceId,
          decreeRef: 'Security-MFA-Removal',
          ipAddress: req.ip,
        });
      }
    })();
    if (deleted === 0) {
      res.status(404).json({ error: 'DEVICE_NOT_FOUND' });
      return;
    }
    const refreshedActor = loadActorForUser(db, actor.userId, actor.activeRole);
    const nextToken = refreshedActor ? issueAuthToken(refreshedActor) : undefined;
    res.json({ deleted: true, token: nextToken });
  });

  // ============================================================
  // 2B-2. Internal Lifecycle Notification API (CallMeBot Free WhatsApp)
  // ============================================================
  const ALLOWED_CRITICAL_EVENTS = new Set<CriticalLifecycleNotificationEvent>([
    'DEFENSE_SCHEDULED',
    'ACADEMIC_WARNING',
    'COMPREHENSIVE_EXAM_PASSED',
    'DEGREE_AWARDED',
    'FINANCIAL_HOLD_UPDATED',
    'CUSTOM_LIFECYCLE_ALERT',
  ]);

  app.get(
    '/api/v1/internal/notifications/logs/:studentId',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const studentId = req.params.studentId;
      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== studentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب الاطلاع على إشعارات طالب آخر.',
          messageEn: 'Students can only inspect their own notification logs.',
        });
        return;
      }

      const ctx = db
        .prepare(
          `SELECT p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { department_id: string; college_id: string } | undefined;

      if (!ctx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const { isInScope } = getActorAccessScopeHelper(actor);
      if (
        !isInScope({
          studentId,
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
        })
      ) {
        res.status(403).json({
          error: 'SCOPE_ISOLATION_VIOLATION',
          messageAr: 'انتهاك العزل الإداري: هذا الطالب خارج النطاق الإداري المخصص لك.',
          messageEn: 'Hierarchical scope isolation: student is outside your assigned scope.',
        });
        return;
      }

      const unreadOnly = String(req.query.unreadOnly ?? '') === 'true';

      res.json({
        builtinInboxReady: true,
        callmebotConfigured: notificationService.isCallMeBotConfigured(),
        smtpConfigured: notificationService.isSmtpConfigured(),
        unreadCount: notificationService.getUnreadCountForStudent(studentId),
        preferences: notificationService.getStudentPreferences(studentId),
        logs: notificationService.getLogsForStudent(studentId, { unreadOnly }),
      });
    }
  );

  app.get(
    '/api/v1/grad-studies/notifications/my-alerts',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const requestedStudentId =
        typeof req.query.studentId === 'string' ? req.query.studentId.trim() : '';
      const targetStudentId =
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
          ? actor.linkedStudentId || ''
          : requestedStudentId || actor.linkedStudentId || '';

      if (!targetStudentId) {
        res.json({
          studentId: null,
          builtinInboxReady: true,
          smtpConfigured: notificationService.isSmtpConfigured(),
          unreadCount: 0,
          preferences: { emailEnabled: true, inAppEnabled: true, updatedAt: null },
          alerts: [],
        });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== targetStudentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز للطالب الاطلاع على تنبيهات طالب آخر.',
          messageEn: 'Students can only access their own alerts.',
        });
        return;
      }

      const ctx = db
        .prepare(
          `SELECT p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(targetStudentId) as { department_id: string; college_id: string } | undefined;

      if (!ctx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const scopeCheck = resolveEffectiveScopeTarget(actor, {
        departmentId: ctx.department_id,
        collegeId: ctx.college_id,
      });

      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode), scopeCheck);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const unreadOnly = String(req.query.unreadOnly ?? '') === 'true';

      res.json({
        studentId: targetStudentId,
        builtinInboxReady: true,
        smtpConfigured: notificationService.isSmtpConfigured(),
        unreadCount: notificationService.getUnreadCountForStudent(targetStudentId),
        preferences: notificationService.getStudentPreferences(targetStudentId),
        alerts: notificationService.getLogsForStudent(targetStudentId, { unreadOnly }),
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/notifications/read-all',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const bodyStudentId =
        typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      const targetStudentId =
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
          ? actor.linkedStudentId || ''
          : bodyStudentId || actor.linkedStudentId || '';

      if (!targetStudentId) {
        res.status(400).json({ error: 'STUDENT_ID_REQUIRED' });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== targetStudentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز تعديل إشعارات طالب آخر.',
          messageEn: 'Students can only dismiss their own alerts.',
        });
        return;
      }

      const ctx = db
        .prepare(
          `SELECT p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(targetStudentId) as { department_id: string; college_id: string } | undefined;

      if (!ctx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const scopeCheck = resolveEffectiveScopeTarget(actor, {
        departmentId: ctx.department_id,
        collegeId: ctx.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.GRADUATE_STUDENT,
          RoleCode.SYSTEM_ADMIN,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeCheck,
        'PORTAL_NOTIFICATIONS_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const updatedCount = notificationService.markAllAsRead(targetStudentId);
      res.json({
        ok: true,
        updatedCount,
        unreadCount: notificationService.getUnreadCountForStudent(targetStudentId),
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/notifications/:notificationId/read',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const notificationId = String(req.params.notificationId ?? '').trim();
      const row = db
        .prepare(
          `SELECT nl.id, nl.student_id, p.department_id, d.college_id
           FROM notification_logs nl
           JOIN students s ON s.id = nl.student_id
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE nl.id = ?`
        )
        .get(notificationId) as
        | { id: string; student_id: string; department_id: string; college_id: string }
        | undefined;

      if (!row) {
        res.status(404).json({ error: 'NOTIFICATION_NOT_FOUND' });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== row.student_id
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز تعديل إشعارات طالب آخر.',
          messageEn: 'Students can only dismiss their own alerts.',
        });
        return;
      }

      const scopeCheck = resolveEffectiveScopeTarget(actor, {
        departmentId: row.department_id,
        collegeId: row.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.GRADUATE_STUDENT,
          RoleCode.SYSTEM_ADMIN,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeCheck,
        'PORTAL_NOTIFICATIONS_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      notificationService.markAsRead(row.id, row.student_id);
      res.json({
        ok: true,
        unreadCount: notificationService.getUnreadCountForStudent(row.student_id),
      });
    }
  );

  app.put(
    '/api/v1/grad-studies/notifications/preferences',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const bodyStudentId =
        typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      const targetStudentId =
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT
          ? actor.linkedStudentId || ''
          : bodyStudentId || actor.linkedStudentId || '';

      if (!targetStudentId) {
        res.status(400).json({ error: 'STUDENT_ID_REQUIRED' });
        return;
      }

      if (
        getEffectiveRoleCode(actor) === RoleCode.GRADUATE_STUDENT &&
        actor.linkedStudentId !== targetStudentId
      ) {
        res.status(403).json({
          error: 'STUDENT_ISOLATION',
          messageAr: 'لا يجوز تعديل تفضيلات طالب آخر.',
          messageEn: 'Students can only update their own notification preferences.',
        });
        return;
      }

      if (
        typeof req.body?.emailEnabled !== 'boolean' ||
        typeof req.body?.inAppEnabled !== 'boolean'
      ) {
        res.status(400).json({
          error: 'INVALID_PREFERENCES_PAYLOAD',
          messageAr: 'يرجى تحديد حالتي البريد الإلكتروني والتنبيه داخل المنظومة كقيم منطقية.',
          messageEn: 'Boolean values for emailEnabled and inAppEnabled are required.',
        });
        return;
      }

      const ctx = db
        .prepare(
          `SELECT p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(targetStudentId) as { department_id: string; college_id: string } | undefined;

      if (!ctx) {
        res.status(404).json({ error: 'STUDENT_NOT_FOUND' });
        return;
      }

      const scopeCheck = resolveEffectiveScopeTarget(actor, {
        departmentId: ctx.department_id,
        collegeId: ctx.college_id,
      });

      const check = checkRbacAndScope(
        actor,
        'PUT',
        [
          RoleCode.GRADUATE_STUDENT,
          RoleCode.SYSTEM_ADMIN,
          RoleCode.GRAD_REGISTRAR,
        ],
        scopeCheck,
        'PORTAL_NOTIFICATIONS_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const updated = notificationService.updateStudentPreferences({
        studentId: targetStudentId,
        emailEnabled: req.body.emailEnabled,
        inAppEnabled: req.body.inAppEnabled,
        actorUserId: actor.userId,
        actorRole: actor.activeRole,
        ipAddress: req.ip,
      });

      res.json({ preferences: updated });
    }
  );

  app.post('/api/v1/internal/notifications/lifecycle', async (req: RequestWithActor, res) => {
    try {
      const internalKeyHeader = req.headers['x-internal-api-key'];
      const configuredInternalKey = process.env.INTERNAL_API_KEY?.trim() ?? '';
      let isInternalServiceCaller = false;

      if (typeof internalKeyHeader === 'string' && configuredInternalKey) {
        const a = Buffer.from(internalKeyHeader.trim(), 'utf8');
        const b = Buffer.from(configuredInternalKey, 'utf8');
        if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
          res.status(401).json({
            error: 'INVALID_INTERNAL_API_KEY',
            messageAr: 'مفتاح الربط الداخلي غير صالح.',
            messageEn: 'Invalid X-Internal-Api-Key header.',
          });
          return;
        }
        isInternalServiceCaller = true;
      }

      let actorUserId = 'usr-sysadmin';
      let actorRole = RoleCode.SYSTEM_ADMIN;

      if (!isInternalServiceCaller) {
        await new Promise<void>((resolve, reject) => {
          authGuard(req, res, (err?: unknown) => {
            if (err) reject(err);
            else resolve();
          });
        });
        if (res.headersSent || !req.actor) return;

        actorUserId = req.actor.userId;
        actorRole = req.actor.activeRole;
      }

      const studentId = String(req.body?.studentId ?? '').trim();
      const eventType = String(req.body?.eventType ?? '').trim() as CriticalLifecycleNotificationEvent;
      const phoneNumber =
        typeof req.body?.phoneNumber === 'string' ? req.body.phoneNumber.trim() : undefined;
      const customMessage =
        typeof req.body?.customMessage === 'string' ? req.body.customMessage.trim() : undefined;
      const decreeRef =
        typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim() : null;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : null;

      if (!studentId || !ALLOWED_CRITICAL_EVENTS.has(eventType)) {
        res.status(400).json({
          error: 'INVALID_NOTIFICATION_PAYLOAD',
          messageAr: 'يرجى تحديد معرف الطالب ونوع الحدث الحرج الصحيح.',
          messageEn: 'Valid studentId and critical lifecycle eventType are required.',
        });
        return;
      }

      if (phoneNumber && !/^\+\d{8,15}$/.test(phoneNumber)) {
        res.status(400).json({
          error: 'INVALID_PHONE',
          messageAr: 'صيغة رقم الواتساب غير صالحة (يجب أن يبدأ بـ + ورمز الدولة مثل +218912345678).',
          messageEn: 'Invalid E.164 WhatsApp phone number (e.g. +218912345678).',
        });
        return;
      }

      const ctx = db
        .prepare(
          `SELECT p.department_id, d.college_id
           FROM students s
           JOIN academic_programs p ON p.id = s.program_id
           JOIN departments d ON d.id = p.department_id
           WHERE s.id = ?`
        )
        .get(studentId) as { department_id: string; college_id: string } | undefined;

      if (!ctx) {
        res.status(404).json({
          error: 'STUDENT_NOT_FOUND',
          messageAr: 'ملف الطالب غير موجود.',
          messageEn: 'Student record not found.',
        });
        return;
      }

      if (!isInternalServiceCaller && req.actor) {
        const scopeCheck = resolveEffectiveScopeTarget(req.actor, {
          departmentId: ctx.department_id,
          collegeId: ctx.college_id,
          thesisId: resolveStudentLatestThesisId(studentId),
        });

        const check = checkRbacAndScope(
          req.actor,
          'POST',
          [
            RoleCode.UNIVERSITY_VP_ACADEMIC,
            RoleCode.UNIVERSITY_GRAD_DIRECTOR,
            RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
            RoleCode.HEAD_OF_DEPARTMENT,
            RoleCode.GRAD_REGISTRAR,
            RoleCode.ACADEMIC_SUPERVISOR,
          ],
          scopeCheck,
          'WHATSAPP_NOTIFY_DISPATCH'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
      }

      const dispatch = await notificationService.notifyCriticalLifecycleEvent({
        studentId,
        eventType,
        overridePhoneNumber: phoneNumber,
        customMessage,
        decreeRef,
        notes,
        actorUserId,
        actorRole,
        ipAddress: req.ip,
      });

      res.status(dispatch.status === 'FAILED' ? 502 : 200).json({
        builtinInboxReady: true,
        callmebotConfigured: notificationService.isCallMeBotConfigured(),
        smtpConfigured: notificationService.isSmtpConfigured(),
        ...dispatch,
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  // ============================================================
  // 2C. SYSTEM_ADMIN Administrative Console Endpoints
  // ============================================================
  app.get('/api/v1/grad-studies/admin/parameters', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    res.json({
      parameters: getAcademicParameters(db),
    });
  });

  app.put('/api/v1/grad-studies/admin/parameters', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const previous = getAcademicParameters(db);
    const updated = sanitizeAcademicParameters(body, previous);
    const validation = validateAcademicParametersRelationships(updated);
    if (!validation.valid) {
      res.status(400).json({
        error: validation.code,
        messageAr: validation.messageAr,
        messageEn: validation.messageEn,
      });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('academic_parameters', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).run(JSON.stringify(updated));

      db.prepare(
        `UPDATE academic_programs
         SET min_course_pass_grade = ?, min_graduation_gpa = ?, max_retake_credits_cap = ?, max_suspension_terms = ?`
      ).run(
        updated.minCoursePassGrade,
        updated.minGraduationGpa,
        updated.maxRetakeCreditsCap,
        updated.maxSuspensionTerms
      );

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_ACADEMIC_PARAMETERS',
        entityType: 'SystemConfig',
        entityId: 'academic_parameters',
        oldValues: previous as unknown as Record<string, unknown>,
        newValues: updated as unknown as Record<string, unknown>,
        decreeRef: String(body.decreeRef || 'SYS-ADMIN-PARAMS'),
        ipAddress: req.ip,
      });
    })();

    res.json({ parameters: updated });
  });

  app.post('/api/v1/grad-studies/admin/parameters/reset', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const previous = getAcademicParameters(db);
    const restored = { ...DEFAULT_ACADEMIC_PARAMS };

    db.transaction(() => {
      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('academic_parameters', ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      ).run(JSON.stringify(restored));

      db.prepare(
        `UPDATE academic_programs
         SET min_course_pass_grade = ?, min_graduation_gpa = ?, max_retake_credits_cap = ?, max_suspension_terms = ?`
      ).run(
        restored.minCoursePassGrade,
        restored.minGraduationGpa,
        restored.maxRetakeCreditsCap,
        restored.maxSuspensionTerms
      );

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'RESET_ACADEMIC_PARAMETERS',
        entityType: 'SystemConfig',
        entityId: 'academic_parameters',
        oldValues: previous as unknown as Record<string, unknown>,
        newValues: restored as unknown as Record<string, unknown>,
        decreeRef: 'SYS-ADMIN-PARAMS-RESET',
        ipAddress: req.ip,
      });
    })();

    res.json({ parameters: restored });
  });

  app.get('/api/v1/grad-studies/admin/visual-identity', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    res.json({ visualIdentity: getVisualIdentity() });
  });

  app.put('/api/v1/grad-studies/admin/visual-identity', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const current = getVisualIdentity();

    const primaryColor = String(body.primaryColor ?? current.primaryColor).trim();
    const accentColor = String(body.accentColor ?? current.accentColor).trim();
    if (!HEX_COLOR_RE.test(primaryColor) || !HEX_COLOR_RE.test(accentColor)) {
      res.status(400).json({
        error: 'INVALID_BRAND_COLOR',
        messageAr: 'صيغة اللون غير صالحة؛ يجب استخدام صيغة Hex سداسية مثل #065f46.',
        messageEn: 'Invalid color format; 6-digit hex color required (e.g. #065f46).',
      });
      return;
    }

    const logoMode = body.logoMode === 'upload' ? 'upload' : 'preset';
    let customLogoDataUrl: string | null = current.customLogoDataUrl;
    if (Object.prototype.hasOwnProperty.call(body, 'customLogoDataUrl')) {
      if (body.customLogoDataUrl === null || body.customLogoDataUrl === '') {
        customLogoDataUrl = null;
      } else if (
        typeof body.customLogoDataUrl === 'string' &&
        isSafeLogoDataUrl(body.customLogoDataUrl.trim())
      ) {
        customLogoDataUrl = body.customLogoDataUrl.trim();
      } else {
        res.status(400).json({
          error: 'UNSAFE_LOGO_FORMAT',
          messageAr:
            'صيغة الشعار المرفوع غير مدعومة أو تتجاوز الحد المسموح (يُقبل PNG/JPEG/WebP فقط حتى 450 كيلوبايت، وتُرفض ملفات SVG والروابط الخارجية).',
          messageEn:
            'Unsupported or oversized logo payload (only PNG/JPEG/WebP data URLs up to ~450KB are accepted; SVG and external URLs are rejected).',
        });
        return;
      }
    }

    if (logoMode === 'upload' && !customLogoDataUrl) {
      res.status(400).json({
        error: 'LOGO_REQUIRED_FOR_UPLOAD_MODE',
        messageAr: 'يرجى رفع صورة شعار صالحة أو اختيار وضع الشعار الهندسي الافتراضي.',
        messageEn: 'Please upload a valid logo image or switch to geometric preset emblem mode.',
      });
      return;
    }

    const nextConfig: VisualIdentityConfig = {
      institutionNameAr: sanitizeBrandField(body.institutionNameAr, current.institutionNameAr, 120),
      institutionNameEn: sanitizeBrandField(body.institutionNameEn, current.institutionNameEn, 120),
      systemTitleAr: sanitizeBrandField(body.systemTitleAr, current.systemTitleAr, 120),
      systemTitleEn: sanitizeBrandField(body.systemTitleEn, current.systemTitleEn, 120),
      deanshipAr: sanitizeBrandField(body.deanshipAr, current.deanshipAr, 120),
      deanshipEn: sanitizeBrandField(body.deanshipEn, current.deanshipEn, 120),
      ministryLineAr: sanitizeBrandField(body.ministryLineAr, current.ministryLineAr, 140),
      ministryLineEn: sanitizeBrandField(body.ministryLineEn, current.ministryLineEn, 140),
      decreeBadgeAr: sanitizeBrandField(body.decreeBadgeAr, current.decreeBadgeAr, 140),
      decreeBadgeEn: sanitizeBrandField(body.decreeBadgeEn, current.decreeBadgeEn, 140),
      sealMonogram: sanitizeBrandField(body.sealMonogram, current.sealMonogram, 24).toUpperCase(),
      primaryColor,
      accentColor,
      borderRadius:
        body.borderRadius === 'sharp' ||
        body.borderRadius === 'rounded' ||
        body.borderRadius === 'soft'
          ? body.borderRadius
          : current.borderRadius,
      fontPreset:
        body.fontPreset === 'ibm_plex' ||
        body.fontPreset === 'jakarta_cairo' ||
        body.fontPreset === 'editorial'
          ? body.fontPreset
          : current.fontPreset,
      logoMode,
      crestPreset:
        body.crestPreset === 'crest' ||
        body.crestPreset === 'shield' ||
        body.crestPreset === 'hexagon' ||
        body.crestPreset === 'book'
          ? body.crestPreset
          : current.crestPreset,
      customLogoDataUrl,
      showA4WatermarkSeal:
        typeof body.showA4WatermarkSeal === 'boolean'
          ? body.showA4WatermarkSeal
          : current.showA4WatermarkSeal,
    };

    const updatedAt = new Date().toISOString();
    const persisted: VisualIdentityConfig = { ...nextConfig, updatedAt };

    db.transaction(() => {
      db.prepare(
        `INSERT INTO system_config (key, value, updated_at)
         VALUES ('visual_identity', ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      ).run(JSON.stringify(nextConfig), updatedAt);

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_VISUAL_IDENTITY',
        entityType: 'SystemConfig',
        entityId: 'visual_identity',
        oldValues: summarizeIdentityForAudit(current),
        newValues: summarizeIdentityForAudit(persisted),
        decreeRef: String(body.decreeRef || 'SYS-ADMIN-BRANDING'),
        ipAddress: req.ip,
      });
    })();

    res.json({ visualIdentity: persisted });
  });

  app.post(
    '/api/v1/grad-studies/admin/visual-identity/reset',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const previous = getVisualIdentity();
      const updatedAt = new Date().toISOString();
      const restored: VisualIdentityConfig = { ...DEFAULT_VISUAL_IDENTITY, updatedAt };

      db.transaction(() => {
        db.prepare(
          `INSERT INTO system_config (key, value, updated_at)
           VALUES ('visual_identity', ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
        ).run(JSON.stringify(DEFAULT_VISUAL_IDENTITY), updatedAt);

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'RESET_VISUAL_IDENTITY',
          entityType: 'SystemConfig',
          entityId: 'visual_identity',
          oldValues: summarizeIdentityForAudit(previous),
          newValues: summarizeIdentityForAudit(restored),
          decreeRef: 'SYS-ADMIN-BRANDING-RESET',
          ipAddress: req.ip,
        });
      })();

      res.json({ visualIdentity: restored });
    }
  );

  app.get('/api/v1/grad-studies/admin/organization', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const colleges = db.prepare('SELECT * FROM colleges ORDER BY code ASC').all();
    const departments = db.prepare('SELECT * FROM departments ORDER BY code ASC').all();
    const programs = db.prepare('SELECT * FROM academic_programs ORDER BY code ASC').all();
    res.json({ colleges, departments, programs });
  });

  app.post('/api/v1/grad-studies/admin/colleges', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const id = `col-${crypto.randomUUID().slice(0, 8)}`;
    const nameAr = typeof req.body?.nameAr === 'string' ? req.body.nameAr.trim().slice(0, 120) : '';
    const nameEn = typeof req.body?.nameEn === 'string' ? req.body.nameEn.trim().slice(0, 120) : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase().slice(0, 24) : '';
    if (!nameAr || !nameEn || !/^[A-Z0-9-]{2,24}$/.test(code)) {
      res.status(400).json({
        error: 'INVALID_COLLEGE_FIELDS',
        messageAr: 'يرجى إدخال اسم الكلية بالعربية والإنجليزية ورمز صالح (2 إلى 24 خانة).',
        messageEn: 'College Arabic/English names and valid code (2–24 alphanumeric chars) are required.',
      });
      return;
    }

    try {
      db.transaction(() => {
        db.prepare(
          'INSERT INTO colleges (id, university_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
        ).run(id, 'univ-alrifaq', nameAr, nameEn, code);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'CREATE_COLLEGE',
          entityType: 'College',
          entityId: id,
          newValues: { nameAr, nameEn, code },
          decreeRef: 'SYS-ADMIN-ORG',
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({ id, name_ar: nameAr, name_en: nameEn, code });
    } catch {
      res.status(409).json({
        error: 'COLLEGE_CODE_EXISTS',
        messageAr: 'رمز الكلية مسجل مسبقاً.',
        messageEn: 'College code already exists.',
      });
    }
  });

  app.put('/api/v1/grad-studies/admin/colleges/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const existing = db
      .prepare('SELECT id, name_ar, name_en, code FROM colleges WHERE id = ?')
      .get(req.params.id) as { id: string; name_ar: string; name_en: string; code: string } | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'COLLEGE_NOT_FOUND',
        messageAr: 'الكلية غير موجودة.',
        messageEn: 'College not found.',
      });
      return;
    }

    const nameAr =
      typeof req.body?.nameAr === 'string' ? req.body.nameAr.trim().slice(0, 120) : existing.name_ar;
    const nameEn =
      typeof req.body?.nameEn === 'string' ? req.body.nameEn.trim().slice(0, 120) : existing.name_en;
    const code =
      typeof req.body?.code === 'string'
        ? req.body.code.trim().toUpperCase().slice(0, 24)
        : existing.code;

    if (!nameAr || !nameEn || !/^[A-Z0-9-]{2,24}$/.test(code)) {
      res.status(400).json({
        error: 'INVALID_COLLEGE_FIELDS',
        messageAr: 'يرجى إدخال اسم الكلية بالعربية والإنجليزية ورمز صالح (2 إلى 24 خانة).',
        messageEn: 'College Arabic/English names and valid code (2–24 alphanumeric chars) are required.',
      });
      return;
    }

    try {
      db.transaction(() => {
        db.prepare('UPDATE colleges SET name_ar = ?, name_en = ?, code = ? WHERE id = ?').run(
          nameAr,
          nameEn,
          code,
          existing.id
        );
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'UPDATE_COLLEGE',
          entityType: 'College',
          entityId: existing.id,
          oldValues: {
            nameAr: existing.name_ar,
            nameEn: existing.name_en,
            code: existing.code,
          },
          newValues: { nameAr, nameEn, code },
          decreeRef: 'SYS-ADMIN-ORG',
          ipAddress: req.ip,
        });
      })();

      res.json({ id: existing.id, name_ar: nameAr, name_en: nameEn, nameAr, nameEn, code });
    } catch {
      res.status(409).json({
        error: 'COLLEGE_CODE_EXISTS',
        messageAr: 'رمز الكلية مسجل مسبقاً لكلية أخرى.',
        messageEn: 'College code already exists.',
      });
    }
  });

  app.delete('/api/v1/grad-studies/admin/colleges/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }
    try {
      db.prepare('DELETE FROM colleges WHERE id = ?').run(req.params.id);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_COLLEGE',
        entityType: 'College',
        entityId: req.params.id,
        decreeRef: 'SYS-ADMIN-ORG',
        ipAddress: req.ip,
      });
      res.json({ deleted: true });
    } catch {
      res.status(409).json({
        error: 'COLLEGE_IN_USE',
        messageAr: 'لا يمكن حذف كلية مرتبطة بأقسام علمية.',
        messageEn: 'Cannot delete college that has dependent departments.',
      });
    }
  });

  app.post('/api/v1/grad-studies/admin/departments', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const id = `dept-${crypto.randomUUID().slice(0, 8)}`;
    const collegeId = typeof req.body?.collegeId === 'string' ? req.body.collegeId.trim() : '';
    const nameAr = typeof req.body?.nameAr === 'string' ? req.body.nameAr.trim().slice(0, 120) : '';
    const nameEn = typeof req.body?.nameEn === 'string' ? req.body.nameEn.trim().slice(0, 120) : '';
    const code = typeof req.body?.code === 'string' ? req.body.code.trim().toUpperCase().slice(0, 24) : '';
    if (!collegeId || !nameAr || !nameEn || !/^[A-Z0-9-]{2,24}$/.test(code)) {
      res.status(400).json({
        error: 'INVALID_DEPARTMENT_FIELDS',
        messageAr: 'يرجى إدخال الكلية واسم القسم العلمي ورمز صالح (2 إلى 24 خانة).',
        messageEn: 'College ID, department Arabic/English names, and valid code (2–24 chars) are required.',
      });
      return;
    }

    const collegeExists = db.prepare('SELECT id FROM colleges WHERE id = ?').get(collegeId);
    if (!collegeExists) {
      res.status(404).json({
        error: 'COLLEGE_NOT_FOUND',
        messageAr: 'الكلية المختارة غير موجودة.',
        messageEn: 'Selected college not found.',
      });
      return;
    }

    try {
      db.transaction(() => {
        db.prepare(
          'INSERT INTO departments (id, college_id, name_ar, name_en, code) VALUES (?, ?, ?, ?, ?)'
        ).run(id, collegeId, nameAr, nameEn, code);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'CREATE_DEPARTMENT',
          entityType: 'Department',
          entityId: id,
          newValues: { collegeId, nameAr, nameEn, code },
          decreeRef: 'SYS-ADMIN-ORG',
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({ id, college_id: collegeId, name_ar: nameAr, name_en: nameEn, code });
    } catch {
      res.status(409).json({
        error: 'DEPARTMENT_CODE_EXISTS',
        messageAr: 'رمز القسم العلمي مسجل مسبقاً.',
        messageEn: 'Department code already exists.',
      });
    }
  });

  app.put('/api/v1/grad-studies/admin/departments/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const existing = db
      .prepare('SELECT id, college_id, name_ar, name_en, code FROM departments WHERE id = ?')
      .get(req.params.id) as
      | { id: string; college_id: string; name_ar: string; name_en: string; code: string }
      | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'DEPARTMENT_NOT_FOUND',
        messageAr: 'القسم العلمي غير موجود.',
        messageEn: 'Department not found.',
      });
      return;
    }

    const collegeId =
      typeof req.body?.collegeId === 'string' && req.body.collegeId.trim()
        ? req.body.collegeId.trim()
        : existing.college_id;
    const nameAr =
      typeof req.body?.nameAr === 'string' ? req.body.nameAr.trim().slice(0, 120) : existing.name_ar;
    const nameEn =
      typeof req.body?.nameEn === 'string' ? req.body.nameEn.trim().slice(0, 120) : existing.name_en;
    const code =
      typeof req.body?.code === 'string'
        ? req.body.code.trim().toUpperCase().slice(0, 24)
        : existing.code;

    if (!collegeId || !nameAr || !nameEn || !/^[A-Z0-9-]{2,24}$/.test(code)) {
      res.status(400).json({
        error: 'INVALID_DEPARTMENT_FIELDS',
        messageAr: 'يرجى إدخال الكلية واسم القسم العلمي ورمز صالح (2 إلى 24 خانة).',
        messageEn: 'College ID, department Arabic/English names, and valid code (2–24 chars) are required.',
      });
      return;
    }

    const collegeExists = db.prepare('SELECT id FROM colleges WHERE id = ?').get(collegeId);
    if (!collegeExists) {
      res.status(404).json({
        error: 'COLLEGE_NOT_FOUND',
        messageAr: 'الكلية المختارة غير موجودة.',
        messageEn: 'Selected college not found.',
      });
      return;
    }

    try {
      db.transaction(() => {
        db.prepare(
          'UPDATE departments SET college_id = ?, name_ar = ?, name_en = ?, code = ? WHERE id = ?'
        ).run(collegeId, nameAr, nameEn, code, existing.id);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'UPDATE_DEPARTMENT',
          entityType: 'Department',
          entityId: existing.id,
          oldValues: {
            collegeId: existing.college_id,
            nameAr: existing.name_ar,
            nameEn: existing.name_en,
            code: existing.code,
          },
          newValues: { collegeId, nameAr, nameEn, code },
          decreeRef: 'SYS-ADMIN-ORG',
          ipAddress: req.ip,
        });
      })();

      res.json({
        id: existing.id,
        college_id: collegeId,
        collegeId,
        name_ar: nameAr,
        name_en: nameEn,
        nameAr,
        nameEn,
        code,
      });
    } catch {
      res.status(409).json({
        error: 'DEPARTMENT_CODE_EXISTS',
        messageAr: 'رمز القسم العلمي مسجل مسبقاً لقسم آخر.',
        messageEn: 'Department code already exists.',
      });
    }
  });

  app.delete('/api/v1/grad-studies/admin/departments/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }
    try {
      db.prepare('DELETE FROM departments WHERE id = ?').run(req.params.id);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_DEPARTMENT',
        entityType: 'Department',
        entityId: req.params.id,
        decreeRef: 'SYS-ADMIN-ORG',
        ipAddress: req.ip,
      });
      res.json({ deleted: true });
    } catch {
      res.status(409).json({
        error: 'DEPARTMENT_IN_USE',
        messageAr: 'لا يمكن حذف قسم مرتبط ببرامج أو مقررات.',
        messageEn: 'Cannot delete department with linked programs or courses.',
      });
    }
  });

  app.post('/api/v1/grad-studies/admin/programs', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const parsed = parseAndValidateProgramPayload((req.body ?? {}) as Record<string, unknown>);
    if (!parsed.ok) {
      res.status(parsed.status).json({
        error: parsed.error,
        messageAr: parsed.messageAr,
        messageEn: parsed.messageEn,
      });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM academic_programs WHERE UPPER(code) = UPPER(?)')
      .get(parsed.data.code) as { id: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: 'DUPLICATE_PROGRAM_CODE',
        messageAr: `رمز البرنامج (${parsed.data.code}) مسجل مسبقاً.`,
        messageEn: `Program code (${parsed.data.code}) already exists.`,
      });
      return;
    }

    const id = `prog-${crypto.randomUUID().slice(0, 8)}`;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO academic_programs (
          id, department_id, code, name_ar, name_en, degree_track,
          required_credits, min_course_pass_grade, min_graduation_gpa,
          min_duration_months, max_duration_months, max_extension_months,
          max_suspension_terms, max_retake_credits_cap
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        parsed.data.departmentId,
        parsed.data.code,
        parsed.data.nameAr,
        parsed.data.nameEn,
        parsed.data.degreeTrack,
        parsed.data.requiredCredits,
        parsed.data.minCoursePassGrade,
        parsed.data.minGraduationGpa,
        parsed.data.minDurationMonths,
        parsed.data.maxDurationMonths,
        parsed.data.maxExtensionMonths,
        parsed.data.maxSuspensionTerms,
        parsed.data.maxRetakeCreditsCap
      );
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_ACADEMIC_PROGRAM',
        entityType: 'AcademicProgram',
        entityId: id,
        newValues: parsed.data,
        decreeRef: 'SYS-ADMIN-ORG',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({
      id,
      code: parsed.data.code,
      name_ar: parsed.data.nameAr,
      name_en: parsed.data.nameEn,
      program: fetchAcademicProgramById(id),
    });
  });

  app.put('/api/v1/grad-studies/admin/programs/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const programId = req.params.id;
    const existing = db
      .prepare('SELECT * FROM academic_programs WHERE id = ?')
      .get(programId) as Record<string, unknown> | undefined;
    if (!existing) {
      res.status(404).json({
        error: 'PROGRAM_NOT_FOUND',
        messageAr: 'البرنامج الأكاديمي غير موجود.',
        messageEn: 'Academic program not found.',
      });
      return;
    }

    const parsed = parseAndValidateProgramPayload(
      (req.body ?? {}) as Record<string, unknown>,
      existing
    );
    if (!parsed.ok) {
      res.status(parsed.status).json({
        error: parsed.error,
        messageAr: parsed.messageAr,
        messageEn: parsed.messageEn,
      });
      return;
    }

    const duplicate = db
      .prepare('SELECT id FROM academic_programs WHERE UPPER(code) = UPPER(?) AND id != ?')
      .get(parsed.data.code, programId) as { id: string } | undefined;
    if (duplicate) {
      res.status(409).json({
        error: 'DUPLICATE_PROGRAM_CODE',
        messageAr: `رمز البرنامج (${parsed.data.code}) مستخدم بالفعل لبرنامج آخر.`,
        messageEn: `Program code (${parsed.data.code}) already exists.`,
      });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE academic_programs
         SET department_id = ?, code = ?, name_ar = ?, name_en = ?, degree_track = ?,
             required_credits = ?, min_course_pass_grade = ?, min_graduation_gpa = ?,
             min_duration_months = ?, max_duration_months = ?, max_extension_months = ?,
             max_suspension_terms = ?, max_retake_credits_cap = ?
         WHERE id = ?`
      ).run(
        parsed.data.departmentId,
        parsed.data.code,
        parsed.data.nameAr,
        parsed.data.nameEn,
        parsed.data.degreeTrack,
        parsed.data.requiredCredits,
        parsed.data.minCoursePassGrade,
        parsed.data.minGraduationGpa,
        parsed.data.minDurationMonths,
        parsed.data.maxDurationMonths,
        parsed.data.maxExtensionMonths,
        parsed.data.maxSuspensionTerms,
        parsed.data.maxRetakeCreditsCap,
        programId
      );
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_ACADEMIC_PROGRAM',
        entityType: 'AcademicProgram',
        entityId: programId,
        newValues: parsed.data,
        decreeRef: 'SYS-ADMIN-ORG',
        ipAddress: req.ip,
      });
    })();

    res.json({ program: fetchAcademicProgramById(programId) });
  });

  app.delete('/api/v1/grad-studies/admin/programs/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }
    try {
      db.prepare('DELETE FROM academic_programs WHERE id = ?').run(req.params.id);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_ACADEMIC_PROGRAM',
        entityType: 'AcademicProgram',
        entityId: req.params.id,
        decreeRef: 'SYS-ADMIN-ORG',
        ipAddress: req.ip,
      });
      res.json({ deleted: true });
    } catch {
      res.status(409).json({
        error: 'PROGRAM_IN_USE',
        messageAr: 'لا يمكن حذف برنامج مسجل به طلبة.',
        messageEn: 'Cannot delete program with enrolled students.',
      });
    }
  });

  const ALLOWED_ROLE_CATEGORIES = new Set([
    'ADMIN',
    'GOVERNANCE',
    'ACADEMIC',
    'REGISTRAR',
    'FINANCE',
    'STUDENT',
  ]);

  function isQaReadOnlyPermissionAllowed(permCode: string): boolean {
    return permCode === 'AUDIT_COMPLIANCE_VIEW' || permCode.startsWith('QA_');
  }

  app.get('/api/v1/grad-studies/admin/roles', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const roleRows = db
      .prepare('SELECT * FROM roles ORDER BY is_system DESC, code ASC')
      .all() as Record<string, unknown>[];
    const rolePerms = db
      .prepare('SELECT role_code, permission_code FROM role_permissions')
      .all() as { role_code: string; permission_code: string }[];
    const userCounts = db
      .prepare('SELECT role_code, COUNT(DISTINCT user_id) as cnt FROM user_roles GROUP BY role_code')
      .all() as { role_code: string; cnt: number }[];
    const userCountMap = new Map(userCounts.map((uc) => [uc.role_code, Number(uc.cnt)]));

    res.json({
      roles: roleRows.map((r) => {
        const code = String(r.code);
        return {
          code,
          nameAr: String(r.name_ar),
          nameEn: String(r.name_en),
          descriptionAr: String(r.description_ar || ''),
          descriptionEn: String(r.description_en || ''),
          category: String(r.category),
          isSystem: Number(r.is_system) === 1,
          isReadOnly: Number(r.is_read_only) === 1,
          baseRoleCode: r.base_role_code ? String(r.base_role_code) : null,
          permissionCodes: rolePerms
            .filter((rp) => rp.role_code === code)
            .map((rp) => rp.permission_code),
          usersCount: userCountMap.get(code) ?? 0,
          createdAt: String(r.created_at),
        };
      }),
    });
  });

  app.post('/api/v1/grad-studies/admin/roles', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const rawCode = String(req.body?.code ?? '')
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_');
    const nameAr = String(req.body?.nameAr ?? '').trim();
    const nameEn = String(req.body?.nameEn ?? '').trim();
    const descriptionAr = String(req.body?.descriptionAr ?? '').trim();
    const descriptionEn = String(req.body?.descriptionEn ?? '').trim();
    const rawCat = String(req.body?.category ?? 'ACADEMIC').trim().toUpperCase();
    const category = ALLOWED_ROLE_CATEGORIES.has(rawCat) ? rawCat : 'ACADEMIC';
    const rawBaseRole =
      typeof req.body?.baseRoleCode === 'string' && req.body.baseRoleCode.trim()
        ? req.body.baseRoleCode.trim().toUpperCase()
        : null;
    const rawCloneFrom =
      typeof req.body?.cloneFromRoleCode === 'string' && req.body.cloneFromRoleCode.trim()
        ? req.body.cloneFromRoleCode.trim().toUpperCase()
        : null;

    if (!/^[A-Z][A-Z0-9_]{2,48}$/.test(rawCode)) {
      res.status(400).json({
        error: 'INVALID_ROLE_CODE',
        messageAr: 'رمز الدور يجب أن يتكون من أحرف إنجليزية كبيرة وأرقام وشرطة سفلية فقط (3–49 حرفاً).',
        messageEn: 'Role code must match ^[A-Z][A-Z0-9_]{2,48}$.',
      });
      return;
    }

    if (!nameAr || !nameEn) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr: 'يجب إدخال الاسم بالعربية والإنجليزية للدور الجديد.',
        messageEn: 'Both Arabic and English role names are required.',
      });
      return;
    }

    const duplicate = db.prepare('SELECT code FROM roles WHERE code = ?').get(rawCode);
    if (duplicate) {
      res.status(409).json({
        error: 'DUPLICATE_ROLE',
        messageAr: `رمز الدور (${rawCode}) موجود مسبقاً.`,
        messageEn: `Role code ${rawCode} already exists.`,
      });
      return;
    }

    if (rawBaseRole) {
      const baseExists = db.prepare('SELECT code FROM roles WHERE code = ?').get(rawBaseRole);
      if (!baseExists) {
        res.status(400).json({
          error: 'INVALID_BASE_ROLE',
          messageAr: 'الدور المرجعي المحدد غير موجود.',
          messageEn: 'Specified baseRoleCode does not exist.',
        });
        return;
      }
    }

    const isReadOnly =
      Boolean(req.body?.isReadOnly) || rawBaseRole === RoleCode.QUALITY_ASSURANCE_OFFICER;

    const knownPermCodes = new Set(
      (db.prepare('SELECT code FROM permissions').all() as { code: string }[]).map((p) => p.code)
    );

    let permissionCodes: string[] = [];
    if (Array.isArray(req.body?.permissionCodes)) {
      permissionCodes = Array.from(
        new Set(
          (req.body.permissionCodes as unknown[])
            .map((p) => String(p).trim().toUpperCase())
            .filter((p) => knownPermCodes.has(p))
        )
      );
    } else if (rawCloneFrom) {
      permissionCodes = (
        db
          .prepare('SELECT permission_code FROM role_permissions WHERE role_code = ?')
          .all(rawCloneFrom) as { permission_code: string }[]
      ).map((r) => r.permission_code);
    }

    if (isReadOnly && permissionCodes.some((p) => !isQaReadOnlyPermissionAllowed(p))) {
      res.status(400).json({
        error: 'QA_MUST_REMAIN_READ_ONLY',
        messageAr: 'الأدوار المقيدة بالقراءة فقط لا تقبل سوى صلاحيات المراجعة وضمان الجودة.',
        messageEn: 'Read-only roles can only hold AUDIT_COMPLIANCE_VIEW or QA_* permissions.',
      });
      return;
    }

    if (
      rawBaseRole === RoleCode.SYSTEM_ADMIN &&
      permissionCodes.some((p) => RESTRICTED_SYSTEM_ADMIN_PERMS.has(p))
    ) {
      res.status(400).json({
        error: 'SOD_RESTRICTED_ADMIN_PERMS',
        messageAr: 'فصل السلطات: لا يجوز إسناد صلاحيات الدرجات أو المالية لأدوار مرتبطة بمدير النظام.',
        messageEn: 'Separation of Powers: restricted grading or finance write permissions cannot be assigned to SYSTEM_ADMIN-derived roles.',
      });
      return;
    }

    const rolePermSod = validatePermissionCombinationSoD(permissionCodes);
    if (!rolePermSod.ok) {
      res.status(409).json({
        error: rolePermSod.code,
        messageAr: rolePermSod.messageAr,
        messageEn: rolePermSod.messageEn,
        details: rolePermSod.details,
      });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `INSERT INTO roles (
          code, name_ar, name_en, description_ar, description_en, category, is_system, is_read_only, base_role_code
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
      ).run(
        rawCode,
        nameAr,
        nameEn,
        descriptionAr,
        descriptionEn,
        category,
        isReadOnly ? 1 : 0,
        rawBaseRole
      );

      const insRp = db.prepare(
        'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)'
      );
      for (const permCode of permissionCodes) {
        insRp.run(rawCode, permCode);
      }

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_CUSTOM_ROLE',
        entityType: 'Role',
        entityId: rawCode,
        oldValues: null,
        newValues: {
          code: rawCode,
          nameAr,
          nameEn,
          category,
          isReadOnly,
          baseRoleCode: rawBaseRole,
          permissionCodes,
        },
        decreeRef: 'SYS-ADMIN-ROLE-CREATE',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({
      role: {
        code: rawCode,
        nameAr,
        nameEn,
        descriptionAr,
        descriptionEn,
        category,
        isSystem: false,
        isReadOnly,
        baseRoleCode: rawBaseRole,
        permissionCodes,
        usersCount: 0,
      },
    });
  });

  app.put('/api/v1/grad-studies/admin/roles/:code', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const code = String(req.params.code).trim().toUpperCase();
    const existing = db.prepare('SELECT * FROM roles WHERE code = ?').get(code) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({
        error: 'ROLE_NOT_FOUND',
        messageAr: 'الدور الوظيفي غير موجود.',
        messageEn: 'Role not found.',
      });
      return;
    }

    const isSystem = Number(existing.is_system) === 1;
    const oldPerms = (
      db.prepare('SELECT permission_code FROM role_permissions WHERE role_code = ?').all(code) as {
        permission_code: string;
      }[]
    ).map((p) => p.permission_code);

    const nameAr =
      typeof req.body?.nameAr === 'string' && req.body.nameAr.trim()
        ? req.body.nameAr.trim()
        : String(existing.name_ar);
    const nameEn =
      typeof req.body?.nameEn === 'string' && req.body.nameEn.trim()
        ? req.body.nameEn.trim()
        : String(existing.name_en);
    const descriptionAr =
      typeof req.body?.descriptionAr === 'string'
        ? req.body.descriptionAr.trim()
        : String(existing.description_ar || '');
    const descriptionEn =
      typeof req.body?.descriptionEn === 'string'
        ? req.body.descriptionEn.trim()
        : String(existing.description_en || '');
    const rawCat =
      typeof req.body?.category === 'string' ? req.body.category.trim().toUpperCase() : '';
    const category = ALLOWED_ROLE_CATEGORIES.has(rawCat) ? rawCat : String(existing.category);

    let nextBaseRoleCode: string | null = existing.base_role_code
      ? String(existing.base_role_code)
      : null;
    if (!isSystem && Object.prototype.hasOwnProperty.call(req.body ?? {}, 'baseRoleCode')) {
      const candidate =
        typeof req.body?.baseRoleCode === 'string' && req.body.baseRoleCode.trim()
          ? req.body.baseRoleCode.trim().toUpperCase()
          : null;
      if (candidate) {
        if (candidate === code) {
          res.status(400).json({
            error: 'INVALID_BASE_ROLE',
            messageAr: 'لا يمكن ربط الدور بنفسه كدور مرجعي.',
            messageEn: 'Role cannot reference itself as baseRoleCode.',
          });
          return;
        }
        const existsBase = db.prepare('SELECT code FROM roles WHERE code = ?').get(candidate);
        if (!existsBase) {
          res.status(400).json({
            error: 'INVALID_BASE_ROLE',
            messageAr: 'الدور المرجعي غير موجود.',
            messageEn: 'Referenced baseRoleCode does not exist.',
          });
          return;
        }
      }
      nextBaseRoleCode = candidate;
    }

    const nextIsReadOnly =
      code === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      nextBaseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      (!isSystem && typeof req.body?.isReadOnly === 'boolean'
        ? req.body.isReadOnly
        : Number(existing.is_read_only) === 1);

    const hasPermList = Array.isArray(req.body?.permissionCodes);
    const knownPermCodes = new Set(
      (db.prepare('SELECT code FROM permissions').all() as { code: string }[]).map((p) => p.code)
    );
    const nextPerms = hasPermList
      ? Array.from(
          new Set(
            (req.body.permissionCodes as unknown[])
              .map((p) => String(p).trim().toUpperCase())
              .filter((p) => knownPermCodes.has(p))
          )
        )
      : oldPerms;

    if (code === RoleCode.SYSTEM_ADMIN && !nextPerms.includes('SYSTEM_ADMIN_MANAGE')) {
      res.status(400).json({
        error: 'CANNOT_LOCKOUT_SYSTEM_ADMIN',
        messageAr: 'لا يجوز إزالة صلاحية إدارة النظام عن دور مدير النظام لتفادي قفل الإدارة.',
        messageEn: 'Cannot remove SYSTEM_ADMIN_MANAGE from SYSTEM_ADMIN role.',
      });
      return;
    }

    if (
      (code === RoleCode.SYSTEM_ADMIN || nextBaseRoleCode === RoleCode.SYSTEM_ADMIN) &&
      nextPerms.some((p) => RESTRICTED_SYSTEM_ADMIN_PERMS.has(p))
    ) {
      res.status(400).json({
        error: 'SOD_RESTRICTED_ADMIN_PERMS',
        messageAr: 'فصل السلطات: لا يجوز منح مدير النظام صلاحيات رصد الدرجات أو المالية أو المناقشة.',
        messageEn: 'Separation of Powers: SYSTEM_ADMIN cannot hold academic grading, finance hold, or defense verdict write permissions.',
      });
      return;
    }

    if (nextIsReadOnly && nextPerms.some((p) => !isQaReadOnlyPermissionAllowed(p))) {
      res.status(400).json({
        error: 'QA_MUST_REMAIN_READ_ONLY',
        messageAr: 'الدور مقيد بوضع القراءة فقط ولا يقبل صلاحيات التعديل.',
        messageEn: 'Read-only role can only hold AUDIT_COMPLIANCE_VIEW or QA_* permissions.',
      });
      return;
    }

    const rolePermSod = validatePermissionCombinationSoD(nextPerms);
    if (!rolePermSod.ok) {
      res.status(409).json({
        error: rolePermSod.code,
        messageAr: rolePermSod.messageAr,
        messageEn: rolePermSod.messageEn,
        details: rolePermSod.details,
      });
      return;
    }

    db.transaction(() => {
      db.prepare(
        `UPDATE roles
         SET name_ar = ?, name_en = ?, description_ar = ?, description_en = ?,
             category = ?, is_read_only = ?, base_role_code = ?
         WHERE code = ?`
      ).run(
        nameAr,
        nameEn,
        descriptionAr,
        descriptionEn,
        category,
        nextIsReadOnly ? 1 : 0,
        nextBaseRoleCode,
        code
      );

      if (hasPermList) {
        db.prepare('DELETE FROM role_permissions WHERE role_code = ?').run(code);
        const ins = db.prepare(
          'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)'
        );
        for (const p of nextPerms) {
          ins.run(code, p);
        }
      }

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_ROLE_POLICY',
        entityType: 'Role',
        entityId: code,
        oldValues: {
          nameAr: existing.name_ar,
          nameEn: existing.name_en,
          category: existing.category,
          isReadOnly: Number(existing.is_read_only) === 1,
          baseRoleCode: existing.base_role_code,
          permissionCodes: oldPerms,
        },
        newValues: {
          nameAr,
          nameEn,
          category,
          isReadOnly: nextIsReadOnly,
          baseRoleCode: nextBaseRoleCode,
          permissionCodes: nextPerms,
        },
        decreeRef: 'SYS-ADMIN-ROLE-POLICY',
        ipAddress: req.ip,
      });
    })();

    res.json({
      updated: true,
      role: {
        code,
        nameAr,
        nameEn,
        descriptionAr,
        descriptionEn,
        category,
        isSystem,
        isReadOnly: nextIsReadOnly,
        baseRoleCode: nextBaseRoleCode,
        permissionCodes: nextPerms,
      },
    });
  });

  app.delete('/api/v1/grad-studies/admin/roles/:code', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const code = String(req.params.code).trim().toUpperCase();
    const existing = db
      .prepare('SELECT is_system, name_ar, name_en FROM roles WHERE code = ?')
      .get(code) as { is_system: number; name_ar: string; name_en: string } | undefined;

    if (!existing) {
      res.status(404).json({
        error: 'ROLE_NOT_FOUND',
        messageAr: 'الدور غير موجود.',
        messageEn: 'Role not found.',
      });
      return;
    }

    if (existing.is_system === 1) {
      res.status(400).json({
        error: 'CANNOT_DELETE_SYSTEM_ROLE',
        messageAr: 'لا يمكن حذف الأدوار اللائحية الأساسية للنظام، يمكن فقط تعديل صلاحياتها.',
        messageEn: 'Built-in system roles cannot be deleted; update their permissions instead.',
      });
      return;
    }

    const assignedCount = (
      db.prepare('SELECT COUNT(*) as cnt FROM user_roles WHERE role_code = ?').get(code) as {
        cnt: number;
      }
    ).cnt;
    if (assignedCount > 0) {
      res.status(409).json({
        error: 'ROLE_IN_USE',
        messageAr: `لا يمكن حذف هذا الدور لوجود (${assignedCount}) مستخدمين معينين به حالياً.`,
        messageEn: `Cannot delete role while assigned to ${assignedCount} user account(s).`,
      });
      return;
    }

    db.transaction(() => {
      db.prepare('UPDATE roles SET base_role_code = NULL WHERE base_role_code = ?').run(code);
      db.prepare('DELETE FROM role_permissions WHERE role_code = ?').run(code);
      db.prepare('DELETE FROM roles WHERE code = ?').run(code);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_CUSTOM_ROLE',
        entityType: 'Role',
        entityId: code,
        oldValues: { nameAr: existing.name_ar, nameEn: existing.name_en },
        newValues: null,
        decreeRef: 'SYS-ADMIN-ROLE-DELETE',
        ipAddress: req.ip,
      });
    })();

    res.json({ deleted: true, code });
  });

  app.get('/api/v1/grad-studies/admin/permissions', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.UNIVERSITY_VP_ACADEMIC,
      RoleCode.UNIVERSITY_GRAD_DIRECTOR,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const perms = db
      .prepare('SELECT * FROM permissions ORDER BY is_system DESC, category ASC, code ASC')
      .all() as Record<string, unknown>[];
    const rolePerms = db.prepare('SELECT role_code, permission_code FROM role_permissions').all() as {
      role_code: string;
      permission_code: string;
    }[];
    const overrideCounts = db
      .prepare(
        'SELECT permission_code, COUNT(*) as cnt FROM user_permission_overrides GROUP BY permission_code'
      )
      .all() as { permission_code: string; cnt: number }[];
    const overrideCountMap = new Map(overrideCounts.map((o) => [o.permission_code, o.cnt]));

    res.json({
      permissions: perms.map((p) => ({
        id: String(p.id),
        code: String(p.code),
        nameAr: String(p.name_ar),
        nameEn: String(p.name_en),
        category: String(p.category),
        descriptionAr: String(p.description_ar || ''),
        descriptionEn: String(p.description_en || ''),
        isSystem: Number(p.is_system) === 1,
        defaultRoles: rolePerms
          .filter((rp) => rp.permission_code === String(p.code))
          .map((rp) => rp.role_code),
        overrideUsersCount: overrideCountMap.get(String(p.code)) ?? 0,
        createdAt: String(p.created_at),
      })),
    });
  });

  app.post('/api/v1/grad-studies/admin/permissions', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const rawCode = String(req.body?.code ?? '').trim().toUpperCase().replace(/[\s-]+/g, '_');
    const nameAr = String(req.body?.nameAr ?? '').trim();
    const nameEn = String(req.body?.nameEn ?? '').trim();
    const category = String(req.body?.category ?? 'CUSTOM').trim().toUpperCase();
    const descriptionAr = String(req.body?.descriptionAr ?? '').trim();
    const descriptionEn = String(req.body?.descriptionEn ?? '').trim();
    const knownRoles = new Set(
      (db.prepare('SELECT code FROM roles').all() as { code: string }[]).map((r) => r.code)
    );
    const rawRoles = Array.isArray(req.body?.defaultRoles) ? (req.body.defaultRoles as unknown[]) : [];
    const validRoles = Array.from(
      new Set(
        rawRoles
          .map((r) => String(r).trim().toUpperCase())
          .filter((r) => knownRoles.has(r))
      )
    );

    if (!/^[A-Z][A-Z0-9_]{2,48}$/.test(rawCode)) {
      res.status(400).json({
        error: 'INVALID_PERMISSION_CODE',
        messageAr: 'رمز الصلاحية يجب أن يتكون من أحرف إنجليزية كبيرة وأرقام وشرطة سفلية فقط (3–49 حرفاً).',
        messageEn: 'Permission code must match ^[A-Z][A-Z0-9_]{2,48}$.',
      });
      return;
    }

    if (!nameAr || !nameEn) {
      res.status(400).json({
        error: 'MISSING_FIELDS',
        messageAr: 'يجب إدخال الاسم بالعربية والإنجليزية للصلاحية الجديدة.',
        messageEn: 'Both Arabic and English permission names are required.',
      });
      return;
    }

    const readOnlyRoleCodes = new Set(
      (
        db
          .prepare(
            "SELECT code FROM roles WHERE is_read_only = 1 OR code = 'QUALITY_ASSURANCE_OFFICER' OR base_role_code = 'QUALITY_ASSURANCE_OFFICER'"
          )
          .all() as { code: string }[]
      ).map((r) => r.code)
    );

    if (
      !isQaReadOnlyPermissionAllowed(rawCode) &&
      validRoles.some((rc) => readOnlyRoleCodes.has(rc))
    ) {
      res.status(400).json({
        error: 'QA_MUST_REMAIN_READ_ONLY',
        messageAr: 'مراقب الجودة والاعتماد والأدوار المقيدة بالقراءة مقيدة بوضع القراءة فقط بموجب فصل السلطات.',
        messageEn: 'Quality Assurance Officer and read-only roles must remain strictly read-only.',
      });
      return;
    }

    const sysAdminRoleCodes = new Set(
      (
        db
          .prepare(
            "SELECT code FROM roles WHERE code = 'SYSTEM_ADMIN' OR base_role_code = 'SYSTEM_ADMIN'"
          )
          .all() as { code: string }[]
      ).map((r) => r.code)
    );
    if (
      RESTRICTED_SYSTEM_ADMIN_PERMS.has(rawCode) &&
      validRoles.some((rc) => sysAdminRoleCodes.has(rc))
    ) {
      res.status(400).json({
        error: 'SOD_RESTRICTED_ADMIN_PERMS',
        messageAr: 'فصل السلطات: لا يجوز منح مدير النظام صلاحيات أكاديمية أو مالية أو تشغيلية مقيدة.',
        messageEn:
          'Separation of Powers: restricted operational permissions cannot be assigned to SYSTEM_ADMIN.',
      });
      return;
    }

    for (const rc of validRoles) {
      const existingRolePerms = (
        db
          .prepare('SELECT permission_code FROM role_permissions WHERE role_code = ?')
          .all(rc) as { permission_code: string }[]
      ).map((p) => p.permission_code);
      const roleSod = validatePermissionCombinationSoD([...existingRolePerms, rawCode]);
      if (!roleSod.ok) {
        res.status(409).json({
          error: roleSod.code,
          messageAr: roleSod.messageAr,
          messageEn: roleSod.messageEn,
          details: roleSod.details,
        });
        return;
      }
    }

    const allowedCategories = new Set(['ACADEMIC', 'LIFECYCLE', 'RESEARCH', 'REGISTRAR', 'FINANCE', 'ADMIN', 'CUSTOM']);
    const finalCategory = allowedCategories.has(category) ? category : 'CUSTOM';

    const existing = db.prepare('SELECT id FROM permissions WHERE code = ?').get(rawCode);
    if (existing) {
      res.status(409).json({
        error: 'DUPLICATE_PERMISSION',
        messageAr: `رمز الصلاحية (${rawCode}) موجود مسبقاً.`,
        messageEn: `Permission code ${rawCode} already exists.`,
      });
      return;
    }

    const id = `perm-${crypto.randomUUID().slice(0, 8)}`;
    db.transaction(() => {
      db.prepare(
        `INSERT INTO permissions (id, code, name_ar, name_en, category, description_ar, description_en, is_system, created_by_user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)`
      ).run(id, rawCode, nameAr, nameEn, finalCategory, descriptionAr, descriptionEn, actor.userId);

      const insertRp = db.prepare(
        'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)'
      );
      for (const rc of validRoles) {
        insertRp.run(rc, rawCode);
      }

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_CUSTOM_PERMISSION',
        entityType: 'Permission',
        entityId: rawCode,
        oldValues: null,
        newValues: { code: rawCode, nameAr, nameEn, category: finalCategory, defaultRoles: validRoles },
        decreeRef: 'SYS-ADMIN-PERM-CREATE',
        ipAddress: req.ip,
      });
    })();

    res.status(201).json({
      permission: {
        id,
        code: rawCode,
        nameAr,
        nameEn,
        category: finalCategory,
        descriptionAr,
        descriptionEn,
        isSystem: false,
        defaultRoles: validRoles,
        overrideUsersCount: 0,
      },
    });
  });

  app.put('/api/v1/grad-studies/admin/permissions/:code', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const code = String(req.params.code).trim().toUpperCase();
    const existing = db.prepare('SELECT * FROM permissions WHERE code = ?').get(code) as
      | Record<string, unknown>
      | undefined;
    if (!existing) {
      res.status(404).json({
        error: 'PERMISSION_NOT_FOUND',
        messageAr: 'الصلاحية غير موجودة.',
        messageEn: 'Permission not found.',
      });
      return;
    }

    const oldRoles = (
      db.prepare('SELECT role_code FROM role_permissions WHERE permission_code = ?').all(code) as {
        role_code: string;
      }[]
    ).map((r) => r.role_code);

    const knownRoles = new Set(
      (db.prepare('SELECT code FROM roles').all() as { code: string }[]).map((r) => r.code)
    );
    const hasDefaultRoles = Array.isArray(req.body?.defaultRoles);
    const nextRoles = hasDefaultRoles
      ? Array.from(
          new Set(
            (req.body.defaultRoles as unknown[])
              .map((r) => String(r).trim().toUpperCase())
              .filter((r) => knownRoles.has(r))
          )
        )
      : oldRoles;

    if (code === 'SYSTEM_ADMIN_MANAGE' && !nextRoles.includes(RoleCode.SYSTEM_ADMIN)) {
      res.status(400).json({
        error: 'CANNOT_LOCKOUT_SYSTEM_ADMIN',
        messageAr: 'لا يجوز إزالة صلاحية إدارة النظام عن دور مدير النظام لتفادي قفل الإدارة.',
        messageEn: 'Cannot remove SYSTEM_ADMIN_MANAGE from SYSTEM_ADMIN role.',
      });
      return;
    }

    const readOnlyRoleCodes = new Set(
      (
        db
          .prepare(
            "SELECT code FROM roles WHERE is_read_only = 1 OR code = 'QUALITY_ASSURANCE_OFFICER' OR base_role_code = 'QUALITY_ASSURANCE_OFFICER'"
          )
          .all() as { code: string }[]
      ).map((r) => r.code)
    );

    // Read-only QA guardrail: prevent assigning write-level permissions to read-only roles
    if (
      !isQaReadOnlyPermissionAllowed(code) &&
      nextRoles.some((rc) => readOnlyRoleCodes.has(rc))
    ) {
      res.status(400).json({
        error: 'QA_MUST_REMAIN_READ_ONLY',
        messageAr: 'مراقب الجودة والاعتماد والأدوار المقيدة بالقراءة مقيدة بوضع القراءة فقط بموجب فصل السلطات.',
        messageEn: 'Quality Assurance Officer and read-only roles must remain strictly read-only.',
      });
      return;
    }

    const sysAdminRoleCodes = new Set(
      (
        db
          .prepare(
            "SELECT code FROM roles WHERE code = 'SYSTEM_ADMIN' OR base_role_code = 'SYSTEM_ADMIN'"
          )
          .all() as { code: string }[]
      ).map((r) => r.code)
    );
    if (
      RESTRICTED_SYSTEM_ADMIN_PERMS.has(code) &&
      nextRoles.some((rc) => sysAdminRoleCodes.has(rc))
    ) {
      res.status(400).json({
        error: 'SOD_RESTRICTED_ADMIN_PERMS',
        messageAr: 'فصل السلطات: لا يجوز منح مدير النظام صلاحيات أكاديمية أو مالية أو تشغيلية مقيدة.',
        messageEn: 'Separation of Powers: restricted operational permissions cannot be assigned to SYSTEM_ADMIN.',
      });
      return;
    }

    if (hasDefaultRoles) {
      for (const rc of nextRoles) {
        const existingRolePerms = (
          db
            .prepare('SELECT permission_code FROM role_permissions WHERE role_code = ?')
            .all(rc) as { permission_code: string }[]
        ).map((p) => p.permission_code);
        const roleSod = validatePermissionCombinationSoD([...existingRolePerms, code]);
        if (!roleSod.ok) {
          res.status(409).json({
            error: roleSod.code,
            messageAr: roleSod.messageAr,
            messageEn: roleSod.messageEn,
            details: roleSod.details,
          });
          return;
        }
      }
    }

    const isSystem = Number(existing.is_system) === 1;
    const nameAr =
      !isSystem && typeof req.body?.nameAr === 'string' && req.body.nameAr.trim()
        ? req.body.nameAr.trim()
        : String(existing.name_ar);
    const nameEn =
      !isSystem && typeof req.body?.nameEn === 'string' && req.body.nameEn.trim()
        ? req.body.nameEn.trim()
        : String(existing.name_en);
    const descriptionAr =
      !isSystem && typeof req.body?.descriptionAr === 'string'
        ? req.body.descriptionAr.trim()
        : String(existing.description_ar || '');
    const descriptionEn =
      !isSystem && typeof req.body?.descriptionEn === 'string'
        ? req.body.descriptionEn.trim()
        : String(existing.description_en || '');
    const category =
      !isSystem && typeof req.body?.category === 'string' && req.body.category.trim()
        ? req.body.category.trim().toUpperCase()
        : String(existing.category);

    db.transaction(() => {
      if (!isSystem) {
        db.prepare(
          `UPDATE permissions SET name_ar = ?, name_en = ?, category = ?, description_ar = ?, description_en = ? WHERE code = ?`
        ).run(nameAr, nameEn, category, descriptionAr, descriptionEn, code);
      }

      if (hasDefaultRoles) {
        db.prepare('DELETE FROM role_permissions WHERE permission_code = ?').run(code);
        const ins = db.prepare(
          'INSERT OR IGNORE INTO role_permissions (role_code, permission_code) VALUES (?, ?)'
        );
        for (const rc of nextRoles) {
          ins.run(rc, code);
        }
      }

      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_PERMISSION_POLICY',
        entityType: 'Permission',
        entityId: code,
        oldValues: {
          nameAr: existing.name_ar,
          nameEn: existing.name_en,
          defaultRoles: oldRoles,
        },
        newValues: {
          nameAr,
          nameEn,
          defaultRoles: nextRoles,
        },
        decreeRef: 'SYS-ADMIN-PERM-POLICY',
        ipAddress: req.ip,
      });
    })();

    res.json({ updated: true, code, defaultRoles: nextRoles });
  });

  app.delete('/api/v1/grad-studies/admin/permissions/:code', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const code = String(req.params.code).trim().toUpperCase();
    const existing = db.prepare('SELECT is_system, name_ar, name_en FROM permissions WHERE code = ?').get(code) as
      | { is_system: number; name_ar: string; name_en: string }
      | undefined;

    if (!existing) {
      res.status(404).json({ error: 'PERMISSION_NOT_FOUND' });
      return;
    }

    if (existing.is_system === 1) {
      res.status(400).json({
        error: 'CANNOT_DELETE_SYSTEM_PERMISSION',
        messageAr: 'لا يمكن حذف الصلاحيات اللائحية الأساسية للنظام، يمكن فقط تعديل الأدوار والمستخدمين المخولين بها.',
        messageEn: 'Built-in Decree 501 permissions cannot be deleted; modify role or user grants instead.',
      });
      return;
    }

    db.transaction(() => {
      db.prepare('DELETE FROM permissions WHERE code = ?').run(code);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_CUSTOM_PERMISSION',
        entityType: 'Permission',
        entityId: code,
        oldValues: { nameAr: existing.name_ar, nameEn: existing.name_en },
        newValues: null,
        decreeRef: 'SYS-ADMIN-PERM-DELETE',
        ipAddress: req.ip,
      });
    })();

    res.json({ deleted: true, code });
  });

  app.get('/api/v1/grad-studies/admin/users', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const users = db
      .prepare(
        `SELECT id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, phone_number,
                COALESCE(is_active, 1) as is_active,
                CASE WHEN password_hash IS NOT NULL AND password_hash != '' THEN 1 ELSE 0 END as has_custom_password
         FROM users ORDER BY full_name_en ASC`
      )
      .all() as Record<string, unknown>[];
    const roles = db.prepare('SELECT * FROM user_roles').all() as Record<string, unknown>[];
    const scopes = db.prepare('SELECT * FROM user_scopes').all() as Record<string, unknown>[];
    const overrides = db.prepare('SELECT * FROM user_permission_overrides').all() as Record<string, unknown>[];
    const rolePerms = db.prepare('SELECT role_code, permission_code FROM role_permissions').all() as {
      role_code: string;
      permission_code: string;
    }[];
    const readOnlyRoleCodes = new Set(
      (
        db
          .prepare(
            "SELECT code FROM roles WHERE is_read_only = 1 OR code = 'QUALITY_ASSURANCE_OFFICER' OR base_role_code = 'QUALITY_ASSURANCE_OFFICER'"
          )
          .all() as { code: string }[]
      ).map((r) => r.code)
    );
    const mfaCounts = db
      .prepare('SELECT user_id, COUNT(*) as cnt FROM user_mfa_devices WHERE is_verified = 1 GROUP BY user_id')
      .all() as { user_id: string; cnt: number }[];

    const colleges = db.prepare('SELECT id, name_ar, name_en, code FROM colleges ORDER BY code ASC').all();
    const departments = db.prepare('SELECT id, name_ar, name_en, code FROM departments ORDER BY code ASC').all();
    const courses = db.prepare('SELECT id, code, title_ar as name_ar, title_en as name_en FROM courses ORDER BY code ASC').all();
    const theses = db.prepare('SELECT id, title_ar as name_ar, title_en as name_en FROM theses ORDER BY id ASC').all();

    const mfaMap = new Map(mfaCounts.map((m) => [m.user_id, m.cnt]));
    const nowMs = Date.now();

    res.json({
      scopeTargets: {
        colleges,
        departments,
        courses,
        theses,
      },
      rolePermissions: rolePerms,
      users: users.map((u) => {
        const uid = String(u.id);
        const uRoles = roles
          .filter((r) => String(r.user_id) === uid)
          .map((r) => ({
            id: String(r.id),
            roleCode: String(r.role_code),
            expiresAt: r.expires_at ? String(r.expires_at) : null,
          }));
        const uOverrides = overrides
          .filter((o) => String(o.user_id) === uid)
          .map((o) => ({
            id: String(o.id),
            permissionCode: String(o.permission_code),
            effect: String(o.effect) as 'ALLOW' | 'DENY',
            expiresAt: o.expires_at ? String(o.expires_at) : null,
            notes: o.notes ? String(o.notes) : null,
          }));

        const effSet = new Set<string>();
        for (const r of uRoles) {
          const roleValid = !r.expiresAt || new Date(r.expiresAt).getTime() > nowMs;
          if (!roleValid) continue;
          for (const rp of rolePerms) {
            if (rp.role_code === r.roleCode) effSet.add(rp.permission_code);
          }
        }
        const hasReadOnlyRole = uRoles.some((r) => readOnlyRoleCodes.has(r.roleCode));
        for (const ov of uOverrides) {
          const ovValid = !ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs;
          if (!ovValid) continue;
          if (ov.effect === 'DENY') effSet.delete(ov.permissionCode);
          else if (ov.effect === 'ALLOW' && !hasReadOnlyRole) {
            effSet.add(ov.permissionCode);
          }
        }

        return {
          id: uid,
          email: String(u.email),
          nationalId: String(u.national_id),
          fullNameAr: String(u.full_name_ar),
          fullNameEn: String(u.full_name_en),
          academicRankAr: String(u.academic_rank_ar),
          academicRankEn: String(u.academic_rank_en),
          phoneNumber: u.phone_number ? String(u.phone_number) : '',
          isActive: Number(u.is_active ?? 1) === 1,
          hasCustomPassword: Number(u.has_custom_password ?? 0) === 1,
          mfaVerifiedCount: mfaMap.get(uid) ?? 0,
          roles: uRoles,
          scopes: scopes
            .filter((s) => String(s.user_id) === uid)
            .map((s) => ({
              id: String(s.id),
              scopeLevel: String(s.scope_level),
              targetId: String(s.target_id),
            })),
          permissionOverrides: uOverrides,
          effectivePermissions: Array.from(effSet),
        };
      }),
    });
  });

  app.post('/api/v1/grad-studies/admin/users', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const {
      email,
      nationalId,
      fullNameAr,
      fullNameEn,
      academicRankAr,
      academicRankEn,
      phoneNumber,
      isActive,
      roleCode,
      roleCodes,
      roles: rolesInput,
      expiresAt,
      scopeLevel,
      targetId,
      scopes: scopesInput,
      passcode,
    } = req.body ?? {};

    const knownRoles = new Set(
      (db.prepare('SELECT code FROM roles').all() as { code: string }[]).map((r) => r.code)
    );

    let invalidExpiryDate = false;
    const normalizeRoleExpiry = (rawExp: unknown): string | null => {
      const parsed = parseOptionalIsoDate(rawExp);
      if (!parsed.ok) {
        invalidExpiryDate = true;
        return null;
      }
      return parsed.value;
    };

    const normalizedNewRoles: Array<{ roleCode: string; expiresAt: string | null }> =
      Array.isArray(rolesInput) && rolesInput.length > 0
        ? Array.from(
            new Map(
              (rolesInput as Record<string, unknown>[])
                .map((r) => ({
                  roleCode: String(r?.roleCode ?? '').trim().toUpperCase(),
                  expiresAt: normalizeRoleExpiry(r?.expiresAt),
                }))
                .filter((r) => knownRoles.has(r.roleCode))
                .map((r) => [r.roleCode, r] as const)
            ).values()
          )
        : Array.isArray(roleCodes) && roleCodes.length > 0
          ? Array.from(
              new Set(
                roleCodes
                  .map((r: unknown) => String(r).trim().toUpperCase())
                  .filter((r) => knownRoles.has(r))
              )
            ).map((rc) => ({ roleCode: rc, expiresAt: normalizeRoleExpiry(expiresAt) }))
          : roleCode && knownRoles.has(String(roleCode).trim().toUpperCase())
            ? [
                {
                  roleCode: String(roleCode).trim().toUpperCase(),
                  expiresAt: normalizeRoleExpiry(expiresAt),
                },
              ]
            : [];

    if (invalidExpiryDate) {
      res.status(400).json({
        error: 'INVALID_EXPIRY_DATE',
        messageAr: 'تاريخ انتهاء صلاحية الدور غير صالح (يتطلب تاريخ ISO صحيح).',
        messageEn: 'Invalid role expiresAt date format.',
      });
      return;
    }

    if (!email || !nationalId || !fullNameAr || !fullNameEn || normalizedNewRoles.length === 0) {
      res.status(400).json({ error: 'MISSING_FIELDS' });
      return;
    }
    const cleanEmail = String(email).trim().toLowerCase();
    if (!VALID_EMAIL_RE.test(cleanEmail)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'صيغة البريد الإلكتروني غير صحيحة.',
        messageEn: 'Invalid email address format.',
      });
      return;
    }

    const userRoleSod = validateRoleCombinationSoD(
      db,
      normalizedNewRoles.map((r) => r.roleCode)
    );
    if (!userRoleSod.ok) {
      res.status(409).json({
        error: userRoleSod.code,
        messageAr: userRoleSod.messageAr,
        messageEn: userRoleSod.messageEn,
        details: userRoleSod.details,
      });
      return;
    }

    const resolvedScopes: Array<{ scopeLevel: ScopeLevel; targetId: string }> =
      Array.isArray(scopesInput) && scopesInput.length > 0
        ? scopesInput
            .map((s: Record<string, unknown>) => ({
              scopeLevel: String(s?.scopeLevel ?? '') as ScopeLevel,
              targetId: String(s?.targetId ?? '').trim(),
            }))
            .filter(
              (s) => Object.values(ScopeLevel).includes(s.scopeLevel) && s.targetId.length > 0
            )
        : [
            {
              scopeLevel: Object.values(ScopeLevel).includes(String(scopeLevel) as ScopeLevel)
                ? (String(scopeLevel) as ScopeLevel)
                : ScopeLevel.UNIVERSITY,
              targetId: String(targetId || 'univ-alrifaq'),
            },
          ];

    const rawUserPass = typeof passcode === 'string' ? passcode.trim() : '';
    if (rawUserPass && rawUserPass.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب أن لا يقل رمز دخول المستخدم عن 6 أحرف.',
        messageEn: 'User passcode must be at least 6 characters.',
      });
      return;
    }
    if (rawUserPass && rawUserPass.length > 128) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'كلمة المرور طويلة جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Password exceeds maximum length of 128 characters.',
      });
      return;
    }
    const userPwHash = rawUserPass ? hashPasscode(rawUserPass) : null;
    const activeFlag = isActive === false ? 0 : 1;
    const trimmedPhone = typeof phoneNumber === 'string' ? phoneNumber.trim() : '';

    const userId = `usr-${crypto.randomUUID().slice(0, 8)}`;
    try {
      db.transaction(() => {
        db.prepare(
          `INSERT INTO users (id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, password_hash, phone_number, is_active)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          userId,
          cleanEmail,
          String(nationalId).trim(),
          String(fullNameAr),
          String(fullNameEn),
          String(academicRankAr || 'عضو هيئة تدريس'),
          String(academicRankEn || 'Faculty Member'),
          userPwHash,
          trimmedPhone || null,
          activeFlag
        );

        const insRole = db.prepare(
          'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
        );
        for (const r of normalizedNewRoles) {
          insRole.run(`role-${crypto.randomUUID().slice(0, 8)}`, userId, r.roleCode, r.expiresAt);
        }

        const insScope = db.prepare(
          'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
        );
        for (const sc of resolvedScopes) {
          insScope.run(
            `scope-${crypto.randomUUID().slice(0, 8)}`,
            userId,
            sc.scopeLevel,
            sc.targetId
          );
        }

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'ADMIN_CREATE_USER',
          entityType: 'User',
          entityId: userId,
          newValues: {
            email,
            isActive: activeFlag === 1,
            roles: normalizedNewRoles,
            scopes: resolvedScopes,
          },
          decreeRef: 'SYS-ADMIN-USER-CRUD',
          ipAddress: req.ip,
        });
      })();

      res.status(201).json({ id: userId });
    } catch {
      res.status(409).json({
        error: 'DUPLICATE_USER',
        messageAr: 'البريد الإلكتروني أو الرقم الوطني مسجل مسبقاً.',
        messageEn: 'Email or National ID already exists.',
      });
    }
  });

  app.put('/api/v1/grad-studies/admin/users/:userId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PUT',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    const userId = req.params.userId;
    const existingUser = db
      .prepare(
        'SELECT id, email, national_id, full_name_ar, full_name_en, academic_rank_ar, academic_rank_en, phone_number, COALESCE(is_active, 1) as is_active FROM users WHERE id = ?'
      )
      .get(userId) as Record<string, unknown> | undefined;
    if (!existingUser) {
      res.status(404).json({ error: 'USER_NOT_FOUND' });
      return;
    }

    const {
      email,
      nationalId,
      phoneNumber,
      isActive,
      fullNameAr,
      fullNameEn,
      academicRankAr,
      academicRankEn,
      roleCode,
      expiresAt,
      roles: rolesInput,
      scopeLevel,
      targetId,
      scopes: scopesInput,
      overrides: overridesInput,
      passcode: newUserPasscode,
    } = req.body ?? {};

    if (userId === actor.userId && isActive === false) {
      res.status(400).json({
        error: 'CANNOT_SUSPEND_SELF',
        messageAr: 'لا يمكنك تعليق حسابك النشط أثناء تسجيل الدخول.',
        messageEn: 'Cannot suspend the currently active administrator account.',
      });
      return;
    }

    const trimmedNewPass = typeof newUserPasscode === 'string' ? newUserPasscode.trim() : '';
    if (trimmedNewPass && trimmedNewPass.length < 6) {
      res.status(400).json({
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب أن لا يقل رمز دخول المستخدم عن 6 أحرف.',
        messageEn: 'User passcode must be at least 6 characters.',
      });
      return;
    }
    if (trimmedNewPass && trimmedNewPass.length > 128) {
      res.status(400).json({
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'كلمة المرور طويلة جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Password exceeds maximum length of 128 characters.',
      });
      return;
    }

    const knownRoles = new Set(
      (db.prepare('SELECT code FROM roles').all() as { code: string }[]).map((r) => r.code)
    );

    let invalidExpiryDate = false;
    const parsePutExpiry = (rawExp: unknown): string | null => {
      const parsed = parseOptionalIsoDate(rawExp);
      if (!parsed.ok) {
        invalidExpiryDate = true;
        return null;
      }
      return parsed.value;
    };

    const normalizedRoles: Array<{ roleCode: string; expiresAt: string | null }> = Array.isArray(
      rolesInput
    )
      ? Array.from(
          new Map(
            rolesInput
              .map((r: Record<string, unknown>) => ({
                roleCode: String(r?.roleCode ?? '').trim().toUpperCase(),
                expiresAt: parsePutExpiry(r?.expiresAt),
              }))
              .filter((r) => knownRoles.has(r.roleCode))
              .map((r) => [r.roleCode, r] as const)
          ).values()
        )
      : roleCode && knownRoles.has(String(roleCode).trim().toUpperCase())
        ? [
            {
              roleCode: String(roleCode).trim().toUpperCase(),
              expiresAt: parsePutExpiry(expiresAt),
            },
          ]
        : [];

    const normalizedScopes: Array<{ scopeLevel: ScopeLevel; targetId: string }> = Array.isArray(
      scopesInput
    )
      ? scopesInput
          .map((s: Record<string, unknown>) => ({
            scopeLevel: String(s?.scopeLevel ?? '') as ScopeLevel,
            targetId: String(s?.targetId ?? '').trim(),
          }))
          .filter((s) => Object.values(ScopeLevel).includes(s.scopeLevel) && s.targetId.length > 0)
      : scopeLevel && targetId && Object.values(ScopeLevel).includes(String(scopeLevel) as ScopeLevel)
        ? [{ scopeLevel: String(scopeLevel) as ScopeLevel, targetId: String(targetId).trim() }]
        : [];

    const hasOverrides = Array.isArray(overridesInput);
    const knownPermCodes = new Set(
      (db.prepare('SELECT code FROM permissions').all() as { code: string }[]).map((p) => p.code)
    );
    const normalizedOverridesMap = new Map<
      string,
      {
        permissionCode: string;
        effect: 'ALLOW' | 'DENY';
        expiresAt: string | null;
        notes: string | null;
      }
    >();
    if (hasOverrides) {
      for (const o of overridesInput as Record<string, unknown>[]) {
        const permissionCode = String(o?.permissionCode ?? '').trim().toUpperCase();
        if (!knownPermCodes.has(permissionCode)) continue;
        const effect: 'ALLOW' | 'DENY' =
          String(o?.effect ?? '').toUpperCase() === 'DENY' ? 'DENY' : 'ALLOW';
        const parsedOvExpiry = parsePutExpiry(o?.expiresAt);
        const existingOv = normalizedOverridesMap.get(permissionCode);
        if (!existingOv || effect === 'DENY') {
          normalizedOverridesMap.set(permissionCode, {
            permissionCode,
            effect,
            expiresAt: parsedOvExpiry,
            notes: o?.notes ? String(o.notes).trim() : null,
          });
        }
      }
    }
    const normalizedOverrides = Array.from(normalizedOverridesMap.values());

    if (invalidExpiryDate) {
      res.status(400).json({
        error: 'INVALID_EXPIRY_DATE',
        messageAr: 'صيغة تاريخ انتهاء الصلاحية غير صالحة.',
        messageEn: 'Invalid expiresAt date format.',
      });
      return;
    }

    if (
      userId === actor.userId &&
      (normalizedRoles.length > 0 || normalizedScopes.length > 0 || hasOverrides)
    ) {
      res.status(403).json({
        error: 'SELF_PRIVILEGE_MODIFICATION_BLOCKED',
        messageAr: 'فصل السلطات: لا يجوز للمسؤول تعديل أدواره أو نطاقه أو استثناءات صلاحياته بنفسه.',
        messageEn:
          'Separation of Powers: Administrators cannot modify their own roles, scopes, or permission overrides.',
      });
      return;
    }

    const targetRoles =
      normalizedRoles.length > 0
        ? normalizedRoles.map((r) => r.roleCode)
        : (
            db.prepare('SELECT role_code FROM user_roles WHERE user_id = ?').all(userId) as {
              role_code: string;
            }[]
          ).map((r) => r.role_code);

    const userRoleSod = validateRoleCombinationSoD(db, targetRoles);
    if (!userRoleSod.ok) {
      res.status(409).json({
        error: userRoleSod.code,
        messageAr: userRoleSod.messageAr,
        messageEn: userRoleSod.messageEn,
        details: userRoleSod.details,
      });
      return;
    }

    const existingUserRoles = (
      db.prepare('SELECT role_code FROM user_roles WHERE user_id = ?').all(userId) as {
        role_code: string;
      }[]
    ).map((r) => r.role_code);
    const wasSystemAdmin = existingUserRoles.includes(RoleCode.SYSTEM_ADMIN);
    const willBeActive = typeof isActive === 'boolean' ? isActive : Number(existingUser.is_active) === 1;
    const willKeepSystemAdmin = targetRoles.includes(RoleCode.SYSTEM_ADMIN);

    if (wasSystemAdmin && (!willBeActive || !willKeepSystemAdmin)) {
      const otherActiveSysAdmins = (
        db
          .prepare(
            `SELECT COUNT(DISTINCT u.id) as cnt
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id
             WHERE ur.role_code = 'SYSTEM_ADMIN'
               AND COALESCE(u.is_active, 1) = 1
               AND u.id != ?
               AND (ur.expires_at IS NULL OR datetime(ur.expires_at) > datetime('now'))`
          )
          .get(userId) as { cnt: number }
      ).cnt;

      if (otherActiveSysAdmins === 0) {
        res.status(409).json({
          error: 'LAST_SYSTEM_ADMIN_PROTECTED',
          messageAr: 'لا يمكن تعليق أو سحب صلاحية مدير النظام عن آخر حساب إدارة نظام نشط لتفادي قفل النظام.',
          messageEn: 'Cannot suspend or remove SYSTEM_ADMIN from the last remaining active System Administrator account.',
        });
        return;
      }
    }

    const overridesForCompatibility = hasOverrides
      ? normalizedOverrides
      : (
          db
            .prepare(
              'SELECT permission_code, effect FROM user_permission_overrides WHERE user_id = ?'
            )
            .all(userId) as { permission_code: string; effect: 'ALLOW' | 'DENY' }[]
        ).map((ov) => ({ permissionCode: ov.permission_code, effect: ov.effect }));

    const ovCompatibility = validateUserOverrideCompatibility(
      db,
      targetRoles,
      overridesForCompatibility
    );
    if (!ovCompatibility.ok) {
      res.status(409).json({
        error: ovCompatibility.code,
        messageAr: ovCompatibility.messageAr,
        messageEn: ovCompatibility.messageEn,
        details: ovCompatibility.details,
      });
      return;
    }

    const nextEmail =
      typeof email === 'string' && email.trim()
        ? email.trim().toLowerCase()
        : String(existingUser.email);
    if (!VALID_EMAIL_RE.test(nextEmail)) {
      res.status(400).json({
        error: 'INVALID_EMAIL',
        messageAr: 'صيغة البريد الإلكتروني غير صحيحة.',
        messageEn: 'Invalid email address format.',
      });
      return;
    }
    const nextNationalId =
      typeof nationalId === 'string' && nationalId.trim()
        ? nationalId.trim()
        : String(existingUser.national_id);
    const nextPhone =
      typeof phoneNumber === 'string'
        ? phoneNumber.trim() || null
        : existingUser.phone_number
          ? String(existingUser.phone_number)
          : null;
    const prevIsActive = Number(existingUser.is_active) === 1;
    const nextIsActive = typeof isActive === 'boolean' ? isActive : prevIsActive;
    const nextFullNameAr =
      typeof fullNameAr === 'string' && fullNameAr.trim()
        ? fullNameAr.trim()
        : String(existingUser.full_name_ar);
    const nextFullNameEn =
      typeof fullNameEn === 'string' && fullNameEn.trim()
        ? fullNameEn.trim()
        : String(existingUser.full_name_en);
    const nextRankAr =
      typeof academicRankAr === 'string'
        ? academicRankAr.trim()
        : String(existingUser.academic_rank_ar || '');
    const nextRankEn =
      typeof academicRankEn === 'string'
        ? academicRankEn.trim()
        : String(existingUser.academic_rank_en || '');

    const oldRoles = db.prepare('SELECT role_code, expires_at FROM user_roles WHERE user_id = ?').all(userId);
    const oldScopes = db.prepare('SELECT scope_level, target_id FROM user_scopes WHERE user_id = ?').all(userId);
    const oldOverrides = db
      .prepare('SELECT permission_code, effect, expires_at FROM user_permission_overrides WHERE user_id = ?')
      .all(userId);

    try {
      db.transaction(() => {
        db.prepare(
          `UPDATE users
           SET email = ?, national_id = ?, phone_number = ?, is_active = ?,
               full_name_ar = ?, full_name_en = ?, academic_rank_ar = ?, academic_rank_en = ?
           WHERE id = ?`
        ).run(
          nextEmail,
          nextNationalId,
          nextPhone,
          nextIsActive ? 1 : 0,
          nextFullNameAr,
          nextFullNameEn,
          nextRankAr,
          nextRankEn,
          userId
        );

        if (trimmedNewPass) {
          db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
            hashPasscode(trimmedNewPass),
            userId
          );
        }

        if (normalizedRoles.length > 0) {
          db.prepare('DELETE FROM user_roles WHERE user_id = ?').run(userId);
          const insRole = db.prepare(
            'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
          );
          for (const r of normalizedRoles) {
            insRole.run(`role-${crypto.randomUUID().slice(0, 8)}`, userId, r.roleCode, r.expiresAt);
          }
        }

        if (normalizedScopes.length > 0) {
          db.prepare('DELETE FROM user_scopes WHERE user_id = ?').run(userId);
          const insScope = db.prepare(
            'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
          );
          for (const s of normalizedScopes) {
            insScope.run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, s.scopeLevel, s.targetId);
          }
        }

        if (hasOverrides) {
          db.prepare('DELETE FROM user_permission_overrides WHERE user_id = ?').run(userId);
          const insOv = db.prepare(
            `INSERT INTO user_permission_overrides (id, user_id, permission_code, effect, granted_by_user_id, expires_at, notes)
             VALUES (?, ?, ?, ?, ?, ?, ?)`
          );
          for (const o of normalizedOverrides) {
            insOv.run(
              `uov-${crypto.randomUUID().slice(0, 8)}`,
              userId,
              o.permissionCode,
              o.effect,
              actor.userId,
              o.expiresAt,
              o.notes
            );
          }
        }

        if (
          trimmedNewPass ||
          !nextIsActive ||
          normalizedRoles.length > 0 ||
          normalizedScopes.length > 0 ||
          hasOverrides
        ) {
          bumpUserTokenVersion(db, userId);
        }

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action:
            prevIsActive !== nextIsActive
              ? nextIsActive
                ? 'ADMIN_REACTIVATE_USER'
                : 'ADMIN_SUSPEND_USER'
              : 'ADMIN_UPDATE_USER_PERMISSIONS',
          entityType: 'User',
          entityId: userId,
          oldValues: {
            email: existingUser.email,
            nationalId: existingUser.national_id,
            phoneNumber: existingUser.phone_number,
            isActive: prevIsActive,
            roles: oldRoles,
            scopes: oldScopes,
            overrides: oldOverrides,
          },
          newValues: {
            email: nextEmail,
            nationalId: nextNationalId,
            phoneNumber: nextPhone,
            isActive: nextIsActive,
            roles: normalizedRoles.length > 0 ? normalizedRoles : undefined,
            scopes: normalizedScopes.length > 0 ? normalizedScopes : undefined,
            overrides: hasOverrides ? normalizedOverrides : undefined,
            passwordReset: trimmedNewPass ? true : undefined,
          },
          decreeRef: 'SYS-ADMIN-USER-PERMISSIONS',
          ipAddress: req.ip,
        });
      })();

      const updatedActor = nextIsActive ? loadActorForUser(db, userId) : null;
      res.json({ updated: true, userId, isActive: nextIsActive, actor: updatedActor });
    } catch {
      res.status(409).json({
        error: 'DUPLICATE_USER',
        messageAr: 'البريد الإلكتروني أو الرقم الوطني مسجل لمستخدم آخر.',
        messageEn: 'Email or National ID already belongs to another user.',
      });
    }
  });

  app.post(
    '/api/v1/grad-studies/admin/users/:userId/reset-password',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const result = resetUserPasswordByAdmin(db, {
        actor,
        targetUserId: req.params.userId,
        mode: req.body?.mode,
        newPassword: req.body?.newPassword,
        passcode: req.body?.passcode,
        requirePrivilegedMfa: getAcademicParameters(db).requirePrivilegedMfa,
        portalPasscodeConfigured: getConfiguredPasscodeHash().mode !== 'unclaimed',
        ipAddress: req.ip,
      });
      if (!result.ok) {
        res.status(result.status).json(result);
        return;
      }
      res.json({
        reset: result.reset,
        userId: result.userId,
        mode: result.mode,
        hasCustomPassword: result.hasCustomPassword,
        messageAr: result.messageAr,
        messageEn: result.messageEn,
      });
    }
  );

  app.post(
    '/api/v1/grad-studies/admin/users/:userId/reset-mfa',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const userId = req.params.userId;
      const existingUser = db
        .prepare('SELECT id, email FROM users WHERE id = ?')
        .get(userId) as { id: string; email: string } | undefined;
      if (!existingUser) {
        res.status(404).json({ error: 'USER_NOT_FOUND' });
        return;
      }

      const prevCount = (
        db
          .prepare('SELECT COUNT(*) as cnt FROM user_mfa_devices WHERE user_id = ?')
          .get(userId) as { cnt: number }
      ).cnt;

      db.transaction(() => {
        db.prepare('DELETE FROM mfa_challenges WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM mfa_backup_codes WHERE user_id = ?').run(userId);
        db.prepare('DELETE FROM user_mfa_devices WHERE user_id = ?').run(userId);
        bumpUserTokenVersion(db, userId);
        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'ADMIN_RESET_USER_MFA',
          entityType: 'MfaDevice',
          entityId: userId,
          oldValues: { verifiedDevicesCount: prevCount, email: existingUser.email },
          newValues: { verifiedDevicesCount: 0 },
          decreeRef: 'SYS-ADMIN-MFA-RESET',
          ipAddress: req.ip,
        });
      })();

      res.json({ reset: true, userId, clearedDevicesCount: prevCount });
    }
  );

  app.delete('/api/v1/grad-studies/admin/users/:userId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }

    if (req.params.userId === actor.userId) {
      res.status(400).json({
        error: 'CANNOT_DELETE_SELF',
        messageAr: 'لا يمكنك حذف حسابك النشط.',
        messageEn: 'Cannot delete the currently active administrator account.',
      });
      return;
    }

    const targetIsSysAdmin = Boolean(
      db
        .prepare("SELECT 1 FROM user_roles WHERE user_id = ? AND role_code = 'SYSTEM_ADMIN'")
        .get(req.params.userId)
    );
    if (targetIsSysAdmin) {
      const otherActiveSysAdmins = (
        db
          .prepare(
            `SELECT COUNT(DISTINCT u.id) as cnt
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id
             WHERE ur.role_code = 'SYSTEM_ADMIN'
               AND COALESCE(u.is_active, 1) = 1
               AND u.id != ?
               AND (ur.expires_at IS NULL OR datetime(ur.expires_at) > datetime('now'))`
          )
          .get(req.params.userId) as { cnt: number }
      ).cnt;
      if (otherActiveSysAdmins === 0) {
        res.status(409).json({
          error: 'LAST_SYSTEM_ADMIN_PROTECTED',
          messageAr: 'لا يمكن حذف آخر حساب مدير نظام نشط في المنظومة.',
          messageEn: 'Cannot delete the last remaining active System Administrator account.',
        });
        return;
      }
    }

    try {
      db.prepare('DELETE FROM users WHERE id = ?').run(req.params.userId);
      writeAuditLog(db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'ADMIN_DELETE_USER',
        entityType: 'User',
        entityId: req.params.userId,
        decreeRef: 'SYS-ADMIN-USER-CRUD',
        ipAddress: req.ip,
      });
      res.json({ deleted: true });
    } catch {
      res.status(409).json({
        error: 'USER_REFERENCED',
        messageAr: 'لا يمكن حذف مستخدم مرتبط بسجلات أكاديمية أو سجلات تدقيق.',
        messageEn: 'Cannot delete user referenced by academic records or immutable audit logs.',
      });
    }
  });

  app.get('/api/v1/grad-studies/admin/health', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', [
      RoleCode.SYSTEM_ADMIN,
      RoleCode.QUALITY_ASSURANCE_OFFICER,
    ]);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const mem = process.memoryUsage();
    const dbFile = getResolvedDbFilePath();
    const dbSizeBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
    const avgLatencyMs =
      runtimeMetrics.recentLatenciesMs.length > 0
        ? Number(
            (
              runtimeMetrics.recentLatenciesMs.reduce((a, b) => a + b, 0) /
              runtimeMetrics.recentLatenciesMs.length
            ).toFixed(2)
          )
        : 0;

    res.json({
      status: 'HEALTHY',
      startedAt: runtimeMetrics.startedAt,
      uptimeSeconds: Math.floor(process.uptime()),
      nodeVersion: process.version,
      platform: `${os.platform()} ${os.arch()}`,
      memory: {
        rssMb: Number((mem.rss / 1024 / 1024).toFixed(1)),
        heapUsedMb: Number((mem.heapUsed / 1024 / 1024).toFixed(1)),
        heapTotalMb: Number((mem.heapTotal / 1024 / 1024).toFixed(1)),
      },
      api: {
        totalRequests: runtimeMetrics.totalApiRequests,
        serverErrors: runtimeMetrics.apiErrors,
        avgLatencyMs,
      },
      smtp: notificationService.getPublicSmtpProfile(),
      database: {
        engine: 'SQLite WAL',
        sizeKb: Number((dbSizeBytes / 1024).toFixed(1)),
        counts: {
          users: (db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number }).c,
          students: (db.prepare('SELECT COUNT(*) as c FROM students').get() as { c: number }).c,
          grades: (db.prepare('SELECT COUNT(*) as c FROM grades').get() as { c: number }).c,
          auditLogs: (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c,
          mfaDevices: (
            db
              .prepare('SELECT COUNT(*) as c FROM user_mfa_devices WHERE is_verified = 1')
              .get() as { c: number }
          ).c,
        },
      },
    });
  });

  app.get(
    '/api/v1/grad-studies/admin/production-readiness',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', [
          RoleCode.SYSTEM_ADMIN,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
        ]);
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }

        const dbFile = getResolvedDbFilePath();
        const dbSizeBytes = fs.existsSync(dbFile) ? fs.statSync(dbFile).size : 0;
        const dbSizeKb = Number((dbSizeBytes / 1024).toFixed(1));
        const nodeEnv = process.env.NODE_ENV || 'development';
        const distIndexExists = fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'));
        const jwtPersistent = Boolean(
          process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
        );
        const qrPersistent = Boolean(
          process.env.QR_SIGNING_SECRET && process.env.QR_SIGNING_SECRET.trim().length >= 16
        );
        const rawAppUrl = process.env.APP_URL?.trim() || '';
        const appUrlSet = Boolean(rawAppUrl && !rawAppUrl.includes('MY_APP_URL'));
        let appUrlHttps = false;
        if (appUrlSet) {
          try {
            appUrlHttps = new URL(rawAppUrl).protocol === 'https:';
          } catch {
            appUrlHttps = false;
          }
        }

        const authState = getConfiguredPasscodeHash();
        const demoPolicy = getPublicDemoDirectoryPolicy();
        const userStats = db
          .prepare(
            `SELECT COUNT(*) as total,
                    SUM(CASE WHEN password_hash IS NOT NULL AND TRIM(password_hash) <> '' THEN 1 ELSE 0 END) as with_hash
             FROM users
             WHERE COALESCE(is_active, 1) = 1`
          )
          .get() as { total: number; with_hash: number | null };
        const totalActiveUsers = Number(userStats?.total ?? 0);
        const usersWithHash = Number(userStats?.with_hash ?? 0);

        const privMfaRow = db
          .prepare(
            `SELECT COUNT(DISTINCT md.user_id) as c
             FROM user_mfa_devices md
             JOIN user_roles ur ON ur.user_id = md.user_id
             WHERE md.is_verified = 1
               AND ur.role_code IN ('SYSTEM_ADMIN', 'UNIVERSITY_VP_ACADEMIC', 'UNIVERSITY_GRAD_DIRECTOR', 'FINANCE_OFFICER', 'GRAD_REGISTRAR')`
          )
          .get() as { c: number };
        const privilegedMfaUsers = Number(privMfaRow?.c ?? 0);
        const acadParams = getAcademicParameters(db);

        let quickCheckOk = false;
        let walMode = '';
        let fkEnabled = false;
        try {
          const qc = db.pragma('quick_check', { simple: true });
          quickCheckOk = qc === 'ok';
          walMode = String(db.pragma('journal_mode', { simple: true }) ?? '').toLowerCase();
          fkEnabled = Number(db.pragma('foreign_keys', { simple: true }) ?? 0) === 1;
        } catch {
          quickCheckOk = false;
        }

        const pendingOutboxRow = db
          .prepare("SELECT COUNT(*) as c FROM notification_outbox WHERE status IN ('PENDING', 'FAILED')")
          .get() as { c: number };
        const pendingOutboxCount = Number(pendingOutboxRow?.c ?? 0);

        const checks = [
          {
            id: 'node_env',
            category: 'INFRASTRUCTURE' as const,
            labelAr: 'وضع التشغيل الإنتاجي (NODE_ENV=production)',
            labelEn: 'Production Runtime Mode (NODE_ENV)',
            detailAr:
              nodeEnv === 'production'
                ? 'الخادم يعمل بوضع الإنتاج ويقدّم الواجهة المبنية من dist/ مع ترويسات الأمان.'
                : `الوضع الحالي: ${nodeEnv}. عند النشر الفعلي استخدم npm run build ثم npm start.`,
            detailEn:
              nodeEnv === 'production'
                ? 'Server is running in production mode serving built assets with strict transport headers.'
                : `Current mode is "${nodeEnv}". For live deployment run "npm run build" then "npm start".`,
            status: nodeEnv === 'production' ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'dist_build',
            category: 'INFRASTRUCTURE' as const,
            labelAr: 'حزمة الواجهة الأمامية المبنية (dist/index.html)',
            labelEn: 'Compiled Frontend Bundle (dist/index.html)',
            detailAr: distIndexExists
              ? 'ملفات الإنتاج المبنية جاهزة للتقديم السريع عبر Express.'
              : 'لم يتم إنشاء مجلد dist/ بعد — نفّذ npm run build قبل تشغيل الإنتاج.',
            detailEn: distIndexExists
              ? 'Compiled static production bundle is present and ready to serve.'
              : 'Production bundle not found yet — run "npm run build" before switching to production mode.',
            status: distIndexExists ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'jwt_secret',
            category: 'SECRETS' as const,
            labelAr: 'مفتاح توقيع الجلسات الدائم (JWT_SECRET)',
            labelEn: 'Persistent Session Signing Key (JWT_SECRET)',
            detailAr: jwtPersistent
              ? 'تم ضبط JWT_SECRET في متغيرات البيئة بطول آمن — الجلسات تبقى صالحة بعد إعادة التشغيل.'
              : 'غير مضبوط في البيئة؛ يتم استخدام مفتاح مؤقت بالذاكرة (تنتهي الجلسات عند إعادة التشغيل).',
            detailEn: jwtPersistent
              ? 'JWT_SECRET is configured in server environment with >= 16 characters.'
              : 'Not configured; using an ephemeral in-memory key (sessions invalidate on server restart).',
            status: jwtPersistent ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'qr_signing_secret',
            category: 'SECRETS' as const,
            labelAr: 'مفتاح التوقيع الرقمي للشهائد ورموز QR (QR_SIGNING_SECRET)',
            labelEn: 'Document & QR HMAC Key (QR_SIGNING_SECRET)',
            detailAr: qrPersistent
              ? 'مضبوط بشكل دائم — تبقى بصمات التحقق للشهائد ورموز QR صالحة عبر التحديثات.'
              : 'غير مضبوط بشكل مستقل — يجب تثبيته في الأسرار قبل إصدار شهائد رسمية دائمة.',
            detailEn: qrPersistent
              ? 'Dedicated persistent HMAC signing key configured for QR & official certificate digests.'
              : 'Unset — configure QR_SIGNING_SECRET in runtime secrets before issuing permanent certificates.',
            status: qrPersistent ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'app_url',
            category: 'SECRETS' as const,
            labelAr: 'الرابط الرسمي للجامعة (APP_URL HTTPS)',
            labelEn: 'Canonical Public HTTPS URL (APP_URL)',
            detailAr: appUrlSet
              ? appUrlHttps
                ? `الرابط مضبوط ببروتوكول HTTPS (${rawAppUrl}).`
                : `الرابط مضبوط (${rawAppUrl}) ولكن يوصى باستخدام HTTPS في الإنتاج.`
              : 'متغير APP_URL غير مضبوط — يوصى بتحديد النطاق الجامعي الرسمي لروابط QR.',
            detailEn: appUrlSet
              ? appUrlHttps
                ? `Canonical HTTPS URL configured (${rawAppUrl}).`
                : `APP_URL is set (${rawAppUrl}); HTTPS is strongly recommended for live production.`
              : 'APP_URL is unset — set your university domain so QR verification URLs remain canonical.',
            status: appUrlSet && appUrlHttps ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'portal_passcode',
            category: 'IDENTITY' as const,
            labelAr: 'تهيئة رمز البوابة الأساسي (Passcode)',
            labelEn: 'Portal Passcode Initialization',
            detailAr:
              authState.mode === 'unclaimed'
                ? 'لم تتم تهيئة رمز الدخول بعد.'
                : authState.mode === 'env'
                  ? 'مؤمّن عبر متغير البيئة SIS_PORTAL_PASSCODE.'
                  : 'مفعّل ومشفّر عبر scrypt في قاعدة البيانات.',
            detailEn:
              authState.mode === 'unclaimed'
                ? 'Portal passcode has not been initialized yet.'
                : authState.mode === 'env'
                  ? 'Enforced via server environment variable SIS_PORTAL_PASSCODE.'
                  : 'Initialized and hashed with scrypt in server storage.',
            status: authState.mode === 'unclaimed' ? ('FAIL' as const) : ('PASS' as const),
            requiredForGoLive: true,
          },
          {
            id: 'demo_directory_hidden',
            category: 'IDENTITY' as const,
            labelAr: 'إخفاء دليل الحسابات التجريبية عن شاشة الدخول',
            labelEn: 'Hide Demo Account Directory on Login Screen',
            detailAr: demoPolicy.hidden
              ? 'مفعّل — شاشة الدخول تعرض حقول البريد والرمز فقط دون كشف قائمة الموظفين للعموم.'
              : 'قائمة الحسابات الإرشادية ما زالت ظاهرة للعموم — قم بإخفائها قبل الإطلاق الرسمي.',
            detailEn: demoPolicy.hidden
              ? 'Enabled — public login renders email/passcode inputs only without staff directory listing.'
              : 'Quick-pick role directory is still visible on login — disable before university-wide launch.',
            status: demoPolicy.hidden ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'personal_passwords',
            category: 'IDENTITY' as const,
            labelAr: 'كلمات المرور الفردية للحسابات النشطة',
            labelEn: 'Per-User Individual Passwords (scrypt)',
            detailAr: `${usersWithHash} من أصل ${totalActiveUsers} حساب نشط يملك كلمة مرور فردية مشفّرة.`,
            detailEn: `${usersWithHash} of ${totalActiveUsers} active accounts have individual scrypt passwords assigned.`,
            status:
              totalActiveUsers > 0 && usersWithHash === totalActiveUsers
                ? ('PASS' as const)
                : ('WARN' as const),
            requiredForGoLive: false,
          },
          {
            id: 'privileged_mfa',
            category: 'IDENTITY' as const,
            labelAr: 'تفعيل المصادقة الثنائية (MFA) للقيادات والأدوار الحساسة',
            labelEn: 'Privileged Role MFA Policy & Enrollment',
            detailAr: acadParams.requirePrivilegedMfa
              ? `سياسة MFA الإلزامية مفعّلة · عدد القيادات المفعّلة: ${privilegedMfaUsers}.`
              : 'سياسة MFA الإلزامية للعمليات الحساسة معطّلة حالياً في قواعد النظام.',
            detailEn: acadParams.requirePrivilegedMfa
              ? `Privileged MFA policy enabled · ${privilegedMfaUsers} senior/admin accounts have verified MFA.`
              : 'Require Privileged MFA is currently disabled in Rules.',
            status:
              acadParams.requirePrivilegedMfa && privilegedMfaUsers > 0
                ? ('PASS' as const)
                : ('WARN' as const),
            requiredForGoLive: true,
          },
          {
            id: 'smtp_mail',
            category: 'SECRETS' as const,
            labelAr: 'خادم البريد الإلكتروني الرسمي (SMTP)',
            labelEn: 'Official Outgoing Email Gateway (SMTP)',
            detailAr: notificationService.isSmtpConfigured()
              ? 'إعدادات SMTP نشطة لإرسال الإشعارات ورموز استعادة الدخول.'
              : 'غير مضبوط — تعمل الإشعارات داخل البوابة فقط دون إرسال بريد خارجي.',
            detailEn: notificationService.isSmtpConfigured()
              ? 'SMTP configured for automated alerts and passcode recovery codes.'
              : 'Not configured — alerts stay in-app without external email dispatch.',
            status: notificationService.isSmtpConfigured() ? ('PASS' as const) : ('WARN' as const),
            requiredForGoLive: false,
          },
          {
            id: 'sqlite_integrity',
            category: 'DATABASE' as const,
            labelAr: 'سلامة قاعدة البيانات ووضع WAL والقيود المرجعية',
            labelEn: 'SQLite WAL, Foreign Keys & Quick Integrity Check',
            detailAr: quickCheckOk
              ? `فحص السلامة سليم (ok) · الوضع: ${walMode.toUpperCase()} · Foreign Keys: ${fkEnabled ? 'ON' : 'OFF'} · طابور الإرسال: ${pendingOutboxCount}.`
              : 'تعذر إتمام فحص سلامة قاعدة البيانات.',
            detailEn: quickCheckOk
              ? `Integrity ok · Mode: ${walMode.toUpperCase()} · Foreign Keys: ${fkEnabled ? 'ON' : 'OFF'} · Pending outbox: ${pendingOutboxCount}.`
              : 'Database integrity quick check reported an error.',
            status: quickCheckOk && fkEnabled && walMode === 'wal' ? ('PASS' as const) : ('FAIL' as const),
            requiredForGoLive: true,
          },
        ];

        const passedCount = checks.filter((c) => c.status === 'PASS').length;
        const overallReady = checks
          .filter((c) => c.requiredForGoLive)
          .every((c) => c.status === 'PASS');

        res.json({
          checkedAt: new Date().toISOString(),
          nodeEnv,
          overallReady,
          passedCount,
          totalChecks: checks.length,
          hidePublicDemoDirectory: demoPolicy.hidden,
          hidePublicDemoDirectorySource: demoPolicy.source,
          secondaryModulesEnabled: getSecondaryModulesEnabled(),
          dbFileResolved: path.basename(dbFile),
          dbSizeKb,
          checks,
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.put(
    '/api/v1/grad-studies/admin/production-settings',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'PUT',
          [RoleCode.SYSTEM_ADMIN],
          undefined,
          'SYSTEM_ADMIN_MANAGE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }

        const hasHideField = typeof req.body?.hidePublicDemoDirectory === 'boolean';
        const hasSecondaryField = typeof req.body?.secondaryModulesEnabled === 'boolean';
        if (!hasHideField && !hasSecondaryField) {
          res.status(400).json({
            error: 'INVALID_PAYLOAD',
            messageAr: 'يرجى تحديد إعداد واحد صحيح على الأقل للتحديث.',
            messageEn: 'Provide hidePublicDemoDirectory and/or secondaryModulesEnabled as a boolean.',
          });
          return;
        }

        const updatedFields: Record<string, boolean> = {};
        if (hasHideField) {
          const nextHidden = Boolean(req.body.hidePublicDemoDirectory);
          db.prepare(
            `INSERT INTO system_config (key, value, updated_at)
             VALUES ('production_hide_demo_directory', ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
          ).run(nextHidden ? '1' : '0');
          updatedFields.hidePublicDemoDirectory = nextHidden;
        }
        if (hasSecondaryField) {
          const nextEnabled = Boolean(req.body.secondaryModulesEnabled);
          db.prepare(
            `INSERT INTO system_config (key, value, updated_at)
             VALUES ('secondary_modules_enabled', ?, datetime('now'))
             ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
          ).run(nextEnabled ? '1' : '0');
          updatedFields.secondaryModulesEnabled = nextEnabled;
        }

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'UPDATE_PRODUCTION_SETTINGS',
          entityType: 'SystemConfig',
          entityId: Object.keys(updatedFields).join(','),
          newValues: updatedFields,
          ipAddress: req.ip,
        });

        const effective = getPublicDemoDirectoryPolicy();
        res.json({
          hidePublicDemoDirectory: effective.hidden,
          source: effective.source,
          secondaryModulesEnabled: getSecondaryModulesEnabled(),
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/admin/database/backup',
    authGuard,
    async (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }

      const tmpBackupPath = path.join(os.tmpdir(), `alrifaq-sis-backup-${crypto.randomUUID()}.db`);
      try {
        await db.backup(tmpBackupPath);
        const backupBuf = fs.readFileSync(tmpBackupPath);
        const stamp = new Date().toISOString().slice(0, 10);

        writeAuditLog(db, {
          userId: actor.userId,
          roleUsed: actor.activeRole,
          action: 'DOWNLOAD_DATABASE_BACKUP',
          entityType: 'Database',
          entityId: 'alrifaq_sis_501',
          newValues: { sizeBytes: backupBuf.length, exportedAt: new Date().toISOString() },
          ipAddress: req.ip,
        });

        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="alrifaq-sis-backup-${stamp}.db"`
        );
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
        res.send(backupBuf);
      } catch (err) {
        handleServiceError(res, err);
      } finally {
        try {
          if (fs.existsSync(tmpBackupPath)) {
            fs.unlinkSync(tmpBackupPath);
          }
        } catch {
          // ignore temp file cleanup errors
        }
      }
    }
  );

  // ============================================================
  // Legacy SIS Excel Templates & Migration Import (SYSTEM_ADMIN)
  // ============================================================
  app.get('/api/v1/grad-studies/admin/import/datasets', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const datasets = legacyImportService.getDatasetSummaries();
    const recentLogs = db
      .prepare(
        `SELECT a.id, a.entity_id, a.new_values, a.decree_ref, a.created_at,
                u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
         FROM audit_logs a
         JOIN users u ON u.id = a.user_id
         WHERE a.action = 'LEGACY_SIS_EXCEL_IMPORT'
         ORDER BY a.created_at DESC
         LIMIT 15`
      )
      .all() as Record<string, unknown>[];

    res.json({
      datasets,
      history: recentLogs.map((l) => {
        let details: Record<string, unknown> | null = null;
        try {
          details = l.new_values ? (JSON.parse(String(l.new_values)) as Record<string, unknown>) : null;
        } catch {
          details = null;
        }
        return {
          id: String(l.id),
          target: String(l.entity_id),
          decreeRef: l.decree_ref ? String(l.decree_ref) : null,
          actorNameAr: String(l.actor_name_ar),
          actorNameEn: String(l.actor_name_en),
          createdAt: String(l.created_at),
          details,
        };
      }),
    });
  });

  const parseMigrationFieldMapping = (raw: unknown): Record<string, string> | undefined => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const out: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (count >= 100) break;
      if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
      if (typeof v === 'string' && v.trim()) {
        out[k.slice(0, 100)] = v.trim().slice(0, 120);
        count += 1;
      }
    }
    return count > 0 ? out : undefined;
  };

  app.get(
    '/api/v1/grad-studies/admin/import/template/:target',
    authGuard,
    async (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        [RoleCode.SYSTEM_ADMIN],
        undefined,
        'SYSTEM_ADMIN_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      try {
        const target = String(req.params.target) as TemplateTargetKey;
        const rawFmt = String(req.query.format ?? 'xlsx').toLowerCase();
        const format: 'xlsx' | 'csv' | 'json' =
          rawFmt === 'csv' ? 'csv' : rawFmt === 'json' ? 'json' : 'xlsx';
        const locale = String(req.query.locale ?? 'ar-LY') === 'en-US' ? 'en-US' : 'ar-LY';
        const includeSample = String(req.query.sample ?? '1') !== '0';

        if (format === 'csv' || format === 'json') {
          if (target === 'master_workbook') {
            res.status(400).json({
              error: 'SINGLE_DATASET_TEMPLATE_ONLY',
              messageAr: 'قوالب CSV و JSON متاحة لكل جدول منفرد؛ اختر Excel (.xlsx) للمصنف الشامل.',
              messageEn:
                'CSV and JSON templates are single-dataset only; choose Excel (.xlsx) for the master workbook.',
            });
            return;
          }
          if (format === 'json') {
            const jsonFile = await legacyImportService.generateJsonTemplate(
              target,
              locale,
              includeSample
            );
            const safeJsonName = jsonFile.filename.replace(/[^A-Za-z0-9._-]/g, '_');
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.setHeader('Content-Disposition', `attachment; filename="${safeJsonName}"`);
            res.send(jsonFile.content);
            return;
          }
          const csvFile = await legacyImportService.generateCsvTemplate(target, locale, includeSample);
          const safeCsvName = csvFile.filename.replace(/[^A-Za-z0-9._-]/g, '_');
          res.setHeader('Content-Type', 'text/csv; charset=utf-8');
          res.setHeader('Content-Disposition', `attachment; filename="${safeCsvName}"`);
          res.send(csvFile.content);
          return;
        }

        const xlsxFile = await legacyImportService.generateXlsxTemplate(target, locale, includeSample);
        const safeXlsxName = xlsxFile.filename.replace(/[^A-Za-z0-9._-]/g, '_');
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
        res.setHeader('Content-Disposition', `attachment; filename="${safeXlsxName}"`);
        res.send(xlsxFile.content);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  const requireSystemAdminMigrationAccess = (
    actor: AuthenticatedActor,
    res: express.Response
  ): boolean => {
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return false;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'SYSTEM_ADMIN_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return false;
    }
    return true;
  };

  const handleLegacyImportPreview =
    (defaultFileName: string) => async (req: RequestWithActor, res: express.Response) => {
      const actor = req.actor!;
      if (!requireSystemAdminMigrationAccess(actor, res)) return;

      try {
        const fileName =
          typeof req.body?.fileName === 'string' && req.body.fileName.trim()
            ? req.body.fileName.trim().slice(0, 160)
            : defaultFileName;
        const contentBase64 =
          typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
        if (!contentBase64) {
          res.status(400).json({
            error: 'MISSING_FILE_CONTENT',
            messageAr: 'يرجى اختيار ملف CSV أو JSON أو Excel أولاً.',
            messageEn: 'File content is required.',
          });
          return;
        }
        const dataset =
          typeof req.body?.dataset === 'string'
            ? (req.body.dataset as LegacyDatasetKey | 'AUTO')
            : 'AUTO';
        const sheetName =
          typeof req.body?.sheetName === 'string' && req.body.sheetName.trim()
            ? req.body.sheetName.trim().slice(0, 100)
            : undefined;
        const duplicateMode: DuplicateMode =
          req.body?.duplicateMode === 'SKIP' ? 'SKIP' : 'UPSERT';
        const fieldMapping = parseMigrationFieldMapping(req.body?.fieldMapping);

        const preview = await legacyImportService.previewImport({
          fileName,
          contentBase64,
          dataset,
          sheetName,
          duplicateMode,
          fieldMapping,
          actorUserId: actor.userId,
        });
        res.json(preview);
      } catch (err) {
        handleServiceError(res, err);
      }
    };

  const handleLegacyImportCommit =
    (defaultFileName: string) => async (req: RequestWithActor, res: express.Response) => {
      const actor = req.actor!;
      if (!requireSystemAdminMigrationAccess(actor, res)) return;

      try {
        const fileName =
          typeof req.body?.fileName === 'string' && req.body.fileName.trim()
            ? req.body.fileName.trim().slice(0, 160)
            : defaultFileName;
        const contentBase64 =
          typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
        if (!contentBase64) {
          res.status(400).json({
            error: 'MISSING_FILE_CONTENT',
            messageAr: 'يرجى اختيار ملف CSV أو JSON أو Excel أولاً.',
            messageEn: 'File content is required.',
          });
          return;
        }
        const dataset =
          typeof req.body?.dataset === 'string'
            ? (req.body.dataset as LegacyDatasetKey | 'AUTO')
            : 'AUTO';
        const sheetName =
          typeof req.body?.sheetName === 'string' && req.body.sheetName.trim()
            ? req.body.sheetName.trim().slice(0, 100)
            : undefined;
        const duplicateMode: DuplicateMode =
          req.body?.duplicateMode === 'SKIP' ? 'SKIP' : 'UPSERT';
        const errorMode: ErrorMode =
          req.body?.errorMode === 'VALID_ONLY' ? 'VALID_ONLY' : 'STRICT';
        const decreeRef =
          typeof req.body?.decreeRef === 'string' ? req.body.decreeRef.trim() : undefined;
        const fieldMapping = parseMigrationFieldMapping(req.body?.fieldMapping);

        const result = await legacyImportService.commitImport({
          fileName,
          contentBase64,
          dataset,
          sheetName,
          duplicateMode,
          errorMode,
          decreeRef,
          fieldMapping,
          actorUserId: actor.userId,
          actorRole: actor.activeRole,
          ipAddress: req.ip,
        });
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    };

  app.post(
    '/api/v1/grad-studies/admin/import/preview',
    authGuard,
    handleLegacyImportPreview('legacy_import.xlsx')
  );

  app.post(
    '/api/v1/grad-studies/admin/import/commit',
    authGuard,
    handleLegacyImportCommit('legacy_import.xlsx')
  );

  // ============================================================
  // Data Migration Console API (Inspect, Mapping Validation, Preview/Commit, Audit Trail)
  // ============================================================
  app.post(
    '/api/v1/grad-studies/admin/migration/inspect',
    authGuard,
    async (req: RequestWithActor, res) => {
      const actor = req.actor!;
      if (!requireSystemAdminMigrationAccess(actor, res)) return;

      try {
        const fileName =
          typeof req.body?.fileName === 'string' && req.body.fileName.trim()
            ? req.body.fileName.trim().slice(0, 160)
            : 'legacy_migration.csv';
        const contentBase64 =
          typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
        if (!contentBase64) {
          res.status(400).json({
            error: 'MISSING_FILE_CONTENT',
            messageAr: 'يرجى رفع ملف CSV أو JSON أو Excel لفحص الأعمدة.',
            messageEn: 'File content is required for column inspection.',
          });
          return;
        }
        const dataset =
          typeof req.body?.dataset === 'string'
            ? (req.body.dataset as LegacyDatasetKey | 'AUTO')
            : 'AUTO';
        const sheetName =
          typeof req.body?.sheetName === 'string' && req.body.sheetName.trim()
            ? req.body.sheetName.trim().slice(0, 100)
            : undefined;

        const inspection = await legacyImportService.inspectUpload({
          fileName,
          contentBase64,
          requestedDataset: dataset,
          sheetName,
        });
        res.json(inspection);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/admin/migration/validate-mapping',
    authGuard,
    async (req: RequestWithActor, res) => {
      const actor = req.actor!;
      if (!requireSystemAdminMigrationAccess(actor, res)) return;

      try {
        const fileName =
          typeof req.body?.fileName === 'string' && req.body.fileName.trim()
            ? req.body.fileName.trim().slice(0, 160)
            : 'legacy_migration.csv';
        const contentBase64 =
          typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : '';
        if (!contentBase64) {
          res.status(400).json({
            error: 'MISSING_FILE_CONTENT',
            messageAr: 'يرجى رفع ملف CSV أو JSON أو Excel للتحقق من المخطط.',
            messageEn: 'File content is required for schema mapping validation.',
          });
          return;
        }
        const dataset =
          typeof req.body?.dataset === 'string' && req.body.dataset !== 'AUTO'
            ? (req.body.dataset as LegacyDatasetKey)
            : null;
        if (!dataset) {
          res.status(400).json({
            error: 'DATASET_REQUIRED_FOR_VALIDATION',
            messageAr: 'يرجى تحديد جدول القرار 501 المستهدف للتحقق من مطابقة الأعمدة.',
            messageEn: 'Target Decree 501 schema dataset is required to validate field mappings.',
          });
          return;
        }
        const sheetName =
          typeof req.body?.sheetName === 'string' && req.body.sheetName.trim()
            ? req.body.sheetName.trim().slice(0, 100)
            : undefined;
        const fieldMapping = parseMigrationFieldMapping(req.body?.fieldMapping);

        const report = await legacyImportService.validateSchemaMapping({
          fileName,
          contentBase64,
          dataset,
          sheetName,
          fieldMapping,
        });
        res.json(report);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/admin/migration/preview',
    authGuard,
    handleLegacyImportPreview('legacy_migration.csv')
  );

  app.post(
    '/api/v1/grad-studies/admin/migration/commit',
    authGuard,
    handleLegacyImportCommit('legacy_migration.csv')
  );

  app.get('/api/v1/grad-studies/admin/migration/batches', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const rawLimit = Number(req.query.limit ?? 30);
    const batches = legacyImportService.listMigrationBatches(
      Number.isFinite(rawLimit) ? rawLimit : 30
    );
    res.json({ batches });
  });

  app.get('/api/v1/grad-studies/admin/migration/records', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      [RoleCode.SYSTEM_ADMIN],
      undefined,
      'SYSTEM_ADMIN_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const batchId =
      typeof req.query.batchId === 'string' && req.query.batchId.trim()
        ? req.query.batchId.trim()
        : undefined;
    const datasetKey =
      typeof req.query.datasetKey === 'string' &&
      req.query.datasetKey.trim() &&
      req.query.datasetKey !== 'ALL'
        ? req.query.datasetKey.trim()
        : undefined;
    const action =
      typeof req.query.action === 'string' && req.query.action.trim()
        ? req.query.action.trim()
        : undefined;
    const search =
      typeof req.query.search === 'string' && req.query.search.trim()
        ? req.query.search.trim().slice(0, 120)
        : undefined;
    const rawLimit = Number(req.query.limit ?? 100);
    const rawOffset = Number(req.query.offset ?? 0);

    const data = legacyImportService.listMigrationRecordAudits({
      batchId,
      datasetKey,
      action,
      search,
      limit: Number.isFinite(rawLimit) ? rawLimit : 100,
      offset: Number.isFinite(rawOffset) ? rawOffset : 0,
    });
    res.json(data);
  });


  app.post(
    '/api/v1/grad-studies/compliance-tests/run',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        [
          RoleCode.SYSTEM_ADMIN,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
        ],
        undefined,
        'AUDIT_COMPLIANCE_VIEW',
        { allowQaWorkspaceMutation: true }
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const results = runDecree501ComplianceSuite();
      res.json({
        passedCount: results.filter((r) => r.passed).length,
        totalCount: results.length,
        results,
      });
    }
  );

  app.get(
    '/api/v1/grad-studies/governance/posture',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        [
          RoleCode.SYSTEM_ADMIN,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
          RoleCode.HEAD_OF_DEPARTMENT,
          RoleCode.QUALITY_ASSURANCE_OFFICER,
        ],
        undefined,
        'AUDIT_COMPLIANCE_VIEW'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }

      const roleRows = db
        .prepare('SELECT code, name_ar, name_en, category, is_system, is_read_only, base_role_code FROM roles ORDER BY is_system DESC, code ASC')
        .all() as Array<{
        code: string;
        name_ar: string;
        name_en: string;
        category: string;
        is_system: number;
        is_read_only: number;
        base_role_code: string | null;
      }>;

      const rolePermCounts = db
        .prepare('SELECT role_code, COUNT(*) as cnt FROM role_permissions GROUP BY role_code')
        .all() as Array<{ role_code: string; cnt: number }>;
      const permCountMap = new Map(rolePermCounts.map((r) => [r.role_code, Number(r.cnt)]));

      const roleUserCounts = db
        .prepare('SELECT role_code, COUNT(DISTINCT user_id) as cnt FROM user_roles GROUP BY role_code')
        .all() as Array<{ role_code: string; cnt: number }>;
      const userCountMap = new Map(roleUserCounts.map((r) => [r.role_code, Number(r.cnt)]));

      const permCounts = db
        .prepare(
          'SELECT COUNT(*) as total, SUM(CASE WHEN is_system = 0 THEN 1 ELSE 0 END) as custom_cnt FROM permissions'
        )
        .get() as { total: number; custom_cnt: number | null };

      const userCounts = db
        .prepare(
          `SELECT SUM(CASE WHEN COALESCE(is_active, 1) = 1 THEN 1 ELSE 0 END) as active_cnt,
                  SUM(CASE WHEN COALESCE(is_active, 1) = 0 THEN 1 ELSE 0 END) as suspended_cnt
           FROM users`
        )
        .get() as { active_cnt: number | null; suspended_cnt: number | null };

      const privilegedRows = db
        .prepare(
          `SELECT DISTINCT u.id,
                  (
                    EXISTS(SELECT 1 FROM user_mfa_devices m WHERE m.user_id = u.id AND m.is_verified = 1)
                    OR EXISTS(SELECT 1 FROM mfa_backup_codes bc WHERE bc.user_id = u.id AND bc.used = 0)
                  ) as has_mfa
           FROM users u
           JOIN user_roles ur ON ur.user_id = u.id
           WHERE COALESCE(u.is_active, 1) = 1
             AND ur.role_code != 'GRADUATE_STUDENT'`
        )
        .all() as Array<{ id: string; has_mfa: number }>;

      const activeOverridesCount = (
        db
          .prepare(
            `SELECT COUNT(*) as cnt
             FROM user_permission_overrides
             WHERE expires_at IS NULL OR datetime(expires_at) > datetime('now')`
          )
          .get() as { cnt: number }
      ).cnt;

      const roleExpiryStats = db
        .prepare(
          `SELECT SUM(CASE WHEN expires_at IS NOT NULL AND datetime(expires_at) <= datetime('now') THEN 1 ELSE 0 END) as expired_cnt,
                  SUM(CASE WHEN expires_at IS NOT NULL AND datetime(expires_at) > datetime('now') AND datetime(expires_at) <= datetime('now', '+14 days') THEN 1 ELSE 0 END) as expiring_soon_cnt
           FROM user_roles`
        )
        .get() as { expired_cnt: number | null; expiring_soon_cnt: number | null };

      const auditLogsCount = (
        db.prepare('SELECT COUNT(*) as cnt FROM audit_logs').get() as { cnt: number }
      ).cnt;

      const immutableTriggersCount = (
        db
          .prepare(
            "SELECT COUNT(*) as cnt FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'audit_logs'"
          )
          .get() as { cnt: number }
      ).cnt;

      res.json({
        summary: {
          totalRoles: roleRows.length,
          systemRolesCount: roleRows.filter((r) => Number(r.is_system) === 1).length,
          customRolesCount: roleRows.filter((r) => Number(r.is_system) === 0).length,
          readOnlyRolesCount: roleRows.filter((r) => Number(r.is_read_only) === 1).length,
          totalPermissionsCount: Number(permCounts?.total ?? 0),
          customPermissionsCount: Number(permCounts?.custom_cnt ?? 0),
          activeUsersCount: Number(userCounts?.active_cnt ?? 0),
          suspendedUsersCount: Number(userCounts?.suspended_cnt ?? 0),
          privilegedUsersCount: privilegedRows.length,
          privilegedMfaUsersCount: privilegedRows.filter((p) => Number(p.has_mfa) === 1).length,
          activeOverridesCount: Number(activeOverridesCount ?? 0),
          expiringSoonRolesCount: Number(roleExpiryStats?.expiring_soon_cnt ?? 0),
          expiredRolesCount: Number(roleExpiryStats?.expired_cnt ?? 0),
          auditLogsCount: Number(auditLogsCount ?? 0),
          immutableTriggersCount: Number(immutableTriggersCount ?? 0),
          requirePrivilegedMfa: getAcademicParameters(db).requirePrivilegedMfa,
        },
        rolesSummary: roleRows.map((r) => ({
          code: r.code,
          nameAr: r.name_ar,
          nameEn: r.name_en,
          category: r.category,
          isSystem: Number(r.is_system) === 1,
          isReadOnly: Number(r.is_read_only) === 1,
          baseRoleCode: r.base_role_code,
          permissionCount: permCountMap.get(r.code) ?? 0,
          usersCount: userCountMap.get(r.code) ?? 0,
        })),
      });
    }
  );

  // ============================================================
  // 2B. Quality Assurance & NCQAAA Accreditation Center
  // ============================================================
  const QA_OVERSIGHT_READ_ROLES: RoleCode[] = [
    RoleCode.QUALITY_ASSURANCE_OFFICER,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.SYSTEM_ADMIN,
  ];

  const QA_SURVEY_RESPONDENT_ROLES: RoleCode[] = Object.values(RoleCode).filter(
    (r) => r !== RoleCode.QUALITY_ASSURANCE_OFFICER
  );

  app.get('/api/v1/grad-studies/qa/evidence', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', QA_OVERSIGHT_READ_ROLES);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const data = qaService.listEvidence({
        standardCode: typeof req.query.standard === 'string' ? req.query.standard : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        sourceType: typeof req.query.sourceType === 'string' ? req.query.sourceType : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
      });
      res.json(data);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/qa/citations/discover',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', QA_OVERSIGHT_READ_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const candidates = qaService.discoverSystemCitations({
          q: typeof req.query.q === 'string' ? req.query.q : undefined,
          category: typeof req.query.category === 'string' ? req.query.category : undefined,
        });
        res.json({ candidates });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/qa/evidence', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_EVIDENCE_MANAGE',
      { allowQaWorkspaceMutation: true }
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const body = req.body ?? {};
      const item = qaService.createEvidence({
        standardCode: String(body.standardCode || ''),
        criterionRef: String(body.criterionRef || ''),
        titleAr: String(body.titleAr || ''),
        titleEn: String(body.titleEn || ''),
        sourceType: String(body.sourceType || ''),
        linkedEntityType: body.linkedEntityType ? String(body.linkedEntityType) : null,
        linkedEntityId: body.linkedEntityId ? String(body.linkedEntityId) : null,
        citationRef: String(body.citationRef || ''),
        citationSnapshot:
          body.citationSnapshot && typeof body.citationSnapshot === 'object'
            ? (body.citationSnapshot as Record<string, unknown>)
            : null,
        summaryAr: typeof body.summaryAr === 'string' ? body.summaryAr : '',
        summaryEn: typeof body.summaryEn === 'string' ? body.summaryEn : '',
        attachmentUrl:
          body.attachmentUrl !== undefined && body.attachmentUrl !== null
            ? String(body.attachmentUrl)
            : null,
        verificationStatus:
          typeof body.verificationStatus === 'string' ? body.verificationStatus : 'COLLECTED',
        actor,
        ipAddress: req.ip,
      });
      res.status(201).json({ item });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch('/api/v1/grad-studies/qa/evidence/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'PATCH',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_EVIDENCE_MANAGE',
      { allowQaWorkspaceMutation: true }
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const body = req.body ?? {};
      const item = qaService.updateEvidence({
        id: req.params.id,
        verificationStatus:
          body.verificationStatus !== undefined ? String(body.verificationStatus) : undefined,
        summaryAr: body.summaryAr !== undefined ? String(body.summaryAr) : undefined,
        summaryEn: body.summaryEn !== undefined ? String(body.summaryEn) : undefined,
        attachmentUrl:
          body.attachmentUrl !== undefined
            ? body.attachmentUrl === null
              ? null
              : String(body.attachmentUrl)
            : undefined,
        actor,
        ipAddress: req.ip,
      });
      res.json({ item });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.delete('/api/v1/grad-studies/qa/evidence/:id', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'DELETE',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_EVIDENCE_MANAGE',
      { allowQaWorkspaceMutation: true }
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      qaService.deleteEvidence(req.params.id, actor, req.ip);
      res.json({ deleted: true });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/qa/surveys', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', QA_OVERSIGHT_READ_ROLES);
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const surveys = qaService.listSurveys(actor, false);
      res.json({ surveys });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/qa/surveys/active-for-me',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const surveys = qaService.listSurveys(actor, true);
        res.json({ surveys });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/qa/surveys', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      [RoleCode.QUALITY_ASSURANCE_OFFICER],
      undefined,
      'QA_SURVEY_PUBLISH',
      { allowQaWorkspaceMutation: true }
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const body = req.body ?? {};
      const survey = qaService.createSurvey({
        titleAr: String(body.titleAr || ''),
        titleEn: String(body.titleEn || ''),
        descriptionAr: typeof body.descriptionAr === 'string' ? body.descriptionAr : '',
        descriptionEn: typeof body.descriptionEn === 'string' ? body.descriptionEn : '',
        purposeCategory: String(body.purposeCategory || 'GENERAL_QA'),
        targetAudience: String(body.targetAudience || 'ALL'),
        linkedStandardCode: String(body.linkedStandardCode || 'STD6_RESOURCES_QA'),
        isAnonymous: body.isAnonymous !== false,
        publishImmediately: Boolean(body.publishImmediately),
        closesAt: typeof body.closesAt === 'string' ? body.closesAt : null,
        questions: Array.isArray(body.questions) ? body.questions : [],
        actor,
        ipAddress: req.ip,
      });
      res.status(201).json({ survey });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/qa/surveys/:id/status',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'PATCH',
        [RoleCode.QUALITY_ASSURANCE_OFFICER],
        undefined,
        'QA_SURVEY_PUBLISH',
        { allowQaWorkspaceMutation: true }
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const survey = qaService.updateSurveyStatus({
          surveyId: req.params.id,
          status: String(req.body?.status || ''),
          actor,
          ipAddress: req.ip,
        });
        res.json({ survey });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/qa/surveys/:id/analytics',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(actor, 'GET', QA_OVERSIGHT_READ_ROLES);
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const analytics = qaService.getSurveyAnalytics(req.params.id, actor);
        res.json(analytics);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/qa/surveys/:id/respond',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        QA_SURVEY_RESPONDENT_ROLES,
        undefined,
        'QA_SURVEY_RESPOND'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const result = qaService.submitSurveyResponse({
          surveyId: req.params.id,
          answers: Array.isArray(req.body?.answers) ? req.body.answers : [],
          actor,
          ipAddress: req.ip,
        });
        res.status(201).json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get(
    '/api/v1/grad-studies/qa/reports/:reportType',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        [
          RoleCode.QUALITY_ASSURANCE_OFFICER,
          RoleCode.UNIVERSITY_VP_ACADEMIC,
          RoleCode.UNIVERSITY_GRAD_DIRECTOR,
          RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
        ],
        undefined,
        'QA_REPORTS_GENERATE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      try {
        const report = qaService.generateNcqaReport(req.params.reportType, actor);
        res.json({ report });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // Graduated Students Permanent Archive Routes
  // ============================================================
  const ARCHIVE_VIEW_ROLES = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    RoleCode.HEAD_OF_DEPARTMENT,
    RoleCode.GRAD_REGISTRAR,
    RoleCode.QUALITY_ASSURANCE_OFFICER,
    RoleCode.SYSTEM_ADMIN,
  ];
  const ARCHIVE_MANAGE_ROLES = [
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.GRAD_REGISTRAR,
  ];

  app.get('/api/v1/grad-studies/archive', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      ARCHIVE_VIEW_ROLES,
      undefined,
      'GRADUATE_ARCHIVE_VIEW'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const data = archiveService.listWorkspace(actor, {
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
        collegeId: typeof req.query.collegeId === 'string' ? req.query.collegeId : undefined,
        departmentId:
          typeof req.query.departmentId === 'string' ? req.query.departmentId : undefined,
        programId: typeof req.query.programId === 'string' ? req.query.programId : undefined,
        degreeTrack: typeof req.query.degreeTrack === 'string' ? req.query.degreeTrack : undefined,
      });
      res.json(data);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/archive/:archiveId', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'GET',
      ARCHIVE_VIEW_ROLES,
      undefined,
      'GRADUATE_ARCHIVE_VIEW'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    try {
      const dossier = archiveService.getArchiveDossier(actor, req.params.archiveId);
      res.json({ dossier });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/archive', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      ARCHIVE_MANAGE_ROLES,
      undefined,
      'GRADUATE_ARCHIVE_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADUATE_ARCHIVE_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }
    try {
      const studentId = typeof req.body?.studentId === 'string' ? req.body.studentId.trim() : '';
      if (!studentId) {
        res.status(400).json({
          error: 'MISSING_STUDENT_ID',
          messageAr: 'يرجى تحديد معرّف الطالب المتخرج المطلوب أرشفته.',
          messageEn: 'Target graduated studentId is required.',
        });
        return;
      }
      const dossier = archiveService.archiveGraduatedStudent({
        actor,
        studentId,
        archiveBoxCode:
          typeof req.body?.archiveBoxCode === 'string' ? req.body.archiveBoxCode : undefined,
        archiveLocation:
          typeof req.body?.archiveLocation === 'string' ? req.body.archiveLocation : undefined,
        archiveNotes:
          typeof req.body?.archiveNotes === 'string' ? req.body.archiveNotes : undefined,
        ipAddress: req.ip,
      });
      res.status(201).json({ dossier });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/archive/batch', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(
      actor,
      'POST',
      ARCHIVE_MANAGE_ROLES,
      undefined,
      'GRADUATE_ARCHIVE_MANAGE'
    );
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }
    const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADUATE_ARCHIVE_MANAGE');
    if (!mfaCheck.allowed) {
      res.status(mfaCheck.status).json(mfaCheck);
      return;
    }
    try {
      const studentIds = Array.isArray(req.body?.studentIds)
        ? req.body.studentIds.map((x: unknown) => String(x))
        : [];
      const result = archiveService.archiveBatchGraduatedStudents({
        actor,
        studentIds,
        archiveBoxCode:
          typeof req.body?.archiveBoxCode === 'string' ? req.body.archiveBoxCode : undefined,
        archiveLocation:
          typeof req.body?.archiveLocation === 'string' ? req.body.archiveLocation : undefined,
        archiveNotes:
          typeof req.body?.archiveNotes === 'string' ? req.body.archiveNotes : undefined,
        ipAddress: req.ip,
      });
      res.status(201).json(result);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch(
    '/api/v1/grad-studies/archive/:archiveId/location',
    authGuard,
    (req: RequestWithActor, res) => {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'PATCH',
        ARCHIVE_MANAGE_ROLES,
        undefined,
        'GRADUATE_ARCHIVE_MANAGE'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const mfaCheck = checkPrivilegedMfaPolicy(actor, 'GRADUATE_ARCHIVE_MANAGE');
      if (!mfaCheck.allowed) {
        res.status(mfaCheck.status).json(mfaCheck);
        return;
      }
      try {
        const dossier = archiveService.updatePhysicalLocation({
          actor,
          archiveId: req.params.archiveId,
          archiveBoxCode:
            req.body?.archiveBoxCode === null || typeof req.body?.archiveBoxCode === 'string'
              ? req.body.archiveBoxCode
              : undefined,
          archiveLocation:
            req.body?.archiveLocation === null || typeof req.body?.archiveLocation === 'string'
              ? req.body.archiveLocation
              : undefined,
          archiveNotes:
            req.body?.archiveNotes === null || typeof req.body?.archiveNotes === 'string'
              ? req.body.archiveNotes
              : undefined,
          ipAddress: req.ip,
        });
        res.json({ dossier });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // 2N. Academic Terms, Calendar & Term Lifecycle Governance
  // ============================================================
  const TERM_MANAGE_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    RoleCode.GRAD_REGISTRAR,
  ];
  const TERM_OVERRIDE_ROLES: RoleCode[] = [
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  ];

  app.get('/api/v1/grad-studies/terms', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        Object.values(RoleCode),
        undefined,
        'ACADEMIC_TERM_VIEW'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const workspace = termService.listWorkspace({
        academicYear: typeof req.query.academicYear === 'string' ? req.query.academicYear : undefined,
        season: typeof req.query.season === 'string' ? req.query.season : undefined,
        status: typeof req.query.status === 'string' ? req.query.status : undefined,
        q: typeof req.query.q === 'string' ? req.query.q : undefined,
      });
      res.json(workspace);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get(
    '/api/v1/grad-studies/terms/:termId/readiness',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'GET',
          Object.values(RoleCode),
          undefined,
          'ACADEMIC_TERM_VIEW'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const readiness = termService.getTermReadiness(req.params.termId);
        res.json({ readiness });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post('/api/v1/grad-studies/terms', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'POST',
        TERM_MANAGE_ROLES,
        undefined,
        'ACADEMIC_TERM_MANAGE'
      );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const termMfaCheck = checkPrivilegedMfaPolicy(actor, 'ACADEMIC_TERM_MANAGE');
        if (!termMfaCheck.allowed) {
          res.status(termMfaCheck.status).json(termMfaCheck);
          return;
        }
        const term = termService.createTerm(
          req.body ?? {},
          { userId: actor.userId, activeRole: actor.activeRole },
          req.ip
        );
        res.status(201).json({ term });
      } catch (err) {
        handleServiceError(res, err);
      }
    });

    app.put(
      '/api/v1/grad-studies/terms/:termId/calendar',
      authGuard,
      (req: RequestWithActor, res) => {
        try {
          const actor = req.actor!;
          const check = checkRbacAndScope(
            actor,
            'PUT',
            TERM_MANAGE_ROLES,
            undefined,
            'ACADEMIC_TERM_MANAGE'
          );
          if (!check.allowed) {
            res.status(check.status).json(check);
            return;
          }
          const termMfaCheck = checkPrivilegedMfaPolicy(actor, 'ACADEMIC_TERM_MANAGE');
          if (!termMfaCheck.allowed) {
            res.status(termMfaCheck.status).json(termMfaCheck);
            return;
          }
          const term = termService.updateTermCalendar(
            req.params.termId,
            req.body ?? {},
            { userId: actor.userId, activeRole: actor.activeRole },
            req.ip
          );
          res.json({ term });
        } catch (err) {
          handleServiceError(res, err);
        }
      }
    );

    app.post(
      '/api/v1/grad-studies/terms/:termId/transition',
      authGuard,
      (req: RequestWithActor, res) => {
        try {
          const actor = req.actor!;
          const check = checkRbacAndScope(
            actor,
            'POST',
            TERM_MANAGE_ROLES,
            undefined,
            'ACADEMIC_TERM_MANAGE'
          );
          if (!check.allowed) {
            res.status(check.status).json(check);
            return;
          }
          const body = req.body ?? {};
          const termMfaPerm = Boolean(body.forceCloseWithBlockers)
            ? 'ACADEMIC_TERM_CLOSE_OVERRIDE'
            : 'ACADEMIC_TERM_MANAGE';
          const mfaCheck = checkPrivilegedMfaPolicy(actor, termMfaPerm);
          if (!mfaCheck.allowed) {
            res.status(mfaCheck.status).json(mfaCheck);
            return;
          }
        const result = termService.transitionTermStatus(
          req.params.termId,
          {
            nextStatus: body.nextStatus,
            setAsCurrent: body.setAsCurrent,
            decreeRef: body.decreeRef,
            notes: body.notes,
            forceCloseWithBlockers: Boolean(body.forceCloseWithBlockers),
          },
          {
            userId: actor.userId,
            activeRole: actor.activeRole,
            effectivePermissions: actor.effectivePermissions,
          },
          req.ip
        );
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/terms/:termId/overrides',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          TERM_OVERRIDE_ROLES,
          undefined,
          'ACADEMIC_TERM_CLOSE_OVERRIDE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'ACADEMIC_TERM_CLOSE_OVERRIDE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const body = req.body ?? {};
        const override = termService.grantWindowOverride(
          req.params.termId,
          {
            windowType: body.windowType,
            targetId: body.targetId,
            expiresAt: body.expiresAt,
            decreeRef: body.decreeRef,
            reason: body.reason,
          },
          { userId: actor.userId, activeRole: actor.activeRole },
          req.ip
        );
        res.status(201).json({ override });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.post(
    '/api/v1/grad-studies/terms/overrides/:overrideId/revoke',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          TERM_OVERRIDE_ROLES,
          undefined,
          'ACADEMIC_TERM_CLOSE_OVERRIDE'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'ACADEMIC_TERM_CLOSE_OVERRIDE');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const result = termService.revokeWindowOverride(
          req.params.overrideId,
          { userId: actor.userId, activeRole: actor.activeRole },
          req.ip
        );
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // Notice Board / Academic Announcements (لوحة الإعلانات)
  // ============================================================
  app.get('/api/v1/public/announcements', (_req, res) => {
    try {
      const announcements = announcementsService.listPublicAnnouncements();
      res.json({ announcements });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.get('/api/v1/grad-studies/announcements', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const board = announcementsService.getActorBoardData(actor, {
        category: typeof req.query.category === 'string' ? req.query.category : undefined,
        scopeLevel: typeof req.query.scopeLevel === 'string' ? req.query.scopeLevel : undefined,
        search: typeof req.query.search === 'string' ? req.query.search : undefined,
        includeArchived: req.query.includeArchived === 'true' || req.query.includeArchived === '1',
        unreadOnly: req.query.unreadOnly === 'true' || req.query.unreadOnly === '1',
      });
      res.json(board);
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post('/api/v1/grad-studies/announcements', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const announcement = announcementsService.createAnnouncement(
        actor,
        req.body ?? {},
        req.ip
      );
      res.status(201).json({ announcement });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.patch('/api/v1/grad-studies/announcements/:id', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const announcement = announcementsService.updateAnnouncement(
        actor,
        req.params.id,
        req.body ?? {},
        req.ip
      );
      res.json({ announcement });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.delete('/api/v1/grad-studies/announcements/:id', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      announcementsService.deleteAnnouncement(actor, req.params.id, req.ip);
      res.json({ deleted: true, id: req.params.id });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/announcements/:id/acknowledge',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const result = announcementsService.acknowledgeAnnouncement(actor, req.params.id);
        res.json(result);
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // Command Center Projection, Scoped SSE Stream & Outbox Console
  // ============================================================
  app.get(
    '/api/v1/grad-studies/command-center/summary',
    authGuard,
    (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        res.json(commandCenterService.getSummary(actor));
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  app.get('/api/v1/grad-studies/events/stream', authGuard, (req: RequestWithActor, res) => {
    const actor = req.actor!;
    const check = checkRbacAndScope(actor, 'GET', Object.values(RoleCode));
    if (!check.allowed) {
      res.status(check.status).json(check);
      return;
    }

    const { isInScope } = getActorAccessScopeHelper(actor);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const subscriber = { res, isInScope };
    workflowStreamClients.add(subscriber);

    res.write(
      `event: connected\ndata: ${JSON.stringify({
        activeRole: actor.activeRole,
        connectedAt: new Date().toISOString(),
      })}\n\n`
    );

    const heartbeat = setInterval(() => {
      try {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      } catch {
        clearInterval(heartbeat);
        workflowStreamClients.delete(subscriber);
      }
    }, 20_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      workflowStreamClients.delete(subscriber);
    });
  });

  app.get('/api/v1/grad-studies/workflow/outbox', authGuard, (req: RequestWithActor, res) => {
    try {
      const actor = req.actor!;
      const check = checkRbacAndScope(
        actor,
        'GET',
        [RoleCode.SYSTEM_ADMIN, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
        undefined,
        'AUDIT_COMPLIANCE_VIEW'
      );
      if (!check.allowed) {
        res.status(check.status).json(check);
        return;
      }
      const limit = Number(req.query.limit ?? 50);
      res.json({
        stats: outboxService.getStats(),
        items: outboxService.listRecent(Number.isFinite(limit) ? limit : 50),
      });
    } catch (err) {
      handleServiceError(res, err);
    }
  });

  app.post(
    '/api/v1/grad-studies/workflow/outbox/flush',
    authGuard,
    async (req: RequestWithActor, res) => {
      try {
        const actor = req.actor!;
        const check = checkRbacAndScope(
          actor,
          'POST',
          [RoleCode.SYSTEM_ADMIN, RoleCode.UNIVERSITY_GRAD_DIRECTOR],
          undefined,
          'AUDIT_COMPLIANCE_VIEW'
        );
        if (!check.allowed) {
          res.status(check.status).json(check);
          return;
        }
        const mfaCheck = checkPrivilegedMfaPolicy(actor, 'AUDIT_COMPLIANCE_VIEW');
        if (!mfaCheck.allowed) {
          res.status(mfaCheck.status).json(mfaCheck);
          return;
        }
        const limit = Number(req.body?.limit ?? 20);
        const result = await outboxService.processPendingBatch(
          Number.isFinite(limit) ? limit : 20
        );
        res.json({
          ...result,
          stats: outboxService.getStats(),
        });
      } catch (err) {
        handleServiceError(res, err);
      }
    }
  );

  // ============================================================
  // 3. Unmatched API 404 Guard & Vite / Production Static Serving
  // ============================================================
  app.all('/api/*', (_req, res) => {
    res.status(404).json({
      error: 'NOT_FOUND',
      messageAr: 'نقطة النهاية غير موجودة.',
      messageEn: 'API endpoint not found.',
    });
  });

  let viteInstancePromise: Promise<Awaited<ReturnType<typeof createViteServer>>> | null = null;
  if (!options?.skipVite) {
    if (process.env.NODE_ENV !== 'production') {
      viteInstancePromise = createViteServer({
        plugins: [
          {
            name: 'suppress-disabled-hmr-ws',
            enforce: 'post',
            transform(code, id) {
              if (id.replace(/\\/g, '/').endsWith('vite/dist/client/client.mjs')) {
                return code
                  .replace(
                    'transport.connect(createHMRHandler(handleMessage));',
                    '/* HMR disabled: WebSocket connect suppressed */'
                  )
                  .replace(
                    /else throw new SendBeforeConnectError\([^)]*\);/g,
                    'else return;'
                  );
              }
            },
          },
        ],
        server: {
          middlewareMode: true,
          hmr: false,
          ws: false,
          watch:
            process.env.DISABLE_HMR === 'true'
              ? null
              : {
                  ignored: ['**/data/**', '**/dist/**', '**/tests/**', '**/*.db*', '**/*.log'],
                },
        },
        appType: 'spa',
      });
      viteInstancePromise.catch((err: unknown) => {
        console.error('Failed to initialize Vite dev middleware:', err);
      });
      app.use((req, res, next) => {
        viteInstancePromise!
          .then((vite) => vite.middlewares(req, res, next))
          .catch(next);
      });
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      const distIndex = path.join(distDir, 'index.html');
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            const normalized = filePath.replace(/\\/g, '/');
            if (
              normalized.endsWith('/sw.js') ||
              normalized.endsWith('/registerSW.js') ||
              normalized.endsWith('/manifest.webmanifest') ||
              normalized.endsWith('/index.html')
            ) {
              res.setHeader('Cache-Control', 'no-cache, must-revalidate');
            } else if (normalized.includes('/assets/')) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        if (!fs.existsSync(distIndex)) {
          res.status(503).json({
            error: 'BUILD_REQUIRED',
            messageAr: 'ملفات واجهة الإنتاج غير مبنية بعد. يرجى تنفيذ npm run build.',
            messageEn: 'Production frontend bundle not found. Run npm run build first.',
          });
          return;
        }
        res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        res.sendFile(distIndex);
      });
    }
  }

  return { app, db, viteInstancePromise, outboxService };
}

export async function startServer() {
  const { app, db, viteInstancePromise, outboxService } = await createApp();
  let cliPort: number | null = null;
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === '--port' && process.argv[i + 1]) {
      const parsed = Number(process.argv[i + 1]);
      if (Number.isInteger(parsed) && parsed > 0) cliPort = parsed;
    } else if (arg.startsWith('--port=')) {
      const parsed = Number(arg.slice('--port='.length));
      if (Number.isInteger(parsed) && parsed > 0) cliPort = parsed;
    }
  }
  const nginxPort = process.env.NGINX_PORT ? Number(process.env.NGINX_PORT) : null;
  const envPort = process.env.PORT ? Number(process.env.PORT) : null;
  const defaultAppPort = process.env.DEFAULT_APP_PORT ? Number(process.env.DEFAULT_APP_PORT) : 3000;
  const port =
    cliPort ||
    (envPort && Number.isFinite(envPort) && envPort !== nginxPort ? envPort : defaultAppPort) ||
    3000;

  if (process.env.NODE_ENV === 'production') {
    const missingWarnings: string[] = [];
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.trim().length < 16) {
      missingWarnings.push('JWT_SECRET (>= 16 chars recommended so user sessions survive restarts)');
    }
    if (!process.env.QR_SIGNING_SECRET || process.env.QR_SIGNING_SECRET.trim().length < 16) {
      missingWarnings.push('QR_SIGNING_SECRET (>= 16 chars recommended for persistent QR HMAC verification)');
    }
    if (!process.env.APP_URL || process.env.APP_URL.includes('MY_APP_URL')) {
      missingWarnings.push('APP_URL (canonical public https:// origin for QR links)');
    }
    if (!fs.existsSync(path.resolve(process.cwd(), 'dist', 'index.html'))) {
      missingWarnings.push('dist/index.html missing (run npm run build)');
    }
    if (missingWarnings.length > 0) {
      const strictSecrets = process.env.STRICT_PRODUCTION_SECRETS === 'true';
      const hasMissingSecret =
        !process.env.JWT_SECRET ||
        process.env.JWT_SECRET.trim().length < 16 ||
        !process.env.QR_SIGNING_SECRET ||
        process.env.QR_SIGNING_SECRET.trim().length < 16;
      if (strictSecrets && hasMissingSecret) {
        console.error(
          `[Production Fatal] STRICT_PRODUCTION_SECRETS=true requires strong signing keys: ${missingWarnings.join('; ')}`
        );
        process.exit(1);
      }
      console.warn(`[Production Advisory] Configure before live launch: ${missingWarnings.join('; ')}`);
    }
  }

  const server = app.listen(port, '0.0.0.0', () => {
    console.log(`Al-Rifaq Graduate Studies SIS listening on http://0.0.0.0:${port}`);
  });

  const outboxTimer = setInterval(() => {
    void outboxService.processPendingBatch(20).catch(() => {});
  }, 15_000);
  outboxTimer.unref();

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(outboxTimer);
    server.close(() => {
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.close();
      } catch {
        // ignore close errors during shutdown
      }
      if (viteInstancePromise) {
        viteInstancePromise
          .then((vite) => vite.close())
          .catch(() => {})
          .finally(() => process.exit(0));
      } else {
        process.exit(0);
      }
    });
    setTimeout(() => {
      try {
        db.pragma('wal_checkpoint(TRUNCATE)');
        db.close();
      } catch {
        // ignore
      }
      process.exit(0);
    }, 2500).unref();
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  return server;
}

if (process.env.SIS_NO_AUTOSTART !== '1') {
  startServer().catch((err: unknown) => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
