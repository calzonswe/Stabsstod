#!/usr/bin/env bash
# restore.sh — operations (A3).
#
# Restores a backup produced by scripts/backup.sh.
#
#   scripts/restore.sh [--yes] [backup-dir]
#
# Without a directory, the newest backup under data/backups/ is used.
# Without --yes you must type "yes" to confirm: THIS REPLACES the current
# database and attachments.
#
# Targets the live stack by default. To target another compose project (the
# restore drill does this), set COMPOSE_PROJECT (project name) and, if needed,
# COMPOSE_FILE (compose file); both are standard docker compose settings.
#
# Order: db up -> api stopped -> attachments swapped -> database dropped and
# recreated from the dump -> api started (migrations run) -> health check.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

PG_USER="postgres"
YES=0
BACKUP=""
for a in "$@"; do
  case "$a" in
    --yes) YES=1 ;;
    *) BACKUP="$a" ;;
  esac
done

if [ -n "${COMPOSE_PROJECT:-}" ]; then
  export COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT"
fi
TARGET="${COMPOSE_PROJECT_NAME:-stabsstod (live)}"

fail() {
  echo "RESTORE FAILED: $*" >&2
  exit 1
}

# Any unexpected error after the work has started says which step broke, so
# a half-finished restore is never silent (final review M6).
STEP="checking the backup"
trap 'echo "RESTORE FAILED at step: $STEP. The stack may be half-restored: fix the problem and run scripts/restore.sh again. Logs: docker compose logs db api" >&2' ERR

if [ -z "$BACKUP" ]; then
  BACKUP="$(ls -1 data/backups 2>/dev/null | grep -E '^[0-9]{8}-[0-9]{6}$' | sort | tail -1 || true)"
  [ -z "$BACKUP" ] || BACKUP="data/backups/$BACKUP"
fi
[ -n "$BACKUP" ] || fail "no backup found under data/backups/. Create one with scripts/backup.sh"

for f in db.sql.gz attachments.tar.gz; do
  [ -f "$BACKUP/$f" ] || fail "missing $BACKUP/$f — not a complete backup"
done
gzip -t "$BACKUP/db.sql.gz" || fail "$BACKUP/db.sql.gz is corrupt"
gzip -t "$BACKUP/attachments.tar.gz" || fail "$BACKUP/attachments.tar.gz is corrupt"
if [ -f "$BACKUP/manifest.txt" ]; then
  cat "$BACKUP/manifest.txt"
else
  echo "WARNING: $BACKUP/manifest.txt is missing (older backup format?)" >&2
fi

if [ "$YES" -ne 1 ]; then
  echo
  echo "This will REPLACE the database and attachments of: $TARGET"
  echo "with the backup in: $BACKUP"
  printf 'Type "yes" to continue: '
  read -r answer || answer=""
  [ "$answer" = "yes" ] || { echo "Cancelled. Nothing was changed."; exit 1; }
fi

echo "==> Restoring from $BACKUP into $TARGET"
STEP="starting the database"
echo "==> Starting the database..."
docker compose up -d --wait db

DB="$(docker compose exec -T db printenv POSTGRES_DB)" || fail "cannot read POSTGRES_DB from the db container"

STEP="stopping the api"
echo "==> Stopping the api..."
docker compose stop api

STEP="swapping the attachments"
echo "==> Swapping the attachments volume..."
docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /data/attachments -mindepth 1 -delete'
docker compose run --rm --no-deps -T --entrypoint tar api xzf - -C /data/attachments < "$BACKUP/attachments.tar.gz"

STEP="recreating the database"
echo "==> Dropping and recreating database \"$DB\"..."
docker compose exec -T db psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "DROP DATABASE IF EXISTS \"$DB\" WITH (FORCE)"
docker compose exec -T db psql -U "$PG_USER" -d postgres -v ON_ERROR_STOP=1 \
  -c "CREATE DATABASE \"$DB\""
STEP="loading the database dump"
echo "==> Loading the database dump..."
gunzip -c "$BACKUP/db.sql.gz" |
  docker compose exec -T db psql -U "$PG_USER" -d "$DB" -v ON_ERROR_STOP=1 -q -o /dev/null

STEP="starting the api"
echo "==> Starting the api (migrations run at start)..."
docker compose up -d api

STEP="waiting for the api and database to become healthy"
echo -n "==> Waiting for the api to become healthy..."
HEALTH_JS="fetch('http://127.0.0.1:3000/api/health').then(r=>r.json()).then(j=>process.exit(j.ok&&j.db?0:1)).catch(()=>process.exit(1))"
healthy=0
for _ in $(seq 1 30); do
  if docker compose exec -T api node -e "$HEALTH_JS" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 2
done
[ "$healthy" -eq 1 ] || fail "the api or its database did not become healthy — see: docker compose logs api db"
echo " up"

# smoke.sh checks the live port; only meaningful for the live stack.
if [ -z "${COMPOSE_PROJECT:-}" ]; then
  STEP="running the smoke test"
  echo "==> Running the smoke test..."
  sh scripts/smoke.sh
fi

echo
echo "Restore complete."
echo
echo "IMPORTANT: every device (computer, tablet, phone) that used the app must now"
echo "log out with \"Radera lokala data\" and log in again. Otherwise it stays out"
echo "of step with the restored server and may miss new entries. Work done on a"
echo "device after the backup time is lost unless re-entered: check the device's"
echo "list of unsynced changes before wiping it."

