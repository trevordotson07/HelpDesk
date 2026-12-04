import assert from "node:assert/strict";
import test from "node:test";
import { businessMinutesBetween, slaState, slaStateForTicket } from "../src/settings/sla-calendar.ts";
import { DEFAULT_BUSINESS_CALENDAR, DEFAULT_SLA_POLICY } from "../src/settings/settings.validation.ts";

test("business-hours calculations skip nights and weekends", () => {
  const minutes = businessMinutesBetween(
    new Date("2026-12-04T16:00:00.000Z"),
    new Date("2026-12-07T10:00:00.000Z"),
    DEFAULT_BUSINESS_CALENDAR,
  );
  assert.equal(minutes, 120);
});

test("business calendars honor one-off and annual full-day closures", () => {
  const calendar = {
    ...DEFAULT_BUSINESS_CALENDAR,
    closures: [
      { date: "2026-12-07", label: "Office closed", repeatsAnnually: false },
      { date: "2026-12-25", label: "Holiday", repeatsAnnually: true },
    ],
  };
  assert.equal(businessMinutesBetween(new Date("2026-12-07T09:00:00Z"), new Date("2026-12-07T17:00:00Z"), calendar), 0);
  assert.equal(businessMinutesBetween(new Date("2027-12-25T09:00:00Z"), new Date("2027-12-25T17:00:00Z"), calendar), 0);
});

test("business-hour calculations subtract only the work time inside waiting periods", () => {
  const minutes = businessMinutesBetween(
    new Date("2026-12-07T09:00:00Z"),
    new Date("2026-12-07T17:00:00Z"),
    DEFAULT_BUSINESS_CALENDAR,
    [{ startedAt: new Date("2026-12-07T10:00:00Z"), endedAt: new Date("2026-12-07T12:00:00Z") }],
  );
  assert.equal(minutes, 360);
});

test("local schedules follow daylight-saving time", () => {
  const calendar = { ...DEFAULT_BUSINESS_CALENDAR, timeZone: "America/New_York" };
  const minutes = businessMinutesBetween(
    new Date("2026-03-09T12:00:00Z"),
    new Date("2026-03-09T22:00:00Z"),
    calendar,
  );
  assert.equal(minutes, 480);
});

test("continuous coverage counts all hours but still honors waiting pauses", () => {
  const calendar = { ...DEFAULT_BUSINESS_CALENDAR, mode: "continuous" as const };
  const minutes = businessMinutesBetween(
    new Date("2026-12-07T09:00:00Z"),
    new Date("2026-12-07T12:00:00Z"),
    calendar,
    [{ startedAt: new Date("2026-12-07T10:00:00Z"), endedAt: new Date("2026-12-07T11:00:00Z") }],
  );
  assert.equal(minutes, 120);
});

test("SLA status changes to at-risk and breached at the configured working-time limits", () => {
  const now = new Date("2026-12-07T12:45:00Z");
  assert.equal(slaState(new Date("2026-12-07T09:00:00Z"), now, 240, 60, DEFAULT_BUSINESS_CALENDAR), "at_risk");
  assert.equal(slaState(new Date("2026-12-07T09:00:00Z"), new Date("2026-12-07T13:00:00Z"), 240, 60, DEFAULT_BUSINESS_CALENDAR), "breached");
  assert.deepEqual(slaStateForTicket(new Date("2026-12-07T09:00:00Z"), new Date("2026-12-07T10:00:00Z"), now, { ...DEFAULT_SLA_POLICY, enabled: true }, DEFAULT_BUSINESS_CALENDAR), {
    response: null,
    resolution: "on_track",
  });
});
