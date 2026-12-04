import assert from "node:assert/strict";
import test from "node:test";
import type { DatabaseService } from "../src/database/database.service.ts";
import { RetentionService } from "../src/settings/retention.service.ts";
import type { OrganizationSettingsService } from "../src/settings/organization-settings.service.ts";

test("keep-forever defaults skip all destructive retention work", async () => {
  let transactionCount = 0;
  const database = {
    transaction: async () => { transactionCount += 1; return 0; },
  } as unknown as DatabaseService;
  const settings = {
    get: async () => ({ retention: { ticketInfoDays: null, attachmentDays: null, auditLogDays: null } }),
  } as unknown as OrganizationSettingsService;
  const service = new RetentionService(database, settings);

  assert.deepEqual(await service.runRetentionPass(), { tickets: 0, attachments: 0, auditLogEntries: 0 });
  assert.equal(transactionCount, 0);
});

test("ticket retention detaches attachment records before deleting the closed ticket", async () => {
  const statements: string[] = [];
  const database = {
    transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount?: number }> }) => Promise<T>) => operation({
      query: async (sql: string) => {
        statements.push(sql);
        if (sql.includes("SELECT ticket.id")) return { rows: [{ id: "ticket-id", ticket_number: "1001", closed_at: new Date() }] };
        if (sql.includes("DELETE FROM tickets")) return { rows: [], rowCount: 1 };
        return { rows: [] };
      },
    }),
  } as unknown as DatabaseService;
  const settings = {
    get: async () => ({ retention: { ticketInfoDays: 30, attachmentDays: null, auditLogDays: null } }),
  } as unknown as OrganizationSettingsService;
  const service = new RetentionService(database, settings);

  assert.deepEqual(await service.runRetentionPass(), { tickets: 1, attachments: 0, auditLogEntries: 0 });
  const detachIndex = statements.findIndex((sql) => sql.includes("UPDATE ticket_attachments"));
  const deleteTicketIndex = statements.findIndex((sql) => sql.includes("DELETE FROM tickets"));
  assert.ok(detachIndex >= 0 && deleteTicketIndex > detachIndex);
  assert.match(statements[detachIndex] ?? "", /ticket_id = NULL, comment_id = NULL, uploaded_by = NULL/);
  assert.equal(statements.some((sql) => sql.includes("INSERT INTO admin_audit_log")), true);
});
