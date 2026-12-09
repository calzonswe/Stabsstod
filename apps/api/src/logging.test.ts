import { Pool } from 'pg';
import { Writable } from 'node:stream';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { buildApp } from './app.js';
import { loadConfig } from './config.js';
import { TEST_DATABASE_URL, applyMigrations, loginAs, testEnv } from './testing/testDb.js';

// Final review I6: the API logger must actually write (the incident status
// audit line is documented in known-limitations), and must never write the
// session cookie.
describe('API logging', () => {
  const lines: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, done) {
      lines.push(String(chunk));
      done();
    },
  });
  let app: Awaited<ReturnType<typeof buildApp>>;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ('user-log-admin', 'log-admin', 'admin', false, false, 'sv', $1)
       ON CONFLICT (username) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash, disabled = false, must_change_password = false`,
      [await hash('log-admin-pass-1')],
    );
    await pool.end();
    app = await buildApp({ config: loadConfig(testEnv({ LOG_LEVEL: 'info' })), logStream: stream });
  });

  afterAll(async () => {
    await app.close();
  });

  it('writes the incident status-change line and never the session token', async () => {
    const token = await loginAs(app, 'log-admin', 'log-admin-pass-1');
    const created = await app.inject({
      method: 'POST',
      url: '/api/incidents',
      headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Logging incident',
        type: 'storm',
        startedAt: '2026-11-10T08:00:00Z',
        status: 'active',
        presetId: 'small',
        members: [],
      }),
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().incident.id as string;
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/incidents/${id}/status`,
      headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ status: 'winding_down' }),
    });
    expect(res.statusCode).toBe(200);
    const all = lines.join('');
    expect(all).toContain('incident status changed active -> winding_down');
    expect(all).not.toContain(token);
    // Per-request lines stay off (the reverse proxy keeps the access log).
    expect(all).not.toContain('incoming request');
  });

  it('uses the configured level', () => {
    expect(app.log.level).toBe('info');
  });
});
