# Known limitations — Stabsstöd v1

Honest limits from plan.md §11, plus defects carried across milestones.

## Sync correctness (riskiest part)

M9–M12 (shared record model, HLC, materialize, push/pull/SSE) is the
riskiest part of the system. The code is kept simple and well-tested; no
optimisation is done before tests pass.

## Service workers need HTTPS

Without HTTPS that devices trust (your reverse proxy's certificate), offline mode will
not work. This is explained in docs/reverse-proxy.md and visible on the Account page
("Offline support: active / not available — why"). The example nginx configuration has
not been run against a real nginx by the project team.

## Map data size and glyph hosting

The usual reasons an "offline" map silently depends on the internet. M29
includes a test for local tile/glyph serving.

## Address-level search

May be too heavy for v1. City/place/kommun/län search is the fallback.

## Clock skew

HLC orders concurrent edits, but wall-clock times typed by users (event time)
are the user's responsibility.

## Local device data

Devices store data locally. On shared computers use the "wipe local data on
logout" option (warns if unsynced items exist).

## Not in v1

SSO, chat, need-to-know partitioning, multi-organisation, native apps, server
clustering, server-side PDF rendering.

## Carried defects (left over from earlier milestones)

These are known issues accepted into v1:

- **M30**: feature persistence after reload e2e test not yet written.
- **M31**: geo search sort order; `markAsAffected` bypasses the outbox;
  `Stockholms län` / `lan` fixture inconsistency.
- **API tests pollute runtime DB**: API tests run against a real test
  Postgres and can leave fixture data behind.
- **M18/M19**: fixed in B9 (per-field, labelled diff in every conflict and
  history view).
- **Retracted entities hidden (B9 follow-up, D5)**: most modules hide
  retracted entities instead of showing them struck through with the reason
  (plan.md §5.2). Since B9 a retraction that is *in conflict* stays visible so
  the conflict can be resolved; plain retractions are still hidden.
- **Closed incident (B9 follow-up)**: pages do not pass the incident status to
  the permission check, so edit/resolve buttons can appear on a closed
  incident; the server rejects those writes (shown as rejected in the sync
  badge).
- **Closure plan / evaluation from before B9**: versions saved before B9 have
  no parents and show "Konflikt" until someone resolves or saves once more
  (a save collapses them).
- **Member-name cache on logout (D2)**: the cached member names/usernames per
  incident stay in the browser's localStorage after a normal logout, just like
  the local data. Only "wipe local data" on logout removes them, so use it on
  shared computers.
- **M20**: acknowledge action lacks a dedicated UI flow in some paths.

None of these block the v1 release criteria; they are tracked here so the
organisation is aware of them.
