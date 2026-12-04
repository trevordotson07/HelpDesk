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
  assert.deepEqual(scopedQueries[0]?.values, [requester.id, [], "requester"]);
  assert.match(activityQuery?.sql ?? "", /activity\.visible_to_requester = true/);
  assert.equal(result.summary.open, 2);
  assert.equal(result.activity[0]?.ticketNumber, "42");
  assert.equal(result.teams[0]?.activeAgents, 1);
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
    attentionTickets: [
      { ticketId: "breach-id", ticketNumber: "42", title: "Overdue", teamName: "IT Support", response: "breached", resolution: null },
      { ticketId: "risk-id", ticketNumber: "41", title: "Due soon", teamName: "IT Support", response: "at_risk", resolution: null },
    ],
  });
  assert.match(candidateQuery.sql, /routed_team_id = ANY\(\$2::uuid\[\]\)/);
  assert.deepEqual(candidateQuery.values, [agent.id, agent.teamIds, "agent"]);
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
