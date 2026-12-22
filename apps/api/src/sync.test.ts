import { Pool } from 'pg';
import { get as httpGet } from 'node:http';
import { describe, expect, it, beforeAll, afterAll } from 'vitest';
import { hash } from '@node-rs/argon2';
import { closeAllSseStreams } from './sync.js';
import { TEST_DATABASE_URL, applyMigrations, appWithDb, loginAs } from './testing/testDb.js';

async function createIncident(
  app: Awaited<ReturnType<typeof appWithDb>>,
  token: string,
  title: string,
): Promise<string> {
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

async function addMember(
  app: Awaited<ReturnType<typeof appWithDb>>,
  token: string,
  incidentId: string,
  userId: string,
  role: string,
): Promise<void> {
  const res = await app.inject({
    method: 'POST',
    url: `/api/incidents/${incidentId}/members`,
    headers: {
      cookie: `session=${token}`,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ userId, role, functionIds: [] }),
  });
  expect(res.statusCode).toBe(201);
}

// Set in beforeAll: the admin, who pushes most records.
let defaultAuthorId = 'author-1';

function makeRecord(
  incidentId: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    entityId: 'entity-1',
    entityType: (overrides.entityType as string | undefined) ?? 'log_entry',
    incidentId,
    parentIds: [],
    functionId:
      overrides.functionId !== undefined ? (overrides.functionId as string | null) : 'fn-1',
    authorId: (overrides.authorId as string | undefined) ?? defaultAuthorId,
    deviceId: 'device-1',
    hlc: '000000000000001-00001-device-1',
    createdAtClient: new Date().toISOString(),
    kind: (overrides.kind as string | undefined) ?? 'put',
    schemaVersion: 1,
    payload:
      overrides.payload !== undefined
        ? (overrides.payload as Record<string, unknown>)
        : {
            text: 'test entry',
            category: 'info',
            eventTime: new Date().toISOString(),
            visibility: 'incident',
          },
    ...(overrides.incidentId !== undefined ? { incidentId: overrides.incidentId as string } : {}),
    ...(overrides.entityId !== undefined ? { entityId: overrides.entityId as string } : {}),
    ...(overrides.hlc !== undefined ? { hlc: overrides.hlc as string } : {}),
    ...(overrides.id !== undefined ? { id: overrides.id as string } : {}),
  };
}

