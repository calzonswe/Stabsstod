# Decisions

What was chosen, why, and which alternatives were rejected. Newest first.

## 2026-12-07 — HTTPS and offline mode come from the organisation's own reverse proxy

**Chosen:** Stabsstöd ships *without* a built-in HTTPS proxy. The organisation puts its
own reverse proxy (nginx, Traefik, HAProxy or similar) in front of the `api` container.
That proxy provides HTTPS with a certificate the client devices trust. Stabsstöd
documents exactly what the proxy must do and ships a tested example nginx config.

**Why:** The organisation already runs a reverse proxy and wants one place to manage
certificates. Offline mode needs a *trusted HTTPS* page, not Caddy specifically: the
browser only allows the service worker (the offline engine) on secure pages.

**Requirements on the proxy** (the binding list lives in `docs/reverse-proxy.md`):
1. HTTPS with a certificate the devices trust. Prefer the organisation's internal CA with
   a long validity, which works air-gapped. A public certificate (e.g. Let's Encrypt via
   DNS challenge) works but needs internet to renew every ~60–90 days.
2. No response buffering on `/api/events` (live updates), long read timeout.
3. Forward the client address (`X-Forwarded-For`, `X-Forwarded-Proto`). The api sets
   `trustProxy` from the `TRUST_PROXY` env var.
4. Request body limit ≥ `MAX_UPLOAD_MB`.
5. Don't cache `/sw.js` or `/index.html` for long.

**Rejected:**
- *Bring back Caddy with `tls internal`*: self-contained, but a second certificate
  authority to install on every device and a second proxy next to the organisation's own.
  Removed in M3 for exactly that reason.
- *Plain HTTP on the LAN*: offline mode would not work and the `Secure` session cookie
  would be dropped, so login fails silently.

**Consequences:** `plan.md` §8 (Caddy) and §5.10 are superseded on this point. The README,
`docs/admin.md` and the smoke test drop every Caddy reference.

## 2026-11-10 — Caddy removed from docker-compose (M3, recorded retroactively)

The organisation runs its own reverse proxy. Compose contains only `db` and `api`. See
`PROGRESS.md` M3. Superseded and completed by the decision above.

## 2026-12-07 — Backups verified, rotated and rehearsed (A3)

**Chosen:** `backup.sh` runs under bash with `pipefail` (plain `sh` has no `pipefail`, so a
failed `pg_dump | gzip` used to look like success), never starts containers, checks the dump
(`gzip -t` + "dump complete" marker), records row counts in `manifest.txt`, removes its own
half-made folder on failure, and keeps the newest 14 timestamp folders. Attachments are read
with `docker run` on the already-present api image, so the api need not be running.
`restore.sh` asks for confirmation (`--yes` skips) and accepts `COMPOSE_PROJECT`/`COMPOSE_FILE`.
`restore-drill.sh` restores into a throwaway project (`stabsstod-drill`, reusing
`docker-compose.e2e.yml`, api on port 3102 via `E2E_PORT`) and compares counts.

**Rejected:** keeping `/bin/sh` scripts (no `pipefail`); a dedicated drill compose file
(duplicates config, would drift from the e2e one).

## 2026-12-08 — Conflict resolution on every entity (B9)

**Chosen:** one shared `EntityActions` (badge + "Versioner" dialog). Resolving = keep one
whole version: ONE new record whose parents are all current heads (a retraction stays a
retraction). Which versions a user may keep is decided per version with
`canPushRecord` from `@stabsstod/shared` — the same function the server uses on push —
so the UI never offers a resolve the server would reject. Saving an edit while an entity
is in conflict also collapses all heads into the saved content (same as before B9).

**Rejected:** field-by-field merge UI (more complex, little v1 value); checking permission
against the current version only (offered resolves the server rejects → devices diverge).

## 2026-12-08 — Decision-request status is derived from decisions (B11)

