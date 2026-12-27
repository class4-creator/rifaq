import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type Database from 'better-sqlite3';
import { NotificationPreferences, RoleCode } from '../../src/types/sis';
import { writeAuditLog } from '../auth';
import { NotificationOutboxService } from './outbox.service';

export type CriticalLifecycleNotificationEvent =
  | 'DEFENSE_SCHEDULED'
  | 'ACADEMIC_WARNING'
  | 'COMPREHENSIVE_EXAM_PASSED'
  | 'DEGREE_AWARDED'
  | 'FINANCIAL_HOLD_UPDATED'
  | 'ATTENDANCE_WARNING'
  | 'ATTENDANCE_BARRED'
  | 'ACADEMIC_LOAD_OVERLOAD'
  | 'ACADEMIC_ADVISING'
  | 'CUSTOM_LIFECYCLE_ALERT';

export interface SendWhatsAppResult {
  sent: boolean;
  provider: 'callmebot_free' | 'builtin_portal_inbox' | 'unconfigured';
  statusCode?: number;
  error?: string;
}

export interface LifecycleNotificationLogRow {
  id: string;
  studentId: string | null;
  eventType: string;
  channel: string;
  subject: string | null;
  recipientPhoneMasked: string;
  recipientEmailMasked: string | null;
  courseId: string | null;
  termCode: string | null;
  absencePercentage: number | null;
  messagePreview: string;
  provider: string;
  status: 'SENT' | 'SKIPPED' | 'FAILED';
  errorDetail: string | null;
  triggeredByUserId: string | null;
  readAt: string | null;
  createdAt: string;
}

export function maskPhoneNumber(phone: string): string {
  const clean = phone.trim();
  if (clean.length <= 6) return '***';
  return `${clean.slice(0, 4)}***${clean.slice(-3)}`;
}

export function maskEmailAddress(email: string | null | undefined): string {
  const clean = (email ?? '').trim();
  if (!clean || !clean.includes('@')) return 'PORTAL_INBOX';
  const [local, domain] = clean.split('@');
  if (!local || !domain) return 'PORTAL_INBOX';
  const prefix = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${prefix}***@${domain}`;
}

export function buildFreeWhatsAppShareUrl(phoneNumber: string | null | undefined, message: string): string {
  const trimmedPhone = (phoneNumber ?? '').trim();
  const digits = /^\+\d{8,15}$/.test(trimmedPhone) ? trimmedPhone.slice(1) : '';
  const encodedText = encodeURIComponent(message.slice(0, 1000));
  return digits ? `https://wa.me/${digits}?text=${encodedText}` : `https://wa.me/?text=${encodedText}`;
}

export interface ResolvedSmtpSettings {
  provider: 'GOOGLE_SMTP' | 'CUSTOM_SMTP';
  host: string;
  port: number;
  secure: boolean;
  requireTLS: boolean;
  user: string;
  pass: string;
  from: string;
  isConfigured: boolean;
}

export class NotificationService {
  constructor(private readonly db?: Database.Database) {}

  isCallMeBotConfigured(): boolean {
    const key = process.env.CALLMEBOT_API_KEY?.trim() ?? '';
    return Boolean(key && /^[A-Za-z0-9_-]{4,64}$/.test(key));
  }

  getSmtpSettings(): ResolvedSmtpSettings {
    const rawHost = process.env.SMTP_HOST?.trim() ?? '';
    const host = rawHost || 'smtp.gmail.com';
    const normalizedHost = host.toLowerCase();
    const isGoogleHost =
      normalizedHost === 'smtp.gmail.com' || normalizedHost === 'smtp-relay.gmail.com';

    const portEnv = process.env.SMTP_PORT?.trim() || '587';
    const rawPort = Number(portEnv);
    const validPort = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535;
    const port = validPort ? rawPort : 587;
    const secure =
      port === 465 || String(process.env.SMTP_SECURE ?? 'false').toLowerCase() === 'true';
    const requireTLS = !secure && port === 587;

    const user = process.env.SMTP_USER?.trim() ?? '';
    const rawPass = process.env.SMTP_PASS ?? '';
    const trimmedPass = rawPass.trim();
    const pass =
      normalizedHost === 'smtp.gmail.com' && /^[A-Za-z0-9\s]{16,24}$/.test(trimmedPass)
        ? trimmedPass.replace(/\s+/g, '')
        : rawPass;

    const from = process.env.SMTP_FROM?.trim() || user || 'grad-studies@alrifaq.edu.ly';

    const isConfigured =
      normalizedHost === 'smtp.gmail.com'
        ? Boolean(validPort && user && pass)
        : normalizedHost === 'smtp-relay.gmail.com'
          ? Boolean(validPort && rawHost)
          : Boolean(validPort && rawHost);

    return {
      provider: isGoogleHost ? 'GOOGLE_SMTP' : 'CUSTOM_SMTP',
      host,
      port,
      secure,
      requireTLS,
      user,
      pass,
      from,
      isConfigured,
    };
  }

  getPublicSmtpProfile(): {
    provider: 'GOOGLE_SMTP' | 'CUSTOM_SMTP';
    host: string;
    port: number;
    secure: boolean;
    configured: boolean;
    fromMasked: string;
  } {
    const cfg = this.getSmtpSettings();
    return {
      provider: cfg.provider,
      host: cfg.host,
      port: cfg.port,
      secure: cfg.secure,
      configured: cfg.isConfigured,
      fromMasked: cfg.user ? maskEmailAddress(cfg.user) : maskEmailAddress(cfg.from),
    };
  }

  isSmtpConfigured(): boolean {
    return this.getSmtpSettings().isConfigured;
  }

