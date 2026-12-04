import { ForbiddenException, Injectable, Optional } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { canUseWorkspace } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { slaStateForTicket } from "../settings/sla-calendar.js";
import type { WorkspaceRole } from "../tickets/ticket.types.js";

type SummaryRow = {
  open_count: number;
  waiting_count: number;
  unassigned_count: number;
  high_priority_count: number;
  resolved_today_count: number;
  resolved_month_count: number;
  following_count: number;
};

type VolumeRow = { date: string; created: number; resolved: number };
type PriorityRow = { key: string; name: string; color: string; count: number };
type ActivityRow = {
  id: string;
  ticket_number: string;
  title: string;
  actor_name: string;
  event_key: string;
  created_at: Date;
};
type TeamRow = { id: string; name: string; open_tickets: number; unassigned_tickets: number; active_agents: number };
type WaitingPeriodRow = { startedAt: string; endedAt: string | null };
type SlaTicketRow = {
  id: string;
  ticket_number: string;
  title: string;
  team_name: string;
  created_at: Date;
  first_response_at: Date | null;
  waiting_periods: WaitingPeriodRow[];
};
type SlaTicketOverview = {
  ticketId: string;
  ticketNumber: string;
  title: string;
  teamName: string;
  response: "at_risk" | "breached" | null;
  resolution: "at_risk" | "breached" | null;
};

const SCOPED_TICKETS = `
  SELECT t.id, t.ticket_number, t.title, t.requester_id, t.routed_team_id,
    t.primary_assignee_id, t.created_at, t.resolved_at, t.first_response_at,
    team.name AS team_name, status.state_group,
    priority.key AS priority_key
  FROM tickets t
  JOIN ticket_statuses status ON status.id = t.status_id
  JOIN ticket_priorities priority ON priority.id = t.priority_id
  JOIN teams team ON team.id = t.routed_team_id
  WHERE
    $3::text = 'admin'
    OR (
      $3::text = 'agent'
      AND (
        t.routed_team_id = ANY($2::uuid[])
        OR t.primary_assignee_id = $1
        OR EXISTS (SELECT 1 FROM ticket_co_assignees ca WHERE ca.ticket_id = t.id AND ca.user_id = $1)
      )
    )
    OR (
      $3::text = 'requester'
      AND (
        t.requester_id = $1
        OR EXISTS (SELECT 1 FROM ticket_followers tf WHERE tf.ticket_id = t.id AND tf.user_id = $1)
      )
    )
`;

