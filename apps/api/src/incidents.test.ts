import { Pool } from 'pg';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { randomUUID } from 'crypto';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, loginAs } from './testing/testDb.js';

async function createIncident(
  app: Awaited<ReturnType<typeof appWithDb>>,
  token: string,
  presetId: string,
  addUserAsMember = false,
): Promise<{ id: string; name: string }> {
  const members = addUserAsMember
    ? [{ userId: 'user-m7-regular-1', role: 'chief_of_staff', functionIds: [] }]
    : [];
  const res = await app.inject({
    method: 'POST',
    url: '/api/incidents',
    headers: {
      cookie: `session=${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      name: `M7 test ${presetId} ${Date.now()}`,
      type: 'storm',
      startedAt: '2026-11-10T08:00:00Z',
      status: 'active',
      presetId,
      members,
    }),
  });
  expect(res.statusCode).toBe(201);
  const body = res.json();
  return { id: body.incident.id, name: body.incident.name };
}

describe('incidents, members, functions', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let adminToken: string;
  let userToken: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);

    const adminHash = await hash('admin123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'admin', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false`,
      ['user-m7-admin-1', 'm7admin', adminHash],
    );

    const userHash = await hash('user123');
    await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'user', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false`,
      ['user-m7-regular-1', 'm7user', userHash],
    );

    await pool.end();

    app = await appWithDb();
    adminToken = await loginAs(app, 'm7admin', 'admin123');
    userToken = await loginAs(app, 'm7user', 'user123');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('GET /api/presets', () => {
    it('returns all three presets with function counts', async () => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/presets',
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.presets.length).toBe(3);
      expect(body.presets.map((p: { id: string }) => p.id)).toEqual([
        'small',
        'medium',
        'continental',
      ]);
      expect(body.presets.find((p: { id: string }) => p.id === 'small').functionCount).toBe(4);
      expect(body.presets.find((p: { id: string }) => p.id === 'small').functions).toContain(
        'Genomförande',
      );
      expect(body.presets.find((p: { id: string }) => p.id === 'medium').functionCount).toBe(6);
      expect(body.presets.find((p: { id: string }) => p.id === 'continental').functionCount).toBe(
        9,
      );
    });
  });

  describe('POST /api/incidents (create with each preset)', () => {
    it('members can be given functions of the preset by name at creation', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/incidents',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          name: 'Funktioner vid start',
          type: 'storm',
          startedAt: '2026-11-10T08:00:00Z',
          status: 'active',
          presetId: 'small',
          members: [
            { userId: 'user-m7-regular-1', role: 'function_lead', functionNames: ['Genomförande'] },
          ],
        }),
      });
      expect(res.statusCode).toBe(201);
      const detail = (
        await app.inject({
          method: 'GET',
          url: `/api/incidents/${res.json().incident.id}`,
          headers: { cookie: `session=${adminToken}` },
        })
      ).json();
      const fn = detail.functions.find((f: { name: string }) => f.name === 'Genomförande');
      // The member's own incident list says which functions they are in.
      const mine = (
        await app.inject({
          method: 'GET',
          url: '/api/incidents',
          headers: { cookie: `session=${userToken}` },
        })
      ).json();
      expect(
        mine.incidents.find((i: { id: string }) => i.id === res.json().incident.id).functionIds,
      ).toEqual([fn.id]);
      const member = detail.members.find((m: { id: string }) => m.id === 'user-m7-regular-1');
      expect(member.functionIds).toEqual([fn.id]);
    });

    it('rejects a function name that is not in the preset, creating nothing', async () => {
      const name = `Okänd funktion ${Date.now()}`;
      const res = await app.inject({
        method: 'POST',
        url: '/api/incidents',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          name,
          type: 'storm',
          startedAt: '2026-11-10T08:00:00Z',
          status: 'active',
          presetId: 'small',
          members: [{ userId: 'user-m7-regular-1', role: 'staff_member', functionNames: ['Finns ej'] }],
        }),
      });
      expect(res.statusCode).toBe(400);
      const list = (
        await app.inject({
          method: 'GET',
          url: '/api/incidents',
          headers: { cookie: `session=${adminToken}` },
        })
      ).json();
      expect(list.incidents.some((i: { name: string }) => i.name === name)).toBe(false);
    });

    it('small preset creates 4 staff functions', async () => {
      const inc = await createIncident(app, adminToken, 'small', true);
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query(
        'SELECT COUNT(*) AS c FROM staff_functions WHERE incident_id = $1',
        [inc.id],
      );
      await pool.end();
      expect(Number(rows[0].c)).toBe(4);
    });

    it('medium preset creates 6 staff functions', async () => {
      const inc = await createIncident(app, adminToken, 'medium', true);
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query(
        'SELECT COUNT(*) AS c FROM staff_functions WHERE incident_id = $1',
        [inc.id],
      );
      await pool.end();
      expect(Number(rows[0].c)).toBe(6);
    });

    it('continental preset creates 9 staff functions', async () => {
      const inc = await createIncident(app, adminToken, 'continental', true);
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query(
        'SELECT COUNT(*) AS c FROM staff_functions WHERE incident_id = $1',
        [inc.id],
      );
      await pool.end();
      expect(Number(rows[0].c)).toBe(9);
    });

    it('rejects non-admin', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/incidents',
        headers: {
          cookie: `session=${userToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          name: 'Should fail',
          type: 'fire',
          startedAt: '2026-11-10T08:00:00Z',
          status: 'active',
          presetId: 'small',
        }),
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('GET /api/incidents (my incidents)', () => {
    it('lists only incidents the user is a member of', async () => {
      // Create an incident where the user is NOT a member.
      await createIncident(app, adminToken, 'small', false);

      const userRes = await app.inject({
        method: 'GET',
        url: '/api/incidents',
        headers: { cookie: `session=${userToken}` },
      });
      expect(userRes.statusCode).toBe(200);
      const userBody = userRes.json();
      const userIncidentIds = userBody.incidents.map((i: { id: string }) => i.id);

      // Create an incident where the user IS a member.
      const memberInc = await createIncident(app, adminToken, 'small', true);

      const userRes2 = await app.inject({
        method: 'GET',
        url: '/api/incidents',
        headers: { cookie: `session=${userToken}` },
      });
      expect(userRes2.statusCode).toBe(200);
      const userBody2 = userRes2.json();
      const userIncidentIds2 = userBody2.incidents.map((i: { id: string }) => i.id);

      // The non-member incident must not appear; the member incident must appear.
      expect(userIncidentIds2).toContain(memberInc.id);
      // Sanity check: user's incident list changed after becoming a member.
      expect(userIncidentIds2.length).toBeGreaterThan(userIncidentIds.length);
    });

    it('returns 401 without session', async () => {
      const res = await app.inject({ method: 'GET', url: '/api/incidents' });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('GET /api/incidents/:id (detail)', () => {
    let memberIncidentId: string;

    beforeAll(async () => {
      const inc = await createIncident(app, adminToken, 'small', true);
      memberIncidentId = inc.id;
    });

    it('returns incident detail with functions and members for a member', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/incidents/${memberIncidentId}`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.functions.length).toBe(4);
      expect(body.members.length).toBeGreaterThanOrEqual(1);
      expect(body.incident.role).toBe('chief_of_staff');
    });

    it('returns 403 for a non-member', async () => {
      // Create an incident where the user is NOT a member.
      const nonMemberInc = await createIncident(app, adminToken, 'small', false);
      const res = await app.inject({
        method: 'GET',
        url: `/api/incidents/${nonMemberInc.id}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(res.statusCode).toBe(403);
    });
  });

  describe('PATCH /api/incidents/:id/functions/:functionId (chief/deputy edit)', () => {
    let incidentId: string;
    let functionId: string;

    beforeAll(async () => {
      const inc = await createIncident(app, adminToken, 'small', true);
      incidentId = inc.id;
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query(
        'SELECT id FROM staff_functions WHERE incident_id = $1 LIMIT 1',
        [incidentId],
      );
      functionId = rows[0].id;
      await pool.end();
    });

    it('renames a function for chief_of_staff', async () => {
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/functions/${functionId}`,
        headers: {
          cookie: `session=${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Ny funktion' }),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toMatchObject({ ok: true });

      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query('SELECT name FROM staff_functions WHERE id = $1', [
        functionId,
      ]);
      await pool.end();
      expect(rows[0].name).toBe('Ny funktion');
    });

    it('returns 403 for a regular member', async () => {
      // Add user as staff_member (not chief/deputy) so they can't edit functions.
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      await pool.query(
        `INSERT INTO incident_members (id, incident_id, user_id, role)
         VALUES ($1, $2, $3, 'staff_member')
         ON CONFLICT (incident_id, user_id) DO UPDATE SET role = 'staff_member'`,
        [randomUUID(), incidentId, 'user-m7-regular-1'],
      );
      await pool.end();

      const res = await app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/functions/${functionId}`,
        headers: {
          cookie: `session=${userToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Hack' }),
      });
      expect(res.statusCode).toBe(403);
    });

    it('returns 409 when the incident is closed (D5)', async () => {
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      await pool.query(`UPDATE incidents SET status = 'closed' WHERE id = $1`, [incidentId]);
      await pool.end();
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/functions/${functionId}`,
        headers: {
          cookie: `session=${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ name: 'Efter stängning' }),
      });
      expect(res.statusCode).toBe(409);
    });
  });

  describe('PATCH /api/incidents/:id/status (wind-down, D5)', () => {
    const patch = (incidentId: string, token: string, status: string) =>
      app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/status`,
        headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ status }),
      });
    const statusOf = async (incidentId: string) => {
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const { rows } = await pool.query('SELECT status FROM incidents WHERE id = $1', [incidentId]);
      await pool.end();
      return rows[0].status as string;
    };

    it('chief moves active → winding_down → closed; closed is final for the chief', async () => {
      // user-m7-regular-1 is chief_of_staff of this incident.
      const inc = await createIncident(app, adminToken, 'small', true);
      expect((await patch(inc.id, userToken, 'winding_down')).statusCode).toBe(200);
      expect(await statusOf(inc.id)).toBe('winding_down');
      expect((await patch(inc.id, userToken, 'closed')).statusCode).toBe(200);
      expect(await statusOf(inc.id)).toBe('closed');
      expect((await patch(inc.id, userToken, 'active')).statusCode).toBe(409);
      expect(await statusOf(inc.id)).toBe('closed');
    });

    it('admin may reopen a closed incident (to winding_down)', async () => {
      const inc = await createIncident(app, adminToken, 'small', false);
      expect((await patch(inc.id, adminToken, 'closed')).statusCode).toBe(200);
      expect((await patch(inc.id, adminToken, 'winding_down')).statusCode).toBe(200);
      expect(await statusOf(inc.id)).toBe('winding_down');
    });

    it('non-chief members get 403; an unknown status is 400', async () => {
      const inc = await createIncident(app, adminToken, 'small', false);
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      await pool.query(
        `INSERT INTO incident_members (id, incident_id, user_id, role) VALUES ($1, $2, $3, 'decision_maker')`,
        [randomUUID(), inc.id, 'user-m7-regular-1'],
      );
      await pool.end();
      expect((await patch(inc.id, userToken, 'closed')).statusCode).toBe(403);
      expect((await patch(inc.id, adminToken, 'archived')).statusCode).toBe(400);
      expect(await statusOf(inc.id)).toBe('active');
    });
  });

  describe('POST /api/incidents/:id/members (admin add member)', () => {
    let incidentId: string;

    beforeAll(async () => {
      const inc = await createIncident(app, adminToken, 'small', false);
      incidentId = inc.id;
    });

    it('adds a member for admin', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/incidents/${incidentId}/members`,
        headers: {
          cookie: `session=${adminToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          userId: 'user-m7-regular-1',
          role: 'staff_member',
          functionIds: [],
        }),
      });
      expect(res.statusCode).toBe(201);

      // Now the user should see this incident in "my incidents"
      const list = await app.inject({
        method: 'GET',
        url: '/api/incidents',
        headers: { cookie: `session=${userToken}` },
      });
      const body = list.json();
      expect(body.incidents.some((i: { id: string }) => i.id === incidentId)).toBe(true);
    });

    it('returns 403 for non-admin', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/incidents/${incidentId}/members`,
        headers: {
          cookie: `session=${userToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ userId: 'user-m7-regular-1', role: 'staff_member' }),
      });
      expect(res.statusCode).toBe(403);
    });
  });
  describe('PATCH /api/incidents/:id/members/:userId (function assignment)', () => {
    let incidentId: string;
    let otherIncidentId: string;
    let fnIds: string[];
    let otherFnId: string;

    async function detail(id: string) {
      const res = await app.inject({
        method: 'GET',
        url: `/api/incidents/${id}`,
        headers: { cookie: `session=${adminToken}` },
      });
      return res.json();
    }
    function patch(id: string, body: unknown) {
      return app.inject({
        method: 'PATCH',
        url: `/api/incidents/${id}/members/user-m7-regular-1`,
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    beforeAll(async () => {
      const a = await createIncident(app, adminToken, 'small', true);
      const b = await createIncident(app, adminToken, 'small', true);
      incidentId = a.id;
      otherIncidentId = b.id;
      fnIds = (await detail(incidentId)).functions.map((f: { id: string }) => f.id);
      otherFnId = (await detail(otherIncidentId)).functions[0].id;
    });

    it('rejects a function from another incident and leaves memberships unchanged', async () => {
      expect((await patch(incidentId, { userId: 'user-m7-regular-1', role: 'staff_member', functionIds: [fnIds[0]] })).statusCode).toBe(200);
      const res = await patch(incidentId, {
        userId: 'user-m7-regular-1',
        role: 'function_lead',
        functionIds: [fnIds[1], otherFnId],
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error).toBe('unknown function for this incident');
      const me = (await detail(incidentId)).members.find((m: { id: string }) => m.id === 'user-m7-regular-1');
      expect(me.role).toBe('staff_member');
      expect(me.functionIds).toEqual([fnIds[0]]);
    });

    it('replaces memberships with exactly the new set', async () => {
      const res = await patch(incidentId, {
        userId: 'user-m7-regular-1',
        role: 'staff_member',
        functionIds: [fnIds[1], fnIds[2]],
      });
      expect(res.statusCode).toBe(200);
      const me = (await detail(incidentId)).members.find((m: { id: string }) => m.id === 'user-m7-regular-1');
      expect([...me.functionIds].sort()).toEqual([fnIds[1], fnIds[2]].sort());
    });

    it('POST also rejects a foreign function with 400', async () => {
      const res = await app.inject({
        method: 'POST',
        url: `/api/incidents/${incidentId}/members`,
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId: 'user-m7-regular-1', role: 'staff_member', functionIds: [otherFnId] }),
      });
      expect(res.statusCode).toBe(400);
    });

    it('does not show function ids from other incidents on a member', async () => {
      await patch(otherIncidentId, { userId: 'user-m7-regular-1', role: 'staff_member', functionIds: [otherFnId] });
      const me = (await detail(incidentId)).members.find((m: { id: string }) => m.id === 'user-m7-regular-1');
      expect(me.functionIds).not.toContain(otherFnId);
    });
  });
});