  async sendSmtpEmailIfConfigured(params: {
    to: string;
    subject: string;
    text: string;
  }): Promise<{ sent: boolean; error?: string }> {
    const cfg = this.getSmtpSettings();
    if (!cfg.isConfigured) {
      return { sent: false, error: 'SMTP_NOT_CONFIGURED' };
    }

    if (!params.to || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(params.to.trim())) {
      return { sent: false, error: 'INVALID_RECIPIENT_EMAIL' };
    }

    try {
      const transporter = nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        requireTLS: cfg.requireTLS,
        auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined,
        connectionTimeout: 8000,
        greetingTimeout: 8000,
        socketTimeout: 10000,
      });

      await transporter.sendMail({
        from: cfg.from,
        to: params.to.trim(),
        replyTo: cfg.user && cfg.from !== cfg.user ? cfg.from : undefined,
        subject: params.subject.slice(0, 160),
        text: params.text.slice(0, 2000),
      });
      return { sent: true };
    } catch (err) {
      return {
        sent: false,
        error: err instanceof Error ? err.message.slice(0, 180) : 'SMTP_SEND_FAILED',
      };
    }
  }

  getStudentPreferences(studentId: string): NotificationPreferences {
    if (!this.db) {
      return { emailEnabled: true, inAppEnabled: true, updatedAt: null };
    }
    const row = this.db
      .prepare(
        `SELECT email_enabled, in_app_enabled, updated_at
         FROM student_notification_preferences
         WHERE student_id = ?`
      )
      .get(studentId) as
      | { email_enabled: number; in_app_enabled: number; updated_at: string }
      | undefined;

    if (!row) {
      return { emailEnabled: true, inAppEnabled: true, updatedAt: null };
    }
    return {
      emailEnabled: Number(row.email_enabled) === 1,
      inAppEnabled: Number(row.in_app_enabled) === 1,
      updatedAt: row.updated_at,
    };
  }

  updateStudentPreferences(params: {
    studentId: string;
    emailEnabled: boolean;
    inAppEnabled: boolean;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): NotificationPreferences {
    if (!this.db) {
      throw new Error('Database instance is required');
    }
    const prev = this.getStudentPreferences(params.studentId);
    const nowIso = new Date().toISOString();

    this.db.transaction(() => {
      this.db!.prepare(
        `INSERT INTO student_notification_preferences (student_id, email_enabled, in_app_enabled, updated_at)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(student_id) DO UPDATE SET
           email_enabled = excluded.email_enabled,
           in_app_enabled = excluded.in_app_enabled,
           updated_at = excluded.updated_at`
      ).run(params.studentId, params.emailEnabled ? 1 : 0, params.inAppEnabled ? 1 : 0, nowIso);

      writeAuditLog(this.db!, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'UPDATE_NOTIFICATION_PREFERENCES',
        entityType: 'Student',
        entityId: params.studentId,
        oldValues: { emailEnabled: prev.emailEnabled, inAppEnabled: prev.inAppEnabled },
        newValues: { emailEnabled: params.emailEnabled, inAppEnabled: params.inAppEnabled },
        decreeRef: 'Notification-Preferences',
        ipAddress: params.ipAddress,
      });
    })();

    return this.getStudentPreferences(params.studentId);
  }

  markAsRead(notificationId: string, studentId: string): boolean {
    if (!this.db) return false;
    const nowIso = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE notification_logs
         SET read_at = COALESCE(read_at, ?)
         WHERE id = ? AND student_id = ?`
      )
      .run(nowIso, notificationId, studentId);
    return res.changes > 0;
  }

  markAllAsRead(studentId: string): number {
    if (!this.db) return 0;
    const nowIso = new Date().toISOString();
    const res = this.db
      .prepare(
        `UPDATE notification_logs
         SET read_at = ?
         WHERE student_id = ? AND read_at IS NULL`
      )
      .run(nowIso, studentId);
    return res.changes;
  }

  async sendWhatsAppMessage(phoneNumber: string, message: string): Promise<SendWhatsAppResult> {
    const trimmedPhone = phoneNumber.trim();
    if (!/^\+\d{8,15}$/.test(trimmedPhone)) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'INVALID_PHONE',
      };
    }

    const trimmedMessage = message.trim();
    if (!trimmedMessage) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'EMPTY_MESSAGE',
      };
    }

    const apiKey = process.env.CALLMEBOT_API_KEY?.trim() ?? '';
    if (!apiKey) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'CALLMEBOT_API_KEY_NOT_CONFIGURED',
      };
    }

    if (!/^[A-Za-z0-9_-]{4,64}$/.test(apiKey)) {
      return {
        sent: false,
        provider: 'unconfigured',
        error: 'INVALID_CALLMEBOT_API_KEY',
      };
    }

    const cleanPhone = trimmedPhone.replace(/^\+/, '');
    const boundedMessage = trimmedMessage.slice(0, 1000);
    const params = new URLSearchParams({
      phone: cleanPhone,
      text: boundedMessage,
      apikey: apiKey,
    });

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 10_000);

    try {
      const resp = await fetch(`https://api.callmebot.com/whatsapp.php?${params.toString()}`, {
        method: 'GET',
        signal: controller.signal,
      });
      if (resp.ok) {
        return {
          sent: true,
          provider: 'callmebot_free',
          statusCode: resp.status,
        };
      }
      const errText = await resp.text().catch(() => resp.statusText);
      return {
        sent: false,
        provider: 'callmebot_free',
        statusCode: resp.status,
        error: errText.slice(0, 200) || resp.statusText,
      };
    } catch (err) {
      return {
        sent: false,
        provider: 'callmebot_free',
        error: err instanceof Error ? err.message : 'CALLMEBOT_REQUEST_FAILED',
      };
    } finally {
      clearTimeout(timeout);
    }
  }

  buildCriticalLifecycleMessage(params: {
    studentNameAr: string;
    studentNameEn: string;
    registrationNo: string;
    eventType: CriticalLifecycleNotificationEvent;
    decreeRef?: string | null;
    notes?: string | null;
    defenseDate?: string | null;
    warningsCount?: number;
  }): string {
    const header = `جامعة الرفاق الأهلية | Al-Rifaq University\nالطالب/Student: ${params.studentNameAr} (${params.registrationNo})`;
    const decreeLine = params.decreeRef ? `\nرقم القرار/Ref: ${params.decreeRef}` : '';
    const notesLine = params.notes ? `\nملاحظات/Notes: ${params.notes}` : '';

    switch (params.eventType) {
      case 'DEFENSE_SCHEDULED':
        return `${header}\n[إشعار عاجل] تم اعتماد موعد مناقشة الرسالة العلمية وتشكيل لجنة المناقشة والحكم وفق القرار (501).${
          params.defenseDate ? `\nالموعد/Date: ${params.defenseDate}` : ''
        }${decreeLine}${notesLine}`;

      case 'ACADEMIC_WARNING':
        return `${header}\n[إنذار أكاديمي - القرار 501] تم تسجيل إنذار أكاديمي على ملف الدراسات العليا الخاص بك (الإنذار رقم ${
          params.warningsCount ?? 1
        }). يرجى مراجعة منسق القسم العلمي فوراً.${decreeLine}${notesLine}`;

      case 'COMPREHENSIVE_EXAM_PASSED':
        return `${header}\n[الإجازة الدقيقة - دكتوراه] مبروك! تم توثيق اجتيازك للامتحان الشامل بنجاح، ويمكنك الآن التقدم لتسجيل خطة الأطروحة.${decreeLine}${notesLine}`;

      case 'DEGREE_AWARDED':
        return `${header}\n[اعتماد التخرج] تمت المصادقة النهائية على منحك الدرجة العلمية وإقفال سجل التخرج وفق القرار رقم (501).${decreeLine}${notesLine}`;

      case 'FINANCIAL_HOLD_UPDATED':
        return `${header}\n[تحديث الوضع المالي] طرأ تحديث على حالة القيد المالي الخاصة بك في منظومة الدراسات العليا.${decreeLine}${notesLine}`;

      case 'ATTENDANCE_WARNING':
        return `${header}\n[تنبيه غياب مبكر - القرار 501] تجاوزت نسبة غيابك حد التنبيه المبكر (15%) وتقترب من سقف الحرمان (25%). يرجى الانتظام أو تقديم عذر رسمي.${decreeLine}${notesLine}`;

      case 'ATTENDANCE_BARRED':
        return `${header}\n[حرمان من الامتحان النهائي - القرار 501] تم رصد تجاوز نسبة الغياب المسموح بها (>25%) دون عذر مقبول، مما يترتب عليه الحرمان من دخول الامتحان النهائي للمقرر.${decreeLine}${notesLine}`;

      case 'ACADEMIC_LOAD_OVERLOAD':
        return `${header}\n[تنبيه تجاوز العبء الأكاديمي - القرار 501] تجاوز مجموع الساعات المعتمدة المسجلة للفصل الدراسي الحد الأقصى المسموح به. يرجى مراجعة المرشد ومنسق القسم.${decreeLine}${notesLine}`;

      case 'ACADEMIC_ADVISING':
        return `${header}\n[توجيه وإرشاد أكاديمي داعم] تم إعداد توصيات وخطة متابعة أكاديمية لمساندتك في تجاوز التحديات الدراسية الحالية.${decreeLine}${notesLine}`;

      case 'CUSTOM_LIFECYCLE_ALERT':
      default:
        return `${header}\n[إشعار أكاديمي رسمي]${decreeLine}${notesLine || '\nيرجى مراجعة بوابة الدراسات العليا.'}`;
    }
  }

  /**
   * Synchronously records a brief >15% absence early-warning alert inside an active DB transaction
   * and triggers non-blocking SMTP email delivery when SMTP environment variables are configured.
   */
  dispatchAttendanceWarningAlertSync(params: {
    studentId: string;
    courseId: string;
    courseCode: string;
    courseTitleAr: string;
    courseTitleEn: string;
    termCode: string;
    sectionCode?: string;
    absencePercentage: number;
    warningThresholdPct: number;
    maxAbsencePct: number;
    actorUserId: string;
    actorRole: RoleCode | string;
    ipAddress?: string;
    dedupe?: boolean;
  }): { logId: string; channel: string; subject: string; messagePreview: string } | null {
    if (!this.db) return null;

    const student = this.db
      .prepare(
        `SELECT s.id, s.registration_no, u.email, u.full_name_ar, u.full_name_en, u.phone_number
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          registration_no: string;
          email: string | null;
          full_name_ar: string;
          full_name_en: string;
          phone_number: string | null;
        }
      | undefined;

    if (!student) return null;

    const prefs = this.getStudentPreferences(student.id);
    if (!prefs.emailEnabled && !prefs.inAppEnabled) {
      return null;
    }

    if (params.dedupe !== false) {
      const existingUnread = this.db
        .prepare(
          `SELECT id FROM notification_logs
           WHERE student_id = ?
             AND course_id = ?
             AND term_code = ?
             AND event_type = 'ATTENDANCE_WARNING'
             AND read_at IS NULL
           LIMIT 1`
        )
        .get(student.id, params.courseId, params.termCode) as { id: string } | undefined;
      if (existingUnread) {
        return null;
      }
    }

    const pctStr = params.absencePercentage.toFixed(1);
    const remainingBeforeBar = Math.max(0, params.maxAbsencePct - params.absencePercentage).toFixed(1);
    const sectionTag = params.sectionCode ? ` · ${params.sectionCode}` : '';
    const subject = `تنبيه غياب مبكر: ${params.courseCode} (${pctStr}%) | Early Absence Alert: ${params.courseCode}`;
    const messagePreview =
      `جامعة الرفاق الأهلية | Al-Rifaq University\n` +
      `تنبيه غياب مبكر (${params.courseCode}${sectionTag}): بلغت نسبة غيابك ${pctStr}% (تجاوزت ${params.warningThresholdPct}%). يتبقى ${remainingBeforeBar}% قبل سقف الحرمان (${params.maxAbsencePct}% — القرار 501). يرجى الالتزام بالحضور أو تقديم عذر رسمي.\n` +
      `Early Warning (${params.courseCode} · ${params.courseTitleEn}): Absence reached ${pctStr}% (> ${params.warningThresholdPct}% alert threshold, ${remainingBeforeBar}% left before the ${params.maxAbsencePct}% exam bar). Attend upcoming sessions or submit an excuse petition.`;

    const channel =
      prefs.emailEnabled && prefs.inAppEnabled
        ? 'EMAIL_AND_IN_APP'
        : prefs.emailEnabled
          ? 'EMAIL'
          : 'IN_APP';
    const maskedEmail = maskEmailAddress(student.email);
    const maskedPhone = student.phone_number ? maskPhoneNumber(student.phone_number) : 'PORTAL_INBOX';
    const logId = `notif-${crypto.randomUUID()}`;
    const storedMessage = messagePreview.slice(0, 1000);
    const provider = 'builtin_portal_inbox';

    this.db
      .prepare(
        `INSERT INTO notification_logs (
          id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
          course_id, term_code, absence_percentage, message_preview, provider, status,
          error_detail, triggered_by_user_id, read_at
        ) VALUES (?, ?, 'ATTENDANCE_WARNING', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SENT', NULL, ?, NULL)`
      )
      .run(
        logId,
        student.id,
        channel,
        subject,
        maskedPhone,
        maskedEmail,
        params.courseId,
        params.termCode,
        Number(params.absencePercentage.toFixed(1)),
        storedMessage,
        provider,
        params.actorUserId
      );

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: String(params.actorRole),
      action: 'AUTO_ATTENDANCE_ABSENCE_ALERT',
      entityType: 'NotificationLog',
      entityId: logId,
      newValues: {
        studentId: student.id,
        courseId: params.courseId,
        courseCode: params.courseCode,
        termCode: params.termCode,
        absencePercentage: Number(params.absencePercentage.toFixed(1)),
        warningThresholdPct: params.warningThresholdPct,
        channel,
        recipientEmailMasked: maskedEmail,
      },
      decreeRef: `ATTENDANCE-ALERT-${params.courseCode}`,
      ipAddress: params.ipAddress,
    });

    // Queue durable SMTP email delivery in outbox (plus non-blocking immediate attempt)
    if (prefs.emailEnabled && student.email && this.isSmtpConfigured()) {
      const targetEmail = student.email;
      const outbox = new NotificationOutboxService(this.db);
      const ob = outbox.enqueue({
        notificationLogId: logId,
        studentId: student.id,
        eventType: 'ATTENDANCE_WARNING',
        channel: 'EMAIL',
        recipient: targetEmail,
        subject,
        payloadText: storedMessage,
        idempotencyKey: `att-warn:${student.id}:${params.courseId}:${params.termCode}:${logId}`,
      });
      void this.sendSmtpEmailIfConfigured({
        to: targetEmail,
        subject,
        text: storedMessage,
      }).then((res) => {
        if (!this.db) return;
        try {
          if (res.sent) {
            this.db
              .prepare(`UPDATE notification_logs SET provider = 'smtp_and_inbox' WHERE id = ?`)
              .run(logId);
            if (ob.id) {
              this.db
                .prepare(`UPDATE notification_outbox SET status = 'SENT', attempts = attempts + 1, processed_at = ? WHERE id = ?`)
                .run(new Date().toISOString(), ob.id);
            }
          } else if (res.error) {
            this.db
              .prepare(`UPDATE notification_logs SET error_detail = ? WHERE id = ?`)
              .run(`INBOX_DELIVERED (SMTP: ${res.error})`, logId);
            if (ob.id) {
              this.db
                .prepare(`UPDATE notification_outbox SET status = 'FAILED', attempts = attempts + 1, last_error = ?, next_retry_at = datetime('now', '+30 seconds') WHERE id = ?`)
                .run(res.error.slice(0, 180), ob.id);
            }
          }
        } catch {
          // Non-fatal if DB closed after test finishes
        }
      });
    }

    return { logId, channel, subject, messagePreview: storedMessage };
  }

  dispatchAcademicLoadOverloadAlertSync(params: {
    studentId: string;
    termCode: string;
    totalCredits: number;
    maxAllowedCredits: number;
    courseId?: string | null;
    courseCode?: string | null;
    actorUserId: string;
    actorRole: RoleCode | string;
    ipAddress?: string;
    dedupe?: boolean;
  }): { logId: string; channel: string; subject: string; messagePreview: string } | null {
    if (!this.db) return null;

    const student = this.db
      .prepare(
        `SELECT s.id, s.registration_no, u.email, u.full_name_ar, u.full_name_en, u.phone_number
         FROM students s
         JOIN users u ON u.id = s.user_id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          registration_no: string;
          email: string | null;
          full_name_ar: string;
          full_name_en: string;
          phone_number: string | null;
        }
      | undefined;

    if (!student) return null;

    const prefs = this.getStudentPreferences(student.id);
    if (!prefs.emailEnabled && !prefs.inAppEnabled) {
      return null;
    }

    const excess = Math.max(0, params.totalCredits - params.maxAllowedCredits);
    const subject = `تنبيه تجاوز العبء الأكاديمي (${params.totalCredits}/${params.maxAllowedCredits} وحدة) — ${params.termCode} | Academic Load Overload Alert`;

    if (params.dedupe !== false) {
      const existingUnread = this.db
        .prepare(
          `SELECT id FROM notification_logs
           WHERE student_id = ?
             AND term_code = ?
             AND event_type = 'ACADEMIC_LOAD_OVERLOAD'
             AND subject = ?
             AND read_at IS NULL
           LIMIT 1`
        )
        .get(student.id, params.termCode, subject) as { id: string } | undefined;
      if (existingUnread) {
        return null;
      }
    }

    const courseNoteAr = params.courseCode ? ` (عقب مقرر ${params.courseCode})` : '';
    const courseNoteEn = params.courseCode ? ` (updated via ${params.courseCode})` : '';
    const messagePreview =
      `جامعة الرفاق الأهلية | Al-Rifaq University\n` +
      `[تنبيه العبء الأكاديمي الزائد — ${params.termCode}${courseNoteAr}]: بلغ إجمالي الساعات المعتمدة المسجلة ${params.totalCredits} وحدة معتمدة متجاوزاً الحد الأقصى المسموح به (${params.maxAllowedCredits} وحدة) بفائض ${excess} وحدة. يرجى مراجعة منسق القسم أو سحب أحد المقررات قبل انتهاء فترة الإضافة والحذف.\n` +
      `Academic Load Overload (${params.termCode}${courseNoteEn}): Registered load is ${params.totalCredits} credits, exceeding the allowed maximum of ${params.maxAllowedCredits} credits (+${excess} excess). Please consult your coordinator or adjust registration.`;

    const channel =
      prefs.emailEnabled && prefs.inAppEnabled
        ? 'EMAIL_AND_IN_APP'
        : prefs.emailEnabled
          ? 'EMAIL'
          : 'IN_APP';
    const maskedEmail = maskEmailAddress(student.email);
    const maskedPhone = student.phone_number ? maskPhoneNumber(student.phone_number) : 'PORTAL_INBOX';
    const logId = `notif-${crypto.randomUUID()}`;
    const storedMessage = messagePreview.slice(0, 1000);
    const provider = 'builtin_portal_inbox';

    this.db
      .prepare(
        `INSERT INTO notification_logs (
          id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
          course_id, term_code, absence_percentage, message_preview, provider, status,
          error_detail, triggered_by_user_id, read_at
        ) VALUES (?, ?, 'ACADEMIC_LOAD_OVERLOAD', ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'SENT', NULL, ?, NULL)`
      )
      .run(
        logId,
        student.id,
        channel,
        subject,
        maskedPhone,
        maskedEmail,
        params.courseId ?? null,
        params.termCode,
        storedMessage,
        provider,
        params.actorUserId
      );

    writeAuditLog(this.db, {
      userId: params.actorUserId,
      roleUsed: String(params.actorRole),
      action: 'AUTO_ACADEMIC_LOAD_OVERLOAD_ALERT',
      entityType: 'NotificationLog',
      entityId: logId,
      newValues: {
        studentId: student.id,
        termCode: params.termCode,
        totalCredits: params.totalCredits,
        maxAllowedCredits: params.maxAllowedCredits,
        excessCredits: excess,
        courseId: params.courseId ?? null,
        channel,
      },
      decreeRef: 'ACADEMIC-LOAD-OVERLOAD',
      ipAddress: params.ipAddress,
    });

    if (prefs.emailEnabled && student.email && this.isSmtpConfigured()) {
      const targetEmail = student.email;
      const outbox = new NotificationOutboxService(this.db);
      const ob = outbox.enqueue({
        notificationLogId: logId,
        studentId: student.id,
        eventType: 'ACADEMIC_LOAD_OVERLOAD',
        channel: 'EMAIL',
        recipient: targetEmail,
        subject,
        payloadText: storedMessage,
        idempotencyKey: `acad-load:${student.id}:${params.termCode}:${logId}`,
      });
      void this.sendSmtpEmailIfConfigured({
        to: targetEmail,
        subject,
        text: storedMessage,
      }).then((res) => {
        if (!this.db) return;
        try {
          if (res.sent) {
            this.db
              .prepare(`UPDATE notification_logs SET provider = 'smtp_and_inbox' WHERE id = ?`)
              .run(logId);
            if (ob.id) {
              this.db
                .prepare(`UPDATE notification_outbox SET status = 'SENT', attempts = attempts + 1, processed_at = ? WHERE id = ?`)
                .run(new Date().toISOString(), ob.id);
            }
          } else if (res.error) {
            this.db
              .prepare(`UPDATE notification_logs SET error_detail = ? WHERE id = ?`)
              .run(`INBOX_DELIVERED (SMTP: ${res.error})`, logId);
            if (ob.id) {
              this.db
                .prepare(`UPDATE notification_outbox SET status = 'FAILED', attempts = attempts + 1, last_error = ?, next_retry_at = datetime('now', '+30 seconds') WHERE id = ?`)
                .run(res.error.slice(0, 180), ob.id);
            }
          }
        } catch {
          // Non-fatal
        }
      });
    }

    return { logId, channel, subject, messagePreview: storedMessage };
  }

  async notifyCriticalLifecycleEvent(params: {
    studentId: string;
    eventType: CriticalLifecycleNotificationEvent;
    overridePhoneNumber?: string;
    customMessage?: string;
    decreeRef?: string | null;
    notes?: string | null;
    courseId?: string | null;
    termCode?: string | null;
    absencePercentage?: number | null;
    actorUserId: string;
    actorRole: RoleCode;
    ipAddress?: string;
  }): Promise<{
    logId: string;
    status: 'SENT' | 'SKIPPED' | 'FAILED';
    provider: 'callmebot_free' | 'builtin_portal_inbox' | 'smtp_and_inbox' | 'unconfigured';
    recipientPhoneMasked: string;
    recipientEmailMasked: string;
    messagePreview: string;
    whatsappShareUrl: string;
    error?: string;
  }> {
    if (!this.db) {
      throw new Error('Database instance is required for lifecycle notification tracking');
    }

    const student = this.db
      .prepare(
        `SELECT s.id, s.registration_no, s.academic_warnings_count,
                u.id as user_id, u.email, u.full_name_ar, u.full_name_en, u.phone_number as user_phone,
                t.defense_date
         FROM students s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN theses t ON t.student_id = s.id
         WHERE s.id = ?`
      )
      .get(params.studentId) as
      | {
          id: string;
          registration_no: string;
          academic_warnings_count: number;
          user_id: string;
          email: string | null;
          full_name_ar: string;
          full_name_en: string;
          user_phone: string | null;
          defense_date: string | null;
        }
      | undefined;

    if (!student) {
      throw new Error('STUDENT_NOT_FOUND');
    }

    let resolvedPhone = params.overridePhoneNumber?.trim() || student.user_phone?.trim() || '';
    if (!resolvedPhone) {
      const mfaPhoneRow = this.db
        .prepare(
          `SELECT phone_number FROM user_mfa_devices
           WHERE user_id = ? AND phone_number IS NOT NULL AND device_type IN ('WHATSAPP', 'SMS')
           ORDER BY is_verified DESC, created_at DESC LIMIT 1`
        )
        .get(student.user_id) as { phone_number: string } | undefined;
      resolvedPhone = mfaPhoneRow?.phone_number?.trim() || '';
    }

    const messageText = params.customMessage?.trim()
      ? params.customMessage.trim().slice(0, 1000)
      : this.buildCriticalLifecycleMessage({
          studentNameAr: student.full_name_ar,
          studentNameEn: student.full_name_en,
          registrationNo: student.registration_no,
          eventType: params.eventType,
          decreeRef: params.decreeRef,
          notes: params.notes,
          defenseDate: student.defense_date,
          warningsCount: student.academic_warnings_count,
        });

    const logId = `notif-${crypto.randomUUID()}`;
    const maskedPhone = resolvedPhone ? maskPhoneNumber(resolvedPhone) : 'PORTAL_INBOX';
    const maskedEmail = maskEmailAddress(student.email);
    const whatsappShareUrl = buildFreeWhatsAppShareUrl(resolvedPhone, messageText);
    const prefs = this.getStudentPreferences(student.id);

    const subjectMap: Record<CriticalLifecycleNotificationEvent, string> = {
      DEFENSE_SCHEDULED: 'اعتماد موعد المناقشة العلمية | Defense Scheduled',
      ACADEMIC_WARNING: 'إنذار أكاديمي رسمي | Academic Warning',
      COMPREHENSIVE_EXAM_PASSED: 'اجتياز الامتحان الشامل | Comprehensive Exam Passed',
      DEGREE_AWARDED: 'اعتماد منح الدرجة العلمية | Degree Awarded',
      FINANCIAL_HOLD_UPDATED: 'تحديث الوضع المالي | Financial Hold Updated',
      ATTENDANCE_WARNING: 'تنبيه غياب مبكر | Early Absence Alert',
      ATTENDANCE_BARRED: 'حرمان من الامتحان النهائي (تجاوز 25%) | Exam Barred (>25% Absence)',
      ACADEMIC_LOAD_OVERLOAD: 'تنبيه تجاوز العبء الأكاديمي | Academic Load Overload Alert',
      ACADEMIC_ADVISING: 'توجيه وإرشاد أكاديمي للطالب | Academic Advising Guidance',
      CUSTOM_LIFECYCLE_ALERT: 'إشعار أكاديمي رسمي | Official Academic Notice',
    };
    const subject = subjectMap[params.eventType] ?? 'إشعار أكاديمي | Academic Notice';

    // Built-in Portal Inbox is always active with zero API keys; optional CallMeBot / SMTP upgrades to external push
    const status: 'SENT' | 'SKIPPED' | 'FAILED' = 'SENT';
    let provider: 'callmebot_free' | 'builtin_portal_inbox' | 'smtp_and_inbox' | 'unconfigured' =
      'builtin_portal_inbox';
    let channel = prefs.emailEnabled ? 'EMAIL_AND_IN_APP' : 'IN_APP';
    let errorDetail: string | null = null;

    if (resolvedPhone && this.isCallMeBotConfigured()) {
      const sendRes = await this.sendWhatsAppMessage(resolvedPhone, messageText);
      if (sendRes.sent) {
        provider = 'callmebot_free';
        channel = 'WHATSAPP';
      } else {
        provider = 'builtin_portal_inbox';
        errorDetail = sendRes.error ? `PORTAL_DELIVERED (${sendRes.error})` : null;
      }
    } else if (prefs.emailEnabled && student.email && this.isSmtpConfigured()) {
      const smtpRes = await this.sendSmtpEmailIfConfigured({
        to: student.email,
        subject,
        text: messageText,
      });
      if (smtpRes.sent) {
        provider = 'smtp_and_inbox';
      } else if (smtpRes.error && smtpRes.error !== 'SMTP_NOT_CONFIGURED') {
        errorDetail = `INBOX_DELIVERED (SMTP: ${smtpRes.error})`;
      }
    }

    const storedMessage = messageText.slice(0, 1000);

    this.db.transaction(() => {
      this.db!.prepare(
        `INSERT INTO notification_logs (
          id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
          course_id, term_code, absence_percentage, message_preview, provider, status, error_detail, triggered_by_user_id, read_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`
      ).run(
        logId,
        student.id,
        params.eventType,
        channel,
        subject,
        maskedPhone,
        maskedEmail,
        params.courseId ?? null,
        params.termCode ?? null,
        params.absencePercentage ?? null,
        storedMessage,
        provider,
        status,
        errorDetail,
        params.actorUserId
      );

      writeAuditLog(this.db!, {
        userId: params.actorUserId,
        roleUsed: params.actorRole,
        action: 'TRIGGER_LIFECYCLE_NOTIFICATION',
        entityType: 'NotificationLog',
        entityId: logId,
        newValues: {
          studentId: student.id,
          eventType: params.eventType,
          channel,
          recipientPhoneMasked: maskedPhone,
          recipientEmailMasked: maskedEmail,
          provider,
          status,
        },
        decreeRef: params.decreeRef ?? 'Notification-BuiltIn-Inbox',
        ipAddress: params.ipAddress,
      });
    })();

    return {
      logId,
      status,
      provider,
      recipientPhoneMasked: maskedPhone,
      recipientEmailMasked: maskedEmail,
      messagePreview: storedMessage,
      whatsappShareUrl,
      error: errorDetail ?? undefined,
    };
  }

  getUnreadCountForStudent(studentId: string): number {
    if (!this.db) return 0;
    const row = this.db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM notification_logs
         WHERE student_id = ? AND read_at IS NULL`
      )
      .get(studentId) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }

  getLogsForStudent(
    studentId: string,
    opts?: { unreadOnly?: boolean; limit?: number }
  ): LifecycleNotificationLogRow[] {
    if (!this.db) return [];
    const limit = Math.min(100, Math.max(1, opts?.limit ?? 30));
    const whereClause = opts?.unreadOnly
      ? 'WHERE student_id = ? AND read_at IS NULL'
      : 'WHERE student_id = ?';

    const rows = this.db
      .prepare(
        `SELECT id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
                course_id, term_code, absence_percentage, message_preview, provider, status, error_detail,
                triggered_by_user_id, read_at, created_at
         FROM notification_logs
         ${whereClause}
         ORDER BY created_at DESC LIMIT ?`
      )
      .all(studentId, limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      studentId: r.student_id ? String(r.student_id) : null,
      eventType: String(r.event_type),
      channel: r.channel ? String(r.channel) : 'IN_APP',
      subject: r.subject ? String(r.subject) : null,
      recipientPhoneMasked: String(r.recipient_phone_masked),
      recipientEmailMasked: r.recipient_email_masked ? String(r.recipient_email_masked) : null,
      courseId: r.course_id ? String(r.course_id) : null,
      termCode: r.term_code ? String(r.term_code) : null,
      absencePercentage:
        r.absence_percentage !== null && r.absence_percentage !== undefined
          ? Number(r.absence_percentage)
          : null,
      messagePreview: String(r.message_preview),
      provider: String(r.provider),
      status: String(r.status) as 'SENT' | 'SKIPPED' | 'FAILED',
      errorDetail: r.error_detail ? String(r.error_detail) : null,
      triggeredByUserId: r.triggered_by_user_id ? String(r.triggered_by_user_id) : null,
      readAt: r.read_at ? String(r.read_at) : null,
      createdAt: String(r.created_at),
    }));
  }
}

