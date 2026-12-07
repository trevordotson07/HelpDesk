import assert from "node:assert/strict";
import test from "node:test";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { AuthUser } from "../src/auth/auth.types.js";
import { AuthController } from "../src/auth/auth.controller.js";

const currentUser: AuthUser = {
  id: "4a6c88d0-8bb0-4bf3-9d7a-c9b6a3b22d10",
  email: "admin@example.test",
  displayName: "Admin",
  roles: ["admin"],
  teamIds: [],
};
const targetUser: AuthUser = {
  id: "6f602a25-8db1-4b46-a45c-77b773e98528",
  email: "agent@example.test",
  displayName: "Agent",
  roles: ["agent"],
  teamIds: [],
};

const currentSession = {
  id: "current-session-id",
  userId: currentUser.id,
  createdAt: new Date("2026-12-05T12:00:00Z"),
  expiresAt: new Date("2027-01-05T12:00:00Z"),
  lastActiveAt: new Date("2026-12-05T12:00:00Z"),
  mfa: "verified" as const,
  metadata: { method: "password" },
};
const savedTargetSession = {
  ...currentSession,
  id: "saved-target-session-id",
  userId: targetUser.id,
  metadata: { method: "password", device: "browser" },
};

function createHarness(options: { savedTarget?: typeof savedTargetSession; requireMfaEnrollment?: boolean } = {}) {
  const cookieWrites: string[] = [];
  const created: { userId: string; options: unknown }[] = [];
  const revoked: { id: string; options?: unknown }[] = [];
  const signedIn: string[] = [];
  const validations = new Map<string, typeof currentSession>([
    ["current-token", currentSession],
    ...(options.savedTarget ? [["saved-target-token", options.savedTarget] as [string, typeof currentSession]] : []),
  ]);
  const sessions = {
    tokenFrom: () => "current-token",
    validate: async (token?: string) => token ? validations.get(token) : undefined,
    create: async (userId: string, sessionOptions: unknown) => {
      created.push({ userId, options: sessionOptions });
      return { cookie: `helpdesk_session=issued-${userId}; Path=/; HttpOnly; SameSite=Lax` };
    },
    revoke: async (id: string, revokeOptions?: unknown) => { revoked.push({ id, options: revokeOptions }); },
    clearCookie: () => "helpdesk_session=; Path=/; HttpOnly; Max-Age=0; SameSite=Lax",
  };
  const auth = { markSignedIn: async (userId: string) => { signedIn.push(userId); } };
  const mfaPolicy = { requiresEnrollment: async () => options.requireMfaEnrollment ?? false };
  const users = { findActiveById: async (userId: string) => userId === targetUser.id ? targetUser : null };
  const controller = new AuthController(
    auth as never,
    {} as never,
    {} as never,
    {} as never,
    mfaPolicy as never,
    sessions as never,
    users as never,
  );
  const response = { appendHeader: (name: string, value: string) => {
    assert.equal(name, "Set-Cookie");
    cookieWrites.push(value);
  } };
  return { controller, sessions, response, cookieWrites, created, revoked, signedIn };
}

test("switching accounts preserves the current session and issues the saved account session", async () => {
  const harness = createHarness({ savedTarget: savedTargetSession });
  const request = { headers: { cookie: `helpdesk_account_${targetUser.id}=saved-target-token` } };

  const result = await harness.controller.switchAccount(currentUser, { userId: targetUser.id }, request, harness.response);

  assert.deepEqual(result, { user: targetUser });
  assert.deepEqual(harness.created, [
    { userId: currentUser.id, options: { mfa: "verified", metadata: currentSession.metadata } },
    { userId: targetUser.id, options: { mfa: "verified", metadata: savedTargetSession.metadata } },
  ]);
  assert.deepEqual(harness.revoked, [{ id: currentSession.id, options: { userId: currentUser.id } }]);
  assert.deepEqual(harness.signedIn, [targetUser.id]);
  assert.equal(harness.cookieWrites.length, 2);
  assert.match(harness.cookieWrites[0] ?? "", new RegExp(`^helpdesk_account_${currentUser.id}=issued-${currentUser.id};`));
  assert.match(harness.cookieWrites[1] ?? "", new RegExp(`^helpdesk_session=issued-${targetUser.id};`));
});

