#!/usr/bin/env bash
# backup.sh — operations (A3).
#
# Backs up everything the stack holds that is not in git:
#   1. the Postgres database (pg_dump, compressed)
#   2. the attachments volume (files uploaded through the app)
# into data/backups/<YYYYMMDD-HHMMSS>/ (or into DEST if given):
#   db.sql.gz          — pg_dump of the database
#   attachments.tar.gz — the attachments volume
#   manifest.txt       — what was backed up, when, and row counts
#
#   scripts/backup.sh [DEST]
#
# Exits non-zero on ANY failure and never prints "Backup complete" unless the
# dump was verified. A failed backup directory is removed so it cannot be
# mistaken for a good one. It does not start or change anything: the `db`
# container must already be running. Old backups are rotated: only the newest
# KEEP_BACKUPS (default 14) timestamp directories in data/backups/ are kept.
#
# Environment (optional):
#   KEEP_BACKUPS       how many backups to keep (default 14)
#   ATTACHMENTS_VOLUME docker volume holding attachments (default: taken from
#                      the running api container)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

umask 077   # backups hold password hashes and incident data

ts() { date '+%Y-%m-%d %H:%M:%S'; }
fail() {
  echo "$(ts) BACKUP FAILED: $*" >&2
  exit 1
}

KEEP_BACKUPS="${KEEP_BACKUPS:-14}"
case "$KEEP_BACKUPS" in
  ''|*[!0-9]*|0) fail "KEEP_BACKUPS must be a whole number >= 1 (got \"$KEEP_BACKUPS\")" ;;
esac
PG_USER="postgres"
echo "$(ts) Backup started"

if [ "$#" -ge 1 ]; then
  DEST="$1"
else
  DEST="data/backups/$(date +%Y%m%d-%H%M%S)"
fi

# Require a running db (a backup must not change what is running).
if [ -z "$(docker compose ps --status running --services db 2>/dev/null)" ]; then
  fail "the database container (db) is not running. Start the stack with: docker compose up -d"
fi

# Cleanup on failure: remove only what this run created. A DEST directory that
# existed before is kept; only the three files we write are removed from it.
CREATED=0   # 1 while a run is in progress and cleanup is armed
DEST_NEW=0
cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ "$CREATED" -eq 1 ]; then
    echo "$(ts) BACKUP FAILED (exit $rc) — removing incomplete files in $DEST" >&2
    if [ "$DEST_NEW" -eq 1 ]; then
      rm -rf "$DEST"
    else
      rm -f "$DEST/db.sql.gz" "$DEST/attachments.tar.gz" "$DEST/manifest.txt"
    fi
  fi
}
trap cleanup EXIT

[ -n "$DEST" ] || fail "DEST must not be empty"
if [ -e "$DEST/db.sql.gz" ]; then
  fail "$DEST already contains a backup; refusing to overwrite"
fi
if [ ! -e "$DEST" ]; then
  DEST_NEW=1
fi
mkdir -p "$DEST"
CREATED=1

# Attachments volume: ATTACHMENTS_VOLUME if set, else the volume mounted by the
# running api container, else <compose project>_attachments. Must exist.
VOL="${ATTACHMENTS_VOLUME:-}"
if [ -z "$VOL" ]; then
  API_ID="$(docker compose ps -q api 2>/dev/null | head -1 || true)"
  if [ -n "$API_ID" ]; then
    VOL="$(docker inspect "$API_ID" --format '{{range .Mounts}}{{if eq .Destination "/data/attachments"}}{{.Name}}{{end}}{{end}}' 2>/dev/null || true)"
  fi
fi
[ -n "$VOL" ] || VOL="${COMPOSE_PROJECT_NAME:-$(basename "$ROOT")}_attachments"
docker volume inspect "$VOL" >/dev/null 2>&1 ||
  fail "attachments volume \"$VOL\" not found (set ATTACHMENTS_VOLUME=<volume name>; see: docker volume ls)"

DB="$(docker compose exec -T db printenv POSTGRES_DB)" || fail "cannot read POSTGRES_DB from the db container"
[ -n "$DB" ] || fail "POSTGRES_DB is empty in the db container"

echo "==> Dumping database \"$DB\" (online, stack keeps running)..."
docker compose exec -T db pg_dump -U "$PG_USER" -d "$DB" | gzip > "$DEST/db.sql.gz"

echo "==> Verifying the dump..."
gzip -t "$DEST/db.sql.gz" || fail "db.sql.gz is not a valid gzip file"
if ! zcat "$DEST/db.sql.gz" | tail -n 20 | grep -q "PostgreSQL database dump complete"; then
  fail "db.sql.gz is incomplete (no 'dump complete' marker)"
fi

echo "==> Archiving the attachments volume ($VOL)..."
docker run --rm -v "$VOL":/a:ro --entrypoint tar stabsstod/api:latest \
  czf - -C /a . > "$DEST/attachments.tar.gz"
gzip -t "$DEST/attachments.tar.gz" || fail "attachments.tar.gz is not a valid gzip file"

RECORDS="$(docker compose exec -T db psql -U "$PG_USER" -d "$DB" -tAc "select count(*) from records")"
INCIDENTS="$(docker compose exec -T db psql -U "$PG_USER" -d "$DB" -tAc "select count(*) from incidents")"

{
  echo "backup: stabsstod"
  echo "created_at: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "database: $DB"
  echo "git: $(git rev-parse --short HEAD 2>/dev/null || echo unknown)"
  echo "records: $RECORDS"
  echo "incidents: $INCIDENTS"
} > "$DEST/manifest.txt"

# The backup is complete and verified: disarm the failure cleanup so nothing
# after this point (rotation) can delete it.
CREATED=0

# Rotation (failures here only warn): only directories named YYYYMMDD-HHMMSS under data/backups/.
if [ -d data/backups ]; then
  OLD="$(ls -1 data/backups | grep -E '^[0-9]{8}-[0-9]{6}$' | sort -r | tail -n +$((KEEP_BACKUPS + 1)) || true)"
  for d in $OLD; do
    [ "data/backups/$d" = "${DEST%/}" ] && continue
    echo "==> Rotation: removing old backup data/backups/$d"
    rm -rf "data/backups/$d" || echo "$(ts) WARNING: could not remove data/backups/$d" >&2
  done
fi

echo
echo "$(ts) Backup complete: $DEST (records: $RECORDS, incidents: $INCIDENTS)"
