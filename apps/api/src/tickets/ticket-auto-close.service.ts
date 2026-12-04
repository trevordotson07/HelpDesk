import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import { OrganizationSettingsService, readAutoCloseEnvironmentPolicy } from "../settings/organization-settings.service.js";
import { TicketNotificationsService } from "./ticket-notifications.service.js";

interface ExpiredTicket {
  id: string;
  ticket_number: string;
  title: string;
  previous_status: string;
  requester_email: string;
}

@Injectable()
export class TicketAutoCloseService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TicketAutoCloseService.name);
  private timer: NodeJS.Timeout | null = null;
  private running = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly settings: OrganizationSettingsService,
    private readonly notifications: TicketNotificationsService,
  ) {}

  onModuleInit(): void {
    const policy = readAutoCloseEnvironmentPolicy();
    this.timer = setInterval(() => {
      void this.closeExpiredTickets();
    }, policy.checkIntervalSeconds * 1_000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async closeExpiredTickets(): Promise<number> {
    if (this.running) return 0;
    this.running = true;

    try {
      const settings = await this.settings.get();
      const closedTickets = await this.database.transaction(async (client) => {
        const closedStatus = await client.query<{ id: string }>(`
          SELECT id
          FROM ticket_statuses
          WHERE key = 'closed' AND state_group = 'closed' AND is_active = true
          LIMIT 1
        `);
        const closedStatusId = closedStatus.rows[0]?.id;
        if (!closedStatusId) {
          this.logger.warn("The active Closed status is missing; auto-close was skipped.");
          return [];
        }

        const expired = await client.query<ExpiredTicket>(`
          SELECT ticket.id, ticket.ticket_number::text, ticket.title,
            status.state_group AS previous_status, requester.email AS requester_email
          FROM tickets ticket
          JOIN ticket_statuses status ON status.id = ticket.status_id
          JOIN users requester ON requester.id = ticket.requester_id
          WHERE (
            status.state_group = 'resolved'
            AND ticket.resolved_at <= now() - make_interval(hours => $1)
          ) OR (
            status.state_group = 'cancelled'
            AND ticket.cancelled_at <= now() - make_interval(hours => $2)
          )
          ORDER BY COALESCE(ticket.cancelled_at, ticket.resolved_at), ticket.id
          LIMIT 100
          FOR UPDATE OF ticket SKIP LOCKED
        `, [settings.autoClose.resolvedHours, settings.autoClose.cancelledHours]);

        for (const ticket of expired.rows) {
          await client.query(`
            UPDATE tickets
            SET status_id = $2, closed_at = now(), updated_at = now()
            WHERE id = $1
          `, [ticket.id, closedStatusId]);
          await client.query(`
            INSERT INTO ticket_activity (ticket_id, actor_id, event_key, details, visible_to_requester)
            VALUES ($1, NULL, 'ticket_auto_closed', $2::jsonb, true)
          `, [ticket.id, JSON.stringify({ from: ticket.previous_status, to: "closed" })]);
        }
        return expired.rows;
      });

      for (const ticket of closedTickets) {
        await this.notifications.ticketClosed(ticket.id);
      }
      return closedTickets.length;
    } catch (error) {
      this.logger.warn(`Ticket auto-close pass failed: ${errorMessage(error)}`);
      return 0;
    } finally {
      this.running = false;
    }
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