**Chosen:** when a decision is recorded, the `decision` record (with `requestId`) is the
source of truth. A request counts as **decided** as soon as a current, non-retracted
decision references it (`decidedRequestIds` / `effectiveDecisionRequestStatus` in
`@stabsstod/shared`); otherwise its own `status` applies. Every view uses the shared
rule: the Decisions page, the dashboard's "decisions waiting", the sitrep, and the
function home attention list (which drives "decision needed" notifications). The
request still gets a 'decided' version when the person deciding may write it
(chief of staff with delegated mandate).

**Why:** a decision maker usually has no function, and plan.md §7 only lets the
request's own function (or chief/deputy) version a `decision_request`. The UI used to
write that version anyway; the server rejected it and it silently ended up in "sync
problems", so the request stayed "open" everywhere. This deviates from M21 Accept
("request status updates to `decided` via a new version") for the decision-maker case.

**Rejected:** letting `decision_maker` write a status-only `decision_request` version
(changes the §7 permission table and needs a payload-diff rule on the server); leaving
the request open (wrong dashboard, sitrep and notifications).

## 2026-12-08 — Task permission follows plan.md §7 literally (B11 fix round 1)

**Chosen:** a task record's `functionId` is the **writer's** function (default rule;
chief/deputy any, including null); the assignee lives in the payload
(`assigneeFunctionId`). Chief/deputy: any task. Function lead: any assignee and status,
record in their own function. Everyone else (staff, decision maker with a function): any
status for a task assigned to one of their own functions, only `proposed` for another
function. `assigneeFunctionId` is now part of `RecordLike` / `recordLikeFromEnvelope`,
so server and client decide identically (`canPushRecord`).

**Why:** the earlier implementation only let staff write `proposed` tasks, and only for
their own function — so staff could never move their own tasks (todo → done) nor propose
work to another function, which is what §7 describes.

**Rejected:** keeping the record's functionId = assignee function (then a staff member's
proposal to another function would be "a record in a foreign function" and rejected).
Note: tasks created before this change carry the assignee as functionId; a function lead
may only version those when the assignee is their own function.

## 2026-12-08 — The assignee function may always work on its tasks (B11 fix round 2)

**Chosen (as revised in fix round 3):** in addition to the §7 task rule above, a task
**version** is accepted when the task is **currently** assigned to one of the writer's
functions — for any role that may write at all (not observers), whatever the record's
`functionId`. "Currently" means the entity's existing version as the **server** knows it
(its latest put by `server_seq`), never the incoming payload: `can()` takes
`context.existing = { functionId, assigneeFunctionId }`, the server looks it up in
`sync.ts`, and the client passes its local current version (`existingOf`) so the UI
matches. A version may never change the record's `functionId` (rejected, also for
chief/deputy). For a **new** task (no existing put) the assignee rule does not apply:
default rule on the record's functionId plus the §7 'proposed' exception. The current
assignee may edit, move and reassign; after reassigning to C, only C (and chief/deputy,
and the owner function's lead) may move it. So the chief (or another function's
lead) assigns work to function B, and B's lead and staff can move it (todo → doing →
done/blocked) and accept proposals sent to B.

**Why:** with the record's functionId being the writer's function, the main workflow broke:
B could not change the status of tasks the chief assigned to B (record functionId null) or
of tasks/proposals written by another function.

**Rejected:** chief/deputy writing tasks with functionId = assignee (fixes only the chief
case, not lead→B or proposals); moving a task's functionId to the assignee on edit (rewrites
ownership of the record); judging the assignee from the incoming payload (fix round 2 —
a crafted client could then create tasks in another function's name, or take over any task
by pushing a version reassigned to itself; found in review and closed in fix round 3).

## 2026-12-08 — Who may version an entity is decided by its stored owner (B11 fix round 4)

**Chosen:** for **every** pushed record (puts and retracts), the server looks up the
entity's latest stored put (`incident_id + entity_id`, highest `server_seq`; one indexed
query per record) and passes it to `can()` as `context.existing`. When an existing version
exists, a writer who is not chief/deputy must keep its `functionId` (the owner); the
default write rule and the type gates (e.g. timeline_event: lead of the own function) are
then checked against that owner. Chief/deputy may move an entity to another function —
except tasks, whose `functionId` stays immutable for everyone (fix round 3 rule, kept).
Function-independent type gates (mission, decision, briefing, shift, direction,
closure_plan) are unaffected. A retract is also judged against the stored owner: the
original author may retract only while the entity is still in one of their functions
(chief/deputy always). The client already passes its server-known version (`existingOf`)
to `canEditEntity`, `canRetractEntity` and conflict resolution, so the UI matches.

