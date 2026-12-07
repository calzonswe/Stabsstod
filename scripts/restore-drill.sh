#!/usr/bin/env bash
# restore-drill.sh — rehearse a restore without touching the live stack (A3).
#
#   scripts/restore-drill.sh BACKUP_DIR
#
# Starts a throwaway copy of the stack (compose project "stabsstod-drill",
# file docker-compose.e2e.yml, its own volumes, api on port 3102), restores
# BACKUP_DIR into it with scripts/restore.sh, compares the record and incident
# counts with manifest.txt, lists the restored attachments, prints
# DRILL PASSED or DRILL FAILED, and removes the throwaway stack again.
set -uo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

BACKUP="${1:-}"
if [ -z "$BACKUP" ] || [ ! -d "$BACKUP" ]; then
  echo "Usage: scripts/restore-drill.sh BACKUP_DIR" >&2
  exit 2
fi
BACKUP="${BACKUP%/}"

export COMPOSE_PROJECT="stabsstod-drill"
export COMPOSE_FILE="docker-compose.e2e.yml"
export E2E_PORT=3102
export E2E_BOOTSTRAP_PASSWORD="drill-throwaway-Password-1"

teardown() {
  echo "==> Removing the drill stack..."
  COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT" docker compose down -v --remove-orphans >/dev/null 2>&1
}
trap teardown EXIT
export COMPOSE_PROJECT_NAME="$COMPOSE_PROJECT"

drill_failed() {
  echo
  echo "DRILL FAILED: $*"
  exit 1
}

# Start from a clean drill project.
docker compose down -v --remove-orphans >/dev/null 2>&1

echo "==> Restoring $BACKUP into the drill stack..."
scripts/restore.sh --yes "$BACKUP" || drill_failed "restore.sh failed"

want() { sed -n "s/^$1: *//p" "$BACKUP/manifest.txt" 2>/dev/null | head -1; }
WANT_RECORDS="$(want records)"
WANT_INCIDENTS="$(want incidents)"
[ -n "$WANT_RECORDS" ] && [ -n "$WANT_INCIDENTS" ] ||
  drill_failed "manifest.txt has no records/incidents counts (backup made before A3?)"

DB="$(docker compose exec -T db printenv POSTGRES_DB)"
GOT_RECORDS="$(docker compose exec -T db psql -U postgres -d "$DB" -tAc "select count(*) from records")"
GOT_INCIDENTS="$(docker compose exec -T db psql -U postgres -d "$DB" -tAc "select count(*) from incidents")"

echo "records:   manifest=$WANT_RECORDS restored=$GOT_RECORDS"
echo "incidents: manifest=$WANT_INCIDENTS restored=$GOT_INCIDENTS"

echo "==> Restored attachment files:"
FILES="$(docker compose run --rm --no-deps -T --entrypoint sh api -c 'find /data/attachments -type f | sort')"
if [ -n "$FILES" ]; then echo "$FILES"; else echo "(none)"; fi
WANT_FILES="$(tar tzf "$BACKUP/attachments.tar.gz" | grep -vc '/$' || true)"
GOT_FILES="$(printf '%s' "$FILES" | grep -c . || true)"
echo "attachment files: backup=$WANT_FILES restored=$GOT_FILES"

[ "$WANT_RECORDS" = "$GOT_RECORDS" ] || drill_failed "record counts differ"
[ "$WANT_INCIDENTS" = "$GOT_INCIDENTS" ] || drill_failed "incident counts differ"
[ "$WANT_FILES" = "$GOT_FILES" ] || drill_failed "attachment file counts differ"

echo
echo "DRILL PASSED"
