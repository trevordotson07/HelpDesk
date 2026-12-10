import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";
import { readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const baseUrl = (process.env.HELPDESK_SMOKE_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
const setupToken = process.env.SETUP_TOKEN;
assert.ok(setupToken, "SETUP_TOKEN must be available to the Compose smoke test.");

async function request(method, path, { cookie, json, form, crossOrigin = false } = {}) {
  const headers = {};
  if (cookie) headers.cookie = cookie;
  if (method !== "GET" && method !== "HEAD") {
    headers.origin = crossOrigin ? "https://attacker.invalid" : baseUrl;
    headers["sec-fetch-site"] = crossOrigin ? "cross-site" : "same-origin";
  }

  let body;
  if (json !== undefined) {
    headers["content-type"] = "application/json";
    body = JSON.stringify(json);
  } else if (form !== undefined) {
    body = form;
  }

  const response = await fetch(new URL(path, baseUrl), {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch {
    // Binary and plain-text responses are validated by their caller.
  }
  return { response, text, payload };
}

function requireStatus(result, expectedStatus, label) {
  assert.equal(
    result.response.status,
    expectedStatus,
    `${label}: expected HTTP ${expectedStatus}, received ${result.response.status}: ${result.text}`,
  );
}

async function waitForHttpReady(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let lastState = "no response";
  while (Date.now() < deadline) {
    try {
      const [web, api] = await Promise.all([
        fetch(new URL("/healthz", baseUrl), { signal: AbortSignal.timeout(3_000) }),
        fetch(new URL("/api/health/ready", baseUrl), { signal: AbortSignal.timeout(3_000) }),
      ]);
      if (web.ok && api.ok) return;
      lastState = `web=${web.status}, api=${api.status}`;
    } catch (error) {
      lastState = error instanceof Error ? error.message : String(error);
    }
    await sleep(2_000);
  }
  throw new Error(`HelpDesk did not become ready within ${timeoutMs}ms (${lastState}).`);
}

function compose(...args) {
  return execFileSync("docker", ["compose", ...args], {
    cwd: repositoryRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

async function waitForDatabase(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      execFileSync("docker", ["compose", "exec", "-T", "database", "pg_isready", "-U", "helpdesk", "-d", "helpdesk"], {
        cwd: repositoryRoot,
        stdio: "ignore",
      });
      return;
    } catch {
      await sleep(2_000);
    }
  }
  throw new Error(`PostgreSQL did not become ready within ${timeoutMs}ms.`);
}

function verifyMigrations() {
  const output = compose(
    "exec", "-T", "database", "psql", "-U", "helpdesk", "-d", "helpdesk", "-Atc",
    "SELECT migration_id FROM helpdesk_schema_migrations ORDER BY migration_id",
  );
  const migrations = output.trim().split(/\r?\n/);
  const expected = readdirSync(join(repositoryRoot, "apps/api/migrations")).filter((name) => name.endsWith(".sql")).sort();
  assert.deepEqual(migrations, expected, "Every application migration should be present and applied in order.");
}

await waitForHttpReady(180_000);

const rejectedSetup = await request("POST", "/api/setup/bootstrap", {
  crossOrigin: true,
  json: {},
});
requireStatus(rejectedSetup, 403, "Cross-origin first-admin setup");

const email = `compose-smoke-${process.pid}@example.test`;
const bootstrap = await request("POST", "/api/setup/bootstrap", {
  json: {
    organizationName: "Compose Smoke Test",
    displayName: "CI Administrator",
    email,
    password: "temporary-ci-password-2026",
    setupToken,
  },
});
requireStatus(bootstrap, 200, "First-admin setup");

const setCookies = bootstrap.response.headers.getSetCookie?.() ?? [bootstrap.response.headers.get("set-cookie") ?? ""];
const cookie = setCookies.map((value) => value.split(";", 1)[0]).filter(Boolean).join("; ");
assert.ok(cookie, "First-admin setup did not issue a session cookie.");

const identity = await request("GET", "/api/auth/me", { cookie });
requireStatus(identity, 200, "Authenticated session");
assert.equal(identity.payload?.user?.email, email);

const darkTheme = await request("PATCH", "/api/auth/theme-preference", {
  cookie,
  json: { themePreference: "dark" },
});
requireStatus(darkTheme, 200, "Dark theme preference");
assert.equal(darkTheme.payload?.themePreference, "dark");
const darkIdentity = await request("GET", "/api/auth/me", { cookie });
requireStatus(darkIdentity, 200, "Dark theme preference persistence");
assert.equal(darkIdentity.payload?.user?.themePreference, "dark");

const organizationTheme = await request("PATCH", "/api/auth/theme-preference", {
  cookie,
  json: { themePreference: "organization" },
});
requireStatus(organizationTheme, 200, "Organization default theme preference");
assert.equal(organizationTheme.payload?.themePreference, "organization");

const sharedReply = await request("POST", "/api/saved-replies", {
  cookie,
  json: { name: "Compose shared reply", body: "Hi {{requester_name}}, ticket {{ticket_number}} is being reviewed.", visibility: "public" },
});
requireStatus(sharedReply, 201, "Shared saved reply creation");
assert.equal(sharedReply.payload?.reply?.scope, "organization");
assert.equal(sharedReply.payload?.reply?.visibility, "public");

const internalReply = await request("POST", "/api/saved-replies", {
  cookie,
  json: { name: "Compose staff note", body: "Follow up with {{team_name}}.", visibility: "internal" },
});
requireStatus(internalReply, 201, "Internal saved reply creation");
assert.equal(internalReply.payload?.reply?.visibility, "internal");

const personalReply = await request("POST", "/api/saved-replies/mine", {
  cookie,
  json: { name: "Compose personal reply", body: "Update for {{ticket_title}}.", visibility: "public" },
});
requireStatus(personalReply, 201, "Personal saved reply creation");
assert.equal(personalReply.payload?.reply?.scope, "personal");

const savedReplies = await request("GET", "/api/saved-replies", { cookie });
requireStatus(savedReplies, 200, "Saved reply library");
assert.ok(savedReplies.payload?.replies?.some((reply) => reply.id === sharedReply.payload?.reply?.id));
assert.ok(savedReplies.payload?.replies?.some((reply) => reply.id === internalReply.payload?.reply?.id));
assert.ok(savedReplies.payload?.replies?.some((reply) => reply.id === personalReply.payload?.reply?.id));

const created = await request("POST", "/api/tickets", {
  cookie,
  json: {
    workspace: "admin",
    title: "Compose smoke equipment request",
    description: "Validate the ticket path through the production web proxy.",
    categoryKey: "equipment_request",
    priorityKey: "normal",
    customFields: {
      itemName: "Laptop",
      quantity: 1,
      businessReason: "Exercise persistent Compose storage.",
    },
  },
});
requireStatus(created, 201, "Ticket creation");
const ticket = created.payload?.ticket;
assert.ok(ticket?.id, "Ticket creation did not return an ID.");
assert.equal(ticket.teamKey, "it-support");

const commentBody = "Compose smoke reply survives restart.";
const comment = await request("POST", `/api/tickets/${ticket.id}/comments`, {
  cookie,
  json: { workspace: "admin", body: commentBody, isInternal: false },
});
requireStatus(comment, 201, "Ticket reply");

const attachmentText = "HelpDesk Compose persistence smoke attachment.";
const form = new FormData();
form.append("workspace", "admin");
form.append("files", new Blob([attachmentText], { type: "text/plain" }), "compose-smoke.txt");
const uploaded = await request("POST", `/api/tickets/${ticket.id}/attachments`, { cookie, form });
requireStatus(uploaded, 201, "Ticket attachment upload");
const attachmentId = uploaded.payload?.attachments?.[0]?.id;
assert.ok(attachmentId, "Attachment upload did not return an ID.");

const resolved = await request("PATCH", `/api/tickets/${ticket.id}/status`, {
  cookie,
  json: { workspace: "admin", statusKey: "resolved" },
});
requireStatus(resolved, 200, "Ticket resolution");
assert.equal(resolved.payload?.ticket?.statusGroup, "resolved");
verifyMigrations();

compose("restart", "database");
await waitForDatabase(60_000);
compose("restart", "api", "web");
await waitForHttpReady(120_000);
verifyMigrations();

const restoredIdentity = await request("GET", "/api/auth/me", { cookie });
requireStatus(restoredIdentity, 200, "Session after service restart");
assert.equal(restoredIdentity.payload?.user?.email, email);
assert.equal(restoredIdentity.payload?.user?.themePreference, "organization");

const restoredTicket = await request("GET", `/api/tickets/${ticket.id}?workspace=admin`, { cookie });
requireStatus(restoredTicket, 200, "Ticket after service restart");
assert.equal(restoredTicket.payload?.ticket?.statusGroup, "resolved");
assert.ok(restoredTicket.payload?.ticket?.comments?.some((item) => item.body === commentBody));

const download = await request("GET", `/api/tickets/${ticket.id}/attachments/${attachmentId}?workspace=admin`, { cookie });
requireStatus(download, 200, "Attachment after service restart");
assert.equal(download.text, attachmentText);

const backupDirectory = join(tmpdir(), `helpdesk-compose-restore-${process.pid}-${Date.now()}`);
try {
  execFileSync("node", ["scripts/backup.mjs", "create", backupDirectory], { cwd: repositoryRoot, encoding: "utf8", stdio: "inherit" });
  compose("exec", "-T", "database", "psql", "-v", "ON_ERROR_STOP=1", "-U", "helpdesk", "-d", "helpdesk", "-c", `UPDATE tickets SET title='Restore rehearsal mutation' WHERE id='${ticket.id}'`);
  execFileSync("node", ["scripts/backup.mjs", "restore", backupDirectory, "--replace-current-data"], { cwd: repositoryRoot, encoding: "utf8", stdio: "inherit" });
  await waitForHttpReady(120_000);
  const rehearsedTicket = await request("GET", `/api/tickets/${ticket.id}?workspace=admin`, { cookie });
  requireStatus(rehearsedTicket, 200, "Ticket after backup restore rehearsal");
  assert.equal(rehearsedTicket.payload?.ticket?.title, "Compose smoke equipment request");
  const rehearsedAttachment = await request("GET", `/api/tickets/${ticket.id}/attachments/${attachmentId}?workspace=admin`, { cookie });
  requireStatus(rehearsedAttachment, 200, "Attachment after backup restore rehearsal");
  assert.equal(rehearsedAttachment.text, attachmentText);
} finally {
  rmSync(backupDirectory, { recursive: true, force: true });
}

console.log("Compose smoke passed: first-admin setup, sessions, appearance, saved replies, ticket replies, attachments, service restarts, and verified backup/restore recovery.");
