import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TEST_DATABASE_URL, applyMigrations } from './testing/testDb.js';
import { buildIndex, findArea, formatSummary, importPlaces, parsePopulation } from './importPlaces.js';

const square = (x0: number, y0: number, x1: number, y1: number) => ({
  type: 'Polygon',
  coordinates: [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]]],
});
const pt = (lon: number, lat: number) => ({ type: 'Point', coordinates: [lon, lat] });

describe('importPlaces', () => {
  let pool: Pool;
  let dir: string;
  let placesFile: string;
  let areasFile: string;
  const T = 'C3test';

  beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    await pool.query(`DELETE FROM places WHERE name LIKE $1`, [`${T}%`]);
    await pool.query(`DELETE FROM admin_areas WHERE name LIKE $1`, [`${T}%`]);
    dir = mkdtempSync(join(tmpdir(), 'c3-'));
    placesFile = join(dir, 'places.geojson');
    areasFile = join(dir, 'areas.geojson');
    writeFileSync(
      placesFile,
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: pt(10.5, 50.5), properties: { name: `${T} Town`, kind: 'town', population: 1234 } },
          { type: 'Feature', geometry: pt(10.6, 50.6), properties: { name: `${T} Village`, kind: 'village', kommun: 'Given', lan: 'GivenLan' } },
          { type: 'Feature', geometry: pt(10.7, 50.7), properties: { name: `${T} Hamlet`, kind: 'hamlet' } },
          { type: 'Feature', geometry: pt(10.8, 50.8), properties: { kind: 'hamlet' } },
        ],
      }),
    );
    writeFileSync(
      areasFile,
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          { type: 'Feature', geometry: square(10, 50, 11, 51), properties: { name: `${T} Kommun`, kind: 'kommun', code: '9999' } },
          { type: 'Feature', geometry: square(9, 49, 12, 52), properties: { name: `${T} Lan`, kind: 'lan' } },
        ],
      }),
    );
  });

  afterAll(async () => {
    await pool.query(`DELETE FROM places WHERE name LIKE $1`, [`${T}%`]);
    await pool.query(`DELETE FROM admin_areas WHERE name LIKE $1`, [`${T}%`]);
    await pool.end();
    rmSync(dir, { recursive: true, force: true });
  });

  it('imports twice with the same row count and counts skipped features', async () => {
    const first = await importPlaces(pool, placesFile, areasFile);
    const second = await importPlaces(pool, placesFile, areasFile);
    expect(first).toMatchObject({ places: 3, areas: 2, skipped: 1, skipReasons: { 'place without name': 1 } });
    expect(second.places).toBe(3);
    expect(formatSummary(first)).toBe('imported 3 places, 2 areas, skipped 1 (place without name: 1)');

    const p = await pool.query(`SELECT count(*)::int AS n FROM places WHERE name LIKE $1`, [`${T}%`]);
    const a = await pool.query(`SELECT count(*)::int AS n FROM admin_areas WHERE name LIKE $1`, [`${T}%`]);
    expect(p.rows[0].n).toBe(3);
    expect(a.rows[0].n).toBe(2);
  });

  it('fills kommun and lan from the boundaries unless the file gives them', async () => {
    const { rows } = await pool.query(
      `SELECT name, kommun, lan, population FROM places WHERE name LIKE $1 ORDER BY name`,
      [`${T}%`],
    );
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by[`${T} Town`]).toMatchObject({ kommun: `${T} Kommun`, lan: `${T} Lan`, population: 1234 });
    expect(by[`${T} Village`]).toMatchObject({ kommun: 'Given', lan: 'GivenLan' });
  });

  it('refuses a file that is not a FeatureCollection', async () => {
    const bad = join(dir, 'bad.geojson');
    writeFileSync(bad, '{"type":"Feature"}');
    await expect(importPlaces(pool, bad, areasFile)).rejects.toThrow(/FeatureCollection/);
  });
});

describe('parsePopulation', () => {
  it('keeps the digits of messy OSM values', () => {
    expect(parsePopulation('12 345')).toBe(12345);
    expect(parsePopulation('12,345')).toBe(12345);
    expect(parsePopulation('ca 500')).toBe(500);
    expect(parsePopulation('1 200 (2010)')).toBe(1200);
    expect(parsePopulation('12345')).toBe(12345);
    expect(parsePopulation('')).toBeNull();
    expect(parsePopulation(undefined)).toBeNull();
  });
});

describe('point in area', () => {
  const ring = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const index = buildIndex([
    {
      id: 'x',
      name: 'Multi',
      kind: 'kommun',
      geojson: {
        type: 'MultiPolygon',
        coordinates: [
          [ring(0, 0, 10, 10), ring(4, 4, 6, 6)], // with a hole
          [ring(20, 20, 30, 30)],
        ],
      },
    },
  ]);
  it('finds points in either part of a MultiPolygon', () => {
    expect(findArea(index, 'kommun', 1, 1)).toBe('Multi');
    expect(findArea(index, 'kommun', 25, 25)).toBe('Multi');
  });
  it('returns null inside a hole and outside everything', () => {
    expect(findArea(index, 'kommun', 5, 5)).toBeNull();
    expect(findArea(index, 'kommun', 15, 15)).toBeNull();
  });
});

describe('migration 0008 dedupe', () => {
  it('removes duplicate rows instead of failing', async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    try {
      await applyMigrations(pool);
      await pool.query('DROP INDEX IF EXISTS places_key_uniq');
      await pool.query('DROP INDEX IF EXISTS admin_areas_key_uniq');
      await pool.query(
        `INSERT INTO places (id, name, kind, lat, lon) VALUES ('c3d-1','C3dup','town',1,2),('c3d-2','C3dup','town',1,2)`,
      );
      await pool.query(
        `INSERT INTO admin_areas (id, name, kind, geojson) VALUES ('c3d-a1','C3dup','kommun','{}'),('c3d-a2','C3dup','kommun','{}')`,
      );
      await applyMigrations(pool); // re-runs 0008
      const p = await pool.query(`SELECT count(*)::int AS n FROM places WHERE name = 'C3dup'`);
      const a = await pool.query(`SELECT count(*)::int AS n FROM admin_areas WHERE name = 'C3dup'`);
      expect(p.rows[0].n).toBe(1);
      expect(a.rows[0].n).toBe(1);
    } finally {
      await pool.query(`DELETE FROM places WHERE name = 'C3dup'`);
      await pool.query(`DELETE FROM admin_areas WHERE name = 'C3dup'`);
      await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS places_key_uniq ON places (name, kind, lat, lon)');
      await pool.query('CREATE UNIQUE INDEX IF NOT EXISTS admin_areas_key_uniq ON admin_areas (name, kind)');
      await pool.end();
    }
  });
});
