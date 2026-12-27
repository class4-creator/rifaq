import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import QRCode from 'qrcode';
import {
  DefenseVerdict,
  DegreeTrack,
  FacultyAdminDutyItem,
  FacultyAdminDutyType,
  FacultyAssignmentCourseLine,
  FacultyAssignmentFormCode,
  FacultyAssignmentFormRecord,
  FacultyAssignmentFormWorkspaceResponse,
  FacultyAssignmentSignatories,
  FacultyCapacityType,
  FacultyDepartmentRef,
  FacultyThesisSupervisionItem,
  RoleCode,
  ScopeLevel,
  StudentLifecycleState,
} from '../../src/types/sis';
import { writeAuditLog, type AuthenticatedActor } from '../auth';
import { Decree501Error } from './decree501.service';
import { computeDocumentHmacDigest } from './reports.service';

const VIEW_ALLOWED_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
]);

const MUTATE_ALLOWED_ROLES = new Set<RoleCode>([
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

const UNIVERSITY_WIDE_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
]);

const SELF_ONLY_ROLES = new Set<RoleCode>([
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
]);

function normalizeCapacity(val: unknown, fallback: FacultyCapacityType = 'COLLABORATING'): FacultyCapacityType {
  const s = String(val ?? '').trim().toUpperCase();
  if (s === 'PERMANENT' || s === 'VISITING' || s === 'COLLABORATING') return s;
  return fallback;
}

function normalizeFormCode(val: unknown): FacultyAssignmentFormCode {
  const s = String(val ?? '').trim().toUpperCase();
  if (s === 'FACULTY_LOAD_ASSIGNMENT') return 'FACULTY_LOAD_ASSIGNMENT';
  return 'SH_M_303';
}

function buildFormSerialNo(formCode: FacultyAssignmentFormCode, hashOrId: string, createdAt: string): string {
  const yearMatch = /^(\d{4})/.exec(createdAt);
  const year = yearMatch ? yearMatch[1] : String(new Date().getFullYear());
  const prefix = formCode === 'SH_M_303' ? 'SHM303' : 'FACLOAD';
  const suffix = hashOrId.replace(/[^A-Za-z0-9]/g, '').slice(0, 6).toUpperCase().padEnd(6, '0');
  return `${prefix}-${year}-${suffix}`;
}

export interface SaveOrIssueAssignmentFormInput {
  id?: string;
  formCode?: FacultyAssignmentFormCode | string;
  termCode?: string;
  capacity?: FacultyCapacityType | string;
  collegeNameAr?: string;
  collegeNameEn?: string;
  departmentNameAr?: string;
  departmentNameEn?: string;
  academicRankAr?: string;
  academicRankEn?: string;
  originalWorkplaceAr?: string | null;
  originalWorkplaceEn?: string | null;
  academicCode?: string | null;
  nationalId?: string | null;
  bankName?: string | null;
  bankBranch?: string | null;
  bankAccountNo?: string | null;
  courses?: Array<{
    courseId?: string | null;
    code?: string;
    titleAr?: string;
    titleEn?: string;
    levelAr?: string;
    levelEn?: string;
    creditHours?: number;
    lecturesCount?: number;
    recordedSessionsCount?: number;
  }>;
  signatories?: Partial<FacultyAssignmentSignatories>;
  decreeRef?: string | null;
  notes?: string | null;
  syncProfileToUser?: boolean;
}

export class FacultyAssignmentFormsService {
  constructor(private readonly db: Database.Database) {}

  private resolveScope(actor: AuthenticatedActor, requireEdit: boolean): {
    mode: 'ALL' | 'COLLEGE' | 'DEPARTMENT' | 'SELF';
    collegeIds: Set<string>;
    departmentIds: Set<string>;
    isReadOnly: boolean;
    canEdit: boolean;
  } {
    const effRole = (actor.activeRoleMeta?.baseRoleCode || actor.activeRole) as RoleCode;
    const isReadOnly =
      actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      effRole === RoleCode.QUALITY_ASSURANCE_OFFICER ||
      Boolean(actor.activeRoleMeta?.isReadOnly);

    if (requireEdit) {
      if (isReadOnly) {
        throw new Decree501Error(
          403,
          'QA_READ_ONLY',
          'صلاحية ضمان الجودة مقيدة بالقراءة فقط ولا يُسمح لها بإنشاء أو إصدار نماذج التكليف.',
          'Quality Assurance role is strictly read-only and cannot create or issue assignment forms.'
        );
      }
      if (!MUTATE_ALLOWED_ROLES.has(effRole)) {
        throw new Decree501Error(
          403,
          'SEPARATION_OF_POWERS_VIOLATION',
          'فصل السلطات: إنشاء أو اعتماد نموذج التكليف محصور بالقيادة الأكاديمية (رئيس القسم / العميد / مدير الدراسات العليا / وكيل الجامعة).',
          'Separation of Powers: Creating or issuing assignment forms is restricted to academic leadership.'
        );
      }
    } else if (!VIEW_ALLOWED_ROLES.has(effRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك الصلاحية اللائحية للاطلاع على نماذج التكليف.',
        `Role ${actor.activeRole} is not authorized to view faculty assignment forms.`
      );
    }

    const canEdit = !isReadOnly && MUTATE_ALLOWED_ROLES.has(effRole);

    if (
      UNIVERSITY_WIDE_ROLES.has(effRole) ||
      actor.scopes.some((s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq')
    ) {
      return { mode: 'ALL', collegeIds: new Set(), departmentIds: new Set(), isReadOnly, canEdit };
    }

    if (effRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR) {
      const collegeIds = new Set(
        actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.COLLEGE).map((s) => s.targetId)
      );
      return { mode: 'COLLEGE', collegeIds, departmentIds: new Set(), isReadOnly, canEdit };
    }

    if (effRole === RoleCode.HEAD_OF_DEPARTMENT) {
      const departmentIds = new Set(
        actor.scopes.filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT).map((s) => s.targetId)
      );
      return { mode: 'DEPARTMENT', collegeIds: new Set(), departmentIds, isReadOnly, canEdit };
    }

    if (SELF_ONLY_ROLES.has(effRole)) {
      return { mode: 'SELF', collegeIds: new Set(), departmentIds: new Set(), isReadOnly, canEdit: false };
    }

    throw new Decree501Error(403, 'FORBIDDEN_ROLE', 'غير مصرح.', 'Forbidden.');
  }

