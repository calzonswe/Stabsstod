// Archive export — plan.md §10 / M35.
//
// POST /api/export/archive — generates a ZIP archive of an incident's data
// for chief_of_staff / deputy_chief. The ZIP contains:
//   records.json   — every record for the incident (JSON array)
//   log.csv        — log entries (CSV)
//   decisions.csv  — decisions (CSV)
//   tasks.csv      — tasks (CSV)
//   facts.csv      — facts, assumptions and information needs (CSV)
//   situation.csv  — the situation picture, every version (CSV)
//   attachments/   — the actual attachment files referenced by the incident
//
// Generated server-side so the client (possibly offline) does not need to
// assemble the archive. Every record appears exactly once in records.json,
// with ids and exact times; the CSV files are for reading, so they carry
// names and local time.

import type { FastifyInstance } from 'fastify';
import { Pool } from 'pg';
import { promises as fsPromises } from 'node:fs';
import { join } from 'node:path';
import { ZipArchive } from 'archiver';
import { z } from 'zod';
import type { Actor } from '@stabsstod/shared';
import { sessionId as sessionIdFromAuth } from './auth.js';
import { defaultAttachmentsDir } from './attachmentsDir.js';


const ENTITY_TYPE_ATTACHMENT = 'attachment';
const ENTITY_TYPE_LOG_ENTRY = 'log_entry';
const ENTITY_TYPE_DECISION = 'decision';
const ENTITY_TYPE_TASK = 'task';
const ENTITY_TYPE_FACT = 'fact_item';
const ENTITY_TYPE_SITUATION = 'situation_snapshot';

const CHIEF_OR_DEPUTY: Set<string> = new Set(['chief_of_staff', 'deputy_chief']);

const exportBodySchema = z.object({
  incidentId: z.string().min(1),
});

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

// A cell starting with one of these is run as a formula by spreadsheet
// programs (CSV injection); a leading ' makes it plain text. records.json
// keeps the exact value (final review M2).
const FORMULA_START = /^[=+\-@\t\r]/;

/** One CSV cell: formula-neutralised, then quoted if needed. Apply once. */
function csvEscape(value: unknown): string {
  if (value === null || value === undefined) return '';
  let s = String(value);
  if (FORMULA_START.test(s)) s = `'${s}`;
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/** The raw payload value; the CSV builder escapes every cell exactly once. */
function payloadField(payload: unknown, field: string): unknown {
  return (payload as Record<string, unknown> | undefined)?.[field];
}

// ---------------------------------------------------------------------------
// Archive building (pure over records + attachment file paths, testable with
// real Buffers — no HTTP round-trip needed).
// ---------------------------------------------------------------------------

export interface ExportRecord {
  id: string;
  entityId: string;
  entityType: string;
  incidentId: string;
  parentIds: string[];
  functionId: string | null;
  authorId: string;
  deviceId: string;
  hlc: string;
  createdAtClient: string;
  kind: string;
  schemaVersion: number;
  payload: unknown;
  serverSeq: number;
  receivedAt: string;
}

export interface AttachmentFile {
  hash: string;
  path: string;
}

/** What the CSV files need to show names and local time instead of ids and UTC. */
export interface ExportContext {
  userNames: Map<string, string>;
  functionNames: Map<string, string>;
  timeZone: string;
}

const DEFAULT_TIME_ZONE = 'Europe/Stockholm';

/** The settings value is free text; an unknown zone must not stop the export. */
function validTimeZone(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_TIME_ZONE;
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone: value });
    return value;
  } catch {
    return DEFAULT_TIME_ZONE;
  }
}

