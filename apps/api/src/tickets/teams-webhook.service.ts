import { Injectable, Logger } from "@nestjs/common";

export type TeamsNoticeEvent = "new_ticket" | "ticket_assigned" | "ticket_resolved" | "ticket_closed";
export type TeamsTicketNotice = { ticketNumber: string; title: string; status: string; priority: string; team: string; url?: string };

const eventVariables: Record<TeamsNoticeEvent, string> = {
  new_ticket: "TEAMS_NOTIFY_NEW_TICKETS",
  ticket_assigned: "TEAMS_NOTIFY_ASSIGNMENTS",
  ticket_resolved: "TEAMS_NOTIFY_RESOLVED",
  ticket_closed: "TEAMS_NOTIFY_CLOSED",
};

@Injectable()
export class TeamsWebhookService {
  private readonly logger = new Logger(TeamsWebhookService.name);

  getStatus() {
    const configured = Boolean(this.webhookUrl());
    return {
      configured,
      events: Object.fromEntries(Object.entries(eventVariables).map(([event, variable]) => [event, configured && process.env[variable] === "true"])),
    };
  }

  async sendTest(): Promise<void> {
    const status = this.getStatus();
    if (!status.configured) throw new Error("Add TEAMS_WORKFLOW_WEBHOOK_URL to the server environment first.");
    if (!await this.post({ text: "HelpDesk test notification: this workflow can receive ticket alerts." })) throw new Error("The Teams workflow did not accept the test message. Check its run history and webhook configuration.");
  }

  async send(event: TeamsNoticeEvent, ticket: TeamsTicketNotice): Promise<void> {
    const status = this.getStatus();
    if (!status.events[event]) return;
    const eventLabels: Record<TeamsNoticeEvent, string> = {
      new_ticket: "New ticket",
      ticket_assigned: "Ticket assignment updated",
      ticket_resolved: "Ticket resolved",
      ticket_closed: "Ticket closed",
    };
    const text = `HelpDesk · ${eventLabels[event]} · HD-${ticket.ticketNumber}\n${ticket.title}\n${ticket.priority} priority · ${ticket.team} · ${ticket.status}${ticket.url ? `\n${ticket.url}` : ""}`;
    if (!await this.post({ text, event, ticket })) throw new Error("The Teams workflow did not accept the notification.");
  }

  private webhookUrl(): URL | null {
    const configured = process.env.TEAMS_WORKFLOW_WEBHOOK_URL?.trim();
    if (!configured) return null;
    try {
      const url = new URL(configured);
      if (url.protocol !== "https:" || url.username || url.password) return null;
      return url;
    } catch {
      return null;
    }
  }

  private async post(payload: Record<string, unknown>): Promise<boolean> {
    const url = this.webhookUrl();
    if (!url) {
      this.logger.warn("Teams notification was not delivered: the configured workflow URL is not a valid HTTPS URL.");
      return false;
    }
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
        redirect: "manual",
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) {
        this.logger.warn(`Teams notification was not delivered: workflow returned HTTP ${response.status}.`);
        return false;
      }
      return true;
    } catch {
      this.logger.warn("Teams notification was not delivered: the request failed or timed out.");
      return false;
    }
  }
}
