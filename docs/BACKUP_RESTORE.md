# Backup and restore

HelpDesk stores ticket data in PostgreSQL and uploaded files in the attachments volume. A usable backup needs both. Keep a copy of the production .env file with the backup: it contains the database password and the MFA encryption key. Treat the backup as sensitive organization data and store it somewhere access-controlled.

The commands below assume the production stack is running from its Compose directory. The setup app creates the .env file from .env.production.example, which sets the stable project name to helpdesk. Keep that file with the installation when upgrading so Docker Compose continues to use the same volumes.

## Create a backup

Stop the API and web services first so tickets, attachments, and background jobs do not change during the backup. The database service remains running. These commands restart the API and web services when the backup completes.

### macOS and Linux

Run from the directory containing compose.yaml:

~~~sh
set -euo pipefail
backup_dir="backups/$(date +%Y%m%d-%H%M%S)"
mkdir -p "$backup_dir/attachments"
api_container="$(docker compose ps -q api)"
db_container="$(docker compose ps -q database)"
test -n "$api_container"
test -n "$db_container"
cp .env "$backup_dir/.env"
trap 'docker compose start api web >/dev/null 2>&1 || true' EXIT
docker compose stop api web
docker exec "$db_container" pg_dump -U helpdesk -d helpdesk -Fc -f /tmp/helpdesk-database.dump
docker cp "$db_container:/tmp/helpdesk-database.dump" "$backup_dir/database.dump"
docker exec "$db_container" rm -f /tmp/helpdesk-database.dump
docker cp "$api_container:/var/lib/helpdesk/attachments/." "$backup_dir/attachments"
docker compose start api web
trap - EXIT
printf 'Backup created at %s\n' "$backup_dir"
~~~

### Windows PowerShell

Run from the directory containing compose.yaml:

~~~powershell
$ErrorActionPreference = "Stop"
$backupRoot = Join-Path $PWD "backups"
$backupDir = Join-Path $backupRoot (Get-Date -Format "yyyyMMdd-HHmmss")
$attachmentsDir = Join-Path $backupDir "attachments"
New-Item -ItemType Directory -Force -Path $attachmentsDir | Out-Null
$apiContainer = (docker compose ps -q api).Trim()
$dbContainer = (docker compose ps -q database).Trim()
if (-not $apiContainer -or -not $dbContainer) { throw "Start the HelpDesk stack before creating a backup." }
Copy-Item .env (Join-Path $backupDir ".env")
try {
    docker compose stop api web
    if ($LASTEXITCODE -ne 0) { throw "Could not stop the API and web services." }
    docker exec $dbContainer pg_dump -U helpdesk -d helpdesk -Fc -f /tmp/helpdesk-database.dump
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL backup failed." }
    docker cp ($dbContainer + ":/tmp/helpdesk-database.dump") (Join-Path $backupDir "database.dump")
    if ($LASTEXITCODE -ne 0) { throw "Could not copy the database backup." }
    docker exec $dbContainer rm -f /tmp/helpdesk-database.dump
    if ($LASTEXITCODE -ne 0) { throw "Could not remove the temporary database backup." }
    docker cp ($apiContainer + ":/var/lib/helpdesk/attachments/.") $attachmentsDir
    if ($LASTEXITCODE -ne 0) { throw "Could not copy the attachment files." }
}
finally {
    docker compose start api web
}
Write-Output "Backup created at $backupDir"
~~~

Copy the complete timestamped backup folder to secure storage. Do not store only the database dump; attachment records in the database refer to files in the attachments folder.

## Restore a backup

Restoring replaces the current database and attachment files. Confirm that the backup belongs to the intended organization before running these commands. Keep the existing .env file that contains the matching database password and MFA encryption key. If it was lost, restore the saved .env file into the installation directory before starting the services.

The target HelpDesk stack must be running so its database and API containers exist. The commands stop API and web access, restore PostgreSQL, replace the attachment files, repair their owner, and start the services again.

### macOS and Linux

Set backup_dir to the path of the timestamped backup folder:

~~~sh
set -euo pipefail
backup_dir="backups/20261203-120000"
test -f "$backup_dir/database.dump"
test -d "$backup_dir/attachments"
api_container="$(docker compose ps -q api)"
db_container="$(docker compose ps -q database)"
test -n "$api_container"
test -n "$db_container"
trap 'docker compose start api web >/dev/null 2>&1 || true' EXIT
docker compose stop api web
docker cp "$backup_dir/database.dump" "$db_container:/tmp/helpdesk-database.dump"
docker exec "$db_container" pg_restore --clean --if-exists --no-owner -U helpdesk -d helpdesk /tmp/helpdesk-database.dump
docker exec "$db_container" rm -f /tmp/helpdesk-database.dump
docker run --rm --volumes-from "$api_container" --user root --entrypoint sh node:24-bookworm-slim -c 'find /var/lib/helpdesk/attachments -mindepth 1 -delete'
docker cp "$backup_dir/attachments/." "$api_container:/var/lib/helpdesk/attachments/"
docker run --rm --volumes-from "$api_container" --user root --entrypoint sh node:24-bookworm-slim -c 'chown -R node:node /var/lib/helpdesk/attachments'
docker compose start api web
trap - EXIT
docker compose ps
~~~

### Windows PowerShell

Set backupDir to the path of the timestamped backup folder:

~~~powershell
$ErrorActionPreference = "Stop"
$backupDir = Join-Path $PWD "backups\20261203-120000"
$apiContainer = (docker compose ps -q api).Trim()
$dbContainer = (docker compose ps -q database).Trim()
if (-not (Test-Path (Join-Path $backupDir "database.dump")) -or -not (Test-Path (Join-Path $backupDir "attachments"))) { throw "The backup folder is incomplete." }
if (-not $apiContainer -or -not $dbContainer) { throw "Start the HelpDesk stack before restoring a backup." }
try {
    docker compose stop api web
    if ($LASTEXITCODE -ne 0) { throw "Could not stop the API and web services." }
    docker cp (Join-Path $backupDir "database.dump") ($dbContainer + ":/tmp/helpdesk-database.dump")
    if ($LASTEXITCODE -ne 0) { throw "Could not copy the database backup." }
    docker exec $dbContainer pg_restore --clean --if-exists --no-owner -U helpdesk -d helpdesk /tmp/helpdesk-database.dump
    if ($LASTEXITCODE -ne 0) { throw "PostgreSQL restore failed." }
    docker exec $dbContainer rm -f /tmp/helpdesk-database.dump
    if ($LASTEXITCODE -ne 0) { throw "Could not remove the temporary database backup." }
    docker run --rm --volumes-from $apiContainer --user root --entrypoint sh node:24-bookworm-slim -c "find /var/lib/helpdesk/attachments -mindepth 1 -delete"
    if ($LASTEXITCODE -ne 0) { throw "Could not clear the existing attachment files." }
    docker cp ((Join-Path $backupDir "attachments") + "\.") ($apiContainer + ":/var/lib/helpdesk/attachments/")
    if ($LASTEXITCODE -ne 0) { throw "Could not restore the attachment files." }
    docker run --rm --volumes-from $apiContainer --user root --entrypoint sh node:24-bookworm-slim -c "chown -R node:node /var/lib/helpdesk/attachments"
    if ($LASTEXITCODE -ne 0) { throw "Could not restore attachment ownership." }
}
finally {
    docker compose start api web
}
docker compose ps
~~~

After restoring, check that all services are healthy and sign in to verify a known ticket and its attachments. Do not run restore commands against a server whose current data must be kept.