@Injectable()
export class DashboardService {
  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly organizationSettings?: OrganizationSettingsService,
  ) {}

  async getOverview(user: AuthUser, workspace: WorkspaceRole, now = new Date()) {
    if (!canUseWorkspace(user, workspace)) {
      throw new ForbiddenException("This workspace is not available to your account.");
    }

    const values = [user.id, user.teamIds, workspace];
    const [summaryResult, volumeResult, priorityResult, activityResult, teamsResult] = await Promise.all([
      this.database.query<SummaryRow>(`
        WITH scoped AS (${SCOPED_TICKETS})
        SELECT
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled'))::int AS open_count,
          count(*) FILTER (WHERE state_group = 'waiting')::int AS waiting_count,
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled') AND primary_assignee_id IS NULL)::int AS unassigned_count,
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled') AND priority_key IN ('high', 'urgent'))::int AS high_priority_count,
          count(*) FILTER (WHERE resolved_at >= date_trunc('day', now()))::int AS resolved_today_count,
          count(*) FILTER (WHERE resolved_at >= date_trunc('month', now()))::int AS resolved_month_count,
          (SELECT count(*)::int FROM ticket_followers WHERE user_id = $1) AS following_count
        FROM scoped
      `, values),
      this.database.query<VolumeRow>(`
        WITH scoped AS (${SCOPED_TICKETS}),
        days AS (
          SELECT generate_series(current_date - 29, current_date, interval '1 day')::date AS day
        )
        SELECT days.day::text AS date,
          count(scoped.id) FILTER (WHERE scoped.created_at::date = days.day)::int AS created,
          count(scoped.id) FILTER (WHERE scoped.resolved_at::date = days.day)::int AS resolved
        FROM days
        LEFT JOIN scoped ON scoped.created_at::date = days.day OR scoped.resolved_at::date = days.day
        GROUP BY days.day
        ORDER BY days.day
      `, values),
      this.database.query<PriorityRow>(`
        WITH scoped AS (${SCOPED_TICKETS})
        SELECT priority.key, priority.name, priority.color, count(scoped.id)::int AS count
        FROM ticket_priorities priority
        LEFT JOIN scoped ON scoped.priority_key = priority.key
          AND scoped.state_group NOT IN ('resolved', 'closed', 'cancelled')
        WHERE priority.is_active = true
        GROUP BY priority.key, priority.name, priority.color, priority.sort_order
        ORDER BY priority.sort_order, priority.name
      `, values),
      this.database.query<ActivityRow>(`
        WITH scoped AS (${SCOPED_TICKETS})
        SELECT activity.id::text, scoped.ticket_number::text, scoped.title,
          COALESCE(actor.display_name, 'System') AS actor_name,
          activity.event_key, activity.created_at
        FROM ticket_activity activity
        JOIN scoped ON scoped.id = activity.ticket_id
        LEFT JOIN users actor ON actor.id = activity.actor_id
        WHERE ($3::text <> 'requester' OR activity.visible_to_requester = true)
        ORDER BY activity.created_at DESC, activity.id DESC
        LIMIT 6
      `, values),
      this.database.query<TeamRow>(`
        WITH selected_teams AS (
          SELECT id, name FROM teams
          WHERE $1::text = 'admin' OR ($1::text = 'agent' AND id = ANY($2::uuid[]))
        ),
        team_load AS (
          SELECT t.routed_team_id,
            count(*) FILTER (WHERE status.state_group NOT IN ('resolved', 'closed', 'cancelled'))::int AS open_tickets,
            count(*) FILTER (WHERE status.state_group NOT IN ('resolved', 'closed', 'cancelled') AND t.primary_assignee_id IS NULL)::int AS unassigned_tickets
          FROM tickets t
          JOIN ticket_statuses status ON status.id = t.status_id
          GROUP BY t.routed_team_id
        ),
        team_agents AS (
          SELECT membership.team_id, count(DISTINCT member.id)::int AS active_agents
          FROM team_memberships membership
          JOIN users member ON member.id = membership.user_id AND member.is_active = true
          WHERE EXISTS (
            SELECT 1 FROM user_roles user_role
            JOIN roles role ON role.id = user_role.role_id
            WHERE user_role.user_id = member.id
              AND role.permissions @> '["tickets.view_team"]'::jsonb
          )
          GROUP BY membership.team_id
        )
        SELECT selected_teams.id, selected_teams.name,
          COALESCE(team_load.open_tickets, 0)::int AS open_tickets,
          COALESCE(team_load.unassigned_tickets, 0)::int AS unassigned_tickets,
          COALESCE(team_agents.active_agents, 0)::int AS active_agents
        FROM selected_teams
        LEFT JOIN team_load ON team_load.routed_team_id = selected_teams.id
        LEFT JOIN team_agents ON team_agents.team_id = selected_teams.id
        ORDER BY selected_teams.name
        LIMIT 5
      `, [workspace, user.teamIds]),
    ]);

    const slaOverview = await this.getSlaOverview(workspace, values, now);

    const summary = summaryResult.rows[0];
    return {
      summary: {
        open: summary?.open_count ?? 0,
        waiting: summary?.waiting_count ?? 0,
        unassigned: summary?.unassigned_count ?? 0,
        highPriority: summary?.high_priority_count ?? 0,
        resolvedToday: summary?.resolved_today_count ?? 0,
        resolvedThisMonth: summary?.resolved_month_count ?? 0,
        following: summary?.following_count ?? 0,
      },
      volume: volumeResult.rows,
      priorities: priorityResult.rows,
      activity: activityResult.rows.map((row) => ({
        id: row.id,
        ticketNumber: row.ticket_number,
        title: row.title,
        actorName: row.actor_name,
        eventKey: row.event_key,
        createdAt: row.created_at,
      })),
      teams: teamsResult.rows.map((row) => ({
        id: row.id,
        name: row.name,
        openTickets: row.open_tickets,
        unassignedTickets: row.unassigned_tickets,
        activeAgents: row.active_agents,
      })),
      sla: slaOverview,
    };
  }

  private async getSlaOverview(workspace: WorkspaceRole, scopeValues: unknown[], now: Date): Promise<{
    enabled: true;
    responseAtRisk: number;
    responseBreached: number;
    resolutionAtRisk: number;
    resolutionBreached: number;
    attentionTickets: SlaTicketOverview[];
  } | null> {
    if (workspace === "requester" || !this.organizationSettings) return null;
    const { businessCalendar, sla } = await this.organizationSettings.get();
    if (!sla.enabled) return null;

    const candidates = await this.database.query<SlaTicketRow>(`
      WITH scoped AS (${SCOPED_TICKETS})
      SELECT scoped.id, scoped.ticket_number::text, scoped.title, scoped.team_name,
        scoped.created_at, scoped.first_response_at,
        COALESCE(
          jsonb_agg(jsonb_build_object('startedAt', waiting.started_at, 'endedAt', waiting.ended_at))
            FILTER (WHERE waiting.id IS NOT NULL),
          '[]'::jsonb
        ) AS waiting_periods
      FROM scoped
      LEFT JOIN ticket_wait_periods waiting ON waiting.ticket_id = scoped.id
      WHERE scoped.state_group NOT IN ('resolved', 'closed', 'cancelled')
      GROUP BY scoped.id, scoped.ticket_number, scoped.title, scoped.team_name,
        scoped.created_at, scoped.first_response_at
      ORDER BY scoped.created_at, scoped.ticket_number
    `, scopeValues);

    const counts = { responseAtRisk: 0, responseBreached: 0, resolutionAtRisk: 0, resolutionBreached: 0 };
    const attentionTickets: SlaTicketOverview[] = [];
    for (const ticket of candidates.rows) {
      const waitingPeriods = ticket.waiting_periods.map((period) => ({
        startedAt: new Date(period.startedAt),
        endedAt: period.endedAt ? new Date(period.endedAt) : null,
      }));
      const state = slaStateForTicket(ticket.created_at, ticket.first_response_at, now, sla, businessCalendar, waitingPeriods);
      const response = state.response === "on_track" ? null : state.response;
      const resolution = state.resolution === "on_track" ? null : state.resolution;
      if (response === "at_risk") counts.responseAtRisk += 1;
      if (response === "breached") counts.responseBreached += 1;
      if (resolution === "at_risk") counts.resolutionAtRisk += 1;
      if (resolution === "breached") counts.resolutionBreached += 1;
      if (response || resolution) {
        attentionTickets.push({
          ticketId: ticket.id,
          ticketNumber: ticket.ticket_number,
          title: ticket.title,
          teamName: ticket.team_name,
          response,
          resolution,
        });
      }
    }

    attentionTickets.sort((left, right) => {
      const severity = (ticket: SlaTicketOverview) => ticket.response === "breached" || ticket.resolution === "breached" ? 2 : 1;
      return severity(right) - severity(left) || left.ticketNumber.localeCompare(right.ticketNumber, undefined, { numeric: true });
    });
    return { enabled: true, ...counts, attentionTickets: attentionTickets.slice(0, 6) };
  }
}
