# Stabsstöd v1 Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development
> (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps
> use checkbox (`- [ ]`) syntax for tracking. One task = one fresh implementer subagent +
> one reviewer pass. Never batch tasks into one subagent.

**Goal:** Take Stabsstöd from "all milestones marked done" to a v1 a real staff can run
for a real incident: everyone can log in, every write reaches every colleague, every
feature in `plan.md` can be reached and works, and it runs reliably behind the
organisation's own HTTPS reverse proxy.

**Architecture:** No rewrite. The record model, sync protocol and module structure stay
as they are. The work is (1) fencing off tests from live data, (2) fixing the blockers
found in the review, (3) moving sync from "per page" to "per incident" so every incident
screen shares one live local store, (4) making the server authoritative for
authorship, (5) wiring unreachable features into the navigation, (6) deployment hardening,
and (7) proving it with end-to-end tests that cover the paths the old tests skipped.

**Tech Stack:** TypeScript strict, pnpm workspaces, Fastify 5 + zod, PostgreSQL 16 (no
PostGIS), React + Vite + React Router + Tailwind, Dexie, vite-plugin-pwa, i18next,
MapLibre + PMTiles, Vitest, Playwright. Docker compose. **No new runtime dependencies**
unless a task says so and the owner approves.

**Spec:** `plan.md` (sections 1–9 remain the product spec), amended by
`docs/decisions.md` (HTTPS via the organisation's reverse proxy, no Caddy). Findings that
motivate each task: `docs/review-2026-12-07.md` (IDs like C1, H3, M1 refer to it).

## Global Constraints

- Node 22 LTS; pnpm 12; `PATH="$HOME/.local/bin:$PATH"` is needed in every shell on the
  dev machine (Node is installed in `~/.local`).
- TypeScript `strict`; no `any` outside test files.
- Every user-facing string goes through `t('key')` and is added to **both**
  `apps/web/src/locales/sv.json` and `en.json`. Swedish is the default.
- i18next interpolation uses **double braces**: `{{name}}`. Never `{name}`.
- Times are stored as ISO UTC, displayed in the configured zone (default
  `Europe/Stockholm`), 24-hour clock, `YYYY-MM-DD HH:mm` style.
- Operational data is append-only: never UPDATE or DELETE rows in `records`.
- Runtime needs no internet: no CDN, no external fonts, tiles or APIs.
- Tests never touch the live database. API tests use `TEST_DATABASE_URL`, whose database
  name must end in `_test` (enforced in Task 0.1).
- Quality gate for every task: `scripts/check.sh` passes (created in Task 0.1: typecheck +
  lint + all unit/API tests against the test DB).
- Commit after each task on the phase branch, message `<task id>: <title>`, ending with
  `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never force-push, never
  rewrite history.

---

## How to run this plan (agent-driven)

**Branches.** One branch per phase: `v1/phase-0-safety`, `v1/phase-a-start`,
`v1/phase-b-team-core`, `v1/phase-c-deploy`, `v1/phase-d-complete`, `v1/phase-e-prove`.
Merge each phase into `main` only after its checkpoint report has been accepted by the
owner.

**Per task loop** (controller = the main session):
1. Dispatch a fresh implementer subagent with: this plan's header + Global Constraints +
   the single task text. Nothing else. The task text is self-contained on purpose.
2. Implementer follows the steps in order (test first, see it fail, implement, see it
   pass, run `scripts/check.sh`, commit).
3. Dispatch a reviewer subagent with the task text + `git diff HEAD~1`. Reviewer checks:
   the task's acceptance criteria are met, tests would fail without the change, no scope
   creep, constraints respected. Fix findings, then move on.
4. Tick the task's checkboxes in this file and commit the plan update with the task.

**Stop and ask the owner** (do not decide alone) when a task is marked **⛔ OWNER**, when
the plan turns out to be wrong, when a change would alter the data model beyond what a task
states, when a new dependency is needed, or before anything that deletes data.

**Checkpoint report** at the end of every phase, in plain language for a non-developer:
what was done, what was tested and how (with command output), what was *not* tested,
open issues, what comes next. Also update `PROGRESS.md` (new section "v1 completion")
and `docs/decisions.md` for any decision made.

**Test database setup** (once per machine, also documented in Task 0.1):
```bash
docker compose up -d db
docker compose exec -T db psql -U postgres -c "CREATE DATABASE stabsstod_test"
export TEST_DATABASE_URL=postgres://postgres:<db password>@localhost:5432/stabsstod_test
```

## Owner decisions

| ID | Question | Status |
|---|---|---|
| D1 | HTTPS: own reverse proxy or Caddy? | **Decided 2026-12-07:** own reverse proxy (`docs/decisions.md`) |
| D2 | Source of offline place names and kommun/län boundaries (Task C3) | Open: asked at Task C3 |
| D3 | Clean leftover test users out of the live database (Task A4) | Open: asked at Task A4 |
| D4 | Protected values (skyddsvärden): switch to the MSB list from `plan.md` §3 (Task D3) | Spec says MSB list; confirm at Task D3 because it changes stored values |

## Definition of done for v1

All of these must be shown working (Task E4 produces the evidence):

1. A fresh install on a clean machine, following only the README, starts with
   `docker compose up -d` and survives a reboot.
2. The bootstrap admin logs in, is forced to change password, creates users and an
   incident, and assigns users to roles **and functions**.
3. Two users on two devices see each other's writes within 5 seconds without touching
   anything.
4. A device that loses the network keeps working (read and write), and its writes arrive
   after reconnect. No write is lost or duplicated, including when the server is killed
   mid-sync.
5. Every module in `plan.md` §3 and §6 is reachable from the navigation and works, in
   Swedish and English: dashboard, function home, situation (facts, situation picture,
   scenarios), direction (mission, direction, decision requests, decisions),
   coordination (tasks, resources), logbook, timeline, map (drawing, place search),
   staff (briefings, shifts, handovers, actors), reports (sitrep, archive export),
   closure plan, evaluation, wall display, notifications, attachments.
6. Conflicts can be seen and resolved, and history can be viewed, on every entity type.
7. Users can't forge another author or retract other people's records (server-enforced).
8. Backup → restore onto an empty stack gives back all incidents and attachments.
9. Runs behind the organisation's reverse proxy over HTTPS with offline mode active.
10. `scripts/check.sh` and the full Playwright suite pass against an isolated stack.

## File structure (new files and their single responsibility)

| File | Responsibility |
|---|---|
| `scripts/check.sh` | One-command quality gate (typecheck, lint, tests) against the test DB |
| `apps/api/src/testing/testDb.ts` | Test DB URL guard, migrations, `appWithDb()`, login helpers shared by all API tests |
| `apps/api/vitest.globalSetup.ts` | Refuses to run API tests unless the DB name ends in `_test` |
| `docker-compose.e2e.yml` | Isolated e2e stack (own project name, own volumes, port 3101) |
| `apps/web/src/sync/IncidentSyncProvider.tsx` | One LocalStore + SyncEngine per open incident, shared via React context |
| `apps/web/src/sync/SyncStatusBadge.tsx` | Real sync state, pending count and "sync problems" panel |
| `apps/web/src/layout/IncidentLayout.tsx` | Route layout for `/incidents/:id/*`: loads incident, provides sync context, header |
| `apps/web/src/time.ts` | The only place that converts between `datetime-local` input values, UTC ISO and display strings |
| `apps/web/src/hooks/useMemberNames.ts` | userId → display name lookup for an incident |
| `apps/web/src/components/EntityActions.tsx` | History button + conflict banner + resolve, reusable by every module |
| `apps/web/src/components/ReloginDialog.tsx` | Re-login on 401 without clearing the outbox |
| `apps/web/src/pages/Reports.tsx` | Reports tab hub: sitrep, archive export, closure plan, evaluation, wall display |
| `apps/web/src/pages/MemberEditor.tsx` | Add/edit incident member: role + functions |
| `scripts/import-places.ts` | Offline import of places and admin areas from GeoJSON files |
| `scripts/restore-drill.sh` | Restores a backup into a throwaway stack and verifies counts |
| `docs/reverse-proxy.md` + `deploy/nginx/stabsstod.conf.example` | Proxy requirements and a tested example |

---

# Phase 0 — Safety net (branch `v1/phase-0-safety`)

Nothing else starts until tests can no longer touch live data.

### Task 0.1: Isolate API tests from the live database

**Why:** Finding C4. Four API test files `TRUNCATE` incidents, and every API test file
defaults to the live `stabsstod` database.

**Files:**
- Create: `apps/api/src/testing/testDb.ts`
- Create: `apps/api/vitest.globalSetup.ts`
- Modify: `apps/api/vitest.config.ts`
- Modify: all 14 API test files (`apps/api/src/*.test.ts`, `apps/api/src/db/records.test.ts`):
  delete their local `DATABASE_URL`, `applyMigrations`, `appWithDb`, `jsonBody`,
  `sessionCookieOf`, `loginAs` copies and import from `./testing/testDb.js` (or
  `../testing/testDb.js`)
- Create: `scripts/check.sh`
- Modify: `README.md` (new section "For developers: running the tests")

**Interfaces:**
- Produces (`apps/api/src/testing/testDb.ts`):
  - `export const TEST_DATABASE_URL: string`
  - `export function assertTestDatabase(url: string): void`
  - `export async function applyMigrations(pool: Pool): Promise<void>`
  - `export async function appWithDb(): Promise<FastifyInstance>`
  - `export function jsonBody(body: unknown): { headers: Record<string,string>; body: string }`
  - `export async function loginAs(app: FastifyInstance, username: string, password: string): Promise<string>` (returns session token)

- [ ] **Step 1: Write the failing test** — `apps/api/src/testing/testDb.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { assertTestDatabase } from './testDb.js';

describe('assertTestDatabase', () => {
  it('accepts a database whose name ends in _test', () => {
    expect(() =>
      assertTestDatabase('postgres://postgres:x@localhost:5432/stabsstod_test'),
    ).not.toThrow();
  });
  it('refuses the live database', () => {
    expect(() => assertTestDatabase('postgres://postgres:x@localhost:5432/stabsstod')).toThrow(
      /must end in _test/,
    );
  });
  it('refuses an empty value', () => {
    expect(() => assertTestDatabase('')).toThrow(/TEST_DATABASE_URL/);
  });
});
```

- [ ] **Step 2: Run it, expect FAIL** (module not found)

Run: `cd apps/api && pnpm exec vitest run src/testing/testDb.test.ts`

- [ ] **Step 3: Implement `apps/api/src/testing/testDb.ts`**

```ts
import { Pool } from 'pg';
import { readdirSync, readFileSync } from 'fs';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import { expect } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = join(__dirname, '..', '..', '..', '..', 'drizzle');
const MIGRATION_LOCK = 0x534f4444;

export function assertTestDatabase(url: string): void {
  if (!url) {
    throw new Error(
      'TEST_DATABASE_URL is not set. Create a separate test database (see README, "running the tests").',
    );
  }
  const name = new URL(url).pathname.replace(/^\//, '');
  if (!name.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests against database "${name}": the name must end in _test so live data can never be wiped.`,
    );
  }
}

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? '';

export async function applyMigrations(pool: Pool): Promise<void> {
  assertTestDatabase(TEST_DATABASE_URL);
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  const client = await pool.connect();
  try {
    await client.query('SELECT pg_advisory_lock($1)', [MIGRATION_LOCK]);
    try {
      for (const file of files) {
        await client.query(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
      }
    } finally {
      await client.query('SELECT pg_advisory_unlock($1)', [MIGRATION_LOCK]);
    }
  } finally {
    client.release();
  }
}

export async function appWithDb(): Promise<FastifyInstance> {
  assertTestDatabase(TEST_DATABASE_URL);
  const config = loadConfig({
    ...process.env,
    DATABASE_URL: TEST_DATABASE_URL,
    NODE_ENV: 'test',
    PORT: '3000',
    HOST: '0.0.0.0',
    SITE_ADDRESS: 'localhost',
    TZ: 'Europe/Stockholm',
    POSTGRES_PASSWORD: 'unused-in-tests',
    ADMIN_USERNAME: 'admin',
    ADMIN_PASSWORD: 'admin-secret-test',
    MAX_UPLOAD_MB: '25',
  });
  return buildApp({ config });
}

export function jsonBody(body: unknown) {
  return { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function sessionCookieOf(res: { headers: Record<string, unknown> }): string | undefined {
  const raw = res.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : [raw];
  const match = cookies.find((c) => typeof c === 'string' && c.startsWith('session='));
  return typeof match === 'string' ? match.split(';')[0].slice('session='.length) : undefined;
}

export async function loginAs(app: FastifyInstance, username: string, password: string): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', ...jsonBody({ username, password }) });
  expect(res.statusCode).toBe(200);
  const token = sessionCookieOf(res);
  expect(token).toBeDefined();
  return token!;
}
```

Note: if `loadConfig` still requires `SESSION_SECRET` when this task runs, add
`SESSION_SECRET: 'test-only'` to the object. Task A2 removes it.

- [ ] **Step 4: Global guard** — `apps/api/vitest.globalSetup.ts`

```ts
import { assertTestDatabase } from './src/testing/testDb.js';

export default function setup(): void {
  assertTestDatabase(process.env.TEST_DATABASE_URL ?? '');
}
```

In `apps/api/vitest.config.ts` add `globalSetup: ['./vitest.globalSetup.ts']` inside `test`.

- [ ] **Step 5: Migrate every API test file to the shared helper.** In each file, delete
  the local `DATABASE_URL` constant and the duplicated helper functions, then import them.
  Replace `new Pool({ connectionString: DATABASE_URL })` with
  `new Pool({ connectionString: TEST_DATABASE_URL })`. Verify nothing still points at the
  live DB:

Run: `grep -rn "localhost:5432/stabsstod'" apps/api/src` → Expected: no output.

- [ ] **Step 6: Fix the known geo test failure** (`apps/api/src/geo.test.ts`, "searches
  places by name"). The fixture inserts `lan = 'Stockholms lan'` while the assertion
  expects `'Stockholms län'`. Change the fixture value to `'Stockholms län'` (the column
  name is `lan`; the *value* keeps the å/ä/ö).

- [ ] **Step 7: Create `scripts/check.sh`**

```bash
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
```

`chmod +x scripts/check.sh`.

- [ ] **Step 8: Verify**

Run: `TEST_DATABASE_URL=postgres://postgres:<pw>@localhost:5432/stabsstod pnpm --filter @stabsstod/api test`
Expected: FAIL immediately with "must end in _test" (proves the fence works).

Run: `TEST_DATABASE_URL=postgres://postgres:<pw>@localhost:5432/stabsstod_test scripts/check.sh`
Expected: `ALL CHECKS PASSED`; api 110/110 (the geo test now passes).

- [ ] **Step 9: README** — add "For developers: running the tests" with the three
  test-database commands from "How to run this plan" above and the warning that tests
  refuse to run against a database not ending in `_test`.

- [ ] **Step 10: Commit** `0.1: Isolate API tests from the live database`

---

### Task 0.2: Isolate the end-to-end suite

**Why:** Finding C4. `e2e/global-setup.ts` overwrites the live admin's password with
`stabsstod` and turns off the forced password change. `playwright.config.ts` starts the
live stack.

**Files:**
- Create: `docker-compose.e2e.yml`
- Create: `e2e/.env.e2e.example`
- Modify: `e2e/playwright.config.ts`
- Modify: `e2e/global-setup.ts` (rewrite)
- Modify: `.gitignore` (add `e2e/.env.e2e`)

**Interfaces:**
- Produces: e2e base URL `http://localhost:3101`; e2e admin credentials from
  `E2E_ADMIN_PASSWORD` in `e2e/.env.e2e`; global setup leaves the admin with
  `mustChangePassword = false` **by going through the real API change-password flow**.

- [ ] **Step 1: `docker-compose.e2e.yml`** (standalone file, run with
  `docker compose -p stabsstod-e2e -f docker-compose.e2e.yml`)

```yaml
services:
  db:
    image: postgres:16
    environment:
      POSTGRES_PASSWORD: e2e-db-password
      POSTGRES_DB: stabsstod_e2e
    volumes: [e2e_pgdata:/var/lib/postgresql/data]
    healthcheck:
      test: ['CMD-SHELL', 'pg_isready -U postgres']
      interval: 2s
      retries: 30
  api:
    image: stabsstod/api:latest
    environment:
      DATABASE_URL: postgres://postgres:e2e-db-password@db:5432/stabsstod_e2e
      POSTGRES_PASSWORD: e2e-db-password
      NODE_ENV: production
      PORT: '3000'
      HOST: '0.0.0.0'
      ADMIN_USERNAME: admin
      ADMIN_PASSWORD: ${E2E_BOOTSTRAP_PASSWORD:?set in e2e/.env.e2e}
      MAX_UPLOAD_MB: '25'
      ATTACHMENTS_DIR: /data/attachments
      MAPS_DIR: /app/data/maps
    depends_on: { db: { condition: service_healthy } }
    ports: ['127.0.0.1:3101:3000']
    volumes:
      - e2e_attachments:/data/attachments
      - ./data/maps:/app/data/maps:ro
volumes:
  e2e_pgdata:
  e2e_attachments:
```

- [ ] **Step 2: `e2e/.env.e2e.example`**

```
# Copy to e2e/.env.e2e. Throwaway values for the isolated e2e stack only.
E2E_BOOTSTRAP_PASSWORD=Bootstrap-e2e-2026
E2E_ADMIN_PASSWORD=Admin-e2e-password-2026
```

- [ ] **Step 3: `e2e/playwright.config.ts`** — set `baseURL: 'http://localhost:3101'`;
  `webServer.command`: `cd .. && docker compose -p stabsstod-e2e -f docker-compose.e2e.yml --env-file e2e/.env.e2e down -v && docker compose -p stabsstod-e2e -f docker-compose.e2e.yml --env-file e2e/.env.e2e up -d --wait`;
  `webServer.url: 'http://localhost:3101/api/health'`; `reuseExistingServer: false`.
  Load `e2e/.env.e2e` with `process.loadEnvFile('.env.e2e')` at the top of the config
  (Node 22 built-in, no dependency). Remove the absolute `/home/calzon/...` path.

- [ ] **Step 4: Rewrite `e2e/global-setup.ts`** — no `pg`, no `argon2`, no direct DB
  access. Through the API only:
  1. `POST /api/auth/login` as `admin` / `E2E_BOOTSTRAP_PASSWORD` → expect
     `mustChangePassword: true`.
  2. `POST /api/auth/change-password` to `E2E_ADMIN_PASSWORD`.
  3. Create users `e2e-chief`, `e2e-staff` via `POST /api/admin/users` (ignore 409 on
     reruns is not needed because the stack is recreated with `down -v`).

  Remove `pg` and `@node-rs/argon2` from `e2e/package.json` (`pnpm --filter
  @stabsstod/e2e remove pg @node-rs/argon2`).

- [ ] **Step 5: Update existing e2e tests** to log in with `E2E_ADMIN_PASSWORD` instead
  of the hard-coded `stabsstod`: `grep -rn "stabsstod'" e2e/tests` must return nothing.

- [ ] **Step 6: Verify**

Run: `docker compose build api && cd e2e && pnpm e2e`
Expected: all existing e2e tests pass; `docker volume ls | grep stabsstod_pgdata` shows
the live volume was never mounted by the run (`docker compose -p stabsstod-e2e ps` shows
only `stabsstod-e2e-*` containers).

- [ ] **Step 7: Commit** `0.2: Isolate the end-to-end suite`

**Checkpoint report Phase 0** → owner.

---

# Phase A — Start safely and let people in (branch `v1/phase-a-start`)

### Task A1: Fix the forced change-password redirect loop

**Why:** Finding C1. `/change-password` is wrapped in `RequireAuth`, which redirects
users with `mustChangePassword` to `/change-password` forever. Every new user is locked
out.

**Files:**
- Modify: `apps/web/src/App.tsx:146-165` (guards) and the `/change-password` route
- Test: `apps/web/src/App.changePassword.test.tsx`

**Interfaces:**
- Produces: `function RequireLogin({ children })`: only requires a signed-in user.
  `RequireAuth` = `RequireLogin` + must-change redirect.

- [ ] **Step 1: Write the failing test** — `apps/web/src/App.changePassword.test.tsx`

```tsx
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { I18nextProvider } from 'react-i18next';
import i18n from './i18n.ts';
import App from './App.js';

function stubMe(mustChangePassword: boolean) {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({
      user: { id: 'u1', username: 'newbie', role: 'user', mustChangePassword },
    }),
  }));
}

describe('forced password change', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.pushState({}, '', '/');
  });

  it('shows the change-password form to a user who must change password', async () => {
    stubMe(true);
    render(<I18nextProvider i18n={i18n}><App /></I18nextProvider>);
    expect(await screen.findByText('Byt lösenord')).toBeInTheDocument();
    expect(window.location.pathname).toBe('/change-password');
  });

  it('lets a normal user open the change-password page voluntarily', async () => {
    stubMe(false);
    window.history.pushState({}, '', '/change-password');
    render(<I18nextProvider i18n={i18n}><App /></I18nextProvider>);
    expect(await screen.findByText('Byt lösenord')).toBeInTheDocument();
  });
});
```

- [ ] **Step 2: Run it, expect FAIL** (first test times out: nothing renders)

Run: `cd apps/web && pnpm exec vitest run src/App.changePassword.test.tsx`

- [ ] **Step 3: Implement** in `App.tsx`

```tsx
function RequireLogin({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const { t } = useTranslation();
  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white">
        <span className="text-sm text-slate-600" role="status">{t('auth.restoring')}</span>
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  return <>{children}</>;
}

function RequireAuth({ children }: { children: React.ReactNode }) {
  const { user } = useAuth();
  return (
    <RequireLogin>
      {user?.mustChangePassword ? <Navigate to="/change-password" replace /> : children}
    </RequireLogin>
  );
}
```

Route: `{ path: '/change-password', element: <RequireLogin><ChangePassword /></RequireLogin> }`.

- [ ] **Step 4: Run test, expect PASS**; then `scripts/check.sh`.
- [ ] **Step 5: Add an e2e test** `e2e/tests/first-login.test.ts`: log in as
  `e2e-staff` (created with a temporary password in global setup, so
  `mustChangePassword = true`), expect the "Byt lösenord" heading, change the password,
  expect "Välkommen". Run `cd e2e && pnpm e2e first-login`.
- [ ] **Step 6: Commit** `A1: Fix forced change-password redirect loop`

---

### Task A2: Make the stack start reliably and refuse unsafe config

**Why:** Findings C2, M2, M3, M7. No restart policy. The stack silently falls back to the
password `stabsstod`. `SESSION_SECRET` is required but unused. The DB port is published.
Changing `POSTGRES_PASSWORD` after the first start breaks login to the DB, with no
guidance.

**Files:**
- Modify: `docker-compose.yml`
- Modify: `.env.example`
- Modify: `apps/api/src/config.ts` (remove `SESSION_SECRET`; add `TRUST_PROXY`, used in C1)
- Modify: `apps/api/src/config.test.ts` (create if missing)
- Create: `scripts/set-db-password.sh`
- Modify: `README.md` (sections "Start, stop, update" and "Changing the database password")

**Interfaces:**
- Produces: config field `TRUST_PROXY: boolean` (env `TRUST_PROXY`, default `false`),
  consumed by Task C1.

- [ ] **Step 1: Failing config test** — `apps/api/src/config.test.ts`

```ts
import { describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';

const base = {
  DATABASE_URL: 'postgres://u:p@db:5432/x',
  POSTGRES_PASSWORD: 'p',
  ADMIN_PASSWORD: 'a-long-admin-password-1',
};

describe('loadConfig', () => {
  it('does not require SESSION_SECRET', () => {
    expect(() => loadConfig(base)).not.toThrow();
  });
  it('parses TRUST_PROXY', () => {
    expect(loadConfig({ ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
    expect(loadConfig(base).TRUST_PROXY).toBe(false);
  });
});
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: `config.ts`** — delete the `SESSION_SECRET` line; add
  `TRUST_PROXY: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),`.
  Remove `SESSION_SECRET` from every test fixture and from `.env.example`.
- [ ] **Step 4: `docker-compose.yml`**
  - Add `restart: unless-stopped` to `db` and `api`.
  - Replace every `${VAR:-fallback}` for secrets with a required form:
    `POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?Set POSTGRES_PASSWORD in .env}` (same for
    `ADMIN_PASSWORD`). Keep harmless defaults (`TZ`, `MAX_UPLOAD_MB`, `POSTGRES_DB`,
    `ADMIN_USERNAME`).
  - Remove `SESSION_SECRET`; add `TRUST_PROXY: ${TRUST_PROXY:-false}`.
  - Remove the `ports:` block from `db`. Developers who need it use
    `docker-compose.override.yml` (document; add that filename to `.gitignore`).
  - Change `api` ports to `'${BIND_ADDRESS:-127.0.0.1}:3000:3000'` so the reverse proxy
    host can be chosen in `.env`.
- [ ] **Step 5: `scripts/set-db-password.sh`** — changes the password inside Postgres to
  match `.env`, for when `.env` was edited after first start:

```bash
#!/usr/bin/env bash
# Makes the database accept the POSTGRES_PASSWORD currently in .env.
# Use when the api log says: password authentication failed for user "postgres".
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; . ./.env; set +a
: "${POSTGRES_PASSWORD:?POSTGRES_PASSWORD missing in .env}"
docker compose up -d db
docker compose exec -T db psql -U postgres -v ON_ERROR_STOP=1 \
  -v pw="$POSTGRES_PASSWORD" -c "ALTER USER postgres PASSWORD :'pw'"
docker compose up -d
echo "Database password updated to match .env. The api is restarting."
```

  (Inside the container `psql` connects over the local socket without a password, so
  this works even when the passwords differ.)
- [ ] **Step 6: Verify**

Run: `mv .env /tmp/claude-env-backup && docker compose config >/dev/null; echo $?; mv /tmp/claude-env-backup .env`
Expected: non-zero, with message "Set POSTGRES_PASSWORD in .env". (Restore `.env`
immediately; it holds the owner's values. Never print it.)

Run: `scripts/set-db-password.sh && sleep 15 && docker compose ps`
Expected: `api` healthy. **This repairs the owner's current broken stack (C2).**

Run: `docker compose restart && sleep 20 && curl -s localhost:3000/api/health`
Expected: `{"ok":true,"db":true}`.

- [ ] **Step 7: README** — rewrite "Run it" for a non-developer: start, stop, update
  (`git pull && docker compose up -d --build`), logs (`docker compose logs -f api`), and
  the "password authentication failed" fix using `scripts/set-db-password.sh`.
- [ ] **Step 8: Commit** `A2: Reliable startup and required configuration`

---

### Task A3: Trustworthy backups and a restore drill

**Why:** Findings M1, M8. `pg_dump | gzip` without `pipefail` reports success on
failure. Backups depend on the api container running, are never rotated, and a restore
has never been rehearsed.

**Files:**
- Modify: `scripts/backup.sh`
- Modify: `scripts/restore.sh` (add the same `set -euo pipefail` and a confirmation
  prompt unless `--yes` is passed)
- Create: `scripts/restore-drill.sh`
- Modify: `README.md` (section "Backup and restore": schedule with cron, copy off the
  server, keep `.env` safe)

**Interfaces:**
- Produces: `scripts/backup.sh [DEST]` exits non-zero on any failure. Writes
  `db.sql.gz`, `attachments.tar.gz`, `manifest.txt` (now with `records:` and
  `incidents:` counts). Keeps the newest `KEEP_BACKUPS` (default 14) directories.

- [ ] **Step 1: `backup.sh` changes**
  - `set -euo pipefail`.
  - Don't run `docker compose up -d` (a backup must not change what is running).
    Require `db` to be running, else exit 1 with a clear message.
  - Attachments without the api container:
    `docker run --rm -v stabsstod_attachments:/a:ro stabsstod/api:latest tar czf - -C /a . > "$DEST/attachments.tar.gz"`
    (reuses the image already on the machine; no new image).
  - Integrity: `gzip -t "$DEST/db.sql.gz"`, and
    `zcat "$DEST/db.sql.gz" | grep -q "PostgreSQL database dump complete"` else exit 1.
  - Counts in the manifest:
    `docker compose exec -T db psql -U postgres -d "$DB" -tAc "select count(*) from records"`.
  - Rotation: `ls -1dt data/backups/*/ | tail -n +$((KEEP_BACKUPS+1)) | xargs -r rm -rf`.
    Print which directories were removed.
- [ ] **Step 2: Failure test (manual, scripted)** — with `db` stopped:
  `docker compose stop db; scripts/backup.sh /tmp/claude-bk-test; echo "exit=$?"`.
  Expected: `exit=1` and a message, no "Backup complete". Then `docker compose start db`.
- [ ] **Step 3: `scripts/restore-drill.sh BACKUP_DIR`** — spins up
  `docker compose -p stabsstod-drill` with its own volumes (reuse
  `docker-compose.e2e.yml` with `-p stabsstod-drill`), runs `restore.sh` against that
  project, compares `records` and `incidents` counts with `manifest.txt`, lists restored
  attachment files, prints `DRILL PASSED` or `DRILL FAILED`, then tears the drill project
  down with `down -v`. The live stack is never touched. (`restore.sh` must accept a
  `COMPOSE_PROJECT` env var to target the drill project; default unchanged.)
- [ ] **Step 4: Verify**

Run: `scripts/backup.sh && scripts/restore-drill.sh "$(ls -1dt data/backups/*/ | head -1)"`
Expected: `Backup complete`, then `DRILL PASSED` with matching counts.

- [ ] **Step 5: README** — "Backup and restore" for a non-developer: nightly cron line
  (`0 2 * * * cd /path/to/stabsstod && scripts/backup.sh >> data/backups/backup.log 2>&1`),
  copying `data/backups/` to another disk or machine, storing `.env` in a password
  manager, how to run the drill monthly.
- [ ] **Step 6: Commit** `A3: Trustworthy backups and restore drill`

---

### Task A4: ⛔ OWNER — Clean leftover test data from the live database

**Why:** The live DB contains test users (`ratelimit-user`, `policy-user`,
`policy2-user`, `sessions-user`, `testuser`, `m7admin`, …) created by tests before
Phase 0.

**Files:**
- Create: `scripts/list-test-users.sql` (read-only report)

- [ ] **Step 1:** Run the read-only report and show the owner the list: username,
  created_at, number of records authored, incident memberships:

```sql
SELECT u.username, u.created_at,
       (SELECT count(*) FROM records r WHERE r.author_id = u.id) AS records,
       (SELECT count(*) FROM incident_members m WHERE m.user_id = u.id) AS memberships
FROM users u ORDER BY u.created_at;
```

- [ ] **Step 2: ⛔ Ask the owner** which users to remove. Recommend: **disable** (not
  delete) users that authored records, because records reference them and are
  append-only. Delete only users with 0 records. Take a backup first
  (`scripts/backup.sh`).
- [ ] **Step 3:** Apply exactly what the owner approved via the admin API or SQL, then
  re-run the report and show the result.
- [ ] **Step 4: Commit** the report script: `A4: Report script for leftover test users`

**Checkpoint report Phase A** → owner. Demo: fresh login with forced password change
works; `docker compose restart` comes back healthy; the restore drill passes.

---

# Phase B — Make the team core work (branch `v1/phase-b-team-core`)

### Task B1: Sync engine pushes on every local write, retries periodically, cleans up

**Why:** Finding C3. Writes only sync on tab focus, online events or remote changes.
There's no periodic retry. `stop()` removes listeners that were never added (new arrow
functions), so listeners leak.

**Files:**
- Modify: `apps/web/src/localStore.ts` (`addLocalRecord` at ~line 157; add `onLocalWrite`)
- Modify: `apps/web/src/syncEngine.ts` (`start`/`stop` at ~lines 87–127)
- Test: `apps/web/src/syncEngine.test.ts` (add a `describe('SyncEngine — triggers')`)

**Interfaces:**
- Produces: `LocalStore.onLocalWrite(listener: () => void): () => void`;
  `SyncEngine.PERIODIC_MS = 20_000` (static, overridable in tests).

- [ ] **Step 1: Failing tests** — append to `syncEngine.test.ts` (reuses the file's
  `makeFetchStub`, `makeRecord`, `INCIDENT`, `BASE_URL`, `fakeAPI`)

```ts
describe('SyncEngine — triggers', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'usera' });
    engine = new SyncEngine(store, 'usera', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
  });

  it('pushes a local write without any other trigger', async () => {
    await engine.start();
    await engine.settle();
    await store.addLocalRecord(makeRecord({ id: 'rec-trigger-1', authorId: 'usera' }));
    await vi.waitFor(() => expect(fakeAPI.records.has('rec-trigger-1')).toBe(true), {
      timeout: 1000,
    });
  });

  it('retries periodically while records are pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await engine.start();
      await engine.settle();
      fakeAPI.fail = true;
      await store.addLocalRecord(makeRecord({ id: 'rec-retry-1', authorId: 'usera' }));
      await engine.settle();
      fakeAPI.fail = false;
      await vi.advanceTimersByTimeAsync(SyncEngine.PERIODIC_MS + 100);
      await engine.settle();
      expect(fakeAPI.records.has('rec-retry-1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops listening after stop()', async () => {
    await engine.start();
    await engine.settle();
    engine.stop();
    await store.addLocalRecord(makeRecord({ id: 'rec-after-stop', authorId: 'usera' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(fakeAPI.records.has('rec-after-stop')).toBe(false);
  });
});
```

- [ ] **Step 2: Run, expect FAIL** (first test times out; third may pass by accident.
  That's fine, it guards the cleanup).

Run: `cd apps/web && pnpm exec vitest run src/syncEngine.test.ts -t triggers`

- [ ] **Step 3: `localStore.ts`**

```ts
  private readonly writeListeners = new Set<() => void>();

  /** Called after every local write (M-B1): the sync engine pushes immediately. */
  onLocalWrite(listener: () => void): () => void {
    this.writeListeners.add(listener);
    return () => {
      this.writeListeners.delete(listener);
    };
  }
```

At the end of `addLocalRecord`, after `ingestRemoteRecords`:
`for (const listener of this.writeListeners) listener();`

- [ ] **Step 4: `syncEngine.ts`**: replace `start()` and `stop()`:

```ts
  static PERIODIC_MS = 20_000;
  private cleanups: Array<() => void> = [];
  private periodicTimer: ReturnType<typeof setInterval> | null = null;

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const onOnline = () => this.handleOnline();
    const onOffline = () => this.handleOffline();
    const onVisibility = () => {
      if (!document.hidden) void this.syncOnce();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(
      () => window.removeEventListener('online', onOnline),
      () => window.removeEventListener('offline', onOffline),
      () => document.removeEventListener('visibilitychange', onVisibility),
      this.store.onLocalWrite(() => void this.syncOnce()),
    );
    this.periodicTimer = setInterval(() => void this.syncOnce(), SyncEngine.PERIODIC_MS);
    await this.handleOnline();
  }

  stop(): void {
    this.running = false;
    this.pendingTrigger = false;
    this.disconnectSSE();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    if (this.periodicTimer !== null) clearInterval(this.periodicTimer);
    this.periodicTimer = null;
  }
```

- [ ] **Step 5: Run tests, expect PASS**; `scripts/check.sh`.
- [ ] **Step 6: Commit** `B1: Push on every local write and retry periodically`

---

### Task B2: One shared sync context per incident (all incident screens stay live)

**Why:** Dashboard, function home, wall display, sitrep, closure plan and evaluation each
create their own `LocalStore` and **never start a SyncEngine**. The wall display never
updates live, and writes made on the closure-plan and evaluation pages aren't pushed.

**Files:**
- Create: `apps/web/src/sync/IncidentSyncProvider.tsx`
- Create: `apps/web/src/layout/IncidentLayout.tsx`
- Modify: `apps/web/src/App.tsx`: nest all `incidents/:id…` routes under one parent
  route `incidents/:id` with `element: <RequireAuth><IncidentLayout /></RequireAuth>` and
  children `index` (workspace), `dashboard`, `home`, `sitrep`, `closure-plan`,
  `evaluation`, `wall`
- Modify: `apps/web/src/pages/IncidentDetail.tsx`, `Dashboard.tsx`, `FunctionHome.tsx`,
  `Wall.tsx`, `Sitrep.tsx`, `ClosurePlan.tsx`, `Evaluation.tsx`: delete
  `new LocalStore(...)` / `new SyncEngine(...)`; use `useIncidentSync()`
- Test: `apps/web/src/sync/IncidentSyncProvider.test.tsx`

**Interfaces:**
- Produces:

```ts
export interface IncidentSync {
  incidentId: string;
  store: LocalStore;
  status: SyncStatus;          // from syncEngine.ts
  syncNow: () => Promise<void>;
}
export function IncidentSyncProvider(props: { incidentId: string; userId: string; children: React.ReactNode }): JSX.Element;
export function useIncidentSync(): IncidentSync; // throws outside the provider
```

- `IncidentLayout` renders `<IncidentSyncProvider>` + `<Outlet />`. The wall route stays
  full-screen: `IncidentLayout` renders no chrome itself, and the workspace header stays
  inside `IncidentDetail`.

- [ ] **Step 1: Failing test** — `IncidentSyncProvider.test.tsx`: render the provider
  with a child that calls `useIncidentSync()` twice in two sibling components; assert both
  receive the **same** `store` object; assert unmounting the provider calls
  `engine.stop()` (spy via `vi.spyOn(SyncEngine.prototype, 'stop')`); assert
  `useIncidentSync()` outside the provider throws `/IncidentSyncProvider/`. Use the
  `__TEST_DEXIE__` mock pattern from `syncEngine.test.ts` and stub `fetch` to return empty
  pull results.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement the provider**

```tsx
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { LocalStore } from '../localStore.js';
import { SyncEngine, type SyncStatus } from '../syncEngine.js';

export interface IncidentSync {
  incidentId: string;
  store: LocalStore;
  status: SyncStatus;
  syncNow: () => Promise<void>;
}

const Ctx = createContext<IncidentSync | null>(null);

export function IncidentSyncProvider({ incidentId, userId, children }: {
  incidentId: string; userId: string; children: React.ReactNode;
}) {
  const store = useMemo(() => new LocalStore({ userId }), [userId]);
  const engine = useMemo(() => new SyncEngine(store, userId, incidentId), [store, userId, incidentId]);
  const [status, setStatus] = useState<SyncStatus>(engine.getStatus());

  useEffect(() => {
    const off = engine.onStatusChange(setStatus);
    void engine.start();
    return () => {
      off();
      engine.stop();
    };
  }, [engine]);

  const value = useMemo<IncidentSync>(
    () => ({ incidentId, store, status, syncNow: () => engine.syncOnce() }),
    [incidentId, store, status, engine],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useIncidentSync(): IncidentSync {
  const v = useContext(Ctx);
  if (!v) throw new Error('useIncidentSync must be used inside IncidentSyncProvider');
  return v;
}
```

- [ ] **Step 4: Implement `IncidentLayout`** — reads `id` from `useParams`, `user` from
  `useAuth`, renders
  `<IncidentSyncProvider incidentId={id} userId={user.id}><Outlet /></IncidentSyncProvider>`.
- [ ] **Step 5: Restructure routes** in `App.tsx` and migrate the seven pages. Pages that
  receive `store` as a prop from `IncidentDetail` (Logbook, FactBoard, …) keep their
  props; only the page-level `new LocalStore` calls go. Verify:

Run: `grep -rn "new LocalStore\|new SyncEngine" apps/web/src --include=*.tsx | grep -v test`
Expected: only `sync/IncidentSyncProvider.tsx`.

- [ ] **Step 6: Run all web tests**; fix page tests that constructed their own store by
  wrapping the page under test in `IncidentSyncProvider` (add a small
  `renderInIncident(ui, { incidentId, userId })` helper to `apps/web/src/testSetup.ts`).
- [ ] **Step 7: Manual check** — `docker compose up -d --build`. Open the dashboard and the
  wall display in two windows, add a log entry in a third: both update within 5 s.
- [ ] **Step 8: Commit** `B2: One shared live sync context per incident`

---

### Task B3: Real sync status in the header and a "Sync problems" panel

**Why:** The header shows a hard-coded pulsing dot labelled "Synk" whatever the state.
`plan.md` §5.3 requires rejected records to be visible in a "Sync problems" panel.

**Files:**
- Create: `apps/web/src/sync/SyncStatusBadge.tsx`
- Modify: `apps/web/src/pages/IncidentDetail.tsx` (header, ~lines 286–289), `Dashboard.tsx`
  header
- Modify: `apps/web/src/locales/sv.json`, `en.json`
- Test: `apps/web/src/sync/SyncStatusBadge.test.tsx`

**Interfaces:**
- Consumes: `useIncidentSync()` (B2); `LocalStore.getOutbox()` returns `OutboxEntry[]`
  with `status: 'pending' | 'rejected'` and `reason?`.
- Produces: `<SyncStatusBadge />` (no props).

- [ ] **Step 1: Failing tests** — render the badge in a provider whose context value is
  injected (export a `IncidentSyncContextForTests` provider from B2's file *only* if
  needed; prefer rendering with a store pre-filled through `addLocalRecord` and a fetch
  stub that rejects). Cases:
  - `state: 'synced'`, 0 pending → text "Synkad", green dot.
  - 3 pending → "3 väntar på synk", amber dot.
  - `state: 'offline'` → "Offline – 3 sparade lokalt", grey dot.
  - 1 rejected → red "1 synkproblem" button; clicking opens a list showing the entity type
    and `reason`, and a "Försök igen" button that calls `syncNow`.
- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement**; add keys (sv / en):
  `sync.synced` "Synkad" / "Synced"; `sync.pending` "{{count}} väntar på synk" /
  "{{count}} waiting to sync"; `sync.offline` "Offline – {{count}} sparade lokalt" /
  "Offline – {{count}} saved locally"; `sync.problems` "{{count}} synkproblem" /
  "{{count}} sync problems"; `sync.problems.title` "Synkproblem" / "Sync problems";
  `sync.retry` "Försök igen" / "Try again"; `sync.problems.explain` "Dessa ändringar
  godtogs inte av servern. De finns kvar på den här enheten." / "The server did not accept
  these changes. They are kept on this device."
- [ ] **Step 4: Replace the fake indicator** in both headers with `<SyncStatusBadge />`.
- [ ] **Step 5: Tests pass; `scripts/check.sh`; commit** `B3: Real sync status and sync problems panel`

---

### Task B4: Server enforces authorship and the retract rule

**Why:** Finding C5. `POST /api/sync/push` stores the client-supplied `authorId`, so
anyone can write as someone else. The "only author or chief/deputy may retract" rule
(`plan.md` §7) is client-side only.

**Files:**
- Modify: `apps/api/src/sync.ts` (push loop, ~lines 208–245)
- Modify: `apps/api/src/sync.test.ts` and every API test that pushes records
  (`export.test.ts`, `attachments.test.ts`, `m36.test.ts`, `geo.test.ts` if applicable):
  records must carry the pushing user's real id as `authorId`
- Test: new cases in `apps/api/src/sync.test.ts`

**Interfaces:**
- Consumes: `sessionUser.user_id` (already resolved at the top of the handler), `can()`
  from `@stabsstod/shared` with action `'retract'`.
- Produces: new rejection reasons `authorId must be the signed-in user` and
  `forbidden: only the author or chief/deputy may retract`.

- [ ] **Step 1: Failing tests** (inside `describe('POST /api/sync/push')`; `userId`,
  `adminId`, tokens and `makeRecord` already exist in the file. Extend `makeRecord` to
  honour `overrides.authorId`, `overrides.kind` and `overrides.functionId`)

```ts
    it('rejects a record whose authorId is not the signed-in user', async () => {
      const r = makeRecord(incidentId, { authorId: adminId, functionId: null });
      const res = await app.inject({
        method: 'POST', url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res.json().results[0]).toEqual({
        status: 'rejected',
        reason: expect.stringContaining('authorId must be the signed-in user'),
      });
    });

    it('rejects a retract of another user\'s entity by a staff member', async () => {
      const original = makeRecord(incidentId, { entityId: 'entity-retract-1', authorId: adminId, functionId: null });
      await app.inject({
        method: 'POST', url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [original] }),
      });
      const retract = makeRecord(incidentId, {
        entityId: 'entity-retract-1', authorId: userId, kind: 'retract',
        payload: { reason: 'test' }, functionId: null,
      });
      const res = await app.inject({
        method: 'POST', url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [retract] }),
      });
      expect(res.json().results[0].status).toBe('rejected');
    });

    it('lets the chief retract another user\'s entity', async () => {
      const detail = await app.inject({
        method: 'GET', url: `/api/incidents/${incidentId}`,
        headers: { cookie: `session=${adminToken}` },
      });
      const fnId: string = detail.json().functions[0].id;
      const patch = await app.inject({
        method: 'PATCH', url: `/api/incidents/${incidentId}/members/${userId}`,
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, role: 'staff_member', functionIds: [fnId] }),
      });
      expect(patch.statusCode).toBe(200);

      const own = makeRecord(incidentId, { entityId: 'entity-retract-2', authorId: userId, functionId: fnId });
      const put = await app.inject({
        method: 'POST', url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [own] }),
      });
      expect(put.json().results[0].status).toBe('accepted');

      const retract = makeRecord(incidentId, {
        entityId: 'entity-retract-2', authorId: adminId, kind: 'retract',
        payload: { reason: 'duplicate' }, functionId: fnId,
      });
      const res = await app.inject({
        method: 'POST', url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [retract] }),
      });
      expect(res.json().results[0].status).toBe('accepted');
    });
