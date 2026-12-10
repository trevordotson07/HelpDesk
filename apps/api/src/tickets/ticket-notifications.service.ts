import { Injectable, Logger, Optional } from "@nestjs/common";
import { DatabaseService } from "../database/database.service.js";
import type { AuthUser } from "../auth/auth.types.js";
import type { TicketCommentView, TicketDetail, TicketView, WorkspaceRole } from "./ticket.types.js";
import { MailerService } from "./mailer.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { DEFAULT_EMAIL_TEMPLATES, renderEmailSubject, renderEmailTemplate } from "../settings/email-templates.js";
import { TeamsWebhookService, type TeamsNoticeEvent, type TeamsTicketNotice } from "./teams-webhook.service.js";
import { NotificationOutboxService } from "./notification-outbox.service.js";

interface TicketEmailContext {
  ticket_number: string;
  title: string;
  team_name: string;
  requester_name: string;
  requester_email: string;
}

type SlaTarget = "response" | "resolution";
type SlaAlert = "at_risk" | "breached";

@Injectable()
export class TicketNotificationsService {
  private readonly logger = new Logger(TicketNotificationsService.name);

  constructor(
    private readonly database: DatabaseService,
    private readonly mailer: MailerService,
    private readonly settings: OrganizationSettingsService,
    private readonly teams?: TeamsWebhookService,
    @Optional() private readonly outbox?: NotificationOutboxService,
  ) {}

  async ticketCreated(ticket: TicketView, requesterEmail: string): Promise<void> {
    await this.database.afterCommit(async () => {
      await this.sendTeams("new_ticket", this.teamsNotice(ticket));
      await this.sendTicketCreated(ticket, requesterEmail);
    });
  }

  private async sendTicketCreated(ticket: TicketView, requesterEmail: string): Promise<void> {
    if (!this.mailer.isConfigured) return;

    try {
      const settings = await this.settings.get();
      if (!settings.notificationRules.newTickets) return;
      const agents = await this.database.query<{ email: string }>(`
        SELECT DISTINCT user_record.email
        FROM users user_record
        JOIN team_memberships membership ON membership.user_id = user_record.id
        WHERE membership.team_id = $1
          AND user_record.is_active = true
          AND user_record.email <> $2
          AND EXISTS (
            SELECT 1 FROM user_roles user_role
            JOIN roles role_record ON role_record.id = user_role.role_id
            WHERE user_role.user_id = user_record.id
              AND role_record.permissions @> '["tickets.view_team"]'::jsonb
          )
        ORDER BY user_record.email
      `, [ticket.teamId, requesterEmail]);

      const templates = settings.emailTemplates ?? DEFAULT_EMAIL_TEMPLATES;
      const values = {
        ticket_number: ticket.ticketNumber,
        ticket_title: ticket.title,
        ticket_description: ticket.description,
        team_name: ticket.teamName,
        priority: ticket.priorityName,
        requester_name: ticket.requesterName,
        app_url: settings.appBaseUrl,
        reply_author: "",
        reply_body: "",
        close_period: "",
      };
      const subject = renderEmailSubject(templates.newTicketSubject, values);
      const details = renderEmailTemplate(templates.newTicketBody, values);
      await this.deliver([requesterEmail, ...agents.rows.map((row) => row.email)], subject, details);
    } catch (error) {
      this.logger.warn(`Could not prepare the new-ticket notification: ${errorMessage(error)}`);
    }
  }

  async publicReplyAdded(
    ticketId: string,
    author: AuthUser,
    workspace: WorkspaceRole,
    comment: TicketCommentView,
  ): Promise<void> {
    await this.database.afterCommit(() => this.sendPublicReplyAdded(ticketId, author, workspace, comment));
  }

