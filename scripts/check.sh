#!/usr/bin/env bash
# One-command quality gate. Needs a test database (see README "running the tests").
set -euo pipefail
export PATH="$HOME/.local/bin:$PATH"
: "${TEST_DATABASE_URL:?Set TEST_DATABASE_URL to a database whose name ends in _test}"
cd "$(dirname "$0")/.."
pnpm -r typecheck
pnpm -r lint
pnpm -r test
echo "ALL CHECKS PASSED"
