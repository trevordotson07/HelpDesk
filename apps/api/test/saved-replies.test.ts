import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException, NotFoundException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { PERMISSION_CATALOG } from "../src/auth/permissions.js";
import { SavedRepliesService } from "../src/tickets/saved-replies.service.js";
import { parseSavedReplyId, parseSavedReplyInput } from "../src/tickets/saved-replies.validation.js";
import type { DatabaseService } from "../src/database/database.service.js";

const admin: AuthUser = {
  id: "8402db82-5bf6-4cbd-97e1-36641197635a",
  email: "admin@example.test",
  displayName: "HelpDesk Admin",
  roles: ["admin"],
  permissions: ["tickets.view_all", "tickets.reply", "admin.saved_replies"],
  teamIds: [],
};
const agent: AuthUser = { ...admin, id: "f18f0205-ce91-4d91-a6d1-b06eb2c2b5f5", roles: ["agent"], permissions: ["tickets.view_team", "tickets.reply", "tickets.internal_note"] };
const agentWithoutPrivateNotes: AuthUser = { ...agent, permissions: ["tickets.view_team", "tickets.reply"] };
const otherAgent: AuthUser = { ...agent, id: "a182cdb2-63eb-47a5-9f67-f3d85b0e4474" };
const requester: AuthUser = { ...agent, roles: ["requester"], permissions: ["tickets.view_own", "tickets.reply"] };
const savedReplyManager: AuthUser = { ...admin, permissions: ["tickets.view_own", "admin.saved_replies"] };
const replyId = "048c0ba4-327f-440e-a0d2-f1a5162a3a99";
const replyRow = { id: replyId, name: "Request received", body: "Thanks for letting us know. We’ll take a look.", owner_id: null, visibility: "public" as const, created_at: "2026-12-03T12:00:00.000Z", updated_at: "2026-12-03T12:00:00.000Z" };

test("saved reply validation trims content and enforces field limits and UUID ids", () => {
  assert.deepEqual(parseSavedReplyInput({ name: "  Request received ", body: "  We’ll take a look.  " }), {
    name: "Request received",
    body: "We’ll take a look.",
    visibility: "public",
  });
  assert.deepEqual(parseSavedReplyInput({ name: "Personal", body: "Hi {{ requester_name }}, ticket {{ticket_number}}", visibility: "internal" }), {
    name: "Personal",
    body: "Hi {{ requester_name }}, ticket {{ticket_number}}",
    visibility: "internal",
  });
  assert.equal(parseSavedReplyId(replyId), replyId);
  assert.throws(() => parseSavedReplyInput({ name: "  ", body: "Message" }), /name is required/i);
  assert.throws(() => parseSavedReplyInput({ name: "Reply", body: " " }), /message is required/i);
  assert.throws(() => parseSavedReplyInput({ name: "r".repeat(81), body: "Message" }), /80 characters/i);
  assert.throws(() => parseSavedReplyInput({ name: "Reply", body: "x".repeat(10_001) }), /10,000 characters/i);
  assert.throws(() => parseSavedReplyInput({ name: "Reply", body: "Hi {{secret_value}}" }), /only these placeholders/i);
  assert.throws(() => parseSavedReplyInput({ name: "Reply", body: "Hi {{requester_name" }), /documented/i);
  assert.throws(() => parseSavedReplyInput({ name: "Reply", body: "Message", visibility: "both" }), /public or internal/i);
  assert.throws(() => parseSavedReplyId("invalid"), NotFoundException);
});

test("staff who can reply may read saved replies, but requesters cannot", async () => {
  let queryText = "";
  const service = new SavedRepliesService({
    query: async (sql: string) => {
      queryText = sql;
      return { rows: [replyRow], rowCount: 1 };
    },
  } as unknown as DatabaseService);

  assert.deepEqual(await service.list(agent), {
    replies: [{ id: replyId, name: "Request received", body: replyRow.body, visibility: "public", scope: "organization", createdAt: replyRow.created_at, updatedAt: replyRow.updated_at }],
  });
  assert.match(queryText, /owner_id IS NULL OR owner_id = \$1/);
  assert.match(queryText, /visibility = 'public' OR \$2::boolean = true/);
  assert.match(queryText, /ORDER BY \(owner_id IS NOT NULL\), visibility, lower\(name\), id/);
  assert.equal((await service.list(savedReplyManager)).replies.length, 1);
  await assert.rejects(service.list(requester), ForbiddenException);
});

