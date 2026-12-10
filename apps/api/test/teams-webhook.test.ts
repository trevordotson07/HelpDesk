import assert from "node:assert/strict";
import test from "node:test";
import { ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { TeamsNotificationsController } from "../src/tickets/teams-notifications.controller.js";
import { TeamsWebhookService } from "../src/tickets/teams-webhook.service.js";

const admin: AuthUser = { id: "admin-id", email: "admin@example.test", displayName: "Admin", roles: ["admin"], teamIds: [] };

function saveEnv() {
  const keys = ["TEAMS_WORKFLOW_WEBHOOK_URL", "TEAMS_NOTIFY_NEW_TICKETS", "TEAMS_NOTIFY_ASSIGNMENTS", "TEAMS_NOTIFY_RESOLVED", "TEAMS_NOTIFY_CLOSED"];
  const before = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  return () => { for (const key of keys) { const value = before[key]; if (value === undefined) delete process.env[key]; else process.env[key] = value; } };
}

test("Teams status reports enabled events without exposing the webhook URL", () => {
  const restore = saveEnv();
  try {
    process.env.TEAMS_WORKFLOW_WEBHOOK_URL = "https://example.test/workflow?secret=secret-value";
    process.env.TEAMS_NOTIFY_NEW_TICKETS = "true";
    const status = new TeamsWebhookService().getStatus();
    assert.deepEqual(status, { configured: true, events: { new_ticket: true, ticket_assigned: false, ticket_resolved: false, ticket_closed: false } });
    assert.equal(JSON.stringify(status).includes("secret-value"), false);
  } finally { restore(); }
});

test("Teams notifications use the Workflows JSON shape and do not follow redirects", async () => {
  const restore = saveEnv();
  const originalFetch = globalThis.fetch;
  let sentUrl = "";
  let sentBody: Record<string, unknown> = {};
  let redirect: RequestRedirect | undefined;
  try {
    process.env.TEAMS_WORKFLOW_WEBHOOK_URL = "https://example.test/trigger";
    process.env.TEAMS_NOTIFY_NEW_TICKETS = "true";
    globalThis.fetch = async (input, init) => {
      sentUrl = String(input); sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>; redirect = init?.redirect;
      return new Response(null, { status: 202 });
    };
    await new TeamsWebhookService().send("new_ticket", { ticketNumber: "42", title: "New laptop", status: "New", priority: "Normal", team: "IT Support", url: "https://helpdesk.example.test/?ticket=1" });
    assert.equal(sentUrl, "https://example.test/trigger");
    assert.equal(redirect, "manual");
    assert.match(String(sentBody.text), /HD-42/);
    assert.equal(sentBody.event, "new_ticket");
  } finally { globalThis.fetch = originalFetch; restore(); }
});

test("Teams webhook rejects insecure URLs and the admin test reports a failed delivery", async () => {
  const restore = saveEnv();
  const originalFetch = globalThis.fetch;
  try {
    process.env.TEAMS_WORKFLOW_WEBHOOK_URL = "http://example.test/trigger";
    assert.equal(new TeamsWebhookService().getStatus().configured, false);
    await assert.rejects(new TeamsWebhookService().sendTest(), /TEAMS_WORKFLOW_WEBHOOK_URL/);

    process.env.TEAMS_WORKFLOW_WEBHOOK_URL = "https://example.test/trigger";
    globalThis.fetch = async () => new Response(null, { status: 410 });
    await assert.rejects(new TeamsWebhookService().sendTest(), /did not accept/);
  } finally { globalThis.fetch = originalFetch; restore(); }
});

test("Teams configuration and test message require organization settings permission", async () => {
  const service = { teamsStatus: () => ({ configured: true, events: {} }), sendTeamsTest: async () => undefined };
  const controller = new TeamsNotificationsController(service as never);
  assert.deepEqual(controller.status(admin), { configured: true, events: {} });
  await controller.test(admin);
  const requester = { ...admin, roles: ["requester"] };
  assert.throws(() => controller.status(requester), ForbiddenException);
  await assert.rejects(controller.test(requester), ForbiddenException);
});
