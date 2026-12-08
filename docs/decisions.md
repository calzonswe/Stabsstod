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
