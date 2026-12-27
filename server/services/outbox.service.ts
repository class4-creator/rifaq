import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type { WorkflowOutboxStats } from '../../src/types/sis';
import { NotificationService } from './notification.service';

export type OutboxChannel = 'EMAIL' | 'WHATSAPP' | 'IN_APP';

export interface OutboxEnqueueParams {
  notificationLogId?: string | null;
  studentId?: string | null;
  eventType: string;
  channel: OutboxChannel;
  recipient: string;
  subject?: string | null;
  payloadText: string;
  idempotencyKey?: string | null;
  maxAttempts?: number;
}

const RETRY_DELAYS_SECONDS = [30, 120, 600];

export class NotificationOutboxService {
  constructor(private readonly db: Database.Database) {}

  enqueue(params: OutboxEnqueueParams): { id: string; enqueued: boolean } {
    const recipient = params.recipient.trim();
    if (!recipient) {
      return { id: '', enqueued: false };
    }

    const id = `outbox-${crypto.randomUUID()}`;
    const maxAttempts = Math.min(5, Math.max(1, Number(params.maxAttempts ?? 3)));
    const subject = params.subject ? params.subject.trim().slice(0, 180) : null;
    const payloadText = params.payloadText.trim().slice(0, 2000);
    const idempotencyKey = params.idempotencyKey?.trim() || null;

    const stmt = this.db.prepare(
      `INSERT OR IGNORE INTO notification_outbox (
         id, notification_log_id, student_id, event_type, channel, recipient,
         subject, payload_text, idempotency_key, status, attempts, max_attempts, next_retry_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDING', 0, ?, datetime('now'))`
    );

    const info = stmt.run(
      id,
      params.notificationLogId ?? null,
      params.studentId ?? null,
      params.eventType,
      params.channel,
      recipient,
      subject,
      payloadText,
      idempotencyKey,
      maxAttempts
    );

    if (info.changes === 0 && idempotencyKey) {
      const existing = this.db
        .prepare('SELECT id FROM notification_outbox WHERE idempotency_key = ?')
        .get(idempotencyKey) as { id: string } | undefined;
      return { id: existing?.id ?? '', enqueued: false };
    }

    return { id, enqueued: info.changes > 0 };
  }

