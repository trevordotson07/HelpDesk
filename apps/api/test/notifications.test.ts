import assert from "node:assert/strict";
import test from "node:test";
import type { AuthUser } from "../src/auth/auth.types.ts";
import type { DatabaseService } from "../src/database/database.service.ts";
import { MailerService, readSmtpConfiguration, type OutgoingEmail } from "../src/tickets/mailer.service.ts";
import { TicketAutoCloseService } from "../src/tickets/ticket-auto-close.service.ts";
import { TicketNotificationsService } from "../src/tickets/ticket-notifications.service.ts";
import type { TicketCommentView, TicketDetail, TicketView } from "../src/tickets/ticket.types.ts";
import { readAutoCloseEnvironmentPolicy } from "../src/settings/organization-settings.service.ts";
import type { OrganizationSettingsService } from "../src/settings/organization-settings.service.ts";
import { DEFAULT_EMAIL_TEMPLATES } from "../src/settings/email-templates.ts";
import { DEFAULT_BUSINESS_CALENDAR, DEFAULT_SLA_POLICY } from "../src/settings/settings.validation.ts";

const ticketId = "5e884898-da94-4e5e-ae99-3fdd2cbd5a12";

test("SMTP configuration supports common TLS ports and optional authentication", () => {
  assert.deepEqual(readSmtpConfiguration({ SMTP_HOST: " mail.example.test " }), {
    host: "mail.example.test",
    port: 587,
    secure: false,
    from: "HelpDesk <no-reply@localhost>",
  });
  assert.deepEqual(readSmtpConfiguration({ SMTP_HOST: "mail.example.test", SMTP_PORT: "465" }), {
    host: "mail.example.test",
    port: 465,
    secure: true,
    from: "HelpDesk <no-reply@localhost>",
  });
  assert.deepEqual(readSmtpConfiguration({}), null);
  assert.throws(() => readSmtpConfiguration({ SMTP_HOST: "mail.example.test", SMTP_PORT: "70000" }));
  assert.throws(() => readSmtpConfiguration({ SMTP_HOST: "mail.example.test", SMTP_USERNAME: "helpdesk" }));
  assert.equal(readSmtpConfiguration({ SMTP_HOST: "mail.example.test", SMTP_REPLY_TO: " support@example.test " })?.replyTo,"support@example.test");
  assert.throws(() => readSmtpConfiguration({ SMTP_HOST: "mail.example.test", SMTP_REPLY_TO: "support@example.test\r\nBcc:other@example.test" }));
});

test("mailer includes the configured reply address in outgoing messages",async()=>{
  const mailer=new MailerService();
  let sent:unknown;
  Object.assign(mailer,{replyTo:'support@example.test',transport:{sendMail:async(message:unknown)=>{sent=message;}}});
  await mailer.send({to:'user@example.test',subject:'Update',text:'Details'});
  assert.equal((sent as {replyTo:string}).replyTo,'support@example.test');
});

test("ticket creation emails the requester and agents on the routed team individually", async () => {
  const sent: OutgoingEmail[] = [];
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const service = makeNotifications({
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("email_notifications=false")) return { rows: [] };
      queries.push({ sql, values });
      return { rows: [{ email: "agent@example.test" }, { email: "agent@example.test" }] };
    },
  }, sent);
  await withEnvironment({ APP_BASE_URL: "https://helpdesk.example.test/", EMAIL_NOTIFY_NEW_TICKETS: "true" }, async () => {
    await service.ticketCreated(makeTicket(), "requester@example.test");
  });

  assert.equal(queries.length, 1);
  assert.deepEqual(queries[0]?.values, ["team-id", "requester@example.test"]);
  assert.deepEqual(sent.map((email) => email.to), ["requester@example.test", "agent@example.test"]);
  assert.match(sent[0]?.text ?? "", /https:\/\/helpdesk\.example\.test/);
  assert.match(sent[1]?.subject ?? "", /New ticket HD-2841/);
});

test("new-ticket notifications render the organization subject and message templates", async () => {
  const sent: OutgoingEmail[] = [];
  const settings = defaultOrganizationSettings();
  settings.emailTemplates.newTicketSubject = "{{ticket_number}} · {{ticket_title}}";
  settings.emailTemplates.newTicketBody = "{{requester_name}} → {{team_name}} ({{priority}})\n{{ticket_description}}\n{{app_url}}";
  const service = makeNotifications({ query: async () => ({ rows: [] }) }, sent, settings);
  await service.ticketCreated(makeTicket(), "requester@example.test");
  assert.equal(sent[0]?.subject, "2841 · Replacement docking station");
  assert.match(sent[0]?.text ?? "", /Rae Requester → IT Support \(Normal\)/);
  assert.match(sent[0]?.text ?? "", /current station disconnects/);
  assert.match(sent[0]?.text ?? "", /http:\/\/localhost:5173/);
});

