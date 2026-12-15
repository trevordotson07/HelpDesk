import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import type { DatabaseService } from "../src/database/database.service.js";
import { DashboardService } from "../src/dashboard/dashboard.service.js";
import { DEFAULT_BUSINESS_CALENDAR, DEFAULT_SLA_POLICY } from "../src/settings/settings.validation.js";

const requester: AuthUser = {
  id: "requester-id",
  email: "requester@example.test",
  displayName: "Requester",
  roles: ["requester"],
  teamIds: [],
};

test("reports require a staff workspace and apply team scope to every aggregate", async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const database = { query: async (sql: string, values: unknown[]) => {
    calls.push({ sql, values });
    return { rows: sql.includes("average_hours") ? [{ total: 2, open: 1, resolved: 1, average_hours: 4 }] : [] };
  } } as unknown as DatabaseService;
  const service = new DashboardService(database);
  await assert.rejects(service.getReports(requester, "requester"), ForbiddenException);
  assert.equal(calls.length, 0);
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const report = await service.getReports(agent, "agent");
  assert.equal(report.summary?.average_hours, 4);
  assert.equal(calls.length, 5);
  const reportQueries = calls.filter((call) => call.sql.includes("WITH scoped AS") && call.sql.includes("filtered AS") && !call.sql.includes("sla-report"));
  assert.equal(reportQueries.length, 4);
  for (const call of reportQueries) {
    assert.match(call.sql, /routed_team_id = ANY\(\$2::uuid\[\]\)/);
    assert.deepEqual(call.values.slice(0, 6), [agent.id, agent.teamIds, "agent", null, null, null]);
    assert.equal(call.values[6], report.range.from);
    assert.equal(call.values[7], report.range.to);
    assert.equal(call.values[8], "UTC");
    assert.match(call.sql, /AT TIME ZONE \$9/);
  }
});

test("reports calculate filtered SLA results from the selected ticket creation range", async () => {
  const queries: { sql: string; values: unknown[] }[] = [];
  const database = { query: async (sql: string, values: unknown[] = []) => {
    queries.push({ sql, values });
    if (sql.includes("sla-report")) return { rows: [
      { created_at: new Date("2026-12-07T09:00:00Z"), first_response_at: new Date("2026-12-07T12:00:00Z"), resolved_at: new Date("2026-12-08T09:00:00Z"), waiting_periods: [] },
    ] };
    return { rows: [] };
  } } as unknown as DatabaseService;
  const settings = { get: async () => ({ businessCalendar: DEFAULT_BUSINESS_CALENDAR, sla: { ...DEFAULT_SLA_POLICY, enabled: true, responseMinutes: 240, resolutionMinutes: 2400 } }) } as never;
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const today = new Date().toISOString().slice(0, 10);
  const from = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  const report = await new DashboardService(database, settings).getReports(agent, "agent", { from, to: today, teamId: null, priority: null, statusKey: null });
  assert.deepEqual(report.slaCompliance, {
    responseMet: 1, responseBreached: 0, resolutionMet: 1, resolutionBreached: 0,
    daily: [{ date: "2026-12-07", responseMet: 1, responseBreached: 0, resolutionMet: 1, resolutionBreached: 0 }], truncated: false,
  });
  const query = queries.find((call) => call.sql.includes("sla-report"));
  assert.ok(query);
  assert.deepEqual(query.values, [agent.id, agent.teamIds, "agent", null, null, null, from, today, "UTC"]);
  assert.match(query.sql, /routed_team_id = ANY\(\$2::uuid\[\]\)/);
  assert.match(query.sql, /AT TIME ZONE \$9/);
});

test("reports reject a future end date", async () => {
  const database = { query: async () => ({ rows: [] }) } as unknown as DatabaseService;
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
  await assert.rejects(new DashboardService(database).getReports(agent, "agent", {
    from: future, to: future, teamId: null, priority: null, statusKey: null,
  }), /end date cannot be in the future/i);
});

