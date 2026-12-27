import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import {
  type AnnouncementAudience,
  type AnnouncementCategory,
  type AnnouncementItem,
  type AnnouncementManageScopeOption,
  type AnnouncementPriority,
  type AnnouncementsBoardResponse,
  type AnnouncementScopeLevel,
  type PublicAnnouncementItem,
  RoleCode,
  ScopeLevel,
} from '../../src/types/sis';
import {
  type AuthenticatedActor,
  getEffectiveRoleCode,
  isReadOnlyActor,
  writeAuditLog,
} from '../auth';
import { Decree501Error } from './decree501.service';

const VALID_CATEGORIES = new Set<AnnouncementCategory>([
  'GENERAL',
  'EXAMS',
  'THESIS_DEFENSE',
  'ADMISSIONS',
  'DEADLINE',
  'DECREE',
]);

const VALID_PRIORITIES = new Set<AnnouncementPriority>([
  'NORMAL',
  'IMPORTANT',
  'URGENT',
]);

const VALID_SCOPE_LEVELS = new Set<AnnouncementScopeLevel>([
  'UNIVERSITY',
  'COLLEGE',
  'DEPARTMENT',
]);

const VALID_AUDIENCES = new Set<AnnouncementAudience>([
  'ALL',
  'STUDENTS',
  'FACULTY',
  'DEPARTMENT_STAFF',
]);

const GLOBAL_READER_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.QUALITY_ASSURANCE_OFFICER,
]);

const GLOBAL_PUBLISHER_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
]);

const ALL_PUBLISHER_ROLES = new Set<RoleCode>([
  RoleCode.SYSTEM_ADMIN,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.GRAD_REGISTRAR,
  RoleCode.HEAD_OF_DEPARTMENT,
]);

function stripControlChars(input: string, allowNewlines = false): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if (allowNewlines && code === 10) {
      out += input[i];
      continue;
    }
    if ((code >= 0 && code <= 31) || code === 127) continue;
    out += input[i];
  }
  return out.trim();
}

interface RawAnnouncementRow {
  id: string;
  title_ar: string;
  title_en: string;
  body_ar: string;
  body_en: string;
  category: AnnouncementCategory;
  priority: AnnouncementPriority;
  scope_level: AnnouncementScopeLevel;
  target_college_id: string | null;
  target_college_name_ar: string | null;
  target_college_name_en: string | null;
  target_department_id: string | null;
  target_department_name_ar: string | null;
  target_department_name_en: string | null;
  target_audience: AnnouncementAudience;
  is_pinned: number;
  decree_ref: string | null;
  publish_at: string;
  expires_at: string | null;
  is_archived: number;
  created_by_user_id: string;
  created_by_role: string;
  created_by_name_ar: string;
  created_by_name_en: string;
  created_at: string;
  updated_at: string;
  is_acknowledged: number;
  acknowledgements_count: number;
}

interface ActorBoardPolicy {
  effectiveRole: RoleCode;
  isReadOnly: boolean;
  isExpired: boolean;
  isGlobalReader: boolean;
  canPublish: boolean;
  isGlobalPublisher: boolean;
  visibleCollegeIds: Set<string>;
  visibleDepartmentIds: Set<string>;
  allowedAudiences: Set<AnnouncementAudience> | null; // null means all audiences allowed
  includeExpiredAndArchived: boolean;
  scopeOptions: AnnouncementManageScopeOption[];
}

export interface CreateAnnouncementInput {
  titleAr?: unknown;
  titleEn?: unknown;
  bodyAr?: unknown;
  bodyEn?: unknown;
  category?: unknown;
  priority?: unknown;
  scopeLevel?: unknown;
  targetCollegeId?: unknown;
  targetDepartmentId?: unknown;
  targetAudience?: unknown;
  isPinned?: unknown;
  decreeRef?: unknown;
  expiresAt?: unknown;
}

export interface UpdateAnnouncementInput extends CreateAnnouncementInput {
  isArchived?: unknown;
}

export class AnnouncementsService {
  constructor(private readonly db: Database.Database) {}

  private isActorRoleExpired(actor: AuthenticatedActor): boolean {
    const rec = (actor.roles ?? []).find((r) => r.roleCode === actor.activeRole);
    if (!rec) return true;
    if (!rec.expiresAt) return false;
    return new Date(rec.expiresAt).getTime() <= Date.now();
  }

