import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { unlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { DatabaseService } from "../database/database.service.js";
import { attachmentStorageDirectory } from "../tickets/attachment.config.js";
import { OrganizationSettingsService } from "./organization-settings.service.js";

interface ExpiredAttachment {
  id: string;
  storage_key: string;
}

interface ExpiredTicket {
  id: string;
  ticket_number: string;
  closed_at: Date;
}

const retentionIntervalSeconds = readRetentionInterval();
const batchSize = 100;

@Injectable()
export class RetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RetentionService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: OrganizationSettingsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.runRetentionPass(), retentionIntervalSeconds * 1_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runRetentionPass(): Promise<{ tickets: number; attachments: number; auditLogEntries: number }> {
    if (this.running) return { tickets: 0, attachments: 0, auditLogEntries: 0 };
    this.running = true;
    try {
      const { retention } = await this.settings.get();
      const attachments = retention.attachmentDays === null ? 0 : await this.deleteExpiredAttachments(retention.attachmentDays);
      const tickets = retention.ticketInfoDays === null ? 0 : await this.deleteExpiredTickets(retention.ticketInfoDays);
      const auditLogEntries = retention.auditLogDays === null ? 0 : await this.deleteExpiredAuditEntries(retention.auditLogDays);
      return { tickets, attachments, auditLogEntries };
    } catch (error) {
      this.logger.warn(`Retention pass failed: ${errorMessage(error)}`);
      return { tickets: 0, attachments: 0, auditLogEntries: 0 };
    } finally {
      this.running = false;
    }
  }

  private async deleteExpiredAttachments(days: number): Promise<number> {
    return this.database.transaction(async (client) => {
      const result = await client.query<ExpiredAttachment>(`
        SELECT attachment.id::text, attachment.storage_key
        FROM ticket_attachments attachment
        WHERE attachment.retention_started_at <= now() - make_interval(days => $1)
          AND (
            attachment.ticket_id IS NULL
            OR EXISTS (
              SELECT 1
              FROM tickets ticket
              JOIN ticket_statuses status ON status.id = ticket.status_id
              WHERE ticket.id = attachment.ticket_id
                AND status.state_group = 'closed'
            )
          )
        ORDER BY attachment.retention_started_at, attachment.id
        LIMIT $2
        FOR UPDATE OF attachment SKIP LOCKED
      `, [days, batchSize]);

      const deletableIds: string[] = [];
      for (const attachment of result.rows) {
        const path = attachmentPath(attachment.storage_key);
        if (!path) {
          this.logger.warn(`Skipped attachment ${attachment.id} because its storage key is invalid.`);
          continue;
        }
        try {
          await unlink(path);
          deletableIds.push(attachment.id);
        } catch (error) {
          if (isMissingFile(error)) deletableIds.push(attachment.id);
          else this.logger.warn(`Could not remove attachment ${attachment.id}: ${errorMessage(error)}`);
        }
      }
      if (deletableIds.length) {
        await client.query("DELETE FROM ticket_attachments WHERE id = ANY($1::uuid[])", [deletableIds]);
        await client.query(`
          INSERT INTO admin_audit_log (event_key, entity_type, details)
          VALUES ('retention.attachments_deleted', 'attachment', $1::jsonb)
        `, [JSON.stringify({ count: deletableIds.length, retentionDays: days })]);
      }
      return deletableIds.length;
    });
  }

  private async deleteExpiredTickets(days: number): Promise<number> {
    return this.database.transaction(async (client) => {
      const expired = await client.query<ExpiredTicket>(`
        SELECT ticket.id, ticket.ticket_number::text, ticket.closed_at
        FROM tickets ticket
        JOIN ticket_statuses status ON status.id = ticket.status_id
        WHERE status.state_group = 'closed'
          AND ticket.closed_at <= now() - make_interval(days => $1)
          AND NOT EXISTS (
            SELECT 1 FROM tickets merged_source
            WHERE merged_source.merged_into_ticket_id = ticket.id
          )
        ORDER BY ticket.closed_at, ticket.id
        LIMIT $2
        FOR UPDATE OF ticket SKIP LOCKED
      `, [days, batchSize]);
      if (!expired.rows.length) return 0;

      const ticketIds = expired.rows.map((ticket) => ticket.id);
      await client.query(`
        UPDATE ticket_attachments attachment
        SET ticket_id = NULL, comment_id = NULL, uploaded_by = NULL
        WHERE attachment.ticket_id = ANY($1::uuid[])
      `, [ticketIds]);
      await client.query("DELETE FROM tickets WHERE id = ANY($1::uuid[])", [ticketIds]);
      await client.query(`
        INSERT INTO admin_audit_log (event_key, entity_type, details)
        VALUES ('retention.tickets_deleted', 'ticket', $1::jsonb)
      `, [JSON.stringify({ count: ticketIds.length, retentionDays: days })]);
      return ticketIds.length;
    });
  }

  private async deleteExpiredAuditEntries(days: number): Promise<number> {
    return this.database.transaction(async (client) => {
      const result = await client.query(`
        WITH expired AS (
          SELECT id
          FROM admin_audit_log
          WHERE created_at <= now() - make_interval(days => $1)
          ORDER BY created_at, id
          LIMIT $2
          FOR UPDATE SKIP LOCKED
        )
        DELETE FROM admin_audit_log event
        USING expired
        WHERE event.id = expired.id
      `, [days, batchSize]);
      const count = result.rowCount ?? 0;
      if (count > 0) {
        await client.query(`
          INSERT INTO admin_audit_log (event_key, entity_type, details)
          VALUES ('retention.audit_log_entries_deleted', 'admin_audit_log', $1::jsonb)
        `, [JSON.stringify({ count, retentionDays: days })]);
      }
      return count;
    });
  }
}

function attachmentPath(storageKey: string): string | null {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(storageKey)) return null;
  const path = resolve(attachmentStorageDirectory, storageKey);
  return path === join(attachmentStorageDirectory, storageKey) ? path : null;
}

function isMissingFile(error: unknown): boolean {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === "ENOENT");
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}

function readRetentionInterval(): number {
  const value = Number(process.env.RETENTION_CHECK_INTERVAL_SECONDS ?? 3_600);
  if (!Number.isInteger(value) || value < 60 || value > 86_400) {
    throw new Error("RETENTION_CHECK_INTERVAL_SECONDS must be an integer from 60 to 86400.");
  }
  return value;
}
