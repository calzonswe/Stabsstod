# Admin guide — Stabsstöd

Covers HTTPS and offline mode, user/incident management, sync, backup, and day-to-day
operations. Swedish is the default UI language; English is available via the
language switch in the header.

## 1. HTTPS and offline mode

HTTPS is provided by your organisation's reverse proxy; Stabsstöd has none of its own.
HTTPS is required for every computer other than the server itself: over plain HTTP from
another computer login does not work (the login cookie is "Secure" and the browser
refuses it), and offline mode does not work either. Offline mode also needs devices to
trust the proxy's certificate. Everything about this
(proxy requirements, example nginx file, installing a CA certificate on each type of
device, checking that it works) is in [reverse-proxy.md](reverse-proxy.md).

On any device, the **Konto** page shows "Offline-stöd: aktivt" or "inte tillgängligt" and the
reason (not HTTPS / old browser / offline engine not yet installed). Ask users to check
this once on each device before relying on it. If the proxy sits in front of the app,
`TRUST_PROXY` in `.env` must only be set while port 3000 is closed to everyone except the
proxy (see reverse-proxy.md). Note that on Linux, ports published by Docker bypass
`ufw`/`firewalld` rules: keep `BIND_ADDRESS=127.0.0.1`, or set `TRUST_PROXY` to the
proxy's IP address when the proxy is on another machine.

## 2. Bootstrap admin and first login

On first start, the API bootstraps an `admin` user from the `ADMIN_PASSWORD`
env var in `.env`.

1. Open `https://<server-hostname>/`.
2. Log in as `admin` with `ADMIN_PASSWORD`.
3. Set a new password (min 12 chars, letter + digit, not the username). The
   old bootstrap password is invalidated.
4. You land on the home page. The admin can now go to **Insatser → Skapa
   insats** and to **Inställningar → Användarhantering**.

## 3. User management (Inställningar → Användarhantering)

- **Skapa användare**: username, a first password (policy enforced), optional display
  name, role (`user` or `admin`). Give the user the first password; they must choose
  their own at first login, so you never know their permanent password.
- **Inaktivera / Aktivera**: disabling a user logs them out everywhere at once: all
  their sessions are ended and their open live-update connections are closed. They
  cannot log in again until you choose **Aktivera**.
- **Återställ lösenord**: issues a policy-compliant temporary password and logs the
  user out on every device (useful if a device is lost or stolen). Show the temporary
  password to the user; they must change it at next login.

A user with "must change password" (new account or after a reset) can do nothing else
until the password is changed. The web app sends them to the change-password page and the
server refuses every other API call with 403 `password change required`.

Roles: `admin` can manage users, settings, and all incidents. `chief_of_staff`
and `deputy_chief` can write mission/direction and manage members/functions.
`function_lead` and `staff_member` write within their functions. `observer`
sees only.

## 4. Incidents and members

From **Insatser**:
- **Skapa insats**: name, type, start time, and which functions to pre-create.
- On the incident's overview page the member list has **Lägg till**, **Ändra** and
  **Ta bort**. The member editor sets the user's **role** (chief of staff, deputy chief,
  function lead, staff member, decision maker, observer) and ticks their **staff
  functions**. An observer cannot hold a function. Functions are created from the
  preset when the incident is made, so assign them with **Ändra** afterwards.
- **Status** (wind-down plan page): chief of staff, deputy chief and admin can start
  wind-down and close; only an admin can reopen a closed incident (back to wind-down).
  A closed incident is read-only except the evaluation. The change is only written to
  the app log (`docker compose logs api`, a line `incident status changed <old> -> <new>
  by user <id>`); there is no durable audit table yet (see
  [known-limitations.md](known-limitations.md)).

## 5. Sync and offline

Shared computers: users can tick "Radera lokala data på den här enheten" when logging
out; this deletes the incident data, queued files and cached names in that browser (it
warns about unsynced changes). Without it the data stays on the device. Attachments are
stored on the device first and uploaded once when online (statuses *Väntar på
uppladdning / Laddar upp / Uppladdad / Misslyckades*); the camera button works on phones
and tablets over HTTPS.

The client sync engine (plan §5.3):

- Pushes the local outbox to `POST /api/sync/push` (idempotent on record id;
  server assigns `serverSeq`).
- Pulls via `GET /api/sync/pull?since=`.
- Live updates via SSE `GET /api/events` (`event: records`).
- Triggers: browser `online` event, tab focus, and a 30 s re-query on
  ingestion.

