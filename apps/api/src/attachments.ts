// Attachment endpoints — plan.md §5.6 / M28, security fixes B12.
//
// POST /api/attachments?incidentId=<id>&hash=<sha256 hex>
//      Body: the raw file bytes (Content-Type: application/octet-stream).
//      The bytes are streamed to a temp file inside ATTACHMENTS_DIR while the
//      sha256 is computed; only if the hash matches is the temp file renamed
//      (atomically) to ATTACHMENTS_DIR/<hash>. Max MAX_UPLOAD_MB (default 25).
//      Who may upload: a member of the incident who could push an attachment
//      record there (shared canPushRecord: own function, or chief/deputy;
//      never observers; not into a closed incident).
// GET  /api/attachments/:hash
//      Download; requires session + membership of an incident that has an
//      attachment record with this hash. Not-a-member and not-found give the
//      same 404, so the endpoint reveals nothing about which files exist.
//
// Every path is built from a hash that matched /^[0-9a-f]{64}$/ and is then
// checked to stay inside ATTACHMENTS_DIR (defence in depth).
//
// Fix round 1: the size limit is the admin setting `maxUploadMB`, capped by
// MAX_UPLOAD_MB (env, the hard ceiling); a stalled upload times out (408);
// the temp file is fsync'ed before the rename; leftover temp files are swept
// at startup; active content types are never served as such and downloads
// carry `Content-Security-Policy: sandbox`.

import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { createHash, randomBytes } from 'node:crypto';
import { promises as fsPromises, createReadStream, createWriteStream } from 'node:fs';
import { resolve, sep } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { canPushRecord, type Actor } from '@stabsstod/shared';
import { sessionId as sessionIdFromAuth } from './auth.js';
import { defaultAttachmentsDir } from './attachmentsDir.js';

export const ATTACHMENT_HASH_RE = /^[0-9a-f]{64}$/;

// EntityType is only exported as a type from @stabsstod/shared; use string
// literals for entity_type comparisons in SQL.
const ENTITY_TYPE_ATTACHMENT = 'attachment';

// A mime type we are willing to echo back as Content-Type. Anything else
// (parameters, CR/LF, garbage) becomes application/octet-stream.
const SAFE_MIME_RE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/i;

// Content types a browser would run or render as a document. Served as
// application/octet-stream so a member can never host same-origin script,
// HTML or SVG through an attachment.
const ACTIVE_MIME_RE =
  /^(text\/html|application\/xhtml\+xml|image\/svg\+xml|text\/xml|application\/xml|text\/css|[a-z]+\/[a-z0-9.+-]*(javascript|ecmascript|xml)[a-z0-9.+-]*)$/i;

// Downloads may not run anything even if opened in the browser.
const DOWNLOAD_CSP = "sandbox; default-src 'none'";

const DEFAULT_IDLE_TIMEOUT_MS = 120_000;

export interface AttachmentOptions {
  /** Directory holding ATTACHMENTS_DIR/<sha256>. Default: defaultAttachmentsDir(). */
  attachmentsDir?: string;
  /** Hard ceiling in MiB (env MAX_UPLOAD_MB); the admin setting may only lower it. */
  maxUploadMb: number;
  /** An upload that sends nothing for this long is aborted (408). Default 120 s. */
  idleTimeoutMs?: number;
}

class UploadTooLargeError extends Error {}
class UploadStalledError extends Error {}
class UploadAbortedError extends Error {}

/**
 * The upload limit in MiB that applies right now: the admin setting
 * `maxUploadMB` (settings table), but never above the MAX_UPLOAD_MB ceiling.
 */
export async function effectiveUploadLimitMb(pool: Pool, ceilingMb: number): Promise<number> {
  const { rows } = await pool.query("SELECT value FROM settings WHERE key = 'maxUploadMB'");
  const configured = Number(rows[0]?.value);
  if (!Number.isFinite(configured) || configured <= 0) return ceilingMb;
  return Math.min(configured, ceilingMb);
}

/** Remove temp files left by a crash or power loss (one API process per dir). */
async function sweepTempFiles(dir: string): Promise<void> {
  let names: string[];
  try {
    names = await fsPromises.readdir(dir);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw err;
  }
  for (const name of names) {
    if (!name.startsWith('.upload-')) continue;
    await fsPromises.rm(pathInside(dir, name), { force: true });
    console.warn(`[attachments] removed leftover temp file ${name}`);
  }
}

/** fsync a file so its bytes are on disk before it is renamed into place. */
async function syncFile(file: string): Promise<void> {
  const fh = await fsPromises.open(file, 'r');
  try {
    await fh.sync();
  } finally {
    await fh.close();
  }
}

async function syncDir(dir: string): Promise<void> {
  try {
    const dh = await fsPromises.open(dir, 'r');
    try {
      await dh.sync();
    } finally {
      await dh.close();
    }
  } catch (err) {
    // Not every filesystem allows fsync on a directory; the file itself is synced.
    console.warn('[attachments] could not fsync attachments dir:', err);
  }
}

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

