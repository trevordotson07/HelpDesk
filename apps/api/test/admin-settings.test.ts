import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.ts";
import type { DatabaseService } from "../src/database/database.service.ts";
import { AdminSettingsController } from "../src/settings/admin-settings.controller.ts";
import { OrganizationSettingsService } from "../src/settings/organization-settings.service.ts";
import { DEFAULT_BUSINESS_CALENDAR, DEFAULT_SLA_POLICY, parseOrganizationSettings } from "../src/settings/settings.validation.ts";
import { DEFAULT_EMAIL_TEMPLATES } from "../src/settings/email-templates.ts";

const validSettings = {
  appBaseUrl: "https://helpdesk.example.test/",
  notificationRules: { newTickets: true, publicReplies: false, resolved: true, closed: true },
  autoClose: { resolvedHours: 48, cancelledHours: 12 },
  accountAccess: { signupMode: "invite_only" as const, allowedEmailDomains: [] as string[] },
};

test("organization settings validation normalizes the app address and bounds close periods", () => {
  assert.deepEqual(parseOrganizationSettings(validSettings), {
    ...validSettings,
    appBaseUrl: "https://helpdesk.example.test",
    retention: { ticketInfoDays: null, attachmentDays: null, auditLogDays: null },
    businessCalendar: DEFAULT_BUSINESS_CALENDAR,
    sla: DEFAULT_SLA_POLICY,
    satisfaction: { enabled: false },
    mfa: { requiredRoles: [] },
    emailTemplates: DEFAULT_EMAIL_TEMPLATES,
  });
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    appBaseUrl: "javascript:alert(1)",
  }));
  assert.deepEqual(parseOrganizationSettings({ ...validSettings, emailTemplates: DEFAULT_EMAIL_TEMPLATES }).emailTemplates, DEFAULT_EMAIL_TEMPLATES);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, newTicketSubject: "Ticket {{not_a_value}}" } }), /listed email template placeholders/i);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, closedSubject: "Ticket {{reply_body}}" } }), /listed email template placeholders/i);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, closedSubject: "Ticket {{ticket number}}" } }), /documented/i);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, closedSubject: "Ticket\nClosed" } }), /one non-empty line/i);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, closedBody: "" } }), /plain text|non-empty/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    appBaseUrl: "https://user:secret@helpdesk.example.test",
  }));
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    autoClose: { resolvedHours: 0, cancelledHours: 12 },
  }));
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    businessCalendar: { ...DEFAULT_BUSINESS_CALENDAR, timeZone: "Mars/Olympus" },
  }), /valid time zone/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    businessCalendar: {
      ...DEFAULT_BUSINESS_CALENDAR,
      weeklyHours: Object.fromEntries(Object.entries(DEFAULT_BUSINESS_CALENDAR.weeklyHours).map(([day, hours]) => [day, { ...hours, enabled: false }])),
    },
  }), /enable at least one day/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    sla: { ...DEFAULT_SLA_POLICY, responseMinutes: 14 },
  }), /between 15 minutes and 8760 hours/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    sla: { ...DEFAULT_SLA_POLICY, notifyBreached: "yes" },
  }), /email alert options must be on or off/i);
  assert.deepEqual(parseOrganizationSettings({ ...validSettings, satisfaction: { enabled: true } }).satisfaction, { enabled: true });
  assert.throws(() => parseOrganizationSettings({ ...validSettings, satisfaction: { enabled: "yes" } }), /must be on or off/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    emailTemplates: { ...DEFAULT_EMAIL_TEMPLATES, slaAtRiskSubject: "Alert {{not_a_value}}" },
  }), /listed email template placeholders/i);
  assert.equal(parseOrganizationSettings({ ...validSettings, emailTemplates: DEFAULT_EMAIL_TEMPLATES }).emailTemplates.slaAtRiskSubject, DEFAULT_EMAIL_TEMPLATES.slaAtRiskSubject);
  assert.deepEqual(parseOrganizationSettings({
    ...validSettings,
    retention: { ticketInfoDays: 365, attachmentDays: 90, auditLogDays: null },
  }).retention, { ticketInfoDays: 365, attachmentDays: 90, auditLogDays: null });
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    retention: { ticketInfoDays: 0, attachmentDays: null, auditLogDays: null },
  }), /between 1 and 36500 days/i);
});

