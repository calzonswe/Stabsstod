# Exercise test of Stabsstöd, 2026-12-22 (commit 838eb17)

> **Update, same day:** all eleven items under "Broken" are fixed in the working tree, with tests. Two corrections from doing that work:
>
> - **Missed in the test:** only admins had an "Insatser" link, so other users had no way to click through to their incidents. Fixed together with item 3.
> - **Item 2:** the "needed by" line on open decisions was not a time. It showed the internal ID of a function after "Senast". It now reads "Behövs av" and the function's name.
>
> Item 9 is solved by hiding the clock on closed incidents: the closing time is not stored, so a final duration cannot be shown. 

## How it was tested

Fictional event: "Övning Vårflod – översvämning i Björkforsen", a spring flood threatening a water works, on a throwaway copy of the app with its own empty database. Seven users: system admin (also chief of staff of the incident), chief of staff, deputy chief, function lead, staff member, decision maker, observer. Exercised in the built-in browser, mostly through the app's own controls by script, with screenshots for layout.

**Not tested:** a real basemap (a blank stand-in map was used), place search (no place data), true offline via the service worker, printing, real phones and tablets, the circle and line drawing tools, attachment preview and download, resetting a password and then logging in with it.

## Broken

| # | Severity | Problem | Where |
|---|---|---|---|
| 1 | Critical | On "Skapa insats", pressing "Spara" on a member row reloads the page and wipes the form. The member editor is a `<form>` inside a `<form>`. Members cannot be added at creation. | `CreateIncident.tsx:134,241`, `MemberEditor.tsx:69` |
| 2 | High | The situation report prints raw UTC timestamps ("2026-12-22T17:00:00.000Z" for a task due 18:00). A reader will take the time as an hour wrong. Affects task due times, timeline and information-need deadlines. | `Sitrep.tsx:327,364,399` |
| 3 | High | Below 768 px wide the main navigation disappears with no menu button. | `App.tsx:62` |
| 4 | High | On a phone (375×812) the pinned incident header takes 313 px, and the eight tabs stack as a full-screen list above the content. | `IncidentDetail.tsx:292` |
| 5 | High (from code, not tried) | An admin can deactivate their own account, including the last admin. There is no server check. "Inaktivera" also acts at once, with no confirmation. | `apps/api/src/admin.ts` `/disable` |
| 6 | Medium | Non-admins see "Ny insats", which leads to an English-only "403 — Forbidden" page. | `CreateIncident.tsx` |
| 7 | Medium | Closure plan form shows the literal text "Kungjord {{date}}". | `ClosurePlan.tsx:363` |
| 8 | Medium | Internal codes shown to users: closure plan status "draft" and action "archive"; "life_health" in version history; `map.onlineTileUrl` and friends on Settings. | `ClosurePlan.tsx:282,310` |
| 9 | Low | The elapsed-time counter keeps running on a closed incident. | `IncidentDetail.tsx:287` |
| 10 | Low | The "Hem" link stays highlighted on other pages. | `App.tsx:63-72` |
| 11 | Low | Swedish wording: "avläsning" (meter reading) used for work shift in six places; "Vaktskiffteringar", "skiffteringar", "Väggvyss", "Fordons", "Repeteras i rörelse". | `locales/sv.json` |

Unverified: the Account page said offline support was unavailable because the service worker failed to register. This may be the test browser. Check it on a real HTTPS install, since offline use depends on it.

## Workflow improvements

> **Update, same day:** all ten are done in the working tree.

In the order I would do them:

1. **Tell the decision maker a decision is waiting.** With an open decision request, their start page said nothing needed their attention, and they had no notification.
2. **Let "Besvarad" take an answer.** It now turns the question itself into a "Vet" fact, so the report lists "[Vet] Hur många boende … behöver evakueringshjälp?" with no answer.
3. **Put the incident tabs in the URL.** Reload and back lose your place. For the deputy, a first-visit link to the reports tab landed on the dashboard.
4. **Offer "edit" on log entries.** Only "Versioner" and "Återkalla" exist, so a typo means retracting and retyping.
5. **Allow retracting "Antar" and "Vet ej" cards.** Only verified facts have the button.
6. **Replace raw ID fields** ("Länk till loggpost (id)", "Länkade entiteter") with pickers.
7. **Split the "Stab" tab.** Briefings, shifts, six handover forms, actors, resources, staffing, attachments, functions and members are one very long page. Show only your own function's handover form.
8. **Account handling:** add "change password" to Konto, say why a new password was rejected, add a confirm field, and let admins edit a user's name and role.
9. **Incident creation:** do not offer "Avslutad" as a start status, allow assigning functions at creation, and list members by display name without preselecting admin.
10. **Exports:** `log.csv`, `decisions.csv` and `tasks.csv` identify people by internal ID and write dates like "Tue Dec 22 2026 18:42:05 GMT+0100 (Central European Standard Time)". Use names and ISO or local dates. There is no CSV for facts or the situation picture.

## UI improvements

> **Update, same day:** all nine are done in the working tree, and a dark theme with a switch was added in the header.

- **Home page is empty.** Show your incidents, tasks and pending decisions.
- **Dashboard status:** every function is red until a lead is on shift, even with nothing wrong. The legend says only Röd / Gul / Grön; say what each means, and consider grey for "no data".
- **Users page:** "Inaktivera" is green under a "Status" column, so it reads as a state. Show the state, and style the action as a button.
- **Incident list:** "Öppna" (dashboard) and "Arbetsyta" (workspace) look alike. Name them for where they go.
- **Dashboard header:** "Tillbaka" and "Till arbetsytan" go to the same place.
- **Staff member table:** the column "Din roll" shows everyone's role.
- **Conflicts:** resolving works, but the dialog stays open afterwards, and "Jämför versioner" is a second, separate way to view the same history.
- **Labels:** "Nuvarande" in the situation picture should be "Nuvarande läge". The workspace says "Staben ska", the report and wall say "Personal ska göra".
- **Map:** the new-object panel runs past the bottom of the map on a laptop-height screen.

## What worked

- Login and forced password change, user creation, password reset, deactivation.
- Log, facts, situation picture, scenarios, direction, mission, decision request and decision.
- Tasks, including a staff member proposing a task to another function; timeline; briefings; shifts; handover notes; actors; resources; attachment upload.
- Permissions: the observer's write controls were disabled, and the closed incident was read-only. An admin could reopen it.
- Offline edits from two users were kept, synced on reconnect, and flagged as a conflict that could be resolved. Live updates reached the other user.
- Dashboard, wall display, situation report, archive export, closure plan, evaluation, English language, points and areas on the map.
