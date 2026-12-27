import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import QRCode from 'qrcode';
import {
  DefenseCommitteeEmailDispatchLog,
  DefenseSchedulingDocumentItem,
  DefenseSchedulingDocumentMode,
  DegreeTrack,
  RoleCode,
} from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { getAcademicParameters } from './academic-params';
import { AdvisingSchedulingService } from './advising-scheduling.service';
import { Decree501Error } from './decree501.service';
import { maskEmailAddress, NotificationService } from './notification.service';
import { computeDocumentHmacDigest, verifyDocumentHmacDigest } from './reports.service';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const ROLE_LABELS_AR_EN: Record<
  'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR',
  { ar: string; en: string }
> = {
  CHAIR: { ar: 'رئيس لجنة المناقشة', en: 'Defense Committee Chair' },
  EXTERNAL_EXAMINER: { ar: 'ممتحن خارجي', en: 'External Examiner' },
  INTERNAL_EXAMINER: { ar: 'ممتحن داخلي', en: 'Internal Examiner' },
  SUPERVISOR: { ar: 'المشرف العلمي', en: 'Academic Supervisor' },
};

function stripControlChars(input: string): string {
  let out = '';
  for (let i = 0; i < input.length; i += 1) {
    const code = input.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) continue;
    out += input[i];
  }
  return out.trim();
}

export class DefenseCommitteeFormService {
  private readonly notificationService: NotificationService;
  private readonly schedulingService: AdvisingSchedulingService;

  constructor(private readonly db: Database.Database) {
    this.notificationService = new NotificationService(db);
    this.schedulingService = new AdvisingSchedulingService(db);
  }

  resolveMemberEmail(member: {
    email?: string | null;
    memberNameAr: string;
    memberNameEn: string;
  }): string | null {
    const direct = member.email ? member.email.trim().toLowerCase() : '';
    if (direct && EMAIL_RE.test(direct)) {
      return direct;
    }

    const userMatch = this.db
      .prepare(
        `SELECT email FROM users
         WHERE email IS NOT NULL AND TRIM(email) != ''
           AND (LOWER(TRIM(full_name_ar)) = LOWER(TRIM(?)) OR LOWER(TRIM(full_name_en)) = LOWER(TRIM(?)))
         LIMIT 1`
      )
      .get(member.memberNameAr, member.memberNameEn) as { email: string } | undefined;

    if (userMatch?.email && EMAIL_RE.test(userMatch.email.trim())) {
      return userMatch.email.trim().toLowerCase();
    }
    return null;
  }

  private buildDefenseCommitteeEmailText(params: {
    institutionNameAr: string;
    institutionNameEn: string;
    departmentNameAr: string;
    departmentNameEn: string;
    collegeNameAr: string;
    collegeNameEn: string;
    memberNameAr: string;
    memberNameEn: string;
    roleLabel: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
    studentNameAr: string;
    studentNameEn: string;
    registrationNo: string;
    degreeTrack: DegreeTrack;
    programNameAr: string;
    programNameEn: string;
    thesisTitleAr: string;
    thesisTitleEn: string;
    eventDate: string | null;
    startTime: string | null;
    endTime: string | null;
    roomCode: string | null;
    roomNameAr: string | null;
    roomNameEn: string | null;
    buildingAr: string | null;
    buildingEn: string | null;
    decreeRef: string;
    councilSessionRef: string | null;
    serialNo: string;
    verifyUrl: string;
    notesAr: string | null;
    notesEn: string | null;
  }): { subject: string; text: string } {
    const roleMeta = ROLE_LABELS_AR_EN[params.roleLabel] ?? ROLE_LABELS_AR_EN.INTERNAL_EXAMINER;
    const timingAr = params.eventDate
      ? `${params.eventDate}${params.startTime ? ` من ${params.startTime} إلى ${params.endTime}` : ''}`
      : 'يُحدد لاحقاً';
    const timingEn = params.eventDate
      ? `${params.eventDate}${params.startTime ? ` (${params.startTime} - ${params.endTime})` : ''}`
      : 'To be announced';
    const venueAr = params.roomNameAr
      ? `${params.roomNameAr}${params.roomCode ? ` (${params.roomCode})` : ''}${params.buildingAr ? ` — ${params.buildingAr}` : ''}`
      : 'يُحدد من القسم العلمي';
    const venueEn = params.roomNameEn
      ? `${params.roomNameEn}${params.roomCode ? ` (${params.roomCode})` : ''}${params.buildingEn ? ` — ${params.buildingEn}` : ''}`
      : 'To be confirmed by Department';

    const subject = `إشعار وتكليف بموعد مناقشة رسالة (${params.serialNo}) | Defense Committee Notice (${params.registrationNo})`;
    const text = [
      `${params.institutionNameAr} — ${params.collegeNameAr} — قسم ${params.departmentNameAr}`,
      `تكليف رسمي بحضور جلسة مناقشة علمية وفق القرار رقم (501)`,
      `────────────────────────────────────────────`,
      `السيد/ة: ${params.memberNameAr}`,
      `الصفة في اللجنة: ${roleMeta.ar}`,
      `الطالب الباحث: ${params.studentNameAr} (رقم القيد: ${params.registrationNo})`,
      `البرنامج الأكاديمي: ${params.programNameAr}`,
      `عنوان الرسالة: ${params.thesisTitleAr}`,
      `موعد المناقشة: ${timingAr}`,
      `القاعة / المكان: ${venueAr}`,
      `المرجع الإداري: ${params.decreeRef}${params.councilSessionRef ? ` | محضر مجلس القسم: ${params.councilSessionRef}` : ''}`,
      params.notesAr ? `توجيهات القسم: ${params.notesAr}` : null,
      ``,
      `${params.institutionNameEn} — ${params.collegeNameEn} — ${params.departmentNameEn}`,
      `Official Thesis Defense Committee Scheduling Notice (Decree 501)`,
      `Member: ${params.memberNameEn} (${roleMeta.en})`,
      `Candidate: ${params.studentNameEn} (${params.registrationNo}) — ${params.programNameEn}`,
      `Thesis: ${params.thesisTitleEn}`,
      `Schedule: ${timingEn}`,
      `Venue: ${venueEn}`,
      `Document Serial: ${params.serialNo}`,
      params.notesEn ? `Directives: ${params.notesEn}` : null,
      `Verification Link: ${params.verifyUrl}`,
    ]
      .filter((line): line is string => line !== null)
      .join('\n');

    return { subject, text };
  }