test("ticket event rules can suppress an email event", async () => {
  const sent: OutgoingEmail[] = [];
  let queryCount = 0;
  const rules = defaultOrganizationSettings();
  rules.notificationRules.newTickets = false;
  const service = makeNotifications({
    query: async () => { queryCount += 1; return { rows: [{ email: "agent@example.test" }] }; },
  }, sent, rules);
  await service.ticketCreated(makeTicket(), "requester@example.test");

  assert.equal(queryCount, 0);
  assert.deepEqual(sent, []);
});

test("public requester replies notify agents on the ticket team and internal notes send no email", async () => {
  const sent: OutgoingEmail[] = [];
  const queries: string[] = [];
  const service = makeNotifications({
    query: async (sql: string, values: unknown[] = []) => {
      queries.push(sql);
      if (sql.includes("SELECT DISTINCT user_record.email")) {
        assert.deepEqual(values, [ticketId, "requester-id", "requester"]);
        return { rows: [{ email: "agent@example.test" }] };
      }
      return { rows: [emailContext] };
    },
  }, sent);
  const requester: AuthUser = {
    id: "requester-id",
    email: "requester@example.test",
    displayName: "Rae Requester",
    roles: ["requester"],
    teamIds: [],
  };
  const comment: TicketCommentView = {
    id: "comment-id",
    authorId: requester.id,
    authorName: requester.displayName,
    body: "The serial number is on the bottom of the unit.",
    isInternal: false,
    createdAt: new Date("2026-12-03T12:00:00.000Z").toISOString(),
  };
  await service.publicReplyAdded(ticketId, requester, "requester", comment);
  assert.deepEqual(sent.map((email) => email.to), ["agent@example.test"]);
  assert.match(sent[0]?.text ?? "", /serial number/);

  const internalComment = { ...comment, isInternal: true, body: "private staff note" };
  const countBeforeInternalNote = sent.length;
  const queryCountBeforeInternalNote = queries.length;
  await service.publicReplyAdded(ticketId, requester, "requester", internalComment);
  assert.equal(sent.length, countBeforeInternalNote);
  assert.equal(queries.length, queryCountBeforeInternalNote);
});

test("resolved ticket email goes only to its requester and describes the resolve period", async () => {
  const sent: OutgoingEmail[] = [];
  const service = makeNotifications({
    query: async () => ({ rows: [emailContext] }),
  }, sent);
  await service.ticketResolved(makeTicketDetail());

  assert.deepEqual(sent.map((email) => email.to), ["requester@example.test"]);
  assert.match(sent[0]?.subject ?? "", /resolved/);
  assert.match(sent[0]?.text ?? "", /24 hours before it closes/);
});

test("closed ticket email goes to the requester after the ticket is closed", async () => {
  const sent: OutgoingEmail[] = [];
  const service = makeNotifications({
    query: async () => ({ rows: [emailContext] }),
  }, sent);
  await service.ticketClosed(ticketId);

  assert.deepEqual(sent.map((email) => email.to), ["requester@example.test"]);
  assert.match(sent[0]?.subject ?? "", /closed/);
  assert.match(sent[0]?.text ?? "", /submit a new request/);
});

test("closed ticket email includes the optional rating link only when feedback is enabled", async () => {
  const sent: OutgoingEmail[] = [];
  const settings = defaultOrganizationSettings();
  settings.satisfaction.enabled = true;
  const service = makeNotifications({ query: async () => ({ rows: [emailContext] }) }, sent, settings);
  await service.ticketClosed(ticketId);
  assert.match(sent[0]?.text ?? "", new RegExp(`\\?ticket=${ticketId}`));
  assert.match(sent[0]?.text ?? "", /Rate your experience with this request/);

  const disabledSent: OutgoingEmail[] = [];
  await makeNotifications({ query: async () => ({ rows: [emailContext] }) }, disabledSent).ticketClosed(ticketId);
  assert.doesNotMatch(disabledSent[0]?.text ?? "", /feedback link|\?ticket=/i);
});