  private async sendPublicReplyAdded(
    ticketId: string,
    author: AuthUser,
    workspace: WorkspaceRole,
    comment: TicketCommentView,
  ): Promise<void> {
    if (comment.isInternal || !this.mailer.isConfigured) return;

    try {
      const settings = await this.settings.get();
      if (!settings.notificationRules.publicReplies) return;
      const context = await this.context(ticketId);
      if (!context) return;

      const recipients = await this.database.query<{ email: string }>(`
        SELECT DISTINCT user_record.email
        FROM tickets ticket
        JOIN users user_record ON user_record.is_active = true
        WHERE ticket.id = $1
          AND user_record.id <> $2
          AND (
            (
              $3::text = 'requester'
              AND EXISTS (
                SELECT 1 FROM user_roles recipient_role
                JOIN roles recipient_type ON recipient_type.id = recipient_role.role_id
                WHERE recipient_role.user_id = user_record.id
                  AND recipient_type.permissions @> '["tickets.view_team"]'::jsonb
              )
              AND (
                EXISTS (SELECT 1 FROM team_memberships membership WHERE membership.user_id = user_record.id AND membership.team_id = ticket.routed_team_id)
                OR ticket.primary_assignee_id = user_record.id
                OR EXISTS (SELECT 1 FROM ticket_co_assignees co_assignee WHERE co_assignee.ticket_id = ticket.id AND co_assignee.user_id = user_record.id)
              )
            )
            OR (
              $3::text <> 'requester'
              AND (
                user_record.id = ticket.requester_id
                OR EXISTS (SELECT 1 FROM ticket_followers follower WHERE follower.ticket_id = ticket.id AND follower.user_id = user_record.id)
              )
            )
          )
        ORDER BY user_record.email
      `, [ticketId, author.id, workspace]);

      const templates = settings.emailTemplates ?? DEFAULT_EMAIL_TEMPLATES;
      const values = {
        ticket_number: context.ticket_number,
        ticket_title: context.title,
        ticket_description: "",
        team_name: context.team_name,
        priority: "",
        requester_name: context.requester_name,
        app_url: settings.appBaseUrl,
        reply_author: author.displayName,
        reply_body: comment.body,
        close_period: "",
      };
      const subject = renderEmailSubject(templates.publicReplySubject, values);
      const text = renderEmailTemplate(templates.publicReplyBody, values);
      await this.deliver(recipients.rows.map((row) => row.email), subject, text);
    } catch (error) {
      this.logger.warn(`Could not prepare the public-reply notification: ${errorMessage(error)}`);
    }
  }

  async ticketResolved(ticket: TicketDetail): Promise<void> {
    await this.sendTeams("ticket_resolved", this.teamsNotice(ticket));
    if (!this.mailer.isConfigured) return;

    try {
      const settings = await this.settings.get();
      if (!settings.notificationRules.resolved) return;
      const context = await this.context(ticket.id);
      if (!context) return;
      const templates = settings.emailTemplates ?? DEFAULT_EMAIL_TEMPLATES;
      const values = {
        ticket_number: context.ticket_number,
        ticket_title: context.title,
        ticket_description: "",
        team_name: context.team_name,
        priority: "",
        requester_name: context.requester_name,
        app_url: settings.appBaseUrl,
        reply_author: "",
        reply_body: "",
        close_period: `${settings.autoClose.resolvedHours} hours`,
      };
      const subject = renderEmailSubject(templates.resolvedSubject, values);
      const text = renderEmailTemplate(templates.resolvedBody, values);
      await this.deliver([context.requester_email], subject, text);
    } catch (error) {
      this.logger.warn(`Could not prepare the resolved-ticket notification: ${errorMessage(error)}`);
    }
  }

  async ticketClosed(ticketId: string): Promise<void> {
    await this.sendTeamsForTicket("ticket_closed", ticketId);
    if (!this.mailer.isConfigured) return;

    try {
      const settings = await this.settings.get();
      if (!settings.notificationRules.closed) return;
      const context = await this.context(ticketId);
      if (!context) return;
      const templates = settings.emailTemplates ?? DEFAULT_EMAIL_TEMPLATES;
      const values = {
        ticket_number: context.ticket_number,
        ticket_title: context.title,
        ticket_description: "",
        team_name: context.team_name,
        priority: "",
        requester_name: context.requester_name,
        app_url: settings.appBaseUrl,
        reply_author: "",
        reply_body: "",
        close_period: "",
        feedback_invitation: settings.satisfaction.enabled
          ? `Rate your experience with this request: ${settings.appBaseUrl}/?ticket=${encodeURIComponent(ticketId)}`
          : "",
      };
      const subject = renderEmailSubject(templates.closedSubject, values);
      const text = renderEmailTemplate(templates.closedBody, values);
      await this.deliver([context.requester_email], subject, text);
    } catch (error) {
      this.logger.warn(`Could not prepare the closed-ticket notification: ${errorMessage(error)}`);
    }
  }

