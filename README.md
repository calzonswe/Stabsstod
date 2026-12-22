# Stabsstöd

Self-hosted, offline-first support system for an incident management staff ("stabsstöd").

The specification is [plan.md](plan.md); it is the source of truth. Progress is tracked in
[PROGRESS.md](PROGRESS.md); open owner questions live in [QUESTIONS.md](QUESTIONS.md).

Status: v1 completion done (2026-12-08) — release candidate, not yet tagged. All checks
and the full end-to-end suite pass; what was and was not proven is in
[docs/acceptance-v1.md](docs/acceptance-v1.md), what is still open in
[docs/known-limitations.md](docs/known-limitations.md). See [docs/](docs/).

## Run it

The stack is the Fastify API + Postgres. The web app is
built inside the `stabsstod/api:latest` image and served by the API. No CDN, no external
fonts or tiles — everything is self-hosted.

### 1. Clone and configure

```
git clone <repo>
cd stabsstod
mkdir -p data/maps data/places data/backups
cp .env.example .env
```

The `mkdir` line matters: if the `data` folder does not exist when the stack first
starts, Docker creates it owned by `root`, and then neither the backup script nor the
map download (both run as you) can write there. If that already happened, fix it once
with: `docker run --rm -v "$PWD/data:/d" --user 0 --entrypoint chown stabsstod/api:latest -R "$(id -u):$(id -g)" /d`
(This uses the Stabsstöd image you already have, so it also works on a server with no internet.)

Open `.env` in a text editor and set these two values (the stack refuses to start
without them, on purpose):

- `POSTGRES_PASSWORD` - the database password. Pick a long one, using only letters and
  digits (no symbols such as `@`, `:` or `/`, because it is placed inside a web address).
- `ADMIN_PASSWORD` - the first password of the `admin` user. You must change it at the
  first login.

Optional: `TRUST_PROXY=1` only if one reverse proxy in front of the app sets the
client address (see below), and only if nothing except the proxy can reach port 3000;
`BIND_ADDRESS` chooses which address the app listens on (default `127.0.0.1`, meaning
only this computer). `API_PORT` chooses the port (default `3000`; change it if something
else on the server already uses 3000, then use that port instead of 3000 below).
`LOG_LEVEL` sets how much the app writes to its log (default `info`).

**Other computers need HTTPS.** Login only works over HTTPS, or on the server itself
via `http://localhost`. The reason: the login cookie is marked "Secure", and browsers
refuse to keep a Secure cookie that arrives over plain `http://` from any other address,
so the login seems to succeed and the next click logs you out again. To let other
computers in, put the reverse proxy (HTTPS) in front and keep `BIND_ADDRESS=127.0.0.1`
(see "Behind a reverse proxy" below). Setting `BIND_ADDRESS=0.0.0.0` and browsing to
`http://<server>:3000` from another computer does **not** work.

### 2. Start, stop, update

All commands are run in the `stabsstod` folder.

| What                                   | Command                                               |
| -------------------------------------- | ----------------------------------------------------- |
| Start (first time, builds the app)     | `docker compose up -d --build`                        |
| Stop (data is kept)                    | `docker compose stop`                                 |
| Start again                            | `docker compose start`                                |
| Update to a new version                | `git pull && docker compose up -d --build`            |
| See the status                         | `docker compose ps` (both lines should say `healthy`) |
| Read the app log                       | `docker compose logs -f api` (Ctrl+C leaves the log)  |
| Read the database log                  | `docker compose logs -f db`                           |
| Read only the last hour of the app log | `docker compose logs --since 1h api`                  |

Both containers have `restart: unless-stopped`: after a power loss or reboot of the
server they come back by themselves, as long as Docker itself starts at boot. If you
stop them yourself with `docker compose stop`, they stay stopped.

If the update stops with the message **"precache check failed"**, the build found that
the offline cache (the files the app keeps on each device so it works without network)
would have been incomplete. Nothing was changed on the running app: the old container
keeps running until a build succeeds. Do not work around it; report the message.

Never run `docker compose down -v`: the `-v` deletes the database.

**Where the logs are:** Docker keeps each container's output; read it with the
`docker compose logs` commands above. The app writes one line per event in JSON (a
structured text format): errors, warnings, and notable events such as an incident status
change, with the user id. It never writes passwords or login cookies. Each container
keeps at most 5 log files of 10 MB (set in `docker-compose.yml`); the oldest lines are
dropped, so the logs cannot fill the disk. Every web request is logged by your reverse
proxy, not by the app.