What users see of this: the header badge (Synkad / N väntar på synk / Offline / Synkfel
/ N synkproblem) and, on click, the **Synkproblem** panel listing changes the server
rejected, with **Försök igen**. Outside an incident the header shows the totals for all
incidents on the device; sync runs in the background for every incident with pending
data. A 401 (login expired) opens a re-login dialog that keeps the unsynced changes.

Unknown parent ids are not errors — a record can reference a parent that
hasn't arrived yet; it resolves when the parent is pulled.

Append-only: every change is a new versioned `RecordEnvelope`. "Delete" is a
`retract` record with a reason. Postgres triggers reject `UPDATE`/`DELETE` on
`records`.

## 6. Backup

```
scripts/backup.sh
# → data/backups/<YYYYMMDD-HHMMSS>/db.sql.gz, attachments.tar.gz, manifest.txt
```

Backed up online; the stack keeps serving. Copy `data/backups/` off the server
for real backup purposes. `.env` is not backed up.

Restore:

```
scripts/restore.sh [data/backups/<YYYYMMDD-HHMMSS>]
```

Destructive — replaces the database and attachments volume. If a step fails the script
prints `RESTORE FAILED at step: ...`; fix the cause and run it again.

**After a restore, every device must log out with "Radera lokala data på den här
enheten" and log in again.** Why: each device remembers how far it has read from the
server, and after a restore the server is back at an earlier point, so a device that is
not wiped silently misses new entries and never resends its own newer ones. Entries made
after the backup time are not on the server any more and must be entered again; write
down any unsynced changes the logout dialog reports before wiping. Step-by-step in the
README ("Backup and restore"). Automatic detection is planned for v1.1.

## Logs

- `docker compose logs -f api` (app) and `docker compose logs -f db` (database).
- The app writes JSON lines: errors, warnings (for example an attachment missing on
  disk during export) and incident status changes. Never passwords or cookies.
- `LOG_LEVEL` in `.env` (`error`, `warn`, `info` default, `debug`); apply with
  `docker compose up -d`.
- Each container keeps at most 5 files of 10 MB; the oldest lines are dropped.

## 7. Password policy

- Min 12 characters, at least one letter and one digit, not the username.
- Changes must differ from the current password.
- Enforced on change-password, user creation, and password reset.
- Temporary passwords (reset) always satisfy the policy.

## 8. Security headers

Set on every API response (static assets too):

| Header | Value |
|--------|-------|
| `Strict-Transport-Security` | `max-age=31536000` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `no-referrer` |
| `Content-Security-Policy` | `default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; frame-ancestors 'self'` |

If an online map tile service is set under **Inställningar** (it must start with
`https://`), its address (scheme, host and port) is added to `img-src` and `connect-src`
so the map can load those tiles. Nothing else is opened up. A change applies to newly
loaded pages within a few seconds.

## 9. Place and kommun/län search data

The map's search box finds towns, villages, kommuner and län only after you load data
into the app. The data comes from OpenStreetMap (decision D2) and is prepared once on a
machine with internet:

1. On the connected machine, in the repo folder: `scripts/prepare-places.sh`. It downloads
   Sweden (~700 MB) and converts it inside a temporary Docker container. Result:
   `data/places/places.geojson` and `data/places/areas.geojson`.
2. Copy the folder `data/places/` to the app machine (same place in the repo).
3. On the app machine:
   `docker compose run --rm api node dist/import-places.js /app/data/places/places.geojson /app/data/places/areas.geojson`
   It prints `imported N places, M areas, skipped K (...)`. Skipped items are features
   without a name or with a broken shape; a few are normal.
4. To refresh later, repeat 1-3. Re-importing updates existing rows and adds new ones;
   it never creates duplicates and never touches incident data.

Notes: `scripts/prepare-places.sh` has not been run in this repository yet, so the first
run may need small adjustments. Boundaries are lightly simplified (about 5 m), so a place
exactly on a kommun border can get the neighbour's kommun. If the import stops with an
error, part of the data may already be stored; that is harmless, fix the cause and run the
same command again.

Limit: each file is read into memory, so keep each under 200 MB.

## 10. Not in v1

SSO, chat, need-to-know partitioning, multi-organisation, native apps, server
clustering, server-side PDF rendering. Address-level search may be too heavy;
city/place/kommun/län search is the fallback.
