# Build warnings and offline-cache risks — fix plan

> **For agentic workers:** execute task by task (subagent-driven-development or
> executing-plans). Each task: failing check first, fix, `scripts/check.sh`, commit
> `BW<n>: <title>` ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
> Work on branch `fix/build-warnings`.

**Goal:** Remove the two build warnings the owner saw, and close the offline-cache
risks found while investigating them, so the installed app keeps working offline as
the code grows.

**Source:** owner's terminal output of `docker compose up -d --build` on 2026-12-09,
reproduced locally with `pnpm exec vite build` in `apps/web`.

## What the log shows (plain language)

The build **succeeded**. Nothing in the log is an error. There are two warnings:

1. **"Some chunks are larger than 500 kB"**. The whole web app is one JavaScript file
   of 2,072 kB (540 kB compressed). It works, but it is slow to load the first time.
2. **`INEFFECTIVE_DYNAMIC_IMPORT` for dexie**. The code tries to load the local-database
   library lazily, but a stray import loads it up front anyway, so the lazy load does
   nothing.

Investigating them turned up four things that matter more than the warnings:

| # | Finding | Why it matters |
|---|---|---|
| R1 | The offline cache (Workbox) skips any file over **2 MiB** (2,097,152 bytes) by default. The app file is 2,072,379 bytes, **25 KB under the limit**. | The next feature or two pushes it over. The cache then silently leaves it out, and **offline mode stops working completely** (the app no longer opens without network). The build only prints a quiet warning. |
| R2 | The offline cache covers only `js,css,html,ico,png,svg`. The **fonts (`.woff2`) are not cached**. | Offline, the app falls back to a system font. That's cosmetic, but it goes against "everything works offline". |
| R3 | `apps/web/vite.config.ts` hard-codes `/home/calzon/projects/stabsstod/...` for tests. | `pnpm test` fails on any other machine or folder, including the owner's laptop (`~/Projekt/Stabsstod`). |
| R4 | The PWA manifest has a shortcut to the literal address `/incidents/:id` and forces `orientation: 'portrait'`. The icons are listed twice. | The installed app's "Logbook" shortcut opens a broken page. On a tablet the installed app is locked to portrait. The duplicates are tidiness only. |

The `fake-indexeddb` import at the top of `vite.config.ts` (a test helper loaded by the
build config) also belongs in the test setup, not the build config.

## Global constraints

- No new dependencies.
- Offline-first stays intact: every file the app needs must be in the offline cache.
  Verify with the existing offline e2e test (`e2e/tests/offline-scenario.test.ts`).
- Quality gate: `scripts/check.sh` plus the full e2e suite (`docker compose build api`
  first, tear the e2e stack down after).

---

### Task BW1: Guard the offline cache against silent omissions (R1, R2)

**Files:** `apps/web/vite.config.ts`, new `apps/web/scripts/check-precache.mjs`,
`apps/web/package.json` (build script), `apps/web/src/` (no app code).

