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
