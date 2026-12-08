// Offline place / kommun / län importer (C3).
//
// Reads two plain GeoJSON files (made by scripts/prepare-places.sh, or any other
// source) and upserts them into `places` and `admin_areas`. Safe to run again:
// rows are matched on (name, kind, lat, lon) for places and (name, kind) for areas.
//
// Both files are read with JSON.parse, i.e. fully into memory. That is fine up to
// roughly 200 MB per file (a Sweden extract is tens of MB); bigger files are refused
// with a clear message instead of crashing the container.

import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import type { Pool } from 'pg';

export const MAX_FILE_BYTES = 200 * 1024 * 1024;
const PLACE_BATCH = 1000;
const AREA_BATCH = 50; // area rows carry big polygons; keep each statement small

export type ImportSummary = {
  places: number;
  areas: number;
  skipped: number;
  skipReasons: Record<string, number>;
};

type Position = [number, number];
type Ring = Position[];
type Geom = { type: string; coordinates?: unknown };
type Feature = { geometry?: Geom | null; properties?: Record<string, unknown> | null };

type PlaceRow = {
  id: string;
  name: string;
  kind: string;
  lat: number;
  lon: number;
  kommun: string | null;
  lan: string | null;
  population: number | null;
};
type AreaRow = { id: string; name: string; kind: 'kommun' | 'lan'; geojson: Geom };

function readCollection(path: string): Feature[] {
  const size = statSync(path).size;
  if (size > MAX_FILE_BYTES) {
    throw new Error(
      `${path} is ${Math.round(size / 1e6)} MB; the importer limit is ${MAX_FILE_BYTES / 1e6} MB. Use a smaller extract.`,
    );
  }
  const data = JSON.parse(readFileSync(path, 'utf8')) as { type?: string; features?: unknown };
  if (data.type !== 'FeatureCollection' || !Array.isArray(data.features)) {
    throw new Error(`${path} is not a GeoJSON FeatureCollection`);
  }
  return data.features as Feature[];
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() !== '' ? v.trim() : null);
/**
 * OSM population is free text: "12 345", "12,345", "ca 500", "1 200 (2010)".
 * Takes the FIRST number; space/comma/dot groups of exactly 3 digits are thousands.
 */
export function parsePopulation(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? Math.round(v) : null;
  if (typeof v !== 'string') return null;
  const m = /\d{1,3}(?:[ ,.\u00a0]\d{3}(?!\d))+|\d+/.exec(v);
  if (!m) return null;
  const n = Number(m[0].replace(/\D/g, ''));
  return Number.isSafeInteger(n) && n > 0 && n < 2_147_483_647 ? n : null;
}

const hashId = (prefix: string, key: string) =>
  `${prefix}-${createHash('sha1').update(key).digest('hex').slice(0, 24)}`;