**Why:** before this, the check looked only at the incoming record's `functionId`. A
member of function B could push a new version of A's fact, scenario, resource, map
feature, decision request, timeline event, … with `functionId = B` and overwrite A's
content. In an incident staff, ownership of information must not depend on what a client
claims.

**Rejected:** trusting the incoming `functionId` (the hole above); letting the original
author always version/retract regardless of current owner (would let a moved entity be
edited by its old function); making `functionId` immutable for chief/deputy too on all
types (the chief must be able to reassign information between functions).

## 2026-12-08 — An entity's type can never change (B11 fix round 5)

**Chosen:** the server rejects any push (put or retract) whose `entityType` differs from
the type already stored for that `entityId` in the incident ("entityType cannot change"),
before any permission check. The stored-version lookup used for ownership also filters
by `entity_type`. A task retract is judged like a 'proposed' task (it carries no status or
assignee), so a staff member may withdraw their own proposal to another function — still
only as its author (or chief/deputy) and only while the task is in their function.
Confirmed rulings from round 4: chief/deputy cannot change a task's `functionId`; an
original author cannot retract an entity after chief/deputy moved it to another function.

**Why:** types with their own gate (decision, mission) skip the owner check. A
decision maker could push a `decision` with another function's fact id, become its
latest stored version, and then take over or lock the fact. Fixing the type closes this
for every type at once.

**Rejected:** comparing only the latest put's type (a retract or older put could still
disagree); checking only the exempt types (fragile when types are added).

## B11.1 — Fixed entity ids are reserved for their type; first writes are serialized

**Chosen:** `RESERVED_ID_PREFIXES` and `fixedEntityId()` / `isEntityIdAllowed()` in
`@stabsstod/shared` (mission-, direction-, closure-plan-, evaluation-, sitrep-,
snapshot-). The web code builds these ids through `fixedEntityId`. The server rejects
("reserved entity id") any record whose entityId starts with a reserved prefix unless its
type matches and the rest of the id equals the record's incidentId. The type check,
permission lookups and insert for each record run in one transaction under
`pg_advisory_xact_lock(hashtext(incident_id || ':' || entity_id))`.

**Why:** a member with a crafted client could otherwise push e.g. a `fact_item` as
`closure-plan-<incidentId>` first; "entityType cannot change" would then lock the closure
plan for the whole incident. Without a lock, two parallel first writes could both pass the
type check.

**Lock scope:** applied to every pushed record, not only reserved ids. It is cheap (held
for one record, only writers of the same entity wait) and closes the same race for
ordinary ids, with no special case to maintain.

**Rejected:** locking only reserved ids (leaves the race for ordinary ids); a database
unique constraint on (incident, entity) type (needs a migration on real data).

## B12 — Attachment uploads: raw bytes, streamed, permission-checked

**Chosen:** `POST /api/attachments?incidentId=<id>&hash=<sha256>` with the file bytes as
the request body (`application/octet-stream`), instead of multipart. The server streams the
bytes to a temp file inside `ATTACHMENTS_DIR` (name starts with `.`, so it can never be
served) while computing sha256, and renames it to `<hash>` only when the hash matches
(atomic: no half-written files). The size limit `MAX_UPLOAD_MB` is checked against the
`Content-Length` header and again while streaming → 413 "file too large: max N MB".
Who may upload: a member of the incident who could push an `attachment` record there
(shared `canPushRecord` with their own function, or chief/deputy with none). So observers,
staff without a function, non-members and closed incidents are refused (403).
`GET /api/attachments/:hash` accepts only 64 lowercase hex characters (400 otherwise),
checks membership before touching the disk, and answers 404 alike for "no access" and "no
such file". The shared attachment schema requires the same hash format.

