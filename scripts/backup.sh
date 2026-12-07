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
#   ATTACHMENTS_VOLUME docker volume holding attachments (default stabsstod_attachments)
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

KEEP_BACKUPS="${KEEP_BACKUPS:-14}"
ATTACHMENTS_VOLUME="${ATTACHMENTS_VOLUME:-stabsstod_attachments}"
PG_USER="postgres"

if [ "$#" -ge 1 ]; then
  DEST="$1"
else
  DEST="data/backups/$(date +%Y%m%d-%H%M%S)"
fi

fail() {
  echo "BACKUP FAILED: $*" >&2
  exit 1
}

# Require a running db (a backup must not change what is running).
if [ -z "$(docker compose ps --status running --services db 2>/dev/null)" ]; then
  fail "the database container (db) is not running. Start the stack with: docker compose up -d"
fi

CREATED=0
cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ "$CREATED" -eq 1 ]; then
    echo "BACKUP FAILED (exit $rc) — removing incomplete $DEST" >&2
    rm -rf "$DEST"
  fi
}
trap cleanup EXIT

if [ -e "$DEST/db.sql.gz" ]; then
  fail "$DEST already contains a backup; refusing to overwrite"
fi
mkdir -p "$DEST"
CREATED=1

DB="$(docker compose exec -T db printenv POSTGRES_DB)" || fail "cannot read POSTGRES_DB from the db container"
[ -n "$DB" ] || fail "POSTGRES_DB is empty in the db container"

echo "==> Dumping database \"$DB\" (online, stack keeps running)..."
docker compose exec -T db pg_dump -U "$PG_USER" -d "$DB" | gzip > "$DEST/db.sql.gz"

echo "==> Verifying the dump..."
gzip -t "$DEST/db.sql.gz" || fail "db.sql.gz is not a valid gzip file"
if ! zcat "$DEST/db.sql.gz" | grep -q "PostgreSQL database dump complete"; then
  fail "db.sql.gz is incomplete (no 'dump complete' marker)"
fi

echo "==> Archiving the attachments volume ($ATTACHMENTS_VOLUME)..."
docker run --rm -v "$ATTACHMENTS_VOLUME":/a:ro --entrypoint tar stabsstod/api:latest \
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

# Rotation: only directories named YYYYMMDD-HHMMSS under data/backups/.
if [ -d data/backups ]; then
  OLD="$(ls -1 data/backups | grep -E '^[0-9]{8}-[0-9]{6}$' | sort -r | tail -n +$((KEEP_BACKUPS + 1)) || true)"
  for d in $OLD; do
    echo "==> Rotation: removing old backup data/backups/$d"
    rm -rf "data/backups/$d"
  done
fi

echo
echo "Backup complete: $DEST (records: $RECORDS, incidents: $INCIDENTS)"
