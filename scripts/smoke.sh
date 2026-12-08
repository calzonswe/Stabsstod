#!/bin/sh
set -e

echo "==> API health..."
PORT="${API_PORT:-$(sed -n 's/^API_PORT=//p' .env 2>/dev/null | tail -n1)}"
PORT="${PORT:-3000}"
curl -sf "http://127.0.0.1:${PORT}/api/health" | grep '"ok":true' >/dev/null

echo "OK: smoke test passed"
