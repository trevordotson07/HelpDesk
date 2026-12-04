import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { SessionRecord } from "@nestjs/authentication";
import { MfaController } from "../src/auth/mfa.controller.ts";
import { isMfaEncryptionConfigured, readMfaEncryptionKey } from "../src/auth/mfa-config.ts";
import { MfaPolicyService } from "../src/auth/mfa-policy.service.ts";
import { PostgresMfaStore } from "../src/auth/postgres-mfa.store.ts";
import { isMfaEnrollmentRoute, SessionAuthProvider } from "../src/auth/session-auth.provider.ts";
import type { AuthUser } from "../src/auth/auth.types.ts";

test("MFA encryption configuration is optional but rejects a weak configured key", () => {
  assert.equal(readMfaEncryptionKey({}), null);
  assert.throws(() => readMfaEncryptionKey({ TOTP_ENCRYPTION_KEY: "short" }), /at least 32 characters/i);
  assert.equal(readMfaEncryptionKey({ TOTP_ENCRYPTION_KEY: "k".repeat(32) }), "k".repeat(32));
  assert.equal(isMfaEncryptionConfigured({ TOTP_ENCRYPTION_KEY: "" }), false);
});

test("role-based MFA is enforced only for selected roles with encryption configured", async (context) => {
  const previousKey = process.env.TOTP_ENCRYPTION_KEY;
  process.env.TOTP_ENCRYPTION_KEY = "t".repeat(32);
  context.after(() => {
    if (previousKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    else process.env.TOTP_ENCRYPTION_KEY = previousKey;
  });
  let enrolled = false;
  const policy = new MfaPolicyService(
    { isEnrolled: async () => enrolled } as never,
    { get: async () => ({ mfa: { requiredRoles: ["agent", "custom_support"] } }) } as never,
  );
  assert.equal(await policy.requiresEnrollment({ id: "agent-1", roles: ["agent"] }), true);
  assert.equal(await policy.requiresEnrollment({ id: "requester-1", roles: ["requester"] }), false);
  enrolled = true;
  assert.equal(await policy.requiresEnrollment({ id: "agent-1", roles: ["agent"] }), false);
});

test("only MFA status and enrollment endpoints bypass the required-role sign-in gate", () => {
  assert.equal(isMfaEnrollmentRoute("GET", "/auth/mfa/status"), true);
  assert.equal(isMfaEnrollmentRoute("POST", "/auth/mfa/enroll"), true);
  assert.equal(isMfaEnrollmentRoute("POST", "/auth/mfa/confirm"), true);
  assert.equal(isMfaEnrollmentRoute("POST", "/auth/mfa/verify"), false);
  assert.equal(isMfaEnrollmentRoute("GET", "/tickets"), false);
  assert.equal(isMfaEnrollmentRoute("DELETE", "/auth/mfa/enroll"), false);
});

test("session provider marks unenrolled required-role sessions pending outside enrollment routes", async (context) => {
  const previousKey = process.env.TOTP_ENCRYPTION_KEY;
  process.env.TOTP_ENCRYPTION_KEY = "t".repeat(32);
  context.after(() => {
    if (previousKey === undefined) delete process.env.TOTP_ENCRYPTION_KEY;
    else process.env.TOTP_ENCRYPTION_KEY = previousKey;
  });

  const user: AuthUser = {
    id: "2b70ef6f-8b89-4a8f-8e74-3e1a07e8e8ad",
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [],
  };
  const session: SessionRecord = {
    id: "s".repeat(64),
    userId: user.id,
    createdAt: new Date("2026-01-01T00:00:00Z"),
    expiresAt: new Date("2026-01-08T00:00:00Z"),
    lastActiveAt: new Date("2026-01-01T00:00:00Z"),
  };
  const provider = new SessionAuthProvider(
    { findActiveById: async () => user } as never,
    { requiresEnrollment: async () => true } as never,
    { registerProvider: () => undefined } as never,
  );
  Object.defineProperty(provider, "sessions", {
    configurable: true,
    value: { tokenFrom: () => "cookie-token", validate: async () => session, discard: async () => undefined },
  });

  async function authenticate(method: string, originalUrl: string) {
    return provider.authenticate({
      getType: () => "http",
      switchToHttp: () => ({ getRequest: () => ({ headers: {}, method, originalUrl }) }),
    } as never);
  }
  assert.equal((await authenticate("GET", "/api/tickets")).mfa, "pending");
  assert.equal((await authenticate("POST", "/api/auth/mfa/enroll")).mfa, undefined);
  assert.equal((await authenticate("POST", "/api/auth/mfa/confirm")).user.id, user.id);
});

test("PostgreSQL MFA store maps secrets and uses atomic replay and lockout writes", async () => {
  const queries: Array<{ sql: string; values: unknown[] }> = [];
  const transactionQueries: Array<{ sql: string; values: unknown[] }> = [];
  const database = {
    query: async (sql: string, values: unknown[] = []) => {
      queries.push({ sql, values });
      if (sql.includes("SELECT secret, confirmed")) {
        return { rows: [{ secret: "v1.encrypted", confirmed: true, pending_secret: null, last_used_step: "12" }], rowCount: 1 };
      }
      if (sql.includes("UPDATE user_mfa_authenticators")) return { rows: [], rowCount: 1 };
      if (sql.includes("SELECT count(*)")) return { rows: [{ count: "2" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
    transaction: async <T>(operation: (client: { query: (sql: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>>; rowCount: number }> }) => Promise<T>) => operation({
      query: async (sql, values = []) => {
        transactionQueries.push({ sql, values });
        if (sql.includes("SELECT count(*)")) return { rows: [{ count: "3" }], rowCount: 1 };
        return { rows: [], rowCount: 1 };
      },
    }),
  };
  const store = new PostgresMfaStore(database as never, { registerSource: () => undefined } as never);

  assert.deepEqual(await store.getTotp("user-1"), {
    secret: "v1.encrypted",
    confirmed: true,
    lastUsedStep: 12,
  });
  assert.equal(await store.claimTotpStep("user-1", 13), true);
  const claim = queries.find(({ sql }) => sql.includes("UPDATE user_mfa_authenticators"))?.sql ?? "";
  assert.match(claim, /last_used_step IS NULL OR last_used_step < \$2/);
  assert.equal(await store.recordMfaFailure("user-1", 900_000, 1_000_000), 3);
  assert.ok(transactionQueries.some(({ sql }) => sql.includes("pg_advisory_xact_lock")));
  await store.saveRecoveryCodes("user-1", ["hash-1", "hash-2"]);
  assert.ok(transactionQueries.some(({ sql }) => sql.includes("unnest\(\$2::text\[\]\)")));
  assert.equal(await store.countRecoveryCodes("user-1"), 2);
});

test("MFA controller validates codes, confirms enrollment, and completes a pending sign-in", async () => {
  const calls: unknown[] = [];
  const user: AuthUser = {
    id: "2b70ef6f-8b89-4a8f-8e74-3e1a07e8e8ad",
    email: "agent@example.test",
    displayName: "Agent",
    roles: ["agent"],
    teamIds: [],
  };
  const controller = new MfaController(
    {
      enroll: async (id: string, email: string) => ({ id, email, secret: "secret" }),
      generateRecoveryCodes: async () => [],
    } as never,
    {
      confirmMfa: async (id: string, code: string) => { calls.push(["confirm", id, code]); return true; },
      completeMfa: async (factor: unknown) => { calls.push(["verify", factor]); return { session: { userId: user.id } }; },
    } as never,
    { status: async () => ({ configured: true, required: true, enrolled: false }) } as never,
    { findActiveById: async () => user } as never,
  );

  await assert.rejects(controller.confirm(user.id, { code: "12x" }), BadRequestException);
  assert.deepEqual(await controller.confirm(user.id, { code: "123456" }), { recoveryCodes: [] });
  assert.deepEqual(await controller.verify({ recoveryCode: "abcd-1234" }), { mfa: "verified", user });
  assert.deepEqual(calls, [["confirm", user.id, "123456"], ["verify", { recoveryCode: "abcd-1234" }]]);
  const refused = new MfaController(
    {} as never,
    { completeMfa: async () => null } as never,
    {} as never,
    {} as never,
  );
  await assert.rejects(refused.verify({ code: "123456" }), UnauthorizedException);
});
