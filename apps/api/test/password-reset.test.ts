import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { PasswordResetService, parseCompletePasswordReset, parseRequestPasswordReset } from "../src/auth/password-reset.service.js";
import type { DatabaseService } from "../src/database/database.service.js";

const resetToken = "R".repeat(43);
const userId = "8402db82-5bf6-4cbd-97e1-36641197635a";
const genericMessage = "If an active account with that email exists and email delivery is configured, a reset link will be sent.";

test("password reset inputs normalize email and bound the token and new password", () => {
  assert.deepEqual(parseRequestPasswordReset({ email: "  JANE@Example.test  " }), { email: "jane@example.test" });
  assert.deepEqual(parseCompletePasswordReset({ token: resetToken, password: "A-long-password-phrase1!" }), {
    token: resetToken,
    password: "A-long-password-phrase1!",
  });
  assert.throws(() => parseRequestPasswordReset({ email: "bad" }), BadRequestException);
  assert.throws(() => parseCompletePasswordReset({ token: "short", password: "A-long-password-phrase1!" }), UnauthorizedException);
  assert.throws(() => parseCompletePasswordReset({ token: resetToken, password: "short" }), /at least 12 characters/i);
});

test("reset requests use one generic response when SMTP is off or the account is unknown", async () => {
  let databaseCalls = 0;
  const noSmtp = new PasswordResetService(
    { query: async () => { databaseCalls += 1; return { rows: [], rowCount: 0 }; } } as unknown as DatabaseService,
    {} as never,
    { isConfigured: false } as never,
    {} as never,
  );
  const unknown = new PasswordResetService(
    { query: async () => { databaseCalls += 1; return { rows: [], rowCount: 0 }; } } as unknown as DatabaseService,
    {} as never,
    { isConfigured: true } as never,
    {} as never,
  );

  assert.deepEqual(await noSmtp.request("jane@example.test"), { message: genericMessage });
  assert.deepEqual(await unknown.request("jane@example.test"), { message: genericMessage });
  assert.equal(databaseCalls, 1);
});

test("active accounts receive a hashed, single-use reset link using the configured app URL", async () => {
  const writes: { sql: string; values: unknown[] }[] = [];
  const mail: { to: string; subject: string; text: string }[] = [];
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      writes.push({ sql, values });
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async (sql: string) => sql.includes("FROM users")
      ? { rows: [{ id: userId, email: "jane@example.test", display_name: "Jane Doe" }], rowCount: 1 }
      : sql.includes("FROM organizations") ? { rows: [{ name: "Northstar Studio" }], rowCount: 1 }
        : { rows: [], rowCount: 0 },
  } as unknown as DatabaseService;
  const service = new PasswordResetService(
    database,
    {} as never,
    { isConfigured: true, send: async (message: (typeof mail)[number]) => { mail.push(message); } } as never,
    { get: async () => ({ appBaseUrl: "https://support.example.test/base" }) } as never,
  );

  assert.deepEqual(await service.request("jane@example.test"), { message: genericMessage });
  assert.equal(mail.length, 1);
  assert.equal(mail[0]?.to, "jane@example.test");
  assert.match(mail[0]?.subject ?? "", /Northstar Studio/);
  const link = new URL(mail[0]?.text.match(/https:\/\/support\.example\.test\/\?passwordReset=[^\s]+/)?.[0] ?? "https://missing.example.test");
  const rawToken = link.searchParams.get("passwordReset");
  assert.match(rawToken ?? "", /^[A-Za-z0-9_-]{43}$/);
  const insert = writes.find((query) => query.sql.includes("INSERT INTO password_reset_tokens"));
  assert.equal(insert?.values[0], userId);
  assert.equal(insert?.values[1], createHash("sha256").update(rawToken ?? "").digest("hex"));
  assert.notEqual(insert?.values[1], rawToken);
  assert.match(insert?.sql ?? "", /make_interval\(mins => \$3\)/);
  assert.ok(writes.some((query) => query.sql.includes("UPDATE password_reset_tokens SET invalidated_at")));
});

test("delivery failure invalidates the pending reset token and keeps the response generic", async () => {
  const writes: string[] = [];
  const client = { query: async (sql: string) => { writes.push(sql); return { rows: [], rowCount: 1 }; } };
  const database = {
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
    query: async (sql: string) => {
      writes.push(sql);
      if (sql.includes("FROM users")) return { rows: [{ id: userId, email: "jane@example.test", display_name: "Jane" }], rowCount: 1 };
      if (sql.includes("FROM organizations")) return { rows: [{ name: "Northstar" }], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  } as unknown as DatabaseService;
  const service = new PasswordResetService(
    database,
    {} as never,
    { isConfigured: true, send: async () => { throw new Error("SMTP unavailable"); } } as never,
    { get: async () => ({ appBaseUrl: "https://support.example.test" }) } as never,
  );

  assert.deepEqual(await service.request("jane@example.test"), { message: genericMessage });
  assert.ok(writes.some((sql) => sql.includes("UPDATE password_reset_tokens SET invalidated_at")));
});

test("password reset updates the credential, verifies email, and revokes existing sessions", async () => {
  const statements: { sql: string; values: unknown[] }[] = [];
  let hashedPassword = "";
  const client = {
    query: async (sql: string, values: unknown[] = []) => {
      statements.push({ sql, values });
      if (sql.includes("FROM password_reset_tokens") && sql.includes("FOR UPDATE")) return { rows: [{ id: "reset-id", user_id: userId }], rowCount: 1 };
      if (sql.includes("UPDATE users")) return { rows: [], rowCount: 1 };
      return { rows: [], rowCount: 1 };
    },
  };
  const database = {
    query: async () => ({ rows: [{ id: "reset-id" }], rowCount: 1 }),
    transaction: async (operation: (transactionClient: typeof client) => Promise<unknown>) => operation(client),
  } as unknown as DatabaseService;
  const service = new PasswordResetService(
    database,
    { hash: async (password: string) => { hashedPassword = password; return `hash:${password}`; } } as never,
    {} as never,
    {} as never,
  );

  await service.complete({ token: resetToken, password: "Another-long-password1!" });
  assert.equal(hashedPassword, "Another-long-password1!");
  const passwordUpdate = statements.find((statement) => statement.sql.includes("UPDATE users"));
  assert.deepEqual(passwordUpdate?.values, [userId, "hash:Another-long-password1!"]);
  assert.match(passwordUpdate?.sql ?? "", /must_change_password = false, email_verified = true/);
  assert.ok(statements.some((statement) => statement.sql.includes("DELETE FROM user_sessions") && statement.values[0] === userId));
  assert.ok(statements.some((statement) => statement.sql.includes("UPDATE password_reset_tokens SET used_at")));
});

test("invalid reset tokens are rejected before hashing", async () => {
  let hashed = false;
  const service = new PasswordResetService(
    { query: async () => ({ rows: [], rowCount: 0 }) } as unknown as DatabaseService,
    { hash: async () => { hashed = true; return "hash"; } } as never,
    {} as never,
    {} as never,
  );

  await assert.rejects(service.complete({ token: resetToken, password: "Another-long-password1!" }), UnauthorizedException);
  assert.equal(hashed, false);
});