test("default report end date follows the organization calendar timezone", async () => {
  const database = { query: async () => ({ rows: [] }) } as unknown as DatabaseService;
  const timeZone = "America/Los_Angeles";
  const settings = { get: async () => ({
    businessCalendar: { ...DEFAULT_BUSINESS_CALENDAR, timeZone },
    sla: { ...DEFAULT_SLA_POLICY, enabled: false },
  }) } as never;
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const expectedToday = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  const report = await new DashboardService(database, settings).getReports(agent, "agent");
  assert.equal(report.range.to, expectedToday);
});

test("reports use the viewer timezone for selected calendar dates", async () => {
  const calls: { sql: string; values: unknown[] }[] = [];
  const database = { query: async (sql: string, values: unknown[] = []) => {
    calls.push({ sql, values });
    return { rows: [] };
  } } as unknown as DatabaseService;
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const timeZone = "America/New_York";
  const today = new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
  await new DashboardService(database).getReports(agent, "agent", {
    from: today, to: today, teamId: null, priority: null, statusKey: null, timeZone,
  });
  const reportQueries = calls.filter((call) => call.sql.includes("WITH scoped AS") && call.sql.includes("filtered AS") && !call.sql.includes("sla-report"));
  assert.equal(reportQueries.length, 4);
  assert.ok(reportQueries.every((call) => call.values[8] === timeZone && call.sql.includes("AT TIME ZONE $9")));
});

test("dashboard overview uses the requested role scope and hides private requester activity", async () => {
  const queries: { sql: string; values: unknown[] }[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("following_count")) {
        return { rows: [{ open_count: 2, waiting_count: 1, unassigned_count: 0, high_priority_count: 1, resolved_today_count: 0, resolved_month_count: 3, following_count: 2 }] };
      }
      if (sql.includes("generate_series")) return { rows: [{ date: "2026-12-03", created: 1, resolved: 0 }] };
      if (sql.includes("SELECT priority.key")) return { rows: [{ key: "normal", name: "Normal", color: "#5796bf", count: 2 }] };
      if (sql.includes("activity.event_key")) return { rows: [{ id: "1", ticket_number: "42", title: "Equipment request", actor_name: "Agent", event_key: "reply_added", created_at: new Date("2026-12-03T12:00:00Z") }] };
      return { rows: [{ id: "team-id", name: "IT Support", open_tickets: 2, unassigned_tickets: 1, active_agents: 1 }] };
    },
  } as unknown as DatabaseService;

  const result = await new DashboardService(database).getOverview(requester, "requester");
  const scopedQueries = queries.filter(({ sql }) => sql.includes("WITH scoped AS"));
  const activityQuery = queries.find(({ sql }) => sql.includes("activity.event_key"));

  assert.equal(scopedQueries.length, 4);
  assert.ok(scopedQueries.every(({ sql }) => sql.includes("t.requester_id = $1") && sql.includes("ticket_followers")));
  assert.deepEqual(scopedQueries[0]?.values, [requester.id, [], "requester", "UTC"]);
  assert.match(activityQuery?.sql ?? "", /activity\.visible_to_requester = true/);
  assert.equal(activityQuery?.values[3], false);
  assert.equal(result.summary.open, 2);
  assert.equal(result.activity[0]?.ticketNumber, "42");
  assert.equal(result.teams[0]?.activeAgents, 1);
});

test("overview only exposes private activity with internal-note permission in a staff workspace", async () => {
  const calls: {sql:string;values:unknown[]}[] = [];
  const database = { query: async (sql:string, values:unknown[] = []) => { calls.push({sql,values}); return {rows:[]}; } } as unknown as DatabaseService;
  const service = new DashboardService(database);
  const limited = {...requester, roles:['agent'], permissions:['tickets.view_team'], teamIds:['team-id']};
  await service.getOverview(limited,'agent');
  assert.equal(calls.find(call => call.sql.includes('activity.event_key'))?.values[3],false);
  calls.length=0;
  await service.getOverview({...limited, permissions:['tickets.view_team','tickets.internal_note']},'agent');
  assert.equal(calls.find(call => call.sql.includes('activity.event_key'))?.values[3],true);
});

