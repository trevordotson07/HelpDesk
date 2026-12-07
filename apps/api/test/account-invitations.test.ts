import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { ConflictException, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AccountInvitationsService, parseAcceptInvitation } from "../src/auth/account-invitations.service.js";
import type { DatabaseService } from "../src/database/database.service.js";

const admin: AuthUser = {
  id: "4c19998e-c63e-4b9c-b5c0-9271c550e91c",
  email: "admin@example.test",
  displayName: "Admin User",
  roles: ["admin"],
  permissions: ["admin.people", "admin.roles"],
  teamIds: [],
};

const inviteId = "5d398c66-18b4-4351-a55a-6caed771b804";
const userId = "662b57a1-6f21-48aa-8db5-d56192c3f307";
const inviteToken = "A".repeat(43);

test("accept-invitation input validates a single-use token and strong password", () => {
  assert.deepEqual(parseAcceptInvitation({ token: inviteToken, password: "Long-password-phrase1!" }), {
    token: inviteToken,
    password: "Long-password-phrase1!",
  });
  assert.throws(() => parseAcceptInvitation({ token: "short", password: "Long-password-phrase1!" }), UnauthorizedException);
  assert.throws(() => parseAcceptInvitation({ token: inviteToken, password: "short" }), /at least 12 characters/i);
  assert.throws(() => parseAcceptInvitation([]), /invitation link/i);
});

