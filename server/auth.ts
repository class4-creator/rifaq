import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type Database from 'better-sqlite3';
import { RoleCode, ScopeLevel } from '../src/types/sis';

const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

export function getJwtSecret(): string {
  return process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : EPHEMERAL_JWT_SECRET;
}

export const MAX_PASSCODE_LENGTH = 128;

export function hashPasscode(passcode: string): string {
  if (typeof passcode !== 'string' || passcode.length > MAX_PASSCODE_LENGTH) {
    throw new Error(`Passcode exceeds maximum length of ${MAX_PASSCODE_LENGTH} characters.`);
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(passcode, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export const DUMMY_SCRYPT_HASH = hashPasscode('alrifaq-dummy-timing-guard');

export function verifyPasscode(passcode: string, storedHash: string): boolean {
  if (typeof passcode !== 'string' || passcode.length === 0 || passcode.length > MAX_PASSCODE_LENGTH) {
    return false;
  }
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(passcode, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export interface ActorRoleMeta {
  id: string;
  roleCode: RoleCode;
  expiresAt: string | null;
  baseRoleCode?: string | null;
  isReadOnly?: boolean;
  nameAr?: string;
  nameEn?: string;
}

export interface AuthenticatedActor {
  userId: string;
  email: string;
  fullNameAr: string;
  fullNameEn: string;
  isActive?: boolean;
  tokenVersion?: number;
  activeRole: RoleCode;
  activeRoleMeta?: {
    nameAr: string;
    nameEn: string;
    baseRoleCode: string | null;
    isReadOnly: boolean;
  };
  roles: ActorRoleMeta[];
  scopes: { id: string; scopeLevel: ScopeLevel; targetId: string }[];
  linkedStudentId: string | null;
  hasVerifiedMfa: boolean;
  effectivePermissions: string[];
  permissionOverrides: {
    id: string;
    permissionCode: string;
    effect: 'ALLOW' | 'DENY';
    expiresAt: string | null;
    notes: string | null;
  }[];
}

export interface RequestWithActor extends Request {
  actor?: AuthenticatedActor;
}

const BUILT_IN_ROLE_SET = new Set<string>(Object.values(RoleCode));

const UNIVERSITY_BYPASS_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.FINANCE_OFFICER,
]);

export function isUserAccountSuspended(db: Database.Database, userId: string): boolean {
  const row = db
    .prepare('SELECT COALESCE(is_active, 1) as is_active FROM users WHERE id = ?')
    .get(userId) as { is_active: number } | undefined;
  return Boolean(row && Number(row.is_active) === 0);
}

export function bumpUserTokenVersion(db: Database.Database, userId: string): number {
  db.prepare('UPDATE users SET token_version = COALESCE(token_version, 1) + 1 WHERE id = ?').run(
    userId
  );
  const row = db
    .prepare('SELECT COALESCE(token_version, 1) as token_version FROM users WHERE id = ?')
    .get(userId) as { token_version: number } | undefined;
  return Number(row?.token_version ?? 1);
}

export function isReadOnlyActor(actor: AuthenticatedActor): boolean {
  return (
    actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
    actor.activeRoleMeta?.isReadOnly === true ||
    actor.activeRoleMeta?.baseRoleCode === RoleCode.QUALITY_ASSURANCE_OFFICER
  );
}

export function getEffectiveRoleCode(actor: AuthenticatedActor): RoleCode {
  return ((actor.activeRoleMeta?.baseRoleCode as RoleCode | null) || actor.activeRole) as RoleCode;
}

export function resolveEffectiveScopeTarget(
  actor: AuthenticatedActor,
  candidates: {
    courseId?: string;
    thesisId?: string;
    departmentId?: string;
    collegeId?: string;
  }
): { level: ScopeLevel; targetId: string } | undefined {
  const effectiveRole = getEffectiveRoleCode(actor);
  const hasUnivScope = actor.scopes.some(
    (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
  );
  if (UNIVERSITY_BYPASS_ROLES.has(effectiveRole) || hasUnivScope) {
    return undefined;
  }
  if (effectiveRole === RoleCode.COURSE_INSTRUCTOR && candidates.courseId) {
    return { level: ScopeLevel.COURSE, targetId: candidates.courseId };
  }
  if (
    (effectiveRole === RoleCode.ACADEMIC_SUPERVISOR ||
      effectiveRole === RoleCode.DEFENSE_COMMITTEE) &&
    candidates.thesisId
  ) {
    return { level: ScopeLevel.THESIS, targetId: candidates.thesisId };
  }
  if (effectiveRole === RoleCode.HEAD_OF_DEPARTMENT && candidates.departmentId) {
    return { level: ScopeLevel.DEPARTMENT, targetId: candidates.departmentId };
  }
  if (
    (effectiveRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
      effectiveRole === RoleCode.GRAD_REGISTRAR ||
      effectiveRole === RoleCode.GRADE_REVIEW_COMMITTEE) &&
    candidates.collegeId
  ) {
    return { level: ScopeLevel.COLLEGE, targetId: candidates.collegeId };
  }

  // For standalone custom roles without a built-in baseRoleCode, enforce the narrowest assigned scope level
  const isStandaloneCustom = !BUILT_IN_ROLE_SET.has(actor.activeRole) && !actor.activeRoleMeta?.baseRoleCode;
  if (isStandaloneCustom) {
    const scopeLevels = new Set(actor.scopes.map((s) => s.scopeLevel));
    if (scopeLevels.has(ScopeLevel.COURSE) && candidates.courseId) {
      return { level: ScopeLevel.COURSE, targetId: candidates.courseId };
    }
    if (scopeLevels.has(ScopeLevel.THESIS) && candidates.thesisId) {
      return { level: ScopeLevel.THESIS, targetId: candidates.thesisId };
    }
    if (scopeLevels.has(ScopeLevel.DEPARTMENT) && candidates.departmentId) {
      return { level: ScopeLevel.DEPARTMENT, targetId: candidates.departmentId };
    }
    if (scopeLevels.has(ScopeLevel.COLLEGE) && candidates.collegeId) {
      return { level: ScopeLevel.COLLEGE, targetId: candidates.collegeId };
    }
  }
  return undefined;
}

export function loadActorForUser(
  db: Database.Database,
  userId: string,
  preferredRole?: RoleCode | string
): AuthenticatedActor | null {
  const user = db
    .prepare(
      'SELECT id, email, full_name_ar, full_name_en, COALESCE(is_active, 1) as is_active, COALESCE(token_version, 1) as token_version FROM users WHERE id = ?'
    )
    .get(userId) as
    | {
        id: string;
        email: string;
        full_name_ar: string;
        full_name_en: string;
        is_active: number;
        token_version: number;
      }
    | undefined;
  if (!user || Number(user.is_active) === 0) return null;

  const roles = db
    .prepare(
      `SELECT ur.id, ur.role_code, ur.expires_at,
              r.base_role_code, r.is_read_only, r.name_ar as role_name_ar, r.name_en as role_name_en
       FROM user_roles ur
       LEFT JOIN roles r ON r.code = ur.role_code
       WHERE ur.user_id = ?`
    )
    .all(userId) as {
    id: string;
    role_code: RoleCode;
    expires_at: string | null;
    base_role_code: string | null;
    is_read_only: number | null;
    role_name_ar: string | null;
    role_name_en: string | null;
  }[];

  const scopes = db
    .prepare('SELECT id, scope_level, target_id FROM user_scopes WHERE user_id = ?')
    .all(userId) as { id: string; scope_level: ScopeLevel; target_id: string }[];

  const student = db
    .prepare('SELECT id FROM students WHERE user_id = ?')
    .get(userId) as { id: string } | undefined;

  const mfaRow = db
    .prepare(
      `SELECT (
         EXISTS(SELECT 1 FROM user_mfa_devices m WHERE m.user_id = ? AND m.is_verified = 1)
         OR EXISTS(SELECT 1 FROM mfa_backup_codes b WHERE b.user_id = ? AND b.used = 0)
       ) as has_mfa`
    )
    .get(userId, userId) as { has_mfa: number } | undefined;

  if (roles.length === 0) {
    return null;
  }

  const activeRole =
    ((preferredRole && roles.find((r) => r.role_code === preferredRole)?.role_code) ||
      roles[0].role_code) as RoleCode;

  const activeRoleRow = roles.find((r) => r.role_code === activeRole);
  const readOnlyActor =
    activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
    activeRoleRow?.base_role_code === RoleCode.QUALITY_ASSURANCE_OFFICER ||
    Number(activeRoleRow?.is_read_only ?? 0) === 1;

  const nowMs = Date.now();
  const activeRoleUnexpired = roles.some(
    (r) => r.role_code === activeRole && (!r.expires_at || new Date(r.expires_at).getTime() > nowMs)
  );

  const rolePerms = activeRoleUnexpired
    ? (
        db
          .prepare('SELECT permission_code FROM role_permissions WHERE role_code = ?')
          .all(activeRole) as { permission_code: string }[]
      ).map((r) => r.permission_code)
    : [];

  const overrides = db
    .prepare(
      'SELECT id, permission_code, effect, expires_at, notes FROM user_permission_overrides WHERE user_id = ?'
    )
    .all(userId) as {
    id: string;
    permission_code: string;
    effect: 'ALLOW' | 'DENY';
    expires_at: string | null;
    notes: string | null;
  }[];

  const effectiveSet = new Set<string>(rolePerms);
  for (const ov of overrides) {
    const unexpired = !ov.expires_at || new Date(ov.expires_at).getTime() > nowMs;
    if (!unexpired) continue;
    if (ov.effect === 'DENY') {
      effectiveSet.delete(ov.permission_code);
    } else if (ov.effect === 'ALLOW' && activeRoleUnexpired && !readOnlyActor) {
      effectiveSet.add(ov.permission_code);
    }
  }

  return {
    userId: user.id,
    email: user.email,
    fullNameAr: user.full_name_ar,
    fullNameEn: user.full_name_en,
    isActive: true,
    tokenVersion: Number(user.token_version ?? 1),
    activeRole,
    activeRoleMeta: {
      nameAr: activeRoleRow?.role_name_ar || activeRole,
      nameEn: activeRoleRow?.role_name_en || activeRole,
      baseRoleCode: activeRoleRow?.base_role_code ?? null,
      isReadOnly: readOnlyActor,
    },
    roles: roles.map((r) => ({
      id: r.id,
      roleCode: r.role_code,
      expiresAt: r.expires_at,
      baseRoleCode: r.base_role_code ?? null,
      isReadOnly: Number(r.is_read_only ?? 0) === 1,
      nameAr: r.role_name_ar || r.role_code,
      nameEn: r.role_name_en || r.role_code,
    })),
    scopes: scopes.map((s) => ({
      id: s.id,
      scopeLevel: s.scope_level,
      targetId: s.target_id,
    })),
    linkedStudentId: student?.id ?? null,
    hasVerifiedMfa: Boolean(mfaRow && Number(mfaRow.has_mfa) === 1),
    effectivePermissions: Array.from(effectiveSet),
    permissionOverrides: overrides.map((o) => ({
      id: o.id,
      permissionCode: o.permission_code,
      effect: o.effect,
      expiresAt: o.expires_at,
      notes: o.notes,
    })),
  };
}

export function issueAuthToken(actor: AuthenticatedActor): string {
  return jwt.sign(
    {
      sub: actor.userId,
      activeRole: actor.activeRole,
      tokenType: 'access',
      tv: actor.tokenVersion ?? 1,
    },
    getJwtSecret(),
    { algorithm: 'HS256', expiresIn: '8h' }
  );
}

export interface MfaChallengePayload {
  userId: string;
  jti?: string;
  preferredRole?: string;
}

export function issueMfaChallengeToken(
  userId: string,
  opts?: { jti?: string; preferredRole?: string }
): string {
  const payload: Record<string, unknown> = {
    sub: userId,
    tokenType: 'mfa_challenge',
  };
  if (opts?.jti) payload.jti = opts.jti;
  if (opts?.preferredRole) payload.preferredRole = opts.preferredRole;
  return jwt.sign(payload, getJwtSecret(), { algorithm: 'HS256', expiresIn: '5m' });
}

export function verifyMfaChallengePayload(token: string): MfaChallengePayload | null {
  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as {
      sub?: string;
      tokenType?: string;
      jti?: string;
      preferredRole?: string;
    };
    if (payload.tokenType !== 'mfa_challenge' || typeof payload.sub !== 'string' || !payload.sub) {
      return null;
    }
    return {
      userId: payload.sub,
      jti: typeof payload.jti === 'string' && payload.jti ? payload.jti : undefined,
      preferredRole:
        typeof payload.preferredRole === 'string' && payload.preferredRole
          ? payload.preferredRole
          : undefined,
    };
  } catch {
    return null;
  }
}

export function verifyMfaChallengeToken(token: string): string | null {
  return verifyMfaChallengePayload(token)?.userId ?? null;
}

export function authenticateMiddleware(db: Database.Database) {
  return (req: RequestWithActor, res: Response, next: NextFunction): void => {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({
        error: 'UNAUTHORIZED',
        messageAr: 'يرجى تسجيل الدخول بحساب جامعي موثق.',
        messageEn: 'Authentication required. Please sign in.',
      });
      return;
    }

    const token = authHeader.slice(7).trim();
    try {
      const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as {
        sub: string;
        activeRole?: RoleCode;
        tokenType?: string;
        tv?: number;
      };
      if (payload.tokenType !== 'access') {
        res.status(401).json({
          error: 'MFA_REQUIRED',
          messageAr: 'يتطلب استكمال التحقق الثنائي (MFA) لإصدار رمز الجلسة.',
          messageEn: 'MFA verification required before accessing protected resources.',
        });
        return;
      }
      if (isUserAccountSuspended(db, payload.sub)) {
        res.status(403).json({
          error: 'ACCOUNT_SUSPENDED',
          messageAr: 'تم تعليق هذا الحساب من قبل مدير النظام. يرجى مراجعة الإدارة.',
          messageEn: 'This account has been suspended by the System Administrator.',
        });
        return;
      }
      const actor = loadActorForUser(db, payload.sub, payload.activeRole);
      if (!actor) {
        res.status(401).json({
          error: 'INVALID_USER',
          messageAr: 'الحساب غير موجود.',
          messageEn: 'User account not found.',
        });
        return;
      }
      if (
        typeof payload.tv !== 'number' ||
        !Number.isInteger(payload.tv) ||
        payload.tv !== (actor.tokenVersion ?? 1)
      ) {
        res.status(401).json({
          error: 'TOKEN_REVOKED',
          messageAr: 'تم إنهاء صلاحية هذه الجلسة بعد تحديث كلمة المرور أو الصلاحيات، يرجى إعادة تسجيل الدخول.',
          messageEn: 'Session token has been revoked following a credential, MFA, or privilege update. Please sign in again.',
        });
        return;
      }
      req.actor = actor;
      next();
    } catch {
      res.status(401).json({
        error: 'INVALID_TOKEN',
        messageAr: 'انتهت صلاحية الجلسة، يرجى إعادة تسجيل الدخول.',
        messageEn: 'Invalid or expired session token.',
      });
    }
  };
}

export function resolveOptionalActor(
  db: Database.Database,
  authHeader?: string
): AuthenticatedActor | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return null;
  }
  const token = authHeader.slice(7).trim();
  if (!token) return null;
  try {
    const payload = jwt.verify(token, getJwtSecret(), { algorithms: ['HS256'] }) as {
      sub: string;
      activeRole?: RoleCode;
      tokenType?: string;
      tv?: number;
    };
    if (payload.tokenType !== 'access') return null;
    if (isUserAccountSuspended(db, payload.sub)) return null;
    const actor = loadActorForUser(db, payload.sub, payload.activeRole);
    if (
      !actor ||
      typeof payload.tv !== 'number' ||
      !Number.isInteger(payload.tv) ||
      payload.tv !== (actor.tokenVersion ?? 1)
    ) {
      return null;
    }
    return actor;
  } catch {
    return null;
  }
}