**Why:** the old code turned the body into text, which corrupted every photo/PDF; it used
Fastify's 1 MiB default body limit; any signed-in user could upload; and an unchecked
hash let a member read files outside the attachments directory (path traversal). Raw
bytes are the simplest format the browser can send from the offline blob queue, need no
new dependency (`@fastify/multipart` is not installed) and make streaming easy.

**Rejected:** `@fastify/multipart` (new dependency; earlier trouble with test injection);
fixing the hand-written multipart parser on Buffers (more code, still buffers the whole
file in memory); returning 403 vs 404 for downloads (would reveal which files exist).

## B12 fix round 1 — Attachment follow-ups

**Accepted: retracted attachments stay downloadable.** The record log is append-only and
the incident is an archive: a retraction hides the attachment in the UI but does not
revoke access to its bytes for members. Rejected: checking that the latest record per
entity is a put (would make the archive export and history inconsistent with the
download route).

**Accepted: files are shared by content across incidents.** Bytes are stored once per
sha256. A writer in incident Y who already knows the sha256 of a file in incident X can
push an attachment record with that hash in Y and then download the bytes (and learn that
the file exists). Knowing the hash already requires access to the file or its metadata
(former member, device, export). Rejected for v1: a `(hash, incident_id)` table filled at
upload time and required on download (a data-model change and migration).

**Upload limit.** The admin setting `maxUploadMB` decides the limit, but never above
`MAX_UPLOAD_MB` from `.env` (the hard ceiling, which should match the reverse proxy's
body limit). `GET /api/settings` reports the effective value as `uploadLimitMB`. The web
client checks it before an attachment is created, so a record whose bytes can never
arrive is not synced to everyone.

**Upload queue.** Queued bytes live in Dexie `blobs` with their incidentId. The sync
engine uploads them after every successful sync and retries network/5xx failures with
backoff (5 s → 5 min). A 413/403/400 answer is stored on the item and shown, translated,
in the list. Only the manual "Försök igen" retries it, so a hopeless upload is not
repeated forever.

**Robustness.** Uploads idle for 120 s are aborted (408). The temp file is fsync'ed before
the rename. Leftover `.upload-*` temp files are removed at startup, which assumes one API
process per attachments directory (true for the compose setup). An app-wide error handler
returns a generic 500 and logs the details. Downloads are sent with
`Content-Security-Policy: sandbox`, and active content types (HTML, SVG, XML,
JavaScript, CSS) are sent as `application/octet-stream`. Client aborts are logged at warn
level.

## B13 — Background sync for incidents whose screens are not open

**Problem.** Only the incident on screen had a running sync engine. Changes written offline
in incident A (and attachment bytes queued for A) waited until A was opened again; on a
shared staff device that could mean a decision never reached the server.

**Accepted: a small app-level background sync, reusing the sync engine.** While a user is
logged in, `BackgroundSync` (started from the app layout) runs every 30 s, when the network
returns, and right after login. It looks at the device's unsent changes and queued
attachments, groups them by incident, and for each incident whose screens are *not* open
runs one short engine run (`SyncEngine.runOnce`: send, fetch, upload attachments, stop) —
no live connection, no long-lived engine, one incident after the other. Rejected: one
permanent engine with a live connection per incident (many open server connections for
work that is normally empty); a service-worker background sync (not supported in all
browsers, harder to test, and it would duplicate the send logic).

**Each engine handles only its own incident's changes.** Found while building this: an
engine sent *all* unsent changes on the device under its own incident id, and the server
rejected the other incidents' changes ("incidentId mismatch"), leaving them as sync
problems. The engine now filters by incident, and its counts cover only its incident.

**Never two engines on one incident.** The background sync skips incidents that have an
open screen. If a screen opens while a background run for that incident is in flight, the
screen's engine waits for that run (at most 5 s) before it starts. If the wait times out
(a hung request), it starts anyway; that is still safe because the server recognises a
record it already has by its id and answers "duplicate".