test("SLA target emails use staff recipients, organization templates, and an idempotent claim", async () => {
  const sent: OutgoingEmail[] = [];
  const settings = defaultOrganizationSettings();
  settings.sla = { ...DEFAULT_SLA_POLICY, enabled: true, notifyAtRisk: true };
  settings.emailTemplates.slaAtRiskSubject = "{{target_name}} · HD-{{ticket_number}}";
  settings.emailTemplates.slaAtRiskBody = "{{ticket_title}} · {{team_name}} · {{requester_name}} · {{app_url}}";
  const queries: string[] = [];
  let claimAvailable = true;
  const database = {
    query: async (sql: string) => {
      queries.push(sql);
      if (sql.includes("INSERT INTO ticket_sla_alerts")) {
        return { rows: claimAvailable ? [{ ticket_id: ticketId }] : [] };
      }
      if (sql.includes("SELECT ticket.ticket_number::text")) return { rows: [emailContext] };
      if (sql.includes("SELECT DISTINCT recipient.email")) {
        assert.match(sql, /admin_type\.permissions \? 'admin\.settings'/);
        assert.match(sql, /agent_type\.permissions \? 'tickets\.view_team'/);
        assert.match(sql, /ticket\.primary_assignee_id = recipient\.id/);
        assert.match(sql, /ticket_co_assignees/);
        assert.match(sql, /team_memberships/);
        assert.match(sql, /recipient\.id <> ticket\.requester_id/);
        return { rows: [{ email: "admin@example.test" }, { email: "agent@example.test" }, { email: "agent@example.test" }] };
      }
      return { rows: [] };
    },
  };
  const service = makeNotifications(database, sent, settings);

  assert.equal(await service.slaTargetAlert(ticketId, "response", "at_risk"), true);
  assert.deepEqual(sent.map((email) => email.to), ["admin@example.test", "agent@example.test"]);
  assert.equal(sent[0]?.subject, "first response · HD-2841");
  assert.match(sent[0]?.text ?? "", /Replacement docking station · IT Support · Rae Requester · http:\/\/localhost:5173/);
  assert.equal(queries.some((sql) => sql.includes("SET sent_at = now()")), true);

  claimAvailable = false;
  const priorSendCount = sent.length;
  assert.equal(await service.slaTargetAlert(ticketId, "response", "at_risk"), false);
  assert.equal(sent.length, priorSendCount);
  assert.equal(queries.filter((sql) => sql.includes("SELECT DISTINCT recipient.email")).length, 1);
});

test("SLA target alerts stay off unless both targets and that alert type are enabled", async () => {
  const sent: OutgoingEmail[] = [];
  const settings = defaultOrganizationSettings();
  settings.sla = { ...DEFAULT_SLA_POLICY, enabled: true, notifyAtRisk: false };
  let queryCount = 0;
  const service = makeNotifications({ query: async () => { queryCount += 1; return { rows: [] }; } }, sent, settings);

  assert.equal(await service.slaTargetAlert(ticketId, "resolution", "at_risk"), false);
  assert.equal(queryCount, 0);
  assert.deepEqual(sent, []);
});

test("auto-close policy defaults to separate 24-hour timers and validates overrides", () => {
  assert.deepEqual(readAutoCloseEnvironmentPolicy({}), {
    resolvedHours: 24,
    cancelledHours: 24,
    checkIntervalSeconds: 60,
  });
  assert.deepEqual(readAutoCloseEnvironmentPolicy({
    RESOLVED_AUTO_CLOSE_HOURS: "48",
    CANCELLED_AUTO_CLOSE_HOURS: "12",
    AUTO_CLOSE_CHECK_INTERVAL_SECONDS: "30",
  }), {
    resolvedHours: 48,
    cancelledHours: 12,
    checkIntervalSeconds: 30,
  });
  assert.throws(() => readAutoCloseEnvironmentPolicy({ RESOLVED_AUTO_CLOSE_HOURS: "0" }));
});