  private async mapDocumentRow(
    row: Record<string, unknown>,
    baseUrl: string
  ): Promise<DefenseSchedulingDocumentItem> {
    const hash = String(row.hash);
    const issuedAt = String(row.issued_at);
    const serialNo = row.serial_no ? String(row.serial_no) : `DEF-${issuedAt.slice(0, 4)}-${hash.slice(0, 6).toUpperCase()}`;
    const studentId = String(row.student_id);

    let snapshot: Record<string, unknown> = {};
    if (row.snapshot_json) {
      try {
        snapshot = JSON.parse(String(row.snapshot_json)) as Record<string, unknown>;
      } catch {
        snapshot = {};
      }
    }

    const hmacDigest = typeof snapshot.hmacDigest === 'string' ? snapshot.hmacDigest : null;
    const signatureVerified = hmacDigest
      ? verifyDocumentHmacDigest({
          hash,
          serialNo,
          formType: 'defense_committee_formation',
          targetId: studentId,
          issuedAt,
          providedDigest: hmacDigest,
        })
      : false;

    const verifyUrl = `${baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;
    const qrDataUrl = await QRCode.toDataURL(verifyUrl, {
      margin: 1,
      width: 128,
      color: { dark: '#0f172a', light: '#ffffff' },
    });

    const dispatchRows = this.db
      .prepare(
        `SELECT id, document_hash, thesis_id, schedule_id, member_id,
                recipient_name_ar, recipient_name_en, recipient_role,
                recipient_email_masked, subject, provider, delivery_status,
                error_detail, created_at
         FROM defense_committee_dispatch_logs
         WHERE document_hash = ?
         ORDER BY datetime(created_at) DESC, id DESC`
      )
      .all(hash) as Array<Record<string, unknown>>;

    const dispatchLogs: DefenseCommitteeEmailDispatchLog[] = dispatchRows.map((d) => ({
      id: String(d.id),
      documentHash: String(d.document_hash),
      thesisId: String(d.thesis_id),
      scheduleId: d.schedule_id ? String(d.schedule_id) : null,
      memberId: d.member_id ? String(d.member_id) : null,
      recipientNameAr: String(d.recipient_name_ar),
      recipientNameEn: String(d.recipient_name_en),
      recipientRole: String(d.recipient_role),
      recipientEmailMasked: String(d.recipient_email_masked),
      subject: String(d.subject),
      provider: String(d.provider),
      deliveryStatus: String(d.delivery_status) as DefenseCommitteeEmailDispatchLog['deliveryStatus'],
      errorDetail: d.error_detail ? String(d.error_detail) : null,
      createdAt: String(d.created_at),
    }));

    const snapshotMembers = Array.isArray(snapshot.committeeMembers)
      ? (snapshot.committeeMembers as Array<Record<string, unknown>>).map((m) => ({
          id: String(m.id ?? ''),
          memberNameAr: String(m.memberNameAr ?? ''),
          memberNameEn: String(m.memberNameEn ?? ''),
          affiliationAr: String(m.affiliationAr ?? ''),
          affiliationEn: String(m.affiliationEn ?? ''),
          roleLabel: (String(m.roleLabel ?? 'INTERNAL_EXAMINER') as
            | 'CHAIR'
            | 'INTERNAL_EXAMINER'
            | 'EXTERNAL_EXAMINER'
            | 'SUPERVISOR'),
          emailMasked: m.emailMasked ? String(m.emailMasked) : null,
        }))
      : [];

    const documentMode =
      snapshot.documentMode === 'DEPT_NOMINATION_DRAFT'
        ? 'DEPT_NOMINATION_DRAFT'
        : 'FORMAL_DEFENSE_ORDER';

    return {
      hash,
      serialNo,
      thesisId: String(snapshot.thesisId ?? row.thesis_id ?? ''),
      studentId,
      registrationNo: String(row.registration_no),
      studentNameAr: String(row.student_name_ar),
      studentNameEn: String(row.student_name_en),
      degreeTrack: String(row.degree_track) as DegreeTrack,
      programNameAr: String(row.program_name_ar),
      programNameEn: String(row.program_name_en),
      departmentNameAr: String(row.department_name_ar),
      departmentNameEn: String(row.department_name_en),
      collegeNameAr: String(row.college_name_ar),
      collegeNameEn: String(row.college_name_en),
      thesisTitleAr: String(snapshot.thesisTitleAr ?? row.thesis_title_ar ?? ''),
      thesisTitleEn: String(snapshot.thesisTitleEn ?? row.thesis_title_en ?? ''),
      plagiarismPct:
        snapshot.plagiarismPct !== null && snapshot.plagiarismPct !== undefined
          ? Number(snapshot.plagiarismPct)
          : row.plagiarism_pct !== null && row.plagiarism_pct !== undefined
            ? Number(row.plagiarism_pct)
            : null,
      isDraftWatermark: Number(row.is_draft_watermark ?? 0) === 1,
      documentMode,
      decreeRef: String(row.decree_ref ?? serialNo),
      councilSessionRef: snapshot.councilSessionRef ? String(snapshot.councilSessionRef) : null,
      scheduleId: snapshot.scheduleId ? String(snapshot.scheduleId) : null,
      eventDate: snapshot.eventDate ? String(snapshot.eventDate) : null,
      startTime: snapshot.startTime ? String(snapshot.startTime) : null,
      endTime: snapshot.endTime ? String(snapshot.endTime) : null,
      roomId: snapshot.roomId ? String(snapshot.roomId) : null,
      roomCode: snapshot.roomCode ? String(snapshot.roomCode) : null,
      roomNameAr: snapshot.roomNameAr ? String(snapshot.roomNameAr) : null,
      roomNameEn: snapshot.roomNameEn ? String(snapshot.roomNameEn) : null,
      buildingAr: snapshot.buildingAr ? String(snapshot.buildingAr) : null,
      buildingEn: snapshot.buildingEn ? String(snapshot.buildingEn) : null,
      isVirtualRoom: Boolean(snapshot.isVirtualRoom),
      notesAr: snapshot.notesAr ? String(snapshot.notesAr) : null,
      notesEn: snapshot.notesEn ? String(snapshot.notesEn) : null,
      verifyUrl,
      qrDataUrl,
      signatureVerified,
      issuedByNameAr: String(row.issuer_name_ar),
      issuedByNameEn: String(row.issuer_name_en),
      issuedAt,
      revokedAt: row.revoked_at ? String(row.revoked_at) : null,
      committeeMembers: snapshotMembers,
      dispatchLogs,
    };
  }

  async listDepartmentDefenseDocuments(
    departmentId: string,
    baseUrl: string
  ): Promise<DefenseSchedulingDocumentItem[]> {
    const rows = this.db
      .prepare(
        `SELECT dv.*,
                s.registration_no,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.name_ar as college_name_ar, c.name_en as college_name_en,
                t.id as thesis_id, t.title_ar as thesis_title_ar, t.title_en as thesis_title_en, t.plagiarism_pct,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         JOIN students s ON s.id = dv.student_id
         JOIN users u_stu ON u_stu.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN theses t ON t.student_id = s.id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.form_type = 'defense_committee_formation'
           AND p.department_id = ?
         ORDER BY datetime(dv.issued_at) DESC, dv.serial_no DESC
         LIMIT 50`
      )
      .all(departmentId) as Array<Record<string, unknown>>;

    return Promise.all(rows.map((r) => this.mapDocumentRow(r, baseUrl)));
  }

  async dispatchCommitteeNotifications(params: {
    documentHash: string;
    thesisId: string;
    studentId: string;
    registrationNo: string;
    studentNameAr: string;
    studentNameEn: string;
    degreeTrack: DegreeTrack;
    programNameAr: string;
    programNameEn: string;
    departmentNameAr: string;
    departmentNameEn: string;
    collegeNameAr: string;
    collegeNameEn: string;
    thesisTitleAr: string;
    thesisTitleEn: string;
    scheduleId: string | null;
    eventDate: string | null;
    startTime: string | null;
    endTime: string | null;
    roomCode: string | null;
    roomNameAr: string | null;
    roomNameEn: string | null;
    buildingAr: string | null;
    buildingEn: string | null;
    decreeRef: string;
    councilSessionRef: string | null;
    serialNo: string;
    verifyUrl: string;
    notesAr: string | null;
    notesEn: string | null;
    memberEmailMap: Map<string, string>;
    notifyStudent: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }) {
    const viRow = this.db
      .prepare("SELECT value FROM system_config WHERE key = 'visual_identity'")
      .get() as { value?: string } | undefined;
    let parsedVi: { institutionNameAr?: string; institutionNameEn?: string } = {};
    if (viRow?.value) {
      try {
        parsedVi = JSON.parse(viRow.value) as {
          institutionNameAr?: string;
          institutionNameEn?: string;
        };
      } catch {
        parsedVi = {};
      }
    }

    const institutionNameAr =
      parsedVi.institutionNameAr?.trim() || 'جامعة الرفاق الأهلية';
    const institutionNameEn =
      parsedVi.institutionNameEn?.trim() || 'Al-Rifaq Private University';

    const members = this.db
      .prepare(
        `SELECT id, member_name_ar, member_name_en, affiliation_ar, affiliation_en, role_label, email
         FROM defense_committee_members
         WHERE thesis_id = ?
         ORDER BY CASE role_label
           WHEN 'CHAIR' THEN 1
           WHEN 'EXTERNAL_EXAMINER' THEN 2
           WHEN 'INTERNAL_EXAMINER' THEN 3
           ELSE 4
         END, member_name_en ASC`
      )
      .all(params.thesisId) as Array<{
      id: string;
      member_name_ar: string;
      member_name_en: string;
      affiliation_ar: string;
      affiliation_en: string;
      role_label: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
      email: string | null;
    }>;

    let sentCount = 0;
    let queuedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const member of members) {
      const overrideEmail = params.memberEmailMap.get(member.id) ?? null;
      const resolvedEmail =
        overrideEmail ||
        this.resolveMemberEmail({
          email: member.email,
          memberNameAr: member.member_name_ar,
          memberNameEn: member.member_name_en,
        });

      const { subject, text } = this.buildDefenseCommitteeEmailText({
        institutionNameAr,
        institutionNameEn,
        departmentNameAr: params.departmentNameAr,
        departmentNameEn: params.departmentNameEn,
        collegeNameAr: params.collegeNameAr,
        collegeNameEn: params.collegeNameEn,
        memberNameAr: member.member_name_ar,
        memberNameEn: member.member_name_en,
        roleLabel: member.role_label,
        studentNameAr: params.studentNameAr,
        studentNameEn: params.studentNameEn,
        registrationNo: params.registrationNo,
        degreeTrack: params.degreeTrack,
        programNameAr: params.programNameAr,
        programNameEn: params.programNameEn,
        thesisTitleAr: params.thesisTitleAr,
        thesisTitleEn: params.thesisTitleEn,
        eventDate: params.eventDate,
        startTime: params.startTime,
        endTime: params.endTime,
        roomCode: params.roomCode,
        roomNameAr: params.roomNameAr,
        roomNameEn: params.roomNameEn,
        buildingAr: params.buildingAr,
        buildingEn: params.buildingEn,
        decreeRef: params.decreeRef,
        councilSessionRef: params.councilSessionRef,
        serialNo: params.serialNo,
        verifyUrl: params.verifyUrl,
        notesAr: params.notesAr,
        notesEn: params.notesEn,
      });

      let deliveryStatus: DefenseCommitteeEmailDispatchLog['deliveryStatus'] = 'SKIPPED';
      let provider = 'none';
      let errorDetail: string | null = null;
      const maskedEmail = resolvedEmail ? maskEmailAddress(resolvedEmail) : 'NO_EMAIL';

      if (!resolvedEmail) {
        deliveryStatus = 'SKIPPED';
        provider = 'none';
        errorDetail = 'MEMBER_EMAIL_NOT_PROVIDED';
        skippedCount += 1;
      } else {
        const smtpRes = await this.notificationService.sendSmtpEmailIfConfigured({
          to: resolvedEmail,
          subject,
          text,
        });
        if (smtpRes.sent) {
          deliveryStatus = 'SENT';
          provider = 'smtp';
          sentCount += 1;
        } else if (smtpRes.error === 'SMTP_NOT_CONFIGURED') {
          deliveryStatus = 'QUEUED_PORTAL';
          provider = 'portal_dispatch_queue';
          errorDetail = 'SMTP_NOT_CONFIGURED';
          queuedCount += 1;
        } else {
          deliveryStatus = 'FAILED';
          provider = 'smtp';
          errorDetail = smtpRes.error ?? 'SMTP_SEND_FAILED';
          failedCount += 1;
        }
      }

      this.db
        .prepare(
          `INSERT INTO defense_committee_dispatch_logs (
            id, document_hash, thesis_id, schedule_id, member_id,
            recipient_name_ar, recipient_name_en, recipient_role,
            recipient_email_masked, subject, provider, delivery_status,
            error_detail, dispatched_by_user_id
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          `dcd-${crypto.randomUUID().slice(0, 10)}`,
          params.documentHash,
          params.thesisId,
          params.scheduleId,
          member.id,
          member.member_name_ar,
          member.member_name_en,
          member.role_label,
          maskedEmail,
          subject.slice(0, 200),
          provider,
          deliveryStatus,
          errorDetail,
          params.actorUserId
        );
    }

