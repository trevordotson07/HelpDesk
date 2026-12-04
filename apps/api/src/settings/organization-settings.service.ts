import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from "@nestjs/common";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { parseOrganizationSettings } from "./settings.validation.js";
import type { AutoCloseEnvironmentPolicy, OrganizationSettings, RetentionSettings, TicketNotificationRules } from "./settings.types.js";

export interface SettingsImpact {
  affectedTicketCount: number;
  retention: {
    ticketInfoCount: number;
    attachmentCount: number;
    auditLogCount: number;
  };
}

export interface SettingsRoleOption {
  key: string;
  name: string;
}

type QueryRunner = <T extends QueryResultRow = QueryResultRow>(sql: string, values?: unknown[]) => Promise<QueryResult<T>>;

export function readAutoCloseEnvironmentPolicy(environment: NodeJS.ProcessEnv = process.env): AutoCloseEnvironmentPolicy {
  return {
    resolvedHours: positiveInteger(environment.RESOLVED_AUTO_CLOSE_HOURS, 24, "RESOLVED_AUTO_CLOSE_HOURS", 8_760),
    cancelledHours: positiveInteger(environment.CANCELLED_AUTO_CLOSE_HOURS, 24, "CANCELLED_AUTO_CLOSE_HOURS", 8_760),
    checkIntervalSeconds: positiveInteger(environment.AUTO_CLOSE_CHECK_INTERVAL_SECONDS, 60, "AUTO_CLOSE_CHECK_INTERVAL_SECONDS", 3_600),
  };
}

@Injectable()
export class OrganizationSettingsService {
  constructor(private readonly database: DatabaseService) {}

  async get(): Promise<OrganizationSettings> {
    const result = await this.database.query<{ settings: unknown }>(
      "SELECT settings FROM organizations WHERE id = 1",
    );
    const stored = result.rows[0]?.settings;
    if (!isRecord(stored)) throw new NotFoundException("Organization settings are unavailable.");
    return this.normalize(stored);
  }

  async roleOptions(): Promise<SettingsRoleOption[]> {
    const result = await this.database.query<SettingsRoleOption>(`
      SELECT key, name FROM roles ORDER BY is_system DESC, name
    `);
    return result.rows;
  }

  async update(value: unknown, actorId: string | null = null, confirmRetentionPurge = false): Promise<OrganizationSettings> {
    const settings = parseOrganizationSettings(value);
    return this.database.transaction(async (client) => {
      const currentResult = await client.query<{ settings: unknown }>(
        "SELECT settings FROM organizations WHERE id = 1 FOR UPDATE",
      );
      const storedCurrent = currentResult.rows[0]?.settings;
      if (!isRecord(storedCurrent)) throw new NotFoundException("Organization settings are unavailable.");
      const current = this.normalize(storedCurrent);
      const impact = await this.getImpact(queryForClient(client), current, settings);
      const retentionCount = impact.retention.ticketInfoCount + impact.retention.attachmentCount + impact.retention.auditLogCount;
      if (retentionCount > 0 && !confirmRetentionPurge) {
        throw new BadRequestException("This retention change would permanently delete existing records. Review the impact and confirm the change.");
      }

      const updated = await client.query<{ settings: unknown }>(`
        UPDATE organizations
        SET settings = settings || $1::jsonb, updated_at = now()
        WHERE id = 1
        RETURNING settings
      `, [JSON.stringify(settings)]);
      const stored = updated.rows[0]?.settings;
      if (!isRecord(stored)) throw new NotFoundException("Organization settings could not be saved.");
      await client.query(`
        INSERT INTO admin_audit_log (actor_id, event_key, entity_type, entity_id, details)
        VALUES ($1, 'organization_settings_updated', 'organization', '1', $2::jsonb)
      `, [actorId, JSON.stringify({ retention: settings.retention })]);
      return this.normalize(stored);
    });
  }

  async previewUpdate(value: unknown): Promise<SettingsImpact> {
    const next = parseOrganizationSettings(value);
    const current = await this.get();
    return this.getImpact(this.database.query.bind(this.database) as QueryRunner, current, next);
  }

  requireAdministrator(user: AuthUser): void {
    if (!hasPermission(user, "admin.settings")) throw new ForbiddenException("You do not have permission to change organization settings.");
  }