test("auto-close updates expired resolved and cancelled tickets, audits both, then notifies", async () => {
  const statements: Array<{ sql: string; values: unknown[] }> = [];
  const candidates = [
    { id: "resolved-id", ticket_number: "2841", title: "Dock", previous_status: "resolved", requester_email: "one@example.test" },
    { id: "cancelled-id", ticket_number: "2842", title: "Mouse", previous_status: "cancelled", requester_email: "two@example.test" },
  ];
  let committed = false;
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("FROM ticket_statuses") && sql.includes("key = 'closed'")) return { rows: [{ id: "closed-status-id" }] };
      if (sql.includes("SELECT ticket.id")) return { rows: candidates };
      return { rows: [] };
    },
  };
  const database = {
    transaction: async <T>(operation: (transactionClient: typeof client) => Promise<T>) => {
      const result = await operation(client);
      committed = true;
      return result;
    },
  } as unknown as DatabaseService;
  const notified: string[] = [];
  const notifications = {
    ticketClosed: async (id: string) => {
      assert.equal(committed, true);
      notified.push(id);
    },
  } as unknown as TicketNotificationsService;
  const settings = { get: async () => ({ ...defaultOrganizationSettings(), autoClose: { resolvedHours: 48, cancelledHours: 12 } }) } as unknown as OrganizationSettingsService;
  const service = new TicketAutoCloseService(database, settings, notifications);

  assert.equal(await service.closeExpiredTickets(), 2);
  const expirationQuery = statements.find((statement) => statement.sql.includes("make_interval"));
  assert.deepEqual(expirationQuery?.values, [48, 12]);
  assert.equal(statements.filter((statement) => statement.sql.includes("UPDATE tickets")).length, 2);
  const auditWrites = statements.filter((statement) => statement.sql.includes("ticket_auto_closed"));
  assert.equal(auditWrites.length, 2);
  assert.deepEqual(JSON.parse(String(auditWrites[1]?.values[1])), { from: "cancelled", to: "closed" });
  assert.deepEqual(notified, ["resolved-id", "cancelled-id"]);
});

function makeNotifications(
  database: { query: (sql: string, values?: unknown[]) => Promise<{ rows: unknown[] }> },
  sent: OutgoingEmail[],
  organizationSettings?: ReturnType<typeof defaultOrganizationSettings>,
): TicketNotificationsService {
  const mailer = {
    isConfigured: true,
    send: async (email: OutgoingEmail) => { sent.push(email); },
  } as unknown as MailerService;
  const settings = { get: async () => organizationSettings ?? defaultOrganizationSettings() } as unknown as OrganizationSettingsService;
  return new TicketNotificationsService({ ...database, afterCommit: async (effect: () => Promise<void>) => effect() } as unknown as DatabaseService, mailer, settings);
}

function defaultOrganizationSettings() {
  return {
    appBaseUrl: (process.env.APP_BASE_URL?.trim() || "http://localhost:5173").replace(/\/+$/, ""),
    notificationRules: {
      newTickets: environmentBoolean("EMAIL_NOTIFY_NEW_TICKETS"),
      publicReplies: environmentBoolean("EMAIL_NOTIFY_PUBLIC_REPLIES"),
      resolved: environmentBoolean("EMAIL_NOTIFY_RESOLVED"),
      closed: environmentBoolean("EMAIL_NOTIFY_CLOSED"),
    },
    autoClose: { resolvedHours: 24, cancelledHours: 24 },
    businessCalendar: DEFAULT_BUSINESS_CALENDAR,
    sla: { ...DEFAULT_SLA_POLICY },
    satisfaction: { enabled: false },
    emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES },
  };
}

function environmentBoolean(key: string): boolean {
  const value = process.env[key]?.trim().toLowerCase();
  return !value || !["false", "0", "no", "off"].includes(value);
}

function makeTicket(): TicketView {
  return {
    id: ticketId,
    ticketNumber: "2841",
    title: "Replacement docking station",
    description: "The current station disconnects during meetings.",
    requesterId: "requester-id",
    requesterName: "Rae Requester",
    categoryKey: "equipment_request",
    categoryName: "Equipment request",
    priorityKey: "normal",
    priorityName: "Normal",
    statusKey: "new",
    statusName: "New",
    statusGroup: "new",
    teamKey: "it-support",
    teamId: "team-id",
    teamName: "IT Support",
    assigneeId: null,
    assigneeName: null,
    isPrimaryAssignee: false,
    isFollowing: false,
    isCoAssignee: false,
    customFields: {},
    createdAt: new Date("2026-12-03T12:00:00.000Z").toISOString(),
    updatedAt: new Date("2026-12-03T12:00:00.000Z").toISOString(),
  };
}

function makeTicketDetail(): TicketDetail {
  return {
    ...makeTicket(),
    statusKey: "resolved",
    statusName: "Resolved",
    statusGroup: "resolved",
    comments: [],
    attachments: [],
    activity: [],
    coAssignees: [],
    followers: [],
    viewerFollowerAccessLevel: null,
    satisfactionEnabled: false,
    feedbackSubmitted: false,
    satisfactionFeedback: null,
  };
}

const emailContext = {
  ticket_number: "2841",
  title: "Replacement docking station",
  team_name: "IT Support",
  requester_name: "Rae Requester",
  requester_email: "requester@example.test",
};

async function withEnvironment(values: Record<string, string>, operation: () => Promise<void>): Promise<void> {
  const previous = new Map<string, string | undefined>();
  for (const [key, value] of Object.entries(values)) {
    previous.set(key, process.env[key]);
    process.env[key] = value;
  }
  try {
    await operation();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}