/** "2026-12-22 18:42:05" in the given time zone; an unreadable value is kept. */
function localTime(value: unknown, timeZone: string): unknown {
  if (value === null || value === undefined || value === '') return value;
  const date = value instanceof Date ? value : new Date(String(value));
  if (Number.isNaN(date.getTime())) return value;
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(date)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}:${parts.second}`;
}

/** Build the export ZIP buffer from records and attachment files. */
export function buildArchive(
  records: ExportRecord[],
  attachments: AttachmentFile[],
  ctx: ExportContext,
): Promise<Buffer> {
  const at = (value: unknown) => localTime(value, ctx.timeZone);
  // An id without a name (e.g. a removed account) is shown as it is.
  const user = (id: unknown) => ctx.userNames.get(String(id)) ?? id;
  const fn = (id: unknown) => ctx.functionNames.get(String(id)) ?? id;
  const field = (name: string) => (r: ExportRecord) => payloadField(r.payload, name);
  const common = [
    (r: ExportRecord) => r.id,
    (r: ExportRecord) => r.entityId,
    (r: ExportRecord) => at(r.createdAtClient),
    (r: ExportRecord) => user(r.authorId),
  ];
  return new Promise<Buffer>((resolve, reject) => {
    const archive = new ZipArchive({ zlib: { level: 6 } });
    const chunks: Buffer[] = [];

    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('error', reject);
    archive.on('end', () => resolve(Buffer.concat(chunks)));

    // records.json — every record exactly once.
    archive.append(JSON.stringify(records, null, 2), { name: 'records.json' });

    const csv = (
      header: string,
      entityType: string,
      fields: Array<(r: ExportRecord) => unknown>,
    ): string => {
      const rows = records.filter((r) => r.entityType === entityType);
      return (
        header +
        '\n' +
        rows
          .map((r) => fields.map((f) => csvEscape(f(r))).join(','))
          .join('\n') +
        '\n'
      );
    };

    archive.append(
      csv(
        'id,entityId,createdAt,author,category,eventTime,text',
        ENTITY_TYPE_LOG_ENTRY,
        [
          ...common,
          field('category'),
          (r) => at(payloadField(r.payload, 'eventTime')),
          field('text'),
        ],
      ),
      { name: 'log.csv' },
    );

    archive.append(
      csv(
        'id,entityId,createdAt,author,text,decidedBy,decidedAt,mandate',
        ENTITY_TYPE_DECISION,
        [
          ...common,
          field('text'),
          (r) => user(payloadField(r.payload, 'decidedByUserId')),
          (r) => at(payloadField(r.payload, 'decidedAt')),
          field('mandate'),
        ],
      ),
      { name: 'decisions.csv' },
    );

    archive.append(
      csv(
        'id,entityId,createdAt,author,title,description,assignee,assigneeFunction,due,priority,status,reportForm',
        ENTITY_TYPE_TASK,
        [
          ...common,
          field('title'),
          field('description'),
          (r) => user(payloadField(r.payload, 'assigneeUserId')),
          (r) => fn(payloadField(r.payload, 'assigneeFunctionId')),
          (r) => at(payloadField(r.payload, 'due')),
          field('priority'),
          field('status'),
          field('reportForm'),
        ],
      ),
      { name: 'tasks.csv' },
    );

    archive.append(
      csv('id,entityId,createdAt,author,status,text,source', ENTITY_TYPE_FACT, [
        ...common,
        field('status'),
        field('text'),
        field('source'),
      ]),
      { name: 'facts.csv' },
    );

    const fis = (name: string) => (r: ExportRecord) =>
      payloadField(payloadField(r.payload, 'fis'), name);
    archive.append(
      csv(
        'id,entityId,createdAt,author,whatHappened,current,consequences,facts,implications,conclusions,protectedValues',
        ENTITY_TYPE_SITUATION,
        [
          ...common,
          field('whatHappened'),
          field('current'),
          field('consequences'),
          fis('fakta'),
          fis('innebord'),
          fis('slutsats'),
          (r) => {
            const values = payloadField(r.payload, 'protectedValues');
            return Array.isArray(values) ? values.join('; ') : values;
          },
        ],
      ),
      { name: 'situation.csv' },
    );

    for (const { hash, path } of attachments) {
      archive.file(path, { name: `attachments/${hash}` });
    }

    archive.finalize();
  });
}

/**
 * The attachment files to put in the archive. Only a real sha256 name may
 * become a path (B12): older rows were not schema-checked, so never trust
 * them to stay inside the attachments folder. A file missing on disk is
 * skipped with a warning in the log (final review M3); the record itself is
 * still in records.json.
 */
export async function collectAttachmentFiles(
  hashes: string[],
  attachmentsDir: string,
  warn: (message: string) => void,
): Promise<AttachmentFile[]> {
  const files: AttachmentFile[] = [];
  for (const hash of hashes) {
    if (!/^[0-9a-f]{64}$/.test(hash)) continue;
    const filePath = join(attachmentsDir, hash);
    try {
      await fsPromises.stat(filePath);
      files.push({ hash, path: filePath });
    } catch {
      warn(`[export] attachment file ${hash} is missing on disk; left out of the archive`);
    }
  }
  return files;
}

// ---------------------------------------------------------------------------
// HTTP route
// ---------------------------------------------------------------------------

export function registerExport(app: FastifyInstance, pool: Pool) {
  app.post('/api/export/archive', async (req, reply) => {
    const cookies = req.cookies ?? {};
    const sessionUser = await getSessionUser(cookies, pool);
    if (!sessionUser) {
      return reply.status(401).send({ error: 'not authenticated' });
    }

    const parsed = exportBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.status(400).send({
        error: 'invalid input',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const { incidentId } = parsed.data;

    const actor = await getIncidentActor(pool, sessionUser.user_id, incidentId);
    if (!actor) {
      return reply.status(403).send({
        error: 'forbidden: not a member of this incident',
      });
    }
    if (!CHIEF_OR_DEPUTY.has(actor.role)) {
      return reply.status(403).send({
        error: 'forbidden: chief of staff or deputy required',
      });
    }

    // All records for the incident, each exactly once (ordered by serverSeq).
    const { rows: recordRows } = await pool.query(
      `SELECT id, entity_id, entity_type, incident_id, parent_ids, function_id,
              author_id, device_id, hlc, created_at_client, kind, schema_version,
              payload, server_seq, received_at
       FROM records
       WHERE incident_id = $1
       ORDER BY server_seq`,
      [incidentId],
    );

    const records: ExportRecord[] = recordRows.map((r) => ({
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
      serverSeq: r.server_seq,
      receivedAt: r.received_at,
    }));

    // Attachment files referenced by this incident.
    const { rows: attachmentRows } = await pool.query(
      `SELECT DISTINCT (payload->>'hash') AS hash
       FROM records
       WHERE incident_id = $1 AND entity_type = $2 AND (payload->>'hash') IS NOT NULL`,
      [incidentId, ENTITY_TYPE_ATTACHMENT],
    );

    const attachments = await collectAttachmentFiles(
      attachmentRows.map((row) => row.hash as string),
      defaultAttachmentsDir(),
      (msg) => req.log.warn({ incidentId }, msg),
    );

    const [users, functions, timeZone] = await Promise.all([
      pool.query('SELECT id, COALESCE(NULLIF(display_name, \'\'), username) AS name FROM users'),
      pool.query('SELECT id, name FROM staff_functions WHERE incident_id = $1', [incidentId]),
      pool.query("SELECT value FROM settings WHERE key = 'timezone'"),
    ]);
    const zip = await buildArchive(records, attachments, {
      userNames: new Map(users.rows.map((r) => [r.id, r.name])),
      functionNames: new Map(functions.rows.map((r) => [r.id, r.name])),
      timeZone: validTimeZone(timeZone.rows[0]?.value),
    });
    reply.header('Content-Type', 'application/zip');
    reply.header(
      'Content-Disposition',
      `attachment; filename="sitrep-${incidentId}.zip"`,
    );
    return reply.send(zip);
  });
}