/**
 * Upload rule: the user could push an attachment `put` into this incident —
 * for one of their own functions, or with no function (chief/deputy). Same
 * shared decision the sync push and the web client use, so observers,
 * function-less staff and closed incidents are all refused.
 */
function mayUploadAttachment(actor: Actor, incidentStatus: string | undefined): boolean {
  const candidates: (string | null)[] = [null, ...actor.functionIds];
  return candidates.some((functionId) =>
    canPushRecord(
      actor,
      {
        entityType: ENTITY_TYPE_ATTACHMENT,
        incidentId: actor.incidentId,
        functionId,
        authorId: actor.userId,
        kind: 'put',
        payload: {},
      },
      null,
      { incidentStatus },
    ),
  );
}

/** Resolve <dir>/<name> and refuse anything that would leave <dir>. */
function pathInside(dir: string, name: string): string {
  const base = resolve(dir);
  const full = resolve(base, name);
  if (!full.startsWith(base + sep)) {
    throw new Error(`refusing path outside attachments dir: ${name}`);
  }
  return full;
}

/** Content-Disposition with an ASCII fallback and an RFC 5987 UTF-8 name. */
export function contentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = filename.replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'attachment';
  const ascii = clean.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  const encoded = encodeURIComponent(clean).replace(
    /['()*!]/g,
    (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase(),
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

function logError(app: FastifyInstance, err: unknown, what: string): void {
  app.log.error({ err }, what);
  // Also to stderr: the app logger is off (Fastify({ logger: false })), and
  // a failure must always leave a log line (CLAUDE.md). Details go here
  // only, never into the HTTP response.
  console.error(`[attachments] ${what}:`, err);
}

export function registerAttachments(
  app: FastifyInstance,
  pool: Pool,
  opts: AttachmentOptions,
) {
  const attachmentsDir = resolve(opts.attachmentsDir ?? defaultAttachmentsDir());
  const ceilingMb = opts.maxUploadMb;
  const idleTimeoutMs = opts.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;

  // Startup sweep (power loss / crash mid-upload leaves .upload-* files).
  app.addHook('onReady', async () => {
    try {
      await sweepTempFiles(attachmentsDir);
    } catch (err) {
      logError(app, err, 'startup sweep of temp files failed');
    }
  });

  // Encapsulated scope: the octet-stream parser only applies to these routes.
  app.register(async (scope) => {
    // Hand the request stream to the handler untouched (no buffering, no
    // string conversion). The handler checks auth before reading a byte and
    // enforces the size limit while streaming.
    scope.addContentTypeParser('application/octet-stream', (_req, payload, done) => {
      done(null, payload);
    });

    // -------------------------------------------------------------------------
    // POST /api/attachments
    // -------------------------------------------------------------------------
    scope.post('/api/attachments', async (req, reply) => {
      const sessionUser = await getSessionUser(req.cookies ?? {}, pool);
      if (!sessionUser) {
        return reply.status(401).send({ error: 'not authenticated' });
      }

      const q = req.query as { incidentId?: unknown; hash?: unknown };
      const incidentId = typeof q.incidentId === 'string' ? q.incidentId : '';
      const hash = typeof q.hash === 'string' ? q.hash : '';
      if (!incidentId) {
        return reply.status(400).send({ error: 'incidentId required' });
      }
      if (!ATTACHMENT_HASH_RE.test(hash)) {
        return reply.status(400).send({ error: 'hash must be a lowercase sha256 hex string' });
      }

      const body = req.body as Readable | undefined;
      if (!body || typeof (body as Readable).pipe !== 'function') {
        return reply
          .status(400)
          .send({ error: 'body must be the file bytes (Content-Type: application/octet-stream)' });
      }

      // Work out the answer first, clean up, and only then reply: the temp
      // file is gone before the client sees the response.
      let tmpPath: string | null = null;
      let answer: { status: number; body: unknown };
      let limitMb = ceilingMb;
      let idleTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        answer = await (async () => {
          const actor = await getIncidentActor(pool, sessionUser.user_id, incidentId);
          if (!actor) {
            return { status: 403, body: { error: 'forbidden: not a member of this incident' } };
          }
          const { rows } = await pool.query('SELECT status FROM incidents WHERE id = $1', [
            incidentId,
          ]);
          if (!mayUploadAttachment(actor, rows[0]?.status)) {
            return { status: 403, body: { error: 'forbidden: may not add attachments' } };
          }

          limitMb = await effectiveUploadLimitMb(pool, ceilingMb);
          const maxUploadBytes = limitMb * 1024 * 1024;
          const declared = Number(req.headers['content-length']);
          if (Number.isFinite(declared) && declared > maxUploadBytes) {
            throw new UploadTooLargeError();
          }

          await fsPromises.mkdir(attachmentsDir, { recursive: true });
          // Temp name starts with '.', which the hash regex never matches, so
          // a half-written file can never be served.
          const tmp = pathInside(attachmentsDir, `.upload-${randomBytes(12).toString('hex')}`);
          tmpPath = tmp;

          const hasher = createHash('sha256');
          let size = 0;
          // Idle timer: reset on every chunk; fires if the client stalls.
          const armIdle = () => {
            if (idleTimer) clearTimeout(idleTimer);
            idleTimer = setTimeout(() => meter.destroy(new UploadStalledError()), idleTimeoutMs);
          };
          const meter: Transform = new Transform({
            transform(chunk: Buffer, _enc, cb) {
              armIdle();
              size += chunk.length;
              if (size > maxUploadBytes) {
                cb(new UploadTooLargeError());
                return;
              }
              hasher.update(chunk);
              cb(null, chunk);
            },
          });
          // The request stream is piped by hand (not part of the pipeline) so
          // that an error — e.g. too large — does not destroy the request
          // socket before the 413 answer is sent.
          const written = pipeline(meter, createWriteStream(tmp, { flags: 'wx' }));
          const abort = (e?: Error) => {
            if (!body.readableEnded) {
              meter.destroy(new UploadAbortedError(e?.message ?? 'connection closed'));
            }
          };
          body.once('error', abort);
          body.once('close', abort);
          armIdle();
          body.pipe(meter);
          try {
            await written;
          } finally {
            if (idleTimer) clearTimeout(idleTimer);
            body.unpipe(meter);
            body.off('error', abort);
            body.off('close', abort);
          }

          const actualHash = hasher.digest('hex');
          if (actualHash !== hash) {
            return { status: 400, body: { error: 'hash mismatch' } };
          }

          // Bytes on disk first, then the atomic rename, then the directory
          // entry on disk: after a power cut the final name either does not
          // exist or holds all bytes.
          await syncFile(tmp);
          await fsPromises.rename(tmp, pathInside(attachmentsDir, actualHash));
          tmpPath = null;
          await syncDir(attachmentsDir);
          return { status: 201, body: { hash: actualHash, size } };
        })();
      } catch (err) {
        if (err instanceof UploadTooLargeError) {
          answer = { status: 413, body: { error: `file too large: max ${limitMb} MB` } };
        } else if (err instanceof UploadStalledError) {
          console.warn(`[attachments] upload stalled for ${idleTimeoutMs} ms; aborted`);
          reply.header('Connection', 'close');
          answer = { status: 408, body: { error: 'upload timed out' } };
        } else if (err instanceof UploadAbortedError) {
          console.warn(`[attachments] client aborted upload: ${err.message}`);
          answer = { status: 400, body: { error: 'upload aborted' } };
        } else {
          logError(app, err, 'upload failed');
          answer = { status: 500, body: { error: 'internal error' } };
        }
      }

      if (tmpPath) {
        const leftover: string = tmpPath;
        await fsPromises.rm(leftover, { force: true }).catch((e: unknown) => {
          logError(app, e, `could not remove temp file ${leftover}`);
        });
      }
      if (idleTimer) clearTimeout(idleTimer);
      // Discard anything left unread so the connection stays usable.
      if (!body.readableEnded) body.resume();
      return reply.status(answer.status).send(answer.body);
    });
  });

  // ---------------------------------------------------------------------------
  // GET /api/attachments/:hash
  // ---------------------------------------------------------------------------
  app.get('/api/attachments/:hash', async (req, reply) => {
    const sessionUser = await getSessionUser(req.cookies ?? {}, pool);
    if (!sessionUser) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const { hash } = req.params as { hash: string };
    if (!ATTACHMENT_HASH_RE.test(hash)) {
      return reply.status(400).send({ error: 'invalid attachment id' });
    }

    const notFound = { error: 'attachment not found' };
    try {
      // Membership first: only an attachment record in an incident the user
      // belongs to grants access — and gives the filename/mime to send.
      const { rows } = await pool.query(
        `SELECT r.payload
         FROM records r
         JOIN incident_members im
           ON im.incident_id = r.incident_id AND im.user_id = $3
         WHERE r.entity_type = $1 AND r.kind = 'put' AND (r.payload->>'hash') = $2
         ORDER BY r.server_seq DESC
         LIMIT 1`,
        [ENTITY_TYPE_ATTACHMENT, hash, sessionUser.user_id],
      );
      if (rows.length === 0) {
        return reply.status(404).send(notFound);
      }

      const filePath = pathInside(attachmentsDir, hash);
      try {
        const st = await fsPromises.stat(filePath);
        if (!st.isFile()) return reply.status(404).send(notFound);
      } catch {
        return reply.status(404).send(notFound);
      }

      const payload = rows[0].payload as { mime?: unknown; filename?: unknown };
      const mime =
        typeof payload.mime === 'string' &&
        SAFE_MIME_RE.test(payload.mime) &&
        !ACTIVE_MIME_RE.test(payload.mime)
          ? payload.mime
          : 'application/octet-stream';
      const filename = typeof payload.filename === 'string' ? payload.filename : hash;

      return reply
        .type(mime)
        .header('Content-Disposition', contentDisposition(filename))
        .header('Content-Security-Policy', DOWNLOAD_CSP)
        .send(createReadStream(filePath));
    } catch (err) {
      logError(app, err, 'download failed');
      return reply.status(500).send({ error: 'internal error' });
    }
  });
}