```

Note: `getIncidentActor` (`sync.ts:107`) reads role and function memberships on every
request, so the PATCH takes effect without logging in again.

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement** in the push loop, after the incidentId check:

```ts
      if (record.authorId !== sessionUser.user_id) {
        results.push({
          status: 'rejected',
          reason: `record ${record.id}: authorId must be the signed-in user`,
        });
        continue;
      }

      if (record.kind === 'retract') {
        const orig = await pool.query(
          `SELECT author_id FROM records
            WHERE incident_id = $1 AND entity_id = $2
            ORDER BY server_seq ASC LIMIT 1`,
          [incidentId, record.entityId],
        );
        // Unknown entity (original not synced yet): the retracting user counts as author.
        const originalAuthor: string = orig.rows[0]?.author_id ?? record.authorId;
        const rlForRetract = { ...recordLikeFromEnvelope(record), authorId: originalAuthor };
        if (!can(actor, 'retract' as Action, rlForRetract, { incidentStatus })) {
          results.push({
            status: 'rejected',
            reason: 'forbidden: only the author or chief/deputy may retract',
          });
          continue;
        }
      }
```

- [ ] **Step 4: Update the other API tests** so pushed records use the logged-in user's
  id. Run `scripts/check.sh` → all pass.
- [ ] **Step 5: Client check:** confirm every hook builds records with
  `authorId: user.id` (`grep -rn "authorId:" apps/web/src/hooks`). Fix any that don't.
- [ ] **Step 6: Commit** `B4: Server enforces authorship and retract rule`

---

### Task B5: Assign members to functions (and edit them)

**Why:** "Lägg till medlem" always sends `functionIds: []`
(`IncidentDetail.tsx:544`). Staff members can't be put in a function, so under the
default write rule they can't write anything. The API already supports
`POST /api/incidents/:id/members` and `PATCH /api/incidents/:id/members/:userId` with
`functionIds`.

**Files:**
- Create: `apps/web/src/pages/MemberEditor.tsx`
- Modify: `apps/web/src/pages/IncidentDetail.tsx` (replace the inline add-member form,
  ~lines 530–560; show member rows with function **names**, role label and an "Ändra"
  button that opens the editor)
- Modify: `apps/api/src/incidents.ts` (PATCH and POST members: run in a transaction;
  reject `functionIds` that don't belong to the incident with 400)
- Modify: `apps/web/src/pages/CreateIncident.tsx` (optional members section using the
  same editor, so the admin can name the chief of staff at creation)
- Test: `apps/web/src/pages/MemberEditor.test.tsx`, new cases in
  `apps/api/src/incidents.test.ts`

**Interfaces:**
- Produces:

```ts
export interface MemberEditorProps {
  users: { id: string; username: string; displayName: string | null }[];
  functions: { id: string; name: string }[];
  initial?: { userId: string; role: IncidentRole; functionIds: string[] };
  onSave: (v: { userId: string; role: IncidentRole; functionIds: string[] }) => Promise<void>;
  onCancel: () => void;
}
```

  (`IncidentRole` is the existing role union exported from `@stabsstod/shared`
  permissions; import it, don't redeclare.)

- [ ] **Step 1: Failing API tests** (`incidents.test.ts`): PATCH with a `functionId` from
  another incident → 400 and memberships unchanged; PATCH replaces memberships atomically
  (after the call, `GET /api/incidents/:id` shows exactly the new set).
- [ ] **Step 2: Failing UI test**: render `MemberEditor`, pick a user, role
  "Stabsmedlem", tick "Genomförande" and "Samverkan", click "Spara": `onSave` gets
  `{ userId, role: 'staff_member', functionIds: [idA, idB] }`. A role of `observer`
  disables the function checkboxes.
- [ ] **Step 3: Implement API** — wrap the DELETE/INSERT in
  `const client = await pool.connect(); await client.query('BEGIN') … COMMIT / ROLLBACK`.
  Validate with
  `SELECT id FROM staff_functions WHERE incident_id = $1 AND id = ANY($2)`: if the count
  differs, return 400 `{ error: 'unknown function for this incident' }`.
- [ ] **Step 4: Implement UI**, wire into `IncidentDetail` (call POST for new and PATCH for
  existing, then reload the incident). All labels via existing role keys
  (`shifts.role.*` hold the Swedish role names; add `members.*` keys for the form).
- [ ] **Step 5: Tests pass, `scripts/check.sh`, manual check:** a `staff_member` in
  "Genomförande" can create a log entry for Genomförande and is refused for another
  function.
- [ ] **Step 6: Commit** `B5: Assign incident members to functions`

---

### Task B6: Re-login on expired session and safe logout

**Why:** `plan.md` §5.5 requires a re-login dialog on 401 that never clears the outbox.
`docs/known-limitations.md` and the user guides promise "wipe local data on logout (warns
if unsynced items exist)", which doesn't exist.

**Files:**
- Create: `apps/web/src/components/ReloginDialog.tsx`
- Modify: `apps/web/src/contexts/AuthContext.tsx` (add `sessionExpired` state +
  `markSessionExpired()`; `logout({ wipeLocal }: { wipeLocal: boolean })`)
- Modify: `apps/web/src/syncEngine.ts` (on push/pull response 401 call an injected
  `onUnauthorized` callback and stop retrying until re-login; keep the outbox untouched)
- Modify: `apps/web/src/sync/IncidentSyncProvider.tsx` (pass `onUnauthorized: markSessionExpired`)
- Modify: `apps/web/src/App.tsx` (logout button opens a confirm dialog with the checkbox
  "Radera lokala data på den här enheten" and, when the outbox is non-empty, the warning
  "{{count}} ändringar är inte synkade och försvinner om du raderar")
- Tests: `syncEngine.test.ts` (401 → callback called, outbox length unchanged),
  `components/ReloginDialog.test.tsx`, `contexts/AuthContext.test.tsx`
  (`logout({ wipeLocal: true })` calls `LocalStore.delete()`; `false` doesn't)

**Interfaces:**
- Produces: `new SyncEngine(store, userId, incidentId, baseUrl?, opts?: { onUnauthorized?: () => void })`;
  `useAuth().sessionExpired: boolean`; `useAuth().markSessionExpired(): void`;
  `useAuth().logout(opts?: { wipeLocal?: boolean }): Promise<void>`.

- [ ] **Step 1: Failing tests** as listed above.
- [ ] **Step 2: Implement.** The dialog shows username (read-only) + password, calls
  `login()`, then clears `sessionExpired` and calls `syncNow()`. To count unsynced
  changes across incidents, `LocalStore.getPendingOutbox()` is per user DB. Use it.
- [ ] **Step 3: Tests pass; `scripts/check.sh`; commit** `B6: Re-login on 401 and safe logout`

---

### Task B7: Navigation: every feature reachable

**Why:** Findings H1, H2. Sitrep, closure plan, evaluation and wall display have no links.
The Reports tab says "Kommer senare". Archive export has no UI. "Öppna" lands on a
dashboard with no way into the workspace.

**Files:**
- Create: `apps/web/src/pages/Reports.tsx`
- Modify: `apps/web/src/pages/IncidentDetail.tsx` (reports tab renders `<Reports />`;
  header gets links "Översikt" → dashboard and "Min funktion" → function home)
- Modify: `apps/web/src/pages/Dashboard.tsx` (header link "Till arbetsytan" →
  `/incidents/:id`; keep "Tillbaka")
- Modify: `apps/web/src/pages/FunctionHome.tsx` (same link)
- Modify: `apps/web/src/pages/Incidents.tsx` ("Öppna" → `/incidents/:id/dashboard` for
  chief/deputy/decision maker, else `/incidents/:id/home`; second link "Arbetsyta")
- Modify: locales
- Test: `apps/web/src/pages/Reports.test.tsx`

**Interfaces:**
- Consumes: existing API `POST /api/export/archive` (see `apps/api/src/export.ts` for the
  request body and response type: read it before writing the client call), `useIncidentSync()`.
- Produces: `<Reports incidentId={string} actor={Actor | null} />` with cards:
  Lägesrapport (link), Arkivexport (button, downloads the file the API returns),
  Avvecklingsplan (link), Utvärdering (link), Väggvisning (link, opens in a new tab).
  Cards the actor can't use are shown disabled with the reason, using
  `can()` from `@stabsstod/shared`.

- [ ] **Step 1: Failing test**: render `Reports` for a chief: five cards with correct
  `href`s; clicking "Arkivexport" calls `fetch('/api/export/archive', { method: 'POST', … })`
  and triggers a download (assert `URL.createObjectURL` called). For an observer the
  export button is disabled.
- [ ] **Step 2: Implement + wire links; remove the now-unused
  `incidents.placeholder.comingSoon` key and the other `*.comingSoon` / `*.placeholder`
  keys that no code uses** (`logbook.comingSoon`, `factItem.comingSoon`,
  `situationSnapshot.comingSoon` and their `.placeholder` siblings) from both locale files.
- [ ] **Step 3: Manual check**: from the incident list, every page in the route table
  can be reached by clicking only.
- [ ] **Step 4: `scripts/check.sh`; commit** `B7: Every feature reachable from navigation`

---

### Task B8: Correct time entry and Swedish 24-hour display everywhere

**Why:** Finding H4. `CreateIncident.tsx:38,66` shows UTC and saves the typed value as
UTC, so times are off by 1–2 h. Ten places use `toLocaleString()` with no locale (US
12-hour format in an English browser). The elapsed-time counter doesn't tick.

**Files:**
- Create: `apps/web/src/time.ts`
- Test: `apps/web/src/time.test.ts`
- Modify: `CreateIncident.tsx`, `Timeline.tsx:438`, and every
  `toLocaleString()/toLocaleDateString()/toLocaleTimeString()` call without arguments
  (`FactBoard.tsx:334`, `SituationEditor.tsx:330`, `MissionDirection.tsx:199`,
  `Incidents.tsx:135`, `Logbook.tsx:342`, `EntityHistory.tsx:21`, `Tasks.tsx:224,372`,
  `Decisions.tsx:430`, `ConflictBanner.tsx:31`), plus every `datetime-local` input
  (`grep -rn 'datetime-local' apps/web/src --include=*.tsx`)
- Modify: `IncidentDetail.tsx` (elapsed counter re-renders every second)

**Interfaces:**
- Produces (`time.ts`), with `tz` defaulting to the admin display-timezone setting that
  already exists (read how `Settings.tsx`/`Account.tsx` fetch it; expose it via a
  `useDisplayTimeZone()` hook in the same file):

```ts
export function toDateTimeLocal(isoUtc: string, tz: string): string;       // 'YYYY-MM-DDTHH:mm' in tz
export function fromDateTimeLocal(local: string, tz: string): string;       // ISO UTC
export function formatDateTime(isoUtc: string, lang: 'sv' | 'en', tz: string): string; // '2026-12-07 20:23'
export function formatTime(isoUtc: string, lang: 'sv' | 'en', tz: string): string;     // '20:23'
export function useDisplayTimeZone(): string;
export function useNow(intervalMs?: number): number; // ticking clock for counters
```

- [ ] **Step 1: Failing tests** (`time.test.ts`)

```ts
import { describe, expect, it } from 'vitest';
import { formatDateTime, fromDateTimeLocal, toDateTimeLocal } from './time.js';