    let studentNotified = false;
    if (params.notifyStudent) {
      const venueSummary = params.roomNameAr
        ? `${params.roomNameAr} (${params.eventDate ?? ''} ${params.startTime ?? ''}-${params.endTime ?? ''})`
        : params.eventDate ?? '';
      await this.notificationService.notifyCriticalLifecycleEvent({
        studentId: params.studentId,
        eventType: 'DEFENSE_SCHEDULED',
        decreeRef: params.decreeRef,
        notes: venueSummary ? `القاعة والموعد: ${venueSummary} · المرجع: ${params.serialNo}` : params.serialNo,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        ipAddress: params.ipAddress,
      });
      studentNotified = true;
    }

    return {
      totalRecipients: members.length,
      sentCount,
      queuedCount,
      skippedCount,
      failedCount,
      studentNotified,
    };
  }

  async generateDefenseSchedulingDocumentAndNotify(params: {
    thesisId: string;
    documentMode: DefenseSchedulingDocumentMode;
    scheduleId?: string | null;
    roomId?: string | null;
    eventDate?: string | null;
    startTime?: string | null;
    endTime?: string | null;
    expectedAttendees?: number;
    decreeRef?: string;
    councilSessionRef?: string;
    notesAr?: string;
    notesEn?: string;
    memberEmails?: Array<{ memberId: string; email: string }>;
    sendCommitteeEmails?: boolean;
    notifyStudent?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
  }) {
    const mode: DefenseSchedulingDocumentMode =
      params.documentMode === 'DEPT_NOMINATION_DRAFT'
        ? 'DEPT_NOMINATION_DRAFT'
        : 'FORMAL_DEFENSE_ORDER';

    const thesis = this.db
      .prepare(
        `SELECT t.*, s.id as student_id, s.registration_no, s.current_state,
                u.full_name_ar as student_name_ar, u.full_name_en as student_name_en,
                p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en,
                p.department_id, d.name_ar as department_name_ar, d.name_en as department_name_en,
                d.college_id, c.name_ar as college_name_ar, c.name_en as college_name_en
         FROM theses t
         JOIN students s ON s.id = t.student_id
         JOIN users u ON u.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         WHERE t.id = ?`
      )
      .get(params.thesisId) as Record<string, unknown> | undefined;

    if (!thesis) {
      throw new Decree501Error(404, 'THESIS_NOT_FOUND', 'ملف الرسالة غير موجود.', 'Thesis not found.');
    }

    const memberEmailMap = new Map<string, string>();
    for (const entry of params.memberEmails ?? []) {
      const memberId = stripControlChars(String(entry.memberId ?? ''));
      const cleanEmail = stripControlChars(String(entry.email ?? '')).toLowerCase();
      if (!memberId) continue;
      if (cleanEmail) {
        if (cleanEmail.length > 160 || !EMAIL_RE.test(cleanEmail)) {
          throw new Decree501Error(
            400,
            'INVALID_COMMITTEE_EMAIL',
            `البريد الإلكتروني (${cleanEmail}) غير صالح.`,
            `Invalid committee member email address (${cleanEmail}).`
          );
        }
        memberEmailMap.set(memberId, cleanEmail);
      }
    }

    const members = this.db
      .prepare(
        `SELECT id, member_name_ar, member_name_en, affiliation_ar, affiliation_en, role_label, email
         FROM defense_committee_members
         WHERE thesis_id = ?
         ORDER BY CASE role_label
           WHEN 'CHAIR' THEN 1
           WHEN 'EXTERNAL_EXAMINER' THEN 2
           WHEN 'INTERNAL_EXAMINER' THEN 3
           ELSE 4
         END, member_name_en ASC`
      )
      .all(params.thesisId) as Array<{
      id: string;
      member_name_ar: string;
      member_name_en: string;
      affiliation_ar: string;
      affiliation_en: string;
      role_label: 'CHAIR' | 'INTERNAL_EXAMINER' | 'EXTERNAL_EXAMINER' | 'SUPERVISOR';
      email: string | null;
    }>;

    const maxPlag = getAcademicParameters(this.db).maxPlagiarismPct;
    const isReadyForDefense = Number(thesis.is_ready_for_defense ?? 0) === 1;
    const plagiarismPct =
      thesis.plagiarism_pct !== null && thesis.plagiarism_pct !== undefined
        ? Number(thesis.plagiarism_pct)
        : null;

    const hasChair = members.some((m) => m.role_label === 'CHAIR');
    const hasExternal = members.some((m) => m.role_label === 'EXTERNAL_EXAMINER');
    const isCommitteeComplete = members.length >= 2 && hasChair && hasExternal;

    if (mode === 'FORMAL_DEFENSE_ORDER') {
      if (!isReadyForDefense || (plagiarismPct !== null && plagiarismPct > maxPlag)) {
        throw new Decree501Error(
          409,
          'THESIS_NOT_READY_FOR_VIVA',
          `يجب اجتياز فحص الاستلال (≤ ${maxPlag}%) وتأهيل الرسالة قبل إصدار أمر جدولة المناقشة الرسمي.`,
          `Plagiarism clearance (<= ${maxPlag}%) and defense readiness are required before issuing a formal defense order.`
        );
      }
      if (!isCommitteeComplete) {
        throw new Decree501Error(
          409,
          'VIVA_COMMITTEE_INCOMPLETE',
          'يشترط القرار 501 اعتماد تشكيل لجنة المناقشة (رئيس لجنة + ممتحن خارجي) من العميد أو إدارة الدراسات العليا قبل إصدار الوثيقة الرسمية.',
          'Decree 501 requires Chair + External Examiner committee formation by the Dean/Graduate Director before issuing the formal defense scheduling document.'
        );
      }
    }

    const decreeRef = stripControlChars(params.decreeRef ?? '') || (thesis.decree_ref ? String(thesis.decree_ref) : 'DEC-501-VIVA');
    const councilSessionRef = stripControlChars(params.councilSessionRef ?? '') || null;
    const notesAr = stripControlChars(params.notesAr ?? '') || null;
    const notesEn = stripControlChars(params.notesEn ?? '') || null;

    let resolvedScheduleId: string | null = params.scheduleId ? stripControlChars(params.scheduleId) : null;
    let eventDate: string | null = params.eventDate ? stripControlChars(params.eventDate) : null;
    let startTime: string | null = params.startTime ? stripControlChars(params.startTime) : null;
    let endTime: string | null = params.endTime ? stripControlChars(params.endTime) : null;
    let roomId: string | null = params.roomId ? stripControlChars(params.roomId) : null;
    let roomCode: string | null = null;
    let roomNameAr: string | null = null;
    let roomNameEn: string | null = null;
    let buildingAr: string | null = null;
    let buildingEn: string | null = null;
    let isVirtualRoom = false;

    if (resolvedScheduleId) {
      const existingSched = this.db
        .prepare(
          `SELECT s.id, s.event_type, s.status, s.student_id, s.event_date, s.start_time, s.end_time,
                  s.room_id, r.code as room_code, r.name_ar as room_name_ar, r.name_en as room_name_en,
                  r.building_ar, r.building_en, r.is_virtual
           FROM exam_defense_schedules s
           JOIN campus_rooms r ON r.id = s.room_id
           WHERE s.id = ?`
        )
        .get(resolvedScheduleId) as Record<string, unknown> | undefined;

      if (!existingSched) {
        throw new Decree501Error(404, 'SCHEDULE_NOT_FOUND', 'موعد المناقشة المحدد غير موجود.', 'Selected defense schedule was not found.');
      }
      if (String(existingSched.status) !== 'SCHEDULED') {
        throw new Decree501Error(409, 'SCHEDULE_NOT_ACTIVE', 'موعد المناقشة المحدد غير نشط.', 'Selected defense schedule is no longer active.');
      }
      if (existingSched.student_id && String(existingSched.student_id) !== String(thesis.student_id)) {
        throw new Decree501Error(400, 'SCHEDULE_STUDENT_MISMATCH', 'موعد القاعة المختار لا يطابق الطالب المعني.', 'Selected schedule does not belong to this candidate.');
      }
      eventDate = String(existingSched.event_date);
      startTime = String(existingSched.start_time);
      endTime = String(existingSched.end_time);
      roomId = String(existingSched.room_id);
      roomCode = String(existingSched.room_code);
      roomNameAr = String(existingSched.room_name_ar);
      roomNameEn = String(existingSched.room_name_en);
      buildingAr = String(existingSched.building_ar);
      buildingEn = String(existingSched.building_en);
      isVirtualRoom = Number(existingSched.is_virtual ?? 0) === 1;
    } else if (mode === 'FORMAL_DEFENSE_ORDER') {
      if (!roomId || !eventDate || !startTime || !endTime) {
        throw new Decree501Error(
          400,
          'DEFENSE_SCHEDULE_DETAILS_REQUIRED',
          'يرجى تحديد القاعة والتاريخ ووقت البدء والانتهاء أو اختيار موعد مجدول مسبقاً.',
          'Please select an existing Viva schedule or specify room, date, start time, and end time.'
        );
      }

      const primarySup = this.db
        .prepare(
          `SELECT supervisor_user_id FROM supervisor_assignments
           WHERE thesis_id = ? AND role_type = 'PRIMARY' LIMIT 1`
        )
        .get(params.thesisId) as { supervisor_user_id: string } | undefined;

      const createdSched = this.schedulingService.createExamDefenseSchedule({
        eventType: 'THESIS_VIVA',
        titleAr: `مناقشة رسالة: ${String(thesis.student_name_ar)}`,
        titleEn: `Thesis Viva Defense: ${String(thesis.student_name_en)}`,
        roomId,
        studentId: String(thesis.student_id),
        leadFacultyUserId: primarySup?.supervisor_user_id ?? null,
        eventDate,
        startTime,
        endTime,
        expectedAttendees: params.expectedAttendees ?? 25,
        decreeRef,
        notes: notesAr ?? undefined,
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        ipAddress: params.ipAddress,
      });

      resolvedScheduleId = createdSched.schedule.id;
      roomCode = createdSched.schedule.roomCode;
      roomNameAr = createdSched.schedule.roomNameAr;
      roomNameEn = createdSched.schedule.roomNameEn;
      isVirtualRoom = createdSched.schedule.isVirtualRoom;
      const rmRow = this.db
        .prepare('SELECT building_ar, building_en FROM campus_rooms WHERE id = ?')
        .get(roomId) as { building_ar: string; building_en: string } | undefined;
      buildingAr = rmRow?.building_ar ?? null;
      buildingEn = rmRow?.building_en ?? null;
    } else if (roomId) {
      const rmRow = this.db
        .prepare('SELECT id, code, name_ar, name_en, building_ar, building_en, is_virtual FROM campus_rooms WHERE id = ?')
        .get(roomId) as Record<string, unknown> | undefined;
      if (rmRow) {
        roomCode = String(rmRow.code);
        roomNameAr = String(rmRow.name_ar);
        roomNameEn = String(rmRow.name_en);
        buildingAr = String(rmRow.building_ar);
        buildingEn = String(rmRow.building_en);
        isVirtualRoom = Number(rmRow.is_virtual ?? 0) === 1;
      }
    }

    // Persist validated contact emails on existing committee members without altering roles/membership
    if (memberEmailMap.size > 0) {
      const updateEmailStmt = this.db.prepare(
        'UPDATE defense_committee_members SET email = ? WHERE id = ? AND thesis_id = ?'
      );
      for (const [mId, emailVal] of memberEmailMap.entries()) {
        updateEmailStmt.run(emailVal, mId, params.thesisId);
      }
    }

    const issuedAt = new Date().toISOString();
    const isDraftWatermark = mode === 'DEPT_NOMINATION_DRAFT';
    const rawPayload = `${String(thesis.student_id)}|defense_committee_formation|${issuedAt}|${crypto.randomBytes(8).toString('hex')}`;
    const hash = crypto.createHash('sha256').update(rawPayload).digest('hex');
    const year = issuedAt.slice(0, 4);
    const shortHash = hash.slice(0, 6).toUpperCase();
    const serialNo = isDraftWatermark ? `DOC-${year}-${shortHash}` : `DEF-${year}-${shortHash}`;
    const verifyUrl = `${params.baseUrl.replace(/\/+$/, '')}/?verify=${hash}`;

    const hmacDigest = computeDocumentHmacDigest({
      hash,
      serialNo,
      formType: 'defense_committee_formation',
      targetId: String(thesis.student_id),
      issuedAt,
    });

    const committeeMembersSnapshot = members.map((m) => {
      const resolved =
        memberEmailMap.get(m.id) ||
        this.resolveMemberEmail({
          email: m.email,
          memberNameAr: m.member_name_ar,
          memberNameEn: m.member_name_en,
        });
      return {
        id: m.id,
        memberNameAr: m.member_name_ar,
        memberNameEn: m.member_name_en,
        affiliationAr: m.affiliation_ar,
        affiliationEn: m.affiliation_en,
        roleLabel: m.role_label,
        emailMasked: resolved ? maskEmailAddress(resolved) : null,
      };
    });

    const snapshot = {
      algorithm: 'HMAC-SHA256',
      hmacDigest,
      documentMode: mode,
      thesisId: params.thesisId,
      thesisTitleAr: String(thesis.title_ar),
      thesisTitleEn: String(thesis.title_en),
      plagiarismPct,
      councilSessionRef,
      scheduleId: resolvedScheduleId,
      eventDate,
      startTime,
      endTime,
      roomId,
      roomCode,
      roomNameAr,
      roomNameEn,
      buildingAr,
      buildingEn,
      isVirtualRoom,
      notesAr,
      notesEn,
      committeeMembers: committeeMembersSnapshot,
    };

    this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO document_verifications (
            hash, serial_no, form_type, student_id, is_draft_watermark,
            decree_ref, snapshot_json, issued_by_user_id, issued_at
          ) VALUES (?, ?, 'defense_committee_formation', ?, ?, ?, ?, ?, ?)`
        )
        .run(
          hash,
          serialNo,
          String(thesis.student_id),
          isDraftWatermark ? 1 : 0,
          decreeRef,
          JSON.stringify(snapshot),
          params.actorUserId,
          issuedAt
        );

      if (mode === 'FORMAL_DEFENSE_ORDER' && eventDate && !thesis.verdict) {
        const venueLabel = roomNameAr
          ? `${roomNameAr}${roomCode ? ` (${roomCode})` : ''}`
          : thesis.defense_venue
            ? String(thesis.defense_venue)
            : null;
        this.db
          .prepare('UPDATE theses SET defense_date = ?, defense_venue = COALESCE(?, defense_venue) WHERE id = ?')
          .run(eventDate, venueLabel, params.thesisId);
      }

      writeAuditLog(this.db, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'GENERATE_DEFENSE_SCHEDULING_DOCUMENT',
        entityType: 'DocumentVerification',
        entityId: hash,
        newValues: {
          serialNo,
          thesisId: params.thesisId,
          studentId: String(thesis.student_id),
          documentMode: mode,
          isDraftWatermark,
          scheduleId: resolvedScheduleId,
          committeeCount: committeeMembersSnapshot.length,
        },
        decreeRef,
        ipAddress: params.ipAddress,
      });
    })();

    let dispatchSummary = {
      totalRecipients: 0,
      sentCount: 0,
      queuedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      studentNotified: false,
    };

    if (params.sendCommitteeEmails && mode === 'FORMAL_DEFENSE_ORDER') {
      dispatchSummary = await this.dispatchCommitteeNotifications({
        documentHash: hash,
        thesisId: params.thesisId,
        studentId: String(thesis.student_id),
        registrationNo: String(thesis.registration_no),
        studentNameAr: String(thesis.student_name_ar),
        studentNameEn: String(thesis.student_name_en),
        degreeTrack: String(thesis.degree_track) as DegreeTrack,
        programNameAr: String(thesis.program_name_ar),
        programNameEn: String(thesis.program_name_en),
        departmentNameAr: String(thesis.department_name_ar),
        departmentNameEn: String(thesis.department_name_en),
        collegeNameAr: String(thesis.college_name_ar),
        collegeNameEn: String(thesis.college_name_en),
        thesisTitleAr: String(thesis.title_ar),
        thesisTitleEn: String(thesis.title_en),
        scheduleId: resolvedScheduleId,
        eventDate,
        startTime,
        endTime,
        roomCode,
        roomNameAr,
        roomNameEn,
        buildingAr,
        buildingEn,
        decreeRef,
        councilSessionRef,
        serialNo,
        verifyUrl,
        notesAr,
        notesEn,
        memberEmailMap,
        notifyStudent: Boolean(params.notifyStudent),
        actorUserId: params.actorUserId,
        actorRole: params.actorRole,
        ipAddress: params.ipAddress,
      });
    }

    const row = this.db
      .prepare(
        `SELECT dv.*,
                s.registration_no,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.name_ar as college_name_ar, c.name_en as college_name_en,
                t.id as thesis_id, t.title_ar as thesis_title_ar, t.title_en as thesis_title_en, t.plagiarism_pct,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         JOIN students s ON s.id = dv.student_id
         JOIN users u_stu ON u_stu.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN theses t ON t.student_id = s.id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.hash = ?`
      )
      .get(hash) as Record<string, unknown>;

    const document = await this.mapDocumentRow(row, params.baseUrl);
    return { document, dispatchSummary };
  }

  async notifyCommitteeForExistingDocument(params: {
    hash: string;
    memberEmails?: Array<{ memberId: string; email: string }>;
    notifyStudent?: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    baseUrl: string;
    ipAddress?: string;
  }) {
    const row = this.db
      .prepare(
        `SELECT dv.*,
                s.registration_no,
                u_stu.full_name_ar as student_name_ar, u_stu.full_name_en as student_name_en,
                p.degree_track, p.name_ar as program_name_ar, p.name_en as program_name_en,
                d.name_ar as department_name_ar, d.name_en as department_name_en,
                c.name_ar as college_name_ar, c.name_en as college_name_en,
                t.id as thesis_id, t.title_ar as thesis_title_ar, t.title_en as thesis_title_en, t.plagiarism_pct,
                u_iss.full_name_ar as issuer_name_ar, u_iss.full_name_en as issuer_name_en
         FROM document_verifications dv
         JOIN students s ON s.id = dv.student_id
         JOIN users u_stu ON u_stu.id = s.user_id
         JOIN academic_programs p ON p.id = s.program_id
         JOIN departments d ON d.id = p.department_id
         JOIN colleges c ON c.id = d.college_id
         LEFT JOIN theses t ON t.student_id = s.id
         JOIN users u_iss ON u_iss.id = dv.issued_by_user_id
         WHERE dv.hash = ? AND dv.form_type = 'defense_committee_formation'`
      )
      .get(params.hash) as Record<string, unknown> | undefined;

    if (!row) {
      throw new Decree501Error(404, 'DOCUMENT_NOT_FOUND', 'الوثيقة غير موجودة.', 'Defense scheduling document not found.');
    }
    if (row.revoked_at) {
      throw new Decree501Error(409, 'DOCUMENT_REVOKED', 'لا يمكن إرسال إشعارات لوثيقة ملغاة.', 'Cannot send committee notifications for a revoked document.');
    }
    if (Number(row.is_draft_watermark ?? 0) === 1) {
      throw new Decree501Error(
        409,
        'DRAFT_DOCUMENT_CANNOT_NOTIFY',
        'لا يُسمح بإرسال إشعارات رسمية لأعضاء اللجنة لمسودة ترشيح؛ يرجى إصدار وثيقة جدولة رسمية أولاً.',
        'Formal committee email notifications require a non-draft defense scheduling document.'
      );
    }

    const mapped = await this.mapDocumentRow(row, params.baseUrl);
    const memberEmailMap = new Map<string, string>();
    for (const entry of params.memberEmails ?? []) {
      const memberId = stripControlChars(String(entry.memberId ?? ''));
      const cleanEmail = stripControlChars(String(entry.email ?? '')).toLowerCase();
      if (!memberId || !cleanEmail) continue;
      if (cleanEmail.length > 160 || !EMAIL_RE.test(cleanEmail)) {
        throw new Decree501Error(400, 'INVALID_COMMITTEE_EMAIL', 'البريد الإلكتروني غير صالح.', 'Invalid email address.');
      }
      memberEmailMap.set(memberId, cleanEmail);
      this.db
        .prepare('UPDATE defense_committee_members SET email = ? WHERE id = ? AND thesis_id = ?')
        .run(cleanEmail, memberId, mapped.thesisId);
    }

    const dispatchSummary = await this.dispatchCommitteeNotifications({
      documentHash: mapped.hash,
      thesisId: mapped.thesisId,
      studentId: mapped.studentId,
      registrationNo: mapped.registrationNo,
      studentNameAr: mapped.studentNameAr,
      studentNameEn: mapped.studentNameEn,
      degreeTrack: mapped.degreeTrack,
      programNameAr: mapped.programNameAr,
      programNameEn: mapped.programNameEn,
      departmentNameAr: mapped.departmentNameAr,
      departmentNameEn: mapped.departmentNameEn,
      collegeNameAr: mapped.collegeNameAr,
      collegeNameEn: mapped.collegeNameEn,
      thesisTitleAr: mapped.thesisTitleAr,
      thesisTitleEn: mapped.thesisTitleEn,
      scheduleId: mapped.scheduleId,
      eventDate: mapped.eventDate,
      startTime: mapped.startTime,
      endTime: mapped.endTime,
      roomCode: mapped.roomCode,
      roomNameAr: mapped.roomNameAr,
      roomNameEn: mapped.roomNameEn,
      buildingAr: mapped.buildingAr,
      buildingEn: mapped.buildingEn,
      decreeRef: mapped.decreeRef,
      councilSessionRef: mapped.councilSessionRef,
      serialNo: mapped.serialNo,
      verifyUrl: mapped.verifyUrl,
      notesAr: mapped.notesAr,
      notesEn: mapped.notesEn,
      memberEmailMap,
      notifyStudent: Boolean(params.notifyStudent),
      actorUserId: params.actorUserId,
      actorRole: params.actorRole,
      ipAddress: params.ipAddress,
    });

    const refreshed = await this.mapDocumentRow(row, params.baseUrl);
    return { document: refreshed, dispatchSummary };
  }
}
