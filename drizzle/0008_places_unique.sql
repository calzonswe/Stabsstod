-- C3: unique keys so the offline place importer can upsert (re-import is safe),
-- plus an optional population column used to rank search results.
-- places and admin_areas are ordinary tables (not append-only records).
-- Safe on any existing data: duplicates are removed first (keeping one row per
-- key), so creating the unique index cannot fail. Re-running changes nothing.

ALTER TABLE places ADD COLUMN IF NOT EXISTS population integer;

DELETE FROM places a
USING places b
WHERE a.name = b.name AND a.kind = b.kind AND a.lat = b.lat AND a.lon = b.lon
  AND a.ctid > b.ctid;

DELETE FROM admin_areas a
USING admin_areas b
WHERE a.name = b.name AND a.kind = b.kind
  AND a.ctid > b.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS places_key_uniq ON places (name, kind, lat, lon);
CREATE UNIQUE INDEX IF NOT EXISTS admin_areas_key_uniq ON admin_areas (name, kind);

-- The importer stores kind = city|town|village|hamlet|suburb|locality (places) and
-- kommun|lan (areas). Older fixtures used place/street and county/municipality.
COMMENT ON COLUMN places.kind IS 'city | town | village | hamlet | suburb | locality (older: place | street)';
COMMENT ON COLUMN admin_areas.kind IS 'kommun | lan (older: municipality | county)';
