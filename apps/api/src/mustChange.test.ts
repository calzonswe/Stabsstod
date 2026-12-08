import { Pool } from 'pg';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, sessionCookieOf } from './testing/testDb.js';

describe('server-side must-change-password enforcement', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    const h = await hash('password123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, password_hash)
       VALUES ('user-mcp-e3', 'mcp-user', 'user', true, $1)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, must_change_password = true`,
      [h],
    );
    await pool.end();
    app = await appWithDb();
  });

  afterAll(async () => {
    await app.close();
  });

  async function login() {
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'mcp-user', password: 'password123' }),
    });
    expect(res.statusCode).toBe(200);
    return `session=${sessionCookieOf(res)}`;
  }

  it('blocks ordinary API routes with 403 until the password is changed', async () => {
    const cookie = await login();
    for (const url of ['/api/incidents', '/api/auth/sessions']) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode, url).toBe(403);
      expect(res.json()).toEqual({ error: 'password change required' });
    }
    const post = await app.inject({
      method: 'POST',
      url: '/api/sync/push',
      headers: { cookie, 'content-type': 'application/json' },
      body: '{}',
    });
    expect(post.statusCode).toBe(403);
  });

  it('cannot be bypassed with a percent-encoded path (final review I1)', async () => {
    const cookie = await login();
    for (const url of ['/%61pi/incidents', '/api/incident%73', '/api/%61uth/sessions']) {
      const res = await app.inject({ method: 'GET', url, headers: { cookie } });
      expect(res.statusCode, url).toBe(403);
    }
  });

  it('still allows me, health, change-password and logout', async () => {
    const cookie = await login();
    expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie } })).statusCode).toBe(200);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'wrong', newPassword: 'brand-new-pass-77' }),
    });
    expect(bad.statusCode).not.toBe(403);
    const out = await app.inject({ method: 'POST', url: '/api/auth/logout', headers: { cookie } });
    expect(out.statusCode).toBe(200);
  });

  it('opens up again after the password is changed', async () => {
    const cookie = await login();
    const ch = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'password123', newPassword: 'brand-new-pass-77' }),
    });
    expect(ch.statusCode).toBe(200);
    const res = await app.inject({ method: 'GET', url: '/api/incidents', headers: { cookie } });
    expect(res.statusCode).toBe(200);
  });
});
