// Geo search — plan.md §5 / M31.
//
// GET /api/geo/search?q=  — pg_trgm trigram search over places and admin_areas.
// GET /api/geo/area/:id   — return a single admin area with its GeoJSON.
//
// Read-only: any authenticated session may search. No PostGIS — geometry is
// plain GeoJSON / text.

import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { z } from 'zod';
import { sessionId } from './auth.js';

const SEARCH_LIMIT = 20;

async function getSessionUser(
  cookies: Record<string, string | undefined>,
  pool: Pool,
): Promise<{ id: string; username: string; role: string } | null> {
  const token = cookies?.session;
  if (!token) return null;
  const sid = sessionId(token);
  const { rows } = await pool.query(
    `SELECT u.id, u.username, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now() AND u.disabled = false`,
    [sid],
  );
  return rows[0] ?? null;
}

type GeoResult = {
  id: string;
  type: 'place' | 'area';
  name: string;
  kind: string;
  lat?: number | null;
  lon?: number | null;
  kommun?: string | null;
  lan?: string | null;
  bbox?: string | null;
  geojson?: unknown | null;
};

export function registerGeo(app: FastifyInstance, pool: Pool) {
  // ---------------------------------------------------------------------------
  // GET /api/geo/search?q=
  // ---------------------------------------------------------------------------

  app.get('/api/geo/search', async (req, reply) => {
    const user = await getSessionUser(req.cookies ?? {}, pool);
    if (!user) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const parsed = z
      .object({ q: z.string().min(1).max(100) })
      .safeParse(req.query);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'invalid input', details: parsed.error.flatten().fieldErrors });
    }

    const q = parsed.data.q;
    // "starts with q" pattern, with LIKE wildcards in the user's text escaped.
    const prefix = q.replace(/[\\%_]/g, (c) => `\\${c}`) + '%';

    // Search places by name similarity.
    const placeRows = await pool.query<{
      id: string;
      name: string;
      kind: string;
      lat: number;
      lon: number;
      kommun: string | null;
      lan: string | null;
      bbox: string | null;
      sim: string;
      rank: number;
      population: number | null;
    }>(
      `SELECT id, name, kind, lat, lon, kommun, lan, bbox, population,
              similarity(name, $1) AS sim,
              CASE WHEN lower(name) = lower($1) OR lower(regexp_replace(name, '( kommun|s län| län)$', '')) = lower($1) THEN 0
                   WHEN name ILIKE $3 THEN 1 ELSE 2 END AS rank
       FROM places
       WHERE name % $1 OR name ILIKE $3
       ORDER BY rank, sim DESC, population DESC NULLS LAST, name
       LIMIT $2`,
      [q, SEARCH_LIMIT, prefix],
    );

    // Search admin areas by name similarity.
    const areaRows = await pool.query<{
      id: string;
      name: string;
      kind: string;
      geojson: unknown;
      sim: string;
      rank: number;
    }>(
      `SELECT id, name, kind, geojson,
              similarity(name, $1) AS sim,
              CASE WHEN lower(name) = lower($1) OR lower(regexp_replace(name, '( kommun|s län| län)$', '')) = lower($1) THEN 0
                   WHEN name ILIKE $3 THEN 1 ELSE 2 END AS rank
       FROM admin_areas
       WHERE name % $1 OR name ILIKE $3
       ORDER BY rank, sim DESC, name
       LIMIT $2`,
      [q, SEARCH_LIMIT, prefix],
    );

    type Ranked = GeoResult & { _rank: number; _sim: number; _pop: number };
    const results: Ranked[] = [
      ...placeRows.rows.map((r) => ({
        _rank: r.rank,
        _sim: Number(r.sim),
        _pop: r.population ?? 0,
        id: r.id,
        type: 'place' as const,
        name: r.name,
        kind: r.kind,
        lat: r.lat,
        lon: r.lon,
        kommun: r.kommun,
        lan: r.lan,
        bbox: r.bbox,
      })),
      ...areaRows.rows.map((r) => ({
        _rank: r.rank,
        _sim: Number(r.sim),
        _pop: 0,
        id: r.id,
        type: 'area' as const,
        name: r.name,
        kind: r.kind,
        geojson: r.geojson,
      })),
    ];

    // Combined order: exact match, then prefix match, then trigram similarity
    // (desc), then population (desc, when known), then name.
    results.sort(
      (a, b) =>
        a._rank - b._rank ||
        b._sim - a._sim ||
        b._pop - a._pop ||
        a.name.localeCompare(b.name, 'sv'),
    );

    return reply.send({
      results: results.slice(0, SEARCH_LIMIT).map((r) => {
        const out: Partial<Ranked> = { ...r };
        delete out._rank;
        delete out._sim;
        delete out._pop;
        return out;
      }),
      query: q,
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/geo/area/:id
  // ---------------------------------------------------------------------------

  app.get('/api/geo/area/:id', async (req, reply) => {
    const user = await getSessionUser(req.cookies ?? {}, pool);
    if (!user) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const parsed = z.object({ id: z.string().min(1) }).safeParse(req.params);
    if (!parsed.success) {
      return reply.status(400).send({ error: 'invalid input', details: parsed.error.flatten().fieldErrors });
    }

    const { rows } = await pool.query<{
      id: string;
      name: string;
      kind: string;
      geojson: unknown;
    }>(
      `SELECT id, name, kind, geojson
       FROM admin_areas
       WHERE id = $1`,
      [parsed.data.id],
    );

    if (rows.length === 0) {
      return reply.status(404).send({ error: 'not found' });
    }

    return reply.send({ ...rows[0] });
  });
}