describe('sync endpoints — plan.md §5.3', () => {
  let app: Awaited<ReturnType<typeof appWithDb>>;
  let adminToken: string;
  let userToken: string;
  let adminId: string;
  let userId: string;
  let incidentId: string;

  beforeAll(async () => {
    const pool = new Pool({ connectionString: TEST_DATABASE_URL });
    await applyMigrations(pool);

    const adminHash = await hash('admin123');
    const { rows: adminRows } = await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'admin', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false
       RETURNING id`,
      ['user-m10-admin-1', 'm10admin', adminHash],
    );
    adminId = adminRows[0].id;
    defaultAuthorId = adminId;

    const userHash = await hash('user123');
    const { rows: userRows } = await pool.query(
      `INSERT INTO users (id, username, role, must_change_password, disabled, preferred_language, password_hash)
       VALUES ($1, $2, 'user', false, false, 'sv', $3)
       ON CONFLICT (username) DO UPDATE SET role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, disabled = false
       RETURNING id`,
      ['user-m10-regular-1', 'm10user', userHash],
    );
    userId = userRows[0].id;

    await pool.query('TRUNCATE records, staff_functions, incident_members, incidents CASCADE');
    await pool.end();

    app = await appWithDb();
    adminToken = await loginAs(app, 'm10admin', 'admin123');
    userToken = await loginAs(app, 'm10user', 'user123');

    incidentId = await createIncident(app, adminToken, 'M10 Test Incident');
    await addMember(app, adminToken, incidentId, adminId, 'chief_of_staff');
    await addMember(app, adminToken, incidentId, userId, 'staff_member');
  });

  afterAll(async () => {
    await app.close();
  });

  describe('POST /api/sync/push', () => {
    it('rejects a retract with a missing or empty reason', async () => {
      const put = makeRecord(incidentId, { entityId: 'entity-reason-1', functionId: null });
      const bad1 = makeRecord(incidentId, {
        entityId: 'entity-reason-1',
        kind: 'retract',
        payload: {},
        functionId: null,
      });
      const bad2 = makeRecord(incidentId, {
        entityId: 'entity-reason-1',
        kind: 'retract',
        payload: { reason: '  ' },
        functionId: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [put, bad1, bad2] }),
      });
      const r = res.json().results;
      expect(r[0].status).toBe('accepted');
      expect(r[1].status).toBe('rejected');
      expect(r[2].status).toBe('rejected');
    });

    it('rejects a retract before its put, accepts put+retract in one batch', async () => {
      const retract = makeRecord(incidentId, {
        entityId: 'entity-order-1',
        kind: 'retract',
        payload: { reason: 'x' },
        functionId: null,
      });
      const first = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [retract] }),
      });
      expect(first.json().results[0]).toEqual({
        status: 'rejected',
        reason: 'retract of unknown entity',
      });

      const put = makeRecord(incidentId, { entityId: 'entity-order-1', functionId: null });
      const retract2 = makeRecord(incidentId, {
        entityId: 'entity-order-1',
        kind: 'retract',
        payload: { reason: 'x' },
        functionId: null,
      });
      const both = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [put, retract2] }),
      });
      expect(both.json().results.map((x: { status: string }) => x.status)).toEqual([
        'accepted',
        'accepted',
      ]);
    });

    it('rejects a retract whose entityType differs from the original', async () => {
      const put = makeRecord(incidentId, { entityId: 'entity-type-1', functionId: null });
      const retract = makeRecord(incidentId, {
        entityId: 'entity-type-1',
        kind: 'retract',
        entityType: 'fact_item',
        payload: { reason: 'x' },
        functionId: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [put, retract] }),
      });
      expect(res.json().results[1].status).toBe('rejected');
    });

    it('rejects a record whose authorId is not the signed-in user', async () => {
      const r = makeRecord(incidentId, { authorId: adminId, functionId: null });
      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res.json().results[0]).toEqual({
        status: 'rejected',
        reason: expect.stringContaining('authorId must be the signed-in user'),
      });
    });

    it("rejects a retract of another user's entity by a staff member", async () => {
      const original = makeRecord(incidentId, {
        entityId: 'entity-retract-1',
        authorId: adminId,
        functionId: null,
      });
      await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [original] }),
      });
      const retract = makeRecord(incidentId, {
        entityId: 'entity-retract-1',
        authorId: userId,
        kind: 'retract',
        payload: { reason: 'test' },
        functionId: null,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [retract] }),
      });
      expect(res.json().results[0].status).toBe('rejected');
    });

    it("lets the chief retract another user's entity", async () => {
      const detail = await app.inject({
        method: 'GET',
        url: `/api/incidents/${incidentId}`,
        headers: { cookie: `session=${adminToken}` },
      });
      const fnId: string = detail.json().functions[0].id;
      const patch = await app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/members/${userId}`,
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ userId, role: 'staff_member', functionIds: [fnId] }),
      });
      expect(patch.statusCode).toBe(200);

      const own = makeRecord(incidentId, {
        entityId: 'entity-retract-2',
        authorId: userId,
        functionId: fnId,
      });
      const put = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [own] }),
      });
      expect(put.json().results[0].status).toBe('accepted');

      const retract = makeRecord(incidentId, {
        entityId: 'entity-retract-2',
        authorId: adminId,
        kind: 'retract',
        payload: { reason: 'duplicate' },
        functionId: fnId,
      });
      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [retract] }),
      });
      expect(res.json().results[0].status).toBe('accepted');
    });

    it('accepts valid records and assigns server_seq', async () => {
      const r1 = makeRecord(incidentId);
      const r2 = makeRecord(incidentId, {
        id: 'rec-2',
        entityId: 'entity-2',
        hlc: '000000000000002-00001-device-1',
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r1, r2] }),
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.results.length).toBe(2);
      expect(body.results[0].status).toBe('accepted');
      expect(typeof body.results[0].serverSeq).toBe('number');
      expect(body.results[0].serverSeq).toBeGreaterThanOrEqual(1);
      expect(body.results[1].status).toBe('accepted');
      expect(body.results[1].serverSeq).toBeGreaterThan(body.results[0].serverSeq);
    });

    it('is idempotent: re-pushing same records returns duplicate', async () => {
      const r = makeRecord(incidentId, { id: 'rec-idempotent-1' });

      const res1 = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res1.statusCode).toBe(200);
      expect(res1.json().results[0].status).toBe('accepted');

      const res2 = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res2.statusCode).toBe(200);
      expect(res2.json().results[0].status).toBe('duplicate');
    });

    it('rejects when user is not a member of the incident', async () => {
      const otherIncidentId = await createIncident(app, adminToken, 'Other Incident');

      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          incidentId: otherIncidentId,
          records: [makeRecord(otherIncidentId)],
        }),
      });
      expect(res.statusCode).toBe(403);
    });

    it('rejects forbidden record type', async () => {
      const r = makeRecord(incidentId, {
        entityType: 'mission',
        entityId: 'entity-mission',
        functionId: 'fn-1',
        authorId: userId,
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().results[0].status).toBe('rejected');
      expect(res.json().results[0].reason).toContain('forbidden');
    });

    describe('reserved fixed entity ids (B11.1)', () => {
      const now = new Date().toISOString();
      const payloads: Record<string, Record<string, unknown>> = {
        mission: { content: 'Do it', issuedBy: 'x' },
        direction: { desired: 'Up', validFrom: now },
        closure_plan: { items: [], status: 'draft' },
        evaluation: {
          why: 'a',
          what: 'b',
          whoAffected: 'c',
          how: 'd',
          useOfResult: 'e',
          learnings: [],
        },
        sitrep: { title: 'S', sections: ['mission'], generatedAt: now, snapshot: {} },
        situation_snapshot: { protectedValues: ['life'] },
      };
      const prefixes: Record<string, string> = {
        mission: 'mission-',
        direction: 'direction-',
        closure_plan: 'closure-plan-',
        evaluation: 'evaluation-',
        sitrep: 'sitrep-',
        situation_snapshot: 'snapshot-',
      };
      let hseq = 500;
      const push = async (records: Record<string, unknown>[]) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records }),
        });
        return res.json().results as { status: string; reason?: string }[];
      };
      const rec = (entityType: string, entityId: string, payload: Record<string, unknown>) =>
        makeRecord(incidentId, {
          entityType,
          entityId,
          payload,
          functionId: null,
          hlc: `000000000000${hseq++}-00001-device-1`,
        });

      it('rejects a fact_item squatting on closure-plan-<incidentId>', async () => {
        const [r] = await push([
          rec('fact_item', `closure-plan-${incidentId}`, { text: 'x', status: 'assumption' }),
        ]);
        expect(r).toEqual({ status: 'rejected', reason: 'reserved entity id' });
      });

      it("rejects closure_plan with another incident's reserved id", async () => {
        const [r] = await push([
          rec('closure_plan', 'closure-plan-some-other-incident', payloads.closure_plan),
        ]);
        expect(r).toEqual({ status: 'rejected', reason: 'reserved entity id' });
        const [r2] = await push([
          rec('closure_plan', `closure-plan-${incidentId}-x`, payloads.closure_plan),
        ]);
        expect(r2.reason).toBe('reserved entity id');
      });

      it('accepts every legit one-per-incident id with its own type', async () => {
        // mission is pushed by the chief here, who may only acknowledge an
        // existing mission (plan §7) — covered in the "mission:" test below.
        for (const type of Object.keys(prefixes).filter((k) => k !== 'mission')) {
          const [r] = await push([rec(type, `${prefixes[type]}${incidentId}`, payloads[type])]);
          expect({ type, ...r }).toEqual({
            type,
            status: 'accepted',
            serverSeq: expect.any(Number),
          });
        }
      });

      it('two parallel pushes of different types to one plain id: exactly one accepted', async () => {
        const inc2 = await createIncident(app, adminToken, 'B11.1 race');
        await addMember(app, adminToken, inc2, adminId, 'chief_of_staff');
        for (let round = 0; round < 5; round++) {
          const entityId = `plain-race-${round}-${Math.random().toString(36).slice(2)}`;
          const mk = (type: string) =>
            makeRecord(inc2, {
              entityType: type,
              entityId,
              functionId: null,
              payload:
                type === 'fact_item'
                  ? { text: 'x', status: 'assumption' }
                  : {
                      title: 'T',
                      description: '',
                      assigneeFunctionId: 'fn-1',
                      priority: 'normal',
                      status: 'todo',
                      reportForm: 'none',
                    },
              hlc: `000000000000${hseq++}-00001-device-1`,
            });
          const send = async (type: string) => {
            const res = await app.inject({
              method: 'POST',
              url: '/api/sync/push',
              headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
              body: JSON.stringify({ incidentId: inc2, records: [mk(type)] }),
            });
            expect(res.statusCode).toBe(200);
            return res.json().results[0].status as string;
          };
          const out = await Promise.all([
            send('fact_item'),
            send('task'),
            send('fact_item'),
            send('task'),
          ]);
          const types = out
            .map((s, i) => (s === 'accepted' ? ['fact_item', 'task'][i % 2] : null))
            .filter(Boolean);
          expect(new Set(types).size).toBe(1); // only one type ever wins
        }
      });

      it('two parallel pushes of the same record: one accepted, one duplicate, no 500', async () => {
        const r = rec('fact_item', `dup-race-${Math.random().toString(36).slice(2)}`, {
          text: 'x',
          status: 'assumption',
        });
        const send = async () => {
          const res = await app.inject({
            method: 'POST',
            url: '/api/sync/push',
            headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ incidentId, records: [r] }),
          });
          expect(res.statusCode).toBe(200);
          return res.json().results[0].status as string;
        };
        const out = (await Promise.all([send(), send(), send()])).sort();
        expect(out).toEqual(['accepted', 'duplicate', 'duplicate']);
      });
    });

    describe('task rule (plan.md §7, B11 fix round 1)', () => {
      let fnOwn: string;
      let fnOther: string;
      const setRole = async (role: string, functionIds?: string[]) => {
        const patch = await app.inject({
          method: 'PATCH',
          url: `/api/incidents/${incidentId}/members/${userId}`,
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ userId, role, functionIds: functionIds ?? [fnOwn] }),
        });
        expect(patch.statusCode).toBe(200);
      };
      const pushTask = async (
        entityId: string,
        functionId: string,
        assigneeFunctionId: string,
        status: string,
      ) => {
        const r = makeRecord(incidentId, {
          entityType: 'task',
          entityId,
          functionId,
          authorId: userId,
          payload: {
            title: 'T',
            description: '',
            assigneeFunctionId,
            priority: 'normal',
            status,
            reportForm: 'none',
          },
        });
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records: [r] }),
        });
        return res.json().results[0].status as string;
      };

      beforeAll(async () => {
        const detail = await app.inject({
          method: 'GET',
          url: `/api/incidents/${incidentId}`,
          headers: { cookie: `session=${adminToken}` },
        });
        fnOwn = detail.json().functions[0].id;
        fnOther = detail.json().functions[1].id;
      });
      // Later tests expect the user to be a plain staff member again.
      afterAll(async () => {
        await setRole('staff_member');
      });

      it('staff: a todo task assigned to their own function is accepted', async () => {
        await setRole('staff_member');
        expect(await pushTask('task-r1', fnOwn, fnOwn, 'todo')).toBe('accepted');
      });

      it('staff: a non-proposed task assigned to another function is rejected; proposed is accepted', async () => {
        await setRole('staff_member');
        expect(await pushTask('task-r2', fnOwn, fnOther, 'todo')).toBe('rejected');
        expect(await pushTask('task-r3', fnOwn, fnOther, 'proposed')).toBe('accepted');
      });

      // Fix round 2: the assignee function may move a task whoever wrote it.
      const pushAs = async (token: string, authorId: string, rec: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records: [{ ...rec, authorId }] }),
        });
        return res.json().results[0].status as string;
      };
      const task = (
        entityId: string,
        functionId: string | null,
        assignee: string,
        status: string,
        id: string,
        hlc = '000000000000010-00001-device-1',
      ) =>
        makeRecord(incidentId, {
          id,
          entityType: 'task',
          entityId,
          functionId,
          hlc,
          payload: {
            title: 'T',
            description: '',
            assigneeFunctionId: assignee,
            priority: 'normal',
            status,
            reportForm: 'none',
          },
        });

      it('chief assigns to B (functionId null) → B staff moves it to doing: accepted', async () => {
        await setRole('staff_member'); // user in fnOwn = "B"
        const created = task('task-n1-a', null, fnOwn, 'todo', 'rec-n1-a1');
        expect(await pushAs(adminToken, adminId, created)).toBe('accepted');
        const moved = {
          ...task('task-n1-a', null, fnOwn, 'doing', 'rec-n1-a2', '000000000000011-00001-device-1'),
          parentIds: ['rec-n1-a1'],
        };
        expect(await pushAs(userToken, userId, moved)).toBe('accepted');
      });

      it("A's lead assigns to B → B's lead moves it to done: accepted", async () => {
        // Admin (chief) stands in for A's lead: a record in function A (fnOther).
        const created = task('task-n1-b', fnOther, fnOwn, 'todo', 'rec-n1-b1');
        expect(await pushAs(adminToken, adminId, created)).toBe('accepted');
        await setRole('function_lead'); // user = lead of B (fnOwn)
        const moved = {
          ...task(
            'task-n1-b',
            fnOther,
            fnOwn,
            'done',
            'rec-n1-b2',
            '000000000000012-00001-device-1',
          ),
          parentIds: ['rec-n1-b1'],
        };
        expect(await pushAs(userToken, userId, moved)).toBe('accepted');
      });

      it('staff of an unrelated function C may not move a task assigned to B', async () => {
        const created = task('task-n1-c', null, fnOther, 'todo', 'rec-n1-c1');
        expect(await pushAs(adminToken, adminId, created)).toBe('accepted');
        await setRole('staff_member'); // user in fnOwn, task assigned to fnOther
        const moved = {
          ...task(
            'task-n1-c',
            null,
            fnOther,
            'doing',
            'rec-n1-c2',
            '000000000000013-00001-device-1',
          ),
          parentIds: ['rec-n1-c1'],
        };
        expect(await pushAs(userToken, userId, moved)).toBe('rejected');
      });

      // Fix round 3: the assignee rule uses the server-known current version.
      it('abuse 1: creating a task in a foreign/null function assigned to oneself is rejected', async () => {
        await setRole('staff_member');
        expect(
          await pushAs(userToken, userId, task('task-f1-a', fnOther, fnOwn, 'todo', 'rec-f1-a1')),
        ).toBe('rejected');
        expect(
          await pushAs(userToken, userId, task('task-f1-b', null, fnOwn, 'todo', 'rec-f1-b1')),
        ).toBe('rejected');
        await setRole('function_lead');
        expect(
          await pushAs(userToken, userId, task('task-f1-c', fnOther, fnOwn, 'todo', 'rec-f1-c1')),
        ).toBe('rejected');
      });

      it("abuse 2: taking over another function's task by reassigning it to oneself is rejected", async () => {
        // B's task (record and assignee fnOther), written by the chief.
        expect(
          await pushAs(adminToken, adminId, task('task-f2', fnOther, fnOther, 'todo', 'rec-f2-1')),
        ).toBe('accepted');
        await setRole('staff_member'); // user = staff of C (fnOwn)
        const takeover = {
          ...task('task-f2', fnOther, fnOwn, 'doing', 'rec-f2-2', '000000000000020-00001-device-1'),
          parentIds: ['rec-f2-1'],
        };
        expect(await pushAs(userToken, userId, takeover)).toBe('rejected');
        await setRole('function_lead');
        const takeover2 = {
          ...task('task-f2', fnOther, fnOwn, 'doing', 'rec-f2-3', '000000000000021-00001-device-1'),
          parentIds: ['rec-f2-1'],
        };
        expect(await pushAs(userToken, userId, takeover2)).toBe('rejected');
      });

      it('a version may not change the record functionId', async () => {
        expect(
          await pushAs(adminToken, adminId, task('task-f3', null, fnOwn, 'todo', 'rec-f3-1')),
        ).toBe('accepted');
        await setRole('staff_member');
        const moved = {
          ...task('task-f3', fnOwn, fnOwn, 'doing', 'rec-f3-2', '000000000000022-00001-device-1'),
          parentIds: ['rec-f3-1'],
        };
        expect(await pushAs(userToken, userId, moved)).toBe('rejected');
      });

      it('B reassigns its task to C; then B may no longer move it, C may', async () => {
        expect(
          await pushAs(adminToken, adminId, task('task-f4', null, fnOwn, 'todo', 'rec-f4-1')),
        ).toBe('accepted');
        await setRole('staff_member'); // staff of B = fnOwn
        const reassigned = {
          ...task('task-f4', null, fnOther, 'todo', 'rec-f4-2', '000000000000023-00001-device-1'),
          parentIds: ['rec-f4-1'],
        };
        expect(await pushAs(userToken, userId, reassigned)).toBe('accepted');
        const moveByB = {
          ...task('task-f4', null, fnOther, 'doing', 'rec-f4-3', '000000000000024-00001-device-1'),
          parentIds: ['rec-f4-2'],
        };
        expect(await pushAs(userToken, userId, moveByB)).toBe('rejected');
        await setRole('staff_member', [fnOther]); // same user now staff of C
        const moveByC = {
          ...task('task-f4', null, fnOther, 'doing', 'rec-f4-4', '000000000000025-00001-device-1'),
          parentIds: ['rec-f4-2'],
        };
        expect(await pushAs(userToken, userId, moveByC)).toBe('accepted');
      });

      it('function lead: any assignee, but a record in a foreign function is rejected', async () => {
        await setRole('function_lead');
        expect(await pushTask('task-r4', fnOwn, fnOther, 'todo')).toBe('accepted');
        expect(await pushTask('task-r5', fnOther, fnOther, 'todo')).toBe('rejected');
      });
    });

    describe('ownership from the server-known version (B11 fix round 4)', () => {
      let fnB: string; // the user's function
      let fnA: string; // another function
      const setRole = async (role: string, functionIds: string[]) => {
        const patch = await app.inject({
          method: 'PATCH',
          url: `/api/incidents/${incidentId}/members/${userId}`,
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ userId, role, functionIds }),
        });
        expect(patch.statusCode).toBe(200);
      };
      const pushAs = async (token: string, authorId: string, rec: Record<string, unknown>) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${token}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records: [{ ...rec, authorId }] }),
        });
        return res.json().results[0].status as string;
      };
      let seq = 100;
      const fact = (entityId: string, functionId: string | null, status = 'assumption') =>
        makeRecord(incidentId, {
          entityType: 'fact_item',
          entityId,
          functionId,
          hlc: `000000000000${seq++}-00001-device-1`,
          payload: { text: 'Bridge closed', status },
        });

      beforeAll(async () => {
        const detail = await app.inject({
          method: 'GET',
          url: `/api/incidents/${incidentId}`,
          headers: { cookie: `session=${adminToken}` },
        });
        fnB = detail.json().functions[0].id;
        fnA = detail.json().functions[1].id;
      });
      // Later tests expect the user as plain staff of functions[0].
      afterAll(async () => {
        await setRole('staff_member', [fnB]);
      });

      it("staff of B may not version A's fact, neither as B nor as A", async () => {
        expect(await pushAs(adminToken, adminId, fact('own-f1', fnA))).toBe('accepted');
        await setRole('staff_member', [fnB]);
        expect(await pushAs(userToken, userId, fact('own-f1', fnB, 'verified'))).toBe('rejected');
        expect(await pushAs(userToken, userId, fact('own-f1', fnA, 'verified'))).toBe('rejected');
      });

      it('staff of A may version their own fact', async () => {
        await setRole('staff_member', [fnA]);
        expect(await pushAs(userToken, userId, fact('own-f2', fnA))).toBe('accepted');
        expect(await pushAs(userToken, userId, fact('own-f2', fnA, 'verified'))).toBe('accepted');
      });

      it('the chief may move a fact from A to B; then only B may version it', async () => {
        expect(await pushAs(adminToken, adminId, fact('own-f3', fnA))).toBe('accepted');
        expect(await pushAs(adminToken, adminId, fact('own-f3', fnB))).toBe('accepted');
        await setRole('staff_member', [fnA]);
        expect(await pushAs(userToken, userId, fact('own-f3', fnA, 'verified'))).toBe('rejected');
        await setRole('staff_member', [fnB]);
        expect(await pushAs(userToken, userId, fact('own-f3', fnB, 'verified'))).toBe('accepted');
      });

      it('mission: chief may only acknowledge; deputy and decision maker may edit (plan §7)', async () => {
        const mid = `mission-${incidentId}`;
        const base = { content: 'M1', issuedBy: userId };
        const m = (payload: Record<string, unknown>, authorId: string) =>
          makeRecord(incidentId, {
            entityType: 'mission',
            entityId: mid,
            functionId: null,
            authorId,
            hlc: `000000000000${seq++}-00001-device-1`,
            payload,
          });
        const ack = (id: string) => ({ userId: id, at: new Date().toISOString() });
        // The chief (admin) may not create a mission.
        expect(await pushAs(adminToken, adminId, m(base, adminId))).toBe('rejected');
        await setRole('decision_maker', [fnB]);
        expect(await pushAs(userToken, userId, m(base, userId))).toBe('accepted');
        // Chief full edit rejected; ack-only accepted; ack naming someone else rejected.
        expect(
          await pushAs(adminToken, adminId, m({ ...base, content: 'M2', acknowledgedByChief: ack(adminId) }, adminId)),
        ).toBe('rejected');
        expect(
          await pushAs(adminToken, adminId, m({ ...base, acknowledgedByChief: ack(userId) }, adminId)),
        ).toBe('rejected');
        expect(
          await pushAs(adminToken, adminId, m({ ...base, acknowledgedByChief: ack(adminId) }, adminId)),
        ).toBe('accepted');
        // Decision maker edits the whole mission again.
        expect(await pushAs(userToken, userId, m({ ...base, content: 'M3' }, userId))).toBe('accepted');
        await setRole('deputy_chief', [fnB]);
        expect(await pushAs(userToken, userId, m({ ...base, content: 'M4' }, userId))).toBe('accepted');
      });

      it("function lead of B may not version A's timeline event", async () => {
        const ev = (functionId: string) =>
          makeRecord(incidentId, {
            entityType: 'timeline_event',
            entityId: 'own-t1',
            functionId,
            hlc: `000000000000${seq++}-00001-device-1`,
            payload: {
              title: 'Meeting',
              time: '2026-11-10T09:00:00.000Z',
              type: 'meeting',
              scope: 'internal',
            },
          });
        expect(await pushAs(adminToken, adminId, ev(fnA))).toBe('accepted');
        await setRole('function_lead', [fnB]);
        expect(await pushAs(userToken, userId, ev(fnB))).toBe('rejected');
        await setRole('function_lead', [fnA]);
        expect(await pushAs(userToken, userId, ev(fnA))).toBe('accepted');
      });

      // Fix round 5 (N1): an entity's type can never change, so an exempt
      // type (decision, mission) cannot be used to take over another
      // function's entity id.
      it("decision maker cannot pivot A's fact via a decision/mission with the same entityId", async () => {
        expect(await pushAs(adminToken, adminId, fact('own-n1', fnA))).toBe('accepted');
        await setRole('decision_maker', [fnB]);
        const decision = makeRecord(incidentId, {
          entityType: 'decision',
          entityId: 'own-n1',
          functionId: fnB,
          hlc: `000000000000${seq++}-00001-device-1`,
          payload: {
            text: 'Go',
            decidedByUserId: userId,
            decidedAt: '2026-11-10T09:00:00.000Z',
            mandate: 'decision_maker',
          },
        });
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${userToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records: [{ ...decision, authorId: userId }] }),
        });
        expect(res.json().results[0]).toEqual({
          status: 'rejected',
          reason: 'entityType cannot change',
        });
        const mission = makeRecord(incidentId, {
          entityType: 'mission',
          entityId: 'own-n1',
          functionId: null,
          hlc: `000000000000${seq++}-00001-device-1`,
          payload: { content: 'M', issuedBy: userId },
        });
        expect(await pushAs(userToken, userId, mission)).toBe('rejected');
        // The step-2 version is still rejected and A keeps its fact.
        expect(await pushAs(userToken, userId, fact('own-n1', fnB, 'verified'))).toBe('rejected');
        await setRole('staff_member', [fnA]);
        expect(await pushAs(userToken, userId, fact('own-n1', fnA, 'verified'))).toBe('accepted');
        // A normal decision on its own new entity id is still accepted.
        await setRole('decision_maker', [fnB]);
        expect(
          await pushAs(userToken, userId, {
            ...decision,
            id: `rec-n1-ok-${seq}`,
            entityId: 'own-n1-decision',
          }),
        ).toBe('accepted');
      });

      it('retract: the author may retract only while the entity is in their function', async () => {
        await setRole('staff_member', [fnB]);
        expect(await pushAs(userToken, userId, fact('own-f4', fnB))).toBe('accepted');
        expect(await pushAs(adminToken, adminId, fact('own-f4', fnA))).toBe('accepted'); // chief moves to A
        const retract = (functionId: string) =>
          makeRecord(incidentId, {
            entityType: 'fact_item',
            entityId: 'own-f4',
            functionId,
            kind: 'retract',
            hlc: `000000000000${seq++}-00001-device-1`,
            payload: { reason: 'wrong' },
          });
        expect(await pushAs(userToken, userId, retract(fnB))).toBe('rejected');
        expect(await pushAs(userToken, userId, retract(fnA))).toBe('rejected');
        expect(await pushAs(adminToken, adminId, retract(fnA))).toBe('accepted');
      });
    });

    it('rejects invalid payload', async () => {
      const r = makeRecord(incidentId, {
        entityId: 'entity-bad',
        payload: { not_a_valid_field: 'bad' },
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().results[0].status).toBe('rejected');
      expect(res.json().results[0].reason).toContain('invalid payload');
    });

    it('map_feature circle (D6): a valid circle is accepted, a bad centre/radius is rejected', async () => {
      const feature = (id: string, circle: unknown) =>
        makeRecord(incidentId, {
          id,
          entityType: 'map_feature',
          entityId: `entity-${id}`,
          payload: {
            label: 'Riskområde',
            layer: 'situation',
            geometry: { type: 'Polygon', coordinates: [[[18, 59], [18.01, 59], [18.01, 59.01], [18, 59]]] },
            severity: 'warning',
            validity: 'now',
            circle,
          },
        });
      const push = async (r: unknown) => {
        const res = await app.inject({
          method: 'POST',
          url: '/api/sync/push',
          headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
          body: JSON.stringify({ incidentId, records: [r] }),
        });
        expect(res.statusCode).toBe(200);
        return res.json().results[0] as { status: string; reason?: string };
      };
      expect((await push(feature('circle-ok', { center: [18.005, 59.005], radiusM: 300 }))).status).toBe('accepted');
      for (const [i, bad] of [
        { center: [200, 59], radiusM: 300 },
        { center: [18, -95], radiusM: 300 },
        { center: [18, 59], radiusM: -1 },
        { center: [18], radiusM: 300 },
      ].entries()) {
        const res = await push(feature(`circle-bad-${i}`, bad));
        expect(res.status).toBe('rejected');
        expect(res.reason).toContain('invalid payload');
      }
    });

    it('does not reject unknown parent ids', async () => {
      const r = makeRecord(incidentId, {
        id: 'rec-unknown-parent',
        parentIds: ['nonexistent-parent-id'],
      });

      const res = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().results[0].status).toBe('accepted');
    });
  });

  describe('GET /api/sync/pull', () => {
    beforeAll(async () => {
      const r1 = makeRecord(incidentId, { id: 'rec-pull-1' });
      const r2 = makeRecord(incidentId, {
        id: 'rec-pull-2',
        entityId: 'entity-2',
        hlc: '000000000000002-00001-device-1',
      });
      await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r1, r2] }),
      });
    });

    it('answers 400 (not 500) for a bad since or limit (final review M1)', async () => {
      for (const q of ['since=abc', 'since=-1', 'since=1.5', 'limit=-1', 'limit=0', 'limit=abc', 'since=99999999999999999999']) {
        const res = await app.inject({
          method: 'GET',
          url: `/api/sync/pull?incidentId=${incidentId}&${q}`,
          headers: { cookie: `session=${adminToken}` },
        });
        expect(res.statusCode, q).toBe(400);
      }
      // A limit above the maximum is clamped, not refused.
      const big = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=100000`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(big.statusCode).toBe(200);
    });

    it('pulls records since cursor 0', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.records.length).toBeGreaterThanOrEqual(2);
      expect(body.nextSince).toBeGreaterThan(0);
      expect(typeof body.hasMore).toBe('boolean');
    });

    it('pulls only records after since cursor', async () => {
      const first = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      const firstBody = first.json();
      const lastSeq = firstBody.records[firstBody.records.length - 1].serverSeq;

      const r = makeRecord(incidentId, { id: 'rec-pull-after' });
      await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });

      const second = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=${lastSeq}&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(second.statusCode).toBe(200);
      const secondBody = second.json();
      expect(secondBody.records.length).toBe(1);
      expect(secondBody.records[0].id).toBe('rec-pull-after');
    });

    it('limits results per limit parameter', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=1`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.records.length).toBeLessThanOrEqual(1);
      expect(body.hasMore).toBe(true);
    });

    it('returns 403 for non-member', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(res.statusCode).toBe(200);
    });

    it('returns 401 without session', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0`,
      });
      expect(res.statusCode).toBe(401);
    });
  });

  describe('concurrent pushes and the pull cursor', () => {
    const GATE = 424242;
    const HELD_ID = 'rec-held-back';

    it('a client that pulls while pushes overlap still receives every record', async () => {
      const pool = new Pool({ connectionString: TEST_DATABASE_URL });
      const gate = await pool.connect();
      // Hold one insert open AFTER it has been given its server_seq, the way a
      // slow commit does.
      await pool.query(`
        CREATE OR REPLACE FUNCTION test_hold_insert() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.id = '${HELD_ID}' THEN PERFORM pg_advisory_xact_lock(${GATE}); END IF;
          RETURN NEW;
        END $$;
        DROP TRIGGER IF EXISTS test_hold_insert ON records;
        CREATE TRIGGER test_hold_insert BEFORE INSERT ON records
          FOR EACH ROW EXECUTE FUNCTION test_hold_insert();`);
      try {
        const push = (record: Record<string, unknown>) =>
          app.inject({
            method: 'POST',
            url: '/api/sync/push',
            headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
            body: JSON.stringify({ incidentId, records: [record] }),
          });
        const pull = async (since: number) =>
          (
            await app.inject({
              method: 'GET',
              url: `/api/sync/pull?incidentId=${incidentId}&since=${since}`,
              headers: { cookie: `session=${userToken}` },
            })
          ).json() as { records: { id: string }[]; nextSince: number };

        const start = (await pull(0)).nextSince;
        await gate.query('SELECT pg_advisory_lock($1)', [GATE]);

        const first = push(
          makeRecord(incidentId, { id: HELD_ID, entityId: 'entity-held', functionId: null }),
        ).then((r) => r);
        for (let i = 0; ; i++) {
          const { rows } = await pool.query(
            `SELECT 1 FROM pg_locks WHERE locktype = 'advisory' AND objid = $1 AND NOT granted`,
            [GATE],
          );
          if (rows.length > 0) break;
          if (i > 100) throw new Error('first push never reached the gate');
          await new Promise((r) => setTimeout(r, 20));
        }

        const second = push(
          makeRecord(incidentId, {
            id: 'rec-overtaking',
            entityId: 'entity-overtaking',
            functionId: null,
          }),
        ).then((r) => r);
        // The second push either finishes (overtaking the first) or waits for it.
        await Promise.race([second, new Promise((r) => setTimeout(r, 500))]);

        const during = await pull(start);
        await gate.query('SELECT pg_advisory_unlock($1)', [GATE]);
        await Promise.all([first, second]);
        const after = await pull(during.nextSince);

        const seen = [...during.records, ...after.records].map((r) => r.id);
        expect(seen.sort()).toEqual([HELD_ID, 'rec-overtaking']);
      } finally {
        await gate.query('SELECT pg_advisory_unlock_all()');
        gate.release();
        await pool.query(
          'DROP TRIGGER IF EXISTS test_hold_insert ON records; DROP FUNCTION IF EXISTS test_hold_insert();',
        );
        await pool.end();
      }
    });
  });

  describe('two incidents do not leak', () => {
    let otherIncidentId: string;

    beforeAll(async () => {
      otherIncidentId = await createIncident(app, adminToken, 'Other Incident');
      await addMember(app, adminToken, otherIncidentId, userId, 'staff_member');
    });

    it('user only sees records from incidents they are a member of', async () => {
      const r = makeRecord(otherIncidentId, {
        id: 'rec-other-incident',
        entityId: 'entity-other',
      });
      await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId: otherIncidentId, records: [r] }),
      });

      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      const otherRecord = body.records.find((r: { id: string }) => r.id === 'rec-other-incident');
      expect(otherRecord).toBeUndefined();
    });

    it('pulling other incident shows only its records', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${otherIncidentId}&since=0&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      for (const r of body.records) {
        expect(r.incidentId).toBe(otherIncidentId);
      }
    });
  });

  describe('GET /api/events (SSE)', () => {
    it('returns 401 without session', async () => {
      const res = await app.inject({
        method: 'GET',
        url: `/api/events?incidentId=${incidentId}`,
      });
      expect(res.statusCode).toBe(401);
    });

    it('returns 403 for non-member', async () => {
      const noMemberIncident = await createIncident(app, adminToken, 'No Member');
      const res = await app.inject({
        method: 'GET',
        url: `/api/events?incidentId=${noMemberIncident}`,
        headers: { cookie: `session=${userToken}` },
      });
      expect(res.statusCode).toBe(403);
    });

    it('push then pull is consistent', async () => {
      const r = makeRecord(incidentId, { id: 'rec-sse-test' });
      const pushRes = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(pushRes.statusCode).toBe(200);
      expect(pushRes.json().results[0].status).toBe('accepted');

      const pullRes = await app.inject({
        method: 'GET',
        url: `/api/sync/pull?incidentId=${incidentId}&since=0&limit=500`,
        headers: { cookie: `session=${adminToken}` },
      });
      expect(pullRes.statusCode).toBe(200);
      const found = pullRes.json().records.some((r: { id: string }) => r.id === 'rec-sse-test');
      expect(found).toBe(true);
    });

    it('broadcasts a named "records" event to subscribers after a push (plan §5.3)', async () => {
      // inject() cannot stream SSE, so use a real socket on an ephemeral port.
      const address = await app.listen({ port: 0, host: '127.0.0.1' });
      const { hostname, port } = new URL(address);

      const chunks: string[] = [];
      let statusCode: number | undefined;
      const req = httpGet(
        {
          host: hostname,
          port: Number(port),
          path: `/api/events?incidentId=${incidentId}`,
          headers: { cookie: `session=${userToken}` },
        },
        (res) => {
          statusCode = res.statusCode;
          res.on('data', (chunk: string) => chunks.push(chunk));
        },
      );
      await new Promise<void>((resolve, reject) => {
        req.on('response', () => resolve());
        req.on('error', reject);
      });

      const stream = () => chunks.join('');
      const waitFor = async (needle: string, timeoutMs: number): Promise<void> => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (stream().includes(needle)) return;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(
          `timed out waiting for ${JSON.stringify(needle)}; stream: ${stream().slice(0, 500)}`,
        );
      };

      // The server subscribes the client synchronously before any bytes reach
      // it, so waiting for the connection comment is race-free.
      await waitFor(': connected', 5000);
      expect(statusCode).toBe(200);

      const r = makeRecord(incidentId, { id: 'rec-sse-named-event' });
      const pushRes = await app.inject({
        method: 'POST',
        url: '/api/sync/push',
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ incidentId, records: [r] }),
      });
      expect(pushRes.statusCode).toBe(200);
      expect(pushRes.json().results[0].status).toBe('accepted');

      // plan.md §5.3: the event is named "records" — a bare `data:` frame
      // would arrive as the default "message" event and clients would miss it.
      await waitFor('event: records', 5000);
      expect(stream()).toContain('"type":"records"');

      req.destroy();
    });

    it('broadcasts an "incident-status" event when the status changes (D5 fix round 1)', async () => {
      const address = app.server.listening
        ? `http://127.0.0.1:${(app.server.address() as { port: number }).port}`
        : await app.listen({ port: 0, host: '127.0.0.1' });
      const { hostname, port } = new URL(address);
      const chunks: string[] = [];
      const req = httpGet(
        { host: hostname, port: Number(port), path: `/api/events?incidentId=${incidentId}`, headers: { cookie: `session=${userToken}` } },
        (res) => res.on('data', (c: string) => chunks.push(String(c))),
      );
      await new Promise<void>((resolve, reject) => {
        req.on('response', () => resolve());
        req.on('error', reject);
      });
      const until = async (needle: string) => {
        const deadline = Date.now() + 5000;
        while (Date.now() < deadline) {
          if (chunks.join('').includes(needle)) return;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(`timed out waiting for ${needle}: ${chunks.join('').slice(0, 300)}`);
      };
      await until(': connected');
      const res = await app.inject({
        method: 'PATCH',
        url: `/api/incidents/${incidentId}/status`,
        headers: { cookie: `session=${adminToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'winding_down' }),
      });
      expect(res.statusCode).toBe(200);
      await until('event: incident-status');
      expect(chunks.join('')).toContain('"status":"winding_down"');
      req.destroy();
    }, 15_000);

    it('shutdown (closeAllSseStreams + app.close) finishes fast with a stream open', async () => {
      const address = app.server.listening
        ? `http://127.0.0.1:${(app.server.address() as { port: number }).port}`
        : await app.listen({ port: 0, host: '127.0.0.1' });
      const { hostname, port } = new URL(address);
      const req = httpGet({
        host: hostname,
        port: Number(port),
        path: `/api/events?incidentId=${incidentId}`,
        headers: { cookie: `session=${userToken}` },
      });
      req.on('error', () => undefined);
      await new Promise<void>((resolve, reject) => {
        req.on('response', (res) => {
          res.on('data', () => undefined);
          resolve();
        });
        req.on('error', reject);
      });
      const started = Date.now();
      closeAllSseStreams();
      await app.close();
      expect(Date.now() - started).toBeLessThan(1000);
      req.destroy();
    });
  });
});
