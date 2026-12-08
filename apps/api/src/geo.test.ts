// Geo search API tests — plan.md §5 / M31.
//
// Search tests with a small fixture (pg_trgm on places + admin_areas).

import { Pool } from 'pg';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, loginAs } from './testing/testDb.js';

describe('GET /api/geo/search', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let token: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);

    const hashStr = await hash('geo123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'user', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false`,
      ['user-m31-geo-1', 'm31geo', hashStr],
    );

    // Fixture places (idempotent: data may persist across test runs).
    await pool.query(
      `INSERT INTO places (id, name, kind, lat, lon, kommun, lan, bbox) VALUES
       ('p-stockholm', 'Stockholm', 'place', 59.3293, 18.0686, 'Stockholm', 'Stockholms län', '17.9,59.2,18.2,59.4'),
       ('p-goteborg', 'Göteborg', 'place', 57.7089, 11.9746, 'Göteborg', 'Vastra Gotalands lan', '11.8,57.6,12.1,57.8'),
       ('p-uppsala', 'Uppsala', 'place', 59.8586, 17.6389, 'Uppsala', 'Uppsala lan', '17.5,59.7,17.8,60.0'),
       ('p-malmo', 'Malmö', 'place', 55.6050, 13.0038, 'Malmö', 'Skane lan', '12.9,55.5,13.1,55.7'),
       ('street-drottninggatan', 'Drottninggatan', 'street', 59.3345, 18.0600, 'Stockholm', 'Stockholms län', NULL)
       ON CONFLICT (id) DO NOTHING`,
    );

    // Fixture admin areas (idempotent).
    await pool.query(
      `INSERT INTO admin_areas (id, name, kind, geojson) VALUES
       ('a-stockholms-lan', 'Stockholms län', 'county',
        '{"type":"Polygon","coordinates":[[[17.5,59.2],[18.5,59.2],[18.5,60.0],[17.5,60.0],[17.5,59.2]]]}'),
       ('a-stockholms-kommun', 'Stockholms kommun', 'municipality',
        '{"type":"Polygon","coordinates":[[[17.9,59.2],[18.2,59.2],[18.2,59.4],[17.9,59.4],[17.9,59.2]]]}'),
       ('a-vastra-gotalands-lan', 'Västra Götalands län', 'county',
        '{"type":"Polygon","coordinates":[[[11.5,57.0],[12.5,57.0],[12.5,58.0],[11.5,58.0],[11.5,57.0]]]}')
       ON CONFLICT (id) DO NOTHING`,
    );

    await pool.end();

    app = await appWithDb();
    token = await loginAs(app, 'm31geo', 'geo123');
  });

  afterAll(async () => {
    await app.close();
  });

  it('requires authentication', async () => {
    const appNoAuth = await appWithDb();
    try {
      const res = await appNoAuth.inject({ method: 'GET', url: '/api/geo/search?q=Stockholm' });
      expect(res.statusCode).toBe(401);
    } finally {
      await appNoAuth.close();
    }
  });

  it('searches places by name', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=Stockholm',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      results: Array<{
        id: string;
        type: string;
        name: string;
        lat?: number | null;
        lon?: number | null;
        kommun?: string | null;
        lan?: string | null;
      }>;
    };
    const stockholm = body.results.find((r) => r.id === 'p-stockholm');
    expect(stockholm).toBeDefined();
    expect(stockholm!.type).toBe('place');
    expect(stockholm!.name).toBe('Stockholm');
    expect(stockholm!.lat).toBeCloseTo(59.3293, 3);
    expect(stockholm!.lon).toBeCloseTo(18.0686, 3);
    expect(stockholm!.kommun).toBe('Stockholm');
    expect(stockholm!.lan).toBe('Stockholms län');
  });

  it('searches admin areas by name', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=Stockholms län',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      results: Array<{ id: string; type: string; name: string; geojson?: unknown }>;
    };
    const lan = body.results.find((r) => r.id === 'a-stockholms-lan');
    expect(lan).toBeDefined();
    expect(lan!.type).toBe('area');
    expect(lan!.name).toBe('Stockholms län');
    expect(lan!.geojson).toBeDefined();
  });

  it('returns empty results for no match', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=Zzxqnonexistent',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { results: unknown[] };
    expect(body.results).toEqual([]);
  });

  it('rejects empty query', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('GET /api/geo/area/:id', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let token: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);

    const hashStr = await hash('geo123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'user', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false`,
      ['user-m31-geo-2', 'm31geo2', hashStr],
    );
    await pool.end();

    app = await appWithDb();
    token = await loginAs(app, 'm31geo2', 'geo123');
  });

  afterAll(async () => {
    await app.close();
  });

  it('returns an admin area with geojson', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/area/a-stockholms-kommun',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { id: string; name: string; kind: string; geojson: unknown };
    expect(body.id).toBe('a-stockholms-kommun');
    expect(body.name).toBe('Stockholms kommun');
    expect(body.kind).toBe('municipality');
    expect(body.geojson).toBeDefined();
    expect((body.geojson as { type: string }).type).toBe('Polygon');
  });

  it('returns 404 for unknown area id', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/area/does-not-exist',
      headers: { cookie: `session=${token}` },
    });
    expect(res.statusCode).toBe(404);
  });

  it('requires authentication', async () => {
    const appNoAuth = await appWithDb();
    try {
      const res = await appNoAuth.inject({
        method: 'GET',
        url: '/api/geo/area/a-stockholms-kommun',
      });
      expect(res.statusCode).toBe(401);
    } finally {
      await appNoAuth.close();
    }
  });
});