export function enqueueGraduationReadinessNotificationIfEligible(
  db: Database.Database,
  params: {
    studentId: string;
    isEligible: boolean;
    clearanceDecreeRef?: string | null;
    actorUserId?: string | null;
  }
): { enqueued: boolean; outboxId: string | null } {
  if (!params.isEligible) {
    return { enqueued: false, outboxId: null };
  }

  const student = db
    .prepare(
      `SELECT s.id, s.registration_no, u.email, u.full_name_ar, u.full_name_en, u.phone_number
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(params.studentId) as
    | {
        id: string;
        registration_no: string;
        email: string | null;
        full_name_ar: string;
        full_name_en: string;
        phone_number: string | null;
      }
    | undefined;

  if (!student) {
    return { enqueued: false, outboxId: null };
  }

  const notifSvc = new NotificationService(db);
  const prefs = notifSvc.getStudentPreferences(student.id);
  if (!prefs.inAppEnabled && !prefs.emailEnabled) {
    return { enqueued: false, outboxId: null };
  }

  const refTag = (params.clearanceDecreeRef ?? '').trim() || 'CLEARED';
  const idempotencyKey = `grad-ready:${student.id}:${refTag}`;
  const subject =
    'جاهزية وثائق التخرج النهائية | Graduation Attestation & Transcript Ready';
  const messagePreview =
    `جامعة الرفاق الأهلية | Al-Rifaq University\n` +
    `السيد/ة ${student.full_name_ar} (${student.registration_no}): تهانينا! تم استيفاء كافة الشروط الخمسة (حالة خريج، استكمال المتطلبات، اعتماد النتائج، تسوية الرسوم، وإخلاء الطرف: ${refTag}). أصبحت الإفادة النهائية وكشف درجات الخريج جاهزين للإصدار الرسمي.\n` +
    `${student.full_name_en} (${student.registration_no}): Congratulations! All 5 graduation criteria and clearance (${refTag}) are verified. Your Final Graduation Attestation and Official Graduate Transcript are now unlocked for issuance.`;

  const outbox = new NotificationOutboxService(db);
  let resultId: string | null = null;
  let wasEnqueued = false;

  db.transaction(() => {
    const inAppOb = outbox.enqueue({
      notificationLogId: null,
      studentId: student.id,
      eventType: 'GRADUATION_DOCUMENTS_READY',
      channel: 'IN_APP',
      recipient: `PORTAL:${student.id}`,
      subject,
      payloadText: messagePreview,
      idempotencyKey,
    });
    resultId = inAppOb.id || null;
    wasEnqueued = inAppOb.enqueued;

    if (inAppOb.enqueued) {
      const logId = `notif-${crypto.randomUUID()}`;
      const channel =
        prefs.emailEnabled && prefs.inAppEnabled
          ? 'EMAIL_AND_IN_APP'
          : prefs.emailEnabled
            ? 'EMAIL'
            : 'IN_APP';
      db.prepare(
        `INSERT INTO notification_logs (
          id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
          course_id, term_code, absence_percentage, message_preview, provider, status,
          error_detail, triggered_by_user_id, read_at
        ) VALUES (?, ?, 'GRADUATION_DOCUMENTS_READY', ?, ?, ?, ?, NULL, NULL, NULL, ?, 'builtin_portal_inbox', 'SENT', NULL, ?, NULL)`
      ).run(
        logId,
        student.id,
        channel,
        subject,
        student.phone_number ? maskPhoneNumber(student.phone_number) : 'PORTAL_INBOX',
        maskEmailAddress(student.email),
        messagePreview.slice(0, 1000),
        params.actorUserId ?? null
      );

      if (inAppOb.id) {
        db.prepare('UPDATE notification_outbox SET notification_log_id = ? WHERE id = ?').run(
          logId,
          inAppOb.id
        );
      }

      if (prefs.emailEnabled && student.email && notifSvc.isSmtpConfigured()) {
        outbox.enqueue({
          notificationLogId: logId,
          studentId: student.id,
          eventType: 'GRADUATION_DOCUMENTS_READY',
          channel: 'EMAIL',
          recipient: student.email,
          subject,
          payloadText: messagePreview,
          idempotencyKey: `${idempotencyKey}:email`,
        });
      }
    }
  })();

  return { enqueued: wasEnqueued, outboxId: resultId };
}

export function enqueueGraduationPackageIssuedNotification(
  db: Database.Database,
  params: {
    studentId: string;
    certSerialNo: string;
    transcriptSerialNo: string;
    decreeRef: string;
    actorUserId?: string | null;
  }
): { enqueued: boolean; outboxId: string | null } {
  const student = db
    .prepare(
      `SELECT s.id, s.registration_no, u.email, u.full_name_ar, u.full_name_en, u.phone_number
       FROM students s
       JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`
    )
    .get(params.studentId) as
    | {
        id: string;
        registration_no: string;
        email: string | null;
        full_name_ar: string;
        full_name_en: string;
        phone_number: string | null;
      }
    | undefined;

  if (!student) {
    return { enqueued: false, outboxId: null };
  }

  const notifSvc = new NotificationService(db);
  const prefs = notifSvc.getStudentPreferences(student.id);
  if (!prefs.inAppEnabled && !prefs.emailEnabled) {
    return { enqueued: false, outboxId: null };
  }

  const idempotencyKey = `grad-pkg:${student.id}:${params.certSerialNo}:${params.transcriptSerialNo}`;
  const subject = 'إصدار حزمة وثائق التخرج المعتمدة | Official Graduation Package Issued';
  const messagePreview =
    `جامعة الرفاق الأهلية | Al-Rifaq University\n` +
    `تم إصدار وتوثيق حزمة التخرج الرسمية للطالب/ة ${student.full_name_ar} (${student.registration_no}) بالقرار (${params.decreeRef}): الإفادة النهائية (${params.certSerialNo}) وكشف درجات الخريج (${params.transcriptSerialNo}).\n` +
    `Official graduation package issued for ${student.full_name_en} (${student.registration_no}) under Ref ${params.decreeRef}: Attestation (${params.certSerialNo}) & Official Transcript (${params.transcriptSerialNo}).`;

  const outbox = new NotificationOutboxService(db);
  let resultId: string | null = null;
  let wasEnqueued = false;

  db.transaction(() => {
    const inAppOb = outbox.enqueue({
      notificationLogId: null,
      studentId: student.id,
      eventType: 'GRADUATION_PACKAGE_ISSUED',
      channel: 'IN_APP',
      recipient: `PORTAL:${student.id}`,
      subject,
      payloadText: messagePreview,
      idempotencyKey,
    });
    resultId = inAppOb.id || null;
    wasEnqueued = inAppOb.enqueued;

    if (inAppOb.enqueued) {
      const logId = `notif-${crypto.randomUUID()}`;
      const channel =
        prefs.emailEnabled && prefs.inAppEnabled
          ? 'EMAIL_AND_IN_APP'
          : prefs.emailEnabled
            ? 'EMAIL'
            : 'IN_APP';
      db.prepare(
        `INSERT INTO notification_logs (
          id, student_id, event_type, channel, subject, recipient_phone_masked, recipient_email_masked,
          course_id, term_code, absence_percentage, message_preview, provider, status,
          error_detail, triggered_by_user_id, read_at
        ) VALUES (?, ?, 'GRADUATION_PACKAGE_ISSUED', ?, ?, ?, ?, NULL, NULL, NULL, ?, 'builtin_portal_inbox', 'SENT', NULL, ?, NULL)`
      ).run(
        logId,
        student.id,
        channel,
        subject,
        student.phone_number ? maskPhoneNumber(student.phone_number) : 'PORTAL_INBOX',
        maskEmailAddress(student.email),
        messagePreview.slice(0, 1000),
        params.actorUserId ?? null
      );

      if (inAppOb.id) {
        db.prepare('UPDATE notification_outbox SET notification_log_id = ? WHERE id = ?').run(
          logId,
          inAppOb.id
        );
      }

      if (prefs.emailEnabled && student.email && notifSvc.isSmtpConfigured()) {
        outbox.enqueue({
          notificationLogId: logId,
          studentId: student.id,
          eventType: 'GRADUATION_PACKAGE_ISSUED',
          channel: 'EMAIL',
          recipient: student.email,
          subject,
          payloadText: messagePreview,
          idempotencyKey: `${idempotencyKey}:email`,
        });
      }
    }
  })();

  return { enqueued: wasEnqueued, outboxId: resultId };
}

