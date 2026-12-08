# User guide — Stabsstöd (English)

Stabsstöd is a support system for an incident management staff. Everything you
write is saved locally in the browser first and synced to the server when you
are back online. You can work fully offline.

## Getting started

1. Open the web address shared by your administrator (e.g.
   `https://stabsstod.example.com/`).
2. Log in with your username and password.
3. If you are a new user or were issued a temporary password: you are asked to
   change your password immediately. The new password must be at least 12
   characters, contain at least one letter and one digit, and must not equal
   your username.

## Create an incident

1. Click **Incidents** in the top menu.
2. Click **Create incident**.
3. Enter the incident name, type, and start time. Choose which functions to
   pre-create.
4. Click **Create incident**. You are taken to the incident workspace.

## Workspace tabs

- **Situation** — situation picture, facts (verified / assumption / information
  need).
- **Direction** — mission and direction (written by chief of staff /
  deputy chief).
- **Coordination** — decisions and decision requests.
- **Logbook** — events and notes during the incident.
- **Map** — drawn map features (point, line, polygon, circle).
- **Staff** — members, briefings, shifts, resources, actors.
- **Timeline** — everything with a time, on one axis.
- **Reports** — situation report, archive export, wind-down plan,
  evaluation and wall display (see "Reports" below).

## Situation — facts

In the Situation tab you can create facts and mark them as verified,
assumption, or information need. Every change creates a new version; old
versions are kept. If two people edit the same fact at the same time, a
conflict is shown — choose which version should apply.

## Map — draw objects

1. Click **Map**.
2. Choose a drawing mode in the toolbar: **Point**, **Line**, **Polygon** or
   **Circle** (or **Select** to mark existing features).
3. Click on the map to draw.
4. Fill in name, layer, severity, validity, and description.
5. Click **Save object**.

While you draw, a hint under the toolbar tells you what to click next:

- **Line**: click each point, then click the last point again to finish.
- **Polygon**: click each corner, then click the first corner to close the area.
- **Circle**: click the centre, move the mouse and click again for the radius.

To change a saved shape, click it with **Select**, drag the shape or its points, then
**Save**. If you try to leave with an unsaved shape you are asked whether to discard it.
The map remembers your centre and zoom between visits. Layers you don't want to see can
be hidden in the list at bottom right of the map. Retracted objects remain in history
but are not drawn on the map.

The search box finds places, kommuner and län. It only knows places once the administrator
has loaded the place data (see the admin guide); until then it finds nothing.

## Logbook

Write events in the logbook under the **Logbook** tab. Choose a category
(event, information, decision, contact, other) and an event time. Retracted
log entries are shown struck through.

Note: the log may be shared outside the staff room. Write factually and avoid
sensitive information.

## Staff — members, roles and functions

The chief of staff, deputy chief and system administrators manage who takes part.
Open **Staff**; the member list has **Add** and, on each row, **Edit** and
**Remove**.

- **Role** decides what you may write: chief of staff, deputy chief, function lead,
  staff member, decision maker or observer. An observer can only read.
- **Staff functions** are the boxes ticked in the editor (for example Operations or
  Logistics). Your own writes are tied to your functions: a staff member writes in
  their own function. An observer cannot belong to a function.
- When you create an incident you can add members at once, but the functions are created
  from the template, so tick the functions afterwards with **Edit**.

## Sync status — the badge in the header

The small badge in the header tells you whether your work has reached the server.

- **Synced** — everything you wrote is on the server.
- **N waiting to sync** — saved on this device, on its way to the server.
- **Offline – N saved locally** — no connection; nothing is lost, it uploads later.
- **Sync error – N waiting** — the last attempt failed; the app keeps retrying.
- **N sync problems** — the server did not accept some changes (for example you lost the
  right to edit, or the incident was closed meanwhile). Click the badge to open the
  **Sync problems** panel: each rejected change is listed, it stays on your device, and
  **Try again** sends it once more. Ask the chief of staff if it keeps failing.

On pages outside an incident (for example the incident list) the header shows the total
for all incidents on this device: "N not synced" and "N sync problems". Syncing continues
in the background for every incident, even when you are looking at another one.

## Retracted items

Nothing is deleted. When you **Retract** an entry, task, decision, map object and so on
you must give a reason. The item stays in the list, struck through and marked
"Retracted" with the reason. Use **Show retracted** above the list to hide or show them.
You can only retract your own entries (the chief of staff and deputy have wider rights).

## Attachments

On the incident's overview page (the one with the member list), in the **Attachments** section, use **Upload file** or, on a phone
or tablet, **Take photo** (opens the camera). The file is stored on the device first and
shows status **Waiting to upload**; then **Uploading**, then **Uploaded**. If you are
offline it simply waits and uploads once, automatically, when you are back — you can
close the app meanwhile as long as you open it again on the same device. If it shows
**Failed**, press **Retry**. Maximum size is set by the administrator (25 MB by default).
Colleagues can only download a file after it is uploaded.

## Reports

**Reports** is the hub for everything you hand on or print:

- **Situation report** — a compiled report; use the browser's print function to make a PDF.
- **Archive export** — the whole incident as a ZIP (records, log, decisions, tasks and
  attachments). Only the chief of staff and deputy can export; you must be online.
- **Wind-down plan** — what to archive, discard or hand over.
- **Evaluation** — lessons learned. It can still be written after the incident is closed.
- **Wall display** — a read-only full-screen view for a big screen; opens in a new tab.

## Closing and reopening an incident

On the wind-down plan page there is an **Incident status** control. The chief of staff,
deputy chief and administrators can **Start wind-down** and **Close the incident**.

- A closed incident is read-only. Only the evaluation can still be written.
- If your device still has unsynced changes, closing is blocked with **Sync first**;
  otherwise they would be rejected afterwards.
- Only a system administrator can **Reopen** a closed incident (back to wind-down). Check
  twice before closing.
- A device that was offline when the incident closed finds out when it reconnects; what
  it wrote meanwhile appears under **Sync problems**.

## Working offline

- The header shows "Offline" when you have no network connection.
- You can still create and edit entries, facts, map features, etc. Everything
  is saved locally and queued for upload.
- When you are back online, your changes sync automatically, and changes from
  others in the staff are pulled down.
- If two people changed the same thing while one was offline, a conflict is
  shown that you can resolve.
- Anything you write offline is kept on the device. If you reload the page while offline
  the workspace opens from the data on the device.

## Session expired

If your login runs out while you work you see **Session expired**. Log in again in the
box: your unsynced changes stay on the device and continue to upload. You do not lose
the page you were on.

## Logging out on a shared computer

When you press **Log out** you are asked whether to **Delete local data on this device**.
Tick it on every computer that is not only yours: the incident data, the offline files
and the cached names are then removed from this browser. If changes are not synced the
dialog tells you how many would be lost; wait for **Synced** first if you can. Without
the tick your data stays on the device for the next time you log in. If wiping fails you
are told to clear the site data in the browser yourself. With several tabs open, the
other tabs log out as well.

## Is offline mode working on my device?

Open **Account**. The line **Offline support** says **active** or **not available**
and, if not available, why: the page is not HTTPS, the browser is too old, or the offline
engine is not installed yet (reload once and wait a few seconds). Check this *before*
you depend on offline mode in the field.

## PWA (install the app)

If your device trusts the server's CA certificate, you can install the app as a
Progressive Web App (PWA). It appears on the home screen and opens even without
a connection. Ask your administrator for the CA certificate if offline mode
does not work.

## Language

Choose Swedish or English with the language button in the top menu.
