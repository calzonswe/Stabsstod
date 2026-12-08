// Attachment API tests — plan.md §5.6 / M28, security fixes B12.
//
// Upload format (B12): POST /api/attachments?incidentId=<id>&hash=<sha256>
// with the raw file bytes as the body (Content-Type: application/octet-stream).
//
// Accept: hash verification (client-computed sha256 verified server-side),
// binary round trip byte-identical, size limit from MAX_UPLOAD_MB, upload only
// by incident members who may write attachments (never observers), download
// only by members of an incident that references the hash, no path outside
// ATTACHMENTS_DIR ever touched.

import { Pool } from 'pg';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Readable } from 'node:stream';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash as argonHash } from '@node-rs/argon2';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, loginAs, testEnv } from './testing/testDb.js';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';

type App = Awaited<ReturnType<typeof appWithDb>>;

const ATTACHMENTS_DIR = mkdtempSync(join(tmpdir(), 'stabsstod-att-test-'));

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

async function createIncident(app: App, token: string, title: string): Promise<string> {
  const res = await app.inject({
    method: 'POST',
    url: '/api/incidents',
    headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      name: title,
      type: 'storm',
      startedAt: '2026-11-10T08:00:00Z',
      status: 'active',
      presetId: 'small',
      members: [],
    }),
  });
  expect(res.statusCode).toBe(201);
  return res.json().incident.id;
}

async function firstFunctionId(app: App, token: string, incidentId: string): Promise<string> {
  const res = await app.inject({
    method: 'GET',
    url: `/api/incidents/${incidentId}`,
    headers: { cookie: `session=${token}` },
  });
  expect(res.statusCode).toBe(200);
  return res.json().functions[0].id;
}

