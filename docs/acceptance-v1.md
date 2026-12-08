# Acceptance sweep v1 (task D5)

Every module from plan.md §10 M15–M37 was checked **through the real UI** against its
milestone's **Accept** line. The checks are Playwright tests in
`e2e/tests/modules.test.ts` (one test per milestone; a shared incident with one user per
role: chief, function lead, staff member, decision maker, observer). Unit/API tests that
the Accept line asks for already existed and are listed where relevant.

How to run: `docker compose build api`, then `cd e2e && pnpm e2e`, then tear down with
`docker compose -p stabsstod-e2e -f docker-compose.e2e.yml --env-file e2e/.env.e2e down -v`.
Last full run (2026-12-08, after D6): **33 passed**.

Result: **PASS** = the Accept line is met through the UI. **PASS after fix** = the sweep
found a defect, fixed in the commit named in the notes. **PARTIAL** / **OPEN** = not fully
met; see "Open items".

| Milestone | Accept criterion (plan.md) | How tested | Result | Notes |
|---|---|---|---|---|
| M15 Workspace shell | Navigation works; observer sees no write buttons | e2e M15: chief clicks all 8 tabs, each shows its content; observer: create buttons disabled on log, tasks, timeline, scenarios, decisions, facts; no situation editor | PASS | Function-rename field was shown to roles the server rejects: gated (D5.b) |
| M16 Logbook | Create offline → appears immediately → syncs; retract shown struck through | e2e M16: staff offline writes a log entry (visible at once), back online, a second user sees it; author retracts with reason → struck through, reason shown, still found by search | PASS after fix | Retracted entries showed no reason and were not searchable by text (D5.d) |
| M17 Facts | Status transitions and history | e2e M17: assumption → "Verifierad" moves column; history shows 2 versions. Unit: FactBoard.test, shared tests | PASS | |
| M18 Situation picture | Versioning and diff | e2e M18: two versions saved, "Jämför versioner" shows the diff | PASS after fix | The editor wiped unsaved typing on every store change (D5.1, D5.5) |
| M19 Scenarios | Grouping; create/edit/retract | e2e M19: create, edit → version 2 in history, retract with reason → struck through. Unit: grouping in shared + ScenarioBoard.test | PASS | Retracted scenarios now stay visible struck through (D5.d) |
| M20 Mission and direction | Only allowed roles write; acknowledgement creates a new version | e2e M20: decision maker writes; chief has no editor, acknowledges → 2 versions; function lead and observer have no editor. Unit: permissions matrix | PASS | Retract UI added for mission (deputy/decision maker) and direction (chief/deputy) (D5.d) |
| M21 Decisions | Only decision maker records outcomes; request becomes `decided` | e2e M21: staff asks (no "Redovisa beslut" for staff), decision maker decides, both see "Besluten" | PASS after fix | A request whose options had no pros/cons was silently rejected by the server and never reached anyone (D5.4) |
| M22 Tasks | Permission edge cases and overdue logic | e2e M22: past-due task highlighted "(Förfallen)"; staff assigning to another function gets no status choice (proposal only), own function gets the status choice. Unit: Tasks.test, shared tasks/permissions | PASS | Retract UI added (D5.d) |
| M23 Timeline | Derivation tests; 200 items without freezing | e2e M23: a function lead's event appears on the time axis. Unit: derivation + 200-item windowing (Timeline.test) | PASS after fix | The axis opened at the oldest item; new events were outside the rendered window (D5.3) |
| M24 Briefings | Recurrence expansion; report form per function | e2e M24: chief schedules; staff fills and saves the report for their own function only. Unit: recurrence (shared) | PASS | |
| M25 Shifts | Each warning a pure function with tests | e2e M25: a 10 h shift shows "Vakt över 8 timmar". Unit: every warning (shared shifts.test) | PASS | |
| M26 Actors | Relation add/remove as versions | e2e M26: two actors, relation added then removed → 3 versions in history | PASS | |
| M27 Resources | Summary calculation | e2e M27: new resource listed, summary shown. Unit: summary (Resources.test) | PASS | Staffing "on duty" counted retracted shifts and never refreshed (D5.e) |
| M28 Attachments | Hash/access-control API tests; offline add uploads exactly once | e2e M28: upload through the UI → "Uppladdad"; e2e attachments.test (byte-identical on another device). API + client tests exist | PASS | |
| M29 Map base | Renders with no requests to other hosts; missing-file message | e2e map.test.ts (network log assertion) | PASS | |
| M30 Map drawing | Circle → polygon and geometry unit tests; a drawn polygon persists after reload | e2e M30: a point, a **polygon**, a **line** and a **circle** are drawn by clicking on the real map canvas, persist after reload and (polygon/line/circle) are seen by a second user; select a saved polygon, drag it, save → 2 versions. Unit: adapter (MapLibreAdapter.test), circle centre/radius (circle.test), finish → record (MapDraw.test), schema `circle` field | PASS after fix (D6) | Drawing other than points did nothing before D6 (adapter forwarded no events). Map view (centre/zoom) is now kept per user |
| M31 Place search | Search tests with a fixture | e2e M31: the search box answers (the e2e DB has no place data). API tests with a fixture exist | PARTIAL | Real place data needs the OSM import (documented limitation) |
| M32 Dashboard | Pure selector per widget; renders from fixtures | e2e M32: chief lands on the dashboard, widgets render. Unit: selectors (shared dashboard.test) | PASS | |
| M33 Function home | Selectors tested; role landing redirect works | e2e M33: staff land on /home. Unit: selectors | PASS after fix | Did not refresh when records were pulled (5 s poll only) (D5.c) |
| M34 Notifications | Unit tests per rule with fake clock | e2e M34: a task assigned to the staff member appears in their bell. Unit: every rule | PASS | Browser Notification API opt-in not tested end to end |
| M35 Reports | Export contains every record once; sitrep print view renders | e2e M35: sitrep view renders and saves; chief downloads the archive ZIP. API test: every record exactly once | PASS after fix | Sitrep refreshed on a 5 s poll only (D5.c). Printing to PDF is a browser action, not automated |
| M36 Wind-down | Closed state: server rejects new operational records except evaluation | e2e M36: chief starts wind-down and closes the incident from the closure-plan page; log entry creation disabled; evaluation still editable. API tests for closed state | PASS after fix | There was **no way** to change the incident status at all (D5.2) |
| M37 Wall display | Renders without interaction; no write controls | e2e M37: observer opens the wall; no buttons/inputs in the page body | PASS | |