test("only the saved-reply admin permission can create, edit, or delete shared replies", async () => {
  const statements: { sql: string; values: unknown[] }[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("DELETE FROM saved_replies")) return { rows: [{ id: replyId }], rowCount: 1 };
      if (sql.includes("UPDATE saved_replies")) return { rows: [{ ...replyRow, name: values[1], body: values[2] }], rowCount: 1 };
      return { rows: [replyRow], rowCount: 1 };
    },
  } as unknown as DatabaseService;
  const service = new SavedRepliesService(database);
  const input = { name: "Request received", body: replyRow.body, visibility: "public" as const };

  assert.equal((await service.createShared(admin, input)).reply.id, replyId);
  assert.equal((await service.updateShared(admin, replyId, { ...input, body: "Updated reply" })).reply.body, "Updated reply");
  assert.deepEqual(await service.removeShared(admin, replyId), { deleted: true });
  assert.deepEqual(statements[0]?.values, [input.name, input.body, input.visibility, admin.id]);
  assert.ok(statements.some(({ sql }) => sql.includes("updated_at = now()")));
  assert.ok(statements.some(({ sql, values }) => sql.includes("DELETE FROM saved_replies") && sql.includes("owner_id IS NULL") && values[0] === replyId));
  await assert.rejects(service.createShared(agent, input), ForbiddenException);
  await assert.rejects(service.updateShared(agent, replyId, input), ForbiddenException);
  await assert.rejects(service.removeShared(agent, replyId), ForbiddenException);
});

test("staff manage personal replies only through owner-scoped queries", async () => {
  const statements: { sql: string; values: unknown[] }[] = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("DELETE FROM saved_replies")) return values[1] === agent.id ? { rows: [{ id: replyId }], rowCount: 1 } : { rows: [], rowCount: 0 };
      if (sql.includes("UPDATE saved_replies")) {
        return values[4] === agent.id
          ? { rows: [{ ...replyRow, owner_id: agent.id, name: values[1], body: values[2], visibility: values[3] }], rowCount: 1 }
          : { rows: [], rowCount: 0 };
      }
      return { rows: [{ ...replyRow, owner_id: agent.id, visibility: values[2] }], rowCount: 1 };
    },
  } as unknown as DatabaseService;
  const service = new SavedRepliesService(database);
  const input = { name: "My update", body: "Ticket {{ticket_number}} is being reviewed.", visibility: "internal" as const };

  const created = await service.createPersonal(agent, input);
  assert.equal(created.reply.scope, "personal");
  assert.equal(created.reply.visibility, "internal");
  assert.equal((await service.updatePersonal(agent, replyId, { ...input, name: "Updated" })).reply.name, "Updated");
  assert.deepEqual(await service.removePersonal(agent, replyId), { deleted: true });
  assert.ok(statements.some(({ sql, values }) => sql.includes("owner_id = $5") && values[4] === agent.id));
  assert.ok(statements.some(({ sql, values }) => sql.includes("owner_id = $2") && values[1] === agent.id));
  await assert.rejects(service.createPersonal(agentWithoutPrivateNotes, input), ForbiddenException);
  await assert.rejects(service.updatePersonal(agentWithoutPrivateNotes, replyId, input), ForbiddenException);
  await assert.rejects(service.createPersonal(requester, { ...input, visibility: "public" }), ForbiddenException);
  await assert.rejects(service.updatePersonal(otherAgent, replyId, input), NotFoundException);
  await assert.rejects(service.removePersonal(otherAgent, replyId), NotFoundException);
});

test("duplicate saved reply names return a conflict and missing records return not found", async () => {
  const service = new SavedRepliesService({
    query: async (sql: string) => {
      if (sql.includes("INSERT INTO saved_replies")) throw { code: "23505" };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as DatabaseService);

  await assert.rejects(service.createShared(admin, { name: "Duplicate", body: "Reply", visibility: "public" }), ConflictException);
  await assert.rejects(service.updateShared(admin, replyId, { name: "Missing", body: "Reply", visibility: "public" }), NotFoundException);
  await assert.rejects(service.removeShared(admin, replyId), NotFoundException);
});

test("saved reply management is available to custom roles through the permission catalog", () => {
  assert.ok(PERMISSION_CATALOG.some(({ key }) => key === "admin.saved_replies"));
});