async function addMember(
  app: App,
  token: string,
  incidentId: string,
  userId: string,
  role: string,
  functionIds: string[] = [],
): Promise<void> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/incidents/${incidentId}/members`,
    headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ userId, role, functionIds }),
  });
  expect(res.statusCode).toBe(201);
}

function makeAttachmentRecord(
  incidentId: string,
  authorId: string,
  hash: string,
  payloadOverrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    entityId: `entity-attachment-${Math.random().toString(36).slice(2)}`,
    entityType: 'attachment',
    incidentId,
    parentIds: [],
    functionId: null,
    authorId,
    deviceId: 'device-1',
    hlc: '000000000000001-00001-device-1',
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload: {
      filename: 'test.pdf',
      mime: 'application/pdf',
      size: 4,
      hash,
      linkedEntityIds: ['entity-1'],
      ...payloadOverrides,
    },
  };
}

async function pushRecord(app: App, token: string, incidentId: string, record: unknown) {
  return app.inject({
    method: 'POST',
    url: '/api/sync/push',
    headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ incidentId, records: [record] }),
  });
}

function upload(
  app: App,
  token: string | null,
  incidentId: string | null,
  body: Buffer | Readable,
  hash: string | null,
) {
  const qs = new URLSearchParams();
  if (incidentId !== null) qs.set('incidentId', incidentId);
  if (hash !== null) qs.set('hash', hash);
  return app.inject({
    method: 'POST',
    url: `/api/attachments?${qs.toString()}`,
    headers: {
      'content-type': 'application/octet-stream',
      ...(token ? { cookie: `session=${token}` } : {}),
    },
    payload: body,
  });
}

function tempFilesLeft(): string[] {
  return readdirSync(ATTACHMENTS_DIR).filter((f) => f.startsWith('.'));
}

describe('attachment endpoints — plan.md §5.6 / B12', () => {
  let app: App;
  let adminToken: string;
  let userToken: string;
  let observerToken: string;
  let outsiderToken: string;
  let nofnToken: string;
  let adminId: string;
  let incidentId: string;

  beforeAll(async () => {
    process.env.ATTACHMENTS_DIR = ATTACHMENTS_DIR;
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);

    const users: Record<string, string> = {};
    for (const [id, username, role, pw] of [
      ['user-m28-admin-1', 'm28admin', 'admin', 'admin123'],
      ['user-m28-regular-1', 'm28user', 'user', 'user123'],
      ['user-m28-observer-1', 'm28observer', 'user', 'obs123'],
      ['user-m28-outsider-1', 'm28outsider', 'user', 'out123'],
      ['user-m28-nofn-1', 'm28nofn', 'user', 'nofn123'],
    ] as const) {
      const { rows } = await pool.query(
        `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
         VALUES ($1, $2, $3, false, false, 'sv', $4)
         ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false
         RETURNING id`,
        [id, username, role, await argonHash(pw)],
      );
      users[username] = rows[0].id;
    }
    adminId = users.m28admin;

    await pool.query('TRUNCATE records, staff_functions, incident_members, incidents CASCADE');
    // Other test files change the admin upload setting; start from the default.
    await pool.query("DELETE FROM settings WHERE key = 'maxUploadMB'");
    await pool.end();

    app = await appWithDb();
    adminToken = await loginAs(app, 'm28admin', 'admin123');
    userToken = await loginAs(app, 'm28user', 'user123');
    observerToken = await loginAs(app, 'm28observer', 'obs123');
    outsiderToken = await loginAs(app, 'm28outsider', 'out123');
    nofnToken = await loginAs(app, 'm28nofn', 'nofn123');

    incidentId = await createIncident(app, adminToken, 'M28 Test Incident');
    const fnId = await firstFunctionId(app, adminToken, incidentId);
    await addMember(app, adminToken, incidentId, adminId, 'chief_of_staff');
    await addMember(app, adminToken, incidentId, users.m28user, 'staff_member', [fnId]);
    await addMember(app, adminToken, incidentId, users.m28observer, 'observer', [fnId]);
    await addMember(app, adminToken, incidentId, users.m28nofn, 'staff_member', []);
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /api/attachments', () => {
    it('accepts a binary file (all byte values) and GET returns it byte-identical', async () => {
      const bytes = Buffer.alloc(256 * 4);
      for (let i = 0; i < bytes.length; i++) bytes[i] = i % 256;
      const hash = sha256(bytes);

      const res = await upload(app, userToken, incidentId, bytes, hash);
      expect(res.statusCode).toBe(201);
      expect(res.json()).toEqual({ hash, size: bytes.length });

      const push = await pushRecord(app, adminToken, incidentId, makeAttachmentRecord(incidentId, adminId, hash));
      expect(push.json().results[0].status).toBe('accepted');

      const get = await app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(get.statusCode).toBe(200);
      expect(Buffer.compare(get.rawPayload, bytes)).toBe(0);
    });

    it('accepts a small JPEG header (non-UTF-8 bytes) unchanged', async () => {
      const jpeg = Buffer.from([
        0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
        0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
      ]);
      const hash = sha256(jpeg);
      const res = await upload(app, userToken, incidentId, jpeg, hash);
      expect(res.statusCode).toBe(201);
      await pushRecord(
        app,
        adminToken,
        incidentId,
        makeAttachmentRecord(incidentId, adminId, hash, { mime: 'image/jpeg', filename: 'p.jpg' }),
      );
      const get = await app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(get.statusCode).toBe(200);
      expect(get.headers['content-type']).toContain('image/jpeg');
      expect(Buffer.compare(get.rawPayload, jpeg)).toBe(0);
    });

    it('accepts a 5 MB upload (above the 1 MiB default body limit)', async () => {
      const big = Buffer.alloc(5 * 1024 * 1024, 7);
      const res = await upload(app, userToken, incidentId, big, sha256(big));
      expect(res.statusCode).toBe(201);
      expect(res.json().size).toBe(big.length);
    });

    it('rejects an upload larger than MAX_UPLOAD_MB with 413 naming the size limit', async () => {
      const big = Buffer.alloc(26 * 1024 * 1024, 1);
      const res = await upload(app, userToken, incidentId, big, sha256(big));
      expect(res.statusCode).toBe(413);
      expect(res.json().error).toMatch(/max 25 MB/);
      expect(tempFilesLeft()).toEqual([]);
    });

    it('rejects an oversize streamed upload without Content-Length (counted while streaming)', async () => {
      const chunk = Buffer.alloc(1024 * 1024, 2);
      let sent = 0;
      const stream = new Readable({
        read() {
          if (sent >= 26) return this.push(null);
          sent += 1;
          this.push(chunk);
        },
      });
      const res = await upload(app, userToken, incidentId, stream, 'b'.repeat(64));
      expect(res.statusCode).toBe(413);
      expect(res.json().error).toMatch(/max 25 MB/);
      expect(tempFilesLeft()).toEqual([]);
      expect(readdirSync(ATTACHMENTS_DIR)).not.toContain('b'.repeat(64));
    });

    it('over a real HTTP socket: 5 MB is stored and 26 MB gets a 413 the client can read', async () => {
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const post = (bytes: Buffer) =>
        fetch(`${address}/api/attachments?incidentId=${incidentId}&hash=${sha256(bytes)}`, {
          method: 'POST',
          headers: { cookie: `session=${userToken}`, 'content-type': 'application/octet-stream' },
          body: new Uint8Array(bytes),
        });
      const ok = await post(Buffer.alloc(5 * 1024 * 1024, 9));
      expect(ok.status).toBe(201);
      const tooBig = await post(Buffer.alloc(26 * 1024 * 1024, 3));
      expect(tooBig.status).toBe(413);
      expect(((await tooBig.json()) as { error: string }).error).toMatch(/max 25 MB/);
    });

    it('rejects a wrong sha256 hash and leaves no file behind', async () => {
      const wrongHash = '0'.repeat(64);
      const res = await upload(app, userToken, incidentId, Buffer.from('hello attachment'), wrongHash);
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('hash mismatch');
      expect(readdirSync(ATTACHMENTS_DIR)).not.toContain(wrongHash);
      expect(tempFilesLeft()).toEqual([]);
    });

    it('rejects a missing or malformed hash', async () => {
      const body = Buffer.from('x');
      expect((await upload(app, userToken, incidentId, body, null)).statusCode).toBe(400);
      expect((await upload(app, userToken, incidentId, body, '../../etc/passwd')).statusCode).toBe(400);
      expect((await upload(app, userToken, incidentId, body, 'A'.repeat(64))).statusCode).toBe(400);
    });

    it('requires incidentId', async () => {
      const body = Buffer.from('x');
      const res = await upload(app, userToken, null, body, sha256(body));
      expect(res.statusCode).toBe(400);
    });

    it('requires authentication', async () => {
      const body = Buffer.from('hello');
      const res = await upload(app, null, incidentId, body, sha256(body));
      expect(res.statusCode).toBe(401);
    });

    it('forbids a non-member', async () => {
      const body = Buffer.from('outsider bytes');
      const res = await upload(app, outsiderToken, incidentId, body, sha256(body));
      expect(res.statusCode).toBe(403);
      expect(readdirSync(ATTACHMENTS_DIR)).not.toContain(sha256(body));
    });

    it('forbids an observer (observers write nothing, plan §7)', async () => {
      const body = Buffer.from('observer bytes');
      const res = await upload(app, observerToken, incidentId, body, sha256(body));
      expect(res.statusCode).toBe(403);
    });

    it('forbids a staff member without any function (could not push an attachment record)', async () => {
      const body = Buffer.from('nofn bytes');
      const res = await upload(app, nofnToken, incidentId, body, sha256(body));
      expect(res.statusCode).toBe(403);
    });

    it('returns a generic 500 message without internal details', async () => {
      // A directory where the file should go makes the final rename fail.
      const body = Buffer.from('collides with a directory');
      const hash = sha256(body);
      mkdirSync(join(ATTACHMENTS_DIR, hash));
      const res = await upload(app, userToken, incidentId, body, hash);
      expect(res.statusCode).toBe(500);
      expect(res.json()).toEqual({ error: 'internal error' });
      expect(tempFilesLeft()).toEqual([]);
    });
  });

  describe('attachment record schema', () => {
    it('rejects an attachment record whose hash is not 64 lowercase hex chars', async () => {
      const res = await pushRecord(
        app,
        adminToken,
        incidentId,
        makeAttachmentRecord(incidentId, adminId, '../../../proc/self/environ'),
      );
      expect(res.statusCode).toBe(200);
      expect(res.json().results[0].status).toBe('rejected');
    });
  });

  describe('GET /api/attachments/:hash', () => {
    it('rejects path traversal with 400 before touching the filesystem', async () => {
      for (const url of [
        '/api/attachments/..%2F..%2Fetc%2Fpasswd',
        '/api/attachments/..%2F..%2F..%2Fproc%2Fself%2Fenviron',
        '/api/attachments/' + 'g'.repeat(64),
      ]) {
        const res = await app.inject({
          method: 'GET',
          url,
          headers: { cookie: `session=${userToken}` },
        });
        expect(res.statusCode).toBe(400);
      }
    });

    it('answers a non-member the same way whether or not the file exists', async () => {
      const otherIncidentId = await createIncident(app, adminToken, 'Other Incident');
      const content = Buffer.from('secret document');
      const hash = sha256(content);
      const push = await pushRecord(
        app,
        adminToken,
        otherIncidentId,
        makeAttachmentRecord(otherIncidentId, adminId, hash),
      );
      expect(push.json().results[0].status).toBe('accepted');
      expect((await upload(app, adminToken, otherIncidentId, content, hash)).statusCode).toBe(201);

      const existing = await app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
      const missing = await app.inject({
        method: 'GET',
        url: `/api/attachments/${'c'.repeat(64)}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(existing.statusCode).toBe(404);
      expect(missing.statusCode).toBe(404);
      expect(existing.body).toBe(missing.body);
    });

    it('returns 404 to a member when the bytes are not uploaded yet', async () => {
      const hash = sha256('never uploaded');
      await pushRecord(app, adminToken, incidentId, makeAttachmentRecord(incidentId, adminId, hash));
      const res = await app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(res.statusCode).toBe(404);
    });

    it('encodes the download filename (RFC 5987) with a safe ASCII fallback', async () => {
      const content = Buffer.from('filename test');
      const hash = sha256(content);
      await pushRecord(
        app,
        adminToken,
        incidentId,
        makeAttachmentRecord(incidentId, adminId, hash, {
          filename: 'räksmörgås "x"\r\n.pdf',
          mime: 'text/html; x="\r\nSet-Cookie: a=b"',
        }),
      );
      expect((await upload(app, userToken, incidentId, content, hash)).statusCode).toBe(201);
      const res = await app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(res.statusCode).toBe(200);
      const cd = String(res.headers['content-disposition']);
      expect(cd).toContain("filename*=UTF-8''r%C3%A4ksm%C3%B6rg%C3%A5s%20%22x%22.pdf");
      expect(cd).toMatch(/^attachment; filename="[\x20-\x7e]*"; filename\*=/);
      expect(cd).not.toMatch(/[\r\n]/);
      // An odd mime value is not passed through.
      expect(res.headers['content-type']).toBe('application/octet-stream');
      expect(res.headers['set-cookie']).toBeUndefined();
    });

    it('requires authentication', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/attachments/' + 'a'.repeat(64),
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('fix round 1', () => {
    async function pushAndUpload(content: string, payload: Record<string, unknown>) {
      const bytes = Buffer.from(content);
      const hash = sha256(bytes);
      await pushRecord(app, adminToken, incidentId, makeAttachmentRecord(incidentId, adminId, hash, payload));
      expect((await upload(app, userToken, incidentId, bytes, hash)).statusCode).toBe(201);
      return app.inject({
        method: 'GET',
        url: `/api/attachments/${hash}`,
        headers: { cookie: `session=${userToken}` },
      });
    }

    it('serves active content types (html, svg, xml, javascript, css) as application/octet-stream', async () => {
      for (const mime of [
        'text/html',
        'image/svg+xml',
        'application/xhtml+xml',
        'text/xml',
        'application/xml',
        'text/javascript',
        'application/javascript',
        'application/x-javascript',
        'text/css',
      ]) {
        const res = await pushAndUpload(`active ${mime}`, { mime });
        expect(res.statusCode).toBe(200);
        expect(res.headers['content-type']).toBe('application/octet-stream');
      }
      const png = await pushAndUpload('passive png', { mime: 'image/png' });
      expect(png.headers['content-type']).toBe('image/png');
    });

    it('sends a sandboxing Content-Security-Policy on downloads', async () => {
      const res = await pushAndUpload('csp check', { mime: 'application/pdf' });
      const csp = String(res.headers['content-security-policy']);
      expect(csp).toContain('sandbox');
      expect(csp).toContain("default-src 'none'");
    });

    it('honours the admin upload setting below the server ceiling, and reports the effective limit', async () => {
      const put = await app.inject({
        method: 'PUT',
        url: '/api/settings',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ maxUploadMB: 1 }),
      });
      expect(put.statusCode).toBe(200);
      try {
        const settings = await app.inject({
          method: 'GET',
          url: '/api/settings',
          headers: { cookie: `session=${userToken}` },
        });
        expect(settings.json().uploadLimitMB).toBe(1);
        const big = Buffer.alloc(2 * 1024 * 1024, 5);
        const res = await upload(app, userToken, incidentId, big, sha256(big));
        expect(res.statusCode).toBe(413);
        expect(res.json().error).toMatch(/max 1 MB/);

        // A setting above the server ceiling (MAX_UPLOAD_MB) is capped.
        await app.inject({
          method: 'PUT',
          url: '/api/settings',
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ maxUploadMB: 500 }),
        });
        const capped = await app.inject({
          method: 'GET',
          url: '/api/settings',
          headers: { cookie: `session=${userToken}` },
        });
        expect(capped.json().uploadLimitMB).toBe(25);
      } finally {
        await app.inject({
          method: 'PUT',
          url: '/api/settings',
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ maxUploadMB: 25 }),
        });
      }
    });

    it('times out a stalled upload (408) and removes its temp file', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'stabsstod-att-idle-'));
      const idleApp = await buildApp({
        config: loadConfig({ ...process.env, ...testEnv() }),
        attachments: { attachmentsDir: dir, idleTimeoutMs: 200 },
      });
      try {
        const token = await loginAs(idleApp, 'm28user', 'user123');
        let pushed = false;
        const stalled = new Readable({
          read() {
            if (!pushed) {
              pushed = true;
              this.push(Buffer.alloc(1024, 1));
            }
            // then nothing: the client stalls
          },
        });
        const res = await upload(idleApp, token, incidentId, stalled, 'd'.repeat(64));
        expect(res.statusCode).toBe(408);
        expect(readdirSync(dir).filter((f) => f.startsWith('.'))).toEqual([]);
      } finally {
        await idleApp.close();
      }
    });

    it('removes leftover .upload-* temp files at startup', async () => {
      const dir = mkdtempSync(join(tmpdir(), 'stabsstod-att-sweep-'));
      writeFileSync(join(dir, '.upload-leftover1'), 'partial');
      writeFileSync(join(dir, 'f'.repeat(64)), 'kept');
      const sweepApp = await buildApp({
        config: loadConfig({ ...process.env, ...testEnv() }),
        attachments: { attachmentsDir: dir },
      });
      try {
        await sweepApp.ready();
        expect(existsSync(join(dir, '.upload-leftover1'))).toBe(false);
        expect(existsSync(join(dir, 'f'.repeat(64)))).toBe(true);
      } finally {
        await sweepApp.close();
      }
    });

    it('answers unexpected errors app-wide with a generic 500 (no details)', async () => {
      const failingPool = {
        query: async () => {
          throw new Error('connect ECONNREFUSED 10.0.0.1:5432 secret-detail');
        },
        end: async () => undefined,
      } as unknown as Pool;
      const brokenApp = await buildApp({
        config: loadConfig({ ...process.env, ...testEnv() }),
        pool: failingPool,
      });
      try {
        for (const req of [
          { method: 'GET' as const, url: `/api/attachments/${'a'.repeat(64)}` },
          { method: 'GET' as const, url: `/api/sync/pull?incidentId=x` },
        ]) {
          const res = await brokenApp.inject({ ...req, headers: { cookie: 'session=abc' } });
          expect(res.statusCode).toBe(500);
          expect(res.body).not.toContain('ECONNREFUSED');
          expect(res.body).not.toContain('secret-detail');
          expect(res.json().error).toBe('internal error');
        }
        // Client errors keep their status and message.
        const bad = await brokenApp.inject({
          method: 'POST',
          url: '/api/auth/login',
          headers: { 'content-type': 'application/json' },
          body: '{not json',
        });
        expect(bad.statusCode).toBe(400);
      } finally {
        await brokenApp.close();
      }
    });
  });
});