  async ticketAssigned(ticketId: string): Promise<void> {
    await this.sendTeamsForTicket("ticket_assigned", ticketId);
  }

  async sendTeamsTest(): Promise<void> {
    if (!this.teams) throw new Error("Teams notifications are unavailable.");
    await this.teams.sendTest();
  }

  teamsStatus() {
    return this.teams?.getStatus() ?? { configured: false, events: {} };
  }

  private async sendTeams(event: TeamsNoticeEvent, ticket: TeamsTicketNotice): Promise<void> {
    try { if(this.outbox) await this.outbox.teamsNotice(event,ticket); else await this.teams?.send(event, ticket); }
    catch (error) { this.logger.warn(`Could not prepare Teams notification: ${errorMessage(error)}`); }
  }

  private async sendTeamsForTicket(event: TeamsNoticeEvent, ticketId: string): Promise<void> {
    try {
      const ticket = await this.database.query<{ ticket_number: string; title: string; status_name: string; priority_name: string; team_name: string }>(`
        SELECT ticket.ticket_number::text, ticket.title, status.name AS status_name,
          priority.name AS priority_name, team.name AS team_name
        FROM tickets ticket
        JOIN ticket_statuses status ON status.id=ticket.status_id
        JOIN ticket_priorities priority ON priority.id=ticket.priority_id
        JOIN teams team ON team.id=ticket.routed_team_id
        WHERE ticket.id=$1
      `, [ticketId]);
      const row = ticket.rows[0];
      if (row) await this.sendTeams(event, { ticketNumber: row.ticket_number, title: row.title, status: row.status_name, priority: row.priority_name, team: row.team_name, url: this.ticketUrl(ticketId) });
    } catch (error) { this.logger.warn(`Could not prepare Teams notification: ${errorMessage(error)}`); }
  }

  private teamsNotice(ticket: TicketView): TeamsTicketNotice {
    return {
      ticketNumber: ticket.ticketNumber,
      title: ticket.title,
      status: ticket.statusName,
      priority: ticket.priorityName,
      team: ticket.teamName,
      url: this.ticketUrl(ticket.id),
    };
  }

  private ticketUrl(ticketId: string): string | undefined {
    const base = process.env.APP_BASE_URL?.trim().replace(/\/$/, "");
    return base ? `${base}/?ticket=${encodeURIComponent(ticketId)}` : undefined;
  }