## Fixes made during the sweep

Addendum items (from earlier reviews):

- **D5.a** `jsonEqual` compares own keys only (test); decisions.md records that the chief can no longer retract a mission.
- **D5.b** Escape closes only the top dialog when dialogs are stacked; the function-rename field is shown only to chief/deputy/admin of an open incident, and the API refuses renames on a closed incident (409).
- **D5.c** Sitrep, function home, closure plan and evaluation re-read on every store change (no 5 s poll).
- **D5.d / D5.e / D5.f** Retracted items are shown struck through with the reason in every module list, with one "Visa återkallade" toggle (default on); retract UI added on tasks, decision requests, decisions, mission and direction (decision recorded in docs/decisions.md).

Failures found by the e2e sweep:

- **D5.1 / D5.5** Situation, mission and direction editors overwrote unsaved typing whenever any record arrived (any other user's write).
- **D5.2** Incident status could not be changed: `PATCH /api/incidents/:id/status` (chief/deputy/admin; closed is final except an admin reopen) and a status control with confirmation on the closure-plan page.
- **D5.3** Timeline opens at "now" instead of the oldest item.
- **D5.4** Decision options may lack pros/cons; the client now refuses any record the server would reject (shared `isValidRecordPayload`) instead of showing it as saved.

## Open items (need the owner)

1. ~~**M30: drawing lines, polygons and circles does not work.**~~ **Fixed in D6** without a new dependency (own adapter on terra-draw's base adapter; see docs/decisions.md). Original note: The custom MapLibre adapter (`apps/web/src/map/MapLibreAdapter.ts`) never forwards mouse events to terra-draw, and nothing listens for terra-draw's "finish" event, so only points (handled by a plain map click) can be created. Select/edit of drawn shapes is affected the same way. *Recommendation:* use the official `terra-draw-maplibre-gl-adapter` package (maintained by the terra-draw project; a **new dependency**, so it needs your approval), then wire `finish` to the feature form and enable the `test.fixme` polygon test. Without the new dependency: base our adapter on terra-draw's own base adapter (`TerraDrawExtend`), estimated about a day including browser testing.
2. **Status-change audit trail.** Closing and reopening an incident is recorded only as an info log line (actor user id, old → new status), which docker log rotation eventually discards. A durable trail needs either a new table (`incident_status_changes`) or an operational record written with each change: a data-model change, so it needs your decision. *Recommendation:* the table (who, when, from, to), shown on the closure-plan page.
3. **Status rule confirmation.** chief/deputy/admin may change status; only an admin may reopen a closed incident (docs/decisions.md). Confirm, especially closing directly from "active".
4. **M31 place data:** the e2e and fresh installs have no places until the OSM import is run; search was verified to answer, not to find places.

## Known follow-ups (small, not blocking v1)

- New tasks default to status "Föreslagen" even for users who may choose "Att göra".
- A device that is offline when the incident is closed learns it on reconnect; anything it wrote in between is rejected and shown under sync problems (open browsers are told at once via SSE; this device's own unsynced changes are checked before closing).
- Creating two users with the same name at the same moment returns 500 instead of 409 (unique-constraint race in `POST /api/admin/users`).
- The attachments hook picks the current version by client time instead of the shared materialize rule.
- A retracted briefing report loses its briefing link in the view (rare; there is no UI to retract reports).
- Typo in the fact form placeholder: "factum" should be "faktum" (tests reference the text).
- Not shown as retracted by design: time axis, map, dashboard, function home, wall, sitrep, summaries (see docs/decisions.md).

## Fix round 1 (review of D5)

- **F1** Situation, mission and direction editors save against the version the user started from (parents = heads when editing started). A version that arrives meanwhile becomes a normal conflict (resolved with the existing conflict UI) instead of being silently replaced, and the editor shows "En nyare version har kommit in medan du redigerade".
- **F3** Status rule recorded in docs/decisions.md.
- **F4a** The close confirmation counts this device's unsynced changes for the incident, blocks closing until they are synced and offers "Synka först".
- **F4b** The server announces status changes over SSE (`incident-status`); the workspace, dashboard, function home, sitrep, closure plan and evaluation pages apply the new status at once.
- **F2** Log line includes actor user id and old → new status; durable audit is open (above).
- **Minor** Retract dialog stays open with a translated error on failure; reason limited to 2000 characters; status update guarded against concurrent changes; no-op status changes are not logged.