const TZ = 'Europe/Stockholm';

describe('time helpers', () => {
  it('winter: local 14:00 Stockholm is 13:00 UTC', () => {
    expect(fromDateTimeLocal('2026-12-07T14:00', TZ)).toBe('2026-12-07T13:00:00.000Z');
  });
  it('summer: local 14:00 Stockholm is 12:00 UTC', () => {
    expect(fromDateTimeLocal('2026-07-01T14:00', TZ)).toBe('2026-07-01T12:00:00.000Z');
  });
  it('round-trips', () => {
    expect(toDateTimeLocal('2026-12-07T13:00:00.000Z', TZ)).toBe('2026-12-07T14:00');
  });
  it('formats 24-hour ISO-style in both languages', () => {
    expect(formatDateTime('2026-12-07T19:23:00Z', 'sv', TZ)).toBe('2026-12-07 20:23');
    expect(formatDateTime('2026-12-07T19:23:00Z', 'en', TZ)).toBe('2026-12-07 20:23');
  });
});
```

- [ ] **Step 2: Run, expect FAIL.**
- [ ] **Step 3: Implement with `Intl.DateTimeFormat` only** (no date library). For
  `fromDateTimeLocal`: parse the parts and treat them as UTC to get a guess, compute the
  zone offset at that instant with `Intl.DateTimeFormat(…, { timeZone: tz, … }).formatToParts`,
  subtract it, then re-check the offset at the corrected instant (handles DST edges).
  Format with `formatToParts` and assemble `YYYY-MM-DD HH:mm` so the output doesn't
  depend on locale punctuation.
- [ ] **Step 4: Replace all call sites.** Verify:

Run: `grep -rnE "toLocale(Date|Time)?String\(\)|toISOString\(\)\.slice\(0, ?16\)|\+ ?':00Z'" apps/web/src --include=*.tsx | grep -v test`
Expected: no output.

- [ ] **Step 5: Elapsed counter** uses `useNow(1000)`.
- [ ] **Step 6: `scripts/check.sh`; commit** `B8: Correct time entry and 24-hour display`

---

### Task B9: Conflict resolution and history on every entity type

**Why:** `plan.md` §5.2 says every entity shows a conflict badge, can be resolved by
anyone with write access, and has a history view. Today `ConflictBanner` is used only in
Logbook and FactBoard, and `EntityHistory` only in Logbook. Carried defects M18 (diff
labels) and M19 (per-field detail) belong here too.

**Files:**
- Create: `apps/web/src/components/EntityActions.tsx`
- Create: `apps/web/src/hooks/useResolveConflict.ts`
- Modify (one at a time, each with its existing test file extended): `FactBoard.tsx`,
  `SituationEditor.tsx`, `ScenarioBoard.tsx`, `MissionDirection.tsx`, `Decisions.tsx`,
  `Tasks.tsx`, `Timeline.tsx`, `Briefings.tsx`, `Shifts.tsx`, `Actors.tsx`,
  `Resources.tsx`, `Attachments.tsx`, `MapDraw.tsx` (feature popup), `ClosurePlan.tsx`,
  `Evaluation.tsx`, `Logbook.tsx` (switch to the shared component)
- Modify: `apps/web/src/components/ConflictBanner.tsx` (per-field diff with labels from
  `packages/shared/src/diff.ts`)
- Tests: `components/EntityActions.test.tsx`, `hooks/useResolveConflict.test.ts`, plus
  one "shows conflict badge and history" test per modified page

**Interfaces:**
- Consumes: `materialize()` output from `@stabsstod/shared` (heads, current,
  `conflict: boolean`); `LocalStore.addLocalRecord`; `diff.ts` exports (read the file for
  exact names before use).
- Produces:

```ts
export function useResolveConflict(store: LocalStore): (args: {
  entity: MaterializedEntity;          // from localStore.ts
  chosenPayload: unknown;              // payload of the version the user keeps (may be merged)
  actorUserId: string;
  functionId: string | null;
}) => Promise<void>; // writes one 'put' record whose parentIds = ALL current head ids