  async slaTargetAlert(ticketId: string, target: SlaTarget, alert: SlaAlert): Promise<boolean> {
    if (!this.mailer.isConfigured) return false;

    try {
      const settings = await this.settings.get();
      const enabled = alert === "at_risk" ? settings.sla.notifyAtRisk : settings.sla.notifyBreached;
      if (!settings.sla.enabled || !enabled) return false;

      const claim = await this.database.query<{ ticket_id: string }>(`
        INSERT INTO ticket_sla_alerts (ticket_id, target_type, alert_type)
        VALUES ($1, $2, $3)
        ON CONFLICT (ticket_id, target_type, alert_type) DO UPDATE
          SET claimed_at = now()
          WHERE ticket_sla_alerts.sent_at IS NULL
            AND ticket_sla_alerts.claimed_at < now() - interval '10 minutes'
        RETURNING ticket_id
      `, [ticketId, target, alert]);
      if (!claim.rows.length) return false;

      const context = await this.context(ticketId);
      if (!context) return false;
      const recipients = await this.database.query<{ email: string }>(`
        SELECT DISTINCT recipient.email
        FROM tickets ticket
        JOIN users recipient ON recipient.is_active = true AND recipient.id <> ticket.requester_id
        WHERE ticket.id = $1
          AND (
            EXISTS (
              SELECT 1 FROM user_roles admin_role
              JOIN roles admin_type ON admin_type.id = admin_role.role_id
              WHERE admin_role.user_id = recipient.id
                AND admin_type.permissions ? 'admin.settings'
            )
            OR (
              EXISTS (
                SELECT 1 FROM user_roles agent_role
                JOIN roles agent_type ON agent_type.id = agent_role.role_id
                WHERE agent_role.user_id = recipient.id
                  AND agent_type.permissions ? 'tickets.view_team'
              )
              AND (
                ticket.primary_assignee_id = recipient.id
                OR EXISTS (
                  SELECT 1 FROM ticket_co_assignees co_assignee
                  WHERE co_assignee.ticket_id = ticket.id AND co_assignee.user_id = recipient.id
                )
                OR (
                  ticket.primary_assignee_id IS NULL
                  AND EXISTS (
                    SELECT 1 FROM team_memberships membership
                    WHERE membership.team_id = ticket.routed_team_id AND membership.user_id = recipient.id
                  )
                )
              )
            )
          )
        ORDER BY recipient.email
      `, [ticketId]);

      const templates = settings.emailTemplates ?? DEFAULT_EMAIL_TEMPLATES;
      const values = {
        ticket_number: context.ticket_number,
        ticket_title: context.title,
        ticket_description: "",
        team_name: context.team_name,
        priority: "",
        requester_name: context.requester_name,
        app_url: settings.appBaseUrl,
        reply_author: "",
        reply_body: "",
        close_period: "",
        target_name: target === "response" ? "first response" : "resolution",
      };
      const subjectTemplate = alert === "at_risk" ? templates.slaAtRiskSubject : templates.slaBreachedSubject;
      const bodyTemplate = alert === "at_risk" ? templates.slaAtRiskBody : templates.slaBreachedBody;
      const sentCount = await this.deliver(
        recipients.rows.map((row) => row.email),
        renderEmailSubject(subjectTemplate, values),
        renderEmailTemplate(bodyTemplate, values),
      );
      if (!sentCount) return false;

      await this.database.query(`
        UPDATE ticket_sla_alerts
        SET sent_at = now()
        WHERE ticket_id = $1 AND target_type = $2 AND alert_type = $3 AND sent_at IS NULL
      `, [ticketId, target, alert]);
      return true;
    } catch (error) {
      this.logger.warn(`Could not prepare the service-target notification: ${errorMessage(error)}`);
      return false;
    }
  }

  private async context(ticketId: string): Promise<TicketEmailContext | null> {
    const result = await this.database.query<TicketEmailContext>(`
      SELECT ticket.ticket_number::text, ticket.title, team.name AS team_name,
        requester.display_name AS requester_name, requester.email AS requester_email
      FROM tickets ticket
      JOIN teams team ON team.id = ticket.routed_team_id
      JOIN users requester ON requester.id = ticket.requester_id
      WHERE ticket.id = $1
    `, [ticketId]);
    return result.rows[0] ?? null;
  }

  private async deliver(recipients: string[], subject: string, text: string): Promise<number> {
    const uniqueRecipients = [...new Set(recipients.map((recipient) => recipient.trim().toLowerCase()).filter(Boolean))];
    const optedOut = await this.database.query<{email:string}>('SELECT lower(email) AS email FROM users WHERE email_notifications=false AND lower(email)=ANY($1::text[])',[uniqueRecipients]);
    const excluded = new Set(optedOut.rows.map(row => row.email));
    let sentCount = 0;
    for (const to of uniqueRecipients.filter(email => !excluded.has(email))) {
      try {
        if(this.outbox)await this.outbox.email({to,subject,text},'ticket_email');
        else await this.mailer.send({ to, subject, text });
        sentCount += 1;
      } catch (error) {
        this.logger.warn(`Email delivery failed (recipient omitted): ${errorMessage(error)}`);
      }
    }
    return sentCount;
  }

}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "unknown error";
}
