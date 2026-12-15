import { BadRequestException, ForbiddenException, Injectable, Optional } from "@nestjs/common";
import type { AuthUser } from "../auth/auth.types.js";
import { canUseWorkspace, hasPermission } from "../auth/permissions.js";
import { DatabaseService } from "../database/database.service.js";
import { OrganizationSettingsService } from "../settings/organization-settings.service.js";
import { businessMinutesBetween, slaStateForTicket } from "../settings/sla-calendar.js";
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
type SlaReportTicketRow = {
  created_at: Date;
  first_response_at: Date | null;
  resolved_at: Date | null;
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
  SELECT t.id, t.ticket_number, t.title, t.requester_id, requester.display_name AS requester_name,
    t.routed_team_id, t.primary_assignee_id, assignee.display_name AS assignee_name,
    t.created_at, t.resolved_at, t.first_response_at,
    team.name AS team_name, status.state_group, status.key AS status_key,
    priority.key AS priority_key, priority.name AS priority_name
  FROM tickets t
  JOIN users requester ON requester.id = t.requester_id
  JOIN ticket_statuses status ON status.id = t.status_id
  JOIN ticket_priorities priority ON priority.id = t.priority_id
  JOIN teams team ON team.id = t.routed_team_id
  LEFT JOIN users assignee ON assignee.id = t.primary_assignee_id
  WHERE t.merged_into_ticket_id IS NULL
    AND (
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
    )
`;

const FILTERED_REPORT_TICKETS = `
  SELECT * FROM scoped
  WHERE ($4::uuid IS NULL OR routed_team_id = $4)
    AND ($5::text IS NULL OR priority_key = $5)
    AND ($6::text IS NULL OR status_key = $6)
`;

export interface ReportFilters {
  from: string;
  to: string;
  teamId: string | null;
  priority: string | null;
  statusKey: string | null;
  timeZone?: string | null;
}

@Injectable()
export class DashboardService {
  constructor(
    private readonly database: DatabaseService,
    @Optional() private readonly organizationSettings?: OrganizationSettingsService,
  ) {}

  async getReports(user: AuthUser, workspace: WorkspaceRole, requestedFilters?: ReportFilters, includeDetails=true) {
    if (workspace === "requester" || !canUseWorkspace(user, workspace)) {
      throw new ForbiddenException("Reports are available to staff in their workspace.");
    }
    const settings = this.organizationSettings ? await this.organizationSettings.get() : null;
    const timeZone = requestedFilters?.timeZone || settings?.businessCalendar.timeZone || "UTC";
    const today = calendarDateInZone(new Date(), timeZone);
    const defaultFrom = calendarDateInZone(new Date(Date.now() - 29 * 86400000), timeZone);
    const filters = {
      from: requestedFilters?.from || defaultFrom,
      to: requestedFilters?.to || today,
      teamId: requestedFilters?.teamId ?? null,
      priority: requestedFilters?.priority ?? null,
      statusKey: requestedFilters?.statusKey ?? null,
    };
    if (!isCalendarDate(filters.from) || !isCalendarDate(filters.to) || filters.from > filters.to) {
      throw new BadRequestException("Choose a valid report date range.");
    }
    if ((Date.parse(`${filters.to}T00:00:00Z`) - Date.parse(`${filters.from}T00:00:00Z`)) / 86400000 > 365) {
      throw new BadRequestException("Report date ranges can include up to 366 days.");
    }
    if (filters.to > today) throw new BadRequestException("The report end date cannot be in the future.");
    const scopeValues = [user.id, user.teamIds, workspace, filters.teamId, filters.priority, filters.statusKey];
    const values = [...scopeValues, filters.from, filters.to, timeZone];
    const reportCte = `WITH scoped AS (${SCOPED_TICKETS}), filtered AS (${FILTERED_REPORT_TICKETS})`;
    const [summary, teams, volume, tickets, teamOptions, sla, slaCompliance] = await Promise.all([
      this.database.query<{ total: number; open: number; resolved: number; average_hours: number | null }>(`
        ${reportCte}
        SELECT count(*) FILTER (WHERE (created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date)::int AS total,
          count(*) FILTER (WHERE (created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date AND state_group NOT IN ('resolved','closed','cancelled'))::int AS open,
          count(*) FILTER (WHERE (resolved_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date)::int AS resolved,
          round((avg(extract(epoch FROM (resolved_at - created_at))) FILTER (WHERE resolved_at IS NOT NULL AND (resolved_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date) / 3600)::numeric, 1)::float AS average_hours
        FROM filtered
      `, values),
      this.database.query<{ name: string; total: number; open: number; unassigned: number }>(`
        ${reportCte}
        SELECT team_name AS name, count(*)::int AS total,
          count(*) FILTER (WHERE state_group NOT IN ('resolved','closed','cancelled'))::int AS open,
          count(*) FILTER (WHERE state_group NOT IN ('resolved','closed','cancelled') AND primary_assignee_id IS NULL)::int AS unassigned
        FROM filtered WHERE (created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date GROUP BY routed_team_id, team_name ORDER BY team_name
      `, values),
      this.database.query<VolumeRow>(`
        ${reportCte}, days AS (
          SELECT generate_series($7::date, $8::date, interval '1 day')::date AS day
        )
        SELECT days.day::text AS date,
          count(scoped.id) FILTER (WHERE (scoped.created_at AT TIME ZONE $9)::date = days.day)::int AS created,
          count(scoped.id) FILTER (WHERE (scoped.resolved_at AT TIME ZONE $9)::date = days.day)::int AS resolved
        FROM days LEFT JOIN filtered scoped ON (scoped.created_at AT TIME ZONE $9)::date = days.day OR (scoped.resolved_at AT TIME ZONE $9)::date = days.day
        GROUP BY days.day ORDER BY days.day
      `, values),
      includeDetails ? this.database.query<{ ticketNumber: string; title: string; requester: string; team: string; assignee: string | null; priority: string; status: string; createdAt: Date; resolvedAt: Date | null }>(`
        ${reportCte}
        SELECT ticket_number::text AS "ticketNumber", title, requester_name AS requester,
          team_name AS team, assignee_name AS assignee, priority_name AS priority,
          status_key AS status, created_at AS "createdAt", resolved_at AS "resolvedAt"
        FROM filtered WHERE (created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date
        ORDER BY created_at DESC, ticket_number DESC LIMIT 5001
      `, values) : Promise.resolve({rows:[] as Array<{ticketNumber:string;title:string;requester:string;team:string;assignee:string|null;priority:string;status:string;createdAt:Date;resolvedAt:Date|null}>}),
      this.database.query<{id:string;name:string}>(`WITH scoped AS (${SCOPED_TICKETS}) SELECT DISTINCT routed_team_id AS id,team_name AS name FROM scoped ORDER BY team_name`, [user.id,user.teamIds,workspace]),
      this.getSlaOverview(workspace, scopeValues, new Date()),
      this.getSlaCompliance(workspace, scopeValues, filters.from, filters.to, timeZone, settings),
    ]);
    return {
      summary: summary.rows[0], teams: teams.rows, volume: volume.rows,
      tickets: tickets.rows.slice(0, 5000).map((row) => ({ ...row, createdAt: row.createdAt.toISOString(), resolvedAt: row.resolvedAt?.toISOString() ?? null })),
      ticketExportTruncated: tickets.rows.length > 5000,
      teamOptions: teamOptions.rows,
      range: { from: filters.from, to: filters.to },
      sla,
      slaCompliance,
    };
  }

  private async getSlaCompliance(workspace: WorkspaceRole, scopeValues: unknown[], from: string, to: string, timeZone: string, settings: Awaited<ReturnType<OrganizationSettingsService["get"]>> | null) {
    if (workspace === "requester" || !settings) return null;
    const { businessCalendar, sla } = settings;
    if (!sla.enabled) return null;
    const rows = await this.database.query<SlaReportTicketRow>(`
      /* sla-report */
      WITH scoped AS (${SCOPED_TICKETS}), filtered AS (${FILTERED_REPORT_TICKETS})
      SELECT filtered.created_at,filtered.first_response_at,filtered.resolved_at,
        COALESCE(jsonb_agg(jsonb_build_object('startedAt',waiting.started_at,'endedAt',waiting.ended_at)) FILTER (WHERE waiting.id IS NOT NULL),'[]'::jsonb) AS waiting_periods
      FROM filtered LEFT JOIN ticket_wait_periods waiting ON waiting.ticket_id=filtered.id
      WHERE (filtered.created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date
      GROUP BY filtered.id,filtered.created_at,filtered.first_response_at,filtered.resolved_at
      ORDER BY filtered.created_at,filtered.id LIMIT 5001
    `, [...scopeValues,from,to,timeZone]);
    const daily = new Map<string,{date:string;responseMet:number;responseBreached:number;resolutionMet:number;resolutionBreached:number}>();
    const totals={responseMet:0,responseBreached:0,resolutionMet:0,resolutionBreached:0};
    for(const ticket of rows.rows.slice(0,5000)){
      const createdAt=new Date(ticket.created_at);
      const date=calendarDateInZone(createdAt,timeZone);
      const day=daily.get(date)??{date,responseMet:0,responseBreached:0,resolutionMet:0,resolutionBreached:0};
      const pauses=sla.pauseWhileWaiting?ticket.waiting_periods.map(period=>({startedAt:new Date(period.startedAt),endedAt:period.endedAt?new Date(period.endedAt):null})):[];
      if(ticket.first_response_at){
        const met=businessMinutesBetween(createdAt,new Date(ticket.first_response_at),businessCalendar,pauses)<=sla.responseMinutes;
        const key=met?"responseMet":"responseBreached";totals[key]++;day[key]++;
      }
      if(ticket.resolved_at){
        const met=businessMinutesBetween(createdAt,new Date(ticket.resolved_at),businessCalendar,pauses)<=sla.resolutionMinutes;
        const key=met?"resolutionMet":"resolutionBreached";totals[key]++;day[key]++;
      }
      daily.set(date,day);
    }
    return { ...totals, daily:[...daily.values()], truncated:rows.rows.length>5000 };
  }

  async exportReport(user:AuthUser,workspace:WorkspaceRole,requested:ReportFilters){
    const report=await this.getReports(user,workspace,requested,false);
    const timeZone=requested.timeZone||(await this.organizationSettings?.get())?.businessCalendar.timeZone||"UTC";
    const values=[user.id,user.teamIds,workspace,requested.teamId,requested.priority,requested.statusKey,report.range.from,report.range.to,timeZone];
    const db=this.database;
    const cell=(value:unknown)=>{
      const text=String(value??'');
      const safe=/^[\s]*[=+@\-\t\r]/.test(text)?"'"+text:text;
      return '"'+safe.replaceAll('"','""')+'"';
    };
    const line=(items:unknown[])=>items.map(cell).join(',')+'\r\n';
    async function* rows(){
      yield '\ufeff'+line(['From',report.range.from,'Through',report.range.to]);
      yield line(['Metric','Value']);
      yield line(['Tickets created in period',report.summary.total]);
      yield line(['Open tickets created in period',report.summary.open]);
      yield line(['Tickets resolved in period',report.summary.resolved]);
      yield line(['Average resolution hours',report.summary.average_hours]);
      yield line([]);
      yield line(['Team workload for tickets created in period']);
      yield line(['Team','Total','Open','Unassigned']);
      for(const team of report.teams)yield line([team.name,team.total,team.open,team.unassigned]);
      yield line([]);
      yield line(['Daily volume']);
      yield line(['Date','Created','Resolved']);
      for(const day of report.volume)yield line([day.date,day.created,day.resolved]);
      if(report.slaCompliance){
        yield line([]);
        yield line(['Service targets for tickets created in period','Count']);
        yield line(['Responses met',report.slaCompliance.responseMet]);
        yield line(['Responses missed',report.slaCompliance.responseBreached]);
        yield line(['Resolutions met',report.slaCompliance.resolutionMet]);
        yield line(['Resolutions missed',report.slaCompliance.resolutionBreached]);
      }

      yield line([]);
      yield line(['Ticket','Title','Requester','Team','Assignee','Priority','Status','Created','Resolved']);
      let lastDate:Date|null=null,lastNumber:string|null=null;
      for(;;){
        const batch: {rows:Array<{ticket_number:string;title:string;requester_name:string;team_name:string;assignee_name:string|null;priority_name:string;status_key:string;created_at:Date;resolved_at:Date|null}>} = await db.query<{ticket_number:string;title:string;requester_name:string;team_name:string;assignee_name:string|null;priority_name:string;status_key:string;created_at:Date;resolved_at:Date|null}>(`
          WITH scoped AS (${SCOPED_TICKETS}), filtered AS (${FILTERED_REPORT_TICKETS})
          SELECT ticket_number::text,title,requester_name,team_name,assignee_name,priority_name,status_key,created_at,resolved_at
          FROM filtered WHERE (created_at AT TIME ZONE $9)::date BETWEEN $7::date AND $8::date
            AND ($10::timestamptz IS NULL OR (created_at,ticket_number)<($10::timestamptz,$11::bigint))
          ORDER BY created_at DESC,ticket_number DESC LIMIT 500
        `,[...values,lastDate,lastNumber]);
        for(const r of batch.rows)yield line([r.ticket_number,r.title,r.requester_name,r.team_name,r.assignee_name,r.priority_name,r.status_key,r.created_at.toISOString(),r.resolved_at?.toISOString()]);
        if(batch.rows.length<500)break;
        const last=batch.rows[batch.rows.length-1]!;lastDate=last.created_at;lastNumber=last.ticket_number;
      }
    }
    return rows();
  }

  async getOverview(user: AuthUser, workspace: WorkspaceRole, now = new Date()) {
    if (!canUseWorkspace(user, workspace)) {
      throw new ForbiddenException("This workspace is not available to your account.");
    }

    const values = [user.id, user.teamIds, workspace];
    const timeZone = workspace === "requester" ? "UTC" : (await this.organizationSettings?.get())?.businessCalendar.timeZone || "UTC";
    const [summaryResult, volumeResult, priorityResult, activityResult, teamsResult] = await Promise.all([
      this.database.query<SummaryRow>(`
        WITH scoped AS (${SCOPED_TICKETS})
        SELECT
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled'))::int AS open_count,
          count(*) FILTER (WHERE state_group = 'waiting')::int AS waiting_count,
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled') AND primary_assignee_id IS NULL)::int AS unassigned_count,
          count(*) FILTER (WHERE state_group NOT IN ('resolved', 'closed', 'cancelled') AND priority_key IN ('high', 'urgent'))::int AS high_priority_count,
          count(*) FILTER (WHERE (resolved_at AT TIME ZONE $4)::date = (now() AT TIME ZONE $4)::date)::int AS resolved_today_count,
          count(*) FILTER (WHERE date_trunc('month', resolved_at AT TIME ZONE $4) = date_trunc('month', now() AT TIME ZONE $4))::int AS resolved_month_count,
          (SELECT count(*)::int FROM ticket_followers WHERE user_id = $1) AS following_count
        FROM scoped
      `, [...values, timeZone]),
      this.database.query<VolumeRow>(`
        WITH scoped AS (${SCOPED_TICKETS}),
        days AS (
          SELECT generate_series((now() AT TIME ZONE $4)::date - 29, (now() AT TIME ZONE $4)::date, interval '1 day')::date AS day
        )
        SELECT days.day::text AS date,
          count(scoped.id) FILTER (WHERE (scoped.created_at AT TIME ZONE $4)::date = days.day)::int AS created,
          count(scoped.id) FILTER (WHERE (scoped.resolved_at AT TIME ZONE $4)::date = days.day)::int AS resolved
        FROM days
        LEFT JOIN scoped ON (scoped.created_at AT TIME ZONE $4)::date = days.day OR (scoped.resolved_at AT TIME ZONE $4)::date = days.day
        GROUP BY days.day
        ORDER BY days.day
      `, [...values, timeZone]),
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
        WHERE (activity.visible_to_requester = true OR $4::boolean)
        ORDER BY activity.created_at DESC, activity.id DESC
        LIMIT 6
      `, [...values, workspace !== "requester" && hasPermission(user, "tickets.internal_note")]),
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
          WHERE t.merged_into_ticket_id IS NULL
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

    const slaOverview = await this.getSlaOverview(workspace, [...values, null, null, null], now);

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
    overdueTicketIds: string[];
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
        AND ($4::uuid IS NULL OR scoped.routed_team_id = $4)
        AND ($5::text IS NULL OR scoped.priority_key = $5)
        AND ($6::text IS NULL OR scoped.status_key = $6)
      GROUP BY scoped.id, scoped.ticket_number, scoped.title, scoped.team_name,
        scoped.created_at, scoped.first_response_at
      ORDER BY scoped.created_at, scoped.ticket_number
    `, scopeValues);

    const counts = { responseAtRisk: 0, responseBreached: 0, resolutionAtRisk: 0, resolutionBreached: 0 };
    const attentionTickets: SlaTicketOverview[] = [];
    const overdueTicketIds: string[] = [];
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
      if (response === "breached" || resolution === "breached") overdueTicketIds.push(ticket.id);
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
    return { enabled: true, ...counts, attentionTickets: attentionTickets.slice(0, 6), overdueTicketIds };
  }
}

function calendarDateInZone(value: Date, timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(value);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}-${part("day")}`;
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}