test("account managers can send hashed, seven-day invitation links to the configured application address", async () => {
  const writes: { sql: string; values: unknown[] }[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      writes.push({ sql, values });
      if (sql.includes("SELECT id FROM users")) return { rows: [], rowCount: 0 };
      if (sql.includes("SELECT id, expires_at > now()")) return { rows: [], rowCount: 0 };
      if (sql.includes("INSERT INTO account_invitations")) return { rows: [{ id: inviteId }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const invitationRow = {
    id: inviteId,
    email: "jordan@example.test",
    display_name: "Jordan Lee",
    role_keys: ["requester"],
    created_at: "2026-12-03T12:00:00.000Z",
    expires_at: "2026-12-10T12:00:00.000Z",
  };
  const dbQueries: { sql: string; values: unknown[] }[] = [];
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async (sql: string, values: unknown[] = []) => {
      dbQueries.push({ sql, values });
      if (sql.includes("SELECT name FROM organizations")) return { rows: [{ name: "Northstar Studio" }], rowCount: 1 };
      if (sql.includes("FROM account_invitations WHERE id")) return { rows: [invitationRow], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as DatabaseService;
  const sent: { to: string; subject: string; text: string }[] = [];
  const mailer = { isConfigured: true, send: async (message: (typeof sent)[number]) => { sent.push(message); } };
  const people = { assertAssignableRolesForInvitation: async () => undefined };
  const service = new AccountInvitationsService(
    database,
    { hash: async (value: string) => `password-hash:${value}` } as never,
    {} as never,
    mailer as never,
    { get: async () => ({ appBaseUrl: "https://support.example.test" }) } as never,
    people as never,
  );

  const result = await service.create(admin, { displayName: "Jordan Lee", email: "jordan@example.test", roles: ["requester"] });

  assert.deepEqual(result, {
    id: inviteId,
    email: "jordan@example.test",
    displayName: "Jordan Lee",
    roles: ["requester"],
    createdAt: "2026-12-03T12:00:00.000Z",
    expiresAt: "2026-12-10T12:00:00.000Z",
  });
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.to, "jordan@example.test");
  assert.match(sent[0]?.subject ?? "", /Northstar Studio/);
  const link = new URL(sent[0]?.text.match(/https:\/\/support\.example\.test\/\?invitation=[^\s]+/)?.[0] ?? "https://missing.example.test");
  const rawToken = link.searchParams.get("invitation");
  assert.ok(rawToken);
  assert.equal(link.origin, "https://support.example.test");
  const insert = writes.find((query) => query.sql.includes("INSERT INTO account_invitations"));
  assert.equal(insert?.values[3], createHash("sha256").update(rawToken ?? "").digest("hex"));
  assert.notEqual(insert?.values[3], rawToken);
  assert.match(insert?.sql ?? "", /make_interval\(days => \$6\)/);
  assert.equal(dbQueries.length, 2);
});

test("email invitations require account-management permission and configured SMTP", async () => {
  let databaseReached = false;
  const database = { transaction: async () => { databaseReached = true; }, query: async () => { databaseReached = true; } } as unknown as DatabaseService;
  const service = new AccountInvitationsService(
    database,
    {} as never,
    {} as never,
    { isConfigured: false, send: async () => undefined } as never,
    {} as never,
    { assertAssignableRolesForInvitation: async () => undefined } as never,
  );
  const requester: AuthUser = { ...admin, permissions: ["tickets.view_own"] };

  await assert.rejects(service.create(requester, { displayName: "Jordan Lee", email: "jordan@example.test", roles: ["requester"] }), ForbiddenException);
  await assert.rejects(service.create(admin, { displayName: "Jordan Lee", email: "jordan@example.test", roles: ["requester"] }), ServiceUnavailableException);
  assert.equal(databaseReached, false);
});

test("a valid invitation creates a verified account with only the invited roles and invalidates the invitation", async () => {
  const queries: { sql: string; values: unknown[] }[] = [];
  const invitationRow = {
    id: inviteId,
    email: "jordan@example.test",
    display_name: "Jordan Lee",
    role_keys: ["requester"],
    created_at: "2026-12-03T12:00:00.000Z",
    expires_at: "2026-12-10T12:00:00.000Z",
    token_hash: createHash("sha256").update(inviteToken).digest("hex"),
    created_by: admin.id,
  };
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("FROM account_invitations") && sql.includes("FOR UPDATE")) return { rows: [invitationRow], rowCount: 1 };
      if (sql.includes("SELECT key, permissions FROM roles")) return { rows: [{ key: "requester", permissions: ["tickets.view_own", "tickets.create"] }], rowCount: 1 };
      if (sql.includes("INSERT INTO users")) return { rows: [{ id: userId }], rowCount: 1 };
      if (sql.includes("INSERT INTO user_roles")) return { rows: [], rowCount: 1 };
      if (sql.includes("UPDATE account_invitations")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    query: async (sql: string) => sql.includes("FROM account_invitations") ? { rows: [{ id: inviteId }], rowCount: 1 } : { rows: [], rowCount: 0 },
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
  } as unknown as DatabaseService;
  const createdUser: AuthUser = { ...admin, id: userId, email: "jordan@example.test", displayName: "Jordan Lee", roles: ["requester"], permissions: ["tickets.view_own"] };
  const service = new AccountInvitationsService(
    database,
    { hash: async (value: string) => `hashed:${value}` } as never,
    { findActiveById: async () => createdUser } as never,
    {} as never,
    {} as never,
    {} as never,
  );

  const result = await service.accept({ token: inviteToken, password: "Long-password-phrase1!" });

  assert.equal(result.id, userId);
  const insert = queries.find((query) => query.sql.includes("INSERT INTO users"));
  assert.deepEqual(insert?.values, ["jordan@example.test", "Jordan Lee", "hashed:Long-password-phrase1!"]);
  assert.match(insert?.sql ?? "", /must_change_password, email_verified/);
  assert.match(insert?.sql ?? "", /VALUES \(\$1, \$2, \$3, true, false, true\)/);
  assert.ok(queries.some((query) => query.sql.includes("UPDATE account_invitations") && query.values[0] === inviteId));
});

test("invalid, expired, or revoked invitation links are rejected before password hashing", async () => {
  let passwordHashed = false;
  const database = {
    query: async () => ({ rows: [], rowCount: 0 }),
    transaction: async () => { throw new Error("an invalid invitation must not enter a transaction"); },
  } as unknown as DatabaseService;
  const service = new AccountInvitationsService(
    database,
    { hash: async () => { passwordHashed = true; return "hash"; } } as never,
    {} as never,
    {} as never,
    {} as never,
    {} as never,
  );

  await assert.rejects(service.accept({ token: inviteToken, password: "Long-password-phrase1!" }), UnauthorizedException);
  assert.equal(passwordHashed, false);
});

test("sending failure revokes the invitation instead of leaving an unusable pending token", async () => {
  const revoked: unknown[][] = [];
  const client = {
    query: async (sql: string) => sql.includes("INSERT INTO account_invitations") ? { rows: [{ id: inviteId }], rowCount: 1 } : { rows: [], rowCount: 0 },
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("UPDATE account_invitations SET revoked_at")) revoked.push(values);
      if (sql.includes("SELECT name FROM organizations")) return { rows: [{ name: "Northstar" }], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  } as unknown as DatabaseService;
  const service = new AccountInvitationsService(
    database,
    {} as never,
    {} as never,
    { isConfigured: true, send: async () => { throw new Error("smtp unavailable"); } } as never,
    { get: async () => ({ appBaseUrl: "https://support.example.test" }) } as never,
    { assertAssignableRolesForInvitation: async () => undefined } as never,
  );

  await assert.rejects(service.create(admin, { displayName: "Jordan Lee", email: "jordan@example.test", roles: ["requester"] }), ServiceUnavailableException);
  assert.deepEqual(revoked, [[inviteId]]);
});
