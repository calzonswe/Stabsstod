#!/bin/sh
# Start-up guard. The app runs as the unprivileged user "node", so the
# attachments directory must be writable by it. A volume created by an older
# (root) version of the image is owned by root; instead of failing later with a
# cryptic error on the first upload, stop here with the exact fix.
set -e
DIR="${ATTACHMENTS_DIR:-/data/attachments}"
if ! mkdir -p "$DIR" 2>/dev/null || ! [ -w "$DIR" ]; then
  echo "FATAL: $DIR is not writable by user $(id -un) (uid $(id -u))." >&2
  echo "The volume was probably created by an older image that ran as root." >&2
  echo "One-time fix (changes ownership only, no data is touched):" >&2
  echo "  docker compose run --rm --no-deps --user root --entrypoint chown api -R node:node $DIR" >&2
  exit 1
fi
# Run migrations first, then replace this shell with the server so node
# receives SIGTERM directly (graceful stop).
if [ "$1" = "serve" ]; then
  node dist/migrate.js
  exec node dist/index.js
fi
exec "$@"