  getStats(): WorkflowOutboxStats {
    const row = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) as pending_cnt,
           COALESCE(SUM(CASE WHEN status = 'PROCESSING' THEN 1 ELSE 0 END), 0) as processing_cnt,
           COALESCE(SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END), 0) as sent_cnt,
           COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) as failed_cnt,
           COALESCE(SUM(CASE WHEN status = 'DEAD_LETTER' THEN 1 ELSE 0 END), 0) as dead_cnt
         FROM notification_outbox`
      )
      .get() as {
      pending_cnt: number;
      processing_cnt: number;
      sent_cnt: number;
      failed_cnt: number;
      dead_cnt: number;
    };

    return {
      pendingCount: Number(row?.pending_cnt ?? 0),
      processingCount: Number(row?.processing_cnt ?? 0),
      sentCount: Number(row?.sent_cnt ?? 0),
      failedCount: Number(row?.failed_cnt ?? 0),
      deadLetterCount: Number(row?.dead_cnt ?? 0),
    };
  }

  listRecent(limit = 50) {
    const safeLimit = Math.min(200, Math.max(1, Math.floor(limit)));
    const rows = this.db
      .prepare(
        `SELECT id, notification_log_id, student_id, event_type, channel, subject,
                status, attempts, max_attempts, next_retry_at, last_error, created_at, processed_at
         FROM notification_outbox
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(safeLimit) as Array<Record<string, unknown>>;

    return rows.map((r) => ({
      id: String(r.id),
      notificationLogId: r.notification_log_id ? String(r.notification_log_id) : null,
      studentId: r.student_id ? String(r.student_id) : null,
      eventType: String(r.event_type),
      channel: String(r.channel) as OutboxChannel,
      subject: r.subject ? String(r.subject) : null,
      status: String(r.status),
      attempts: Number(r.attempts ?? 0),
      maxAttempts: Number(r.max_attempts ?? 3),
      nextRetryAt: String(r.next_retry_at),
      lastError: r.last_error ? String(r.last_error) : null,
      createdAt: String(r.created_at),
      processedAt: r.processed_at ? String(r.processed_at) : null,
    }));
  }

  async processPendingBatch(limit = 20): Promise<{
    claimed: number;
    sent: number;
    requeued: number;
    deadLettered: number;
  }> {
    const safeLimit = Math.min(100, Math.max(1, Math.floor(limit)));

    const dueRows = this.db.transaction(() => {
      const candidates = this.db
        .prepare(
          `SELECT id, notification_log_id, channel, recipient, subject, payload_text, attempts, max_attempts
           FROM notification_outbox
           WHERE status IN ('PENDING', 'FAILED')
             AND datetime(next_retry_at) <= datetime('now')
           ORDER BY created_at ASC
           LIMIT ?`
        )
        .all(safeLimit) as Array<{
        id: string;
        notification_log_id: string | null;
        channel: OutboxChannel;
        recipient: string;
        subject: string | null;
        payload_text: string;
        attempts: number;
        max_attempts: number;
      }>;

      const claimStmt = this.db.prepare(
        `UPDATE notification_outbox
         SET status = 'PROCESSING'
         WHERE id = ? AND status IN ('PENDING', 'FAILED')`
      );
      const claimed: typeof candidates = [];
      for (const row of candidates) {
        if (claimStmt.run(row.id).changes > 0) {
          claimed.push(row);
        }
      }
      return claimed;
    })();

    if (dueRows.length === 0) {
      return { claimed: 0, sent: 0, requeued: 0, deadLettered: 0 };
    }

    const notifSvc = new NotificationService(this.db);
    let sent = 0;
    let requeued = 0;
    let deadLettered = 0;

    for (const item of dueRows) {
      let delivered = false;
      let errMsg = '';

      try {
        if (item.channel === 'EMAIL') {
          const emailRes = await notifSvc.sendSmtpEmailIfConfigured({
            to: item.recipient,
            subject: item.subject || 'إشعار منظومة الدراسات العليا | Graduate Studies Notification',
            text: item.payload_text,
          });
          delivered = emailRes.sent;
          errMsg = emailRes.error ?? '';
        } else if (item.channel === 'WHATSAPP') {
          const waRes = await notifSvc.sendWhatsAppMessage(item.recipient, item.payload_text);
          delivered = waRes.sent;
          errMsg = waRes.error ?? '';
        } else {
          delivered = true;
        }
      } catch (err) {
        delivered = false;
        errMsg = err instanceof Error ? err.message.slice(0, 180) : 'OUTBOX_DELIVERY_ERROR';
      }

      const nextAttempts = Number(item.attempts ?? 0) + 1;
      const nowIso = new Date().toISOString();

      if (delivered) {
        this.db
          .prepare(
            `UPDATE notification_outbox
             SET status = 'SENT', attempts = ?, last_error = NULL, processed_at = ?
             WHERE id = ?`
          )
          .run(nextAttempts, nowIso, item.id);

        if (item.notification_log_id) {
          this.db
            .prepare(
              `UPDATE notification_logs
               SET provider = CASE WHEN ? = 'EMAIL' THEN 'smtp_and_inbox' ELSE provider END,
                   error_detail = NULL
               WHERE id = ?`
            )
            .run(item.channel, item.notification_log_id);
        }
        sent += 1;
      } else {
        const isTerminal =
          nextAttempts >= item.max_attempts ||
          errMsg === 'SMTP_NOT_CONFIGURED' ||
          errMsg === 'CALLMEBOT_API_KEY_NOT_CONFIGURED' ||
          errMsg === 'INVALID_RECIPIENT_EMAIL' ||
          errMsg === 'INVALID_PHONE';

        if (isTerminal) {
          this.db
            .prepare(
              `UPDATE notification_outbox
               SET status = 'DEAD_LETTER', attempts = ?, last_error = ?, processed_at = ?
               WHERE id = ?`
            )
            .run(nextAttempts, errMsg || 'OUTBOX_DELIVERY_FAILED', nowIso, item.id);
          deadLettered += 1;
        } else {
          const delaySec = RETRY_DELAYS_SECONDS[Math.min(RETRY_DELAYS_SECONDS.length - 1, nextAttempts - 1)] ?? 300;
          const retryIso = new Date(Date.now() + delaySec * 1000).toISOString();
          this.db
            .prepare(
              `UPDATE notification_outbox
               SET status = 'FAILED', attempts = ?, next_retry_at = ?, last_error = ?
               WHERE id = ?`
            )
            .run(nextAttempts, retryIso, errMsg || 'OUTBOX_RETRY_SCHEDULED', item.id);
          requeued += 1;
        }
      }
    }

    return {
      claimed: dueRows.length,
      sent,
      requeued,
      deadLettered,
    };
  }
}