**Failure handling.** A 401 (session expired) stops the background run at once, keeps
every unsent change, shows the re-login dialog, and resumes after re-login. An upload 401
now does the same in the engine (it was ignored before). Logout with "delete local data"
stops the background sync and waits for its current run (at most 5 s) before the local
database is deleted. Network errors simply wait for the next 30 s tick.

**Header indicator.** The header shows the total number of unsent changes across all
incidents ("3 ej synkade"): inside the offline banner when offline, as a small grey label
when online and something still waits (e.g. the server is down). It refreshes after every
background run and every 5 s.

## B13 fix round 1 — Recovery, problems visibility, no-access back-off, multi-tab wipe

**Stranded changes are recovered automatically.** Changes the old engine had sent under the
wrong incident were stored as "rejected: incidentId mismatch". On the first background run
after login they are put back to "waiting" once, and are then sent under their own
incident. This is safe because the server recognises a record it already has. A change that
really is invalid for its own incident gets a real rejection reason.

**Sync problems are visible from the header.** The header now also shows the number of
rejected changes across all incidents ("2 synkproblem"). Before this, you only saw them by
opening each incident. Inside an incident, the problems list shows only that incident's
changes, which matches its count and its "Försök igen" button.

**No access (403): try again after 10 minutes, not every 30 s.** If the server says the
user has no access to an incident (for example they were removed from it), the background
sync leaves that incident alone for 10 minutes and logs it once. The changes stay on the
device and are not thrown away, because access may be given back. They still count as
"not synced" in the header. Rejected: deleting them (the data could be lost for good), or
marking them as rejected (if access came back, nothing would send them again).

**The sync position never moves backwards.** The marker for "how far we have fetched" only
ever moves forward. Two runs that overlap therefore cannot make the device download the
same records again.

**Logout with "delete local data" also stops other tabs.** The tab doing the logout first
announces the wipe, over BroadcastChannel `stabsstod-auth` and, as a fallback, a
localStorage event. Every other tab of the same user then stops all sync, closes its
handle to the local database, and returns to the login page. The deleting tab waits up to
5 s if another tab still holds the database open. After that it reports "could not delete
local data" instead of hanging. Rejected: relying only on the server answering 401 in the
other tabs (until then they keep writing to a database that is being deleted).

## C2: Production API image

**The API runs as a bundle, in a multi-stage image, as a non-root user.** The build stage
(full toolchain) builds the web app, bundles the API with esbuild (shared code is bundled
in; packages such as `pg` and `@node-rs/argon2` stay external) and creates a production-only
`node_modules` with `pnpm deploy --prod`. The runtime stage copies only that, the bundle,
the web build and the SQL migrations, and runs as user `node`. Image size dropped from
about 1.15 GB to about 315 MB. All paths are set with environment variables
(`MIGRATIONS_DIR`, `WEB_DIST`, `MAPS_DIR`, `ATTACHMENTS_DIR`) in the Dockerfile.
`uuidv7` became a direct dependency of the API because the bundled shared code imports it
at run time. Rejected: staying on `tsx` (a development tool, whole toolchain in the image).

**Volumes made by the old root image.** The attachments directory must be writable by
`node`. A new or empty volume gets the right owner automatically. A non-empty volume owned
by root makes the container stop at start with a clear message and the exact one-time
command (`chown` only, no data is touched). Rejected: starting as root and changing
ownership automatically (the container would run privileged code at every start).

## C3: Offline place and kommun/län search data

- **Chosen (owner decision D2):** OpenStreetMap Sweden extract (Geofabrik), converted on a
  connected machine by `scripts/prepare-places.sh` to two GeoJSON files in `data/places/`.
- **Rejected:** Lantmäteriet/SCB boundaries + OSM places (two sources, two licences);
  places from the PMTiles layer (no polygons, new decoding dependency).
- The importer (`dist/import-places.js`) reads plain GeoJSON, so the source can change
  later without app changes. It upserts (migration 0008 adds unique keys, deduplicating
  existing rows first) and fills each place's kommun/län by point-in-polygon in Node
  (no PostGIS).