test("account access defaults to invite-only and normalizes an exact email-domain allowlist", () => {
  assert.deepEqual(parseOrganizationSettings({ ...validSettings, accountAccess: undefined }).accountAccess, {
    signupMode: "invite_only",
    allowedEmailDomains: [],
  });
  assert.deepEqual(parseOrganizationSettings({
    ...validSettings,
    accountAccess: { signupMode: "email_domain_allowlist", allowedEmailDomains: [" @Example.org ", "helpdesk.example.com"] },
  }).accountAccess, {
    signupMode: "email_domain_allowlist",
    allowedEmailDomains: ["example.org", "helpdesk.example.com"],
  });
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    accountAccess: { signupMode: "email_domain_allowlist", allowedEmailDomains: [] },
  }), /at least one approved email domain/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    accountAccess: { signupMode: "email_domain_allowlist", allowedEmailDomains: ["example.org", "@EXAMPLE.ORG"] },
  }), /must be unique/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    accountAccess: { signupMode: "email_domain_allowlist", allowedEmailDomains: ["*.example.org"] },
  }), /domain only/i);
  assert.throws(() => parseOrganizationSettings({
    ...validSettings,
    accountAccess: { signupMode: "public", allowedEmailDomains: ["example.org"] },
  }), /invite-only access/i);
});

test("authenticator policy defaults to optional and accepts unique standard or custom role keys", () => {
  assert.deepEqual(parseOrganizationSettings(validSettings).mfa, { requiredRoles: [] });
  assert.deepEqual(parseOrganizationSettings({
    ...validSettings,
    mfa: { requiredRoles: ["admin", "agent", "custom_support"] },
  }).mfa, { requiredRoles: ["admin", "agent", "custom_support"] });
  assert.throws(() => parseOrganizationSettings({ ...validSettings, mfa: { requiredRoles: ["admin", "admin"] } }), /must be unique/i);
  assert.throws(() => parseOrganizationSettings({ ...validSettings, mfa: { requiredRoles: ["Administrator"] } }), /valid organization role keys/i);
});

test("settings update persists the admin policy while preserving unrelated organization settings", async () => {
  let stored: Record<string, unknown> = { branding: { displayName: "Acme" } };
  const writes: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> }) => Promise<T>) => operation({
      query: async (sql: string, values: unknown[] = []) => {
        if (sql.includes("UPDATE organizations")) {
          writes.push({ sql, values });
          stored = { ...stored, ...JSON.parse(String(values[0])) };
        }
        if (sql.includes("INSERT INTO admin_audit_log")) return { rows: [] };
        return { rows: [{ settings: stored }] };
      },
    }),
  } as unknown as DatabaseService;
  const service = new OrganizationSettingsService(database);

  const result = await service.update(validSettings);
  assert.equal(result.appBaseUrl, "https://helpdesk.example.test");
  assert.deepEqual(result.notificationRules, validSettings.notificationRules);
  assert.deepEqual(result.autoClose, validSettings.autoClose);
  assert.deepEqual(result.emailTemplates, DEFAULT_EMAIL_TEMPLATES);
  assert.deepEqual(stored.branding, { displayName: "Acme" });
  assert.equal(writes.length, 1);
  assert.match(writes[0]?.sql ?? "", /settings = settings \|\|/);
  assert.deepEqual(JSON.parse(String(writes[0]?.values[0])).emailTemplates, DEFAULT_EMAIL_TEMPLATES);
});

