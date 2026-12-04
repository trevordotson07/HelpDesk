import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { QueryResult } from "pg";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { slaStateForTicket } from "../settings/sla-calendar.js";
import { TicketNotificationsService } from "./ticket-notifications.service.js";

type SlaTarget = "response" | "resolution";
type SlaAlert = "at_risk" | "breached";
type WaitingPeriodRow = { startedAt: string; endedAt: string | null };
type ActiveTicketRow = {
  id: string;
  created_at: Date;
  first_response_at: Date | null;
  waiting_periods: WaitingPeriodRow[];
};

const batchLimit = 200;

@Injectable()
export class TicketSlaAlertsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketSlaAlertsService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: OrganizationSettingsService,
    private readonly notifications: TicketNotificationsService,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => void this.checkAlerts(), readSlaAlertCheckIntervalSeconds() * 1_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async checkAlerts(now = new Date()): Promise<number> {
    if (this.running) return 0;
    this.running = true;
    try {
      const { businessCalendar, sla } = await this.settings.get();
      if (!sla.enabled || (!sla.notifyAtRisk && !sla.notifyBreached)) return 0;

      let sentCount = 0;
      let cursor: { createdAt: Date; id: string } | null = null;
      while (true) {
        const candidates: QueryResult<ActiveTicketRow> = await this.database.query<ActiveTicketRow>(`
          SELECT ticket.id, ticket.created_at, ticket.first_response_at,
            COALESCE(
              jsonb_agg(jsonb_build_object('startedAt', waiting.started_at, 'endedAt', waiting.ended_at))
                FILTER (WHERE waiting.id IS NOT NULL),
              '[]'::jsonb
            ) AS waiting_periods
          FROM tickets ticket
          JOIN ticket_statuses status ON status.id = ticket.status_id
          LEFT JOIN ticket_wait_periods waiting ON waiting.ticket_id = ticket.id
          WHERE status.state_group NOT IN ('resolved', 'closed', 'cancelled')
            AND ($1::timestamptz IS NULL OR (ticket.created_at, ticket.id) > ($1::timestamptz, $2::uuid))
          GROUP BY ticket.id, ticket.created_at, ticket.first_response_at
          ORDER BY ticket.created_at, ticket.id
          LIMIT $3
        `, [cursor?.createdAt ?? null, cursor?.id ?? null, batchLimit]);
        if (!candidates.rows.length) break;

        for (const ticket of candidates.rows) {
          const waitingPeriods = ticket.waiting_periods.map((period) => ({
            startedAt: new Date(period.startedAt),
            endedAt: period.endedAt ? new Date(period.endedAt) : null,
          }));
          const targetStates = slaStateForTicket(
            ticket.created_at,
            ticket.first_response_at,
            now,
            sla,
            businessCalendar,
            waitingPeriods,
          );

          for (const target of ["response", "resolution"] as const) {
            const state = targetStates[target];
            const alert: SlaAlert | null = state === "at_risk" && sla.notifyAtRisk
              ? "at_risk"
              : state === "breached" && sla.notifyBreached
                ? "breached"
                : null;
            if (alert && await this.notifications.slaTargetAlert(ticket.id, target, alert)) sentCount += 1;
          }
        }
        const last: ActiveTicketRow = candidates.rows[candidates.rows.length - 1]!;
        cursor = { createdAt: last.created_at, id: last.id };
        if (candidates.rows.length < batchLimit) break;
      }
      return sentCount;
    } catch (error) {
      this.logger.warn(`Service-target notification pass failed: ${errorMessage(error)}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}

export function readSlaAlertCheckIntervalSeconds(environment: NodeJS.ProcessEnv = process.env): number {
  const value = Number(environment.SLA_ALERT_CHECK_INTERVAL_SECONDS ?? 60);
  if (!Number.isInteger(value) || value < 30 || value > 3_600) {
    throw new Error("SLA_ALERT_CHECK_INTERVAL_SECONDS must be an integer from 30 to 3600.");
  }
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