- Search order: exact match, prefix match, trigram similarity, population.
- Files are parsed with `JSON.parse` (limit 200 MB each); streaming was judged unnecessary
  for a Sweden extract.
- `markAsAffected` already writes through the outbox (fixed in B11, covered by
  `GeoSearch.test.tsx`), so no change was needed here.

## D3: Protected values follow the MSB handbook (2026-12-08)

- **Chosen:** five values `life_health`, `society_functionality`, `democracy_rights`, `environment_economy`, `national_sovereignty` (plan.md section 3). The editor offers and writes only these.
- **Backward compatibility:** records are append-only, so old values cannot be migrated. The schema accepts old and new values (old clients and records stay valid). Old values are mapped for display only (`normalizeProtectedValue`, duplicates removed): `life`, `health` -> `life_health`; `critical_society` -> `society_functionality`; `environment`, `property` -> `environment_economy`.
- **Rejected:** rewriting stored records (breaks append-only and sync); keeping the old list (does not match the handbook).
- **Approval:** adopted under controller ruling R6, following the owner's instruction to proceed without stopping. The owner has not reviewed this specific list and may revisit it.

## D4: Mission permissions follow plan section 7 literally (2026-12-08)

- **Chosen:** `chief_of_staff` may write a mission version only if a mission already exists, the new payload equals the current one except `acknowledgedByChief`, and `acknowledgedByChief.userId` is the actor. `decision_maker` and `deputy_chief` may write the whole mission. Enforced in `can()` (shared), so server push and client UI agree; `ExistingVersion` and `RecordLike` now carry the payload.
- **Rejected:** leaving the chief with full mission write (contradicted "chief may only set acknowledgedByChief").
- **Open point for the owner:** if "chief" was meant to include the deputy, restrict `deputy_chief` too: a one-line change in the mission case of `packages/shared/src/permissions.ts`.
- **Side effect:** the chief can no longer create or retract a mission.

## D5: Chief of staff can no longer retract a mission (2026-12-08)