test("auto-close preview counts existing resolved/cancelled tickets before settings are applied", async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("SELECT settings")) {
        return { rows: [{ settings: {
          appBaseUrl: "https://helpdesk.example.test",
          notificationRules: validSettings.notificationRules,
          autoClose: { resolvedHours: 24, cancelledHours: 24 },
        } }] };
      }
      if (sql.includes("affected_count")) return { rows: [{ affected_count: 3 }] };
      return { rows: [] };
    },
  } as unknown as DatabaseService;
  const service = new OrganizationSettingsService(database);

  const impact = await service.previewUpdate(validSettings);
  assert.deepEqual(impact, { affectedTicketCount: 3, retention: { ticketInfoCount: 0, attachmentCount: 0, auditLogCount: 0 } });
  const countQuery = queries.find((query) => query.sql.includes("affected_count"));
  assert.deepEqual(countQuery?.values, [48, 24, 12, 24]);
  assert.equal(queries.some((query) => query.sql.includes("UPDATE organizations")), false);
});

test("retention changes report existing data and require server-side confirmation before saving", async () => {
  const writes: string[] = [];
  let stored: Record<string, unknown> = {
    appBaseUrl: "https://helpdesk.example.test",
    notificationRules: validSettings.notificationRules,
    autoClose: validSettings.autoClose,
  };
  const database = {
    query: async (sql: string) => {
      if (sql.includes("SELECT settings")) return { rows: [{ settings: stored }] };
      if (sql.includes("FROM ticket_attachments")) return { rows: [{ count: 1 }] };
      if (sql.includes("FROM tickets ticket") && sql.includes("AS count")) return { rows: [{ count: 2 }] };
      if (sql.includes("FROM admin_audit_log")) return { rows: [{ count: 4 }] };
      return { rows: [] };
    },
    transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> }) => Promise<T>) => operation({
      query: async (sql: string, values: unknown[] = []) => {
        writes.push(sql);
        if (sql.includes("SELECT settings")) return { rows: [{ settings: stored }] };
        if (sql.includes("FROM ticket_attachments")) return { rows: [{ count: 1 }] };
        if (sql.includes("FROM tickets ticket") && sql.includes("AS count")) return { rows: [{ count: 2 }] };
        if (sql.includes("FROM admin_audit_log WHERE")) return { rows: [{ count: 4 }] };
        if (sql.includes("UPDATE organizations")) {
          stored = { ...stored, ...JSON.parse(String(values[0])) };
          return { rows: [{ settings: stored }] };
        }
        return { rows: [] };
      },
    }),
  } as unknown as DatabaseService;
  const service = new OrganizationSettingsService(database);
  const nextSettings = {
    ...validSettings,
    retention: { ticketInfoDays: 30, attachmentDays: 90, auditLogDays: 365 },
  };

  assert.deepEqual(await service.previewUpdate(nextSettings), {
    affectedTicketCount: 0,
    retention: { ticketInfoCount: 2, attachmentCount: 1, auditLogCount: 4 },
  });
  await assert.rejects(service.update(nextSettings, "admin-id"), BadRequestException);
  assert.equal(writes.some((sql) => sql.includes("UPDATE organizations")), false);

  const saved = await service.update(nextSettings, "admin-id", true);
  assert.deepEqual(saved.retention, nextSettings.retention);
  assert.equal(writes.some((sql) => sql.includes("INSERT INTO admin_audit_log")), true);
});

test("only organization admins can read or change notification and closure settings", async () => {
  let queryCount = 0;
  const database = {
    query: async () => { queryCount += 1; return { rows: [{ settings: {} }] }; },
  } as unknown as DatabaseService;
  const settings = new OrganizationSettingsService(database);
  const controller = new AdminSettingsController(settings);
  const requester: AuthUser = {
    id: "requester-id",
    email: "requester@example.test",
    displayName: "Requester",
    roles: ["requester"],
    teamIds: [],
  };

  await assert.rejects(controller.get(requester), ForbiddenException);
  await assert.rejects(controller.update(requester, validSettings), ForbiddenException);
  await assert.rejects(controller.previewUpdate(requester, validSettings), ForbiddenException);
  assert.equal(queryCount, 0);
});
