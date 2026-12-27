import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  DepartmentLookup,
  FacultyCapacityType,
  FacultyDepartmentRef,
  FacultyManagedCourseRef,
  FacultyManagementWorkspaceResponse,
  FacultyMemberRecord,
  RoleCode,
  ScopeLevel,
} from '../../src/types/sis';
import {
  bumpUserTokenVersion,
  hashPasscode,
  MAX_PASSCODE_LENGTH,
  validateRoleCombinationSoD,
  writeAuditLog,
  type AuthenticatedActor,
} from '../auth';
import {
  getAcademicParameters,
  getFacultyEffectiveTeachingWorkload,
  TERMINAL_STUDENT_STATES,
} from './academic-params';
import { Decree501Error } from './decree501.service';

export const ALLOWED_FACULTY_ROLE_CODES: readonly RoleCode[] = [
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
];

const ALLOWED_FACULTY_ROLE_SET = new Set<string>(ALLOWED_FACULTY_ROLE_CODES);

const TEMPORARY_COMMITTEE_ROLES = new Set<RoleCode>([
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
]);

export const FACULTY_MANAGEMENT_VIEW_ROLES: readonly RoleCode[] = [
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
];

export const FACULTY_MANAGEMENT_MUTATE_ROLES: readonly RoleCode[] = [
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
];

export const FACULTY_COURSE_ASSIGN_ROLES: readonly RoleCode[] = [
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
];

const UNIVERSITY_WIDE_VIEW_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
]);

type ScopeFilter = {
  mode: 'ALL' | 'COLLEGE' | 'DEPARTMENT';
  collegeIds: Set<string>;
  departmentIds: Set<string>;
  allowedDeptIdSet: Set<string> | null;
};

export class FacultyManagementService {
  constructor(private readonly db: Database.Database) {}