export interface EntityActionsProps {
  entity: MaterializedEntity;
  fieldLabels: Record<string, string>; // i18n'd labels for the diff view
  canWrite: boolean;                   // from can()
  onResolved?: () => void;
}
export function EntityActions(props: EntityActionsProps): JSX.Element; // "Versioner" button + badge + resolve dialog
```

- [ ] **Step 1: Failing tests for the hook**: given an entity with two heads, the written
  record's `parentIds` equals both head ids (any order) and `kind === 'put'`; after
  ingest `materialize` reports no conflict.
- [ ] **Step 2: Failing component test**: entity with conflict → badge "Konflikt" visible;
  dialog lists both versions with per-field differences labelled by `fieldLabels`;
  choosing one calls the hook; `canWrite=false` hides the resolve button but still shows
  history.
- [ ] **Step 3: Implement hook + component.**
- [ ] **Step 4: Apply to each module in the list**, one commit per 3–4 modules (sub-steps
  B9a–B9d) so reviewers can follow. For each page, the added test creates two concurrent
  versions in the store and asserts the badge and the history button.
- [ ] **Step 5: `scripts/check.sh`; commits** `B9a..B9d: Conflict and history on <modules>`

---

### Task B10: Two-user live sync end-to-end test

**Why:** Proves Definition of Done #3 and guards C3 against regressions.

**Files:**
- Create: `e2e/tests/two-users.test.ts`

- [ ] **Step 1: Write the test**: two browser contexts (`browser.newContext()` twice),
  admin creates an incident and adds `e2e-staff` to "Genomförande" via the UI (B5). Staff
  writes a log entry. Within 5 s the chief's logbook shows it **without any reload,
  focus change or click** (`await expect(page.getByText(text)).toBeVisible({ timeout: 5000 })`).
  Then the reverse direction. Then the chief's wall display page (B2) shows a new task
  within 5 s.
- [ ] **Step 2: Run** `cd e2e && pnpm e2e two-users` → PASS. Also run with B1 reverted
  locally (`git stash` the B1 change on a scratch branch) to confirm it would fail; note
  the result in the checkpoint report.
- [ ] **Step 3: Commit** `B10: Two-user live sync e2e test`

**Checkpoint report Phase B** → owner. Demo: two laptops, one log entry, appears on the
other and on the wall display without touching anything.

---

# Phase C — Deployment the way it will really run (branch `v1/phase-c-deploy`)

### Task C1: Reverse-proxy requirements, example nginx config, trustProxy, docs

**Why:** Decision D1 and finding H5. README and admin guide still describe Caddy. The
proxy requirements aren't written down. The api doesn't trust `X-Forwarded-For`, so the
login lockout sees all users as one IP (M5).

**Files:**
- Create: `docs/reverse-proxy.md`
- Create: `deploy/nginx/stabsstod.conf.example`
- Modify: `apps/api/src/app.ts` (`Fastify({ trustProxy: config.TRUST_PROXY, … })`)
- Modify: `apps/api/src/auth.ts` (use `req.ip`, which honours trustProxy, for the
  rate-limit key)
- Modify: `apps/api/src/app.ts` static serving: send `Cache-Control: no-cache` for
  `/sw.js`, `/index.html` and the SPA fallback; `public, max-age=31536000, immutable` for
  `/assets/*`
- Modify: `README.md`, `docs/admin.md`, `docs/known-limitations.md`, `AGENTS.md` (remove
  every Caddy reference: `grep -rni caddy README.md docs AGENTS.md` must return only the
  history note in `docs/decisions.md`)
- Create: `apps/web/src/components/OfflineDiagnostic.tsx` + show it on the Account page
  (the README already promises "Offline support: active / not available — why")
- Tests: `apps/api/src/security.test.ts` (cache headers; with `TRUST_PROXY=true` two
  different `X-Forwarded-For` values have separate lockout budgets);
  `OfflineDiagnostic.test.tsx`

- [ ] **Step 1: Failing API tests** for trustProxy and cache headers.
- [ ] **Step 2: Implement api changes.**
- [ ] **Step 3: `deploy/nginx/stabsstod.conf.example`**

```nginx
# Example: nginx in front of Stabsstöd. Replace server_name and certificate paths.
server {
    listen 443 ssl;
    http2 on;
    server_name stabsstod.example.internal;

    ssl_certificate     /etc/nginx/certs/stabsstod.crt;   # from your internal CA
    ssl_certificate_key /etc/nginx/certs/stabsstod.key;

    client_max_body_size 30m;            # >= MAX_UPLOAD_MB

    location /api/events {               # live updates (Server-Sent Events)
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Connection '';
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 1h;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}

server {                                  # redirect plain HTTP
    listen 80;
    server_name stabsstod.example.internal;
    return 301 https://$host$request_uri;
}
```

- [ ] **Step 4: Test the example for real**: run `nginx:stable` in a throwaway container
  (`docker run --rm --network host -v …`) with a certificate from a throwaway local CA
  generated with `openssl` in the scratchpad. Trust that CA in a Playwright Chromium
  context, open the app over `https://`, and assert
  `navigator.serviceWorker.controller` is non-null after reload, and that the SSE request
  `/api/events` stays open (`read_network_requests` / Playwright `page.on('request')`).
  Record the commands in `docs/reverse-proxy.md` under "How to verify your proxy".
  (Uses the `nginx:stable` image only for this test. ⛔ Ask the owner before pulling it if
  the machine is air-gapped.)
- [ ] **Step 5: `docs/reverse-proxy.md`** for a non-developer: the five requirements from
  `docs/decisions.md` with *why* for each, certificate options (internal CA with long
  validity recommended, public certificate trade-off), how to install the CA on Windows,
  macOS, iOS, Android, the example config, the verification steps, and setting
  `TRUST_PROXY=true` and `BIND_ADDRESS` in `.env`.
- [ ] **Step 6: Offline diagnostic**: shows "Offline-stöd: aktivt" or "Offline-stöd: inte
  tillgängligt" plus the reason: `!isSecureContext` → "Sidan är inte HTTPS"; no
  `navigator.serviceWorker` → "Webbläsaren stöder inte offline"; registration error →
  its message. Tests stub `isSecureContext` and `navigator.serviceWorker`.
- [ ] **Step 7: `scripts/check.sh`; commit** `C1: Reverse proxy requirements, trustProxy, offline diagnostic`

---

### Task C2: Production-grade API image

**Why:** Finding M4. The image runs TypeScript through `tsx` (a dev tool), contains the
whole dev toolchain, and builds the web app in the runtime image.

**Files:**
- Modify: `apps/api/Dockerfile` (multi-stage)
- Modify: `apps/api/package.json` (scripts `build`, `start:prod`)
- Modify: `.dockerignore` (exclude `data/`, `e2e/`, `**/node_modules`, `**/dist` except
  as built in the image)

**Interfaces:**
- Produces: image `stabsstod/api:latest` whose CMD is
  `node dist/migrate.js && node dist/index.js`; image contains production
  `node_modules` only.

- [ ] **Step 1: Bundle the API with esbuild** (already present as a transitive
  dependency of vite/tsx. Add it as a direct devDependency of `apps/api` with
  `pnpm --filter @stabsstod/api add -D esbuild` so the version is pinned in the lockfile;
  this is a dev-only tool, not a runtime dependency):
  `"build": "esbuild src/index.ts src/migrate.ts --bundle --platform=node --format=esm --target=node22 --outdir=dist --packages=external --alias:@stabsstod/shared=../../packages/shared/src/index.ts"`.
  Check `packages/shared/package.json` `exports` first. If shared is consumed as TS
  source, the alias above bundles it in. Fix `MIGRATIONS_DIR` and `WEB_DIST` path
  resolution to work from `dist/` (use env `MIGRATIONS_DIR` / `WEB_DIST` with the current
  values as defaults, and set them in the Dockerfile).
- [ ] **Step 2: Multi-stage Dockerfile**: `build` stage (install all, build shared/web/api,
  then `pnpm --filter @stabsstod/api deploy --prod /out`); `runtime` stage `node:22-alpine`
  copying `/out`, `apps/api/dist`, `apps/web/dist`, `drizzle/`; `USER node`; `HEALTHCHECK`
  stays in compose.
- [ ] **Step 3: Verify**

Run: `docker compose build api && docker image ls stabsstod/api --format '{{.Size}}'`
(note before/after size in the report), then `docker compose up -d && sleep 20 && scripts/smoke.sh`
→ passes; `cd e2e && pnpm e2e` → passes.

- [ ] **Step 4: Commit** `C2: Production API image`

---

### Task C3: ⛔ OWNER (D2) — Offline place search and kommun/län boundaries

**Why:** Finding H3. The `places` and `admin_areas` tables are never filled, so place
search always says "Inga träffar". Carried defects M31: search sort order, and
`markAsAffected` bypasses the outbox.

- [ ] **Step 0: ⛔ Ask the owner (D2)** which source to use. It's downloaded once, on a
  machine with internet, like the map. Present the options with pros and cons:
  1. **Recommended: OpenStreetMap extract for Sweden** (the same data family as the map;
     places, kommun = admin_level 7, län = admin_level 4). Free, one source. Needs a
     one-time conversion step to GeoJSON on the connected machine (`osmium`/`ogr2ogr` in a
     throwaway Docker container).
  2. **Lantmäteriet / SCB open data** for boundaries plus OSM for places: authoritative
     boundaries, but two sources and different licences.
  3. **Places only from the existing PMTiles `places` layer**: no new download, but no
     kommun/län polygons and a new decoding dependency.

  Record the answer in `docs/decisions.md`. Whatever the source, the importer below reads
  plain GeoJSON, so the app code doesn't depend on the choice.

**Files:**
- Create: `scripts/import-places.ts` (run with `docker compose run --rm api node dist/import-places.js <places.geojson> <areas.geojson>`; add it to the esbuild entry points from C2)
- Create: `scripts/prepare-places.sh` (connected machine only; implements the chosen source → two GeoJSON files in `data/places/`)
- Modify: `apps/api/src/geo.ts` (sort: exact match, then prefix, then trigram similarity desc, then population desc if present)
- Modify: `apps/web/src/components/GeoSearch.tsx` (`markAsAffected` creates a `map_feature` through the normal hook → outbox)
- Modify: `README.md` air-gapped section, `docs/admin.md`
- Tests: `apps/api/src/importPlaces.test.ts` (importing a 3-feature fixture twice gives 3
  rows, i.e. idempotent via `ON CONFLICT`; a feature without a name is skipped and
  counted in the summary), `geo.test.ts` (sort order: "Norrtälje" before "Norrtäljevägen"),
  `GeoSearch` test (marking as affected adds an outbox entry)

**Interfaces:**
- Produces: importer input format. Places: FeatureCollection of Points with
  `properties: { name: string; kind: string; kommun?: string; lan?: string; population?: number }`.
  Areas: FeatureCollection of (Multi)Polygons with
  `properties: { name: string; kind: 'kommun' | 'lan'; code?: string }`. Output summary:
  `imported N places, M areas, skipped K (reason counts)`.

- [ ] **Steps:** failing tests → implement importer (batches of 1000 in a transaction;
  upsert on `(name, kind, lat, lon)` for places and `(name, kind)` for areas; add a
  migration `drizzle/0008_places_unique.sql` for those unique indexes) → fix sort →
  fix `markAsAffected` → run the real import on the dev machine → search "Norrtälje"
  returns the town and the kommun → commit `C3: Offline place and area search`.

**Checkpoint report Phase C** → owner. Demo: app opened over HTTPS through nginx, offline
diagnostic says active, place search finds Norrtälje.

---

# Phase D — Feature completeness and polish (branch `v1/phase-d-complete`)

### Task D1: i18n correctness: interpolation, missing keys, untranslated values

**Why:** Nine Swedish strings use `{x}` instead of `{{x}}`, including the admin's
"Nytt tillfälligt lösenord: {password}", so the admin can't see a reset password. Five
keys used in code are missing. Raw values (`active`, `chief_of_staff`,
`Regular user`, `storm, fire, …`, `Small (4 functions) (4 funktioner)`) leak into the UI.

**Files:**
- Modify: `apps/web/src/i18n.test.ts` (two new tests)
- Modify: `apps/web/src/locales/sv.json`, `en.json`
- Modify: `IncidentDetail.tsx` (status and role labels), `Incidents.tsx`,
  `CreateIncident.tsx` (placeholder; preset label shows only the localised name, with no
  duplicate count suffix), `IncidentDetail.tsx` "Regular user" option, any other raw
  enum rendering found by Step 3

- [ ] **Step 1: Failing tests** in `i18n.test.ts`

```ts
import { readdirSync, readFileSync, statSync } from 'fs';
import { join } from 'path';
import sv from './locales/sv.json';
import en from './locales/en.json';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return sourceFiles(p);
    return /\.tsx?$/.test(f) && !/\.test\./.test(f) ? [p] : [];
  });
}