export function checkRbacAndScope(
  actor: AuthenticatedActor,
  method: string,
  allowedRoles: RoleCode[],
  requiredScope?: {
    level: ScopeLevel;
    targetId: string;
  },
  requiredPermission?: string,
  options?: {
    allowQaWorkspaceMutation?: boolean;
  }
): { allowed: true } | { allowed: false; status: number; code: string; messageAr: string; messageEn: string } {
  // 1. Strict Read-Only enforcement for QUALITY_ASSURANCE_OFFICER or read-only custom roles (except dedicated QA workspace when opted in)
  if (
    isReadOnlyActor(actor) &&
    method.toUpperCase() !== 'GET' &&
    !options?.allowQaWorkspaceMutation
  ) {
    return {
      allowed: false,
      status: 403,
      code: 'QA_READ_ONLY',
      messageAr: 'مراقب الجودة والاعتماد مقيد بصلاحية القراءة فقط (403 Forbidden).',
      messageEn: 'Quality Assurance Officer has strict read-only access across all academic, financial, and admin endpoints.',
    };
  }

  const nowMs = Date.now();

  // 2. Strict Active-Role Membership & Expiration Verification (checked BEFORE ALLOW overrides)
  const activeRoleRecord = actor.roles.find((r) => r.roleCode === actor.activeRole);
  if (!activeRoleRecord) {
    return {
      allowed: false,
      status: 403,
      code: 'FORBIDDEN_ROLE',
      messageAr: 'الدور النشط غير مسند لهذا الحساب.',
      messageEn: `Active role ${actor.activeRole} is not assigned to this user.`,
    };
  }

  const activeRoleUnexpired =
    !activeRoleRecord.expiresAt || new Date(activeRoleRecord.expiresAt).getTime() > nowMs;
  if (!activeRoleUnexpired) {
    return {
      allowed: false,
      status: 403,
      code: 'TEMPORARY_ROLE_EXPIRED',
      messageAr: 'انتهت الصلاحية الزمنية للدور النشط / عضوية اللجنة المؤقتة (expiresAt) — مرفوض بـ 403.',
      messageEn: 'Active role or temporary committee appointment has expired (403 Forbidden).',
    };
  }

  // 3. Explicit Per-User Permission Revocation / Grant Override (DENY strictly overrides ALLOW)
  let grantedByExplicitOverride = false;
  if (requiredPermission) {
    const matchingOverrides = (actor.permissionOverrides ?? []).filter(
      (ov) =>
        ov.permissionCode === requiredPermission &&
        (!ov.expiresAt || new Date(ov.expiresAt).getTime() > nowMs)
    );
    if (matchingOverrides.some((ov) => ov.effect === 'DENY')) {
      return {
        allowed: false,
        status: 403,
        code: 'PERMISSION_REVOKED',
        messageAr: `تم تقييد وسحب الصلاحية (${requiredPermission}) من حسابك من قبل مدير النظام.`,
        messageEn: `Permission (${requiredPermission}) has been explicitly revoked for your account.`,
      };
    }
    if (!isReadOnlyActor(actor) && matchingOverrides.some((ov) => ov.effect === 'ALLOW')) {
      grantedByExplicitOverride = true;
    }
  }

  // 4. Active Role Authorization (ALLOW overrides NEVER bypass role eligibility boundaries)
  const effectiveRoleForScope = getEffectiveRoleCode(actor);
  const matchesActiveRole =
    allowedRoles.includes(activeRoleRecord.roleCode) ||
    Boolean(
      activeRoleRecord.baseRoleCode &&
        allowedRoles.includes(activeRoleRecord.baseRoleCode as RoleCode)
    );

  if (!matchesActiveRole) {
    const isCustomStandaloneRole = !BUILT_IN_ROLE_SET.has(actor.activeRole);
    if (
      !(
        isCustomStandaloneRole &&
        requiredPermission &&
        ((Array.isArray(actor.effectivePermissions) &&
          actor.effectivePermissions.includes(requiredPermission)) ||
          grantedByExplicitOverride)
      )
    ) {
      return {
        allowed: false,
        status: 403,
        code: 'FORBIDDEN_ROLE',
        messageAr: 'ليس لديك الصلاحية اللائحية لتنفيذ هذا الإجراء بالدور النشط الحالي.',
        messageEn: `Active role ${actor.activeRole} is not authorized for this action.`,
      };
    }
  }

  if (
    requiredPermission &&
    !grantedByExplicitOverride &&
    Array.isArray(actor.effectivePermissions) &&
    !actor.effectivePermissions.includes(requiredPermission)
  ) {
    return {
      allowed: false,
      status: 403,
      code: 'PERMISSION_REVOKED',
      messageAr: `الصلاحية (${requiredPermission}) غير ممنوحة حالياً لهذا الدور أو تم سحبها من الإعدادات.`,
      messageEn: `Required permission (${requiredPermission}) is not active for this role or user.`,
    };
  }

  // 5. Hierarchical Data Scoping
  if (requiredScope && !UNIVERSITY_BYPASS_ROLES.has(effectiveRoleForScope)) {
    const hasExactScope = actor.scopes.some(
      (s) =>
        (s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq') ||
        (s.scopeLevel === requiredScope.level && s.targetId === requiredScope.targetId)
    );
    if (!hasExactScope) {
      return {
        allowed: false,
        status: 403,
        code: 'SCOPE_ISOLATION_VIOLATION',
        messageAr: 'انتهاك العزل الإداري: هذا السجل خارج النطاق الإداري المخصص لك.',
        messageEn: `Hierarchical scope isolation: access denied outside assigned ${requiredScope.level}.`,
      };
    }
  }

  return { allowed: true };
}

export function writeAuditLog(
  db: Database.Database,
  params: {
    userId: string;
    roleUsed: string;
    action: string;
    entityType: string;
    entityId: string;
    oldValues?: Record<string, unknown> | null;
    newValues?: Record<string, unknown> | null;
    decreeRef?: string | null;
    ipAddress?: string;
  }
): string {
  const id = `aud-${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO audit_logs (
      id, user_id, role_used, action, entity_type, entity_id,
      old_values, new_values, decree_ref, ip_address
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId,
    params.roleUsed,
    params.action,
    params.entityType,
    params.entityId,
    params.oldValues ? JSON.stringify(params.oldValues) : null,
    params.newValues ? JSON.stringify(params.newValues) : null,
    params.decreeRef ?? null,
    params.ipAddress ?? 'unknown'
  );
  return id;
}

export interface AdminResetUserPasswordResult {
  ok: true;
  status: 200;
  reset: true;
  userId: string;
  mode: 'SET_NEW' | 'CLEAR_TO_PORTAL';
  hasCustomPassword: boolean;
  messageAr: string;
  messageEn: string;
}

export interface AdminResetUserPasswordError {
  ok: false;
  status: number;
  error: string;
  code?: string;
  messageAr: string;
  messageEn: string;
}

export function resetUserPasswordByAdmin(
  db: Database.Database,
  params: {
    actor: AuthenticatedActor;
    targetUserId: string;
    mode?: unknown;
    newPassword?: unknown;
    passcode?: unknown;
    requirePrivilegedMfa: boolean;
    portalPasscodeConfigured: boolean;
    ipAddress?: string;
  }
): AdminResetUserPasswordResult | AdminResetUserPasswordError {
  const { actor, targetUserId, requirePrivilegedMfa, portalPasscodeConfigured, ipAddress } = params;

  const rbacCheck = checkRbacAndScope(
    actor,
    'POST',
    [RoleCode.SYSTEM_ADMIN],
    undefined,
    'SYSTEM_ADMIN_MANAGE'
  );
  if (!rbacCheck.allowed) {
    return {
      ok: false,
      status: rbacCheck.status,
      error: rbacCheck.code,
      code: rbacCheck.code,
      messageAr: rbacCheck.messageAr,
      messageEn: rbacCheck.messageEn,
    };
  }

  if (requirePrivilegedMfa && !actor.hasVerifiedMfa) {
    return {
      ok: false,
      status: 403,
      error: 'MFA_ENROLLMENT_REQUIRED',
      code: 'MFA_ENROLLMENT_REQUIRED',
      messageAr:
        'تتطلب سياسة الحوكمة تفعيل المصادقة الثنائية (MFA) قبل تنفيذ هذا الإجراء الحساس.',
      messageEn:
        'Security policy requires verified MFA enrollment before performing this privileged action.',
    };
  }

  const existingUser = db
    .prepare(
      'SELECT id, email, full_name_ar, full_name_en, password_hash FROM users WHERE id = ?'
    )
    .get(targetUserId) as
    | {
        id: string;
        email: string;
        full_name_ar: string;
        full_name_en: string;
        password_hash: string | null;
      }
    | undefined;
  if (!existingUser) {
    return {
      ok: false,
      status: 404,
      error: 'USER_NOT_FOUND',
      messageAr: 'المستخدم غير موجود.',
      messageEn: 'User not found.',
    };
  }

  const resetModeRaw =
    params.mode === undefined ? 'SET_NEW' : String(params.mode).trim().toUpperCase();
  if (resetModeRaw !== 'SET_NEW' && resetModeRaw !== 'CLEAR_TO_PORTAL') {
    return {
      ok: false,
      status: 400,
      error: 'INVALID_RESET_MODE',
      messageAr: 'وضع إعادة تعيين كلمة المرور غير صالح.',
      messageEn: 'Invalid password reset mode.',
    };
  }
  const resetMode = resetModeRaw as 'SET_NEW' | 'CLEAR_TO_PORTAL';

  let nextPasswordHash: string | null = null;
  if (resetMode === 'CLEAR_TO_PORTAL') {
    if (!portalPasscodeConfigured) {
      return {
        ok: false,
        status: 400,
        error: 'PORTAL_UNINITIALIZED',
        messageAr: 'لم يتم تهيئة رمز الدخول الموحد للمنظومة بعد.',
        messageEn: 'Portal passcode has not been initialized yet.',
      };
    }
    nextPasswordHash = null;
  } else {
    const candidateRaw =
      typeof params.newPassword === 'string'
        ? params.newPassword
        : typeof params.passcode === 'string'
          ? params.passcode
          : '';
    const trimmedPassword = candidateRaw.trim();
    if (trimmedPassword.length < 6) {
      return {
        ok: false,
        status: 400,
        error: 'WEAK_PASSCODE',
        messageAr: 'يجب أن لا تقل كلمة المرور الجديدة عن 6 أحرف.',
        messageEn: 'New password must be at least 6 characters.',
      };
    }
    if (trimmedPassword.length > 128) {
      return {
        ok: false,
        status: 400,
        error: 'PASSWORD_TOO_LONG',
        messageAr: 'كلمة المرور طويلة جداً (الحد الأقصى 128 حرفاً).',
        messageEn: 'Password exceeds maximum length of 128 characters.',
      };
    }
    nextPasswordHash = hashPasscode(trimmedPassword);
  }

  const hadCustomPassword = Boolean(existingUser.password_hash);
  const hasCustomPassword = resetMode !== 'CLEAR_TO_PORTAL';

  db.transaction(() => {
    db.prepare(
      'UPDATE users SET password_hash = ?, token_version = COALESCE(token_version, 1) + 1 WHERE id = ?'
    ).run(nextPasswordHash, targetUserId);
    writeAuditLog(db, {
      userId: actor.userId,
      roleUsed: actor.activeRole,
      action: 'ADMIN_RESET_USER_PASSWORD',
      entityType: 'User',
      entityId: targetUserId,
      oldValues: {
        email: existingUser.email,
        hadCustomPassword,
      },
      newValues: {
        email: existingUser.email,
        hasCustomPassword,
        resetMode,
        resetBySelf: targetUserId === actor.userId,
      },
      decreeRef: 'SYS-ADMIN-PASSWORD-RESET',
      ipAddress,
    });
  })();

  return {
    ok: true,
    status: 200,
    reset: true,
    userId: targetUserId,
    mode: resetMode,
    hasCustomPassword,
    messageAr: hasCustomPassword
      ? `تمت إعادة تعيين كلمة مرور الحساب (${existingUser.full_name_ar}) بنجاح.`
      : `تمت إعادة الحساب (${existingUser.full_name_ar}) لاستخدام رمز الدخول الموحد للمنظومة.`,
    messageEn: hasCustomPassword
      ? `Password has been reset for ${existingUser.full_name_en}.`
      : `Account (${existingUser.full_name_en}) reverted to use the configured portal passcode.`,
  };
}

// =============================================================================
// Segregation of Duties (SoD) Policy Matrices & Governance Validators
// =============================================================================

export const RESTRICTED_SYSTEM_ADMIN_PERMS = new Set<string>([
  'GRADE_ENTRY_SUBMIT',
  'GRADE_DEPT_APPROVE',
  'GRADE_COLLEGE_LOCK',
  'GRADE_REVIEW_OPEN',
  'GRADE_REVIEW_COMMIT',
  'LIFECYCLE_TRANSITION',
  'COMPREHENSIVE_EXAM_RECORD',
  'THESIS_PROPOSAL_MANAGE',
  'PERIODIC_REPORT_SUBMIT',
  'PLAGIARISM_CHECK_RECORD',
  'DEFENSE_COMMITTEE_FORM',
  'DEFENSE_VERDICT_RECORD',
  'FINANCE_HOLD_MANAGE',
  'COURSE_REGISTER',
  'STUDENT_ADMIT',
  'COURSE_CATALOG_MANAGE',
  'PUBLIC_ADMISSIONS_MANAGE',
  'STUDENT_REQUEST_SUBMIT',
  'STUDENT_REQUEST_RESOLVE',
  'OFFICIAL_REPORT_ISSUE',
  'STUDENT_DRAFT_REPORT_VIEW',
  'WHATSAPP_NOTIFY_DISPATCH',
  'ATTENDANCE_SESSION_MANAGE',
  'ATTENDANCE_CHECKIN',
  'ATTENDANCE_EXCUSE_RESOLVE',
  'GRADUATE_ARCHIVE_MANAGE',
  'FACULTY_ADMIN_DUTY_MANAGE',
  'ACADEMIC_TERM_MANAGE',
  'ACADEMIC_TERM_CLOSE_OVERRIDE',
  'ADVISING_MEETING_LOG',
  'QA_REPORTS_GENERATE',
  'QA_EVIDENCE_MANAGE',
  'QA_SURVEY_PUBLISH',
]);

export interface SoDValidationResult {
  ok: boolean;
  code?: 'SOD_ROLE_CONFLICT' | 'SOD_PERMISSION_CONFLICT' | 'SOD_OVERRIDE_CONFLICT';
  messageAr?: string;
  messageEn?: string;
  details?: string[];
}

const EXCLUSIVE_SOLO_BASE_ROLES = new Set<string>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.GRADUATE_STUDENT,
  RoleCode.FINANCE_OFFICER,
]);

const ROLE_INCOMPATIBILITY_PAIRS: Array<[string, string, string, string]> = [
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.COURSE_INSTRUCTOR,
    'لا يجوز الجمع بين عضوية لجنة المراجعة الموضوعية للدرجات ودور أستاذ المقرر.',
    'Cannot combine Grade Review Committee with Course Instructor.',
  ],
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.HEAD_OF_DEPARTMENT,
    'لا يجوز الجمع بين لجنة المراجعة الموضوعية للدرجات ودور رئيس القسم.',
    'Cannot combine Grade Review Committee with Head of Department.',
  ],
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    'لا يجوز الجمع بين لجنة المراجعة الموضوعية للدرجات ودور عميد الكلية.',
    'Cannot combine Grade Review Committee with College Dean.',
  ],
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    'لا يجوز الجمع بين لجنة المراجعة الموضوعية للدرجات ودور مدير الدراسات العليا بالجامعة.',
    'Cannot combine Grade Review Committee with University Graduate Director.',
  ],
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    'لا يجوز الجمع بين لجنة المراجعة الموضوعية للدرجات ودور وكيل الشؤون العلمية.',
    'Cannot combine Grade Review Committee with VP for Academic Affairs.',
  ],
  [
    RoleCode.GRADE_REVIEW_COMMITTEE,
    RoleCode.GRAD_REGISTRAR,
    'لا يجوز الجمع بين لجنة المراجعة الموضوعية للدرجات ودور مسجل الدراسات العليا.',
    'Cannot combine Grade Review Committee with Graduate Registrar.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.ACADEMIC_SUPERVISOR,
    'لا يجوز الجمع في نفس الحساب بين دور المشرف العلمي وعضوية لجنة المناقشة والحكم.',
    'Cannot combine Academic Supervisor and Thesis Defense Committee on the same user.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.HEAD_OF_DEPARTMENT,
    'لا يجوز الجمع بين لجنة المناقشة والحكم ودور رئيس القسم.',
    'Cannot combine Defense Committee with Head of Department.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    'لا يجوز الجمع بين لجنة المناقشة والحكم ودور عميد الكلية.',
    'Cannot combine Defense Committee with College Dean.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    'لا يجوز الجمع بين لجنة المناقشة والحكم ودور مدير الدراسات العليا بالجامعة.',
    'Cannot combine Defense Committee with University Graduate Director.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    'لا يجوز الجمع بين لجنة المناقشة والحكم ودور وكيل الشؤون العلمية.',
    'Cannot combine Defense Committee with VP for Academic Affairs.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.GRAD_REGISTRAR,
    'لا يجوز الجمع بين لجنة المناقشة والحكم ودور مسجل الدراسات العليا.',
    'Cannot combine Defense Committee with Graduate Registrar.',
  ],
  [
    RoleCode.DEFENSE_COMMITTEE,
    RoleCode.GRADE_REVIEW_COMMITTEE,
    'لا يجوز الجمع بين لجنتي المناقشة والمراجعة الموضوعية في حساب واحد.',
    'Cannot combine Defense Committee with Grade Review Committee.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.COURSE_INSTRUCTOR,
    'لا يجوز الجمع بين التسجيل/الوثائق الرسمية ورصد الدرجات (مسجل وأستاذ مقرر).',
    'Cannot combine Graduate Registrar with Course Instructor.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.HEAD_OF_DEPARTMENT,
    'لا يجوز الجمع بين التسجيل المركزي ورئاسة القسم العلمي.',
    'Cannot combine Graduate Registrar with Head of Department.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
    'لا يجوز الجمع بين التسجيل المركزي وعمادة الكلية.',
    'Cannot combine Graduate Registrar with College Dean.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.UNIVERSITY_GRAD_DIRECTOR,
    'لا يجوز الجمع بين التسجيل المركزي وإدارة الدراسات العليا بالجامعة.',
    'Cannot combine Graduate Registrar with University Graduate Director.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.UNIVERSITY_VP_ACADEMIC,
    'لا يجوز الجمع بين التسجيل المركزي ووكالة الشؤون العلمية.',
    'Cannot combine Graduate Registrar with VP for Academic Affairs.',
  ],
  [
    RoleCode.GRAD_REGISTRAR,
    RoleCode.ACADEMIC_SUPERVISOR,
    'لا يجوز الجمع بين دور المسجل والإشراف العلمي.',
    'Cannot combine Graduate Registrar with Academic Supervisor.',
  ],
];

export function validateRoleCombinationSoD(
  db: Database.Database,
  roleCodes: string[]
): SoDValidationResult {
  const uniqueRoles = Array.from(new Set(roleCodes.map((r) => String(r).trim()).filter(Boolean)));
  if (uniqueRoles.length <= 1) {
    return { ok: true };
  }

  const metaRows = db
    .prepare(
      `SELECT code, base_role_code, is_read_only
       FROM roles
       WHERE code IN (${uniqueRoles.map(() => '?').join(', ')})`
    )
    .all(...uniqueRoles) as {
    code: string;
    base_role_code: string | null;
    is_read_only: number;
  }[];

  const metaByCode = new Map(metaRows.map((r) => [r.code, r]));
  const effectiveByRole = new Map<string, { eff: string; isReadOnly: boolean }>();
  for (const rc of uniqueRoles) {
    const row = metaByCode.get(rc);
    const eff = row?.base_role_code || rc;
    const isReadOnly =
      eff === RoleCode.QUALITY_ASSURANCE_OFFICER || Number(row?.is_read_only ?? 0) === 1;
    effectiveByRole.set(rc, { eff, isReadOnly });
  }

  for (const [rc, info] of effectiveByRole.entries()) {
    if (info.isReadOnly) {
      return {
        ok: false,
        code: 'SOD_ROLE_CONFLICT',
        messageAr: `انتهاك مبدأ الفصل بين المهام (SoD): الدور الرقابي (${rc}) للقراءة فقط ولا يجوز دمجه مع أي دور تشغيلي آخر.`,
        messageEn: `Segregation of Duties violation: Read-only oversight role (${rc}) cannot be combined with any other role.`,
        details: uniqueRoles,
      };
    }
    if (EXCLUSIVE_SOLO_BASE_ROLES.has(info.eff)) {
      return {
        ok: false,
        code: 'SOD_ROLE_CONFLICT',
        messageAr: `انتهاك مبدأ الفصل بين المهام (SoD): الدور (${rc}) معزول وظيفياً ولا يجوز دمجه مع أي دور آخر في نفس الحساب.`,
        messageEn: `Segregation of Duties violation: Role (${rc}) must remain isolated and cannot be combined with other roles.`,
        details: uniqueRoles,
      };
    }
  }

  const effSet = new Set(Array.from(effectiveByRole.values()).map((v) => v.eff));
  for (const [roleA, roleB, msgAr, msgEn] of ROLE_INCOMPATIBILITY_PAIRS) {
    if (effSet.has(roleA) && effSet.has(roleB)) {
      return {
        ok: false,
        code: 'SOD_ROLE_CONFLICT',
        messageAr: `انتهاك مبدأ الفصل بين المهام (SoD): ${msgAr}`,
        messageEn: `Segregation of Duties violation: ${msgEn}`,
        details: [roleA, roleB],
      };
    }
  }

  return { ok: true };
}

const FINANCE_CONFLICTING_PERMS = new Set<string>([
  'GRADE_ENTRY_SUBMIT',
  'GRADE_DEPT_APPROVE',
  'GRADE_COLLEGE_LOCK',
  'GRADE_REVIEW_OPEN',
  'GRADE_REVIEW_COMMIT',
  'LIFECYCLE_TRANSITION',
  'COMPREHENSIVE_EXAM_RECORD',
  'THESIS_PROPOSAL_MANAGE',
  'PERIODIC_REPORT_SUBMIT',
  'PLAGIARISM_CHECK_RECORD',
  'DEFENSE_COMMITTEE_FORM',
  'DEFENSE_VERDICT_RECORD',
  'COURSE_REGISTER',
  'STUDENT_ADMIT',
  'COURSE_CATALOG_MANAGE',
  'PUBLIC_ADMISSIONS_MANAGE',
  'STUDENT_REQUEST_SUBMIT',
  'STUDENT_REQUEST_RESOLVE',
  'OFFICIAL_REPORT_ISSUE',
  'STUDENT_DRAFT_REPORT_VIEW',
  'ATTENDANCE_SESSION_MANAGE',
  'ATTENDANCE_CHECKIN',
  'ATTENDANCE_EXCUSE_RESOLVE',
  'GRADUATE_ARCHIVE_MANAGE',
  'ACADEMIC_TERM_MANAGE',
  'ACADEMIC_TERM_CLOSE_OVERRIDE',
  'SYSTEM_ADMIN_MANAGE',
]);

const STUDENT_SELF_SERVICE_PERMS = new Set<string>([
  'STUDENT_REQUEST_SUBMIT',
  'ATTENDANCE_CHECKIN',
  'STUDENT_DRAFT_REPORT_VIEW',
]);

const STAFF_OPERATIONAL_WRITE_PERMS = new Set<string>([
  'GRADE_ENTRY_SUBMIT',
  'GRADE_DEPT_APPROVE',
  'GRADE_COLLEGE_LOCK',
  'GRADE_REVIEW_OPEN',
  'GRADE_REVIEW_COMMIT',
  'LIFECYCLE_TRANSITION',
  'COMPREHENSIVE_EXAM_RECORD',
  'THESIS_PROPOSAL_MANAGE',
  'PERIODIC_REPORT_SUBMIT',
  'PLAGIARISM_CHECK_RECORD',
  'DEFENSE_COMMITTEE_FORM',
  'DEFENSE_VERDICT_RECORD',
  'FINANCE_HOLD_MANAGE',
  'STUDENT_ADMIT',
  'COURSE_CATALOG_MANAGE',
  'PUBLIC_ADMISSIONS_MANAGE',
  'STUDENT_REQUEST_RESOLVE',
  'OFFICIAL_REPORT_ISSUE',
  'ATTENDANCE_SESSION_MANAGE',
  'ATTENDANCE_EXCUSE_RESOLVE',
  'GRADUATE_ARCHIVE_MANAGE',
  'ACADEMIC_TERM_MANAGE',
  'ACADEMIC_TERM_CLOSE_OVERRIDE',
  'SYSTEM_ADMIN_MANAGE',
  'QA_EVIDENCE_MANAGE',
  'QA_SURVEY_PUBLISH',
]);

export function validatePermissionCombinationSoD(permissionCodes: string[]): SoDValidationResult {
  const permSet = new Set(permissionCodes.map((p) => String(p).trim()).filter(Boolean));

  // 1. Grading chain tiers cannot collapse into one role
  const gradeTiers = [
    'GRADE_ENTRY_SUBMIT',
    'GRADE_DEPT_APPROVE',
    'GRADE_COLLEGE_LOCK',
    'GRADE_REVIEW_COMMIT',
  ].filter((p) => permSet.has(p));
  if (gradeTiers.length > 1) {
    return {
      ok: false,
      code: 'SOD_PERMISSION_CONFLICT',
      messageAr: `تضارب في سلسلة اعتماد الدرجات: لا يجوز الجمع بين (${gradeTiers.join(' + ')}) في نفس الدور أو الحساب.`,
      messageEn: `Grading chain Segregation of Duties conflict: cannot combine (${gradeTiers.join(' + ')}).`,
      details: gradeTiers,
    };
  }

  // 2. Finance isolation
  if (permSet.has('FINANCE_HOLD_MANAGE')) {
    const conflict = Array.from(permSet).find((p) => FINANCE_CONFLICTING_PERMS.has(p));
    if (conflict) {
      return {
        ok: false,
        code: 'SOD_PERMISSION_CONFLICT',
        messageAr: `لا يجوز دمج الصلاحية المالية (FINANCE_HOLD_MANAGE) مع الصلاحية الأكاديمية/الإدارية (${conflict}).`,
        messageEn: `Financial privilege (FINANCE_HOLD_MANAGE) cannot be combined with (${conflict}).`,
        details: ['FINANCE_HOLD_MANAGE', conflict],
      };
    }
  }

  // 3. Defense committee independence from supervision/formation
  if (permSet.has('DEFENSE_VERDICT_RECORD')) {
    const defenseConflicts = [
      'PERIODIC_REPORT_SUBMIT',
      'THESIS_PROPOSAL_MANAGE',
      'PLAGIARISM_CHECK_RECORD',
      'DEFENSE_COMMITTEE_FORM',
    ].filter((p) => permSet.has(p));
    if (defenseConflicts.length > 0) {
      return {
        ok: false,
        code: 'SOD_PERMISSION_CONFLICT',
        messageAr: `تضارب في استقلالية لجنة المناقشة: لا يجوز الجمع بين (DEFENSE_VERDICT_RECORD) و(${defenseConflicts.join(', ')}).`,
        messageEn: `Defense Committee independence conflict: cannot combine DEFENSE_VERDICT_RECORD with (${defenseConflicts.join(', ')}).`,
        details: ['DEFENSE_VERDICT_RECORD', ...defenseConflicts],
      };
    }
  }

  // 4. Student self-service vs staff operational execution
  const studentPerms = Array.from(permSet).filter((p) => STUDENT_SELF_SERVICE_PERMS.has(p));
  if (studentPerms.length > 0) {
    const staffConflict = Array.from(permSet).find((p) => STAFF_OPERATIONAL_WRITE_PERMS.has(p));
    if (staffConflict) {
      return {
        ok: false,
        code: 'SOD_PERMISSION_CONFLICT',
        messageAr: `لا يجوز الجمع بين صلاحيات الطالب الذاتية (${studentPerms.join(', ')}) وصلاحيات الكادر التنفيذية (${staffConflict}).`,
        messageEn: `Cannot combine student self-service permissions (${studentPerms.join(', ')}) with staff permissions (${staffConflict}).`,
        details: [...studentPerms, staffConflict],
      };
    }
  }

  // 5. System Admin separation
  if (permSet.has('SYSTEM_ADMIN_MANAGE')) {
    const adminConflict = Array.from(permSet).find((p) => RESTRICTED_SYSTEM_ADMIN_PERMS.has(p));
    if (adminConflict) {
      return {
        ok: false,
        code: 'SOD_PERMISSION_CONFLICT',
        messageAr: `انتهاك فصل الصلاحيات: لا يجوز دمج إدارة النظام (SYSTEM_ADMIN_MANAGE) مع الصلاحية التشغيلية (${adminConflict}).`,
        messageEn: `System Admin Segregation of Duties violation: cannot combine SYSTEM_ADMIN_MANAGE with (${adminConflict}).`,
        details: ['SYSTEM_ADMIN_MANAGE', adminConflict],
      };
    }
  }

  return { ok: true };
}

export function validateUserOverrideCompatibility(
  db: Database.Database,
  roleCodes: string[],
  overrides: Array<{ permissionCode: string; effect: 'ALLOW' | 'DENY' }>
): SoDValidationResult {
  const activeAllowPerms = overrides
    .filter((o) => o.effect === 'ALLOW')
    .map((o) => String(o.permissionCode).trim())
    .filter(Boolean);

  if (activeAllowPerms.length === 0) {
    return { ok: true };
  }

  const uniqueRoles = Array.from(new Set(roleCodes.map((r) => String(r).trim()).filter(Boolean)));
  if (uniqueRoles.length === 0) {
    return {
      ok: false,
      code: 'SOD_OVERRIDE_CONFLICT',
      messageAr: 'لا يمكن منح استثناءات صلاحية لحساب بلا أدوار مسندة.',
      messageEn: 'Cannot grant ALLOW overrides to an account with no assigned roles.',
    };
  }

  const roleRows = db
    .prepare(
      `SELECT code, base_role_code, is_read_only
       FROM roles
       WHERE code IN (${uniqueRoles.map(() => '?').join(', ')})`
    )
    .all(...uniqueRoles) as {
    code: string;
    base_role_code: string | null;
    is_read_only: number;
  }[];

  const effSet = new Set(roleRows.map((r) => r.base_role_code || r.code));
  const hasReadOnlyRole = roleRows.some(
    (r) =>
      Number(r.is_read_only) === 1 ||
      (r.base_role_code || r.code) === RoleCode.QUALITY_ASSURANCE_OFFICER
  );

  if (hasReadOnlyRole) {
    return {
      ok: false,
      code: 'SOD_OVERRIDE_CONFLICT',
      messageAr: 'لا يجوز منح أي استثناء ALLOW لدور رقابي مخصص للقراءة فقط (QA).',
      messageEn: 'ALLOW overrides cannot be granted to a read-only QA oversight role.',
      details: activeAllowPerms,
    };
  }

  if (effSet.has(RoleCode.SYSTEM_ADMIN)) {
    const restricted = activeAllowPerms.find((p) => RESTRICTED_SYSTEM_ADMIN_PERMS.has(p));
    if (restricted) {
      return {
        ok: false,
        code: 'SOD_OVERRIDE_CONFLICT',
        messageAr: `ممنوع: لا يمكن منح مدير النظام استثناء ALLOW للصلاحية الأكاديمية/المالية (${restricted}).`,
        messageEn: `Blocked: System Admin cannot receive an ALLOW override for (${restricted}).`,
        details: [restricted],
      };
    }
  }

  if (effSet.has(RoleCode.GRADUATE_STUDENT)) {
    const STUDENT_SAFE_ALLOW = new Set<string>([
      'COURSE_REGISTER',
      'STUDENT_REQUEST_SUBMIT',
      'STUDENT_DRAFT_REPORT_VIEW',
      'ATTENDANCE_CHECKIN',
      'PORTAL_NOTIFICATIONS_MANAGE',
    ]);
    const disallowed = activeAllowPerms.find((p) => !STUDENT_SAFE_ALLOW.has(p));
    if (disallowed) {
      return {
        ok: false,
        code: 'SOD_OVERRIDE_CONFLICT',
        messageAr: `ممنوع: لا يمكن منح حساب الطالب استثناء ALLOW للصلاحية التنفيذية (${disallowed}).`,
        messageEn: `Blocked: Graduate Student account cannot receive an ALLOW override for (${disallowed}).`,
        details: [disallowed],
      };
    }
  }

  if (effSet.has(RoleCode.FINANCE_OFFICER)) {
    const FINANCE_SAFE_ALLOW = new Set<string>([
      'FINANCE_HOLD_MANAGE',
      'PORTAL_NOTIFICATIONS_MANAGE',
    ]);
    const disallowed = activeAllowPerms.find((p) => !FINANCE_SAFE_ALLOW.has(p));
    if (disallowed) {
      return {
        ok: false,
        code: 'SOD_OVERRIDE_CONFLICT',
        messageAr: `ممنوع: لا يمكن منح مراقب الشؤون المالية استثناء ALLOW لصلاحية غير مالية (${disallowed}).`,
        messageEn: `Blocked: Finance Officer cannot receive an ALLOW override for non-financial permission (${disallowed}).`,
        details: [disallowed],
      };
    }
  }

  // Merge current baseline permissions of all assigned roles + ALLOW overrides and run permission SoD
  const basePermRows = db
    .prepare(
      `SELECT DISTINCT permission_code
       FROM role_permissions
       WHERE role_code IN (${uniqueRoles.map(() => '?').join(', ')})`
    )
    .all(...uniqueRoles) as { permission_code: string }[];

  const deniedSet = new Set(
    overrides.filter((o) => o.effect === 'DENY').map((o) => String(o.permissionCode).trim())
  );
  const combinedPerms = new Set(
    basePermRows.map((p) => p.permission_code).filter((p) => !deniedSet.has(p))
  );
  for (const allowPerm of activeAllowPerms) {
    combinedPerms.add(allowPerm);
  }

  const permSoD = validatePermissionCombinationSoD(Array.from(combinedPerms));
  if (!permSoD.ok) {
    return {
      ok: false,
      code: 'SOD_OVERRIDE_CONFLICT',
      messageAr: permSoD.messageAr,
      messageEn: permSoD.messageEn,
      details: permSoD.details,
    };
  }

  return { ok: true };
}


