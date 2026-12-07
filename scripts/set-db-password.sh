#!/usr/bin/env bash
# Makes the database accept the POSTGRES_PASSWORD currently in .env.
# Use when the api log says: password authentication failed for user "postgres".
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -f .env ]; then
  echo "ERROR: .env not found in $(pwd). Copy .env.example to .env and set POSTGRES_PASSWORD first." >&2
  exit 1
fi
# Compose reads .env itself and passes the value into the db container, so
# the container's own $POSTGRES_PASSWORD is exactly what compose will use.
docker compose up -d --wait db
# The SQL goes in on stdin: psql only expands :'pw' there, not with -c.
echo "ALTER USER postgres PASSWORD :'pw'" | docker compose exec -T db \
  sh -c 'psql -U postgres -v ON_ERROR_STOP=1 -v pw="$POSTGRES_PASSWORD"'
docker compose up -d
echo "Database password updated to match .env. The api is restarting."
