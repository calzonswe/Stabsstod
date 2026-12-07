-- Read-only report: lists every user with the amount of data tied to them.
-- Used to decide which leftover test users (created by automated tests) to
-- keep, disable or delete. This script changes NOTHING in the database.
--
-- How to run (from the project folder, on the home server):
--   docker compose exec -T db psql -U postgres -d stabsstod < scripts/list-test-users.sql
--
-- Columns:
--   records      - operational records authored by the user (append-only, never delete)
--   memberships  - incident memberships
--   incidents_created - incidents the user created (references users)
--   sessions     - login sessions (references users)
SELECT u.username,
       u.role,
       u.disabled,
       u.created_at,
       (SELECT count(*) FROM records r WHERE r.author_id = u.id) AS records,
       (SELECT count(*) FROM incident_members m WHERE m.user_id = u.id) AS memberships,
       (SELECT count(*) FROM incidents i WHERE i.created_by = u.id) AS incidents_created,
       (SELECT count(*) FROM sessions s WHERE s.user_id = u.id) AS sessions
FROM users u
ORDER BY u.created_at;
