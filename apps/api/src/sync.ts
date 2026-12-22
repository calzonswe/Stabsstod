// Sync endpoints — plan.md §5.3
//
// POST /api/sync/push   — client pushes records (idempotent on id)
// GET  /api/sync/pull   — client pulls records since a serverSeq cursor
// GET  /api/events      — SSE stream of new records per incident
//
// Permission checks use can() from @stabs/shared. A tiny in-process pub/sub
// notifies SSE listeners when new records land for an incident (single api
// instance in v1).

import type { FastifyInstance } from 'fastify';
import type { ServerResponse } from 'node:http';
import { Pool } from 'pg';
import { z } from 'zod';
import {
  can,
  canPushRecord,
  existingVersionOf,
  recordLikeFromEnvelope,
  type ExistingVersion,
  type Actor,
  type Action,
  RecordEnvelopeSchema,
  isValidRecordPayload,
  isEntityIdAllowed,
  MAX_PUSH_BYTES,
} from '@stabsstod/shared';
import { sessionId as sessionIdFromAuth } from './auth.js';

// ---------------------------------------------------------------------------
// In-process pub/sub for SSE
// ---------------------------------------------------------------------------

type SSEClient = {
  res: ServerResponse;
  incidentId: string;
  userId: string;
};

const clientsByIncident = new Map<string, Set<SSEClient>>();

function sseSubscribe(incidentId: string, userId: string, res: ServerResponse): SSEClient {
  let clients = clientsByIncident.get(incidentId);
  if (!clients) {
    clients = new Set();
    clientsByIncident.set(incidentId, clients);
  }
  const client: SSEClient = { res, incidentId, userId };
  clients.add(client);
  return client;
}

function sseUnsubscribe(client: SSEClient) {
  const clients = clientsByIncident.get(client.incidentId);
  if (clients) {
    clients.delete(client);
    if (clients.size === 0) {
      clientsByIncident.delete(client.incidentId);
    }
  }
}

function ssePublish(incidentId: string, data: unknown) {
  // plan.md §5.3: named "records" event — clients subscribe to 'records',
  // not the default "message" event.
  ssePublishEvent(incidentId, 'records', data);
}

/**
 * Send a named SSE event to every client of the incident. Also used for
 * 'incident-status' (D5 fix round 1: clients learn a close at once).
 */
export function ssePublishEvent(incidentId: string, event: string, data: unknown): void {
  const clients = clientsByIncident.get(incidentId);
  if (!clients) return;
  const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const client of clients) {
    try {
      client.res.write(payload);
    } catch {
      // Client gone; will be cleaned up on close/error.
    }
  }
}

function sseHeartbeat(res: ServerResponse) {
  const interval = setInterval(() => {
    try {
      res.write(': heartbeat\n\n');
    } catch {
      clearInterval(interval);
    }
  }, 20_000);
  return interval;
}

// ---------------------------------------------------------------------------
// Session / actor helpers
// ---------------------------------------------------------------------------

async function getSessionUser(
  cookies: Record<string, string | undefined>,
  pool: Pool,
): Promise<{ user_id: string; role: string } | null> {
  const token = cookies?.session;
  if (!token) return null;

  const sid = sessionIdFromAuth(token);
  const { rows } = await pool.query(
    `SELECT u.id AS user_id, u.role
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.id = $1 AND s.expires_at > now() AND u.disabled = false`,
    [sid],
  );
  return rows[0] ?? null;
}

async function getIncidentActor(
  pool: Pool,
  userId: string,
  incidentId: string,
): Promise<Actor | null> {
  const { rows } = await pool.query(
    `SELECT im.role,
            COALESCE(
              array_agg(DISTINCT fm.function_id) FILTER (WHERE fm.function_id IS NOT NULL),
              '{}'
            ) AS function_ids
     FROM incident_members im
     LEFT JOIN function_members fm
       ON fm.user_id = im.user_id
      AND fm.function_id = ANY(
        SELECT id FROM staff_functions WHERE incident_id = im.incident_id
      )
     WHERE im.incident_id = $1 AND im.user_id = $2
     GROUP BY im.role`,
    [incidentId, userId],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    userId,
    incidentId,
    role: row.role as Actor['role'],
    functionIds: (row.function_ids as string[] | null) ?? [],
  };
}