- [ ] Write the check first: `check-precache.mjs` reads `dist/sw.js`, lists the
  precached URLs, and fails (exit 1, clear message) if any file in `dist/assets/` with
  extension js/css/woff2 is missing from it, or if any single file is over 1.5 MiB
  (an early warning well before Workbox's 2 MiB cut-off). Run it on today's build and
  expect a FAIL, because the woff2 files are missing.
- [ ] Fix the Workbox config: `globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2,webmanifest}']`,
  and set `maximumFileSizeToCacheInBytes: 3 * 1024 * 1024` as a safety margin. The
  1.5 MiB check stays as the real guard.
- [ ] Make it part of the build: `"build": "vite build && node scripts/check-precache.mjs"`,
  so `docker compose build` fails loudly instead of shipping a broken offline cache.
- [ ] Verify: the check passes, and the e2e offline scenario passes (offline reload
  shows the workspace in the Inter font; add an assertion that the computed font family
  starts with "Inter" when offline).

### Task BW2: Make dexie actually load lazily (warning 2)

**Files:** `apps/web/src/localStore.ts:22`.

- [ ] Cause: `import { type Table } from 'dexie'` uses the inline `type` keyword. With
  `verbatimModuleSyntax` that keeps a real (empty) import of `dexie`, which defeats the
  `await import('dexie')` at line 94.
- [ ] Fix: change it to `import type { Table } from 'dexie'`.
- [ ] Verify: `vite build` no longer prints `INEFFECTIVE_DYNAMIC_IMPORT`, `dist/assets`
  has a separate dexie chunk, and BW1's check shows it precached. Unit tests and the
  offline e2e pass. In particular, a first offline load must still open the local
  database, which BW1 guarantees by precaching the chunk.

### Task BW3: Split the app into smaller pieces (warning 1)

**Files:** `apps/web/src/App.tsx` (routes), `apps/web/vite.config.ts`.

- [ ] Measure first: build with the bundle report (`pnpm exec vite build --mode
  production` with `build.reportCompressedSize`, or read `dist/assets` sizes) and record
  the top contributors. maplibre-gl, terra-draw and pmtiles are expected to be most
  of the file.
- [ ] Load the heavy, rarely-first pages on demand with `React.lazy` + `Suspense`
  (translated "Laddar…" fallback): Map/MapDraw, Wall, Sitrep, Evaluation, ClosurePlan,
  Users/Settings. Keep the login page, the incident list and the workspace shell in the
  main file.
- [ ] Put the map libraries in their own chunk: `build.rolldownOptions.output` /
  `manualChunks` (whichever the installed Vite 8 supports; check its types) for
  `maplibre-gl`, `pmtiles` and `terra-draw`.
- [ ] Set `build.chunkSizeWarningLimit` to fit the result, aiming for main file under
  500 kB and map chunk under ~1.2 MB, so the warning only fires on real growth.
- [ ] Verify:
  - every chunk is in the offline cache (BW1 check);
  - the offline e2e passes, including opening the **map tab while offline**, which must
    load the lazily loaded map chunk from the cache (add an e2e assertion for it);
  - the full e2e suite passes.

### Task BW4: Test config portable; manifest fixes (R3, R4)

**Files:** `apps/web/vite.config.ts`, `apps/web/src/testSetup.ts`.

- [ ] Replace the hard-coded alias with a path relative to the config file
  (`fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url))`).
  Prove it by running the web tests from a copy of the repo in another folder
  (`git worktree add /tmp/.../wt` then `pnpm -r test`).
- [ ] Move the `fake-indexeddb` global into `src/testSetup.ts` and remove it from
  `vite.config.ts`. Unit tests must stay green.
- [ ] Manifest:
  - remove the broken `/incidents/:id` shortcut, keeping only "Insatser" →
    `/incidents`, with sv `short_name`;
  - change `orientation` to `any`;
  - remove the duplicate `includeAssets` list, since the icons are already picked up by
    `globPatterns`, and confirm BW1's check still lists each icon once.
- [ ] Verify: `scripts/check.sh` passes, and `dist/manifest.webmanifest` has no `:id`
  and no `portrait`.

### Task BW5: Docs and final verification

- [ ] `docs/known-limitations.md`: remove the bundle-size item if listed. `README.md`
  "Update": mention that a failed `docker compose up -d --build` with "precache check
  failed" means the offline cache would have been incomplete, and that the running app
  is untouched because the old container keeps running.
- [ ] `docs/decisions.md`: one entry covering lazy-loaded pages, a separate map chunk,
  and the precache guard in the build.
- [ ] Full gate: `scripts/check.sh`, the full e2e suite, and
  `docker compose up -d --build` on the live stack with a clean log (no warnings except
  the expected Workbox summary). Then `scripts/smoke.sh`.

## Order and size

BW1 → BW2 → BW3 → BW4 → BW5. BW1 must come first so that BW2 and BW3 are checked by
the guard. Each task is small; BW3 is the largest (about half a day).

## Not in scope

- Lazy loading the language files (sv/en). They are small.
- Replacing maplibre-gl or other libraries.