test("agent dashboard includes team, primary assignment, and co-assignment access", async () => {
  const teamUser: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const queries: { sql: string; values: unknown[] }[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("following_count")) return { rows: [{}] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;

  await new DashboardService(database).getOverview(teamUser, "agent");
  const scopedSql = queries.find(({ sql }) => sql.includes("WITH scoped AS"))?.sql ?? "";
  assert.match(scopedSql, /routed_team_id = ANY\(\$2::uuid\[\]\)/);
  assert.match(scopedSql, /primary_assignee_id = \$1/);
  assert.match(scopedSql, /ticket_co_assignees/);
  const teamQuery = queries.find(({ sql }) => sql.includes("selected_teams"));
  assert.deepEqual(teamQuery?.values, ["agent", ["team-id"]]);
});

test("dashboard refuses a workspace the signed-in user does not have", async () => {
  let queryCount = 0;
  const database = { query: async () => { queryCount += 1; return { rows: [] }; } } as unknown as DatabaseService;

  await assert.rejects(new DashboardService(database).getOverview(requester, "admin"), ForbiddenException);
  assert.equal(queryCount, 0);
});

test("agent dashboard reports scoped response targets at risk or breached", async () => {
  const candidateQuery = { sql: "", values: [] as unknown[] };
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("waiting_periods")) {
        candidateQuery.sql = sql;
        candidateQuery.values = values;
        return { rows: [
          { id: "risk-id", ticket_number: "41", title: "Due soon", team_name: "IT Support", created_at: new Date("2026-12-07T09:00:00Z"), first_response_at: null, waiting_periods: [{ startedAt: "2026-12-07T10:00:00.000Z", endedAt: "2026-12-07T11:00:00.000Z" }] },
          { id: "breach-id", ticket_number: "42", title: "Overdue", team_name: "IT Support", created_at: new Date("2026-12-07T09:00:00Z"), first_response_at: null, waiting_periods: [] },
        ] };
      }
      if (sql.includes("following_count")) return { rows: [{}] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const organizationSettings = {
    get: async () => ({
      businessCalendar: DEFAULT_BUSINESS_CALENDAR,
      sla: { ...DEFAULT_SLA_POLICY, enabled: true, responseMinutes: 240, warningMinutes: 60 },
    }),
  } as never;
  const agent: AuthUser = { ...requester, roles: ["agent"], teamIds: ["team-id"] };
  const result = await new DashboardService(database, organizationSettings).getOverview(agent, "agent", new Date("2026-12-07T13:30:00Z"));

  assert.deepEqual(result.sla, {
    enabled: true,
    responseAtRisk: 1,
    responseBreached: 1,
    resolutionAtRisk: 0,
    resolutionBreached: 0,
    overdueTicketIds: ["breach-id"],
    attentionTickets: [
      { ticketId: "breach-id", ticketNumber: "42", title: "Overdue", teamName: "IT Support", response: "breached", resolution: null },
      { ticketId: "risk-id", ticketNumber: "41", title: "Due soon", teamName: "IT Support", response: "at_risk", resolution: null },
    ],
  });
  assert.match(candidateQuery.sql, /routed_team_id = ANY\(\$2::uuid\[\]\)/);
  assert.deepEqual(candidateQuery.values, [agent.id, agent.teamIds, "agent", null, null, null]);
});

test("requester dashboards never load staff-only target information", async () => {
  let candidateQueryCount = 0;
  const database = {
    query: async (sql: string) => {
      if (sql.includes("waiting_periods")) candidateQueryCount += 1;
      if (sql.includes("following_count")) return { rows: [{}] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const settings = { get: async () => { throw new Error("requester dashboard should not read SLA policy"); } } as never;
  const result = await new DashboardService(database, settings).getOverview(requester, "requester");
  assert.equal(result.sla, null);
  assert.equal(candidateQueryCount, 0);
});
