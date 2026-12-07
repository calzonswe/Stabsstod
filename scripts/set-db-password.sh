#!/usr/bin/env bash
# Makes the database accept the POSTGRES_PASSWORD currently in .env.
# Use when the api log says: password authentication failed for user "postgres".
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD missing in .env}"
docker compose up -d db
# The SQL goes in on stdin: psql only expands :'pw' there, not with -c.
echo "ALTER USER postgres PASSWORD :'pw'" | docker compose exec -T db \
  psql -U postgres -v ON_ERROR_STOP=1 -v pw="$POSTGRES_PASSWORD"
docker compose up -d
echo "Database password updated to match .env. The api is restarting."
