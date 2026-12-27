import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { writeAuditLog, type AuthenticatedActor } from '../auth';
import {
  DegreeTrack,
  RoleCode,
  type QaEvidenceItem,
  type QaEvidenceSourceType,
  type QaEvidenceStatus,
  type QaNcqaReportPayload,
  type QaReportType,
  type QaStandardCode,
  type QaStandardReadiness,
  type QaSurveyAnalytics,
  type QaSurveyAudience,
  type QaSurveyCategory,
  type QaSurveyItem,
  type QaSurveyQuestion,
  type QaSurveyQuestionAnalytics,
  type QaSurveyQuestionType,
  type QaSurveyStatus,
  type QaSystemCitationCandidate,
} from '../../src/types/sis';
import { countFacultyAdminLoad, getAcademicParameters, TERMINAL_STUDENT_STATES } from './academic-params';
import { Decree501Error } from './decree501.service';

export const ALL_QA_STANDARDS: QaStandardCode[] = [
  'STD1_GOVERNANCE',
  'STD2_PROGRAMS',
  'STD3_FACULTY',
  'STD4_STUDENTS_ASSESSMENT',
  'STD5_RESEARCH_INTEGRITY',
  'STD6_RESOURCES_QA',
];

const VALID_STANDARD_SET = new Set<string>(ALL_QA_STANDARDS);
const TERMINAL_STATE_SET = new Set<string>(TERMINAL_STUDENT_STATES);
const VALID_SOURCE_TYPE_SET = new Set<string>([
  'SYSTEM_CITATION',
  'DOCUMENT',
  'SURVEY_FINDING',
  'MEETING_MINUTES',
]);
const VALID_EVIDENCE_STATUS_SET = new Set<string>([
  'COLLECTED',
  'VERIFIED',
  'NEEDS_FOLLOWUP',
]);
const VALID_SURVEY_AUDIENCE_SET = new Set<string>(['ALL', 'STUDENTS', 'FACULTY']);
const VALID_SURVEY_CATEGORY_SET = new Set<string>([
  'COURSE_EVAL',
  'SUPERVISION_EVAL',
  'SERVICES_EVAL',
  'PROGRAM_EXIT',
  'GENERAL_QA',
]);
const VALID_SURVEY_STATUS_SET = new Set<string>(['DRAFT', 'PUBLISHED', 'CLOSED']);
const VALID_QUESTION_TYPE_SET = new Set<string>(['LIKERT_5', 'YES_NO', 'TEXT']);
const VALID_REPORT_TYPE_SET = new Set<string>([
  'self_evaluation',
  'academic_kpis',
  'survey_feedback',
  'governance_audit',
]);

const FACULTY_SURVEY_ROLES = new Set<RoleCode>([
  RoleCode.COURSE_INSTRUCTOR,
  RoleCode.ACADEMIC_SUPERVISOR,
  RoleCode.HEAD_OF_DEPARTMENT,
  RoleCode.COLLEGE_DEAN_GRAD_CHAIR,
  RoleCode.UNIVERSITY_GRAD_DIRECTOR,
  RoleCode.UNIVERSITY_VP_ACADEMIC,
  RoleCode.DEFENSE_COMMITTEE,
  RoleCode.GRADE_REVIEW_COMMITTEE,
]);

export function sanitizeEvidenceUrl(raw: unknown): string | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    throw new Decree501Error(
      400,
      'INVALID_ATTACHMENT_URL',
      'رابط المرفق يجب أن يكون نصاً صالحاً.',
      'Attachment URL must be a valid string.'
    );
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > 500) {
    throw new Decree501Error(
      400,
      'INVALID_ATTACHMENT_URL',
      'رابط المرفق طويل جداً.',
      'Attachment URL exceeds maximum length (500 characters).'
    );
  }
  // Allow safe internal path or http/https URLs only
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // reject below
  }
  throw new Decree501Error(
    400,
    'UNSAFE_ATTACHMENT_URL',
    'يُسمح فقط بروابط http/https أو المسارات الداخلية الآمنة للمرفقات.',
    'Only http://, https://, or safe internal relative paths are allowed for attachment URLs.'
  );
}