describe('search ordering', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let token: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    const hashStr = await hash('geo123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'user', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false`,
      ['user-c3-geo-3', 'c3geo3', hashStr],
    );
    await pool.query(
      `INSERT INTO places (id, name, kind, lat, lon, population) VALUES
       ('c3-vagen', 'Norrtäljevägen', 'street', 59.75, 18.70, NULL),
       ('c3-town', 'Norrtälje', 'town', 59.757, 18.704, 20000)
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.query(
      `INSERT INTO admin_areas (id, name, kind, geojson) VALUES
       ('c3-kommun', 'Norrtälje', 'kommun',
        '{"type":"Polygon","coordinates":[[[18.5,59.6],[19.0,59.6],[19.0,60.0],[18.5,60.0],[18.5,59.6]]]}')
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.end();
    app = await appWithDb();
    token = await loginAs(app, 'c3geo3', 'geo123');
  });

  afterAll(async () => {
    await app.close();
  });

  it('puts the exact match before the longer name that merely starts with it', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=' + encodeURIComponent('Norrtälje'),
      headers: { cookie: `session=${token}` },
    });
    const names = (res.json() as { results: Array<{ name: string; type: string }> }).results.map(
      (r) => `${r.type}:${r.name}`,
    );
    expect(names).toContain('place:Norrtälje');
    expect(names).toContain('area:Norrtälje');
    expect(names).toContain('place:Norrtäljevägen');
    expect(names.indexOf('place:Norrtälje')).toBeLessThan(names.indexOf('place:Norrtäljevägen'));
    expect(names.indexOf('area:Norrtälje')).toBeLessThan(names.indexOf('place:Norrtäljevägen'));
  });

  it('finds a place from a typed prefix too short for trigram matching', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=Norrt',
      headers: { cookie: `session=${token}` },
    });
    const names = (res.json() as { results: Array<{ name: string }> }).results.map((r) => r.name);
    expect(names).toContain('Norrtälje');
  });

  it('treats % and _ in the query as plain characters', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=' + encodeURIComponent('N%'),
      headers: { cookie: `session=${token}` },
    });
    const names = (res.json() as { results: Array<{ name: string }> }).results.map((r) => r.name);
    expect(names).not.toContain('Norrtälje');
  });

  it('ranks "Norrtälje kommun" as an exact match for "Norrtälje"', async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await pool.query(
      `INSERT INTO admin_areas (id, name, kind, geojson) VALUES
       ('c3-kommun2', 'Norrtälje kommun', 'kommun', '{"type":"Polygon","coordinates":[[[1,1],[2,1],[2,2],[1,1]]]}')
       ON CONFLICT (id) DO NOTHING`,
    );
    await pool.end();
    const res = await app.inject({
      method: 'GET',
      url: '/api/geo/search?q=' + encodeURIComponent('Norrtälje'),
      headers: { cookie: `session=${token}` },
    });
    const names = (res.json() as { results: Array<{ name: string }> }).results.map((r) => r.name);
    expect(names.indexOf('Norrtälje kommun')).toBeLessThan(names.indexOf('Norrtäljevägen'));
  });
});