it('uses only {{double}} brace interpolation', () => {
  const single = /(^|[^{])\{[a-zA-Z]+\}(?!\})/;
  const bad = [...Object.entries(sv), ...Object.entries(en)]
    .filter(([, v]) => typeof v === 'string' && single.test(v))
    .map(([k]) => k);
  expect(bad).toEqual([]);
});

it('every literal t() key used in source exists in sv.json', () => {
  const keys = new Set(Object.keys(sv));
  const used = new Set<string>();
  for (const file of sourceFiles(join(__dirname))) {
    for (const m of readFileSync(file, 'utf8').matchAll(/\bt\(\s*['"]([a-zA-Z0-9_.]+)['"]/g)) {
      used.add(m[1]);
    }
  }
  const missing = [...used].filter(
    (k) => !keys.has(k) && ![...keys].some((x) => x.startsWith(`${k}_`)),
  );
  expect(missing).toEqual([]);
});
```

(Adjust to the existing import style in `i18n.test.ts`; the locale files are flat
key → string maps.)

- [ ] **Step 2: Run, expect FAIL** listing the 9 + 5 keys.
- [ ] **Step 3: Fix all**, then hunt raw enum output:
  `grep -rnE "\{(incident|inc|m|member|row)\.(status|role)\}" apps/web/src --include=*.tsx`
  and render through `t('incidents.status.<value>')` / role keys.
- [ ] **Step 4: Manual sweep in both languages** of every route (list from B7). Fix any
  English-in-Swedish (or Swedish-in-English) text you find; list what you fixed in the
  commit message.
- [ ] **Step 5: `scripts/check.sh`; commit** `D1: i18n interpolation, missing keys, raw values`

---

### Task D2: Show people and functions by name, never by id

**Why:** Log entries show the author as a UUID; the header shows "Min funktion" as
function ids.

**Files:**
- Create: `apps/web/src/hooks/useMemberNames.ts`
- Modify: `IncidentDetail.tsx` (pass members down or put them in a small
  `IncidentMetaContext` next to the sync provider in `IncidentLayout`; prefer the context
  so all pages get it), `Logbook.tsx`, `EntityHistory.tsx`, `ConflictBanner.tsx`,
  `Tasks.tsx`, `Decisions.tsx`, `Shifts.tsx`, `Briefings.tsx`, `FactBoard.tsx`,
  `Dashboard.tsx`, `Wall.tsx`: every place that renders a `*UserId`/`authorId`/`functionId`
- Test: `hooks/useMemberNames.test.ts`, and update the affected page tests

**Interfaces:**
- Produces: `useMemberNames(): { userName(id: string): string; functionName(id: string | null): string }`.
  Unknown id → `t('common.unknownUser')` ("Okänd användare") / `t('common.incidentWide')`
  ("Hela insatsen") for `null`; `userName` prefers `displayName`, falls back to
  `username`.

- [ ] Steps: failing hook test → implement → replace call sites (verify with
  `grep -rnE "\{[a-zA-Z.]*(authorId|UserId|functionId)\}" apps/web/src --include=*.tsx`
  → no output) → `scripts/check.sh` → commit `D2: Names instead of ids`.

---

### Task D3: ⛔ OWNER (D4) — Protected values per the MSB handbook

**Why:** `plan.md` §3 lists the five MSB skyddsvärden; the app uses a different list
(`life, health, property, environment, critical_society` in
`packages/shared/src/entityRegistry.ts:72`).

- [ ] **Step 0: ⛔ Confirm with the owner** (stored values change). Proposed new enum:
  `life_health` (Människors liv och hälsa), `society_functionality` (Samhällets
  funktionalitet), `democracy_rights` (Demokrati, rättssäkerhet och mänskliga fri- och
  rättigheter), `environment_economy` (Miljö och ekonomiska värden),
  `national_sovereignty` (Nationell suveränitet).

**Files:**
- Modify: `packages/shared/src/entityRegistry.ts` (schema accepts old **and** new values,
  because append-only data can't be migrated; add
  `normalizeProtectedValue(old): New` mapping `life|health → life_health`,
  `critical_society → society_functionality`, `environment|property → environment_economy`)
- Modify: `SituationEditor.tsx` (offers only the five new values), `Wall.tsx`,
  `Sitrep.tsx`, `Dashboard.tsx` (display via `normalizeProtectedValue`, deduplicated)
- Modify: locales
- Tests: `entityRegistry.test.ts` (old payload still validates; new values validate;
  mapping table), `SituationEditor.test.tsx` (five MSB checkboxes)

- [ ] Steps: failing tests → implement → `scripts/check.sh` → commit `D3: MSB protected values`.

---

### Task D4: Workspace layout and remaining small defects

**Why:** Polish findings. The functions/members admin block repeats under every tab.
Sitrep shows "Genererad (date)" (fixed by D1's interpolation, verify here). Carried
defect M20: the mission acknowledge action lacks a dedicated flow in some paths. Phone
camera capture (`plan.md` §5.6) is missing.

**Files:**
- Modify: `IncidentDetail.tsx` (move the functions + members sections into the "Stab"
  tab only)
- Modify: `MissionDirection.tsx` + `Dashboard.tsx` + `FunctionHome.tsx` (when a mission
  version is unacknowledged and the actor is the chief, show one "Bekräfta uppdraget"
  button in all three places, all calling the same hook function from
  `useMissionDirection.ts`)
- Modify: `Attachments.tsx` (second file input `accept="image/*" capture="environment"`
  labelled "Ta foto", visible on touch devices: `matchMedia('(pointer: coarse)')`)
- Tests: extend `MissionDirection.test.tsx`, `Dashboard.test.tsx`, `Attachments.test.tsx`,
  `IncidentDetail.test.tsx` (members block only on the Stab tab)

- [ ] Steps: failing tests → implement → `scripts/check.sh` → commit `D4: Layout, acknowledge flow, camera capture`.

---

### Task D5: Feature-by-feature acceptance sweep against plan.md

**Why:** Definition of Done #5. The old milestones were marked done on unit tests alone;
this task checks every module through the UI against its milestone's **Accept** line in
`plan.md` §10.

**Files:**
- Create: `docs/acceptance-v1.md` (table: milestone, accept criterion, how tested, result,
  issue link/notes)
- Create/extend: `e2e/tests/modules.test.ts`, one `test()` per module from M15–M37, each
  doing the smallest real user action that proves the Accept line (create, edit →
  version 2 visible in history, retract with reason → struck through, permission refusal
  for a foreign function)

- [ ] **Step 1:** For each milestone M15–M37 read only its Accept line
  (`grep -n '^## M<n>' plan.md` then `sed -n`), write the e2e test, run it.
- [ ] **Step 2:** Every failure becomes its own fix task appended to this plan as
  `D5.<n>` with the same structure (failing test already exists = Step 1 done). ⛔ If a
  fix needs a data-model change or is larger than a day, stop and ask.
- [ ] **Step 3:** Fill `docs/acceptance-v1.md`; commit `D5: Acceptance sweep` and each
  fix as `D5.<n>: <title>`.

**Checkpoint report Phase D** → owner, including `docs/acceptance-v1.md`.

---

# Phase E — Prove it (branch `v1/phase-e-prove`)

### Task E1: Offline scenario and kill-the-server test

**Why:** Definition of Done #4. Offline mode was never verified in a real browser, and
nothing tests a server crash mid-sync.

**Files:**
- Modify: `e2e/tests/offline-scenario.test.ts` (run against the e2e stack on
  `http://localhost:3101`; `localhost` is a secure context, so the service worker
  installs)
- Create: `e2e/tests/resilience.test.ts`

- [ ] **Step 1: Offline scenario** must assert, in order: service worker controls the page;
  `context.setOffline(true)`; reload still shows the workspace; create 3 entries; badge
  shows "Offline – 3 sparade lokalt"; `setOffline(false)`; within 10 s badge says
  "Synkad"; a second user sees all 3.
- [ ] **Step 2: Resilience**: start a loop writing 50 log entries; after ~20,
  `docker compose -p stabsstod-e2e -f docker-compose.e2e.yml kill api`, wait 5 s, `start api`.
  After the loop and a settle, server count via the API (`GET /api/sync/pull`) is exactly
  50, with no duplicates (count distinct `entityId`), and the outbox is empty.
- [ ] **Step 3: Power-loss on the DB**: same as Step 2 but `kill db`; also assert the
  api recovers on its own (healthcheck healthy within 60 s thanks to `restart`).
- [ ] **Step 4: Commit** `E1: Offline and resilience end-to-end tests`

---

### Task E2: Clean-machine install rehearsal

**Why:** Definition of Done #1 and #8: the README must be enough on its own.

- [ ] **Step 1:** In a fresh directory (`git clone` of the repo into the scratchpad), follow
  the README **literally**, as the owner would: `.env` from the example, start, first
  login, create users and incident, add a log entry, backup, `docker compose down -v`,
  restore, verify the log entry is back, reboot test (`docker compose restart` and, if
  allowed, a host restart ⛔ ask first).
- [ ] **Step 2:** Every place where the README was unclear or wrong gets fixed in the
  README in the same task. Record the transcript (commands + outputs) in
  `docs/acceptance-v1.md` under "Install rehearsal".
- [ ] **Step 3: Commit** `E2: Install rehearsal and README fixes`

---

### Task E3: Final review, docs and release candidate

**Files:**
- Modify: `docs/known-limitations.md` (rewrite: only what is still true; carried
  defects either fixed or moved to a "v1.1" list with a reason)
- Modify: `docs/user-guide-sv.md`, `docs/user-guide-en.md`, `docs/admin.md` (new
  navigation, member editor, sync badge, reports hub, re-login, logout wipe, offline
  diagnostic)
- Modify: `README.md` status line, `PROGRESS.md` ("v1 completion: done")

- [ ] **Step 1:** Run the `requesting-code-review` skill over `main..v1/phase-e-prove`
  (whole v1 diff); fix every Critical/Important finding as `E3.<n>` tasks.
- [ ] **Step 2:** Update docs as listed.
- [ ] **Step 3:** Full evidence run: `scripts/check.sh` and `cd e2e && pnpm e2e`, with
  outputs pasted into `docs/acceptance-v1.md`; tick every item of "Definition of done for
  v1" with a link to its evidence.
- [ ] **Step 4:** Commit `E3: Final review, docs, v1 release candidate`. ⛔ Ask the owner
  before tagging `v1.0.0`.

**Final checkpoint report** → owner: the Definition of Done checklist with evidence,
honest list of what wasn't tested, and the v1.1 list.

---

## Task dependency overview

```
0.1 ─► 0.2 ─► A1 ─► A2 ─► A3 ─► A4
                    │
                    └──────────► B1 ─► B2 ─► B3
                                  │     ├─► B6
                                  │     └─► B7
                    B4 (after 0.1)      B5 (after 0.1)   B8 (after B2)
                    B9 (after B2, B8) ─► B10 (after B1, B2, B5)
C1 (after A2) ─► C2 ─► C3
D1 ─► D2 (after B2) ─► D3 ─► D4 ─► D5 (after all B, C)
E1 (after B3, C2) ─► E2 ─► E3
```

Tasks that only touch disjoint files and have no arrow between them (e.g. B4 and B5;
D1 and C1) may run in parallel subagents in separate git worktrees, then merge in plan
order.