  private normalize(stored: Record<string, unknown>): OrganizationSettings {
    const defaults = readAutoCloseEnvironmentPolicy();
    const defaultRules: TicketNotificationRules = {
      newTickets: environmentBoolean(process.env.EMAIL_NOTIFY_NEW_TICKETS),
      publicReplies: environmentBoolean(process.env.EMAIL_NOTIFY_PUBLIC_REPLIES),
      resolved: environmentBoolean(process.env.EMAIL_NOTIFY_RESOLVED),
      closed: environmentBoolean(process.env.EMAIL_NOTIFY_CLOSED),
    };
    const notificationRules = isRecord(stored.notificationRules) ? stored.notificationRules : {};
    const autoClose = isRecord(stored.autoClose) ? stored.autoClose : {};
    const appBaseUrl = typeof stored.appBaseUrl === "string"
      ? stored.appBaseUrl
      : process.env.APP_BASE_URL?.trim() || "http://localhost:5173";

    return parseOrganizationSettings({
      appBaseUrl,
      notificationRules: Object.fromEntries(
        Object.entries(defaultRules).map(([key, fallback]) => [
          key,
          typeof notificationRules[key] === "boolean" ? notificationRules[key] : fallback,
        ]),
      ),
      autoClose: {
        resolvedHours: validStoredHours(autoClose.resolvedHours, defaults.resolvedHours),
        cancelledHours: validStoredHours(autoClose.cancelledHours, defaults.cancelledHours),
      },
      retention: normalizeRetention(stored.retention),
      businessCalendar: stored.businessCalendar,
      sla: stored.sla,
      satisfaction: stored.satisfaction,
      accountAccess: stored.accountAccess,
      mfa: stored.mfa,
      emailTemplates: isRecord(stored.emailTemplates) ? stored.emailTemplates : undefined,
    });
  }

  private async getImpact(query: QueryRunner, current: OrganizationSettings, next: OrganizationSettings): Promise<SettingsImpact> {
    let affectedTicketCount = 0;
    if (current.autoClose.resolvedHours !== next.autoClose.resolvedHours
      || current.autoClose.cancelledHours !== next.autoClose.cancelledHours) {
      const result = await query<{ affected_count: string | number }>(`
        SELECT count(*)::int AS affected_count
        FROM tickets ticket
        JOIN ticket_statuses status ON status.id = ticket.status_id
        WHERE (
          status.state_group = 'resolved'
          AND ticket.resolved_at IS NOT NULL
          AND $1::int <> $2::int
        ) OR (
          status.state_group = 'cancelled'
          AND ticket.cancelled_at IS NOT NULL
          AND $3::int <> $4::int
        )
      `, [
        next.autoClose.resolvedHours,
        current.autoClose.resolvedHours,
        next.autoClose.cancelledHours,
        current.autoClose.cancelledHours,
      ]);
      affectedTicketCount = Number(result.rows[0]?.affected_count ?? 0);
    }

    const retention = { ticketInfoCount: 0, attachmentCount: 0, auditLogCount: 0 };
    if (JSON.stringify(current.retention) !== JSON.stringify(next.retention)) {
      const [tickets, attachments, auditRows] = await Promise.all([
        next.retention.ticketInfoDays === null
          ? Promise.resolve(0)
          : countEligible(query, `SELECT count(*)::int AS count FROM tickets ticket JOIN ticket_statuses status ON status.id = ticket.status_id WHERE status.state_group = 'closed' AND ticket.closed_at <= now() - make_interval(days => $1)`, [next.retention.ticketInfoDays]),
        next.retention.attachmentDays === null
          ? Promise.resolve(0)
          : countEligible(query, `SELECT count(*)::int AS count FROM ticket_attachments attachment WHERE attachment.retention_started_at <= now() - make_interval(days => $1) AND (attachment.ticket_id IS NULL OR EXISTS (SELECT 1 FROM tickets ticket JOIN ticket_statuses status ON status.id = ticket.status_id WHERE ticket.id = attachment.ticket_id AND status.state_group = 'closed'))`, [next.retention.attachmentDays]),
        next.retention.auditLogDays === null
          ? Promise.resolve(0)
          : countEligible(query, "SELECT count(*)::int AS count FROM admin_audit_log WHERE created_at <= now() - make_interval(days => $1)", [next.retention.auditLogDays]),
      ]);
      retention.ticketInfoCount = tickets;
      retention.attachmentCount = attachments;
      retention.auditLogCount = auditRows;
    }
    return { affectedTicketCount, retention };
  }
}

function queryForClient(client: PoolClient): QueryRunner {
  return async <T extends QueryResultRow = QueryResultRow>(sql: string, values: unknown[] = []) =>
    client.query<T>(sql, values as never[]);
}

async function countEligible(query: QueryRunner, sql: string, values: unknown[]): Promise<number> {
  const result = await query<{ count: number | string }>(sql, values);
  return Number(result.rows[0]?.count ?? 0);
}

function normalizeRetention(value: unknown): RetentionSettings {
  if (!isRecord(value)) return { ticketInfoDays: null, attachmentDays: null, auditLogDays: null };
  return {
    ticketInfoDays: validStoredRetentionDays(value.ticketInfoDays),
    attachmentDays: validStoredRetentionDays(value.attachmentDays),
    auditLogDays: validStoredRetentionDays(value.auditLogDays),
  };
}

function validStoredRetentionDays(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 36_500 ? value : null;
}

function environmentBoolean(value: string | undefined): boolean {
  return !value || !["false", "0", "no", "off"].includes(value.trim().toLowerCase());
}

function validStoredHours(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 8_760 ? value : fallback;
}

function positiveInteger(value: string | undefined, fallback: number, name: string, maximum: number): number {
  if (value === undefined || value.trim() === "") return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} must be an integer from 1 to ${maximum}.`);
  }
  return parsed;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
