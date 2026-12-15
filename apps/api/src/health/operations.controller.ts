import { Controller, ForbiddenException, Get } from "@nestjs/common";
import { CurrentUser } from "@nestjs/authentication";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AuthUser } from "../auth/auth.types.js";
import { hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";

@Controller("admin/operations")
export class OperationsController {
  constructor(private readonly database: DatabaseService) {}

  @Get()
  async summary(@CurrentUser() user: AuthUser) {
    if (!hasPermission(user, "admin.settings")) throw new ForbiddenException("You cannot view server operations.");
    const [databaseReady, deliveries, inbound, backup] = await Promise.all([
      this.database.isReady(),
      this.database.query<{ channel: string; status: string; count: string }>(`
        SELECT channel, status, count(*)::text AS count FROM notification_outbox
        WHERE status IN ('pending', 'failed') GROUP BY channel, status
      `).catch(() => null),
      this.database.query<{ status: string | null; checked_at: Date | null; pending: string }>(`
        SELECT poll.status,poll.checked_at,(SELECT count(*)::text FROM inbound_mail_quarantine WHERE status='pending') AS pending
        FROM (SELECT 1) seed LEFT JOIN inbound_mail_poll_state poll ON poll.id=1
      `).catch(() => null),
      readBackupStatus(),
    ]);
    return {
      database: databaseReady ? "available" : "unavailable",
      outgoingEmail: process.env.SMTP_HOST?.trim() ? "configured" : "not_configured",
      teams: process.env.TEAMS_WORKFLOW_WEBHOOK_URL?.trim() ? "configured" : "not_configured",
      inboundEmail: ["gmail", "imap", "microsoft_graph"].includes(process.env.INBOUND_MAIL_PROVIDER?.trim() ?? "")
        ? process.env.INBOUND_MAIL_PROVIDER!.trim() : "not_configured",
      inboundMailStatus: {
        available: inbound!==null,
        lastStatus: inbound?.rows[0]?.status ?? null,
        lastCheckedAt: inbound?.rows[0]?.checked_at?.toISOString() ?? null,
        pending: Number(inbound?.rows[0]?.pending ?? 0),
      },
      deliveryQueue: {
        available: deliveries!==null,
        emailPending: Number(deliveries?.rows.find((row) => row.channel === "email" && row.status === "pending")?.count ?? 0),
        emailFailed: Number(deliveries?.rows.find((row) => row.channel === "email" && row.status === "failed")?.count ?? 0),
        teamsPending: Number(deliveries?.rows.find((row) => row.channel === "teams" && row.status === "pending")?.count ?? 0),
        teamsFailed: Number(deliveries?.rows.find((row) => row.channel === "teams" && row.status === "failed")?.count ?? 0),
      },
      backup,
    };
  }
}

async function readBackupStatus() {
  const root = process.env.BACKUP_STATUS_DIR || "/var/lib/helpdesk/backup-status";
  try {
    const value = JSON.parse(await readFile(join(root, ".last-result.json"), "utf8"));
    const checked = Date.parse(value.checkedAt);
    if (Number.isFinite(checked) && ["ok", "failed"].includes(value.status)) {
      const interval = Number(value.intervalHours) || 24;
      return {
        status: value.status === "ok" && Date.now() > checked + interval * 3600000 + 3600000 ? "overdue" : value.status,
        checkedAt: new Date(checked).toISOString(),
        nextRunAt: new Date(checked + interval * 3600000).toISOString(),
        latestSnapshotAt: Number.isFinite(Date.parse(value.latestSnapshotAt)) ? value.latestSnapshotAt : null,
        durationMs: Number(value.durationMs) || 0,
      };
    }
  } catch { /* Scheduled backups are optional. */ }
  return { status: "unknown", checkedAt: null, latestSnapshotAt: null };
}