The map and place search need extra data that is not in git (see "Map and place data"
below). Without it the app still works, and the map page shows a message that the map
file is missing.

Check that it is alive:

```
./scripts/smoke.sh
```

The app runs database migrations at start under a Postgres advisory lock, so only one
instance migrates at a time.

### Map and place data

Run once, while the server is online (the app itself never needs internet):

```
scripts/fetch-map.sh        # downloads the map into data/maps/ (a few GB, takes a while)
scripts/prepare-places.sh   # optional: place search data into data/places/ (~700 MB download)
```

Then follow the "Air-gapped install" section for the last command that loads the place
data into the database. No restart is needed for the map; the folder is read live.

### Changing the database password

The database remembers the password it was first created with. If you edit
`POSTGRES_PASSWORD` in `.env` later, the app can no longer log in, and the app log
(`docker compose logs api`) says `password authentication failed for user "postgres"`.
Fix it with one command, which makes the database use the password now in `.env`
(your data is untouched):

```
./scripts/set-db-password.sh
```

Wait about 15 seconds, then run `docker compose ps`; both should say `healthy`.

### Behind a reverse proxy (HTTPS)

Stabsstöd has no HTTPS of its own: your organisation's reverse proxy provides it. HTTPS
is **required** for every computer other than the server itself: without it login does
not work (see "Other computers need HTTPS" above), and offline mode does not work either.
In `.env` set `TRUST_PROXY=1` when a proxy is in front. This is only safe while port 3000
is reachable by the proxy alone: keep `BIND_ADDRESS=127.0.0.1` (proxy on the same
server). Do not rely on a firewall rule for port 3000: on Linux, ports that Docker
publishes bypass `ufw` and `firewalld` rules, so a "blocked" port can still be open. If
the proxy runs on another machine, set `TRUST_PROXY=<the proxy's IP address>`: then a
client that reaches port 3000 directly cannot fake its address. The requirements, an example
nginx file, certificate advice and a step-by-step check are in
[docs/reverse-proxy.md](docs/reverse-proxy.md).

### 3. First login

1. Open http://localhost:3000 in the browser.
2. Log in as `admin` with the `ADMIN_PASSWORD` from `.env`.
3. You are forced to set a new password (min 12 chars, letter + digit, not the username).
4. After the change, you land on the home page. Navigate to **Insatser** → **Skapa insats**
   to create your first incident.

### 4. Create an incident

1. From **Insatser**, click **Skapa insats**.
2. Fill in name, type, start time, and choose which functions to pre-populate.
3. Click **Skapa insats**.
4. You are redirected to the incident workspace (Läge / Inriktning / Samordning / Logg /
   Karta / Stab / Rapporter).

### 5. Add users (admin only)

From **Inställningar** → **Användarhantering**:

1. Click **Skapa användare**, enter username, a first password (policy applies), optional
   display name and role.
2. Click **Skapa**. Give the user the first password; they must choose their own at first
   login.
3. From inside an incident, use **Stab → Funktioner och medlemmar → Lägg till medlem** to add
   users to that incident.

### 6. Offline behaviour

The web app is a Progressive Web App (PWA). All writes go to local Dexie (IndexedDB)
first and sync to the server when the connection returns:

- The header shows an "Offline" indicator when the browser has no network.
- Create/edit/retract actions work offline; they are queued in the outbox.
- When back online, pending changes are pushed automatically, and new records from other
  devices are pulled. Conflicts (concurrent edits to the same item) show a badge and can
  be resolved by choosing a version.
- The service worker caches the app shell; installed on the home screen, the app opens
  even when offline.
- Closing an incident (chief/deputy on the "Avvecklingsplan" page) makes it read-only.
  Before closing, the app shows unsynced changes on that device and offers "Synka
  först". A device that is **offline** when the incident is closed finds out when it
  reconnects: anything it wrote meanwhile is refused by the server and listed under
  sync problems.

### 7. HTTPS and offline mode on devices