test("switching away from an account removed from quick switching does not save it again", async () => {
  const harness = createHarness({ savedTarget: savedTargetSession });
  const request = { headers: { cookie: `helpdesk_account_${targetUser.id}=saved-target-token` } };

  const result = await harness.controller.switchAccount(currentUser, {
    userId: targetUser.id,
    rememberCurrentAccount: false,
  }, request, harness.response);

  assert.deepEqual(result, { user: targetUser });
  assert.deepEqual(harness.created, [{ userId: targetUser.id, options: { mfa: "verified", metadata: savedTargetSession.metadata } }]);
  assert.deepEqual(harness.revoked, [{ id: currentSession.id, options: { userId: currentUser.id } }]);
  assert.equal(harness.cookieWrites.length, 2);
  assert.match(harness.cookieWrites[0] ?? "", new RegExp(`^helpdesk_account_${currentUser.id}=;`));
  assert.match(harness.cookieWrites[0] ?? "", /Max-Age=0/);
  assert.match(harness.cookieWrites[1] ?? "", new RegExp(`^helpdesk_session=issued-${targetUser.id};`));
});

test("an expired saved account cannot switch or revoke the active session", async () => {
  const harness = createHarness();
  const request = { headers: { cookie: `helpdesk_account_${targetUser.id}=expired-token` } };

  await assert.rejects(
    harness.controller.switchAccount(currentUser, { userId: targetUser.id }, request, harness.response),
    UnauthorizedException,
  );
  assert.deepEqual(harness.created, []);
  assert.deepEqual(harness.revoked, []);
  assert.deepEqual(harness.cookieWrites, []);
});

test("account switching requires MFA enrollment to be complete for the saved account", async () => {
  const harness = createHarness({ savedTarget: savedTargetSession, requireMfaEnrollment: true });
  const request = { headers: { cookie: `helpdesk_account_${targetUser.id}=saved-target-token` } };

  await assert.rejects(
    harness.controller.switchAccount(currentUser, { userId: targetUser.id }, request, harness.response),
    UnauthorizedException,
  );
  assert.deepEqual(harness.created, []);
  assert.deepEqual(harness.revoked, []);
});

test("forgetting an account revokes only its saved session and clears its cookie", async () => {
  const harness = createHarness({ savedTarget: savedTargetSession });
  const request = { headers: { cookie: `helpdesk_account_${targetUser.id}=saved-target-token` } };

  assert.deepEqual(
    await harness.controller.forgetSavedAccount(currentUser, { userId: targetUser.id }, request, harness.response),
    { success: true },
  );
  assert.deepEqual(harness.revoked, [{ id: savedTargetSession.id, options: { userId: targetUser.id } }]);
  assert.equal(harness.cookieWrites.length, 1);
  assert.match(harness.cookieWrites[0] ?? "", new RegExp(`^helpdesk_account_${targetUser.id}=;`));
  assert.match(harness.cookieWrites[0] ?? "", /Max-Age=0/);
});

test("remembering the active account creates a browser-only session cookie", async () => {
  const harness = createHarness();
  const request = { headers: { cookie: "" } };

  const result = await harness.controller.rememberCurrentAccount(currentUser, request, harness.response);

  assert.deepEqual(result, { user: { id: currentUser.id, email: currentUser.email, displayName: currentUser.displayName } });
  assert.deepEqual(harness.created, [{ userId: currentUser.id, options: { mfa: "verified", metadata: currentSession.metadata } }]);
  assert.match(harness.cookieWrites[0] ?? "", new RegExp(`^helpdesk_account_${currentUser.id}=issued-${currentUser.id};`));
});

test("account switching rejects malformed account identifiers", async () => {
  const harness = createHarness();

  await assert.rejects(
    harness.controller.switchAccount(currentUser, { userId: "not-a-user-id" }, { headers: {} }, harness.response),
    BadRequestException,
  );
  assert.deepEqual(harness.created, []);
  assert.deepEqual(harness.revoked, []);
});
