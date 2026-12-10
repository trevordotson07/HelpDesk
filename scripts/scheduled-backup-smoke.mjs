import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));
const baseUrl = (process.env.HELPDESK_SMOKE_BASE_URL ?? "http://127.0.0.1:8080").replace(/\/$/, "");
function compose(...args) {
  return execFileSync("docker", ["compose", ...args], { cwd: repositoryRoot, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

const staging = mkdtempSync(join(tmpdir(), "helpdesk-scheduled-backup-"));
try {
  let timestamp;
  let latestLogs = "";
  for (let attempt = 0; attempt < 180; attempt += 1) {
    latestLogs = compose("logs", "--no-color", "backup");
    timestamp = latestLogs.match(/Backup completed and verified: ([^\r\n]+)/)?.[1];
    if (timestamp) break;
    await delay(1000);
  }
  assert.ok(timestamp, `Scheduled backup did not finish within 180 seconds. Logs:\n${latestLogs}`);
  compose("cp", `backup:/var/lib/helpdesk/backups/${timestamp}`, staging);
  const copied = readdirSync(staging);
  assert.deepEqual(copied, [timestamp], "The scheduled backup should be copied as one complete directory.");
  const backupPath = join(staging, timestamp);
  execFileSync("node", ["scripts/backup.mjs", "verify", backupPath], { cwd: repositoryRoot, encoding: "utf8", stdio: "inherit" });

  const ticketId = compose("exec", "-T", "database", "psql", "-U", "helpdesk", "-d", "helpdesk", "-Atc", "SELECT id::text FROM tickets WHERE title='Compose smoke equipment request' ORDER BY created_at DESC LIMIT 1").trim();
  assert.match(ticketId, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "The Compose smoke ticket should exist in the scheduled backup source.");
  const attachmentKey = compose("exec", "-T", "database", "psql", "-U", "helpdesk", "-d", "helpdesk", "-Atc", `SELECT storage_key FROM ticket_attachments WHERE ticket_id='${ticketId}' ORDER BY created_at DESC LIMIT 1`).trim();
  assert.match(attachmentKey, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, "The Compose smoke attachment should exist in the scheduled backup source.");
  compose("exec", "-T", "database", "psql", "-v", "ON_ERROR_STOP=1", "-U", "helpdesk", "-d", "helpdesk", "-c", `UPDATE tickets SET title='Scheduled backup restore rehearsal mutation' WHERE id='${ticketId}'`);
  execFileSync("node", ["scripts/backup.mjs", "restore", backupPath, "--replace-current-data"], { cwd: repositoryRoot, encoding: "utf8", stdio: "inherit" });

  let ready = false;
  for (let attempt = 0; attempt < 120; attempt += 1) {
    try {
      const response = await fetch(new URL("/api/health/ready", baseUrl), { signal: AbortSignal.timeout(3_000) });
      if (response.ok) { ready = true; break; }
    } catch { /* Wait for the restored API to start. */ }
    await delay(1_000);
  }
  assert.ok(ready, "HelpDesk should become healthy after the scheduled backup restore.");
  const restoredTitle = compose("exec", "-T", "database", "psql", "-U", "helpdesk", "-d", "helpdesk", "-Atc", `SELECT title FROM tickets WHERE id='${ticketId}'`).trim();
  assert.equal(restoredTitle, "Compose smoke equipment request", "The scheduled backup should restore the pre-mutation ticket.");
  const restoredAttachment = compose("exec", "-T", "api", "cat", `/var/lib/helpdesk/attachments/${attachmentKey}`);
  assert.equal(restoredAttachment, "HelpDesk Compose persistence smoke attachment.", "The scheduled backup should restore attachment contents.");
  console.log(`Scheduled backup restore rehearsal passed: ${timestamp} restored the PostgreSQL ticket and attachment and matched its SHA-256 manifest.`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
