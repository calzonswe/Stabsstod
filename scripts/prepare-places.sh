#!/usr/bin/env bash
# prepare-places.sh — C3 (owner decision D2: OpenStreetMap Sweden extract)
#
# Run on a CONNECTED machine (needs internet and Docker). Produces two plain
# GeoJSON files that the air-gapped app imports:
#   data/places/places.geojson  towns, villages, hamlets, suburbs, localities
#   data/places/areas.geojson   län (admin_level 4) and kommun (admin_level 7)
#                               boundaries, with the SCB code where OSM has it
#
# Steps: download the Sweden extract from Geofabrik (~700 MB), then convert it
# inside a throwaway GDAL container (nothing is installed on your machine).
# Kommun and län names for each place are NOT computed here: the importer does it
# (point-in-polygon against areas.geojson).
#
# Data: (c) OpenStreetMap contributors, ODbL. Keep that credit if you share it.
# Re-runnable: the download is skipped if the file is already there (delete
# data/places/sweden-latest.osm.pbf to get fresh data).
#
# Override via environment:
#   PLACES_DIR  (default: data/places, relative to the repo root)
#   PBF_URL     (default: https://download.geofabrik.de/europe/sweden-latest.osm.pbf)
#   GDAL_IMAGE  (default: ghcr.io/osgeo/gdal:alpine-small-latest)
#   SIMPLIFY    boundary simplification in degrees (default 0.00005, about 5 m).
#               Simplifying each polygon separately can leave tiny gaps/overlaps
#               between neighbouring kommuner; with this value they are metres wide,
#               so a place right on a border might get the neighbour's kommun.
#               Set SIMPLIFY=0 to keep the exact OSM geometry (bigger file).
#
# NOTE: this script has not been run in this repository yet. The first run may need
# small adjustments (GDAL version, image, column names).

set -euo pipefail
cd "$(dirname "$0")/.."

PLACES_DIR="${PLACES_DIR:-data/places}"
PBF_URL="${PBF_URL:-https://download.geofabrik.de/europe/sweden-latest.osm.pbf}"
GDAL_IMAGE="${GDAL_IMAGE:-ghcr.io/osgeo/gdal:alpine-small-latest}"
SIMPLIFY="${SIMPLIFY:-0.00005}"
RUN_USER="$(id -u):$(id -g)"

command -v docker >/dev/null || { echo "Docker is required." >&2; exit 1; }
mkdir -p "$PLACES_DIR"
PLACES_DIR="$(cd "$PLACES_DIR" && pwd)"
PBF="$PLACES_DIR/sweden-latest.osm.pbf"

if [ ! -s "$PBF" ]; then
  echo "Downloading $PBF_URL ..."
  curl -fL --retry 3 -o "$PBF.part" "$PBF_URL"
  mv "$PBF.part" "$PBF"
else
  echo "Using existing $PBF"
fi

# Tell GDAL's OSM reader which tags to expose as columns.
cat > "$PLACES_DIR/osmconf.ini" <<'INI'
[general]
closed_ways_are_polygons=aeroway,amenity,boundary,building,craft,geological,historic,landuse,leisure,military,natural,office,place,shop,sport,tourism
[points]
osm_id=yes
attributes=name,place,population
[lines]
attributes=name
[multipolygons]
osm_id=no
attributes=name,boundary,admin_level,ref:scb,place,population
[multilinestrings]
attributes=name
[other_relations]
attributes=name
INI

# Pre-flight: the chosen image must contain GDAL's OSM driver.
FORMATS="$(docker run --rm "$GDAL_IMAGE" ogrinfo --formats 2>/dev/null || true)"
if ! grep -q 'OSM' <<<"$FORMATS"; then
  echo "The image $GDAL_IMAGE has no OSM driver." >&2
  echo "Try another one, e.g.: GDAL_IMAGE=ghcr.io/osgeo/gdal:ubuntu-full-latest $0" >&2
  exit 1
fi

run_gdal() {
  docker run --rm --user "$RUN_USER" -v "$PLACES_DIR:/work" -e OSM_CONFIG_FILE=/work/osmconf.ini \
    "$GDAL_IMAGE" ogr2ogr "$@"
}

echo "Converting places ..."
rm -f "$PLACES_DIR/places.geojson"
run_gdal -f GeoJSON /work/places.geojson /work/sweden-latest.osm.pbf \
  -dialect SQLite \
  -sql "SELECT name, place AS kind, population, geometry
        FROM points
        WHERE name IS NOT NULL
          AND place IN ('city','town','village','hamlet','suburb','locality')
        UNION ALL
        SELECT name, place AS kind, population, ST_PointOnSurface(geometry) AS geometry
        FROM multipolygons
        WHERE name IS NOT NULL
          AND place IN ('city','town','village','hamlet','suburb','locality')" \
  -lco COORDINATE_PRECISION=5

SIMPLIFY_ARGS=()
[ "$SIMPLIFY" != "0" ] && SIMPLIFY_ARGS=(-simplify "$SIMPLIFY")

echo "Converting kommun/län boundaries ..."
rm -f "$PLACES_DIR/areas.geojson"
run_gdal -f GeoJSON /work/areas.geojson /work/sweden-latest.osm.pbf \
  -dialect SQLite \
  -sql "SELECT name,
               CASE admin_level WHEN '4' THEN 'lan' ELSE 'kommun' END AS kind,
               \"ref:scb\" AS code,
               geometry
        FROM multipolygons
        WHERE boundary = 'administrative'
          AND admin_level IN ('4','7')
          AND name IS NOT NULL" \
  ${SIMPLIFY_ARGS[@]+"${SIMPLIFY_ARGS[@]}"} -nlt MULTIPOLYGON -lco COORDINATE_PRECISION=5

rm -f "$PLACES_DIR/osmconf.ini"
ls -lh "$PLACES_DIR/places.geojson" "$PLACES_DIR/areas.geojson"
echo
echo "Done. Copy the folder data/places/ (the two .geojson files) to the app machine,"
echo "then run:  docker compose run --rm api node dist/import-places.js /app/data/places/places.geojson /app/data/places/areas.geojson"