- **Chosen:** the mission rule from D4 also applies to retraction. `chief_of_staff` may only acknowledge a mission (set `acknowledgedByChief`); retracting a mission is left to `decision_maker` and `deputy_chief` (and the mission's original author). This narrows the general §7 retract rule ("the record's author, or chief/deputy") for missions only.
- **Why:** a retraction removes the mission entirely, which is a bigger change than editing it; allowing it would contradict "chief may only set acknowledgedByChief".
- **Rejected:** keeping the general retract rule for missions (would let the chief silently remove the decision maker's mission).

## D5: Retracted items are shown struck through, with a "Show retracted" toggle (2026-12-08)

- **Chosen:** plan.md §5.2 says a retracted entity is "shown as retracted (struck through, reason visible, still searchable)". Every module list (logbook, facts, scenarios, tasks, decision requests and decisions, mission, direction, resources, actors, attachments, shifts, handover notes, briefings, the timeline's event list) now keeps retracted items, struck through, with a "Retracted" badge and the reason, and without edit/retract controls. One shared helper (`withRetractions` in `apps/web/src/conflictVisibility.ts`, extending the B9 conflict filter) and one shared toggle "Visa återkallade" (default **on**, kept per browser in localStorage).
- **Not shown as retracted (deliberately):** "current picture" views that summarise the live situation: the timeline axis, the map, dashboard, function home, wall display, sitrep, counts and summaries (e.g. resource summary, staffing on duty). Briefing reports (a function rewrites its report instead).
- **Why default on:** the literal reading of §5.2; the toggle lets a busy user hide them. A retraction in conflict stays visible either way so it can be resolved (B9).
- **Rejected:** default off (retracted items would only be found by those who know about the toggle); separate "Retracted" pages per module (more UI, same data).
- **Retract UI added** to tasks, decision requests, decisions, mission and direction (the hooks existed, the pages did not offer it). Same rule as the server: original author or chief/deputy, plus the type gate (so the chief cannot retract a mission, see above).

## D5: Invalid payloads are refused locally; decision options may lack pros/cons (2026-12-08)

- **Found by the D5 sweep:** the decision-request form let a user save an option without pros or cons; the record showed as saved but the server rejected it ("invalid payload"), so the request never reached anyone else.
- **Chosen:** (1) `pros`/`cons` of a decision option may be empty lists (the schema only got looser: every old record stays valid; no migration). (2) One shared check `isValidRecordPayload` (packages/shared) is used by the server's push **and** by `LocalStore.addLocalRecord`, so a record the server would reject is refused before it is stored locally and the page shows the error instead of a silent "sync problem".
- **Rejected:** making pros/cons mandatory in the form (slows down urgent requests; the handbook does not require both for every option).

## D5: Who may change an incident's status (2026-12-08)

- **Chosen:** `chief_of_staff`, `deputy_chief` and system `admin` may move an incident between `active`, `winding_down` and `closed` (any direction while it is not closed; closing from `active` directly is allowed). A **closed** incident is final for chief/deputy; only a system admin may leave `closed` (the UI offers reopen to `winding_down`). Enforced in `PATCH /api/incidents/:id/status`; the write is guarded (`UPDATE … WHERE status = <read value>`, 409 if it changed meanwhile), no-op changes are not logged, and every change is logged at info level with the actor's user id and old → new status, then announced to open clients (SSE `incident-status`) so they turn read-only at once.
- **Why:** plan M36 makes wind-down the chief's job, while §7 gives incident administration to the admin; the admin reopen is a safety valve for a mistaken close.
- **Rejected:** admin-only status changes (the chief could not close their own incident); allowing chief/deputy to reopen (closed must mean read-only).
- **Before closing**, the confirmation shows this device's unsynced changes for the incident and blocks closing until they are synced ("Synka först").
- **Open for the owner:** confirm the rule (in particular closing straight from `active`, and the admin-only reopen). A durable audit trail of status changes (beyond the log line) needs a data-model change and is listed as open in docs/acceptance-v1.md.

## D6: Map drawing — own MapLibre adapter on terra-draw's base adapter (2026-12-08)

- **Chosen:** `apps/web/src/map/MapLibreAdapter.ts` (`MapLibreTerraDrawAdapter`) extends terra-draw's public `TerraDrawExtend.TerraDrawBaseAdapter`. The base class listens to pointer/keyboard events on the MapLibre **canvas** and turns them into terra-draw clicks/drags; our class projects coordinates through the map, turns map panning off while a shape is dragged, and draws terra-draw's features into one GeoJSON source with terra-draw's own styling. No new dependency.
- **Rejected:** the official `terra-draw-maplibre-gl-adapter` package (a new dependency; would need the owner's approval and a download). Keeping the old adapter (it forwarded no events, so only points worked).
- **Saved features vs. terra-draw:** saved `map_feature` records are drawn from a separate plain GeoJSON source and are **not** kept in terra-draw. terra-draw only holds the shape being drawn and the one saved feature open in the edit panel (a click on a saved feature in "Välj" mode, or ✎ in the list, moves a copy into terra-draw when the user may edit it). Why: records arriving from sync never fight with terra-draw's store, and the editable copy is exactly one feature. Rejected: loading every feature into terra-draw and diffing it on every sync (more moving parts; a remote update could move a shape out from under a user mid-drag).
- **Saving:** a finished drawing opens the "new feature" panel (name required). Shape edits are kept in the edit panel and written together with the properties on "Spara" as **one** version whose parents are the heads when editing started (the D5 rule: a version that arrived meanwhile becomes a conflict, and the panel says so). "Avbryt" restores the saved shape. Rejected: one version per drag (many tiny versions, and an accidental drag could not be undone).
- **Unsaved shapes (fix round 1):** after a drawing finishes, the tool switches back to "Välj" with the new shape selected (it can be adjusted; a stray click cannot start a second drawing). Picking a drawing tool or opening another feature while a drawing is unsaved or an edited shape is changed asks first ("Kasta osparad form?"); with nothing changed it just proceeds. Retract on the map uses the shared D5 retract dialog (stays open with an error on failure).
- **Circles:** stored as their 64-point polygon plus `circle: {center: [lng, lat], radiusM}` (plan.md §5.7). The map_feature schema got this optional field (additive, old records stay valid); centre must be a real longitude/latitude, radius finite and > 0 (the server rejects anything else). Centre and radius are computed from the polygon (terra-draw does not keep the centre).
- **Place-search areas** (MultiPolygon) can be renamed/re-styled but not reshaped (terra-draw edits Point/LineString/Polygon only).
- **Map view:** centre and zoom are kept per user in the browser (localStorage `stabsstod.mapView.<userId>`); not for the wall display. The map in the workspace is now 70 % of the window height (was 384 px, too small to draw on with the tool panels on top).
- **Type note:** terra-draw ships its type files in a form TypeScript's NodeNext setting cannot follow, so its types arrive as `any`; the adapter mirrors the few terra-draw types it uses (documented in the file). The unit tests exercise the real terra-draw base class.

## Final review: who may retract a decision (2026-12-08)

- **Chosen:** plan.md §7's retract rule applies to decisions as written: the decision's author, or `chief_of_staff` / `deputy_chief`, may retract it. A retract carries only a reason (no mandate), so the mandate gate that judges a decision *put* is not applied to a retract. Observers still write nothing, and a closed incident stays read-only. One shared function (`canPushRecord` in packages/shared) decides it for both the server and the web app, so the Retract button and the server agree.
- **Why:** before this fix a retract was judged like a put without a mandate, so only `decision_maker` could ever retract a decision, which contradicted §7 and was not recorded anywhere (final review I4).
- **Rejected:** judging the retract by the mandate of the stored decision (more code, and still narrower than the spec's rule); keeping decision_maker-only and documenting it as a limitation.

## Build warnings: lazy pages, separate map chunk, precache guard (2026-12-09)

- **Chosen:** (1) The heavy pages are loaded on demand (`React.lazy`), wrapped in a `LoadErrorBoundary` that shows a retry message when a chunk cannot be fetched; a `vite:preloadError` handler reloads the page once (guarded so it cannot loop) when a new version has replaced old chunk files. (2) The map libraries (maplibre-gl, terra-draw, pmtiles) live in their own chunk (`Map`, about 1,018 kB) loaded only when the map tab opens. (3) The build runs `scripts/check-precache.mjs` after `vite build`: it fails the build if the service worker's offline cache is empty, lacks `index.html`, misses any built asset, or exceeds 1.5 MiB per file. `docker compose up -d --build` therefore fails before replacing the running container if the offline cache would be incomplete. Workbox `globPatterns` now include woff2 and webmanifest; the size limit is a 3 MiB safety margin only.
- **Deviation from the aim of 500 kB per chunk:** the main chunk is 583 kB (gzip 144 kB). Before the split there was one single bundle of about 1.9 MB raw (510 kB gzip), and the Map chunk is about 1,018 kB (gzip 261 kB). The map libraries cannot be split further in a useful way, so `chunkSizeWarningLimit` is 1100 kB: the warning stays quiet today and fires on real growth.
- **Why:** an app that opens offline must have every file cached; a silent size-limit skip would have shipped a broken offline mode. The map is used by few screens and is heavy, so it should not slow the first load.
- **Rejected:** raising the limit globally without a guard (hides regressions); splitting maplibre into several chunks (no real gain, more requests, more cache entries); lazy-loading language files (small).
- **Small related fixes:** the Inter font family name is `Inter Variable`; test config uses a path relative to the config file and `fake-indexeddb` is set up only in `testSetup.ts`; the manifest keeps one shortcut ("Insatser" to `/incidents`) and `orientation: any`. Icons are no longer listed in `includeAssets`, and `includeManifestIcons: false` stops vite-plugin-pwa from adding the manifest icons to the precache a second time on top of `globPatterns`, so each icon is cached once. `manifest.webmanifest` still appears twice (the plugin adds it too) with an identical URL and revision; Workbox ignores identical duplicates, and the check script counts it once.
