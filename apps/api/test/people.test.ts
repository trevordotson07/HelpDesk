import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException, UnauthorizedException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AuthService } from "../src/auth/auth.service.js";
import { AdminPeopleService } from "../src/auth/admin-people.service.js";
import { parseCreateAccount, parseUpdateAccount } from "../src/auth/admin-people.validation.js";
import { SessionAuthProvider } from "../src/auth/session-auth.provider.js";
import type { DatabaseService } from "../src/database/database.service.js";

const admin: AuthUser = {
  id: "4c19998e-c63e-4b9c-b5c0-9271c550e91c",
  email: "admin@example.test",
  displayName: "Admin User",
  roles: ["admin"],
  teamIds: [],
};

const accountId = "662b57a1-6f21-48aa-8db5-d56192c3f307";

test("people input normalizes email and allows multiple standard workspace roles", () => {
  assert.deepEqual(parseCreateAccount({
    displayName: "  Jordan Lee  ",
    email: " Jordan@Example.Test ",
    roles: ["requester", "agent"],
  }), {
    displayName: "Jordan Lee",
    email: "jordan@example.test",
    roles: ["requester", "agent"],
  });
  assert.deepEqual(parseUpdateAccount({
    displayName: "Jordan Lee",
    email: "jordan@example.test",
    roles: ["agent"],
    isActive: false,
  }), {
    displayName: "Jordan Lee",
    email: "jordan@example.test",
    roles: ["agent"],
    isActive: false,
  });
  assert.throws(() => parseCreateAccount({ displayName: "Jordan", email: "bad", roles: ["requester"] }), /valid email/i);
  assert.throws(() => parseCreateAccount({ displayName: "Jordan", email: "jordan@example.test", roles: [] }), /at least one/i);
  assert.throws(() => parseCreateAccount({ displayName: "Jordan", email: "jordan@example.test", roles: ["superuser"] }), /available account roles/i);
  assert.throws(() => parseUpdateAccount({ displayName: "Jordan", email: "jordan@example.test", roles: ["agent"], isActive: "yes" }), /whether this account is active/i);
});

test("only admins can list or create organization accounts", async () => {
  const database = { query: async () => { throw new Error("database should not be reached"); } } as unknown as DatabaseService;
  const service = new AdminPeopleService(database, { hash: async () => "hash" } as never);
  const requester: AuthUser = { ...admin, roles: ["requester"] };
  await assert.rejects(service.list(requester), ForbiddenException);
  await assert.rejects(service.create(requester, parseCreateAccount({ displayName: "Jordan", email: "jordan@example.test", roles: ["requester"] })), ForbiddenException);
});

test("account managers cannot assign organization-wide or administrative roles without role management permission", async () => {
  let accountInsertReached = false;
  const manager: AuthUser = { ...admin, roles: [], permissions: ["admin.people"] };
  const client = {
    query: async (sql: string) => {
      if (sql.includes("FOR SHARE") && sql.includes("permissions")) {
        return { rows: [{ key: "admin", permissions: ["tickets.view_all", "admin.people", "admin.roles"] }], rowCount: 1 };
      }
      if (sql.includes("INSERT INTO users")) accountInsertReached = true;
      return { rows: [], rowCount: 1 };
    },
  };
  const database = { transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client) } as unknown as DatabaseService;
  const service = new AdminPeopleService(database, { hash: async () => "hash" } as never);
  await assert.rejects(service.create(manager, parseCreateAccount({ displayName: "Jordan", email: "jordan@example.test", roles: ["admin"] })), ForbiddenException);
  assert.equal(accountInsertReached, false);
});

