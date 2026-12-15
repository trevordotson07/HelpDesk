import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { chmod, rename, cp, lstat, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createReadStream } from "node:fs";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";

const execFileAsync = promisify(execFile);
const backupRoot = process.env.BACKUP_DIRECTORY || "/var/lib/helpdesk/backups";
const attachmentRoot = process.env.ATTACHMENT_SOURCE || "/var/lib/helpdesk/attachments";
const environmentFile = process.env.HELPDESK_ENV_FILE || "/run/helpdesk/.env";
const intervalHours = positiveInteger(process.env.BACKUP_INTERVAL_HOURS, 24, 8760);
const retentionDays = positiveInteger(process.env.BACKUP_RETENTION_DAYS, 30, 3650, true);

async function loadInstallationEnvironment() {
  const info = await lstat(environmentFile);
  if (!info.isFile() || info.isSymbolicLink()) throw new Error("The installation environment file is unavailable.");
  const contents = await readFile(environmentFile);

  // Compose may create .env as root-owned mode 0600. Read it at startup, then
  // drop to the image's unprivileged node account before touching data volumes.
  if (process.getuid?.() === 0) {
    process.setgroups([]);
    process.setgid("node");
    process.setuid("node");
  }
  return contents;
}

const statusRoot = process.env.BACKUP_STATUS_DIR || "/var/lib/helpdesk/backup-status";
const installationEnvironment = await loadInstallationEnvironment();

function positiveInteger(value, fallback, maximum, allowZero = false) {
  if (value === undefined || value === "") return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < (allowZero ? 0 : 1) || number > maximum) throw new Error("Backup interval and retention must be valid whole numbers.");
  return number;
}

async function hashes(root, current = root) {
  const result = {};
  for (const entry of await readdir(current, { withFileTypes: true })) {
    const path = join(current, entry.name);
    if (entry.isSymbolicLink()) throw new Error("Scheduled backup found a symbolic link and stopped for safety.");
    if (entry.isDirectory()) Object.assign(result, await hashes(root, path));
    else if (entry.isFile() && path.slice(root.length + 1) !== "manifest.json") {
      const digest = createHash("sha256");
      for await (const chunk of createReadStream(path)) digest.update(chunk);
      result[path.slice(root.length + 1)] = digest.digest("hex");
    } else throw new Error("Scheduled backup found an unsupported filesystem entry.");
  }
  return result;
}

async function createBackup() {
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = join(backupRoot, timestamp);
  await mkdir(backupRoot, { recursive: true, mode: 0o700 });
  await mkdir(destination, { mode: 0o700 });
  const attachmentDestination = join(destination, "attachments");
  await mkdir(attachmentDestination, { mode: 0o700 });
  try {
    const attachmentStat = await lstat(attachmentRoot);
    if (!attachmentStat.isDirectory() || attachmentStat.isSymbolicLink()) throw new Error("The attachment storage folder is unavailable.");
    await writeFile(join(destination, ".env"), installationEnvironment, { mode: 0o600, flag: "wx" });
    await chmod(join(destination, ".env"), 0o600);
    await execFileAsync("pg_dump", ["--format=custom", "--no-owner", "--no-privileges", "--file", join(destination, "database.dump")], {
      env: { ...process.env, PGHOST: process.env.PGHOST || "database", PGPORT: process.env.PGPORT || "5432", PGUSER: process.env.PGUSER || "helpdesk", PGDATABASE: process.env.PGDATABASE || "helpdesk" },
      timeout: 60 * 60 * 1000,
      maxBuffer: 1024 * 1024,
    });
    for (const entry of await readdir(attachmentRoot)) {
      await cp(join(attachmentRoot, entry), join(attachmentDestination, entry), { recursive: true, force: false, errorOnExist: false, dereference: false, preserveTimestamps: true });
    }
    const manifest = await hashes(destination);
    await writeFile(join(destination, "manifest.json"), JSON.stringify(manifest, null, 2), { mode: 0o600, flag: "wx" });
    await chmod(destination, 0o700);
    if (!manifest["database.dump"] || !manifest[".env"]) throw new Error("Scheduled backup is incomplete.");
    console.info(`Backup completed and verified: ${timestamp}`);
    return Object.values(manifest).length;
  } catch (error) {
    await rm(destination, { recursive: true, force: true });
    throw error;
  }
}

async function removeExpiredBackups() {
  if (retentionDays <= 0) return;
  const cutoff = Date.now() - retentionDays * 86400000;
  for (const name of await readdir(backupRoot)) {
    if (!/^\d{4}-\d{2}-\d{2}T/.test(name)) continue;
    const path = join(backupRoot, name);
    const info = await lstat(path);
    if (info.isDirectory() && !info.isSymbolicLink() && info.mtimeMs < cutoff) await rm(path, { recursive: true, force: false });
  }
}

await mkdir(backupRoot, { recursive: true, mode: 0o700 });
const started = Date.now();
let result;
try {
  const files = await createBackup();
  result = { status: "ok", files, latestSnapshotAt: new Date().toISOString() };
  await removeExpiredBackups().catch(() => console.error("Backup retention cleanup failed."));
} catch (error) {
  console.error("Scheduled backup failed", error);
  const previous = await readFile(join(statusRoot, ".last-result.json"), "utf8").then(JSON.parse).catch(() => null);
  result = { status: "failed", latestSnapshotAt: previous?.latestSnapshotAt ?? null };
}
const pending = join(statusRoot, ".pending");
await writeFile(pending, JSON.stringify({ ...result, durationMs: Date.now() - started,
  checkedAt: new Date().toISOString(), intervalHours }), { mode: 0o600 });
await rename(pending, join(statusRoot, ".last-result.json"));
// Compose restarts this one-shot worker after the interval, reopening the environment before dropping privileges.
for (let hour = 0; hour < intervalHours; hour++) await delay(3600000);
