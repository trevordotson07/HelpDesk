# Backup and restore

HelpDesk stores ticket data in PostgreSQL and uploaded files in a separate volume. Back up both together. The backup also contains the installation's `.env` file, including credentials and the MFA encryption key. Keep the complete backup folder in access-controlled storage.

The commands below run from the folder containing `compose.yaml` and require Node.js 24 and Docker Compose. The HelpDesk stack must be running. Backups briefly stop the API and web services so database records and attachments remain consistent.

You can also open the setup app and expand **Backup and restore**. Choose an action and follow the prompts; the result and backup folder appear in the output section. The same Node.js and Docker Compose requirements apply.

Run only one backup or restore at a time. If a command is forcibly interrupted, check that no other maintenance command is running before removing the `.helpdesk-backup.lock` directory and retrying.

## Schedule automatic backups

The optional Compose backup worker creates a PostgreSQL snapshot, copies attachments and the matching `.env`, verifies SHA-256 checksums, and keeps 30 days of backups by default. It runs immediately after startup and then every 24 hours. The worker has read-only access to the attachment volume and does not expose a network port.

Set `BACKUP_INTERVAL_HOURS` and `BACKUP_RETENTION_DAYS` in `.env` if you want different values. Use `BACKUP_RETENTION_DAYS=0` to keep all backups. Start the optional worker with:

```sh
docker compose --profile scheduled-backups up -d backup
```

Check its latest result with `docker compose logs --tail=30 backup`. The files live in the `backup_data` Docker volume. To copy them to a host folder before moving them to another storage system, run:

```sh
mkdir -p backups
docker compose cp backup:/var/lib/helpdesk/backups/. ./backups/
```

The worker and the primary server use the same storage device by default. Copy backups to a different disk or server for protection against host or disk failure. Each backup contains `.env` credentials, so keep it private.

To restore a scheduled backup, copy the chosen backup folder to the host, then use the verified restore steps below:

```sh
docker compose cp backup:/var/lib/helpdesk/backups/2026-01-01T00-00-00-000Z ./backups/
node scripts/backup.mjs verify ./backups/2026-01-01T00-00-00-000Z
node scripts/backup.mjs restore ./backups/2026-01-01T00-00-00-000Z --replace-current-data
```

## Create a backup

```sh
node scripts/backup.mjs create
```

The command prints the new folder under `backups/`. It checks the copied files against a SHA-256 manifest before restarting the app. You can supply a different destination as the final argument. Copy the entire folder to secure storage.

## Verify a backup

```sh
node scripts/backup.mjs verify backups/FOLDER
```

Replace `backups/FOLDER` with the backup folder. This checks for missing or changed files. Periodically rehearse restoring into a separate installation to confirm that the backup can be used.

## Restore a backup

Restoring replaces the current database and attachments. First preserve a current backup, verify the intended source folder, and confirm the installation uses the same MFA encryption key as the backup.

```sh
node scripts/backup.mjs restore backups/FOLDER --replace-current-data
```

The restore verifies the backup before stopping access. If a restore fails after it starts, the API and web services remain stopped so incomplete data is not exposed. After a successful restore, sign in and check a known ticket and its attachments. Never restore over data that must be kept without first preserving it.
