# Known limitations — Stabsstöd v1

What is still true at the v1 release candidate (2026-12-08). Things that were fixed
during v1 completion are not listed. Items marked **v1.1** are accepted for now and
planned for the next version; the reason is given with each.

## Things only you can do or decide (open before real use)

- **Place search has no data until you import it.** The map search box answers, but finds
  nothing until you run the OpenStreetMap import once on a machine with internet
  (`scripts/prepare-places.sh`, then the import command in docs/admin.md §9). The
  prepare script has never been run against the real download, so expect small
  adjustments the first time. Reason: downloading ~700 MB needs your approval.
- **The example nginx file was never run against a real nginx.** The proxy documentation
  and example (docs/reverse-proxy.md, deploy/nginx/) were checked for logic, and the
  HTTPS/offline behaviour was verified on `localhost` (a browser treats it as secure),
  but not through a real proxy with a real certificate. Do the step-by-step check in
  reverse-proxy.md on your proxy before you depend on it.
- **Host reboot was not tested.** `restart: unless-stopped` and `docker compose
  restart/stop/start` were tested; a real power-cycle of the host (Docker starting the
  containers by itself) was not.
- **Real devices were not tested offline.** Offline behaviour is proven with a headless
  desktop browser (Chromium). Phones, tablets, iOS Safari and **touch** input (drawing on
  the map with a finger, the camera button) have not been tried. Test your own devices.
- **Deputy chief may write the mission.** The plan allows the chief of staff to
  acknowledge only, while the deputy chief and the decision maker can write it. If you
  want the deputy restricted too, it is a one-line change. Please confirm.
- **Incident status rule.** Chief of staff, deputy chief and admin may start wind-down
  and close (also straight from "active"); only an admin may reopen. Please confirm
  (docs/decisions.md).
- **Who may retract a decision.** The author, chief of staff or deputy chief (plan §7
  retract rule, applied in the final review). Please confirm (docs/decisions.md).
- **Existing data on the live database.** The live database holds 21 users and one
  probably-test incident; nothing was deleted. See the A4 report for recommendations.

## Open items inside the app (v1.1)

- **A restore is not detected automatically (v1.1).** After `scripts/restore.sh` every
  device must log out with "Radera lokala data" and log in again (README, "Backup and
  restore"). If one is forgotten it silently misses new entries and never resends its own
  entries made after the backup time. Planned: a server "data epoch" (a random id that
  restore.sh renews); a device that sees it change starts over and offers to resend its
  local records.
- **No durable audit trail of incident status changes.** Closing and reopening an
  incident is written only as a log line in the app log (who, old → new), which the log
  rotation (5 files of 10 MB) eventually discards. A durable record needs a new table
  (a data-model change, so it
  needs your decision). Recommended: a table shown on the wind-down page.
- **Multi-tab caveats.** Several tabs of the same browser share the local data. A wipe on
  logout in one tab logs the others out (tested in unit tests only, not in a real second
  tab); a tab that is slow to react may briefly show "blocked". Use one tab per user.
- **Offline cached workspace after a proxy error.** If the proxy answers 502/503/504 the
  app serves the cached workspace without a visible "possibly outdated" marker.
- **Closed incident and buttons.** Pages do not pass the incident status to the permission
  check everywhere, so an edit button can appear on a closed incident; the server rejects
  the write and it shows under Sync problems.
- **Old closure plans/evaluations** saved before the B9 fix have no parents and show
  "Konflikt" until someone saves once more.
- **Member-name cache on logout.** Cached member names stay in the browser after a normal
  logout (like the local data). Tick "Radera lokala data" on shared computers.
- **Window/tab focus does not trigger a sync** (visibility change does; a 30 s timer
  covers the rest); a permanent 4xx on one record retries every 30 s.
- **New tasks default to "Föreslagen"** even for people who may choose "Att göra".
- **Same-name users created at the same instant** return 500 instead of 409.
- **Closing without a wind-down plan** is allowed.
- **Unsynced work on a closed incident** from a device that was offline is rejected and
  listed under Sync problems (by design; the chief should wait for devices to sync).
- **Retract dialog labels** for a retract-versus-edit conflict can be swapped.
- **Raw entity type names** appear in the Sync problems panel.
- **Retracts that arrive out of order** (before their original) are rejected and must be
  retried by hand from the Sync problems panel.
- **Not shown as retracted by design:** time axis, map, dashboard, function home, wall,
  sitrep, summaries.
- **The API exits when the database stops** at the same time (for example
  `docker compose restart`); it comes back by itself within about half a minute.
- **Migration file and its "applied" marker are not one transaction (v1.1).** A crash
  between the two re-runs that migration at the next start. All current migrations are
  safe to re-run, so this only matters for future ones.
- **Unused task-edit helper (v1.1).** `editTask` in apps/web/src/hooks/useTasks.ts would
  overwrite a version that arrived meanwhile. Nothing calls it today; remove or fix it
  before it is used.
- **Export ZIP is built in memory (v1.1).** A very large incident (many big attachments)
  could run the API out of memory during export. Streaming the ZIP would avoid it.
- **Export skips attachment files missing on disk.** Their records are still in
  records.json and a warning is written to the app log, but the archive itself has no
  note of the missing files.
- **Online map tiles change the CSP within about 30 seconds** of saving the setting, and
  only pages loaded after that pick it up (reload the map page).
- **Shared image name.** Every copy of the project builds `stabsstod/api:latest`; a second
  copy on the same server re-tags the image the live stack uses.

## Limits of the design (accepted)

- **HTTPS is required for other computers.** Over plain HTTP from any address other than
  `localhost`, login does not work (the login cookie is "Secure") and offline mode does not
  work (service workers need HTTPS). Without a certificate the devices trust, offline
  mode is off; the Account page says so ("Offline-stöd: aktivt / inte tillgängligt").
- **Docker-published ports bypass the Linux firewall** (`ufw`/`firewalld`). Keep
  `BIND_ADDRESS=127.0.0.1` behind a proxy on the same server.
- **Clock skew.** Conflicts are ordered by a hybrid logical clock, but the event times
  that people type are their own responsibility.
- **Local data on devices.** Shared computers need "Radera lokala data" at logout; it
  warns about unsynced changes.
- **Attachments** need the original device to come back online to upload; maximum size
  is `MAX_UPLOAD_MB` (25 by default). A file is not downloadable until uploaded.
- **Address-level search** is not in v1; place, kommun and län search is.
- **Not in v1:** SSO, chat, need-to-know partitioning, multi-organisation, native apps,
  server clustering, server-side PDF rendering (print to PDF from the browser).