export function ringContains(ring: Ring, x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function polygonContains(poly: Ring[], x: number, y: number): boolean {
  if (poly.length === 0 || !ringContains(poly[0]!, x, y)) return false;
  return !poly.slice(1).some((hole) => ringContains(hole, x, y));
}

export type AreaIndex = { name: string; kind: 'kommun' | 'lan'; polys: Ring[][]; bbox: [number, number, number, number] };

export function buildIndex(areas: AreaRow[]): AreaIndex[] {
  return areas.map((a) => {
    const polys = (a.geojson.type === 'Polygon' ? [a.geojson.coordinates] : a.geojson.coordinates) as Ring[][];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const poly of polys) {
      for (const [x, y] of poly[0] ?? []) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
    return { name: a.name, kind: a.kind, polys, bbox: [minX, minY, maxX, maxY] };
  });
}

export function findArea(index: AreaIndex[], kind: 'kommun' | 'lan', lon: number, lat: number): string | null {
  for (const a of index) {
    if (a.kind !== kind) continue;
    const [minX, minY, maxX, maxY] = a.bbox;
    if (lon < minX || lon > maxX || lat < minY || lat > maxY) continue;
    if (a.polys.some((p) => polygonContains(p, lon, lat))) return a.name;
  }
  return null;
}

function validPolygonGeometry(g: Geom | null | undefined): g is Geom {
  if (!g || (g.type !== 'Polygon' && g.type !== 'MultiPolygon')) return false;
  return Array.isArray(g.coordinates) && g.coordinates.length > 0;
}

export async function importPlaces(
  pool: Pool,
  placesPath: string,
  areasPath: string,
  log: (msg: string) => void = () => {},
): Promise<ImportSummary> {
  const placeFeatures = readCollection(placesPath);
  const areaFeatures = readCollection(areasPath);
  const skipReasons: Record<string, number> = {};
  const skip = (reason: string) => {
    skipReasons[reason] = (skipReasons[reason] ?? 0) + 1;
  };

  // Areas first: they are also used to fill in kommun/län for places.
  const areaMap = new Map<string, AreaRow>();
  for (const f of areaFeatures) {
    const name = str(f.properties?.name);
    if (!name) { skip('area without name'); continue; }
    const kind = f.properties?.kind;
    if (kind !== 'kommun' && kind !== 'lan') { skip('area with bad kind'); continue; }
    if (!validPolygonGeometry(f.geometry)) { skip('area without polygon geometry'); continue; }
    areaMap.set(`${name}\u0000${kind}`, {
      id: hashId('ar', `${name}|${kind}`),
      name,
      kind,
      geojson: f.geometry,
    });
  }
  const areas = [...areaMap.values()];
  const index = buildIndex(areas);

  const placeMap = new Map<string, PlaceRow>();
  for (const f of placeFeatures) {
    const name = str(f.properties?.name);
    if (!name) { skip('place without name'); continue; }
    const kind = str(f.properties?.kind);
    if (!kind) { skip('place without kind'); continue; }
    const c = f.geometry?.type === 'Point' ? (f.geometry.coordinates as unknown) : null;
    if (!Array.isArray(c) || !Number.isFinite(c[0]) || !Number.isFinite(c[1])) {
      skip('place without point geometry');
      continue;
    }
    const [lon, lat] = c as [number, number];
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) { skip('place out of range'); continue; }
    placeMap.set(`${name}\u0000${kind}\u0000${lat}\u0000${lon}`, {
      id: hashId('pl', `${name}|${kind}|${lat}|${lon}`),
      name,
      kind,
      lat,
      lon,
      kommun: str(f.properties?.kommun) ?? findArea(index, 'kommun', lon, lat),
      lan: str(f.properties?.lan) ?? findArea(index, 'lan', lon, lat),
      population: parsePopulation(f.properties?.population),
    });
  }
  const places = [...placeMap.values()];

  const client = await pool.connect();
  try {
    // Each batch is its own transaction, so a failure part-way leaves the earlier
    // batches stored. That is harmless: just run the import again.
    for (let i = 0; i < places.length; i += PLACE_BATCH) {
      const batch = places.slice(i, i + PLACE_BATCH);
      const params: unknown[] = [];
      const tuples = batch.map((p, n) => {
        params.push(p.id, p.name, p.kind, p.lat, p.lon, p.kommun, p.lan, p.population);
        const o = n * 8;
        return `($${o + 1},$${o + 2},$${o + 3},$${o + 4},$${o + 5},$${o + 6},$${o + 7},$${o + 8})`;
      });
      await client.query('BEGIN');
      try {
        await client.query(
          `INSERT INTO places (id, name, kind, lat, lon, kommun, lan, population)
           VALUES ${tuples.join(',')}
           ON CONFLICT (name, kind, lat, lon)
           DO UPDATE SET kommun = EXCLUDED.kommun, lan = EXCLUDED.lan, population = EXCLUDED.population`,
          params,
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
      log(`places: ${Math.min(i + PLACE_BATCH, places.length)}/${places.length}`);
    }
    for (let i = 0; i < areas.length; i += AREA_BATCH) {
      const batch = areas.slice(i, i + AREA_BATCH);
      const params: unknown[] = [];
      const tuples = batch.map((a, n) => {
        params.push(a.id, a.name, a.kind, JSON.stringify(a.geojson));
        const o = n * 4;
        return `($${o + 1},$${o + 2},$${o + 3},$${o + 4}::jsonb)`;
      });
      await client.query('BEGIN');
      try {
        await client.query(
          `INSERT INTO admin_areas (id, name, kind, geojson)
           VALUES ${tuples.join(',')}
           ON CONFLICT (name, kind) DO UPDATE SET geojson = EXCLUDED.geojson`,
          params,
        );
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      }
      log(`areas: ${Math.min(i + AREA_BATCH, areas.length)}/${areas.length}`);
    }
  } finally {
    client.release();
  }

  const skipped = Object.values(skipReasons).reduce((a, b) => a + b, 0);
  return { places: places.length, areas: areas.length, skipped, skipReasons };
}

export function formatSummary(s: ImportSummary): string {
  const reasons = Object.entries(s.skipReasons)
    .map(([r, n]) => `${r}: ${n}`)
    .join(', ');
  return `imported ${s.places} places, ${s.areas} areas, skipped ${s.skipped}${reasons ? ` (${reasons})` : ''}`;
}