  private loadProfessorDepartments(userId: string): FacultyDepartmentRef[] {
    const rows = this.db
      .prepare(
        `SELECT DISTINCT d.id, d.name_ar, d.name_en, c.id as college_id,
                c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         WHERE d.id IN (
           SELECT department_id FROM courses WHERE instructor_user_id = ?
           UNION
           SELECT target_id FROM user_scopes WHERE user_id = ? AND scope_level = 'DEPARTMENT'
           UNION
           SELECT crs.department_id
           FROM user_scopes us
           JOIN courses crs ON crs.id = us.target_id
           WHERE us.user_id = ? AND us.scope_level = 'COURSE'
           UNION
           SELECT ap.department_id
           FROM supervisor_assignments sa
           JOIN theses t ON t.id = sa.thesis_id
           JOIN students s ON s.id = t.student_id
           JOIN academic_programs ap ON ap.id = s.program_id
           WHERE sa.supervisor_user_id = ?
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

  private assertProfessorInScope(
    professorId: string,
    departments: FacultyDepartmentRef[],
    scope: ReturnType<FacultyAssignmentFormsService['resolveScope']>,
    actorUserId: string
  ): void {
    if (scope.mode === 'ALL') return;
    if (scope.mode === 'SELF') {
      if (professorId !== actorUserId) {
        throw new Decree501Error(
          403,
          'SCOPE_ISOLATION_VIOLATION',
          'فصل النطاقات: يمكنك استعراض نماذج التكليف الخاصة بك فقط.',
          'Scope Isolation: You may only view your own assignment forms.'
        );
      }
      return;
    }
    if (scope.mode === 'COLLEGE') {
      if (departments.some((d) => scope.collegeIds.has(d.collegeId))) return;
    }
    if (scope.mode === 'DEPARTMENT') {
      if (departments.some((d) => scope.departmentIds.has(d.id))) return;
    }
    throw new Decree501Error(
      403,
      'SCOPE_ISOLATION_VIOLATION',
      'عضو هيئة التدريس خارج النطاق الإداري المخصص لك.',
      'Faculty member is outside your assigned administrative scope.'
    );
  }

  private getAvailableTerms(): string[] {
    const rows = this.db
      .prepare(
        `SELECT label_ar as term_label FROM academic_terms
         UNION
         SELECT DISTINCT term_code as term_label FROM course_enrollments
         UNION
         SELECT DISTINCT term_code as term_label FROM attendance_sessions`
      )
      .all() as Array<{ term_label: string | null }>;

    const cleaned = Array.from(
      new Set(rows.map((r) => String(r.term_label ?? '').trim()).filter(Boolean))
    );
    return cleaned.length > 0 ? cleaned.sort().reverse() : ['خريف 2026'];
  }

  private resolveDefaultTermCode(requested?: string): string {
    if (requested && requested.trim()) return requested.trim();
    const cur = this.db
      .prepare(
        `SELECT label_ar FROM academic_terms WHERE is_current = 1 ORDER BY sort_order DESC LIMIT 1`
      )
      .get() as { label_ar?: string } | undefined;
    if (cur?.label_ar) return String(cur.label_ar);
    const terms = this.getAvailableTerms();
    return terms[0] || 'خريف 2026';
  }

  private loadDefaultCourses(professorId: string, termCode: string): FacultyAssignmentCourseLine[] {
    const courseRows = this.db
      .prepare(
        `SELECT c.id, c.code, c.title_ar, c.title_en, c.credits, c.is_remedial
         FROM courses c
         WHERE c.instructor_user_id = ?
           AND COALESCE(c.is_archived, 0) = 0
         ORDER BY c.is_remedial ASC, c.code ASC`
      )
      .all(professorId) as Record<string, unknown>[];

    const degreeTrackStmt = this.db.prepare(
      `SELECT ap.degree_track
       FROM program_study_plan_courses pspc
       JOIN academic_programs ap ON ap.id = pspc.program_id
       WHERE pspc.course_id = ?
       LIMIT 1`
    );

    const sessionsCountStmt = this.db.prepare(
      `SELECT COUNT(*) as cnt
       FROM attendance_sessions
       WHERE course_id = ? AND term_code = ? AND status != 'CANCELLED'`
    );

    return courseRows.map((c) => {
      const courseId = String(c.id);
      const trackRow = degreeTrackStmt.get(courseId) as { degree_track?: string } | undefined;
      const track = trackRow?.degree_track ? String(trackRow.degree_track) : '';
      let levelAr = 'ماجستير';
      let levelEn = "Master's";
      if (track === DegreeTrack.DOCTORATE) {
        levelAr = 'دكتوراه';
        levelEn = 'PhD';
      } else if (Number(c.is_remedial) === 1) {
        levelAr = 'استدراكي / ماجستير';
        levelEn = 'Remedial / Grad';
      }

      const sessRow = sessionsCountStmt.get(courseId, termCode) as { cnt?: number } | undefined;
      const recordedSessionsCount = Number(sessRow?.cnt ?? 0);
      const lecturesCount = recordedSessionsCount >= 8 ? recordedSessionsCount : 16;
      const creditHours = Math.max(1, Number(c.credits ?? 3));

      return {
        courseId,
        code: String(c.code),
        titleAr: String(c.title_ar),
        titleEn: String(c.title_en),
        levelAr,
        levelEn,
        creditHours,
        lecturesCount,
        totalHours: creditHours * lecturesCount,
        recordedSessionsCount,
      };
    });
  }

  private loadAdminDuties(userId: string): FacultyAdminDutyItem[] {
    const rows = this.db
      .prepare(
        `SELECT fad.*, u.full_name_ar as user_name_ar, u.full_name_en as user_name_en,
                ab.full_name_ar as assigned_by_name_ar, ab.full_name_en as assigned_by_name_en
         FROM faculty_admin_duties fad
         JOIN users u ON u.id = fad.user_id
         LEFT JOIN users ab ON ab.id = fad.assigned_by_user_id
         WHERE fad.user_id = ? AND fad.is_active = 1
         ORDER BY fad.start_date DESC`
      )
      .all(userId) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      userId: String(r.user_id),
      userFullNameAr: String(r.user_name_ar ?? ''),
      userFullNameEn: String(r.user_name_en ?? ''),
      dutyType: String(r.duty_type) as FacultyAdminDutyType,
      titleAr: String(r.title_ar),
      titleEn: String(r.title_en),
      courseEquivalentLoad: Number(r.course_equivalent_load ?? 0),
      weeklyHours: Number(r.weekly_hours ?? 0),
      decreeRef: String(r.decree_ref),
      startDate: String(r.start_date),
      endDate: r.end_date ? String(r.end_date) : null,
      isActive: Number(r.is_active) === 1,
      notes: r.notes ? String(r.notes) : null,
      assignedByUserId: String(r.assigned_by_user_id),
      assignedByNameAr: r.assigned_by_name_ar ? String(r.assigned_by_name_ar) : undefined,
      assignedByNameEn: r.assigned_by_name_en ? String(r.assigned_by_name_en) : undefined,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  }

  private loadSupervisedTheses(userId: string): FacultyThesisSupervisionItem[] {
    const rows = this.db
      .prepare(
        `SELECT t.id as thesis_id, t.student_id, t.title_ar, t.title_en,
                t.proposal_approved_at, t.plagiarism_pct, t.is_ready_for_defense,
                t.defense_date, t.verdict, sa.role_type,
                s.registration_no, s.current_state,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                ap.degree_track, ap.name_ar as program_name_ar, ap.name_en as program_name_en
         FROM supervisor_assignments sa
         JOIN theses t ON t.id = sa.thesis_id
         JOIN students s ON s.id = t.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs ap ON ap.id = s.program_id
         WHERE sa.supervisor_user_id = ?
         ORDER BY s.current_state ASC, s.registration_no ASC`
      )
      .all(userId) as Record<string, unknown>[];

    return rows.map((tr) => ({
      thesisId: String(tr.thesis_id),
      studentId: String(tr.student_id),
      registrationNo: String(tr.registration_no),
      studentNameAr: String(tr.student_name_ar),
      studentNameEn: String(tr.student_name_en),
      degreeTrack: String(tr.degree_track) as DegreeTrack,
      programNameAr: String(tr.program_name_ar),
      programNameEn: String(tr.program_name_en),
      currentState: String(tr.current_state) as StudentLifecycleState,
      roleType: String(tr.role_type) as 'PRIMARY' | 'CO_SUPERVISOR',
      titleAr: String(tr.title_ar),
      titleEn: String(tr.title_en),
      proposalApprovedAt: tr.proposal_approved_at ? String(tr.proposal_approved_at) : null,
      plagiarismPct:
        tr.plagiarism_pct !== null && tr.plagiarism_pct !== undefined
          ? Number(tr.plagiarism_pct)
          : null,
      isReadyForDefense: Number(tr.is_ready_for_defense) === 1,
      defenseDate: tr.defense_date ? String(tr.defense_date) : null,
      verdict: tr.verdict ? (String(tr.verdict) as DefenseVerdict) : null,
      periodicReportsCount: 0,
      satisfactoryReportsCount: 0,
      unsatisfactoryReportsCount: 0,
      latestCompletionPct: null,
      latestReportTerm: null,
    }));
  }

  private resolveDefaultSignatories(departments: FacultyDepartmentRef[]): FacultyAssignmentSignatories {
    const primaryDeptId = departments[0]?.id || null;
    const primaryCollegeId = departments[0]?.collegeId || null;

    const deptHeadRow = primaryDeptId
      ? (this.db
          .prepare(
            `SELECT u.full_name_ar
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id AND ur.role_code = 'HEAD_OF_DEPARTMENT'
             JOIN user_scopes us ON us.user_id = u.id AND us.scope_level = 'DEPARTMENT' AND us.target_id = ?
             WHERE COALESCE(u.is_active, 1) = 1
             LIMIT 1`
          )
          .get(primaryDeptId) as { full_name_ar?: string } | undefined)
      : undefined;

    const deanRow = primaryCollegeId
      ? (this.db
          .prepare(
            `SELECT u.full_name_ar
             FROM users u
             JOIN user_roles ur ON ur.user_id = u.id AND ur.role_code = 'COLLEGE_DEAN_GRAD_CHAIR'
             JOIN user_scopes us ON us.user_id = u.id AND us.scope_level = 'COLLEGE' AND us.target_id = ?
             WHERE COALESCE(u.is_active, 1) = 1
             LIMIT 1`
          )
          .get(primaryCollegeId) as { full_name_ar?: string } | undefined)
      : undefined;

    const dirRow = this.db
      .prepare(
        `SELECT u.full_name_ar
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id AND ur.role_code = 'UNIVERSITY_GRAD_DIRECTOR'
         WHERE COALESCE(u.is_active, 1) = 1
         LIMIT 1`
      )
      .get() as { full_name_ar?: string } | undefined;

    const vpRow = this.db
      .prepare(
        `SELECT u.full_name_ar
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id AND ur.role_code = 'UNIVERSITY_VP_ACADEMIC'
         WHERE COALESCE(u.is_active, 1) = 1
         LIMIT 1`
      )
      .get() as { full_name_ar?: string } | undefined;

    return {
      deptHeadName: deptHeadRow?.full_name_ar ? String(deptHeadRow.full_name_ar) : '',
      deanName: deanRow?.full_name_ar ? String(deanRow.full_name_ar) : '',
      facultyAffairsDirName: dirRow?.full_name_ar ? String(dirRow.full_name_ar) : '',
      vpAcademicName: vpRow?.full_name_ar ? String(vpRow.full_name_ar) : '',
    };
  }

  private async mapFormRow(
    row: Record<string, unknown>,
    baseUrl: string
  ): Promise<FacultyAssignmentFormRecord> {
    let courses: FacultyAssignmentCourseLine[] = [];
    try {
      const parsed = JSON.parse(String(row.courses_json || '[]'));
      if (Array.isArray(parsed)) courses = parsed as FacultyAssignmentCourseLine[];
    } catch {
      courses = [];
    }

    let adminDuties: FacultyAdminDutyItem[] = [];
    try {
      const parsed = JSON.parse(String(row.admin_duties_json || '[]'));
      if (Array.isArray(parsed)) adminDuties = parsed as FacultyAdminDutyItem[];
    } catch {
      adminDuties = [];
    }

    let signatories: FacultyAssignmentSignatories = {
      deptHeadName: '',
      deanName: '',
      facultyAffairsDirName: '',
      vpAcademicName: '',
    };
    try {
      const parsed = JSON.parse(String(row.signatories_json || '{}'));
      if (parsed && typeof parsed === 'object') {
        signatories = {
          deptHeadName: String(parsed.deptHeadName ?? ''),
          deanName: String(parsed.deanName ?? ''),
          facultyAffairsDirName: String(parsed.facultyAffairsDirName ?? ''),
          vpAcademicName: String(parsed.vpAcademicName ?? ''),
        };
      }
    } catch {
      // keep empty
    }

    const verificationHash = row.verification_hash ? String(row.verification_hash) : null;
    const verifyUrl = verificationHash
      ? `${baseUrl.replace(/\/+$/, '')}/?verify=${verificationHash}`
      : null;
    const qrDataUrl = verifyUrl
      ? await QRCode.toDataURL(verifyUrl, {
          errorCorrectionLevel: 'M',
          margin: 1,
          width: 144,
          color: { dark: '#0f172a', light: '#ffffff' },
        })
      : null;

    return {
      id: String(row.id),
      formCode: normalizeFormCode(row.form_code),
      serialNo: String(row.serial_no),
      facultyUserId: String(row.faculty_user_id),
      facultyNameAr: String(row.faculty_name_ar ?? ''),
      facultyNameEn: String(row.faculty_name_en ?? ''),
      termCode: String(row.term_code),
      capacity: normalizeCapacity(row.capacity, 'COLLABORATING'),
      collegeNameAr: String(row.college_name_ar ?? ''),
      collegeNameEn: String(row.college_name_en ?? ''),
      departmentNameAr: String(row.department_name_ar ?? ''),
      departmentNameEn: String(row.department_name_en ?? ''),
      academicRankAr: String(row.academic_rank_ar ?? ''),
      academicRankEn: String(row.academic_rank_en ?? ''),
      originalWorkplaceAr: String(row.original_workplace_ar ?? ''),
      originalWorkplaceEn: String(row.original_workplace_en ?? ''),
      academicCode: String(row.academic_code ?? ''),
      nationalId: String(row.national_id ?? ''),
      bankName: String(row.bank_name ?? ''),
      bankBranch: String(row.bank_branch ?? ''),
      bankAccountNo: String(row.bank_account_no ?? ''),
      courses,
      totalSemesterHours: Number(row.total_semester_hours ?? 0),
      adminDuties,
      supervisedThesesCount: Number(row.supervised_theses_count ?? 0),
      signatories,
      decreeRef: row.decree_ref ? String(row.decree_ref) : null,
      notes: row.notes ? String(row.notes) : null,
      status: String(row.status) === 'ISSUED' ? 'ISSUED' : 'DRAFT',
      verificationHash,
      verifyUrl,
      qrDataUrl,
      issuedByUserId: String(row.issued_by_user_id),
      issuedByNameAr: String(row.issued_by_name_ar ?? ''),
      issuedByNameEn: String(row.issued_by_name_en ?? ''),
      issuedAt: row.issued_at ? String(row.issued_at) : null,
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  async getWorkspace(params: {
    actor: AuthenticatedActor;
    professorId: string;
    termCode?: string;
    baseUrl: string;
  }): Promise<FacultyAssignmentFormWorkspaceResponse> {
    const scope = this.resolveScope(params.actor, false);
    const profRow = this.db
      .prepare(
        `SELECT id, email, national_id, full_name_ar, full_name_en,
                academic_rank_ar, academic_rank_en, academic_code,
                COALESCE(faculty_capacity, 'PERMANENT') as faculty_capacity,
                original_workplace_ar, original_workplace_en,
                bank_name, bank_branch, bank_account_no
         FROM users WHERE id = ?`
      )
      .get(params.professorId) as Record<string, unknown> | undefined;

    if (!profRow) {
      throw new Decree501Error(
        404,
        'PROFESSOR_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    const departments = this.loadProfessorDepartments(params.professorId);
    this.assertProfessorInScope(params.professorId, departments, scope, params.actor.userId);

    const availableTerms = this.getAvailableTerms();
    const selectedTermCode = this.resolveDefaultTermCode(params.termCode);
    const defaultCourses = this.loadDefaultCourses(params.professorId, selectedTermCode);
    const adminDuties = this.loadAdminDuties(params.professorId);
    const supervisedTheses = this.loadSupervisedTheses(params.professorId);
    const defaultSignatories = this.resolveDefaultSignatories(departments);

    const savedRows = this.db
      .prepare(
        `SELECT f.*,
                uf.full_name_ar as faculty_name_ar, uf.full_name_en as faculty_name_en,
                ui.full_name_ar as issued_by_name_ar, ui.full_name_en as issued_by_name_en
         FROM faculty_assignment_forms f
         JOIN users uf ON uf.id = f.faculty_user_id
         JOIN users ui ON ui.id = f.issued_by_user_id
         WHERE f.faculty_user_id = ?
         ORDER BY f.updated_at DESC, f.created_at DESC
         LIMIT 25`
      )
      .all(params.professorId) as Record<string, unknown>[];

    const savedForms: FacultyAssignmentFormRecord[] = [];
    for (const r of savedRows) {
      savedForms.push(await this.mapFormRow(r, params.baseUrl));
    }

    const primaryDept = departments[0];

    return {
      canEdit: scope.canEdit,
      canIssue: scope.canEdit,
      isReadOnly: scope.isReadOnly,
      availableTerms,
      selectedTermCode,
      professor: {
        userId: String(profRow.id),
        email: String(profRow.email),
        fullNameAr: String(profRow.full_name_ar),
        fullNameEn: String(profRow.full_name_en),
        academicRankAr: String(profRow.academic_rank_ar ?? ''),
        academicRankEn: String(profRow.academic_rank_en ?? ''),
        nationalId: String(profRow.national_id ?? ''),
        academicCode: String(profRow.academic_code ?? ''),
        facultyCapacity: normalizeCapacity(profRow.faculty_capacity, 'PERMANENT'),
        originalWorkplaceAr: String(profRow.original_workplace_ar ?? ''),
        originalWorkplaceEn: String(profRow.original_workplace_en ?? ''),
        bankName: String(profRow.bank_name ?? ''),
        bankBranch: String(profRow.bank_branch ?? ''),
        bankAccountNo: String(profRow.bank_account_no ?? ''),
        collegeNameAr: primaryDept?.collegeNameAr || 'عمادة الدراسات العليا',
        collegeNameEn: primaryDept?.collegeNameEn || 'Deanship of Graduate Studies',
        departmentNameAr: primaryDept?.nameAr || 'القسم العلمي',
        departmentNameEn: primaryDept?.nameEn || 'Academic Department',
      },
      defaultCourses,
      adminDuties,
      supervisedTheses,
      defaultSignatories,
      savedForms,
    };
  }

  async saveOrIssueForm(params: {
    actor: AuthenticatedActor;
    professorId: string;
    payload: SaveOrIssueAssignmentFormInput;
    issueNow: boolean;
    baseUrl: string;
    ipAddress?: string;
  }): Promise<FacultyAssignmentFormRecord> {
    const scope = this.resolveScope(params.actor, true);
    const profRow = this.db
      .prepare(
        `SELECT id, email, national_id, full_name_ar, full_name_en,
                academic_rank_ar, academic_rank_en, academic_code,
                COALESCE(faculty_capacity, 'PERMANENT') as faculty_capacity,
                original_workplace_ar, original_workplace_en,
                bank_name, bank_branch, bank_account_no
         FROM users WHERE id = ?`
      )
      .get(params.professorId) as Record<string, unknown> | undefined;

    if (!profRow) {
      throw new Decree501Error(
        404,
        'PROFESSOR_NOT_FOUND',
        'ملف عضو هيئة التدريس غير موجود.',
        'Faculty member profile not found.'
      );
    }

    const departments = this.loadProfessorDepartments(params.professorId);
    this.assertProfessorInScope(params.professorId, departments, scope, params.actor.userId);

    const formCode = normalizeFormCode(params.payload.formCode);
    const termCode = this.resolveDefaultTermCode(params.payload.termCode);
    const capacity = normalizeCapacity(
      params.payload.capacity ?? profRow.faculty_capacity,
      'COLLABORATING'
    );
    const primaryDept = departments[0];

    const collegeNameAr =
      String(params.payload.collegeNameAr ?? '').trim() ||
      primaryDept?.collegeNameAr ||
      'عمادة الدراسات العليا';
    const collegeNameEn =
      String(params.payload.collegeNameEn ?? '').trim() ||
      primaryDept?.collegeNameEn ||
      'Deanship of Graduate Studies';
    const departmentNameAr =
      String(params.payload.departmentNameAr ?? '').trim() ||
      primaryDept?.nameAr ||
      'القسم العلمي';
    const departmentNameEn =
      String(params.payload.departmentNameEn ?? '').trim() ||
      primaryDept?.nameEn ||
      'Academic Department';
    const academicRankAr =
      String(params.payload.academicRankAr ?? '').trim() || String(profRow.academic_rank_ar ?? '');
    const academicRankEn =
      String(params.payload.academicRankEn ?? '').trim() || String(profRow.academic_rank_en ?? '');
    const originalWorkplaceAr = String(
      params.payload.originalWorkplaceAr ?? profRow.original_workplace_ar ?? ''
    ).trim();
    const originalWorkplaceEn = String(
      params.payload.originalWorkplaceEn ?? profRow.original_workplace_en ?? ''
    ).trim();
    const academicCode = String(params.payload.academicCode ?? profRow.academic_code ?? '').trim();
    const nationalId = String(params.payload.nationalId ?? profRow.national_id ?? '').trim();
    const bankName = String(params.payload.bankName ?? profRow.bank_name ?? '').trim();
    const bankBranch = String(params.payload.bankBranch ?? profRow.bank_branch ?? '').trim();
    const bankAccountNo = String(params.payload.bankAccountNo ?? profRow.bank_account_no ?? '')
      .trim()
      .replace(/\s+/g, '');

    if (bankAccountNo && !/^[A-Za-z0-9-]{4,34}$/.test(bankAccountNo)) {
      throw new Decree501Error(
        400,
        'INVALID_BANK_ACCOUNT',
        'صيغة رقم الحساب المصرفي غير صالحة.',
        'Invalid bank account number format.'
      );
    }

    const rawCourses = Array.isArray(params.payload.courses) ? params.payload.courses : [];
    const cleanedCourses: FacultyAssignmentCourseLine[] = [];
    for (const c of rawCourses) {
      const titleAr = String(c?.titleAr ?? '').trim();
      const titleEn = String(c?.titleEn ?? '').trim() || titleAr;
      const code = String(c?.code ?? '').trim();
      if (!titleAr && !code) continue;
      const creditHours = Number(c?.creditHours ?? 3);
      const lecturesCount = Number(c?.lecturesCount ?? 16);
      if (!Number.isFinite(creditHours) || creditHours < 1 || creditHours > 12) {
        throw new Decree501Error(
          400,
          'INVALID_COURSE_HOURS',
          'عدد الساعات للمقرر يجب أن يكون بين 1 و 12 ساعة.',
          'Course credit hours must be between 1 and 12.'
        );
      }
      if (!Number.isFinite(lecturesCount) || lecturesCount < 1 || lecturesCount > 60) {
        throw new Decree501Error(
          400,
          'INVALID_LECTURES_COUNT',
          'عدد المحاضرات للمقرر يجب أن يكون بين 1 و 60 محاضرة.',
          'Lectures count must be between 1 and 60.'
        );
      }
      const roundedCredits = Math.round(creditHours);
      const roundedLectures = Math.round(lecturesCount);
      cleanedCourses.push({
        courseId: c?.courseId ? String(c.courseId) : null,
        code: code || 'CRS',
        titleAr: titleAr || code,
        titleEn: titleEn || code,
        levelAr: String(c?.levelAr ?? '').trim() || 'ماجستير',
        levelEn: String(c?.levelEn ?? '').trim() || "Master's",
        creditHours: roundedCredits,
        lecturesCount: roundedLectures,
        totalHours: roundedCredits * roundedLectures,
        recordedSessionsCount:
          typeof c?.recordedSessionsCount === 'number' ? c.recordedSessionsCount : undefined,
      });
    }

    if (formCode === 'SH_M_303' && cleanedCourses.length === 0) {
      throw new Decree501Error(
        400,
        'ASSIGNMENT_COURSES_REQUIRED',
        'يجب إدراج مقرر دراسي واحد على الأقل في نموذج ش.م (303) معدل.',
        'At least one assigned course line is required for Form SH.M (303).'
      );
    }

    const totalSemesterHours = cleanedCourses.reduce((sum, line) => sum + line.totalHours, 0);
    const adminDuties = this.loadAdminDuties(params.professorId);
    const supervisedTheses = this.loadSupervisedTheses(params.professorId);
    const defaultSig = this.resolveDefaultSignatories(departments);
    const signatories: FacultyAssignmentSignatories = {
      deptHeadName: String(params.payload.signatories?.deptHeadName ?? defaultSig.deptHeadName).trim(),
      deanName: String(params.payload.signatories?.deanName ?? defaultSig.deanName).trim(),
      facultyAffairsDirName: String(
        params.payload.signatories?.facultyAffairsDirName ?? defaultSig.facultyAffairsDirName
      ).trim(),
      vpAcademicName: String(params.payload.signatories?.vpAcademicName ?? defaultSig.vpAcademicName).trim(),
    };

    const decreeRef = params.payload.decreeRef ? String(params.payload.decreeRef).trim() : null;
    const notes = params.payload.notes ? String(params.payload.notes).trim() : null;
    const nowIso = new Date().toISOString();

    const requestedExistingId = params.payload.id ? String(params.payload.id).trim() : '';
    const existingDraft = requestedExistingId
      ? (this.db
          .prepare(
            `SELECT * FROM faculty_assignment_forms WHERE id = ? AND faculty_user_id = ?`
          )
          .get(requestedExistingId, params.professorId) as Record<string, unknown> | undefined)
      : undefined;

    const shouldInsertNew = !existingDraft || String(existingDraft.status) === 'ISSUED';
    const recordId = shouldInsertNew ? `faf-${crypto.randomUUID().slice(0, 12)}` : String(existingDraft.id);
    const formTypeForRegistry =
      formCode === 'SH_M_303' ? 'faculty_assignment_303' : 'faculty_comprehensive_assignment';

    const verificationHash = params.issueNow
      ? crypto
          .createHash('sha256')
          .update(
            `${recordId}|${formCode}|${params.professorId}|${termCode}|${totalSemesterHours}|${nowIso}|${crypto.randomUUID()}`
          )
          .digest('hex')
      : null;

    const serialNo =
      !shouldInsertNew && existingDraft?.serial_no
        ? String(existingDraft.serial_no)
        : buildFormSerialNo(formCode, verificationHash || recordId, nowIso);

    const status: 'DRAFT' | 'ISSUED' = params.issueNow ? 'ISSUED' : 'DRAFT';
    const issuedAt = params.issueNow ? nowIso : null;

    this.db.transaction(() => {
      if (params.payload.syncProfileToUser) {
        this.db
          .prepare(
            `UPDATE users
             SET academic_code = ?, faculty_capacity = ?,
                 original_workplace_ar = ?, original_workplace_en = ?,
                 bank_name = ?, bank_branch = ?, bank_account_no = ?
             WHERE id = ?`
          )
          .run(
            academicCode || null,
            capacity,
            originalWorkplaceAr || null,
            originalWorkplaceEn || null,
            bankName || null,
            bankBranch || null,
            bankAccountNo || null,
            params.professorId
          );
      }

      if (shouldInsertNew) {
        this.db
          .prepare(
            `INSERT INTO faculty_assignment_forms (
               id, form_code, serial_no, faculty_user_id, term_code, capacity,
               college_name_ar, college_name_en, department_name_ar, department_name_en,
               academic_rank_ar, academic_rank_en, original_workplace_ar, original_workplace_en,
               academic_code, national_id, bank_name, bank_branch, bank_account_no,
               courses_json, total_semester_hours, admin_duties_json, supervised_theses_count,
               signatories_json, decree_ref, notes, status, verification_hash,
               issued_by_user_id, issued_at, created_at, updated_at
             ) VALUES (
               ?, ?, ?, ?, ?, ?,
               ?, ?, ?, ?,
               ?, ?, ?, ?,
               ?, ?, ?, ?, ?,
               ?, ?, ?, ?,
               ?, ?, ?, ?, ?,
               ?, ?, ?, ?
             )`
          )
          .run(
            recordId,
            formCode,
            serialNo,
            params.professorId,
            termCode,
            capacity,
            collegeNameAr,
            collegeNameEn,
            departmentNameAr,
            departmentNameEn,
            academicRankAr,
            academicRankEn,
            originalWorkplaceAr || null,
            originalWorkplaceEn || null,
            academicCode || null,
            nationalId || null,
            bankName || null,
            bankBranch || null,
            bankAccountNo || null,
            JSON.stringify(cleanedCourses),
            totalSemesterHours,
            JSON.stringify(adminDuties),
            supervisedTheses.length,
            JSON.stringify(signatories),
            decreeRef,
            notes,
            status,
            verificationHash,
            params.actor.userId,
            issuedAt,
            nowIso,
            nowIso
          );
      } else {
        this.db
          .prepare(
            `UPDATE faculty_assignment_forms
             SET form_code = ?, term_code = ?, capacity = ?,
                 college_name_ar = ?, college_name_en = ?, department_name_ar = ?, department_name_en = ?,
                 academic_rank_ar = ?, academic_rank_en = ?, original_workplace_ar = ?, original_workplace_en = ?,
                 academic_code = ?, national_id = ?, bank_name = ?, bank_branch = ?, bank_account_no = ?,
                 courses_json = ?, total_semester_hours = ?, admin_duties_json = ?, supervised_theses_count = ?,
                 signatories_json = ?, decree_ref = ?, notes = ?, status = ?, verification_hash = ?,
                 issued_by_user_id = ?, issued_at = ?, updated_at = ?
             WHERE id = ?`
          )
          .run(
            formCode,
            termCode,
            capacity,
            collegeNameAr,
            collegeNameEn,
            departmentNameAr,
            departmentNameEn,
            academicRankAr,
            academicRankEn,
            originalWorkplaceAr || null,
            originalWorkplaceEn || null,
            academicCode || null,
            nationalId || null,
            bankName || null,
            bankBranch || null,
            bankAccountNo || null,
            JSON.stringify(cleanedCourses),
            totalSemesterHours,
            JSON.stringify(adminDuties),
            supervisedTheses.length,
            JSON.stringify(signatories),
            decreeRef,
            notes,
            status,
            verificationHash,
            params.actor.userId,
            issuedAt,
            nowIso,
            recordId
          );
      }

      if (params.issueNow && verificationHash && issuedAt) {
        const hmacDigest = computeDocumentHmacDigest({
          hash: verificationHash,
          serialNo,
          formType: formTypeForRegistry,
          targetId: params.professorId,
          issuedAt,
        });

        const snapshot = {
          targetId: params.professorId,
          formId: recordId,
          formCode,
          serialNo,
          termCode,
          facultyUserId: params.professorId,
          facultyNameAr: String(profRow.full_name_ar),
          facultyNameEn: String(profRow.full_name_en),
          collegeNameAr,
          collegeNameEn,
          departmentNameAr,
          departmentNameEn,
          academicRankAr,
          academicRankEn,
          capacity,
          coursesCount: cleanedCourses.length,
          totalSemesterHours,
          adminDutiesCount: adminDuties.length,
          supervisedThesesCount: supervisedTheses.length,
          algorithm: 'HMAC-SHA256',
          hmacDigest,
        };

        this.db
          .prepare(
            `INSERT INTO document_verifications (
               hash, serial_no, form_type, student_id, course_id,
               is_draft_watermark, decree_ref, issued_by_user_id, snapshot_json, issued_at
             ) VALUES (?, ?, ?, NULL, NULL, 0, ?, ?, ?, ?)`
          )
          .run(
            verificationHash,
            serialNo,
            formTypeForRegistry,
            decreeRef || 'DECREE-501-FACULTY-ASSIGNMENT',
            params.actor.userId,
            JSON.stringify(snapshot),
            issuedAt
          );
      }

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: params.issueNow
          ? 'ISSUE_FACULTY_ASSIGNMENT_FORM'
          : 'SAVE_FACULTY_ASSIGNMENT_FORM',
        entityType: 'FacultyAssignmentForm',
        entityId: recordId,
        oldValues: null,
        newValues: {
          formCode,
          serialNo,
          facultyUserId: params.professorId,
          termCode,
          capacity,
          coursesCount: cleanedCourses.length,
          totalSemesterHours,
          status,
          verificationHash,
        },
        decreeRef: decreeRef || 'DECREE-501-FACULTY-ASSIGNMENT',
        ipAddress: params.ipAddress,
      });
    })();

    const saved = this.db
      .prepare(
        `SELECT f.*,
                uf.full_name_ar as faculty_name_ar, uf.full_name_en as faculty_name_en,
                ui.full_name_ar as issued_by_name_ar, ui.full_name_en as issued_by_name_en
         FROM faculty_assignment_forms f
         JOIN users uf ON uf.id = f.faculty_user_id
         JOIN users ui ON ui.id = f.issued_by_user_id
         WHERE f.id = ?`
      )
      .get(recordId) as Record<string, unknown>;

    return this.mapFormRow(saved, params.baseUrl);
  }
}
