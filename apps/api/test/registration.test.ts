import assert from "node:assert/strict";
import test from "node:test";
import { ConflictException, ForbiddenException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AuthService, validateSignupInput } from "../src/auth/auth.service.js";
import type { DatabaseService } from "../src/database/database.service.js";
import type { AccountAccessPolicy } from "../src/settings/settings.types.js";

const allowedPolicy: AccountAccessPolicy = {
  signupMode: "email_domain_allowlist",
  allowedEmailDomains: ["example.org", "helpdesk.example.com"],
};

const requester: AuthUser = {
  id: "3ab48d51-5cd4-4ea5-b7c9-0709163e31f0",
  email: "new.user@example.org",
  displayName: "New User",
  roles: ["requester"],
  permissions: ["tickets.view_own", "tickets.create", "tickets.reply", "tickets.reopen", "tickets.upload"],
  teamIds: [],
};

test("self-signup input normalizes the email and enforces account and password limits", () => {
  assert.deepEqual(validateSignupInput({
    displayName: "  New User ",
    email: " New.User@Example.ORG ",
    password: "Long-enough-password1!",
  }), {
    displayName: "New User",
    email: "new.user@example.org",
    password: "Long-enough-password1!",
  });
  assert.throws(() => validateSignupInput({ displayName: "User", email: "invalid", password: "Long-enough-password1!" }), /valid email/i);
  assert.throws(() => validateSignupInput({ displayName: "User", email: "user@example.org", password: "short" }), /at least 12 characters/i);
  assert.throws(() => validateSignupInput({ displayName: " ", email: "user@example.org", password: "Long-enough-password1!" }), /name is required/i);
});

test("public signup policy is hidden until setup is complete and enabled by an allowlist", async () => {
  for (const scenario of [
    { setupCompleted: false, policy: allowedPolicy, expected: { enabled: false, allowedEmailDomains: [] } },
    { setupCompleted: true, policy: { signupMode: "invite_only", allowedEmailDomains: [] }, expected: { enabled: false, allowedEmailDomains: [] } },
    { setupCompleted: true, policy: allowedPolicy, expected: { enabled: true, allowedEmailDomains: allowedPolicy.allowedEmailDomains } },
  ]) {
    const database = {
      query: async () => ({ rows: [{ setup_completed: scenario.setupCompleted, account_access: scenario.policy }] }),
    } as unknown as DatabaseService;
    const service = new AuthService(database, {} as never, {} as never);
    assert.deepEqual(await service.publicSignupPolicy(), scenario.expected);
  }
});

test("self-signup requires an enabled exact domain match before hashing a password", async () => {
  for (const [policy, email] of [
    [{ signupMode: "invite_only", allowedEmailDomains: [] }, "user@example.org"],
    [allowedPolicy, "user@sub.example.org"],
  ] as const) {
    let hashCalls = 0;
    let transactionCalls = 0;
    const database = {
      query: async () => ({ rows: [{ setup_completed: true, account_access: policy }] }),
      transaction: async () => { transactionCalls += 1; return requester; },
    } as unknown as DatabaseService;
    const service = new AuthService(database, {} as never, { hash: async () => { hashCalls += 1; return "hash"; } } as never);

    await assert.rejects(service.signup({ email, displayName: "New User", password: "Long-enough-password1!" }), ForbiddenException);
    assert.equal(hashCalls, 0);
    assert.equal(transactionCalls, 0);
  }
});

test("approved self-signup creates only the requester role with a chosen password", async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  let hashCalls = 0;
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("SELECT setup_completed") && sql.includes("FOR UPDATE")) {
        return { rows: [{ setup_completed: true, account_access: allowedPolicy }] };
      }
      if (sql.includes("INSERT INTO users")) return { rows: [{ id: requester.id }], rowCount: 1 };
      if (sql.includes("INSERT INTO user_roles")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    },
  };
  const database = {
    query: async () => ({ rows: [{ setup_completed: true, account_access: allowedPolicy }] }),
    transaction: async <T>(operation: (transactionClient: typeof client) => Promise<T>) => operation(client),
  } as unknown as DatabaseService;
  const users = { findActiveById: async () => requester };
  const service = new AuthService(database, users as never, {
    hash: async (password: string) => { hashCalls += 1; return `hashed:${password}`; },
  } as never);

  const user = await service.signup(validateSignupInput({
    email: "New.User@Example.org",
    displayName: "New User",
    password: "Long-enough-password1!",
  }));

  assert.equal(user.id, requester.id);
  assert.deepEqual(user.roles, ["requester"]);
  assert.equal(hashCalls, 1);
  const insert = queries.find((query) => query.sql.includes("INSERT INTO users"));
  assert.deepEqual(insert?.values, ["new.user@example.org", "New User", "hashed:Long-enough-password1!"]);
  assert.match(insert?.sql ?? "", /must_change_password, email_verified[\s\S]*false, false/);
  const roleInsert = queries.find((query) => query.sql.includes("INSERT INTO user_roles"));
  assert.match(roleInsert?.sql ?? "", /key = 'requester'/);
  assert.equal(queries.some((query) => query.sql.includes("team_memberships")), false);
});

test("signup rechecks the locked organization policy before writing an account", async () => {
  let userInsertReached = false;
  const client = {
    query: async (sql: string) => {
      if (sql.includes("FOR UPDATE")) return { rows: [{ setup_completed: true, account_access: { signupMode: "invite_only", allowedEmailDomains: [] } }] };
      if (sql.includes("INSERT INTO users")) userInsertReached = true;
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    query: async () => ({ rows: [{ setup_completed: true, account_access: allowedPolicy }] }),
    transaction: async <T>(operation: (transactionClient: typeof client) => Promise<T>) => operation(client),
  } as unknown as DatabaseService;
  const service = new AuthService(database, {} as never, { hash: async () => "hash" } as never);

  await assert.rejects(service.signup({ email: "user@example.org", displayName: "New User", password: "Long-enough-password1!" }), ForbiddenException);
  assert.equal(userInsertReached, false);
});

test("duplicate self-signup email returns a conflict", async () => {
  const client = {
    query: async (sql: string) => {
      if (sql.includes("FOR UPDATE")) return { rows: [{ setup_completed: true, account_access: allowedPolicy }] };
      if (sql.includes("INSERT INTO users")) throw Object.assign(new Error("duplicate"), { code: "23505" });
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    query: async () => ({ rows: [{ setup_completed: true, account_access: allowedPolicy }] }),
    transaction: async <T>(operation: (transactionClient: typeof client) => Promise<T>) => operation(client),
  } as unknown as DatabaseService;
  const service = new AuthService(database, {} as never, { hash: async () => "hash" } as never);

  await assert.rejects(service.signup({ email: "user@example.org", displayName: "New User", password: "Long-enough-password1!" }), ConflictException);
});