  private resolveActorPolicy(actor: AuthenticatedActor): ActorBoardPolicy {
    const effectiveRole = getEffectiveRoleCode(actor);
    const readOnly = isReadOnlyActor(actor);
    const expired = this.isActorRoleExpired(actor);
    const hasUnivScope = actor.scopes.some(
      (s) => s.scopeLevel === ScopeLevel.UNIVERSITY && s.targetId === 'univ-alrifaq'
    );

    const isGlobalReader =
      !expired && (GLOBAL_READER_ROLES.has(effectiveRole) || hasUnivScope);
    const isGlobalPublisher =
      !readOnly &&
      !expired &&
      ALL_PUBLISHER_ROLES.has(effectiveRole) &&
      (GLOBAL_PUBLISHER_ROLES.has(effectiveRole) || hasUnivScope);

    const allColleges = this.db
      .prepare('SELECT id, name_ar, name_en FROM colleges ORDER BY name_en ASC')
      .all() as Array<{ id: string; name_ar: string; name_en: string }>;
    const allDepartments = this.db
      .prepare(
        `SELECT d.id, d.college_id, d.name_ar, d.name_en, c.name_ar AS college_name_ar, c.name_en AS college_name_en
         FROM departments d
         JOIN colleges c ON c.id = d.college_id
         ORDER BY d.name_en ASC`
      )
      .all() as Array<{
      id: string;
      college_id: string;
      name_ar: string;
      name_en: string;
      college_name_ar: string;
      college_name_en: string;
    }>;

    const collegeMap = new Map(allColleges.map((c) => [c.id, c]));
    const deptMap = new Map(allDepartments.map((d) => [d.id, d]));

    const visibleCollegeIds = new Set<string>();
    const visibleDepartmentIds = new Set<string>();
    let allowedAudiences: Set<AnnouncementAudience> | null = null;
    let includeExpiredAndArchived = false;

    const scopedCollegeIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.COLLEGE)
      .map((s) => s.targetId);
    const scopedDeptIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.DEPARTMENT)
      .map((s) => s.targetId);
    const scopedCourseIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.COURSE)
      .map((s) => s.targetId);
    const scopedThesisIds = actor.scopes
      .filter((s) => s.scopeLevel === ScopeLevel.THESIS)
      .map((s) => s.targetId);

    if (isGlobalReader) {
      for (const c of allColleges) visibleCollegeIds.add(c.id);
      for (const d of allDepartments) visibleDepartmentIds.add(d.id);
      includeExpiredAndArchived = true;
    } else if (!expired) {
      if (effectiveRole === RoleCode.FINANCE_OFFICER) {
        allowedAudiences = new Set<AnnouncementAudience>(['ALL', 'DEPARTMENT_STAFF']);
      } else if (
        effectiveRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
        effectiveRole === RoleCode.GRAD_REGISTRAR ||
        effectiveRole === RoleCode.GRADE_REVIEW_COMMITTEE
      ) {
        for (const cid of scopedCollegeIds) {
          visibleCollegeIds.add(cid);
          for (const d of allDepartments) {
            if (d.college_id === cid) visibleDepartmentIds.add(d.id);
          }
        }
        includeExpiredAndArchived = effectiveRole !== RoleCode.GRADE_REVIEW_COMMITTEE;
      } else if (effectiveRole === RoleCode.HEAD_OF_DEPARTMENT) {
        for (const did of scopedDeptIds) {
          visibleDepartmentIds.add(did);
          const dept = deptMap.get(did);
          if (dept) visibleCollegeIds.add(dept.college_id);
        }
        includeExpiredAndArchived = true;
      } else if (effectiveRole === RoleCode.GRADUATE_STUDENT) {
        const stu = (
          actor.linkedStudentId
            ? this.db
                .prepare(
                  `SELECT p.department_id, d.college_id
                   FROM students s
                   JOIN academic_programs p ON p.id = s.program_id
                   JOIN departments d ON d.id = p.department_id
                   WHERE s.id = ?`
                )
                .get(actor.linkedStudentId)
            : this.db
                .prepare(
                  `SELECT p.department_id, d.college_id
                   FROM students s
                   JOIN academic_programs p ON p.id = s.program_id
                   JOIN departments d ON d.id = p.department_id
                   WHERE s.user_id = ?`
                )
                .get(actor.userId)
        ) as { department_id: string; college_id: string } | undefined;

        if (stu) {
          visibleDepartmentIds.add(stu.department_id);
          visibleCollegeIds.add(stu.college_id);
        }
        allowedAudiences = new Set<AnnouncementAudience>(['ALL', 'STUDENTS']);
      } else if (effectiveRole === RoleCode.COURSE_INSTRUCTOR) {
        const taught = this.db
          .prepare(
            `SELECT DISTINCT p.department_id, d.college_id
             FROM courses c
             JOIN academic_programs p ON p.id = c.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE c.instructor_user_id = ? AND COALESCE(c.is_archived, 0) = 0`
          )
          .all(actor.userId) as Array<{ department_id: string; college_id: string }>;
        for (const row of taught) {
          visibleDepartmentIds.add(row.department_id);
          visibleCollegeIds.add(row.college_id);
        }
        for (const cid of scopedCourseIds) {
          const crs = this.db
            .prepare(
              `SELECT p.department_id, d.college_id
               FROM courses c
               JOIN academic_programs p ON p.id = c.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE c.id = ?`
            )
            .get(cid) as { department_id: string; college_id: string } | undefined;
          if (crs) {
            visibleDepartmentIds.add(crs.department_id);
            visibleCollegeIds.add(crs.college_id);
          }
        }
        allowedAudiences = new Set<AnnouncementAudience>(['ALL', 'FACULTY']);
      } else if (
        effectiveRole === RoleCode.ACADEMIC_SUPERVISOR ||
        effectiveRole === RoleCode.DEFENSE_COMMITTEE
      ) {
        const supervised = this.db
          .prepare(
            `SELECT DISTINCT p.department_id, d.college_id
             FROM theses t
             JOIN students s ON s.id = t.student_id
             JOIN academic_programs p ON p.id = s.program_id
             JOIN departments d ON d.id = p.department_id
             WHERE t.supervisor_user_id = ? OR t.co_supervisor_user_id = ?`
          )
          .all(actor.userId, actor.userId) as Array<{
          department_id: string;
          college_id: string;
        }>;
        for (const row of supervised) {
          visibleDepartmentIds.add(row.department_id);
          visibleCollegeIds.add(row.college_id);
        }
        for (const tid of scopedThesisIds) {
          const th = this.db
            .prepare(
              `SELECT p.department_id, d.college_id
               FROM theses t
               JOIN students s ON s.id = t.student_id
               JOIN academic_programs p ON p.id = s.program_id
               JOIN departments d ON d.id = p.department_id
               WHERE t.id = ?`
            )
            .get(tid) as { department_id: string; college_id: string } | undefined;
          if (th) {
            visibleDepartmentIds.add(th.department_id);
            visibleCollegeIds.add(th.college_id);
          }
        }
        allowedAudiences = new Set<AnnouncementAudience>(['ALL', 'FACULTY']);
      }

      // Include any explicit college/department scopes assigned on non-publisher roles as well
      for (const cid of scopedCollegeIds) {
        visibleCollegeIds.add(cid);
      }
      for (const did of scopedDeptIds) {
        visibleDepartmentIds.add(did);
        const dept = deptMap.get(did);
        if (dept) visibleCollegeIds.add(dept.college_id);
      }
    }

    const scopeOptions: AnnouncementManageScopeOption[] = [];
    if (!readOnly && !expired && ALL_PUBLISHER_ROLES.has(effectiveRole)) {
      if (isGlobalPublisher) {
        scopeOptions.push({
          scopeLevel: 'UNIVERSITY',
          collegeId: null,
          collegeNameAr: null,
          collegeNameEn: null,
          departmentId: null,
          departmentNameAr: null,
          departmentNameEn: null,
          labelAr: 'تعميم على مستوى الجامعة',
          labelEn: 'University-Wide Notice',
        });
        for (const c of allColleges) {
          scopeOptions.push({
            scopeLevel: 'COLLEGE',
            collegeId: c.id,
            collegeNameAr: c.name_ar,
            collegeNameEn: c.name_en,
            departmentId: null,
            departmentNameAr: null,
            departmentNameEn: null,
            labelAr: `كلية: ${c.name_ar}`,
            labelEn: `College: ${c.name_en}`,
          });
        }
        for (const d of allDepartments) {
          scopeOptions.push({
            scopeLevel: 'DEPARTMENT',
            collegeId: d.college_id,
            collegeNameAr: d.college_name_ar,
            collegeNameEn: d.college_name_en,
            departmentId: d.id,
            departmentNameAr: d.name_ar,
            departmentNameEn: d.name_en,
            labelAr: `قسم: ${d.name_ar}`,
            labelEn: `Dept: ${d.name_en}`,
          });
        }
      } else if (
        effectiveRole === RoleCode.COLLEGE_DEAN_GRAD_CHAIR ||
        effectiveRole === RoleCode.GRAD_REGISTRAR
      ) {
        for (const cid of scopedCollegeIds) {
          const c = collegeMap.get(cid);
          if (!c) continue;
          scopeOptions.push({
            scopeLevel: 'COLLEGE',
            collegeId: c.id,
            collegeNameAr: c.name_ar,
            collegeNameEn: c.name_en,
            departmentId: null,
            departmentNameAr: null,
            departmentNameEn: null,
            labelAr: `كلية: ${c.name_ar}`,
            labelEn: `College: ${c.name_en}`,
          });
          for (const d of allDepartments) {
            if (d.college_id !== cid) continue;
            scopeOptions.push({
              scopeLevel: 'DEPARTMENT',
              collegeId: d.college_id,
              collegeNameAr: d.college_name_ar,
              collegeNameEn: d.college_name_en,
              departmentId: d.id,
              departmentNameAr: d.name_ar,
              departmentNameEn: d.name_en,
              labelAr: `قسم: ${d.name_ar}`,
              labelEn: `Dept: ${d.name_en}`,
            });
          }
        }
      } else if (effectiveRole === RoleCode.HEAD_OF_DEPARTMENT) {
        for (const did of scopedDeptIds) {
          const d = deptMap.get(did);
          if (!d) continue;
          scopeOptions.push({
            scopeLevel: 'DEPARTMENT',
            collegeId: d.college_id,
            collegeNameAr: d.college_name_ar,
            collegeNameEn: d.college_name_en,
            departmentId: d.id,
            departmentNameAr: d.name_ar,
            departmentNameEn: d.name_en,
            labelAr: `قسم: ${d.name_ar}`,
            labelEn: `Dept: ${d.name_en}`,
          });
        }
      }
    }

    return {
      effectiveRole,
      isReadOnly: readOnly,
      isExpired: expired,
      isGlobalReader,
      canPublish: scopeOptions.length > 0,
      isGlobalPublisher,
      visibleCollegeIds,
      visibleDepartmentIds,
      allowedAudiences,
      includeExpiredAndArchived,
      scopeOptions,
    };
  }

  private canPolicyReadRow(policy: ActorBoardPolicy, row: RawAnnouncementRow): boolean {
    if (policy.isExpired) return false;
    if (policy.isGlobalReader) return true;

    const isExpiredItem =
      Boolean(row.expires_at) && new Date(row.expires_at!).getTime() <= Date.now();
    if (!policy.includeExpiredAndArchived && (Number(row.is_archived) === 1 || isExpiredItem)) {
      return false;
    }

    if (policy.allowedAudiences && !policy.allowedAudiences.has(row.target_audience)) {
      return false;
    }

    if (row.scope_level === 'UNIVERSITY') return true;
    if (row.scope_level === 'COLLEGE') {
      return Boolean(row.target_college_id && policy.visibleCollegeIds.has(row.target_college_id));
    }
    if (row.scope_level === 'DEPARTMENT') {
      return Boolean(
        row.target_department_id && policy.visibleDepartmentIds.has(row.target_department_id)
      );
    }
    return false;
  }

  private canPolicyManageScope(
    policy: ActorBoardPolicy,
    scopeLevel: AnnouncementScopeLevel,
    collegeId: string | null,
    departmentId: string | null
  ): boolean {
    if (policy.isReadOnly || policy.isExpired || !policy.canPublish) return false;
    return policy.scopeOptions.some((opt) => {
      if (opt.scopeLevel !== scopeLevel) return false;
      if (scopeLevel === 'UNIVERSITY') return true;
      if (scopeLevel === 'COLLEGE') return opt.collegeId === collegeId;
      return opt.departmentId === departmentId;
    });
  }

  private mapRow(row: RawAnnouncementRow, policy: ActorBoardPolicy): AnnouncementItem {
    const isExpired =
      Boolean(row.expires_at) && new Date(row.expires_at!).getTime() <= Date.now();
    return {
      id: row.id,
      titleAr: row.title_ar,
      titleEn: row.title_en,
      bodyAr: row.body_ar,
      bodyEn: row.body_en,
      category: row.category,
      priority: row.priority,
      scopeLevel: row.scope_level,
      targetCollegeId: row.target_college_id,
      targetCollegeNameAr: row.target_college_name_ar,
      targetCollegeNameEn: row.target_college_name_en,
      targetDepartmentId: row.target_department_id,
      targetDepartmentNameAr: row.target_department_name_ar,
      targetDepartmentNameEn: row.target_department_name_en,
      targetAudience: row.target_audience,
      isPinned: Number(row.is_pinned) === 1,
      decreeRef: row.decree_ref,
      publishAt: row.publish_at,
      expiresAt: row.expires_at,
      isExpired,
      isArchived: Number(row.is_archived) === 1,
      createdByUserId: row.created_by_user_id,
      createdByRole: row.created_by_role,
      createdByNameAr: row.created_by_name_ar,
      createdByNameEn: row.created_by_name_en,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isAcknowledged: Number(row.is_acknowledged) === 1,
      acknowledgementsCount: Number(row.acknowledgements_count ?? 0),
      canEdit: this.canPolicyManageScope(
        policy,
        row.scope_level,
        row.target_college_id,
        row.target_department_id
      ),
    };
  }

  private fetchRawRows(userId: string): RawAnnouncementRow[] {
    return this.db
      .prepare(
        `SELECT a.*,
                c.name_ar AS target_college_name_ar,
                c.name_en AS target_college_name_en,
                d.name_ar AS target_department_name_ar,
                d.name_en AS target_department_name_en,
                u.full_name_ar AS created_by_name_ar,
                u.full_name_en AS created_by_name_en,
                EXISTS(
                  SELECT 1 FROM announcement_acknowledgements ak
                  WHERE ak.announcement_id = a.id AND ak.user_id = ?
                ) AS is_acknowledged,
                (
                  SELECT COUNT(*) FROM announcement_acknowledgements ak2
                  WHERE ak2.announcement_id = a.id
                ) AS acknowledgements_count
         FROM announcements a
         LEFT JOIN colleges c ON c.id = a.target_college_id
         LEFT JOIN departments d ON d.id = a.target_department_id
         JOIN users u ON u.id = a.created_by_user_id
         ORDER BY a.is_pinned DESC,
                  CASE a.priority WHEN 'URGENT' THEN 1 WHEN 'IMPORTANT' THEN 2 ELSE 3 END ASC,
                  a.publish_at DESC,
                  a.created_at DESC`
      )
      .all(userId) as RawAnnouncementRow[];
  }

  private fetchSingleRow(id: string, userId: string): RawAnnouncementRow | undefined {
    return this.db
      .prepare(
        `SELECT a.*,
                c.name_ar AS target_college_name_ar,
                c.name_en AS target_college_name_en,
                d.name_ar AS target_department_name_ar,
                d.name_en AS target_department_name_en,
                u.full_name_ar AS created_by_name_ar,
                u.full_name_en AS created_by_name_en,
                EXISTS(
                  SELECT 1 FROM announcement_acknowledgements ak
                  WHERE ak.announcement_id = a.id AND ak.user_id = ?
                ) AS is_acknowledged,
                (
                  SELECT COUNT(*) FROM announcement_acknowledgements ak2
                  WHERE ak2.announcement_id = a.id
                ) AS acknowledgements_count
         FROM announcements a
         LEFT JOIN colleges c ON c.id = a.target_college_id
         LEFT JOIN departments d ON d.id = a.target_department_id
         JOIN users u ON u.id = a.created_by_user_id
         WHERE a.id = ?`
      )
      .get(userId, id) as RawAnnouncementRow | undefined;
  }

  listPublicAnnouncements(): PublicAnnouncementItem[] {
    const rows = this.db
      .prepare(
        `SELECT a.id, a.title_ar, a.title_en, a.body_ar, a.body_en,
                a.category, a.priority, a.is_pinned, a.decree_ref,
                a.publish_at, a.expires_at,
                u.full_name_ar AS created_by_name_ar,
                u.full_name_en AS created_by_name_en
         FROM announcements a
         JOIN users u ON u.id = a.created_by_user_id
         WHERE a.scope_level = 'UNIVERSITY'
           AND a.target_audience = 'ALL'
           AND a.is_archived = 0
         ORDER BY a.is_pinned DESC,
                  CASE a.priority WHEN 'URGENT' THEN 1 WHEN 'IMPORTANT' THEN 2 ELSE 3 END ASC,
                  a.publish_at DESC`
      )
      .all() as Array<{
      id: string;
      title_ar: string;
      title_en: string;
      body_ar: string;
      body_en: string;
      category: AnnouncementCategory;
      priority: AnnouncementPriority;
      is_pinned: number;
      decree_ref: string | null;
      publish_at: string;
      expires_at: string | null;
      created_by_name_ar: string;
      created_by_name_en: string;
    }>;

    const nowMs = Date.now();
    return rows
      .filter((r) => !r.expires_at || new Date(r.expires_at).getTime() > nowMs)
      .map((r) => ({
        id: r.id,
        titleAr: r.title_ar,
        titleEn: r.title_en,
        bodyAr: r.body_ar,
        bodyEn: r.body_en,
        category: r.category,
        priority: r.priority,
        scopeLevel: 'UNIVERSITY' as const,
        isPinned: Number(r.is_pinned) === 1,
        decreeRef: r.decree_ref,
        publishAt: r.publish_at,
        expiresAt: r.expires_at,
        createdByNameAr: r.created_by_name_ar,
        createdByNameEn: r.created_by_name_en,
      }));
  }

  getActorBoardData(
    actor: AuthenticatedActor,
    filters?: {
      category?: string;
      scopeLevel?: string;
      search?: string;
      includeArchived?: boolean;
      unreadOnly?: boolean;
    }
  ): AnnouncementsBoardResponse {
    const policy = this.resolveActorPolicy(actor);
    if (policy.isExpired) {
      throw new Decree501Error(
        403,
        'TEMPORARY_ROLE_EXPIRED',
        'انتهت الصلاحية الزمنية للدور النشط.',
        'Active role or appointment has expired.'
      );
    }

    const rawRows = this.fetchRawRows(actor.userId);
    const visibleItems = rawRows
      .filter((r) => this.canPolicyReadRow(policy, r))
      .map((r) => this.mapRow(r, policy));

    const activeItems = visibleItems.filter((item) => !item.isArchived && !item.isExpired);
    const kpis = {
      totalVisible: visibleItems.length,
      activeCount: activeItems.length,
      urgentImportantCount: activeItems.filter(
        (item) => item.priority === 'URGENT' || item.priority === 'IMPORTANT'
      ).length,
      pinnedCount: activeItems.filter((item) => item.isPinned).length,
      unreadCount: activeItems.filter((item) => !item.isAcknowledged).length,
      acknowledgedCount: activeItems.filter((item) => item.isAcknowledged).length,
      archivedCount: visibleItems.filter((item) => item.isArchived).length,
    };

    const searchNorm = (filters?.search ?? '').trim().toLowerCase();
    const catFilter = (filters?.category ?? '').trim().toUpperCase();
    const scopeFilter = (filters?.scopeLevel ?? '').trim().toUpperCase();
    const showArchived = Boolean(filters?.includeArchived) && policy.includeExpiredAndArchived;
    const unreadOnly = Boolean(filters?.unreadOnly);

    const filtered = visibleItems.filter((item) => {
      if (!showArchived && item.isArchived) return false;
      if (catFilter && VALID_CATEGORIES.has(catFilter as AnnouncementCategory) && item.category !== catFilter) {
        return false;
      }
      if (
        scopeFilter &&
        VALID_SCOPE_LEVELS.has(scopeFilter as AnnouncementScopeLevel) &&
        item.scopeLevel !== scopeFilter
      ) {
        return false;
      }
      if (unreadOnly && item.isAcknowledged) return false;
      if (searchNorm) {
        const haystack = [
          item.titleAr,
          item.titleEn,
          item.bodyAr,
          item.bodyEn,
          item.decreeRef ?? '',
          item.targetCollegeNameAr ?? '',
          item.targetCollegeNameEn ?? '',
          item.targetDepartmentNameAr ?? '',
          item.targetDepartmentNameEn ?? '',
          item.createdByNameAr,
          item.createdByNameEn,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(searchNorm)) return false;
      }
      return true;
    });

    return {
      canPublish: policy.canPublish,
      isReadOnly: policy.isReadOnly,
      scopeOptions: policy.scopeOptions,
      kpis,
      announcements: filtered,
    };
  }

  private assertPublishingAuthority(actor: AuthenticatedActor): ActorBoardPolicy {
    const policy = this.resolveActorPolicy(actor);
    if (policy.isReadOnly) {
      throw new Decree501Error(
        403,
        'QA_READ_ONLY',
        'مراقب الجودة والاعتماد مقيد بصلاحية القراءة فقط (403 Forbidden).',
        'Quality Assurance Officer has strict read-only access.'
      );
    }
    if (policy.isExpired) {
      throw new Decree501Error(
        403,
        'TEMPORARY_ROLE_EXPIRED',
        'انتهت الصلاحية الزمنية للدور النشط.',
        'Active role has expired.'
      );
    }
    if (!ALL_PUBLISHER_ROLES.has(policy.effectiveRole)) {
      throw new Decree501Error(
        403,
        'FORBIDDEN_ROLE',
        'ليس لديك الصلاحية اللائحية لنشر أو إدارة الإعلانات.',
        `Active role ${actor.activeRole} is not authorized to publish announcements.`
      );
    }
    return policy;
  }

  private resolveValidatedTargetScope(
    policy: ActorBoardPolicy,
    scopeLevelRaw: unknown,
    collegeIdRaw: unknown,
    departmentIdRaw: unknown
  ): {
    scopeLevel: AnnouncementScopeLevel;
    targetCollegeId: string | null;
    targetDepartmentId: string | null;
  } {
    const scopeLevel = String(scopeLevelRaw ?? '').trim().toUpperCase() as AnnouncementScopeLevel;
    if (!VALID_SCOPE_LEVELS.has(scopeLevel)) {
      throw new Decree501Error(
        400,
        'INVALID_ANNOUNCEMENT_SCOPE',
        'نطاق الإعلان غير صالح (الجامعة / الكلية / القسم).',
        'Invalid announcement scope level.'
      );
    }

    let targetCollegeId = collegeIdRaw ? String(collegeIdRaw).trim() : null;
    let targetDepartmentId = departmentIdRaw ? String(departmentIdRaw).trim() : null;

    if (scopeLevel === 'UNIVERSITY') {
      targetCollegeId = null;
      targetDepartmentId = null;
    } else if (scopeLevel === 'COLLEGE') {
      if (!targetCollegeId) {
        throw new Decree501Error(
          400,
          'COLLEGE_REQUIRED',
          'يرجى تحديد الكلية المستهدفة للإعلان.',
          'Target college is required for college-level announcements.'
        );
      }
      const col = this.db
        .prepare('SELECT id FROM colleges WHERE id = ?')
        .get(targetCollegeId) as { id: string } | undefined;
      if (!col) {
        throw new Decree501Error(
          404,
          'COLLEGE_NOT_FOUND',
          'الكلية المحددة غير موجودة.',
          'Target college not found.'
        );
      }
      targetDepartmentId = null;
    } else {
      if (!targetDepartmentId) {
        throw new Decree501Error(
          400,
          'DEPARTMENT_REQUIRED',
          'يرجى تحديد القسم العلمي المستهدف للإعلان.',
          'Target department is required for department-level announcements.'
        );
      }
      const dept = this.db
        .prepare('SELECT id, college_id FROM departments WHERE id = ?')
        .get(targetDepartmentId) as { id: string; college_id: string } | undefined;
      if (!dept) {
        throw new Decree501Error(
          404,
          'DEPARTMENT_NOT_FOUND',
          'القسم العلمي المحدد غير موجود.',
          'Target department not found.'
        );
      }
      if (targetCollegeId && targetCollegeId !== dept.college_id) {
        throw new Decree501Error(
          400,
          'DEPARTMENT_COLLEGE_MISMATCH',
          'القسم العلمي لا يتبع للكلية المحددة.',
          'Target department does not belong to the specified college.'
        );
      }
      targetCollegeId = dept.college_id;
    }

    if (!this.canPolicyManageScope(policy, scopeLevel, targetCollegeId, targetDepartmentId)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: لا تملك صلاحية النشر خارج النطاق الإداري المخصص لك.',
        `Scope isolation violation: you cannot publish announcements for scope ${scopeLevel}.`
      );
    }

    return { scopeLevel, targetCollegeId, targetDepartmentId };
  }

  createAnnouncement(
    actor: AuthenticatedActor,
    payload: CreateAnnouncementInput,
    ipAddress?: string
  ): AnnouncementItem {
    const policy = this.assertPublishingAuthority(actor);

    const titleAr = stripControlChars(String(payload.titleAr ?? ''));
    const titleEnInput = stripControlChars(String(payload.titleEn ?? ''));
    const titleEn = titleEnInput || titleAr;
    const bodyAr = stripControlChars(String(payload.bodyAr ?? ''), true);
    const bodyEnInput = stripControlChars(String(payload.bodyEn ?? ''), true);
    const bodyEn = bodyEnInput || bodyAr;

    if (!titleAr || titleAr.length > 200 || titleEn.length > 200) {
      throw new Decree501Error(
        400,
        'INVALID_ANNOUNCEMENT_TITLE',
        'عنوان الإعلان مطلوب ويجب ألا يتجاوز 200 حرف.',
        'Announcement title is required and must be at most 200 characters.'
      );
    }
    if (!bodyAr || bodyAr.length > 4000 || bodyEn.length > 4000) {
      throw new Decree501Error(
        400,
        'INVALID_ANNOUNCEMENT_BODY',
        'نص الإعلان مطلوب ويجب ألا يتجاوز 4000 حرف.',
        'Announcement body is required and must be at most 4000 characters.'
      );
    }

    const category = String(payload.category ?? 'GENERAL').trim().toUpperCase() as AnnouncementCategory;
    if (!VALID_CATEGORIES.has(category)) {
      throw new Decree501Error(400, 'INVALID_CATEGORY', 'تصنيف الإعلان غير صالح.', 'Invalid announcement category.');
    }

    const priority = String(payload.priority ?? 'NORMAL').trim().toUpperCase() as AnnouncementPriority;
    if (!VALID_PRIORITIES.has(priority)) {
      throw new Decree501Error(400, 'INVALID_PRIORITY', 'أولوية الإعلان غير صالحة.', 'Invalid announcement priority.');
    }

    const targetAudience = String(payload.targetAudience ?? 'ALL')
      .trim()
      .toUpperCase() as AnnouncementAudience;
    if (!VALID_AUDIENCES.has(targetAudience)) {
      throw new Decree501Error(400, 'INVALID_AUDIENCE', 'الفئة المستهدفة غير صالحة.', 'Invalid target audience.');
    }

    const { scopeLevel, targetCollegeId, targetDepartmentId } = this.resolveValidatedTargetScope(
      policy,
      payload.scopeLevel,
      payload.targetCollegeId,
      payload.targetDepartmentId
    );

    const decreeRefRaw = stripControlChars(String(payload.decreeRef ?? ''));
    if (decreeRefRaw.length > 120) {
      throw new Decree501Error(400, 'INVALID_DECREE_REF', 'الرقم المرجعي أطول من المسموح.', 'Reference exceeds max length.');
    }
    const decreeRef = decreeRefRaw || null;

    let expiresAt: string | null = null;
    if (payload.expiresAt !== undefined && payload.expiresAt !== null && String(payload.expiresAt).trim() !== '') {
      const parsed = new Date(String(payload.expiresAt).trim());
      if (Number.isNaN(parsed.getTime())) {
        throw new Decree501Error(400, 'INVALID_EXPIRES_AT', 'تاريخ انتهاء الصلاحية غير صالح.', 'Invalid expiration date.');
      }
      expiresAt = parsed.toISOString();
    }

    const isPinned = payload.isPinned === true || payload.isPinned === 1 ? 1 : 0;
    const nowIso = new Date().toISOString();
    const id = `ann-${crypto.randomBytes(6).toString('hex')}`;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO announcements (
            id, title_ar, title_en, body_ar, body_en,
            category, priority, scope_level,
            target_college_id, target_department_id, target_audience,
            is_pinned, decree_ref, publish_at, expires_at, is_archived,
            created_by_user_id, created_by_role, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
        )
        .run(
          id,
          titleAr,
          titleEn,
          bodyAr,
          bodyEn,
          category,
          priority,
          scopeLevel,
          targetCollegeId,
          targetDepartmentId,
          targetAudience,
          isPinned,
          decreeRef,
          nowIso,
          expiresAt,
          actor.userId,
          actor.activeRole,
          nowIso,
          nowIso
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'CREATE_ANNOUNCEMENT',
        entityType: 'announcement',
        entityId: id,
        newValues: {
          id,
          titleAr,
          category,
          priority,
          scopeLevel,
          targetCollegeId,
          targetDepartmentId,
          targetAudience,
          isPinned: isPinned === 1,
        },
        decreeRef: decreeRef ?? 'ق-501 — لوحة الإعلانات الأكاديمية',
        ipAddress,
      });
    })();

    const created = this.fetchSingleRow(id, actor.userId);
    if (!created) {
      throw new Decree501Error(500, 'ANNOUNCEMENT_CREATE_FAILED', 'تعذر حفظ الإعلان.', 'Failed to load created announcement.');
    }
    return this.mapRow(created, policy);
  }

  updateAnnouncement(
    actor: AuthenticatedActor,
    id: string,
    payload: UpdateAnnouncementInput,
    ipAddress?: string
  ): AnnouncementItem {
    const policy = this.assertPublishingAuthority(actor);
    const existing = this.fetchSingleRow(id, actor.userId);
    if (!existing) {
      throw new Decree501Error(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود.', 'Announcement not found.');
    }

    if (
      !this.canPolicyManageScope(
        policy,
        existing.scope_level,
        existing.target_college_id,
        existing.target_department_id
      )
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: لا تملك صلاحية تعديل إعلان خارج نطاقك.',
        'Scope isolation violation: cannot modify announcement outside assigned scope.'
      );
    }

    const nextTitleAr =
      payload.titleAr !== undefined ? stripControlChars(String(payload.titleAr)) : existing.title_ar;
    const nextTitleEn =
      payload.titleEn !== undefined
        ? stripControlChars(String(payload.titleEn)) || nextTitleAr
        : existing.title_en;
    const nextBodyAr =
      payload.bodyAr !== undefined
        ? stripControlChars(String(payload.bodyAr), true)
        : existing.body_ar;
    const nextBodyEn =
      payload.bodyEn !== undefined
        ? stripControlChars(String(payload.bodyEn), true) || nextBodyAr
        : existing.body_en;

    if (!nextTitleAr || nextTitleAr.length > 200 || nextTitleEn.length > 200) {
      throw new Decree501Error(400, 'INVALID_ANNOUNCEMENT_TITLE', 'عنوان الإعلان غير صالح.', 'Invalid announcement title.');
    }
    if (!nextBodyAr || nextBodyAr.length > 4000 || nextBodyEn.length > 4000) {
      throw new Decree501Error(400, 'INVALID_ANNOUNCEMENT_BODY', 'نص الإعلان غير صالح.', 'Invalid announcement body.');
    }

    const nextCategory =
      payload.category !== undefined
        ? (String(payload.category).trim().toUpperCase() as AnnouncementCategory)
        : existing.category;
    if (!VALID_CATEGORIES.has(nextCategory)) {
      throw new Decree501Error(400, 'INVALID_CATEGORY', 'تصنيف الإعلان غير صالح.', 'Invalid category.');
    }

    const nextPriority =
      payload.priority !== undefined
        ? (String(payload.priority).trim().toUpperCase() as AnnouncementPriority)
        : existing.priority;
    if (!VALID_PRIORITIES.has(nextPriority)) {
      throw new Decree501Error(400, 'INVALID_PRIORITY', 'أولوية الإعلان غير صالحة.', 'Invalid priority.');
    }

    const nextAudience =
      payload.targetAudience !== undefined
        ? (String(payload.targetAudience).trim().toUpperCase() as AnnouncementAudience)
        : existing.target_audience;
    if (!VALID_AUDIENCES.has(nextAudience)) {
      throw new Decree501Error(400, 'INVALID_AUDIENCE', 'الفئة المستهدفة غير صالحة.', 'Invalid target audience.');
    }

    const resolvedTarget =
      payload.scopeLevel !== undefined ||
      payload.targetCollegeId !== undefined ||
      payload.targetDepartmentId !== undefined
        ? this.resolveValidatedTargetScope(
            policy,
            payload.scopeLevel ?? existing.scope_level,
            payload.targetCollegeId !== undefined ? payload.targetCollegeId : existing.target_college_id,
            payload.targetDepartmentId !== undefined
              ? payload.targetDepartmentId
              : existing.target_department_id
          )
        : {
            scopeLevel: existing.scope_level,
            targetCollegeId: existing.target_college_id,
            targetDepartmentId: existing.target_department_id,
          };

    let nextDecreeRef = existing.decree_ref;
    if (payload.decreeRef !== undefined) {
      const cleaned = stripControlChars(String(payload.decreeRef ?? ''));
      if (cleaned.length > 120) {
        throw new Decree501Error(400, 'INVALID_DECREE_REF', 'الرقم المرجعي أطول من المسموح.', 'Reference too long.');
      }
      nextDecreeRef = cleaned || null;
    }

    let nextExpiresAt = existing.expires_at;
    if (payload.expiresAt !== undefined) {
      if (payload.expiresAt === null || String(payload.expiresAt).trim() === '') {
        nextExpiresAt = null;
      } else {
        const parsed = new Date(String(payload.expiresAt).trim());
        if (Number.isNaN(parsed.getTime())) {
          throw new Decree501Error(400, 'INVALID_EXPIRES_AT', 'تاريخ انتهاء الصلاحية غير صالح.', 'Invalid expiration date.');
        }
        nextExpiresAt = parsed.toISOString();
      }
    }

    const nextPinned =
      payload.isPinned !== undefined
        ? payload.isPinned === true || payload.isPinned === 1
          ? 1
          : 0
        : existing.is_pinned;
    const nextArchived =
      payload.isArchived !== undefined
        ? payload.isArchived === true || payload.isArchived === 1
          ? 1
          : 0
        : existing.is_archived;

    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE announcements
           SET title_ar = ?, title_en = ?, body_ar = ?, body_en = ?,
               category = ?, priority = ?, scope_level = ?,
               target_college_id = ?, target_department_id = ?, target_audience = ?,
               is_pinned = ?, decree_ref = ?, expires_at = ?, is_archived = ?,
               updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextTitleAr,
          nextTitleEn,
          nextBodyAr,
          nextBodyEn,
          nextCategory,
          nextPriority,
          resolvedTarget.scopeLevel,
          resolvedTarget.targetCollegeId,
          resolvedTarget.targetDepartmentId,
          nextAudience,
          nextPinned,
          nextDecreeRef,
          nextExpiresAt,
          nextArchived,
          nowIso,
          id
        );

      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'UPDATE_ANNOUNCEMENT',
        entityType: 'announcement',
        entityId: id,
        oldValues: {
          titleAr: existing.title_ar,
          priority: existing.priority,
          isPinned: Number(existing.is_pinned) === 1,
          isArchived: Number(existing.is_archived) === 1,
          scopeLevel: existing.scope_level,
        },
        newValues: {
          titleAr: nextTitleAr,
          priority: nextPriority,
          isPinned: nextPinned === 1,
          isArchived: nextArchived === 1,
          scopeLevel: resolvedTarget.scopeLevel,
        },
        decreeRef: nextDecreeRef ?? 'ق-501 — لوحة الإعلانات الأكاديمية',
        ipAddress,
      });
    })();

    const updated = this.fetchSingleRow(id, actor.userId)!;
    return this.mapRow(updated, policy);
  }

  deleteAnnouncement(actor: AuthenticatedActor, id: string, ipAddress?: string): void {
    const policy = this.assertPublishingAuthority(actor);
    const existing = this.fetchSingleRow(id, actor.userId);
    if (!existing) {
      throw new Decree501Error(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود.', 'Announcement not found.');
    }

    if (
      !this.canPolicyManageScope(
        policy,
        existing.scope_level,
        existing.target_college_id,
        existing.target_department_id
      )
    ) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: لا تملك صلاحية حذف إعلان خارج نطاقك.',
        'Scope isolation violation: cannot delete announcement outside assigned scope.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM announcements WHERE id = ?').run(id);
      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'DELETE_ANNOUNCEMENT',
        entityType: 'announcement',
        entityId: id,
        oldValues: {
          id: existing.id,
          titleAr: existing.title_ar,
          scopeLevel: existing.scope_level,
          targetCollegeId: existing.target_college_id,
          targetDepartmentId: existing.target_department_id,
        },
        decreeRef: existing.decree_ref ?? 'ق-501 — لوحة الإعلانات الأكاديمية',
        ipAddress,
      });
    })();
  }

  acknowledgeAnnouncement(
    actor: AuthenticatedActor,
    id: string
  ): { announcementId: string; isAcknowledged: boolean; acknowledgementsCount: number } {
    const policy = this.resolveActorPolicy(actor);
    if (policy.isReadOnly) {
      throw new Decree501Error(
        403,
        'QA_READ_ONLY',
        'مراقب الجودة والاعتماد مقيد بصلاحية القراءة فقط (403 Forbidden).',
        'Quality Assurance Officer has strict read-only access.'
      );
    }
    if (policy.isExpired) {
      throw new Decree501Error(
        403,
        'TEMPORARY_ROLE_EXPIRED',
        'انتهت الصلاحية الزمنية للدور النشط.',
        'Active role has expired.'
      );
    }

    const row = this.fetchSingleRow(id, actor.userId);
    if (!row) {
      throw new Decree501Error(404, 'ANNOUNCEMENT_NOT_FOUND', 'الإعلان غير موجود.', 'Announcement not found.');
    }

    if (!this.canPolicyReadRow(policy, row)) {
      throw new Decree501Error(
        403,
        'SCOPE_ISOLATION_VIOLATION',
        'انتهاك العزل الإداري: هذا الإعلان خارج نطاق صلاحيتك.',
        'Scope isolation violation: announcement is outside your allowed scope.'
      );
    }

    this.db
      .prepare(
        `INSERT OR IGNORE INTO announcement_acknowledgements (announcement_id, user_id, acknowledged_at)
         VALUES (?, ?, datetime('now'))`
      )
      .run(id, actor.userId);

    const updated = this.fetchSingleRow(id, actor.userId)!;
    return {
      announcementId: id,
      isAcknowledged: Number(updated.is_acknowledged) === 1,
      acknowledgementsCount: Number(updated.acknowledgements_count ?? 0),
    };
  }
}