function safeParseJson(raw: unknown): Record<string, unknown> | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export class QaAccreditationService {
  constructor(private readonly db: Database.Database) {}

  private isActorEligibleForSurvey(
    actor: AuthenticatedActor,
    audience: QaSurveyAudience
  ): boolean {
    if (actor.activeRole === RoleCode.QUALITY_ASSURANCE_OFFICER) {
      return false;
    }
    if (audience === 'ALL') {
      return true;
    }
    if (audience === 'STUDENTS') {
      return actor.activeRole === RoleCode.GRADUATE_STUDENT;
    }
    if (audience === 'FACULTY') {
      return FACULTY_SURVEY_ROLES.has(actor.activeRole);
    }
    return false;
  }

  private getEligiblePopulationCount(audience: QaSurveyAudience): number {
    if (audience === 'STUDENTS') {
      const row = this.db
        .prepare("SELECT COUNT(DISTINCT user_id) as c FROM user_roles WHERE role_code = 'GRADUATE_STUDENT'")
        .get() as { c: number };
      return Math.max(1, Number(row?.c ?? 0));
    }
    if (audience === 'FACULTY') {
      const row = this.db
        .prepare(
          `SELECT COUNT(DISTINCT user_id) as c
           FROM user_roles
           WHERE role_code IN (
             'COURSE_INSTRUCTOR','ACADEMIC_SUPERVISOR','HEAD_OF_DEPARTMENT',
             'COLLEGE_DEAN_GRAD_CHAIR','UNIVERSITY_GRAD_DIRECTOR','UNIVERSITY_VP_ACADEMIC'
           )`
        )
        .get() as { c: number };
      return Math.max(1, Number(row?.c ?? 0));
    }
    const row = this.db.prepare('SELECT COUNT(*) as c FROM users').get() as { c: number };
    return Math.max(1, Number(row?.c ?? 0));
  }

  private mapEvidenceRow(r: Record<string, unknown>): QaEvidenceItem {
    return {
      id: String(r.id),
      standardCode: String(r.standard_code) as QaStandardCode,
      criterionRef: String(r.criterion_ref),
      titleAr: String(r.title_ar),
      titleEn: String(r.title_en),
      sourceType: String(r.source_type) as QaEvidenceSourceType,
      linkedEntityType: r.linked_entity_type ? String(r.linked_entity_type) : null,
      linkedEntityId: r.linked_entity_id ? String(r.linked_entity_id) : null,
      citationRef: String(r.citation_ref),
      citationSnapshot: safeParseJson(r.citation_snapshot_json),
      summaryAr: String(r.summary_ar ?? ''),
      summaryEn: String(r.summary_en ?? ''),
      attachmentUrl: r.attachment_url ? String(r.attachment_url) : null,
      verificationStatus: String(r.verification_status) as QaEvidenceStatus,
      collectedByUserId: String(r.collected_by_user_id),
      collectedByNameAr: String(r.collector_name_ar ?? ''),
      collectedByNameEn: String(r.collector_name_en ?? ''),
      verifiedAt: r.verified_at ? String(r.verified_at) : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  public computeStandardsReadiness(): QaStandardReadiness[] {
    const rows = this.db
      .prepare(
        `SELECT standard_code, verification_status, COUNT(*) as cnt
         FROM qa_evidence_items
         GROUP BY standard_code, verification_status`
      )
      .all() as Array<{ standard_code: string; verification_status: string; cnt: number }>;

    return ALL_QA_STANDARDS.map((std) => {
      const matching = rows.filter((r) => r.standard_code === std);
      const verifiedCount = Number(
        matching.find((m) => m.verification_status === 'VERIFIED')?.cnt ?? 0
      );
      const collectedCount = Number(
        matching.find((m) => m.verification_status === 'COLLECTED')?.cnt ?? 0
      );
      const needsFollowupCount = Number(
        matching.find((m) => m.verification_status === 'NEEDS_FOLLOWUP')?.cnt ?? 0
      );
      const totalEvidence = verifiedCount + collectedCount + needsFollowupCount;
      const readinessPct =
        totalEvidence === 0
          ? 0
          : Math.round(((verifiedCount + collectedCount * 0.5) / totalEvidence) * 100);
      return {
        standardCode: std,
        totalEvidence,
        verifiedCount,
        collectedCount,
        needsFollowupCount,
        readinessPct,
      };
    });
  }

  public listEvidence(filters?: {
    standardCode?: string;
    status?: string;
    sourceType?: string;
    q?: string;
  }): { items: QaEvidenceItem[]; standardsReadiness: QaStandardReadiness[] } {
    const clauses: string[] = ['1 = 1'];
    const args: unknown[] = [];

    if (filters?.standardCode && VALID_STANDARD_SET.has(filters.standardCode)) {
      clauses.push('e.standard_code = ?');
      args.push(filters.standardCode);
    }
    if (filters?.status && VALID_EVIDENCE_STATUS_SET.has(filters.status)) {
      clauses.push('e.verification_status = ?');
      args.push(filters.status);
    }
    if (filters?.sourceType && VALID_SOURCE_TYPE_SET.has(filters.sourceType)) {
      clauses.push('e.source_type = ?');
      args.push(filters.sourceType);
    }
    if (filters?.q && filters.q.trim()) {
      const like = `%${filters.q.trim()}%`;
      clauses.push(
        '(e.title_ar LIKE ? OR e.title_en LIKE ? OR e.citation_ref LIKE ? OR e.criterion_ref LIKE ? OR e.summary_ar LIKE ? OR e.summary_en LIKE ?)'
      );
      args.push(like, like, like, like, like, like);
    }

    const rows = this.db
      .prepare(
        `SELECT e.*, u.full_name_ar as collector_name_ar, u.full_name_en as collector_name_en
         FROM qa_evidence_items e
         JOIN users u ON u.id = e.collected_by_user_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY e.updated_at DESC, e.created_at DESC`
      )
      .all(...args) as Record<string, unknown>[];

    return {
      items: rows.map((r) => this.mapEvidenceRow(r)),
      standardsReadiness: this.computeStandardsReadiness(),
    };
  }

  public discoverSystemCitations(params?: {
    q?: string;
    category?: string;
  }): QaSystemCitationCandidate[] {
    const citedRows = this.db
      .prepare(
        `SELECT linked_entity_type, linked_entity_id
         FROM qa_evidence_items
         WHERE linked_entity_type IS NOT NULL AND linked_entity_id IS NOT NULL`
      )
      .all() as Array<{ linked_entity_type: string; linked_entity_id: string }>;

    const citedKeySet = new Set(
      citedRows.map((c) => `${c.linked_entity_type}:${c.linked_entity_id}`)
    );

    const candidates: QaSystemCitationCandidate[] = [];
    const cat = params?.category?.trim().toUpperCase() || 'ALL';

    // 1. Official Verified Documents (SHA-256 QR Certificates & Rosters)
    if (cat === 'ALL' || cat === 'DOCUMENTS') {
      const docs = this.db
        .prepare(
          `SELECT dv.hash, dv.serial_no, dv.form_type, dv.decree_ref, dv.issued_at, dv.revoked_at,
                  s.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                  c.code as course_code
           FROM document_verifications dv
           LEFT JOIN students s ON s.id = dv.student_id
           LEFT JOIN users u ON u.id = s.user_id
           LEFT JOIN courses c ON c.id = dv.course_id
           WHERE dv.revoked_at IS NULL
           ORDER BY dv.issued_at DESC
           LIMIT 12`
        )
        .all() as Record<string, unknown>[];

      for (const d of docs) {
        const refCode = String(d.serial_no || String(d.hash).slice(0, 12));
        const entityId = String(d.serial_no || d.hash);
        const key = `DocumentVerification:${entityId}`;
        const studentTxt = d.registration_no
          ? `${String(d.student_name_ar || '')} (${String(d.registration_no)})`
          : String(d.course_code || '');
        candidates.push({
          candidateKey: key,
          entityType: 'DocumentVerification',
          entityId,
          suggestedStandard:
            d.form_type === 'graduation_certificate'
              ? 'STD5_RESEARCH_INTEGRITY'
              : 'STD4_STUDENTS_ASSESSMENT',
          suggestedCriterionRef: d.form_type === 'graduation_certificate' ? '5.2' : '4.3',
          citationRef: refCode,
          titleAr: `وثيقة موثقة (${String(d.form_type)}) — ${refCode}`,
          titleEn: `QR-Verified Official Form (${String(d.form_type)}) — ${refCode}`,
          summaryAr: `وثيقة أصلية موثقة برمز SHA-256${studentTxt ? ` · ${studentTxt}` : ''}${d.decree_ref ? ` · القرار: ${String(d.decree_ref)}` : ''}`,
          summaryEn: `Cryptographically signed official record${d.course_code ? ` · Course ${String(d.course_code)}` : ''}${d.registration_no ? ` · Reg ${String(d.registration_no)}` : ''}`,
          timestamp: String(d.issued_at),
          alreadyCited: citedKeySet.has(key),
          snapshot: {
            serialNo: d.serial_no ?? null,
            hashPrefix: String(d.hash).slice(0, 16),
            formType: d.form_type,
            decreeRef: d.decree_ref ?? null,
            registrationNo: d.registration_no ?? null,
            courseCode: d.course_code ?? null,
          },
        });
      }
    }

    // 2. Theses & Plagiarism Compliance Records
    if (cat === 'ALL' || cat === 'THESES') {
      const theses = this.db
        .prepare(
          `SELECT t.id, t.title_ar, t.title_en, t.plagiarism_pct, t.verdict, t.decree_ref, t.defense_date,
                  s.registration_no, u.full_name_ar as student_name_ar, u.full_name_en as student_name_en
           FROM theses t
           JOIN students s ON s.id = t.student_id
           JOIN users u ON u.id = s.user_id
           ORDER BY t.proposal_approved_at DESC
           LIMIT 12`
        )
        .all() as Record<string, unknown>[];

      for (const th of theses) {
        const entityId = String(th.id);
        const key = `Thesis:${entityId}`;
        const plag = th.plagiarism_pct !== null && th.plagiarism_pct !== undefined ? Number(th.plagiarism_pct) : null;
        candidates.push({
          candidateKey: key,
          entityType: 'Thesis',
          entityId,
          suggestedStandard: 'STD5_RESEARCH_INTEGRITY',
          suggestedCriterionRef: '5.1',
          citationRef: String(th.decree_ref || `THS-${String(th.registration_no)}`),
          titleAr: `رسالة علمية: ${String(th.title_ar).slice(0, 72)}`,
          titleEn: `Thesis Record: ${String(th.title_en).slice(0, 72)}`,
          summaryAr: `الباحث: ${String(th.student_name_ar)} (${String(th.registration_no)}) · نسبة الاستلال: ${plag !== null ? `${plag}%` : 'قيد الفحص'}${th.verdict ? ` · القرار: ${String(th.verdict)}` : ''}`,
          summaryEn: `Researcher: ${String(th.student_name_en)} (${String(th.registration_no)}) · Plagiarism: ${plag !== null ? `${plag}%` : 'Pending'}${th.verdict ? ` · Verdict: ${String(th.verdict)}` : ''}`,
          timestamp: th.defense_date ? String(th.defense_date) : null,
          alreadyCited: citedKeySet.has(key),
          snapshot: {
            thesisId: entityId,
            registrationNo: th.registration_no,
            plagiarismPct: plag,
            verdict: th.verdict ?? null,
            decreeRef: th.decree_ref ?? null,
          },
        });
      }
    }

    // 3. Immutable Audit Logs (High-Governance Events)
    if (cat === 'ALL' || cat === 'AUDIT') {
      const audits = this.db
        .prepare(
          `SELECT a.id, a.action, a.entity_type, a.entity_id, a.role_used, a.decree_ref, a.created_at,
                  u.full_name_ar as actor_name_ar, u.full_name_en as actor_name_en
           FROM audit_logs a
           JOIN users u ON u.id = a.user_id
           ORDER BY a.created_at DESC, a.rowid DESC
           LIMIT 15`
        )
        .all() as Record<string, unknown>[];

      for (const a of audits) {
        const entityId = String(a.id);
        const key = `AuditLog:${entityId}`;
        candidates.push({
          candidateKey: key,
          entityType: 'AuditLog',
          entityId,
          suggestedStandard: 'STD1_GOVERNANCE',
          suggestedCriterionRef: '1.3',
          citationRef: String(a.decree_ref || entityId),
          titleAr: `سجل تدقيق غير قابل للتعديل: ${String(a.action)}`,
          titleEn: `Immutable Audit Event: ${String(a.action)}`,
          summaryAr: `المنفذ: ${String(a.actor_name_ar)} (${String(a.role_used)}) · الكيان: ${String(a.entity_type)}/${String(a.entity_id)}`,
          summaryEn: `Actor: ${String(a.actor_name_en)} (${String(a.role_used)}) · Target: ${String(a.entity_type)}/${String(a.entity_id)}`,
          timestamp: String(a.created_at),
          alreadyCited: citedKeySet.has(key),
          snapshot: {
            auditLogId: entityId,
            action: a.action,
            entityType: a.entity_type,
            entityId: a.entity_id,
            roleUsed: a.role_used,
            decreeRef: a.decree_ref ?? null,
            createdAt: a.created_at,
          },
        });
      }
    }

    // 4. Finalized Smart Attendance Sessions
    if (cat === 'ALL' || cat === 'ATTENDANCE') {
      const sessions = this.db
        .prepare(
          `SELECT s.id, s.session_number, s.term_code, s.topic_ar, s.topic_en, s.finalized_at, s.opened_at,
                  c.code as course_code, c.title_ar as course_title_ar, c.title_en as course_title_en,
                  (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id = s.id AND r.status IN ('PRESENT','LATE')) as attended_count,
                  (SELECT COUNT(*) FROM attendance_records r WHERE r.session_id = s.id) as total_count
           FROM attendance_sessions s
           JOIN courses c ON c.id = s.course_id
           WHERE s.status = 'FINALIZED'
           ORDER BY s.finalized_at DESC
           LIMIT 10`
        )
        .all() as Record<string, unknown>[];

      for (const s of sessions) {
        const entityId = String(s.id);
        const key = `AttendanceSession:${entityId}`;
        candidates.push({
          candidateKey: key,
          entityType: 'AttendanceSession',
          entityId,
          suggestedStandard: 'STD4_STUDENTS_ASSESSMENT',
          suggestedCriterionRef: '4.4',
          citationRef: `ATD-${String(s.course_code)}-S${String(s.session_number)}`,
          titleAr: `جلسة حضور ذكي معتمدة: ${String(s.course_code)} (#${String(s.session_number)})`,
          titleEn: `Finalized Smart Attendance Session: ${String(s.course_code)} (#${String(s.session_number)})`,
          summaryAr: `${String(s.course_title_ar)} (${String(s.term_code)}) · الحضور: ${Number(s.attended_count)}/${Number(s.total_count)}`,
          summaryEn: `${String(s.course_title_en)} (${String(s.term_code)}) · Present: ${Number(s.attended_count)}/${Number(s.total_count)}`,
          timestamp: String(s.finalized_at || s.opened_at),
          alreadyCited: citedKeySet.has(key),
          snapshot: {
            sessionId: entityId,
            courseCode: s.course_code,
            termCode: s.term_code,
            sessionNumber: Number(s.session_number),
            attendedCount: Number(s.attended_count),
            totalCount: Number(s.total_count),
          },
        });
      }
    }

    // 5. Academic Programs
    if (cat === 'ALL' || cat === 'PROGRAMS') {
      const progs = this.db
        .prepare(
          `SELECT p.id, p.code, p.name_ar, p.name_en, p.degree_track, p.required_credits,
                  p.min_course_pass_grade, p.min_graduation_gpa, d.name_ar as dept_ar, d.name_en as dept_en
           FROM academic_programs p
           JOIN departments d ON d.id = p.department_id
           ORDER BY p.code ASC`
        )
        .all() as Record<string, unknown>[];

      for (const p of progs) {
        const entityId = String(p.id);
        const key = `AcademicProgram:${entityId}`;
        candidates.push({
          candidateKey: key,
          entityType: 'AcademicProgram',
          entityId,
          suggestedStandard: 'STD2_PROGRAMS',
          suggestedCriterionRef: '2.1',
          citationRef: `PRG-${String(p.code)}-501`,
          titleAr: `توصيف البرنامج الأكاديمي: ${String(p.name_ar)} (${String(p.code)})`,
          titleEn: `Program Specification: ${String(p.name_en)} (${String(p.code)})`,
          summaryAr: `${String(p.dept_ar)} · الوحدات المطلوبة: ${Number(p.required_credits)} · النجاح: ≥${Number(p.min_course_pass_grade)}% · التخرج: ≥${Number(p.min_graduation_gpa)}%`,
          summaryEn: `${String(p.dept_en)} · Required Credits: ${Number(p.required_credits)} · Pass: ≥${Number(p.min_course_pass_grade)}% · Grad GPA: ≥${Number(p.min_graduation_gpa)}%`,
          timestamp: null,
          alreadyCited: citedKeySet.has(key),
          snapshot: {
            programId: entityId,
            code: p.code,
            degreeTrack: p.degree_track,
            requiredCredits: Number(p.required_credits),
            minCoursePassGrade: Number(p.min_course_pass_grade),
            minGraduationGpa: Number(p.min_graduation_gpa),
          },
        });
      }
    }

    const q = params?.q?.trim().toLowerCase() || '';
    if (!q) return candidates;
    return candidates.filter((c) =>
      `${c.titleAr} ${c.titleEn} ${c.citationRef} ${c.summaryAr} ${c.summaryEn} ${c.entityType}`
        .toLowerCase()
        .includes(q)
    );
  }

  public createEvidence(params: {
    standardCode: string;
    criterionRef: string;
    titleAr: string;
    titleEn: string;
    sourceType: string;
    linkedEntityType?: string | null;
    linkedEntityId?: string | null;
    citationRef: string;
    citationSnapshot?: Record<string, unknown> | null;
    summaryAr?: string;
    summaryEn?: string;
    attachmentUrl?: string | null;
    verificationStatus?: string;
    actor: AuthenticatedActor;
    ipAddress?: string;
  }): QaEvidenceItem {
    if (!VALID_STANDARD_SET.has(params.standardCode)) {
      throw new Decree501Error(
        400,
        'INVALID_STANDARD_CODE',
        'رمز معيار الجودة غير صالح.',
        'Invalid NCQAAA quality standard code.'
      );
    }
    if (!VALID_SOURCE_TYPE_SET.has(params.sourceType)) {
      throw new Decree501Error(
        400,
        'INVALID_SOURCE_TYPE',
        'نوع مصدر الدليل غير صالح.',
        'Invalid evidence source type.'
      );
    }
    const status =
      params.verificationStatus && VALID_EVIDENCE_STATUS_SET.has(params.verificationStatus)
        ? (params.verificationStatus as QaEvidenceStatus)
        : 'COLLECTED';

    const criterionRef = String(params.criterionRef || '').trim().slice(0, 32);
    const titleAr = String(params.titleAr || '').trim().slice(0, 220);
    const titleEn = String(params.titleEn || '').trim().slice(0, 220);
    const citationRef = String(params.citationRef || '').trim().slice(0, 120);
    const summaryAr = String(params.summaryAr || '').trim().slice(0, 1500);
    const summaryEn = String(params.summaryEn || '').trim().slice(0, 1500);
    const safeUrl = sanitizeEvidenceUrl(params.attachmentUrl);

    if (!criterionRef || !titleAr || !titleEn || !citationRef) {
      throw new Decree501Error(
        400,
        'MISSING_EVIDENCE_FIELDS',
        'يرجى إدخال رمز المؤشر، وعنوان الدليل بالعربية والإنجليزية، والمرجع/الاستشهاد.',
        'Criterion ref, bilingual titles, and citation reference are required.'
      );
    }

    const id = `qa-ev-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();
    const verifiedAt = status === 'VERIFIED' ? nowIso : null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO qa_evidence_items (
            id, standard_code, criterion_ref, title_ar, title_en, source_type,
            linked_entity_type, linked_entity_id, citation_ref, citation_snapshot_json,
            summary_ar, summary_en, attachment_url, verification_status,
            collected_by_user_id, verified_at, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          params.standardCode,
          criterionRef,
          titleAr,
          titleEn,
          params.sourceType,
          params.linkedEntityType?.trim() || null,
          params.linkedEntityId?.trim() || null,
          citationRef,
          params.citationSnapshot ? JSON.stringify(params.citationSnapshot) : null,
          summaryAr,
          summaryEn,
          safeUrl,
          status,
          params.actor.userId,
          verifiedAt,
          nowIso,
          nowIso
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'QA_EVIDENCE_COLLECTED',
        entityType: 'QaEvidence',
        entityId: id,
        newValues: {
          standardCode: params.standardCode,
          criterionRef,
          citationRef,
          sourceType: params.sourceType,
          verificationStatus: status,
          linkedEntityType: params.linkedEntityType ?? null,
          linkedEntityId: params.linkedEntityId ?? null,
        },
        decreeRef: citationRef,
        ipAddress: params.ipAddress,
      });
    })();

    const row = this.db
      .prepare(
        `SELECT e.*, u.full_name_ar as collector_name_ar, u.full_name_en as collector_name_en
         FROM qa_evidence_items e
         JOIN users u ON u.id = e.collected_by_user_id
         WHERE e.id = ?`
      )
      .get(id) as Record<string, unknown>;
    return this.mapEvidenceRow(row);
  }

  public updateEvidence(params: {
    id: string;
    verificationStatus?: string;
    summaryAr?: string;
    summaryEn?: string;
    attachmentUrl?: string | null;
    actor: AuthenticatedActor;
    ipAddress?: string;
  }): QaEvidenceItem {
    const existing = this.db
      .prepare('SELECT * FROM qa_evidence_items WHERE id = ?')
      .get(params.id) as Record<string, unknown> | undefined;

    if (!existing) {
      throw new Decree501Error(
        404,
        'EVIDENCE_NOT_FOUND',
        'سجل الدليل غير موجود.',
        'QA evidence item not found.'
      );
    }

    const nextStatus =
      params.verificationStatus !== undefined
        ? VALID_EVIDENCE_STATUS_SET.has(params.verificationStatus)
          ? (params.verificationStatus as QaEvidenceStatus)
          : (() => {
              throw new Decree501Error(
                400,
                'INVALID_EVIDENCE_STATUS',
                'حالة اعتماد الدليل غير صالحة.',
                'Invalid evidence verification status.'
              );
            })()
        : (String(existing.verification_status) as QaEvidenceStatus);

    const nextSummaryAr =
      params.summaryAr !== undefined
        ? String(params.summaryAr).trim().slice(0, 1500)
        : String(existing.summary_ar ?? '');
    const nextSummaryEn =
      params.summaryEn !== undefined
        ? String(params.summaryEn).trim().slice(0, 1500)
        : String(existing.summary_en ?? '');
    const nextUrl =
      params.attachmentUrl !== undefined
        ? sanitizeEvidenceUrl(params.attachmentUrl)
        : existing.attachment_url
          ? String(existing.attachment_url)
          : null;

    const nowIso = new Date().toISOString();
    const verifiedAt =
      nextStatus === 'VERIFIED'
        ? String(existing.verified_at || nowIso)
        : nextStatus === 'COLLECTED'
          ? null
          : existing.verified_at
            ? String(existing.verified_at)
            : null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE qa_evidence_items
           SET verification_status = ?, summary_ar = ?, summary_en = ?, attachment_url = ?,
               verified_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          nextStatus,
          nextSummaryAr,
          nextSummaryEn,
          nextUrl,
          verifiedAt,
          nowIso,
          params.id
        );

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: nextStatus === 'VERIFIED' ? 'QA_EVIDENCE_VERIFIED' : 'QA_EVIDENCE_UPDATED',
        entityType: 'QaEvidence',
        entityId: params.id,
        oldValues: { verificationStatus: existing.verification_status },
        newValues: { verificationStatus: nextStatus },
        decreeRef: String(existing.citation_ref),
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.db
      .prepare(
        `SELECT e.*, u.full_name_ar as collector_name_ar, u.full_name_en as collector_name_en
         FROM qa_evidence_items e
         JOIN users u ON u.id = e.collected_by_user_id
         WHERE e.id = ?`
      )
      .get(params.id) as Record<string, unknown>;
    return this.mapEvidenceRow(updated);
  }

  public deleteEvidence(id: string, actor: AuthenticatedActor, ipAddress?: string): void {
    const existing = this.db
      .prepare('SELECT id, citation_ref, title_en FROM qa_evidence_items WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    if (!existing) {
      throw new Decree501Error(
        404,
        'EVIDENCE_NOT_FOUND',
        'سجل الدليل غير موجود.',
        'QA evidence item not found.'
      );
    }

    this.db.transaction(() => {
      this.db.prepare('DELETE FROM qa_evidence_items WHERE id = ?').run(id);
      writeAuditLog(this.db, {
        userId: actor.userId,
        roleUsed: actor.activeRole,
        action: 'QA_EVIDENCE_DELETED',
        entityType: 'QaEvidence',
        entityId: id,
        oldValues: {
          citationRef: existing.citation_ref,
          titleEn: existing.title_en,
        },
        decreeRef: String(existing.citation_ref),
        ipAddress,
      });
    })();
  }

  private hydrateSurveyRow(
    r: Record<string, unknown>,
    actor: AuthenticatedActor
  ): QaSurveyItem {
    const surveyId = String(r.id);
    const questions = (
      this.db
        .prepare(
          `SELECT id, survey_id, order_index, question_type, prompt_ar, prompt_en, is_required
           FROM qa_survey_questions
           WHERE survey_id = ?
           ORDER BY order_index ASC`
        )
        .all(surveyId) as Record<string, unknown>[]
    ).map(
      (q): QaSurveyQuestion => ({
        id: String(q.id),
        surveyId: String(q.survey_id),
        orderIndex: Number(q.order_index),
        questionType: String(q.question_type) as QaSurveyQuestionType,
        promptAr: String(q.prompt_ar),
        promptEn: String(q.prompt_en),
        isRequired: Number(q.is_required) === 1,
      })
    );

    const responseCount = Number(
      (
        this.db
          .prepare('SELECT COUNT(*) as c FROM qa_survey_responses WHERE survey_id = ?')
          .get(surveyId) as { c: number }
      ).c
    );

    const audience = String(r.target_audience) as QaSurveyAudience;
    const eligiblePopulationCount = this.getEligiblePopulationCount(audience);
    const responseRatePct = Math.min(
      100,
      Math.round((responseCount / Math.max(1, eligiblePopulationCount)) * 100)
    );

    const hasResponded = Boolean(
      this.db
        .prepare(
          'SELECT id FROM qa_survey_responses WHERE survey_id = ? AND respondent_user_id = ?'
        )
        .get(surveyId, actor.userId)
    );

    return {
      id: surveyId,
      code: String(r.code),
      titleAr: String(r.title_ar),
      titleEn: String(r.title_en),
      descriptionAr: String(r.description_ar ?? ''),
      descriptionEn: String(r.description_en ?? ''),
      purposeCategory: String(r.purpose_category) as QaSurveyCategory,
      targetAudience: audience,
      linkedStandardCode: String(r.linked_standard_code) as QaStandardCode,
      status: String(r.status) as QaSurveyStatus,
      isAnonymous: Number(r.is_anonymous) === 1,
      publishedAt: r.published_at ? String(r.published_at) : null,
      closesAt: r.closes_at ? String(r.closes_at) : null,
      createdByUserId: String(r.created_by_user_id),
      createdByNameAr: String(r.creator_name_ar ?? ''),
      createdByNameEn: String(r.creator_name_en ?? ''),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      questions,
      responseCount,
      eligiblePopulationCount,
      responseRatePct,
      hasResponded,
      eligibleForActor: this.isActorEligibleForSurvey(actor, audience),
    };
  }

  public listSurveys(actor: AuthenticatedActor, onlyActiveForActor = false): QaSurveyItem[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, u.full_name_ar as creator_name_ar, u.full_name_en as creator_name_en
         FROM qa_surveys s
         JOIN users u ON u.id = s.created_by_user_id
         ORDER BY
           CASE s.status WHEN 'PUBLISHED' THEN 1 WHEN 'DRAFT' THEN 2 ELSE 3 END,
           s.created_at DESC`
      )
      .all() as Record<string, unknown>[];

    const hydrated = rows.map((r) => this.hydrateSurveyRow(r, actor));
    if (!onlyActiveForActor) return hydrated;

    const nowMs = Date.now();
    return hydrated.filter(
      (s) =>
        s.status === 'PUBLISHED' &&
        s.eligibleForActor &&
        (!s.closesAt || Date.parse(s.closesAt) > nowMs)
    );
  }

  public createSurvey(params: {
    titleAr: string;
    titleEn: string;
    descriptionAr?: string;
    descriptionEn?: string;
    purposeCategory: string;
    targetAudience: string;
    linkedStandardCode: string;
    isAnonymous?: boolean;
    publishImmediately?: boolean;
    closesAt?: string | null;
    questions: Array<{
      questionType: string;
      promptAr: string;
      promptEn: string;
      isRequired?: boolean;
    }>;
    actor: AuthenticatedActor;
    ipAddress?: string;
  }): QaSurveyItem {
    const titleAr = String(params.titleAr || '').trim().slice(0, 220);
    const titleEn = String(params.titleEn || '').trim().slice(0, 220);
    const descriptionAr = String(params.descriptionAr || '').trim().slice(0, 1200);
    const descriptionEn = String(params.descriptionEn || '').trim().slice(0, 1200);

    if (!titleAr || !titleEn) {
      throw new Decree501Error(
        400,
        'MISSING_SURVEY_TITLE',
        'يرجى إدخال عنوان الاستبيان باللغتين العربية والإنجليزية.',
        'Survey title in both Arabic and English is required.'
      );
    }
    if (!VALID_SURVEY_CATEGORY_SET.has(params.purposeCategory)) {
      throw new Decree501Error(
        400,
        'INVALID_SURVEY_CATEGORY',
        'تصنيف الاستبيان غير صالح.',
        'Invalid survey purpose category.'
      );
    }
    if (!VALID_SURVEY_AUDIENCE_SET.has(params.targetAudience)) {
      throw new Decree501Error(
        400,
        'INVALID_SURVEY_AUDIENCE',
        'الفئة المستهدفة للاستبيان غير صالحة.',
        'Invalid survey target audience.'
      );
    }
    if (!VALID_STANDARD_SET.has(params.linkedStandardCode)) {
      throw new Decree501Error(
        400,
        'INVALID_STANDARD_CODE',
        'معيار الجودة المرتبط غير صالح.',
        'Invalid linked NCQAAA standard code.'
      );
    }
    if (!Array.isArray(params.questions) || params.questions.length === 0 || params.questions.length > 25) {
      throw new Decree501Error(
        400,
        'INVALID_SURVEY_QUESTIONS',
        'يجب أن يتضمن الاستبيان سؤالاً واحداً على الأقل وبحد أقصى 25 سؤالاً.',
        'Survey must include between 1 and 25 questions.'
      );
    }

    const sanitizedQuestions = params.questions.map((q, idx) => {
      if (!VALID_QUESTION_TYPE_SET.has(q.questionType)) {
        throw new Decree501Error(
          400,
          'INVALID_QUESTION_TYPE',
          'نوع السؤال غير مدعوم.',
          'Unsupported survey question type.'
        );
      }
      const promptAr = String(q.promptAr || '').trim().slice(0, 500);
      const promptEn = String(q.promptEn || '').trim().slice(0, 500);
      if (!promptAr || !promptEn) {
        throw new Decree501Error(
          400,
          'MISSING_QUESTION_PROMPT',
          `يرجى إدخال نص السؤال رقم (${idx + 1}) باللغتين.`,
          `Question #${idx + 1} prompt is required in both Arabic and English.`
        );
      }
      return {
        id: `qa-q-${crypto.randomUUID().slice(0, 10)}`,
        orderIndex: idx + 1,
        questionType: q.questionType as QaSurveyQuestionType,
        promptAr,
        promptEn,
        isRequired: q.isRequired !== false ? 1 : 0,
      };
    });

    const id = `qa-srv-${crypto.randomUUID().slice(0, 10)}`;
    const year = new Date().getFullYear();
    const prefix = `QA-SRV-${year}-`;
    const maxSeq = this.db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(code, LENGTH(?) + 1) AS INTEGER)) as max_seq
         FROM qa_surveys WHERE code LIKE ?`
      )
      .get(prefix, `${prefix}%`) as { max_seq: number | null };
    const code = `${prefix}${String((maxSeq?.max_seq ?? 0) + 1).padStart(3, '0')}`;

    const nowIso = new Date().toISOString();
    const status: QaSurveyStatus = params.publishImmediately ? 'PUBLISHED' : 'DRAFT';
    const publishedAt = params.publishImmediately ? nowIso : null;
    const closesAt =
      params.closesAt && params.closesAt.trim() && !Number.isNaN(Date.parse(params.closesAt))
        ? new Date(params.closesAt).toISOString()
        : null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO qa_surveys (
            id, code, title_ar, title_en, description_ar, description_en,
            purpose_category, target_audience, linked_standard_code, status,
            is_anonymous, published_at, closes_at, created_by_user_id, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          code,
          titleAr,
          titleEn,
          descriptionAr,
          descriptionEn,
          params.purposeCategory,
          params.targetAudience,
          params.linkedStandardCode,
          status,
          params.isAnonymous !== false ? 1 : 0,
          publishedAt,
          closesAt,
          params.actor.userId,
          nowIso,
          nowIso
        );

      const insQ = this.db.prepare(
        `INSERT INTO qa_survey_questions (
          id, survey_id, order_index, question_type, prompt_ar, prompt_en, is_required
        ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const q of sanitizedQuestions) {
        insQ.run(q.id, id, q.orderIndex, q.questionType, q.promptAr, q.promptEn, q.isRequired);
      }

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: params.publishImmediately ? 'QA_SURVEY_PUBLISHED' : 'QA_SURVEY_CREATED',
        entityType: 'QaSurvey',
        entityId: id,
        newValues: {
          code,
          targetAudience: params.targetAudience,
          linkedStandardCode: params.linkedStandardCode,
          status,
          questionsCount: sanitizedQuestions.length,
        },
        decreeRef: code,
        ipAddress: params.ipAddress,
      });
    })();

    const row = this.db
      .prepare(
        `SELECT s.*, u.full_name_ar as creator_name_ar, u.full_name_en as creator_name_en
         FROM qa_surveys s
         JOIN users u ON u.id = s.created_by_user_id
         WHERE s.id = ?`
      )
      .get(id) as Record<string, unknown>;
    return this.hydrateSurveyRow(row, params.actor);
  }

  public updateSurveyStatus(params: {
    surveyId: string;
    status: string;
    actor: AuthenticatedActor;
    ipAddress?: string;
  }): QaSurveyItem {
    if (!VALID_SURVEY_STATUS_SET.has(params.status)) {
      throw new Decree501Error(
        400,
        'INVALID_SURVEY_STATUS',
        'حالة الاستبيان غير صالحة.',
        'Invalid survey status.'
      );
    }

    const existing = this.db
      .prepare('SELECT * FROM qa_surveys WHERE id = ?')
      .get(params.surveyId) as Record<string, unknown> | undefined;
    if (!existing) {
      throw new Decree501Error(
        404,
        'SURVEY_NOT_FOUND',
        'الاستبيان المطلوب غير موجود.',
        'Survey not found.'
      );
    }

    const nextStatus = params.status as QaSurveyStatus;
    const nowIso = new Date().toISOString();
    const publishedAt =
      nextStatus === 'PUBLISHED'
        ? String(existing.published_at || nowIso)
        : existing.published_at
          ? String(existing.published_at)
          : null;
    const closesAt =
      nextStatus === 'CLOSED'
        ? nowIso
        : nextStatus === 'PUBLISHED'
          ? null
          : existing.closes_at
            ? String(existing.closes_at)
            : null;

    this.db.transaction(() => {
      this.db
        .prepare(
          `UPDATE qa_surveys
           SET status = ?, published_at = ?, closes_at = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(nextStatus, publishedAt, closesAt, nowIso, params.surveyId);

      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action:
          nextStatus === 'PUBLISHED'
            ? 'QA_SURVEY_PUBLISHED'
            : nextStatus === 'CLOSED'
              ? 'QA_SURVEY_CLOSED'
              : 'QA_SURVEY_STATUS_UPDATED',
        entityType: 'QaSurvey',
        entityId: params.surveyId,
        oldValues: { status: existing.status },
        newValues: { status: nextStatus },
        decreeRef: String(existing.code),
        ipAddress: params.ipAddress,
      });
    })();

    const updated = this.db
      .prepare(
        `SELECT s.*, u.full_name_ar as creator_name_ar, u.full_name_en as creator_name_en
         FROM qa_surveys s
         JOIN users u ON u.id = s.created_by_user_id
         WHERE s.id = ?`
      )
      .get(params.surveyId) as Record<string, unknown>;
    return this.hydrateSurveyRow(updated, params.actor);
  }

  public submitSurveyResponse(params: {
    surveyId: string;
    answers: Array<{
      questionId: string;
      numericValue?: number | null;
      textValue?: string | null;
    }>;
    actor: AuthenticatedActor;
    ipAddress?: string;
  }): { responseId: string; surveyCode: string } {
    const surveyRow = this.db
      .prepare('SELECT * FROM qa_surveys WHERE id = ?')
      .get(params.surveyId) as Record<string, unknown> | undefined;

    if (!surveyRow) {
      throw new Decree501Error(
        404,
        'SURVEY_NOT_FOUND',
        'الاستبيان غير موجود.',
        'Survey not found.'
      );
    }

    if (String(surveyRow.status) !== 'PUBLISHED') {
      throw new Decree501Error(
        409,
        'SURVEY_NOT_PUBLISHED',
        'هذا الاستبيان غير متاح للتعبئة حالياً.',
        'This survey is not currently open for responses.'
      );
    }

    if (surveyRow.closes_at && Date.parse(String(surveyRow.closes_at)) <= Date.now()) {
      throw new Decree501Error(
        409,
        'SURVEY_EXPIRED',
        'انتهت المهلة المحددة للمشاركة في هذا الاستبيان.',
        'This survey window has closed.'
      );
    }

    const audience = String(surveyRow.target_audience) as QaSurveyAudience;
    if (!this.isActorEligibleForSurvey(params.actor, audience)) {
      throw new Decree501Error(
        403,
        'SURVEY_AUDIENCE_MISMATCH',
        'هذا الاستبيان مخصص لفئة مستهدفة مختلفة عن دورك الحالي.',
        'Your current role is not part of the target audience for this survey.'
      );
    }

    const already = this.db
      .prepare(
        'SELECT id FROM qa_survey_responses WHERE survey_id = ? AND respondent_user_id = ?'
      )
      .get(params.surveyId, params.actor.userId);
    if (already) {
      throw new Decree501Error(
        409,
        'ALREADY_RESPONDED',
        'تم تسجيل مشاركتك في هذا الاستبيان مسبقاً — لا يُسمح بالتكرار.',
        'You have already submitted a response to this survey.'
      );
    }

    const questions = this.db
      .prepare(
        'SELECT id, question_type, is_required, prompt_ar, prompt_en FROM qa_survey_questions WHERE survey_id = ? ORDER BY order_index ASC'
      )
      .all(params.surveyId) as Array<{
      id: string;
      question_type: QaSurveyQuestionType;
      is_required: number;
      prompt_ar: string;
      prompt_en: string;
    }>;

    const answerMap = new Map<
      string,
      { numericValue?: number | null; textValue?: string | null }
    >();
    if (Array.isArray(params.answers)) {
      for (const a of params.answers) {
        if (a && typeof a.questionId === 'string') {
          answerMap.set(a.questionId, a);
        }
      }
    }

    const validatedAnswers: Array<{
      questionId: string;
      numericValue: number | null;
      textValue: string | null;
    }> = [];

    for (const q of questions) {
      const provided = answerMap.get(q.id);
      if (q.question_type === 'LIKERT_5') {
        const val = provided?.numericValue;
        if (val === undefined || val === null) {
          if (q.is_required === 1) {
            throw new Decree501Error(
              400,
              'MISSING_REQUIRED_ANSWER',
              `يرجى الإجابة على السؤال الإلزامي: ${q.prompt_ar}`,
              `Please answer required question: ${q.prompt_en}`
            );
          }
          continue;
        }
        const n = Number(val);
        if (!Number.isInteger(n) || n < 1 || n > 5) {
          throw new Decree501Error(
            400,
            'INVALID_LIKERT_VALUE',
            'تقييم مقياس ليكرت يجب أن يكون رقماً صحيحاً من 1 إلى 5.',
            'Likert rating must be an integer between 1 and 5.'
          );
        }
        validatedAnswers.push({ questionId: q.id, numericValue: n, textValue: null });
      } else if (q.question_type === 'YES_NO') {
        const val = provided?.numericValue;
        if (val === undefined || val === null) {
          if (q.is_required === 1) {
            throw new Decree501Error(
              400,
              'MISSING_REQUIRED_ANSWER',
              `يرجى الإجابة على السؤال الإلزامي: ${q.prompt_ar}`,
              `Please answer required question: ${q.prompt_en}`
            );
          }
          continue;
        }
        const n = Number(val);
        if (n !== 0 && n !== 1) {
          throw new Decree501Error(
            400,
            'INVALID_YES_NO_VALUE',
            'قيمة سؤال نعم/لا غير صالحة.',
            'Yes/No answer must be 1 or 0.'
          );
        }
        validatedAnswers.push({ questionId: q.id, numericValue: n, textValue: null });
      } else {
        const txt =
          typeof provided?.textValue === 'string' ? provided.textValue.trim().slice(0, 2000) : '';
        if (!txt && q.is_required === 1) {
          throw new Decree501Error(
            400,
            'MISSING_REQUIRED_ANSWER',
            `يرجى استيفاء السؤال النصي الإلزامي: ${q.prompt_ar}`,
            `Please complete required text question: ${q.prompt_en}`
          );
        }
        if (txt) {
          validatedAnswers.push({ questionId: q.id, numericValue: null, textValue: txt });
        }
      }
    }

    const responseId = `qa-resp-${crypto.randomUUID().slice(0, 10)}`;
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO qa_survey_responses (
            id, survey_id, respondent_user_id, respondent_role, submitted_at
          ) VALUES (?, ?, ?, ?, ?)`
        )
        .run(responseId, params.surveyId, params.actor.userId, params.actor.activeRole, nowIso);

      const insAns = this.db.prepare(
        `INSERT INTO qa_survey_answers (id, response_id, question_id, numeric_value, text_value)
         VALUES (?, ?, ?, ?, ?)`
      );
      for (const va of validatedAnswers) {
        insAns.run(
          `qa-ans-${crypto.randomUUID().slice(0, 10)}`,
          responseId,
          va.questionId,
          va.numericValue,
          va.textValue
        );
      }

      // Preserve respondent anonymity in AuditLog when is_anonymous = 1
      writeAuditLog(this.db, {
        userId: params.actor.userId,
        roleUsed: params.actor.activeRole,
        action: 'QA_SURVEY_RESPONSE_SUBMITTED',
        entityType: 'QaSurvey',
        entityId: params.surveyId,
        newValues: {
          surveyCode: surveyRow.code,
          anonymous: Number(surveyRow.is_anonymous) === 1,
          answeredCount: validatedAnswers.length,
        },
        decreeRef: String(surveyRow.code),
        ipAddress: params.ipAddress,
      });
    })();

    return {
      responseId,
      surveyCode: String(surveyRow.code),
    };
  }

  public getSurveyAnalytics(surveyId: string, actor: AuthenticatedActor): QaSurveyAnalytics {
    const surveyRow = this.db
      .prepare(
        `SELECT s.*, u.full_name_ar as creator_name_ar, u.full_name_en as creator_name_en
         FROM qa_surveys s
         JOIN users u ON u.id = s.created_by_user_id
         WHERE s.id = ?`
      )
      .get(surveyId) as Record<string, unknown> | undefined;

    if (!surveyRow) {
      throw new Decree501Error(
        404,
        'SURVEY_NOT_FOUND',
        'الاستبيان غير موجود.',
        'Survey not found.'
      );
    }

    const survey = this.hydrateSurveyRow(surveyRow, actor);
    const answers = this.db
      .prepare(
        `SELECT a.question_id, a.numeric_value, a.text_value, r.submitted_at, r.respondent_role
         FROM qa_survey_answers a
         JOIN qa_survey_responses r ON r.id = a.response_id
         WHERE r.survey_id = ?
         ORDER BY r.submitted_at DESC`
      )
      .all(surveyId) as Array<{
      question_id: string;
      numeric_value: number | null;
      text_value: string | null;
      submitted_at: string;
      respondent_role: string;
    }>;

    const questionStats: QaSurveyQuestionAnalytics[] = [];
    const likertMeans: number[] = [];
    const likertSatShares: number[] = [];

    for (const q of survey.questions) {
      const qAnswers = answers.filter((a) => a.question_id === q.id);
      const dist = { rating1: 0, rating2: 0, rating3: 0, rating4: 0, rating5: 0 };
      let yesCount = 0;
      let noCount = 0;
      const textComments: Array<{ submittedAt: string; roleCode: string | null; text: string }> =
        [];

      let sumLikert = 0;
      let countLikert = 0;
      let highSatisfactionCount = 0;

      for (const ans of qAnswers) {
        if (q.questionType === 'LIKERT_5' && ans.numeric_value !== null) {
          const v = Math.round(Number(ans.numeric_value));
          if (v >= 1 && v <= 5) {
            countLikert += 1;
            sumLikert += v;
            if (v >= 4) highSatisfactionCount += 1;
            if (v === 1) dist.rating1 += 1;
            if (v === 2) dist.rating2 += 1;
            if (v === 3) dist.rating3 += 1;
            if (v === 4) dist.rating4 += 1;
            if (v === 5) dist.rating5 += 1;
          }
        } else if (q.questionType === 'YES_NO' && ans.numeric_value !== null) {
          if (Number(ans.numeric_value) === 1) yesCount += 1;
          else noCount += 1;
        } else if (q.questionType === 'TEXT' && ans.text_value) {
          textComments.push({
            submittedAt: ans.submitted_at,
            roleCode: survey.isAnonymous ? null : ans.respondent_role,
            text: ans.text_value,
          });
        }
      }

      const meanScore = countLikert > 0 ? Number((sumLikert / countLikert).toFixed(2)) : null;
      const satisfactionPct =
        countLikert > 0 ? Math.round((highSatisfactionCount / countLikert) * 100) : null;
      if (meanScore !== null) likertMeans.push(meanScore);
      if (satisfactionPct !== null) likertSatShares.push(satisfactionPct);

      const ynTotal = yesCount + noCount;
      const yesPct = ynTotal > 0 ? Math.round((yesCount / ynTotal) * 100) : null;

      questionStats.push({
        questionId: q.id,
        orderIndex: q.orderIndex,
        questionType: q.questionType,
        promptAr: q.promptAr,
        promptEn: q.promptEn,
        answeredCount: qAnswers.length,
        meanScore,
        satisfactionPct,
        likertDistribution: dist,
        yesCount,
        noCount,
        yesPct,
        textComments,
      });
    }

    const overallMeanScore =
      likertMeans.length > 0
        ? Number((likertMeans.reduce((a, b) => a + b, 0) / likertMeans.length).toFixed(2))
        : null;
    const overallSatisfactionPct =
      likertSatShares.length > 0
        ? Math.round(likertSatShares.reduce((a, b) => a + b, 0) / likertSatShares.length)
        : null;

    return {
      survey,
      totalResponses: survey.responseCount,
      eligiblePopulationCount: survey.eligiblePopulationCount,
      responseRatePct: survey.responseRatePct,
      overallMeanScore,
      overallSatisfactionPct,
      questionStats,
    };
  }

  public generateNcqaReport(reportType: string, actor: AuthenticatedActor): QaNcqaReportPayload {
    if (!VALID_REPORT_TYPE_SET.has(reportType)) {
      throw new Decree501Error(
        400,
        'INVALID_QA_REPORT_TYPE',
        'نوع تقرير مركز ضمان الجودة غير صالح.',
        'Invalid NCQAAA Quality Assurance report type.'
      );
    }

    const typedReport = reportType as QaReportType;
    const params = getAcademicParameters(this.db);

    const REPORT_TITLES: Record<QaReportType, { ar: string; en: string }> = {
      self_evaluation: {
        ar: 'تقرير التقييم الذاتي ومصفوفة الأدلة والاستشهادات (مركز ضمان الجودة)',
        en: 'Institutional Self-Evaluation & Evidence Matrix Report (NCQAAA)',
      },
      academic_kpis: {
        ar: 'تقرير مؤشرات الأداء الأكاديمي والامتثال للقرار رقم (501)',
        en: 'Academic KPIs & Decree No. 501 Compliance Report (NCQAAA)',
      },
      survey_feedback: {
        ar: 'تقرير نتائج استبيانات الطلبة وأعضاء هيئة التدريس والتحسين المستمر',
        en: 'Stakeholder Survey Feedback & Satisfaction Analysis Report (NCQAAA)',
      },
      governance_audit: {
        ar: 'تقرير الحوكمة وفصل السلطات وسلامة السجلات الموثقة',
        en: 'Governance, Separation of Powers & Record Integrity Report (NCQAAA)',
      },
    };

    // Student & Grade Aggregate KPIs
    const students = this.db
      .prepare('SELECT id, program_id, current_state, cumulative_gpa FROM students')
      .all() as Array<{
      id: string;
      program_id: string;
      current_state: string;
      cumulative_gpa: number;
    }>;

    const totalStudents = students.length;
    const graduatedStudents = students.filter((s) => s.current_state === 'GRADUATED').length;
    const dismissedStudents = students.filter(
      (s) =>
        s.current_state === 'DISMISSED_ACADEMIC' || s.current_state === 'DISMISSED_PLAGIARISM'
    ).length;
    const activeStudents = students.filter((s) => !TERMINAL_STATE_SET.has(s.current_state)).length;
    const meanGpa =
      students.length > 0
        ? Number(
            (
              students.reduce((acc, s) => acc + Number(s.cumulative_gpa || 0), 0) / students.length
            ).toFixed(2)
          )
        : null;

    const enrollments = this.db
      .prepare(
        `SELECT ce.id, ce.is_barred_from_exam, s.program_id, g.status as grade_status, g.is_passed
         FROM course_enrollments ce
         JOIN students s ON s.id = ce.student_id
         LEFT JOIN grades g ON g.enrollment_id = ce.id`
      )
      .all() as Array<{
      id: string;
      is_barred_from_exam: number;
      program_id: string;
      grade_status: string | null;
      is_passed: number | null;
    }>;

    const barredEnrollmentsCount = enrollments.filter((e) => Number(e.is_barred_from_exam) === 1).length;
    const barringRatePct =
      enrollments.length > 0 ? Math.round((barredEnrollmentsCount / enrollments.length) * 100) : 0;

    const gradedRows = enrollments.filter((e) => e.is_passed !== null);
    const passedRows = gradedRows.filter((e) => Number(e.is_passed) === 1);
    const coursePassRatePct =
      gradedRows.length > 0 ? Math.round((passedRows.length / gradedRows.length) * 100) : null;
    const lockedGradesCount = enrollments.filter((e) => e.grade_status === 'LOCKED_BY_COLLEGE').length;
    const lockedGradesPct =
      enrollments.length > 0 ? Math.round((lockedGradesCount / enrollments.length) * 100) : 0;

    const academicParams = getAcademicParameters(this.db);
    const theses = this.db
      .prepare('SELECT id, plagiarism_pct FROM theses')
      .all() as Array<{ id: string; plagiarism_pct: number | null }>;
    const screenedTheses = theses.filter((t) => t.plagiarism_pct !== null && t.plagiarism_pct !== undefined);
    const compliantTheses = screenedTheses.filter(
      (t) => Number(t.plagiarism_pct) <= academicParams.maxPlagiarismPct
    );
    const plagiarismCompliantPct =
      screenedTheses.length > 0
        ? Math.round((compliantTheses.length / screenedTheses.length) * 100)
        : null;
    const avgPlagiarismPct =
      screenedTheses.length > 0
        ? Number(
            (
              screenedTheses.reduce((acc, t) => acc + Number(t.plagiarism_pct || 0), 0) /
              screenedTheses.length
            ).toFixed(2)
          )
        : null;

    const periodicReports = this.db
      .prepare('SELECT is_satisfactory FROM periodic_reports')
      .all() as Array<{ is_satisfactory: number }>;
    const periodicReportsSatisfactoryPct =
      periodicReports.length > 0
        ? Math.round(
            (periodicReports.filter((p) => Number(p.is_satisfactory) === 1).length /
              periodicReports.length) *
              100
          )
        : null;

    // Faculty Workload & Smart Attendance
    const facultyUsers = this.db
      .prepare(
        `SELECT DISTINCT u.id
         FROM users u
         JOIN user_roles ur ON ur.user_id = u.id
         WHERE ur.role_code IN ('COURSE_INSTRUCTOR', 'ACADEMIC_SUPERVISOR')`
      )
      .all() as Array<{ id: string }>;

    let teachingCapViolations = 0;
    let supervisionCapViolations = 0;
    for (const fu of facultyUsers) {
      const courseCnt = (
        this.db
          .prepare('SELECT COUNT(*) as c FROM courses WHERE instructor_user_id = ?')
          .get(fu.id) as { c: number }
      ).c;
      const adminLoad = countFacultyAdminLoad(this.db, fu.id);
      if (Number(courseCnt) + adminLoad.adminCourseEquivalentLoad > params.maxCoursesPerLecturer) {
        teachingCapViolations += 1;
      }
      const supCnt = (
        this.db
          .prepare(
            `SELECT COUNT(DISTINCT sa.thesis_id) as c
             FROM supervisor_assignments sa
             JOIN theses t ON t.id = sa.thesis_id
             JOIN students s ON s.id = t.student_id
             WHERE sa.supervisor_user_id = ?
               AND s.current_state NOT IN ('GRADUATED','DISMISSED_ACADEMIC','DISMISSED_PLAGIARISM','WITHDRAWN')`
          )
          .get(fu.id) as { c: number }
      ).c;
      if (Number(supCnt) > params.maxConcurrentSupervisedStudents) {
        supervisionCapViolations += 1;
      }
    }

    const attTotals = this.db
      .prepare(
        `SELECT COUNT(*) as total_rec,
                SUM(CASE WHEN ar.status IN ('PRESENT','LATE','EXCUSED') THEN 1 ELSE 0 END) as good_rec
         FROM attendance_records ar
         JOIN attendance_sessions s ON s.id = ar.session_id
         WHERE s.status = 'FINALIZED'`
      )
      .get() as { total_rec: number; good_rec: number | null };
    const attendanceMeanRatePct =
      Number(attTotals?.total_rec ?? 0) > 0
        ? Math.round((Number(attTotals.good_rec ?? 0) / Number(attTotals.total_rec)) * 100)
        : null;

    // Standards & Evidence
    const standardsBreakdown = this.computeStandardsReadiness();
    const evidenceTotal = standardsBreakdown.reduce((acc, s) => acc + s.totalEvidence, 0);
    const evidenceVerified = standardsBreakdown.reduce((acc, s) => acc + s.verifiedCount, 0);
    const evidenceReadinessPct =
      evidenceTotal > 0 ? Math.round((evidenceVerified / evidenceTotal) * 100) : 0;

    // Programs Table
    const programs = this.db
      .prepare('SELECT id, code, name_ar, name_en, degree_track FROM academic_programs ORDER BY code ASC')
      .all() as Array<{
      id: string;
      code: string;
      name_ar: string;
      name_en: string;
      degree_track: DegreeTrack;
    }>;

    const programMetrics = programs.map((p) => {
      const pStudents = students.filter((s) => s.program_id === p.id);
      const pActiveRes = pStudents.filter(
        (s) =>
          s.current_state === 'ACTIVE_RESEARCH' ||
          s.current_state === 'DEFENSE_SCHEDULED' ||
          s.current_state === 'DEFENSE_MINOR_REVISIONS' ||
          s.current_state === 'DEFENSE_MAJOR_REVISIONS'
      ).length;
      const pGrad = pStudents.filter((s) => s.current_state === 'GRADUATED').length;
      const pMeanGpa =
        pStudents.length > 0
          ? Number(
              (
                pStudents.reduce((a, b) => a + Number(b.cumulative_gpa || 0), 0) /
                pStudents.length
              ).toFixed(2)
            )
          : null;
      const pEnrollGraded = enrollments.filter(
        (e) => e.program_id === p.id && e.is_passed !== null
      );
      const pPassRate =
        pEnrollGraded.length > 0
          ? Math.round(
              (pEnrollGraded.filter((e) => Number(e.is_passed) === 1).length /
                pEnrollGraded.length) *
                100
            )
          : null;
      return {
        programId: p.id,
        code: p.code,
        nameAr: p.name_ar,
        nameEn: p.name_en,
        degreeTrack: p.degree_track,
        totalStudents: pStudents.length,
        activeResearch: pActiveRes,
        graduated: pGrad,
        meanGpa: pMeanGpa,
        passRatePct: pPassRate,
      };
    });

    // Surveys Summary
    const allSurveys = this.listSurveys(actor, false);
    const surveySummaries = allSurveys.map((srv) => {
      const analytics = this.getSurveyAnalytics(srv.id, actor);
      return {
        id: srv.id,
        code: srv.code,
        titleAr: srv.titleAr,
        titleEn: srv.titleEn,
        targetAudience: srv.targetAudience,
        status: srv.status,
        linkedStandardCode: srv.linkedStandardCode,
        responseCount: srv.responseCount,
        eligiblePopulationCount: srv.eligiblePopulationCount,
        responseRatePct: srv.responseRatePct,
        meanScore: analytics.overallMeanScore,
      };
    });
    const publishedSurveysCount = allSurveys.filter((s) => s.status === 'PUBLISHED').length;
    const totalSurveyResponses = allSurveys.reduce((acc, s) => acc + s.responseCount, 0);
    const validSurveyMeans = surveySummaries
      .map((s) => s.meanScore)
      .filter((m): m is number => m !== null);
    const overallSurveyMean =
      validSurveyMeans.length > 0
        ? Number(
            (
              validSurveyMeans.reduce((a, b) => a + b, 0) / validSurveyMeans.length
            ).toFixed(2)
          )
        : null;

    // Governance & Audit Integrity
    const totalAuditLogs = (
      this.db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }
    ).c;
    const recent30DaysAuditLogs = (
      this.db
        .prepare("SELECT COUNT(*) as c FROM audit_logs WHERE created_at >= datetime('now', '-30 days')")
        .get() as { c: number }
    ).c;
    const triggerRows = this.db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name IN ('prevent_audit_update', 'prevent_audit_delete')"
      )
      .all() as Array<{ name: string }>;
    const verifiedDocumentsCount = (
      this.db
        .prepare('SELECT COUNT(*) as c FROM document_verifications WHERE revoked_at IS NULL')
        .get() as { c: number }
    ).c;
    const revokedDocumentsCount = (
      this.db
        .prepare('SELECT COUNT(*) as c FROM document_verifications WHERE revoked_at IS NOT NULL')
        .get() as { c: number }
    ).c;
    const mfaVerifiedUsersCount = (
      this.db
        .prepare('SELECT COUNT(DISTINCT user_id) as c FROM user_mfa_devices WHERE is_verified = 1')
        .get() as { c: number }
    ).c;
    const activePermissionOverridesCount = (
      this.db.prepare('SELECT COUNT(*) as c FROM user_permission_overrides').get() as {
        c: number;
      }
    ).c;

    // Evidence Citations filtered/ordered for report relevance
    const allEvidence = this.listEvidence().items;
    const evidenceCitations =
      typedReport === 'governance_audit'
        ? allEvidence.filter(
            (e) =>
              e.standardCode === 'STD1_GOVERNANCE' || e.sourceType === 'SYSTEM_CITATION'
          )
        : typedReport === 'survey_feedback'
          ? allEvidence.filter(
              (e) =>
                e.sourceType === 'SURVEY_FINDING' ||
                e.standardCode === 'STD6_RESOURCES_QA' ||
                e.standardCode === 'STD4_STUDENTS_ASSESSMENT'
            )
          : typedReport === 'academic_kpis'
            ? allEvidence.filter(
                (e) =>
                  e.standardCode === 'STD2_PROGRAMS' ||
                  e.standardCode === 'STD3_FACULTY' ||
                  e.standardCode === 'STD4_STUDENTS_ASSESSMENT' ||
                  e.standardCode === 'STD5_RESEARCH_INTEGRITY'
              )
            : allEvidence;

    // Automated Quality Assurance Recommendations
    const recommendationsAr: string[] = [];
    const recommendationsEn: string[] = [];

    const weakStandards = standardsBreakdown.filter((s) => s.verifiedCount === 0);
    if (weakStandards.length > 0) {
      recommendationsAr.push(
        `استكمال توثيق الأدلة المعتمدة للمعايير التي تفتقر إلى أدلة موثقة (${weakStandards.map((w) => w.standardCode).join('، ')}) قبل الرفع لمركز ضمان الجودة.`
      );
      recommendationsEn.push(
        `Complete verification of accreditation evidence for standards missing verified items (${weakStandards.map((w) => w.standardCode).join(', ')}) prior to NCQAAA submission.`
      );
    }
    const followUpCount = allEvidence.filter((e) => e.verificationStatus === 'NEEDS_FOLLOWUP').length;
    if (followUpCount > 0) {
      recommendationsAr.push(
        `معالجة (${followUpCount}) بند أدلة موسوم بـ "يتطلب متابعة" وتحديث مرفقاته المرجعية.`
      );
      recommendationsEn.push(
        `Resolve ${followUpCount} evidence item(s) flagged as NEEDS_FOLLOWUP and attach final committee references.`
      );
    }
    if (teachingCapViolations > 0 || supervisionCapViolations > 0) {
      recommendationsAr.push(
        `مراجعة توزيع العبء التدريسي/الإشرافي لضمان عدم تجاوز السقف اللائحي (${params.maxCoursesPerLecturer} مقررات / ${params.maxConcurrentSupervisedStudents} رسائل).`
      );
      recommendationsEn.push(
        `Rebalance faculty workload to eliminate cap violations (${params.maxCoursesPerLecturer} courses / ${params.maxConcurrentSupervisedStudents} concurrent theses).`
      );
    } else {
      recommendationsAr.push(
        `التزام تام بسقوف النصاب التدريسي (≤ ${params.maxCoursesPerLecturer} مقررات) والإشرافي (≤ ${params.maxConcurrentSupervisedStudents} رسائل) بنسبة 100%.`
      );
      recommendationsEn.push(
        `100% compliance maintained across statutory faculty teaching (≤ ${params.maxCoursesPerLecturer} courses) and supervision (≤ ${params.maxConcurrentSupervisedStudents} theses) caps.`
      );
    }
    if (barringRatePct > 0) {
      recommendationsAr.push(
        `رصد (${barredEnrollmentsCount}) حالة حرمان بالغياب (> ${params.maxAbsencePct}%) مما يستدعي تفعيل الإنذار المبكر عبر منظومة الحضور الذكي.`
      );
      recommendationsEn.push(
        `Monitor ${barredEnrollmentsCount} exam-barred enrollment(s) (> ${params.maxAbsencePct}% absence) with early Smart Attendance warnings.`
      );
    }
    if (publishedSurveysCount > 0 && totalSurveyResponses < 10) {
      recommendationsAr.push(
        'تشجيع طلبة الدراسات العليا وأعضاء هيئة التدريس على إتمام الاستبيانات المنشورة لرفع معدل الاستجابة التمثيلي.'
      );
      recommendationsEn.push(
        'Encourage graduate students and faculty members to complete active published surveys to strengthen statistical response coverage.'
      );
    }

    const generatedAt = new Date().toISOString();
    const reportId = `qa-rep-${crypto.randomUUID().slice(0, 8)}`;
    const serialNo = `NCQA-${new Date().getFullYear()}-${crypto
      .createHash('sha256')
      .update(`${reportId}:${generatedAt}`)
      .digest('hex')
      .slice(0, 6)
      .toUpperCase()}`;

    const sha256Digest = crypto
      .createHash('sha256')
      .update(
        JSON.stringify({
          serialNo,
          reportType: typedReport,
          generatedAt,
          totalStudents,
          evidenceTotal,
          evidenceVerified,
          totalSurveyResponses,
          totalAuditLogs,
        })
      )
      .digest('hex');

    return {
      reportId,
      serialNo,
      sha256Digest,
      reportType: typedReport,
      titleAr: REPORT_TITLES[typedReport].ar,
      titleEn: REPORT_TITLES[typedReport].en,
      decreeRef: 'ق-501/2010 & NCQAAA',
      generatedAt,
      generatedByNameAr: actor.fullNameAr,
      generatedByNameEn: actor.fullNameEn,
      generatedByRole: actor.activeRole,
      overviewKpis: {
        totalStudents,
        activeStudents,
        graduatedStudents,
        dismissedStudents,
        meanGpa,
        coursePassRatePct,
        barredEnrollmentsCount,
        barringRatePct,
        lockedGradesPct,
        thesesTotal: theses.length,
        plagiarismCompliantPct,
        avgPlagiarismPct,
        periodicReportsSatisfactoryPct,
        facultyCount: facultyUsers.length,
        teachingCapViolations,
        supervisionCapViolations,
        attendanceMeanRatePct,
        evidenceTotal,
        evidenceVerified,
        evidenceReadinessPct,
        publishedSurveysCount,
        totalSurveyResponses,
        overallSurveyMean,
      },
      standardsBreakdown,
      programMetrics,
      surveySummaries,
      auditIntegrity: {
        totalAuditLogs,
        recent30DaysAuditLogs,
        immutableTriggersActive: triggerRows.length === 2,
        activeTriggersCount: triggerRows.length,
        verifiedDocumentsCount,
        revokedDocumentsCount,
        mfaVerifiedUsersCount,
        activePermissionOverridesCount,
      },
      evidenceCitations,
      recommendationsAr,
      recommendationsEn,
    };
  }
}