  private resolveActorScope(actor: AuthenticatedActor, requireManage: boolean): ScopeFilter {
    const allowedSet = requireManage ? FACULTY_MANAGEMENT_MUTATE_ROLES : FACULTY_MANAGEMENT_VIEW_ROLES;
    const baseRole = actor.activeRoleMeta?.baseRoleCode as RoleCode | undefined;

    if (
      actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      baseRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      actor.activeRoleMeta?.isReadOnly
    ) {
      if (requireManage) {
        throw new Decree501Error(
          403,
          'QA_READ_ONLY',
          'صلاحية ضمان الجودة مقيدة بالقراءة فقط ولا يُسمح لها بإدارة أو تعديل ملفات أعضاء هيئة التدريس.',
          'Quality Assurance role is strictly read-only and cannot modify faculty records.'
        );
      }
    }

    const isRoleAllowed =
      allowedSet.includes(actor.activeRole) || (baseRole ? allowedSet.includes(baseRole) : false);
    if (!isRoleAllowed) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك الصلاحية اللائحية لإدارة سجل أعضاء هيئة التدريس.',
        `Role ${actor.activeRole} is not authorized to access faculty management.`
      );
    }

    const allDepartments = this.loadAllDepartments();

    if (
      UNIVERSITY_WIDE_VIEW_ROLES.has(actor.activeRole) ||
      (baseRole && UNIVERSITY_WIDE_VIEW_ROLES.has(baseRole)) ||
      actor.scopes.some(
        (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
      )
    ) {
      return {
        mode: 'ALL',
        collegeIds: new Set(),
        departmentIds: new Set(),
        allowedDeptIdSet: null,
      };
    }

    if (
      actor.activeRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
      baseRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR
    ) {
      const collegeIds = new Set(
        actor.scopes
          .filter((s) => s.scopeLevel === ScopeLevel.COLLEGE && s.targetId)
          .map((s) => s.targetId)
      );
      const allowedDeptIdSet = new Set(
        allDepartments.filter((d) => collegeIds.has(d.collegeId)).map((d) => d.id)
      );
      return {
        mode: 'COLLEGE',
        collegeIds,
        departmentIds: new Set(),
        allowedDeptIdSet,
      };
    }

    if (
      actor.activeRole === RoleCode.HEAD_OF_DEPARTMENT ||
      baseRole === RoleCode.HEAD_OF_DEPARTMENT
    ) {
      const departmentIds = new Set(
        actor.scopes
          .filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT && s.targetId)
          .map((s) => s.targetId)
      );
      return {
        mode: 'DEPARTMENT',
        collegeIds: new Set(),
        departmentIds,
        allowedDeptIdSet: new Set(departmentIds),
      };
    }

    throw new Decree501Error(
      403,
      'FORBIDDEN_ROLE',
      'ليس لديك الصلاحية اللائحية لإدارة سجل أعضاء هيئة التدريس.',
      `Role ${actor.activeRole} is not authorized.`
    );
  }

  private loadAllDepartments(): DepartmentLookup[] {
    const rows = this.db
      .prepare(
        `SELECT d.id, d.code, d.name_ar, d.name_en, d.college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         ORDER BY c.code ASC, d.code ASC`
      )
      .all() as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      nameAr: String(r.name_ar),
      nameEn: String(r.name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
    }));
  }

  private loadUserDepartments(userId: string): FacultyDepartmentRef[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id, d.name_ar, d.name_en, c.id as college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         WHERE d.id IN (
           SELECT target_id FROM user_scopes WHERE user_id = ? AND scope_level = 'DEPARTMENT'
           UNION
           SELECT department_id FROM courses WHERE instructor_user_id = ?
           UNION
           SELECT ap.department_id
           FROM supervisor_assignments sa
           JOIN theses t ON t.id = sa.thesis_id
           JOIN students s ON s.id = t.student_id
           JOIN academic_programs ap ON ap.id = s.program_id
           WHERE sa.supervisor_user_id = ?
           UNION
           SELECT crs.department_id
           FROM user_scopes us
           JOIN courses crs ON crs.id = us.target_id
           WHERE us.user_id = ? AND us.scope_level = 'COURSE'
         )
         ORDER BY c.code ASC, d.code ASC`
      )
      .all(userId, userId, userId, userId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      nameAr: String(r.name_ar),
      nameEn: String(r.name_en),
      collegeId: String(r.college_id),
      collegeNameAr: String(r.college_name_ar),
      collegeNameEn: String(r.college_name_en),
    }));
  }

  private isFacultyInActorScope(userId: string, scope: ScopeFilter): boolean {
    if (scope.mode === 'ALL' || !scope.allowedDeptIdSet) return true;

    const depts = this.loadUserDepartments(userId);
    if (depts.some((d) => scope.allowedDeptIdSet!.has(d.id))) {
      return true;
    }

    if (scope.mode === 'COLLEGE') {
      const explicitCollegeScopes = this.db
        .prepare(
          `SELECT target_id FROM user_scopes WHERE user_id = ? AND scope_level = 'COLLEGE'`
        )
        .all(userId) as Array<{ target_id: string }>;
      if (explicitCollegeScopes.some((s) => scope.collegeIds.has(String(s.target_id)))) {
        return true;
      }
    }

    return false;
  }

  private normalizeFacultyCapacity(input: unknown, fallback: FacultyCapacityType = 'PERMANENT'): FacultyCapacityType {
    if (input === undefined || input === null || String(input).trim() === '') return fallback;
    const norm = String(input).trim().toUpperCase();
    if (norm === 'COLLABORATING' || norm === 'PERMANENT' || norm === 'VISITING') {
      return norm;
    }
    throw new Decree501Error(
      400,
      'INVALID_FACULTY_CAPACITY',
      'صفة عضو هيئة التدريس يجب أن تكون: متعاون أو قار أو زائر.',
      'Faculty capacity must be COLLABORATING, PERMANENT, or VISITING.'
    );
  }

  private sanitizeOptionalText(input: unknown, maxLen = 140): string | null {
    if (input === undefined || input === null) return null;
    const trimmed = String(input).trim();
    if (!trimmed) return null;
    return trimmed.slice(0, maxLen);
  }

  private sanitizeBankAccountNo(input: unknown): string | null {
    if (input === undefined || input === null) return null;
    const trimmed = String(input).trim().replace(/\s+/g, '');
    if (!trimmed) return null;
    if (!/^[A-Za-z0-9-]{4,34}$/.test(trimmed)) {
      throw new Decree501Error(
        400,
        'INVALID_BANK_ACCOUNT',
        'صيغة رقم الحساب المصرفي غير صالحة (أرقام أو أحرف بطول 4 إلى 34 خانة).',
        'Invalid bank account number format (4-34 alphanumeric/hyphen characters).'
      );
    }
    return trimmed;
  }

  private buildFacultyMemberRecord(userId: string): FacultyMemberRecord {
    const u = this.db
      .prepare(
        `SELECT id, email, national_id, phone_number, full_name_ar, full_name_en,
                academic_rank_ar, academic_rank_en,
                academic_code, COALESCE(faculty_capacity, 'PERMANENT') as faculty_capacity,
                original_workplace_ar, original_workplace_en,
                bank_name, bank_branch, bank_account_no,
                COALESCE(is_active, 1) as is_active,
                CASE WHEN password_hash IS NOT NULL AND password_hash != '' THEN 1 ELSE 0 END as has_custom_password
         FROM users WHERE id = ?`
      )
      .get(userId) as Record<string, unknown> | undefined;

    if (!u) {
      throw new Decree501Error(
        404,
        'FACULTY_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    const roleRows = this.db
      .prepare('SELECT role_code, expires_at FROM user_roles WHERE user_id = ?')
      .all(userId) as Array<{ role_code: string; expires_at: string | null }>;
    const allRoles = Array.from(new Set(roleRows.map((r) => String(r.role_code))));
    const facultyRoles = allRoles.filter((rc) => ALLOWED_FACULTY_ROLE_SET.has(rc)) as RoleCode[];
    const facultyRoleExpirations: Record<string, string | null> = {};
    for (const rr of roleRows) {
      if (ALLOWED_FACULTY_ROLE_SET.has(String(rr.role_code))) {
        facultyRoleExpirations[String(rr.role_code)] = rr.expires_at ? String(rr.expires_at) : null;
      }
    }

    const departments = this.loadUserDepartments(userId);

    const courseRows = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.credits, c.is_remedial,
                d.id as department_id, d.name_ar as department_name_ar, d.name_en as department_name_en
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         WHERE c.instructor_user_id = ?
         ORDER BY c.code ASC`
      )
      .all(userId) as Record<string, unknown>[];

    const assignedCourses: FacultyManagedCourseRef[] = courseRows.map((c) => ({
      id: String(c.id),
      code: String(c.code),
      titleAr: String(c.title_ar),
      titleEn: String(c.title_en),
      credits: Number(c.credits),
      isRemedial: Number(c.is_remedial) === 1,
      departmentId: String(c.department_id),
      departmentNameAr: String(c.department_name_ar),
      departmentNameEn: String(c.department_name_en),
    }));

    const terminalPlaceholders = TERMINAL_STUDENT_STATES.map(() => '?').join(', ');
    const activeThesesRow = this.db
      .prepare(
        `SELECT COUNT(DISTINCT sa.thesis_id) as cnt
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         JOIN students s ON s.id = t.student_id
         WHERE sa.supervisor_user_id = ?
           AND s.current_state NOT IN (${terminalPlaceholders})`
      )
      .get(userId, ...TERMINAL_STUDENT_STATES) as { cnt: number };

    const academicParams = getAcademicParameters(this.db);
    const workload = getFacultyEffectiveTeachingWorkload(this.db, userId);

    return {
      id: String(u.id),
      email: String(u.email),
      nationalId: String(u.national_id),
      phoneNumber: u.phone_number ? String(u.phone_number) : '',
      fullNameAr: String(u.full_name_ar),
      fullNameEn: String(u.full_name_en),
      academicRankAr: String(u.academic_rank_ar || ''),
      academicRankEn: String(u.academic_rank_en || ''),
      academicCode: u.academic_code ? String(u.academic_code) : null,
      facultyCapacity: this.normalizeFacultyCapacity(u.faculty_capacity, 'PERMANENT'),
      originalWorkplaceAr: u.original_workplace_ar ? String(u.original_workplace_ar) : null,
      originalWorkplaceEn: u.original_workplace_en ? String(u.original_workplace_en) : null,
      bankName: u.bank_name ? String(u.bank_name) : null,
      bankBranch: u.bank_branch ? String(u.bank_branch) : null,
      bankAccountNo: u.bank_account_no ? String(u.bank_account_no) : null,
      isActive: Number(u.is_active) === 1,
      hasCustomPassword: Number(u.has_custom_password) === 1,
      facultyRoles,
      facultyRoleExpirations,
      allRoles,
      departments,
      departmentIds: departments.map((d) => d.id),
      assignedCourses,
      activeSupervisedCount: Number(activeThesesRow?.cnt ?? 0),
      activeAdminDutiesCount: workload.activeDutiesCount,
      adminCourseEquivalentLoad: workload.adminCourseEquivalentLoad,
      effectiveTeachingLoad: workload.effectiveTeachingLoad,
      maxCoursesPerLecturer: academicParams.maxCoursesPerLecturer,
      maxConcurrentSupervisedStudents: academicParams.maxConcurrentSupervisedStudents,
    };
  }

  private resolveTemporaryRoleExpirations(
    facultyRoles: RoleCode[],
    inputExpirations?: Record<string, string | null>,
    existingExpirations?: Map<string, string | null>
  ): Map<RoleCode, string | null> {
    const out = new Map<RoleCode, string | null>();
    const nowMs = Date.now();
    for (const rc of facultyRoles) {
      if (!TEMPORARY_COMMITTEE_ROLES.has(rc)) {
        out.set(rc, null);
        continue;
      }
      const rawProvided =
        inputExpirations && Object.prototype.hasOwnProperty.call(inputExpirations, rc)
          ? inputExpirations[rc]
          : undefined;
      const candidateRaw =
        rawProvided !== undefined
          ? rawProvided
          : existingExpirations?.get(rc) ?? null;

      if (!candidateRaw || typeof candidateRaw !== 'string' || !candidateRaw.trim()) {
        throw new Decree501Error(
          400,
          'COMMITTEE_EXPIRY_REQUIRED',
          `الدور المؤقت (${rc}) يتطلب تحديد تاريخ انتهاء صلاحية مستقبلي (expiresAt).`,
          `Temporary committee role (${rc}) requires a future expiration date (expiresAt).`
        );
      }

      const trimmed = candidateRaw.trim();
      const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T23:59:59Z` : trimmed;
      const parsedMs = Date.parse(iso);
      if (!Number.isFinite(parsedMs) || parsedMs <= nowMs) {
        throw new Decree501Error(
          400,
          'COMMITTEE_EXPIRY_REQUIRED',
          `تاريخ انتهاء صلاحية الدور المؤقت (${rc}) غير صالح أو منقضي؛ يجب اختيار تاريخ مستقبلي.`,
          `Expiration date for temporary role (${rc}) must be a valid future date.`
        );
      }
      out.set(rc, new Date(parsedMs).toISOString());
    }
    return out;
  }

  private normalizeFacultyRoles(rolesInput: unknown): RoleCode[] {
    if (!Array.isArray(rolesInput) || rolesInput.length === 0) {
      throw new Decree501Error(
        400,
        'FACULTY_ROLES_REQUIRED',
        'يجب تحديد دور أكاديمي واحد على الأقل لعضو هيئة التدريس.',
        'At least one academic faculty role must be selected.'
      );
    }

    const cleaned: RoleCode[] = [];
    for (const raw of rolesInput) {
      const code = String(raw ?? '').trim().toUpperCase();
      if (!code) continue;
      if (!ALLOWED_FACULTY_ROLE_SET.has(code)) {
        throw new Decree501Error(
          403,
          'SEPARATION_OF_POWERS_VIOLATION',
          `فصل السلطات: لا يُسمح بمنح الدور (${code}) عبر شاشة إدارة أعضاء هيئة التدريس.`,
          `Separation of Powers: Role (${code}) cannot be assigned via Faculty Management.`
        );
      }
      if (!cleaned.includes(code as RoleCode)) {
        cleaned.push(code as RoleCode);
      }
    }

    if (cleaned.length === 0) {
      throw new Decree501Error(
        400,
        'FACULTY_ROLES_REQUIRED',
        'يجب تحديد دور أكاديمي واحد على الأقل لعضو هيئة التدريس.',
        'At least one academic faculty role must be selected.'
      );
    }

    return cleaned;
  }

  private validateAndResolveDepartmentIds(
    departmentIdsInput: unknown,
    scope: ScopeFilter,
    requireAtLeastOne: boolean
  ): string[] {
    const ids = Array.isArray(departmentIdsInput)
      ? Array.from(
          new Set(
            departmentIdsInput
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim())
          )
        )
      : [];

    if (requireAtLeastOne && ids.length === 0) {
      throw new Decree501Error(
        400,
        'DEPARTMENT_REQUIRED',
        'يجب ربط عضو هيئة التدريس بقسم علمي واحد على الأقل.',
        'At least one academic department must be assigned.'
      );
    }

    const allDepts = new Map(this.loadAllDepartments().map((d) => [d.id, d]));
    for (const deptId of ids) {
      if (!allDepts.has(deptId)) {
        throw new Decree501Error(
          404,
          'DEPARTMENT_NOT_FOUND',
          `القسم العلمي (${deptId}) غير موجود.`,
          `Department (${deptId}) was not found.`
        );
      }
      if (scope.allowedDeptIdSet && !scope.allowedDeptIdSet.has(deptId)) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: لا يمكنك تعيين عضو هيئة تدريس لقسم علمي خارج نطاقك الإداري.',
          'Scope Isolation: Cannot assign a faculty member to a department outside your administrative scope.'
        );
      }
    }

    return ids;
  }

  private validatePasscode(passcode: unknown): string | null {
    const raw = typeof passcode === 'string' ? passcode.trim() : '';
    if (!raw) return null;
    if (raw.length < 6) {
      throw new Decree501Error(
        400,
        'WEAK_PASSCODE',
        'يجب ألا يقل رمز الدخول عن 6 أحرف.',
        'Passcode must be at least 6 characters.'
      );
    }
    if (raw.length > MAX_PASSCODE_LENGTH) {
      throw new Decree501Error(
        400,
        'PASSWORD_TOO_LONG',
        `كلمة المرور طويلة جداً (الحد الأقصى ${MAX_PASSCODE_LENGTH} حرفاً).`,
        `Password exceeds maximum length of ${MAX_PASSCODE_LENGTH} characters.`
      );
    }
    return hashPasscode(raw);
  }

  listWorkspace(params: {
    actor: AuthenticatedActor;
    departmentId?: string;
    rank?: string;
    role?: string;
    status?: string;
    q?: string;
  }): FacultyManagementWorkspaceResponse {
    const scope = this.resolveActorScope(params.actor, false);
    const academicParams = getAcademicParameters(this.db);

    const allDepartments = this.loadAllDepartments();
    const visibleDepartments = scope.allowedDeptIdSet
      ? allDepartments.filter((d) => scope.allowedDeptIdSet!.has(d.id))
      : allDepartments;

    const allCourseRows = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.credits, c.is_remedial,
                c.department_id, c.instructor_user_id,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                u.full_name_ar as instructor_name_ar, u.full_name_en as instructor_name_en
         FROM courses c
         JOIN departments d ON d.id = c.department_id
         LEFT JOIN users u ON u.id = c.instructor_user_id
         WHERE COALESCE(c.is_archived, 0) = 0
         ORDER BY d.code ASC, c.code ASC`
      )
      .all() as Record<string, unknown>[];

    const visibleCourses: FacultyManagedCourseRef[] = allCourseRows
      .filter((c) => !scope.allowedDeptIdSet || scope.allowedDeptIdSet.has(String(c.department_id)))
      .map((c) => ({
        id: String(c.id),
        code: String(c.code),
        titleAr: String(c.title_ar),
        titleEn: String(c.title_en),
        credits: Number(c.credits),
        isRemedial: Number(c.is_remedial) === 1,
        departmentId: String(c.department_id),
        departmentNameAr: String(c.department_name_ar),
        departmentNameEn: String(c.department_name_en),
        instructorUserId: c.instructor_user_id ? String(c.instructor_user_id) : null,
        instructorNameAr: c.instructor_name_ar ? String(c.instructor_name_ar) : null,
        instructorNameEn: c.instructor_name_en ? String(c.instructor_name_en) : null,
      }));

    // Load all users holding any faculty role or assigned to courses/supervision/admin duties
    const candidateRows = this.db
      .prepare(
        `SELECT DISTINCT u.id
         FROM users u
         WHERE u.id IN (
           SELECT user_id FROM user_roles
           WHERE role_code IN ('COURSE_INSTRUCTOR', 'ACADEMIC_SUPERVISOR', 'DEFENSE_COMMITTEE', 'GRADE_REVIEW_COMMITTEE')
           UNION
           SELECT DISTINCT instructor_user_id FROM courses WHERE instructor_user_id IS NOT NULL
           UNION
           SELECT DISTINCT supervisor_user_id FROM supervisor_assignments
           UNION
           SELECT DISTINCT user_id FROM faculty_admin_duties
         )
         ORDER BY u.full_name_ar ASC`
      )
      .all() as Array<{ id: string }>;

    const deptFilter = params.departmentId?.trim() || '';
    const rankFilter = params.rank?.trim().toLowerCase() || '';
    const roleFilter = params.role?.trim().toUpperCase() || '';
    const statusFilter = (params.status?.trim().toUpperCase() || 'ALL') as
      | 'ALL'
      | 'ACTIVE'
      | 'INACTIVE';
    const query = params.q?.trim().toLowerCase() || '';

    const faculty: FacultyMemberRecord[] = [];
    for (const row of candidateRows) {
      const uid = String(row.id);
      if (!this.isFacultyInActorScope(uid, scope)) continue;

      const record = this.buildFacultyMemberRecord(uid);
      if (record.allRoles.includes(RoleCode.GRADUATE_STUDENT) && record.facultyRoles.length === 0) {
        continue;
      }

      if (deptFilter && !record.departmentIds.includes(deptFilter)) continue;
      if (
        rankFilter &&
        !record.academicRankAr.toLowerCase().includes(rankFilter) &&
        !record.academicRankEn.toLowerCase().includes(rankFilter)
      ) {
        continue;
      }
      if (roleFilter && !record.facultyRoles.includes(roleFilter as RoleCode)) continue;
      if (statusFilter === 'ACTIVE' && !record.isActive) continue;
      if (statusFilter === 'INACTIVE' && record.isActive) continue;
      if (query) {
        const hay = [
          record.fullNameAr,
          record.fullNameEn,
          record.email,
          record.nationalId,
          record.phoneNumber,
          record.academicRankAr,
          record.academicRankEn,
          record.academicCode || '',
          record.originalWorkplaceAr || '',
          record.originalWorkplaceEn || '',
          record.bankName || '',
          record.bankAccountNo || '',
          ...record.departments.map((d) => `${d.nameAr} ${d.nameEn}`),
          ...record.assignedCourses.map((c) => `${c.code} ${c.titleAr} ${c.titleEn}`),
        ]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(query)) continue;
      }

      faculty.push(record);
    }

    const baseRole = params.actor.activeRoleMeta?.baseRoleCode as RoleCode | undefined;
    const isReadOnly =
      params.actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      baseRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      Boolean(params.actor.activeRoleMeta?.isReadOnly);

    const effRole = (baseRole || params.actor.activeRole) as RoleCode;
    const isSysAdminActor = !isReadOnly && effRole === RoleCode.SYSTEM_ADMIN;
    const canManage =
      !isReadOnly &&
      (FACULTY_MANAGEMENT_MUTATE_ROLES.includes(params.actor.activeRole) ||
        Boolean(baseRole && FACULTY_MANAGEMENT_MUTATE_ROLES.includes(baseRole)));

    return {
      canManage,
      canCreateFaculty: isSysAdminActor,
      canManageStatus: isSysAdminActor,
      canManagePasscode: isSysAdminActor,
      canEditProfile: canManage,
      canAssignCourses: !isReadOnly && FACULTY_COURSE_ASSIGN_ROLES.includes(effRole),
      isReadOnly,
      faculty,
      departments: visibleDepartments,
      courses: visibleCourses,
      limits: {
        maxCoursesPerLecturer: academicParams.maxCoursesPerLecturer,
        maxConcurrentSupervisedStudents: academicParams.maxConcurrentSupervisedStudents,
      },
      allowedFacultyRoles: [...ALLOWED_FACULTY_ROLE_CODES],
    };
  }

  createFacultyMember(params: {
    actor: AuthenticatedActor;
    email: string;
    nationalId: string;
    phoneNumber?: string | null;
    fullNameAr: string;
    fullNameEn: string;
    academicRankAr: string;
    academicRankEn: string;
    academicCode?: string | null;
    facultyCapacity?: FacultyCapacityType | string;
    originalWorkplaceAr?: string | null;
    originalWorkplaceEn?: string | null;
    bankName?: string | null;
    bankBranch?: string | null;
    bankAccountNo?: string | null;
    facultyRoles: string[];
    roleExpirations?: Record<string, string | null>;
    departmentIds: string[];
    assignedCourseIds?: string[];
    passcode?: string;
    isActive?: boolean;
    ipAddress?: string;
  }): FacultyMemberRecord {
    const scope = this.resolveActorScope(params.actor, true);
    const actorEffRole = (params.actor.activeRoleMeta?.baseRoleCode || params.actor.activeRole) as RoleCode;
    if (actorEffRole !== RoleCode.SYSTEM_ADMIN) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: إنشاء حسابات المستخدمين الجدد وكلمات المرور محصور بمدير النظام فقط (SYSTEM_ADMIN).',
        'Separation of Powers: Creating new user accounts & credentials is restricted strictly to SYSTEM_ADMIN.'
      );
    }

    const email = String(params.email ?? '').trim().toLowerCase();
    const nationalId = String(params.nationalId ?? '').trim();
    const phoneNumber = typeof params.phoneNumber === 'string' ? params.phoneNumber.trim() || null : null;
    const fullNameAr = String(params.fullNameAr ?? '').trim();
    const fullNameEn = String(params.fullNameEn ?? '').trim();
    const academicRankAr = String(params.academicRankAr ?? '').trim();
    const academicRankEn = String(params.academicRankEn ?? '').trim();
    const academicCode = this.sanitizeOptionalText(params.academicCode, 40);
    const facultyCapacity = this.normalizeFacultyCapacity(params.facultyCapacity, 'PERMANENT');
    const originalWorkplaceAr = this.sanitizeOptionalText(params.originalWorkplaceAr, 160);
    const originalWorkplaceEn = this.sanitizeOptionalText(params.originalWorkplaceEn, 160);
    const bankName = this.sanitizeOptionalText(params.bankName, 100);
    const bankBranch = this.sanitizeOptionalText(params.bankBranch, 100);
    const bankAccountNo = this.sanitizeBankAccountNo(params.bankAccountNo);

    if (!email || !nationalId || !fullNameAr || !fullNameEn || !academicRankAr || !academicRankEn) {
      throw new Decree501Error(
        400,
        'MISSING_FACULTY_FIELDS',
        'يرجى استيفاء جميع الحقول الأساسية: الاسم بالعربية والإنجليزية، البريد الإلكتروني، الرقم الوطني، والدرجة العلمية.',
        'Missing required faculty profile fields (Arabic/English name, email, national ID, academic rank).'
      );
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      throw new Decree501Error(
        400,
        'INVALID_EMAIL',
        'صيغة البريد الإلكتروني غير صحيحة.',
        'Invalid email format.'
      );
    }

    const facultyRoles = this.normalizeFacultyRoles(params.facultyRoles);
    const sodCheck = validateRoleCombinationSoD(this.db, facultyRoles);
    if (!sodCheck.ok) {
      throw new Decree501Error(409, sodCheck.code!, sodCheck.messageAr!, sodCheck.messageEn!);
    }
    const roleExpiryMap = this.resolveTemporaryRoleExpirations(facultyRoles, params.roleExpirations);
    const departmentIds = this.validateAndResolveDepartmentIds(params.departmentIds, scope, true);
    const passwordHash = this.validatePasscode(params.passcode);
    const activeFlag = params.isActive === false ? 0 : 1;

    const assignedCourseIds = Array.isArray(params.assignedCourseIds)
      ? Array.from(
          new Set(
            params.assignedCourseIds
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim())
          )
        )
      : [];

    if (assignedCourseIds.length > 0) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: لا يُسمح لمدير النظام بإسناد المقررات التدريسية أثناء إنشاء الحساب؛ يتم الإسناد عبر رئيس القسم أو العميد.',
        'Separation of Powers: SYSTEM_ADMIN cannot assign teaching courses during account creation; assign courses via HOD or Dean.'
      );
    }

    const acadParams = getAcademicParameters(this.db);
    if (assignedCourseIds.length > acadParams.maxCoursesPerLecturer) {
      throw new Decree501Error(
        409,
        'LECTURER_COURSE_LIMIT_EXCEEDED',
        `تجاوز عدد المقررات المسندة الحد الأقصى المسموح به (${assignedCourseIds.length}/${acadParams.maxCoursesPerLecturer}).`,
        `Assigned courses (${assignedCourseIds.length}) exceed maximum allowed cap (${acadParams.maxCoursesPerLecturer}).`
      );
    }

    for (const cid of assignedCourseIds) {
      const courseRow = this.db
        .prepare('SELECT id, department_id FROM courses WHERE id = ?')
        .get(cid) as { id: string; department_id: string } | undefined;
      if (!courseRow) {
        throw new Decree501Error(
          404,
          'COURSE_NOT_FOUND',
          `المقرر (${cid}) غير موجود.`,
          `Course (${cid}) not found.`
        );
      }
      if (scope.allowedDeptIdSet && !scope.allowedDeptIdSet.has(String(courseRow.department_id))) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: لا يمكن إسناد مقرر خارج نطاقك الإداري.',
          'Scope Isolation: Cannot assign a course outside your administrative scope.'
        );
      }
    }

    const dupCheck = this.db
      .prepare('SELECT id FROM users WHERE LOWER(email) = ? OR national_id = ?')
      .get(email, nationalId) as { id: string } | undefined;
    if (dupCheck) {
      throw new Decree501Error(
        409,
        'DUPLICATE_FACULTY_USER',
        'البريد الإلكتروني أو الرقم الوطني مسجل مسبقاً لمستخدم آخر.',
        'Email or National ID is already registered to another user.'
      );
    }

    const userId = `usr-fac-${crypto.randomUUID().slice(0, 8)}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO users (
             id, email, national_id, full_name_ar, full_name_en,
             academic_rank_ar, academic_rank_en, password_hash, phone_number, is_active,
             academic_code, faculty_capacity, original_workplace_ar, original_workplace_en,
             bank_name, bank_branch, bank_account_no
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          userId,
          email,
          nationalId,
          fullNameAr,
          fullNameEn,
          academicRankAr,
          academicRankEn,
          passwordHash,
          phoneNumber,
          activeFlag,
          academicCode,
          facultyCapacity,
          originalWorkplaceAr,
          originalWorkplaceEn,
          bankName,
          bankBranch,
          bankAccountNo
        );

      const insRole = this.db.prepare(
        'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
      );
      for (const rc of facultyRoles) {
        insRole.run(`role-${crypto.randomUUID().slice(0, 8)}`, userId, rc, roleExpiryMap.get(rc) ?? null);
      }

      const insScope = this.db.prepare(
        'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
      );
      for (const deptId of departmentIds) {
        insScope.run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, ScopeLevel.DEPARTMENT, deptId);
      }

      for (const cid of assignedCourseIds) {
        this.db.prepare('UPDATE courses SET instructor_user_id = ? WHERE id = ?').run(userId, cid);
        insScope.run(`scope-${crypto.randomUUID().slice(0, 8)}`, userId, ScopeLevel.COURSE, cid);
      }

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'CREATE_FACULTY_MEMBER',
        entityType: 'FacultyMember',
        entityId: userId,
        oldValues: null,
        newValues: {
          email,
          nationalId,
          fullNameAr,
          academicRankAr,
          facultyRoles,
          departmentIds,
          assignedCourseIds,
          isActive: activeFlag === 1,
        },
        decreeRef: 'DECREE-501-FACULTY-MGMT',
        ipAddress: params.ipAddress,
      });
    })();

    return this.buildFacultyMemberRecord(userId);
  }

  updateFacultyMember(params: {
    actor: AuthenticatedActor;
    userId: string;
    email?: string;
    nationalId?: string;
    phoneNumber?: string | null;
    fullNameAr?: string;
    fullNameEn?: string;
    academicRankAr?: string;
    academicRankEn?: string;
    academicCode?: string | null;
    facultyCapacity?: FacultyCapacityType | string;
    originalWorkplaceAr?: string | null;
    originalWorkplaceEn?: string | null;
    bankName?: string | null;
    bankBranch?: string | null;
    bankAccountNo?: string | null;
    facultyRoles?: string[];
    roleExpirations?: Record<string, string | null>;
    departmentIds?: string[];
    passcode?: string;
    isActive?: boolean;
    ipAddress?: string;
  }): FacultyMemberRecord {
    const scope = this.resolveActorScope(params.actor, true);
    const actorEffRole = (params.actor.activeRoleMeta?.baseRoleCode || params.actor.activeRole) as RoleCode;
    if (actorEffRole !== RoleCode.SYSTEM_ADMIN) {
      if ((params.passcode && params.passcode.trim()) || params.isActive !== undefined) {
        throw new Decree501Error(
          403,
          'SEPARATION_OF_POWERS_VIOLATION',
          'فصل السلطات: تغيير حالة الحساب أو رمز الدخول محصور بمدير النظام فقط (SYSTEM_ADMIN).',
          'Separation of Powers: Account status and passcode changes are restricted strictly to SYSTEM_ADMIN.'
        );
      }
    }

    const existing = this.db
      .prepare(
        `SELECT id, email, national_id, phone_number, full_name_ar, full_name_en,
                academic_rank_ar, academic_rank_en,
                academic_code, COALESCE(faculty_capacity, 'PERMANENT') as faculty_capacity,
                original_workplace_ar, original_workplace_en,
                bank_name, bank_branch, bank_account_no,
                COALESCE(is_active, 1) as is_active
         FROM users WHERE id = ?`
      )
      .get(params.userId) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'FACULTY_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    if (!this.isFacultyInActorScope(params.userId, scope)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'عضو هيئة التدريس خارج النطاق الإداري المخصص لك.',
        'Faculty member is outside your assigned administrative scope.'
      );
    }

    const currentRoles = (
      this.db.prepare('SELECT role_code FROM user_roles WHERE user_id = ?').all(params.userId) as Array<{
        role_code: string;
      }>
    ).map((r) => String(r.role_code));

    if (currentRoles.includes(RoleCode.SYSTEM_ADMIN)) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: لا يجوز تعديل حساب مدير النظام من شاشة إدارة أعضاء هيئة التدريس.',
        'Separation of Powers: SYSTEM_ADMIN accounts cannot be managed via Faculty Management.'
      );
    }

    if (params.userId === params.actor.userId) {
      if (params.facultyRoles !== undefined || params.departmentIds !== undefined) {
        throw new Decree501Error(
          403,
          'SELF_PRIVILEGE_MODIFICATION_BLOCKED',
          'فصل السلطات: لا يجوز تعديل أدوارك أو نطاقاتك الإدارية بنفسك.',
          'Separation of Powers: You cannot modify your own roles or scopes.'
        );
      }
      if (params.isActive === false) {
        throw new Decree501Error(
          400,
          'CANNOT_SUSPEND_SELF',
          'لا يمكنك تعليق حسابك النشط أثناء تسجيل الدخول.',
          'Cannot suspend your currently active account.'
        );
      }
    }

    const nextEmail =
      typeof params.email === 'string' && params.email.trim()
        ? params.email.trim().toLowerCase()
        : String(existing.email);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nextEmail)) {
      throw new Decree501Error(
        400,
        'INVALID_EMAIL',
        'صيغة البريد الإلكتروني غير صحيحة.',
        'Invalid email format.'
      );
    }
    const nextNationalId =
      typeof params.nationalId === 'string' && params.nationalId.trim()
        ? params.nationalId.trim()
        : String(existing.national_id);
    const nextPhone =
      params.phoneNumber !== undefined
        ? typeof params.phoneNumber === 'string'
          ? params.phoneNumber.trim() || null
          : null
        : existing.phone_number
          ? String(existing.phone_number)
          : null;
    const nextFullNameAr =
      typeof params.fullNameAr === 'string' && params.fullNameAr.trim()
        ? params.fullNameAr.trim()
        : String(existing.full_name_ar);
    const nextFullNameEn =
      typeof params.fullNameEn === 'string' && params.fullNameEn.trim()
        ? params.fullNameEn.trim()
        : String(existing.full_name_en);
    const nextRankAr =
      typeof params.academicRankAr === 'string' && params.academicRankAr.trim()
        ? params.academicRankAr.trim()
        : String(existing.academic_rank_ar);
    const nextRankEn =
      typeof params.academicRankEn === 'string' && params.academicRankEn.trim()
        ? params.academicRankEn.trim()
        : String(existing.academic_rank_en);
    const nextAcademicCode =
      params.academicCode !== undefined
        ? this.sanitizeOptionalText(params.academicCode, 40)
        : existing.academic_code
          ? String(existing.academic_code)
          : null;
    const nextCapacity =
      params.facultyCapacity !== undefined
        ? this.normalizeFacultyCapacity(
            params.facultyCapacity,
            this.normalizeFacultyCapacity(existing.faculty_capacity, 'PERMANENT')
          )
        : this.normalizeFacultyCapacity(existing.faculty_capacity, 'PERMANENT');
    const nextWorkplaceAr =
      params.originalWorkplaceAr !== undefined
        ? this.sanitizeOptionalText(params.originalWorkplaceAr, 160)
        : existing.original_workplace_ar
          ? String(existing.original_workplace_ar)
          : null;
    const nextWorkplaceEn =
      params.originalWorkplaceEn !== undefined
        ? this.sanitizeOptionalText(params.originalWorkplaceEn, 160)
        : existing.original_workplace_en
          ? String(existing.original_workplace_en)
          : null;
    const nextBankName =
      params.bankName !== undefined
        ? this.sanitizeOptionalText(params.bankName, 100)
        : existing.bank_name
          ? String(existing.bank_name)
          : null;
    const nextBankBranch =
      params.bankBranch !== undefined
        ? this.sanitizeOptionalText(params.bankBranch, 100)
        : existing.bank_branch
          ? String(existing.bank_branch)
          : null;
    const nextBankAccountNo =
      params.bankAccountNo !== undefined
        ? this.sanitizeBankAccountNo(params.bankAccountNo)
        : existing.bank_account_no
          ? String(existing.bank_account_no)
          : null;
    const nextIsActive =
      typeof params.isActive === 'boolean' ? (params.isActive ? 1 : 0) : Number(existing.is_active);

    const passwordHash = this.validatePasscode(params.passcode);

    const nextFacultyRoles =
      params.facultyRoles !== undefined ? this.normalizeFacultyRoles(params.facultyRoles) : null;
    let nextRoleExpiryMap: Map<RoleCode, string | null> | null = null;
    if (nextFacultyRoles) {
      const preservedNonFacultyRoles = currentRoles.filter((rc) => !ALLOWED_FACULTY_ROLE_SET.has(rc));
      const combinedRoles = Array.from(new Set([...preservedNonFacultyRoles, ...nextFacultyRoles]));
      const sodCheck = validateRoleCombinationSoD(this.db, combinedRoles);
      if (!sodCheck.ok) {
        throw new Decree501Error(409, sodCheck.code!, sodCheck.messageAr!, sodCheck.messageEn!);
      }
      const existingRoleRows = this.db
        .prepare('SELECT role_code, expires_at FROM user_roles WHERE user_id = ?')
        .all(params.userId) as Array<{ role_code: string; expires_at: string | null }>;
      const existingExpMap = new Map(
        existingRoleRows.map((r) => [r.role_code, r.expires_at ? String(r.expires_at) : null])
      );
      nextRoleExpiryMap = this.resolveTemporaryRoleExpirations(
        nextFacultyRoles,
        params.roleExpirations,
        existingExpMap
      );
    }

    const nextScopedDeptIds =
      params.departmentIds !== undefined
        ? this.validateAndResolveDepartmentIds(
            params.departmentIds,
            scope,
            scope.mode === 'ALL'
          )
        : null;

    const dupCheck = this.db
      .prepare('SELECT id FROM users WHERE (LOWER(email) = ? OR national_id = ?) AND id != ?')
      .get(nextEmail, nextNationalId, params.userId) as { id: string } | undefined;
    if (dupCheck) {
      throw new Decree501Error(
        409,
        'DUPLICATE_FACULTY_USER',
        'البريد الإلكتروني أو الرقم الوطني مستخدم من قِبل حساب آخر.',
        'Email or National ID is already in use by another account.'
      );
    }

    const beforeSnapshot = this.buildFacultyMemberRecord(params.userId);

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE users
           SET email = ?, national_id = ?, phone_number = ?, is_active = ?,
               full_name_ar = ?, full_name_en = ?, academic_rank_ar = ?, academic_rank_en = ?,
               academic_code = ?, faculty_capacity = ?, original_workplace_ar = ?, original_workplace_en = ?,
               bank_name = ?, bank_branch = ?, bank_account_no = ?
           WHERE id = ?`
        )
        .run(
          nextEmail,
          nextNationalId,
          nextPhone,
          nextIsActive,
          nextFullNameAr,
          nextFullNameEn,
          nextRankAr,
          nextRankEn,
          nextAcademicCode,
          nextCapacity,
          nextWorkplaceAr,
          nextWorkplaceEn,
          nextBankName,
          nextBankBranch,
          nextBankAccountNo,
          params.userId
        );

      if (passwordHash) {
        this.db
          .prepare('UPDATE users SET password_hash = ? WHERE id = ?')
          .run(passwordHash, params.userId);
      }

      if (nextFacultyRoles) {
        // Preserve any non-faculty governance roles (e.g. HEAD_OF_DEPARTMENT), update only faculty role codes
        const delFacultyRole = this.db.prepare(
          'DELETE FROM user_roles WHERE user_id = ? AND role_code = ?'
        );
        for (const rc of ALLOWED_FACULTY_ROLE_CODES) {
          delFacultyRole.run(params.userId, rc);
        }
        const insRole = this.db.prepare(
          'INSERT INTO user_roles (id, user_id, role_code, expires_at) VALUES (?, ?, ?, ?)'
        );
        for (const rc of nextFacultyRoles) {
          insRole.run(
            `role-${crypto.randomUUID().slice(0, 8)}`,
            params.userId,
            rc,
            nextRoleExpiryMap?.get(rc) ?? null
          );
        }
      }

      if (nextScopedDeptIds !== null) {
        const existingDeptScopes = (
          this.db
            .prepare(
              `SELECT id, target_id FROM user_scopes WHERE user_id = ? AND scope_level = 'DEPARTMENT'`
            )
            .all(params.userId) as Array<{ id: string; target_id: string }>
        );
        const delScope = this.db.prepare('DELETE FROM user_scopes WHERE id = ?');
        for (const sc of existingDeptScopes) {
          if (!scope.allowedDeptIdSet || scope.allowedDeptIdSet.has(String(sc.target_id))) {
            delScope.run(sc.id);
          }
        }

        const insScope = this.db.prepare(
          'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
        );
        for (const deptId of nextScopedDeptIds) {
          insScope.run(
            `scope-${crypto.randomUUID().slice(0, 8)}`,
            params.userId,
            ScopeLevel.DEPARTMENT,
            deptId
          );
        }
      }

      if (
        Boolean(passwordHash) ||
        Boolean(nextFacultyRoles) ||
        nextScopedDeptIds !== null ||
        nextIsActive === 0
      ) {
        bumpUserTokenVersion(this.db, params.userId);
      }

      const afterSnapshot = this.buildFacultyMemberRecord(params.userId);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'UPDATE_FACULTY_MEMBER',
        entityType: 'FacultyMember',
        entityId: params.userId,
        oldValues: {
          email: beforeSnapshot.email,
          fullNameAr: beforeSnapshot.fullNameAr,
          academicRankAr: beforeSnapshot.academicRankAr,
          isActive: beforeSnapshot.isActive,
          facultyRoles: beforeSnapshot.facultyRoles,
          departmentIds: beforeSnapshot.departmentIds,
        },
        newValues: {
          email: afterSnapshot.email,
          fullNameAr: afterSnapshot.fullNameAr,
          academicRankAr: afterSnapshot.academicRankAr,
          isActive: afterSnapshot.isActive,
          facultyRoles: afterSnapshot.facultyRoles,
          departmentIds: afterSnapshot.departmentIds,
        },
        decreeRef: 'DECREE-501-FACULTY-MGMT',
        ipAddress: params.ipAddress,
      });
    })();

    return this.buildFacultyMemberRecord(params.userId);
  }

  setFacultyStatus(params: {
    actor: AuthenticatedActor;
    userId: string;
    isActive: boolean;
    reason?: string;
    ipAddress?: string;
  }): FacultyMemberRecord {
    const scope = this.resolveActorScope(params.actor, true);
    const actorEffRole = (params.actor.activeRoleMeta?.baseRoleCode || params.actor.activeRole) as RoleCode;
    if (actorEffRole !== RoleCode.SYSTEM_ADMIN) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: تفعيل أو تعليق حسابات المستخدمين محصور بمدير النظام فقط (SYSTEM_ADMIN).',
        'Separation of Powers: Suspending or reactivating accounts is restricted strictly to SYSTEM_ADMIN.'
      );
    }

    const existing = this.db
      .prepare('SELECT id, COALESCE(is_active, 1) as is_active FROM users WHERE id = ?')
      .get(params.userId) as { id: string; is_active: number } | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'FACULTY_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    if (!this.isFacultyInActorScope(params.userId, scope)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'عضو هيئة التدريس خارج النطاق الإداري المخصص لك.',
        'Faculty member is outside your assigned administrative scope.'
      );
    }

    if (params.userId === params.actor.userId && !params.isActive) {
      throw new Decree501Error(
        400,
        'CANNOT_SUSPEND_SELF',
        'لا يمكنك تعليق حسابك النشط أثناء تسجيل الدخول.',
        'Cannot suspend your currently active account.'
      );
    }

    const currentRoles = (
      this.db.prepare('SELECT role_code FROM user_roles WHERE user_id = ?').all(params.userId) as Array<{
        role_code: string;
      }>
    ).map((r) => String(r.role_code));
    if (currentRoles.includes(RoleCode.SYSTEM_ADMIN)) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: لا يجوز تعليق حساب مدير النظام من شاشة أعضاء هيئة التدريس.',
        'Separation of Powers: SYSTEM_ADMIN status cannot be modified here.'
      );
    }

    const prevActive = Number(existing.is_active) === 1;
    const nextActive = Boolean(params.isActive);

    this.db.transaction(() => {
      this.db
        .prepare('UPDATE users SET is_active = ? WHERE id = ?')
        .run(nextActive ? 1 : 0, params.userId);

      if (prevActive !== nextActive || !nextActive) {
        bumpUserTokenVersion(this.db, params.userId);
      }

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'TOGGLE_FACULTY_STATUS',
        entityType: 'FacultyMember',
        entityId: params.userId,
        oldValues: { isActive: prevActive },
        newValues: { isActive: nextActive, reason: params.reason?.trim() || null },
        decreeRef: 'DECREE-501-FACULTY-STATUS',
        ipAddress: params.ipAddress,
      });
    })();

    return this.buildFacultyMemberRecord(params.userId);
  }

  assignFacultyCourses(params: {
    actor: AuthenticatedActor;
    userId: string;
    courseIds: string[];
    ipAddress?: string;
  }): FacultyMemberRecord {
    const scope = this.resolveActorScope(params.actor, true);
    const actorEffRole = (params.actor.activeRoleMeta?.baseRoleCode || params.actor.activeRole) as RoleCode;
    if (!FACULTY_COURSE_ASSIGN_ROLES.includes(actorEffRole)) {
      throw new Decree501Error(
        403,
        'SEPARATION_OF_POWERS_VIOLATION',
        'فصل السلطات: إسناد المقررات لأعضاء هيئة التدريس محصور بالقيادة الأكاديمية (رئيس القسم / العميد / مدير الدراسات العليا) وممنوع على مدير النظام.',
        'Separation of Powers: Course assignment is restricted to academic leadership (HOD / Dean / Grad Director) and prohibited for SYSTEM_ADMIN.'
      );
    }

    const existing = this.db
      .prepare('SELECT id, COALESCE(is_active, 1) as is_active FROM users WHERE id = ?')
      .get(params.userId) as { id: string; is_active: number } | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'FACULTY_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    if (!this.isFacultyInActorScope(params.userId, scope)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'عضو هيئة التدريس خارج النطاق الإداري المخصص لك.',
        'Faculty member is outside your assigned administrative scope.'
      );
    }

    const requestedCourseIds = Array.isArray(params.courseIds)
      ? Array.from(
          new Set(
            params.courseIds
              .filter((id): id is string => typeof id === 'string' && Boolean(id.trim()))
              .map((id) => id.trim())
          )
        )
      : [];

    for (const cid of requestedCourseIds) {
      const c = this.db
        .prepare('SELECT id, department_id FROM courses WHERE id = ?')
        .get(cid) as { id: string; department_id: string } | undefined;
      if (!c) {
        throw new Decree501Error(
          404,
          'COURSE_NOT_FOUND',
          `المقرر (${cid}) غير موجود.`,
          `Course (${cid}) not found.`
        );
      }
      if (scope.allowedDeptIdSet && !scope.allowedDeptIdSet.has(String(c.department_id))) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: لا يمكن إسناد مقرر دراسي خارج نطاقك الإداري.',
          'Scope Isolation: Cannot assign a course outside your administrative scope.'
        );
      }
    }

    // Current courses outside actor's scope stay untouched; courses inside actor's scope are replaced with requestedCourseIds
    const currentAssigned = this.db
      .prepare('SELECT id, department_id FROM courses WHERE instructor_user_id = ?')
      .all(params.userId) as Array<{ id: string; department_id: string }>;

    const untouchedOutOfScopeCount = currentAssigned.filter(
      (c) => scope.allowedDeptIdSet && !scope.allowedDeptIdSet.has(String(c.department_id))
    ).length;

    const totalNextCoursesCount = untouchedOutOfScopeCount + requestedCourseIds.length;
    const acadParams = getAcademicParameters(this.db);
    const workload = getFacultyEffectiveTeachingWorkload(this.db, params.userId);
    const nextEffectiveLoad =
      Math.round((totalNextCoursesCount + workload.adminCourseEquivalentLoad) * 100) / 100;

    if (nextEffectiveLoad > acadParams.maxCoursesPerLecturer) {
      throw new Decree501Error(
        409,
        'LECTURER_COURSE_LIMIT_EXCEEDED',
        workload.adminCourseEquivalentLoad > 0
          ? `تجاوز عضو هيئة التدريس السقف الأقصى للنصاب بعد احتساب المهام الإدارية (${totalNextCoursesCount} مقررات + ${workload.adminCourseEquivalentLoad} معادل إداري = ${nextEffectiveLoad} / ${acadParams.maxCoursesPerLecturer}).`
          : `تجاوز عضو هيئة التدريس الحد الأقصى لعدد المقررات المسندة (${totalNextCoursesCount}/${acadParams.maxCoursesPerLecturer}).`,
        workload.adminCourseEquivalentLoad > 0
          ? `Faculty member exceeds maximum workload cap (${totalNextCoursesCount} courses + ${workload.adminCourseEquivalentLoad} admin equivalent = ${nextEffectiveLoad} / ${acadParams.maxCoursesPerLecturer}).`
          : `Lecturer exceeds maximum graduate courses limit (${totalNextCoursesCount}/${acadParams.maxCoursesPerLecturer}).`
      );
    }

    const oldCourseIds = currentAssigned.map((c) => String(c.id));

    this.db.transaction(() => {
      // Unassign currently held courses within actor scope that are not in requestedCourseIds
      for (const c of currentAssigned) {
        const cid = String(c.id);
        const deptId = String(c.department_id);
        if (scope.allowedDeptIdSet && !scope.allowedDeptIdSet.has(deptId)) continue;
        if (!requestedCourseIds.includes(cid)) {
          this.db
            .prepare('UPDATE courses SET instructor_user_id = NULL WHERE id = ?')
            .run(cid);
          this.db
            .prepare(
              `DELETE FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
            )
            .run(params.userId, cid);
        }
      }

      // Assign requested courses and sync COURSE scopes
      const insScope = this.db.prepare(
        'INSERT INTO user_scopes (id, user_id, scope_level, target_id) VALUES (?, ?, ?, ?)'
      );
      for (const cid of requestedCourseIds) {
        const prevRow = this.db
          .prepare('SELECT instructor_user_id FROM courses WHERE id = ?')
          .get(cid) as { instructor_user_id: string | null } | undefined;
        const prevInstr = prevRow?.instructor_user_id ? String(prevRow.instructor_user_id) : null;

        if (prevInstr && prevInstr !== params.userId) {
          this.db
            .prepare(
              `DELETE FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
            )
            .run(prevInstr, cid);
        }

        this.db
          .prepare('UPDATE courses SET instructor_user_id = ? WHERE id = ?')
          .run(params.userId, cid);

        const hasScope = this.db
          .prepare(
            `SELECT id FROM user_scopes WHERE user_id = ? AND scope_level = 'COURSE' AND target_id = ?`
          )
          .get(params.userId, cid);
        if (!hasScope) {
          insScope.run(`scope-${crypto.randomUUID().slice(0, 8)}`, params.userId, ScopeLevel.COURSE, cid);
        }
      }

      const afterSnapshot = this.buildFacultyMemberRecord(params.userId);
      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'ASSIGN_FACULTY_COURSES',
        entityType: 'FacultyMember',
        entityId: params.userId,
        oldValues: { courseIds: oldCourseIds },
        newValues: { courseIds: afterSnapshot.assignedCourses.map((c) => c.id) },
        decreeRef: 'DECREE-501-COURSE-ASSIGN',
        ipAddress: params.ipAddress,
      });
    })();

    return this.buildFacultyMemberRecord(params.userId);
  }
}
