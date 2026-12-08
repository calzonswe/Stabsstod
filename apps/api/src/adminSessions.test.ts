import { Pool } from 'pg';
import { get as httpGet } from 'node:http';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, loginAs } from './testing/testDb.js';

// Final review I1/I6/M5: an admin reset or disable must end the user's
// existing sessions (and open live-update streams) at once, and a disabled
// user's leftover session must not be usable even for /me or change-password.
describe('admin reset/disable revokes sessions', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let pool: Pool;
  let adminToken: string;
  const adminId = 'user-revoke-admin';
  const targetId = 'user-revoke-target';

  async function resetTarget(): Promise<void> {
    const h = await hash('target-pass-123');
    await pool.query(
      `UPDATE users SET password_hash = $1, must_change_password = false, disabled = false WHERE id = $2`,
      [h, targetId],
    );
  }

  async function sessionCount(): Promise<number> {
    const { rows } = await pool.query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
      targetId,
    ]);
    return rows[0].n;
  }

  beforeAll(async () => {
    pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);
    const adminHash = await hash('admin-pass-123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, 'revoke-admin', 'admin', false, false, 'sv', $2)
       ON CONFLICT (username) DO UPDATE SET role = 'admin', password_hash = EXCLUDED.password_hash, disabled = false, must_change_password = false`,
      [adminId, adminHash],
    );
    const h = await hash('target-pass-123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, 'revoke-target', 'user', false, false, 'sv', $2)
       ON CONFLICT (username) DO UPDATE SET password_hash = EXCLUDED.password_hash, disabled = false, must_change_password = false`,
      [targetId, h],
    );
    app = await appWithDb();
    adminToken = await loginAs(app, 'revoke-admin', 'admin-pass-123');
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  it('reset-password deletes every session of the user', async () => {
    await resetTarget();
    const a = await loginAs(app, 'revoke-target', 'target-pass-123');
    const b = await loginAs(app, 'revoke-target', 'target-pass-123');
    expect(await sessionCount()).toBeGreaterThanOrEqual(2);
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/users/${targetId}/reset-password`,
      headers: { cookie: `session=${adminToken}` },
    });
    expect(res.statusCode).toBe(200);
    expect(await sessionCount()).toBe(0);
    for (const token of [a, b]) {
      const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: `session=${token}` } });
      expect(me.statusCode).toBe(401);
    }
  });

  it('disable deletes every session of the user; enable does not matter', async () => {
    await resetTarget();
    const token = await loginAs(app, 'revoke-target', 'target-pass-123');
    const res = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${targetId}/disable`,
      headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ disabled: true }),
    });
    expect(res.statusCode).toBe(200);
    expect(await sessionCount()).toBe(0);
    const inc = await app.inject({ method: 'GET', url: '/api/incidents', headers: { cookie: `session=${token}` } });
    expect(inc.statusCode).toBe(401);
  });

  it('/me and change-password refuse a session whose user is disabled', async () => {
    await resetTarget();
    const token = await loginAs(app, 'revoke-target', 'target-pass-123');
    // Disable directly in the database so the session row survives (simulates
    // an older server that did not revoke sessions on disable).
    await pool.query('UPDATE users SET disabled = true WHERE id = $1', [targetId]);
    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: { cookie: `session=${token}` } });
    expect(me.statusCode).toBe(401);
    const ch = await app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ currentPassword: 'target-pass-123', newPassword: 'another-pass-456' }),
    });
    expect(ch.statusCode).toBe(401);
    await resetTarget();
  });

  it('disable closes the user\'s open live-update (SSE) streams', async () => {
    await resetTarget();
    const targetToken = await loginAs(app, 'revoke-target', 'target-pass-123');
    const created = await app.inject({
      method: 'POST',
      url: '/api/incidents',
      headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'Revoke SSE incident',
        type: 'storm',
        startedAt: '2026-11-10T08:00:00Z',
        status: 'active',
        presetId: 'small',
        members: [],
      }),
    });
    expect(created.statusCode).toBe(201);
    const incidentId = created.json().incident.id as string;
    const member = await app.inject({
      method: 'POST',
      url: `/api/incidents/${incidentId}/members`,
      headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ userId: targetId, role: 'staff_member', functionIds: [] }),
    });
    expect(member.statusCode).toBe(201);

    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const { hostname, port } = new URL(address);
    let ended = false;
    const req = httpGet({
      host: hostname,
      port: Number(port),
      path: `/api/events?incidentId=${incidentId}`,
      headers: { cookie: `session=${targetToken}` },
    });
    req.on('error', () => undefined);
    await new Promise<void>((resolve, reject) => {
      req.on('response', (res) => {
        expect(res.statusCode).toBe(200);
        res.on('data', () => undefined);
        res.on('end', () => {
          ended = true;
        });
        resolve();
      });
      req.on('error', reject);
    });

    const res = await app.inject({
      method: 'PATCH',
      url: `/api/admin/users/${targetId}/disable`,
      headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({ disabled: true }),
    });
    expect(res.statusCode).toBe(200);
    const deadline = Date.now() + 3000;
    while (!ended && Date.now() < deadline) await new Promise((r) => setTimeout(r, 25));
    expect(ended).toBe(true);
    req.destroy();
    await resetTarget();
  }, 15_000);
});