Service workers (the browser's offline engine) require a secure page. Your reverse proxy
provides HTTPS; every device must trust its certificate. If your certificate comes from
an internal CA, install the CA's root certificate on each device. Step-by-step
instructions for Windows, macOS, iPhone, Android and Linux are in
[docs/reverse-proxy.md](docs/reverse-proxy.md).

To see whether offline mode works on a device, open **Konto** (Account): the "Offline-stöd"
box says "Offline-stöd: aktivt", or "inte tillgängligt" with the reason (for example
"Sidan är inte HTTPS").

Over plain HTTP on `localhost` the app works and offline mode works too, because
browsers treat `localhost` as secure. From any other address plain HTTP does not work at
all: login fails (the Secure login cookie is refused) and offline mode is unavailable.

### 8. Backup and restore

Everything that is not in git lives in the `db` and `attachments` Docker volumes. Two
things are NOT in the volumes and must be kept safe separately: the `.env` file (store a
copy in your password manager) and your backups (see "Copy backups off the server").

**Take a backup (step by step)**

1. Open a terminal on the server and go to the project folder: `cd /path/to/stabsstod`
2. Run `scripts/backup.sh`
3. It must end with `Backup complete: data/backups/<date-time> (records: N, incidents: N)`.
   Anything else (`BACKUP FAILED ...`) means there is NO good backup; the script then exits
   with an error and deletes the half-made folder.

Each backup is a folder `data/backups/<YYYYMMDD-HHMMSS>/` with `db.sql.gz` (the
database), `attachments.tar.gz` (uploaded files) and `manifest.txt` (when, which version,
how many records and incidents). The stack keeps running during a backup, but the `db`
container must be up (the script tells you if it is not). The newest 14 backups are
kept; older ones are removed automatically (change with `KEEP_BACKUPS=30 scripts/backup.sh`).
Other files in `data/backups/` (such as `backup.log`) are never touched.

**Run it every night (cron = the server's built-in scheduler)**

1. In the project folder, create the backup folder once (it is not in git, so it does
   not exist on a fresh clone): `mkdir -p data/backups`
2. Make sure the user who owns the cron job may run Docker (try `docker ps` as that user).
3. Run `crontab -e` and add these two lines (change the path), save and exit. The first
   line gives cron a full PATH, because cron starts with a very small one and would not
   find `docker`:

```
PATH=/usr/local/bin:/usr/bin:/bin
0 2 * * * cd /path/to/stabsstod && scripts/backup.sh >> data/backups/backup.log 2>&1
```

4. Test it once by hand with the same command: `cd /path/to/stabsstod && scripts/backup.sh`
5. Once a week, look at the end of `data/backups/backup.log`: it should say
   `Backup complete` for every night. Every start, complete and failed line begins with the
   date and time; a `BACKUP FAILED` line tells you which night failed and why.

**Copy backups off the server**

A backup on the same disk is lost together with the server. Regularly copy
`data/backups/` to another disk or another machine, for example
`rsync -a data/backups/ /mnt/usb-disk/stabsstod-backups/`, and keep `.env` in a password
manager.

**Practise a restore (monthly)**

A backup you have never restored is a hope, not a backup. The drill restores a backup
into a throwaway copy of the stack and checks it; your live system is not touched:

```
scripts/restore-drill.sh data/backups/<YYYYMMDD-HHMMSS>
```

It must end with `DRILL PASSED` and show the same record and incident counts as the
backup's `manifest.txt`. `DRILL FAILED` means that backup cannot be trusted: take a new
one and tell whoever maintains the system. The drill removes its temporary copy when it
finishes (it briefly uses port 3102 and the `stabsstod-drill` project name).

**Restore for real (after a disaster)**

```
scripts/restore.sh [data/backups/<YYYYMMDD-HHMMSS>]
```

Without a folder the newest backup is used. The restore is **destructive**: the current
database and attachments are replaced, so the script asks you to type `yes` first (skip the
question with `--yes`). Take a fresh backup first unless you are sure you do not need the
current state. On a new machine: install Docker, put the repo and your `.env` in place,
run `docker compose up -d`, then `scripts/restore.sh`. If a step fails, the script prints
`RESTORE FAILED at step: ...`; fix the problem and run it again.

**After a restore, every device must start over (important):**

1. Tell everyone that entries made after the backup time (shown in the backup's
   `manifest.txt`) are no longer on the server and must be entered again.
2. On each device (computer, tablet, phone) that used the app, press **Logga ut** and tick
   **Radera lokala data på den här enheten**. If the dialog says there are unsynced
   changes, write them down first: they exist only on that device.
3. Log in again; the device then loads the restored data from the server.
4. Re-enter what was written down and anything else made after the backup time.

Why: each device remembers how far it has read from the server, and after a restore the
server is back at an earlier point, so a device that is not wiped would silently miss new
entries and would not resend its own newer ones. Automatic detection of a restore is
planned for v1.1 (see docs/known-limitations.md).

### 9. Air-gapped install

On a connected machine:

```
docker compose build                  # builds stabsstod/api:latest
scripts/fetch-map.sh                  # downloads data/maps/ (a few GB)
scripts/prepare-places.sh             # downloads Sweden from OpenStreetMap (~700 MB) and
                                      # makes data/places/places.geojson + areas.geojson
docker save stabsstod/api:latest postgres:16 -o stabsstod-images.tar
```

Move the repo, `stabsstod-images.tar`, `data/maps/`, `data/places/`, and `.env` to the
target. On the target (no internet needed):

```
docker load -i stabsstod-images.tar
docker compose up -d                  # no --build: images are already present
docker compose run --rm api node dist/import-places.js \
  /app/data/places/places.geojson /app/data/places/areas.geojson
```

The last command fills the place search ("Norrtälje", kommun and län). It prints
`imported N places, M areas, skipped K`. Without it, place search finds nothing. It is
safe to run again (for example after you copy newer files): nothing is duplicated.
Each file may be at most 200 MB; a Sweden extract is far smaller.

### Password policy

Passwords must be at least 12 characters, contain at least one letter and one digit, and
must not equal the username. Changes must also differ from the current password. Enforced
on password change, user creation, and password reset (temporary passwords always satisfy
the policy).

### Security headers

The API sets HSTS, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer` and
a strict CSP (Content-Security-Policy: the browser rule for which servers a page may load
from) on every response. It allows no remote servers, with one exception: if an admin sets
an online map tile service in **Inställningar** (it must be an `https://` address), that
one server is allowed for map images.

### After updating from an older version: attachments folder permissions

The app now runs as an unprivileged user instead of root. If the app container stops at
start with `FATAL: /data/attachments is not writable`, run this once (it only changes who
owns the files, nothing is deleted or moved), then start again:

```
docker compose run --rm --no-deps --user root --entrypoint chown api -R node:node /data/attachments
docker compose up -d
```

## Reporting problems and ideas

Use the repository's GitHub **Issues** tab → **New issue**, and pick a form:

- **Bug report**: something doesn't work. The form asks what you did, what you
  expected, what happened (drag screenshots in), where (browser, device, online or
  offline, which user) and how bad it is.
- **Improvement**: something should work differently.
- **Question**: something is unclear.

One problem per issue. Labels `priority: critical`, `priority: high` and `priority: low`
set the order of fixing. A fix closes its issue automatically when the commit message
says `Fixes #<number>`.

## For developers: running the tests

The API tests create and wipe data (they `TRUNCATE` tables), so they must **never** run
against your real database. They only run against a separate database whose name ends in
`_test`; anything else is refused before a single test starts.

One-time setup of the test database (the stack's database container must be running):

```bash
docker compose up -d db
docker compose exec -T db psql -U postgres -c "CREATE DATABASE stabsstod_test"
export TEST_DATABASE_URL=postgres://postgres:<db password>@localhost:5432/stabsstod_test
```

The database port is not published to the host by default (safer). The tests need it,
so create a file named `docker-compose.override.yml` next to `docker-compose.yml`
(it is git-ignored and picked up automatically by `docker compose`):

```yaml
services:
  db:
    ports:
      - '127.0.0.1:5432:5432'
```

Then run `docker compose up -d db` again.

Run everything (type check, lint, all tests) with one command:

```bash
scripts/check.sh
```

It prints `ALL CHECKS PASSED` when everything is fine. If `TEST_DATABASE_URL` is unset or
names a database not ending in `_test`, the tests stop immediately with a clear message.

## Documentation

- [docs/admin.md](docs/admin.md) — admin guide (CA, users, incidents, sync, backup)
- [docs/user-guide-sv.md](docs/user-guide-sv.md) — användarhandbok (svenska)
- [docs/user-guide-en.md](docs/user-guide-en.md) — user guide (English)
- [docs/known-limitations.md](docs/known-limitations.md) — known limits and what's not in v1
