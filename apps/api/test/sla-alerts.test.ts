import assert from "node:assert/strict";
import test from "node:test";
import type { DatabaseService } from "../src/database/database.service.ts";
import { DEFAULT_BUSINESS_CALENDAR, DEFAULT_SLA_POLICY } from "../src/settings/settings.validation.ts";
import { readSlaAlertCheckIntervalSeconds, TicketSlaAlertsService } from "../src/tickets/ticket-sla-alerts.service.ts";
import type { TicketNotificationsService } from "../src/tickets/ticket-notifications.service.ts";

const now = new Date("2026-12-07T13:15:00.000Z");

test("SLA alert worker identifies approaching and missed response and resolution targets", async () => {
  const candidates = [
    { id: "risk", created_at: new Date("2026-12-07T09:30:00.000Z"), first_response_at: null, waiting_periods: [] },
    { id: "response-breached", created_at: new Date("2026-12-07T09:00:00.000Z"), first_response_at: null, waiting_periods: [] },
    { id: "resolution-breached", created_at: new Date("2026-11-30T09:00:00.000Z"), first_response_at: new Date("2026-11-30T10:00:00.000Z"), waiting_periods: [] },
  ];
  const database = { query: async () => ({ rows: candidates }) } as unknown as DatabaseService;
  const settings = {
    get: async () => ({
      businessCalendar: DEFAULT_BUSINESS_CALENDAR,
      sla: { ...DEFAULT_SLA_POLICY, enabled: true, notifyAtRisk: true, notifyBreached: true, resolutionMinutes: 600 },
    }),
  } as never;
  const alerts: Array<{ ticketId: string; target: string; alert: string }> = [];
  const notifications = {
    slaTargetAlert: async (ticketId: string, target: string, alert: string) => {
      alerts.push({ ticketId, target, alert });
      return true;
    },
  } as never as TicketNotificationsService;
  const service = new TicketSlaAlertsService(database, settings, notifications);

  assert.equal(await service.checkAlerts(now), 3);
  assert.deepEqual(alerts, [
    { ticketId: "risk", target: "response", alert: "at_risk" },
    { ticketId: "response-breached", target: "response", alert: "breached" },
    { ticketId: "resolution-breached", target: "resolution", alert: "breached" },
  ]);
});

test("SLA alert worker avoids querying tickets when policy or alert switches are off", async () => {
  let ticketQueries = 0;
  const database = { query: async () => { ticketQueries += 1; return { rows: [] }; } } as unknown as DatabaseService;
  const settings = { get: async () => ({ businessCalendar: DEFAULT_BUSINESS_CALENDAR, sla: DEFAULT_SLA_POLICY }) } as never;
  const service = new TicketSlaAlertsService(database, settings, {} as TicketNotificationsService);

  assert.equal(await service.checkAlerts(now), 0);
  assert.equal(ticketQueries, 0);
});

test("SLA alert worker pages through active tickets without starving newer records", async () => {
  const page = Array.from({ length: 200 }, (_, index) => ({
    id: `ticket-${index.toString().padStart(3, "0")}`,
    created_at: new Date("2026-12-07T09:00:00.000Z"),
    first_response_at: new Date("2026-12-07T09:15:00.000Z"),
    waiting_periods: [],
  }));
  const finalTicket = { id: "ticket-final", created_at: new Date("2026-12-07T09:00:00.000Z"), first_response_at: new Date("2026-12-07T09:15:00.000Z"), waiting_periods: [] };
  const queries: unknown[][] = [];
  const database = {
    query: async (_sql: string, values: unknown[] = []) => {
      queries.push(values);
      return { rows: queries.length === 1 ? page : queries.length === 2 ? [finalTicket] : [] };
    },
  } as unknown as DatabaseService;
  const settings = {
    get: async () => ({ businessCalendar: DEFAULT_BUSINESS_CALENDAR, sla: { ...DEFAULT_SLA_POLICY, enabled: true, notifyBreached: true } }),
  } as never;
  const service = new TicketSlaAlertsService(database, settings, {} as TicketNotificationsService);

  assert.equal(await service.checkAlerts(now), 0);
  assert.equal(queries.length, 2);
  assert.equal(queries[0]?.[0], null);
  assert.equal(queries[1]?.[0] instanceof Date, true);
  assert.equal(queries[1]?.[1], "ticket-199");
  assert.equal(queries[1]?.[2], 200);
});

test("SLA alert polling interval is bounded", () => {
  assert.equal(readSlaAlertCheckIntervalSeconds({}), 60);
  assert.equal(readSlaAlertCheckIntervalSeconds({ SLA_ALERT_CHECK_INTERVAL_SECONDS: "120" }), 120);
  assert.throws(() => readSlaAlertCheckIntervalSeconds({ SLA_ALERT_CHECK_INTERVAL_SECONDS: "10" }));
  assert.throws(() => readSlaAlertCheckIntervalSeconds({ SLA_ALERT_CHECK_INTERVAL_SECONDS: "3601" }));
});