// recordLikeFromEnvelope and canPushRecord come from @stabsstod/shared: the
// client uses the same helpers to offer only writes this server accepts (B9).

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const pushBodySchema = z.object({
  incidentId: z.string().min(1),
  records: z.array(RecordEnvelopeSchema).max(100),
});


type PushResult =
  | { status: 'accepted'; serverSeq: number }
  | { status: 'duplicate' }
  | { status: 'rejected'; reason: string };

// ---------------------------------------------------------------------------
// Route registration
// ---------------------------------------------------------------------------

/**
 * End every open SSE stream. Call this before app.close(): Fastify's own
 * close handler waits for all connections to finish, and SSE streams never
 * finish on their own.
 */
export function closeAllSseStreams(): void {
  for (const clients of clientsByIncident.values()) {
    for (const client of [...clients]) client.res.end();
  }
}

/**
 * End every open SSE stream of one user (final review I1/M11): called when an
 * admin disables the user or resets their password, so a revoked session
 * stops receiving live updates at once instead of at its next reconnect.
 */
export function closeSseStreamsForUser(userId: string): void {
  for (const clients of clientsByIncident.values()) {
    for (const client of [...clients]) {
      if (client.userId === userId) client.res.end();
    }
  }
}

export function registerSync(app: FastifyInstance, pool: Pool) {
  // ---------------------------------------------------------------------------
  // POST /api/sync/push
  // ---------------------------------------------------------------------------

  app.post('/api/sync/push', { bodyLimit: MAX_PUSH_BYTES }, async (req, reply) => {
    const cookies = req.cookies ?? {};
    const sessionUser = await getSessionUser(cookies, pool);
    if (!sessionUser) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const parsed = pushBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'invalid input',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const { incidentId, records } = parsed.data;

    // Verify membership and resolve incident-scoped actor.
    const actor = await getIncidentActor(pool, sessionUser.user_id, incidentId);
    if (!actor) {
      return reply.status(403).send({
        error: 'forbidden: not a member of this incident',
      });
    }

    // Incident status (M36): a closed incident is read-only except for
    // evaluation records.
    const statusResult = await pool.query('SELECT status FROM incidents WHERE id = $1', [
      incidentId,
    ]);
    const incidentStatus: string | undefined = statusResult.rows[0]?.status;

    const results: PushResult[] = [];
    let maxSeq: number | null = null;

    for (const record of records) {
      // Idempotent on id.
      const existing = await pool.query('SELECT server_seq FROM records WHERE id = $1', [
        record.id,
      ]);
      if ((existing.rowCount ?? 0) > 0) {
        results.push({ status: 'duplicate' });
        continue;
      }

      // IncidentId must match.
      if (record.incidentId !== incidentId) {
        results.push({
          status: 'rejected',
          reason: `record ${record.id}: incidentId mismatch`,
        });
        continue;
      }

      // Authorship: the record must be written as the signed-in user.
      if (record.authorId !== sessionUser.user_id) {
        results.push({
          status: 'rejected',
          reason: `record ${record.id}: authorId must be the signed-in user`,
        });
        continue;
      }

      // Reserved ids (B11.1): the fixed one-per-incident entity ids belong to
      // their own type and incident, so nobody can squat on them.
      if (!isEntityIdAllowed(record.entityId, record.entityType, incidentId)) {
        results.push({ status: 'rejected', reason: 'reserved entity id' });
        continue;
      }

      // Type check, permission lookups and insert run in one transaction
      // under a per-incident advisory lock, held until commit. Two reasons:
      //   - server_seq must become visible in order. It is assigned at
      //     insert; if a later number committed first, a client pulling in
      //     between would move its cursor past the earlier one and never
      //     receive it.
      //   - two first writes to the same entity cannot both pass the type
      //     check.
      // The lock is held for one record; only writers in the same incident
      // wait, and pulls never do.
      const client = await pool.connect();
      let result: PushResult;
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [incidentId]);
        result = await (async (): Promise<PushResult> => {
          // Idempotency re-check under the lock: a concurrent retry of the same
          // record id must answer 'duplicate', not hit the primary key.
          const dup = await client.query('SELECT 1 FROM records WHERE id = $1', [record.id]);
          if ((dup.rowCount ?? 0) > 0) return { status: 'duplicate' };
          // An entity's type never changes (B11 fix round 5): reject any put or
          // retract whose entityType differs from the type already stored for
          // this entityId — before any permission check, so a type with its own
          // gate (decision, mission, …) can never be used to version, take over
          // or lock another function's entity.
          const typeRow = await client.query(
            `SELECT entity_type FROM records
            WHERE incident_id = $1 AND entity_id = $2
            ORDER BY server_seq ASC LIMIT 1`,
            [incidentId, record.entityId],
          );
          if (typeRow.rows.length > 0 && typeRow.rows[0].entity_type !== record.entityType) {
            return { status: 'rejected', reason: 'entityType cannot change' };
          }

          // Retract: only the original author or chief/deputy may retract.
          let originalAuthor: string | null = null;
          if (record.kind === 'retract') {
            const orig = await client.query(
              `SELECT author_id, entity_type FROM records
              WHERE incident_id = $1 AND entity_id = $2 AND kind = 'put'
              ORDER BY server_seq ASC LIMIT 1`,
              [incidentId, record.entityId],
            );
            if (orig.rows.length === 0) {
              return { status: 'rejected', reason: 'retract of unknown entity' };
            }
            if (orig.rows[0].entity_type !== record.entityType) {
              return {
                status: 'rejected',
                reason: 'retract entityType does not match the original',
              };
            }
            originalAuthor = orig.rows[0].author_id as string;
            const rlForRetract = { ...recordLikeFromEnvelope(record), authorId: originalAuthor };
            if (!can(actor, 'retract' as Action, rlForRetract, { incidentStatus })) {
              return {
                status: 'rejected',
                reason: 'forbidden: only the author or chief/deputy may retract',
              };
            }
          }

          // Permission depends on the entity's CURRENT server-side version
          // (owner function; for tasks also the current assignee), never on the
          // incoming record alone (B11 fix rounds 3–4). Looked up for every
          // record, puts and retracts alike. Latest put by server_seq; earlier
          // records of the same batch are already inserted, so they count.
          let existingVersion: ExistingVersion | null = null;
          {
            const prev = await client.query(
              `SELECT function_id, payload FROM records
              WHERE incident_id = $1 AND entity_id = $2 AND entity_type = $3 AND kind = 'put'
              ORDER BY server_seq DESC LIMIT 1`,
              [incidentId, record.entityId, record.entityType],
            );
            if (prev.rows.length > 0) {
              existingVersion = existingVersionOf({
                functionId: (prev.rows[0].function_id as string | null) ?? null,
                payload: prev.rows[0].payload,
              });
            }
          }

          // Permission check via can(). A closed incident is read-only except
          // for evaluation records (M36).
          // Same decision the client makes (shared canPushRecord).
          if (
            !canPushRecord(actor, record, originalAuthor, {
              incidentStatus,
              existing: existingVersion,
            })
          ) {
            return {
              status: 'rejected',
              reason: `forbidden: cannot write ${record.entityType}`,
            };
          }

          // Payload validation via entity registry.
          // A retract carries only { reason }, not the entity's own payload.
          if (!isValidRecordPayload(record)) {
            return {
              status: 'rejected',
              reason: `invalid payload for ${record.entityType}`,
            };
          }

          // Insert.
          const { rows } = await client.query(
            `INSERT INTO records (
              id, entity_id, entity_type, incident_id, parent_ids, function_id,
              author_id, device_id, hlc, created_at_client, kind, schema_version, payload
            ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
            RETURNING server_seq`,
            [
              record.id,
              record.entityId,
              record.entityType,
              record.incidentId,
              record.parentIds,
              record.functionId,
              record.authorId,
              record.deviceId,
              record.hlc,
              record.createdAtClient,
              record.kind,
              record.schemaVersion,
              JSON.stringify(record.payload),
            ],
          );
          return { status: 'accepted', serverSeq: Number(rows[0].server_seq) };
        })();
        await client.query(result.status === 'accepted' ? 'COMMIT' : 'ROLLBACK');
      } catch (err) {
        broken = err instanceof Error ? err : new Error(String(err));
        await client.query('ROLLBACK').catch(() => undefined);
        throw err;
      } finally {
        client.release(broken);
      }
      results.push(result);
      if (result.status === 'accepted' && (!maxSeq || result.serverSeq > maxSeq)) {
        maxSeq = result.serverSeq;
      }
    }

    // Notify SSE listeners of new records for this incident.
    if (maxSeq !== null) {
      ssePublish(incidentId, { type: 'records', incidentId, maxSeq });
    }

    return reply.status(200).send({ results });
  });

  // ---------------------------------------------------------------------------
  // GET /api/sync/pull
  // ---------------------------------------------------------------------------

  app.get('/api/sync/pull', async (req, reply) => {
    const cookies = req.cookies ?? {};
    const sessionUser = await getSessionUser(cookies, pool);
    if (!sessionUser) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const q = req.query as { incidentId?: string; since?: string; limit?: string };
    const incidentId = q.incidentId;
    // since: a server_seq cursor (whole number ≥ 0); limit: 1..500 (larger
    // values are clamped). Anything else is a client error, not a 500 from
    // Postgres (final review M1).
    const wholeNumber = (v: string | undefined, dflt: number): number | null => {
      if (v === undefined) return dflt;
      if (!/^\d+$/.test(v)) return null;
      const n = Number(v);
      return Number.isSafeInteger(n) ? n : null;
    };
    const since = wholeNumber(q.since, 0);
    const rawLimit = wholeNumber(q.limit, 500);

    if (!incidentId) {
      return reply.status(400).send({ error: 'incidentId required' });
    }
    if (since === null || rawLimit === null || rawLimit < 1) {
      return reply.status(400).send({ error: 'since and limit must be whole numbers (limit at least 1)' });
    }
    const limit = Math.min(rawLimit, 500);

    const actor = await getIncidentActor(pool, sessionUser.user_id, incidentId);
    if (!actor) {
      return reply.status(403).send({
        error: 'forbidden: not a member of this incident',
      });
    }

    const { rows } = await pool.query(
      `SELECT id, entity_id, entity_type, incident_id, parent_ids, function_id,
                author_id, device_id, hlc, created_at_client, kind, schema_version,
                payload, server_seq, received_at
         FROM records
         WHERE incident_id = $1 AND server_seq > $2
         ORDER BY server_seq
         LIMIT $3`,
      [incidentId, since, limit],
    );

    const records = rows.map((r) => ({
      id: r.id,
      entityId: r.entity_id,
      entityType: r.entity_type,
      incidentId: r.incident_id,
      parentIds: r.parent_ids,
      functionId: r.function_id,
      authorId: r.author_id,
      deviceId: r.device_id,
      hlc: r.hlc,
      createdAtClient: r.created_at_client,
      kind: r.kind,
      schemaVersion: r.schema_version,
      payload: r.payload,
      serverSeq: Number(r.server_seq),
      receivedAt: r.received_at,
    }));

    const hasMore = records.length === limit;
    const nextSince = records.length > 0 ? records[records.length - 1].serverSeq : since;

    return reply.send({ records, nextSince, hasMore });
  });

  // ---------------------------------------------------------------------------
  // GET /api/events  (SSE)
  // ---------------------------------------------------------------------------

  app.get('/api/events', async (req, reply) => {
    const cookies = req.cookies ?? {};
    const sessionUser = await getSessionUser(cookies, pool);
    if (!sessionUser) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const q = req.query as { incidentId?: string };
    const incidentId = q.incidentId;
    if (!incidentId) {
      return reply.status(400).send({ error: 'incidentId required' });
    }

    const actor = await getIncidentActor(pool, sessionUser.user_id, incidentId);
    if (!actor) {
      return reply.status(403).send({
        error: 'forbidden: not a member of this incident',
      });
    }

    reply.raw.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });

    reply.raw.write(': connected\n\n');

    const client = sseSubscribe(incidentId, sessionUser.user_id, reply.raw);
    const interval = sseHeartbeat(reply.raw);

    reply.raw.on('close', () => {
      clearInterval(interval);
      sseUnsubscribe(client);
    });
    reply.raw.on('error', () => {
      clearInterval(interval);
      sseUnsubscribe(client);
    });

    reply.raw.flushHeaders();
  });
}

export type { PushResult };