test("creating an agent stores only a password hash, forces first-login change, and joins the default team", async () => {
  const queries: { sql: string; values: unknown[] }[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("FOR SHARE") && sql.includes("permissions")) return {
        rows: [
          { key: "requester", permissions: ["tickets.view_own", "tickets.create", "tickets.reply", "tickets.upload"] },
          { key: "agent", permissions: ["tickets.view_team", "tickets.reply", "tickets.claim", "tickets.upload"] },
        ],
        rowCount: 2,
      };
      if (sql.includes("INSERT INTO users")) return { rows: [{ id: accountId }], rowCount: 1 };
      if (sql.includes("INSERT INTO user_roles")) return { rows: [], rowCount: (values[1] as string[]).length };
      if (sql.includes("SELECT EXISTS")) return { rows: [{ has_permission: true }], rowCount: 1 };
      if (sql.includes("SELECT id FROM teams")) return { rows: [{ id: "45aab55e-c969-4b8d-8969-99bb868215f1" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const accountRow = {
    id: accountId,
    display_name: "Jordan Lee",
    email: "jordan@example.test",
    roles: ["agent", "requester"],
    is_active: true,
    must_change_password: true,
    created_at: new Date("2026-12-03T12:00:00Z"),
    last_login_at: null,
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async () => ({ rows: [accountRow], rowCount: 1 }),
  } as unknown as DatabaseService;
  const service = new AdminPeopleService(database, { hash: async (password: string) => `hashed:${password}` } as never);
  const result = await service.create(admin, parseCreateAccount({
    displayName: "Jordan Lee",
    email: "jordan@example.test",
    roles: ["requester", "agent"],
  }));

  assert.match(result.temporaryPassword, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(result.account.mustChangePassword, true);
  assert.equal(result.account.email, "jordan@example.test");
  assert.equal("passwordHash" in result.account, false);
  const insert = queries.find((query) => query.sql.includes("INSERT INTO users"));
  assert.match(insert?.sql ?? "", /must_change_password, email_verified/);
  assert.equal(insert?.values[2], `hashed:${result.temporaryPassword}`);
  assert.ok(queries.some((query) => query.sql.includes("INSERT INTO team_memberships")));
});

test("the last active organization admin cannot lose admin access", async () => {
  const writes: string[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      if (sql.includes("FROM organizations")) return { rows: [{ id: 1 }], rowCount: 1 };
      if (sql.includes("FROM users WHERE id = $1 FOR UPDATE")) return { rows: [{ id: admin.id, is_active: true }], rowCount: 1 };
      if (sql.includes("FOR SHARE") && sql.includes("permissions")) return {
        rows: [
          { key: "requester", permissions: ["tickets.view_own"] },
          { key: "admin", permissions: ["tickets.view_all", "admin.people", "admin.roles", "admin.settings"] },
        ],
        rowCount: 2,
      };
      if (sql.includes("FROM user_roles")) return { rows: [{ key: "admin" }], rowCount: 1 };
      if (sql.includes("count(DISTINCT users.id)")) return { rows: [{ count: 1 }], rowCount: 1 };
      writes.push(sql);
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async () => ({ rows: [], rowCount: 0 }),
  } as unknown as DatabaseService;
  const service = new AdminPeopleService(database, {} as never);
  await assert.rejects(service.update(admin, admin.id, {
    displayName: admin.displayName,
    email: admin.email,
    roles: ["requester"],
    isActive: true,
  }), ConflictException);
  assert.equal(writes.some((sql) => /^(UPDATE|DELETE|INSERT)/i.test(sql.trim())), false);
});

test("temporary-password accounts cannot authenticate into protected API routes", async () => {
  const users = { findActiveById: async () => ({ ...admin, mustChangePassword: true }) };
  const provider = new SessionAuthProvider(
    users as never,
    { requiresEnrollment: async () => false } as never,
    { registerProvider: () => undefined } as never,
  );
  const validate = (provider as unknown as { validate: (session: { userId: string }) => Promise<AuthUser | null> }).validate.bind(provider);
  assert.equal(await validate({ userId: admin.id }), null);
});

test("changing the temporary password verifies the old password and invalidates existing sessions", async () => {
  const calls: unknown[][] = [];
  const users = {
    findCredentials: async () => ({ user: admin, passwordHash: "old-hash" }),
    updatePasswordAndInvalidateSessions: async (...args: unknown[]) => { calls.push(args); },
    findActiveById: async () => ({ ...admin, mustChangePassword: false }),
  };
  const hasher = {
    verify: async (password: string, hash: string | null) => password === "temporary-secret" && hash === "old-hash",
    hash: async (password: string) => `hashed:${password}`,
  };
  const service = new AuthService({} as never, users as never, hasher as never);
  const updated = await service.changePassword(admin.email, "temporary-secret", "New-password-phrase1!");
  assert.equal(updated.mustChangePassword, false);
  assert.deepEqual(calls, [[admin.id, "hashed:New-password-phrase1!"]]);
  users.findCredentials = async () => ({ user: admin, passwordHash: "old-hash" });
  await assert.rejects(service.changePassword(admin.email, "wrong-password", "Another-password-phrase2!"), UnauthorizedException);
  assert.equal(calls.length, 1);
});
