// Client local store tests — plan.md §5.3 / M11
//
// Mock Dexie class — used as globalThis.__TEST_DEXIE__ override.
// The shared implementation lives in testMockDexie.ts.

import './testMockDexie.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';

// Set the test override before importing LocalStore
import { LocalStore } from './localStore.js';
import type { RecordEnvelope } from '@stabsstod/shared';

const INCIDENT = 'incident-1';

function makeRecord(
  overrides: Record<string, unknown> = {},
): RecordEnvelope {
  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    entityId: 'entity-1',
    entityType: 'log_entry',
    incidentId: INCIDENT,
    parentIds: [],
    functionId: 'fn-1',
    authorId: 'author-1',
    deviceId: 'device-1',
    hlc: '000000000000001-00001-device-1',
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload: {
      text: 'test entry',
      category: 'info',
      eventTime: new Date().toISOString(),
      visibility: 'incident',
    },
    ...overrides,
  };
}

describe('LocalStore — add/read', () => {
  let store: LocalStore;

  beforeEach(() => {
    store = new LocalStore({ userId: 'user-1' });
  });

  afterEach(async () => {
    await store.close();
  });

  it('addLocalRecord writes to records and outbox', async () => {
    const record = makeRecord();
    await store.addLocalRecord(record);

    const records = await store.getRecordsByIncident(INCIDENT);
    expect(records.length).toBe(1);
    expect(records[0].id).toBe(record.id);
    expect(records[0].entityId).toBe(record.entityId);

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].id).toBe(record.id);
    expect(outbox[0].status).toBe('pending');
  });

  it('refuses a record the server would reject as an invalid payload (D5)', async () => {
    const bad = makeRecord({ payload: { category: 'info' } }); // no text
    await expect(store.addLocalRecord(bad)).rejects.toThrow(/invalid payload for log_entry/);
    expect(await store.getRecordsByIncident(INCIDENT)).toEqual([]);
    expect(await store.getOutbox()).toEqual([]);
    const badRetract = makeRecord({ kind: 'retract', payload: { reason: '' } });
    await expect(store.addLocalRecord(badRetract)).rejects.toThrow(/invalid payload/);
  });

  it('ingestRemoteRecords stores records', async () => {
    const r1 = makeRecord({ id: 'rec-1' });
    const r2 = makeRecord({ id: 'rec-2', entityId: 'entity-2' });
    await store.ingestRemoteRecords([r1, r2]);

    const all = await store.getRecordsByIncident(INCIDENT);
    expect(all.length).toBe(2);
    expect(all.map((r: RecordEnvelope) => r.id).sort()).toEqual([
      'rec-1',
      'rec-2',
    ].sort());
  });

  it('getEntity returns materialized entity state', async () => {
    const r1 = makeRecord({ id: 'rec-1', entityId: 'entity-1' });
    const r2 = makeRecord({ id: 'rec-2', entityId: 'entity-1', parentIds: ['rec-1'] });
    await store.ingestRemoteRecords([r1, r2]);

    const entity = await store.getEntity('entity-1');
    expect(entity).toBeDefined();
    expect(entity!.entityId).toBe('entity-1');
    expect(entity!.current!.id).toBe('rec-2');
    expect(entity!.conflict).toBe(false);
  });

  it('getEntity returns undefined for unknown entity', async () => {
    const entity = await store.getEntity('nonexistent');
    expect(entity).toBeUndefined();
  });
});

describe('LocalStore — conflict detection', () => {
  let store: LocalStore;

  beforeEach(() => {
    store = new LocalStore({ userId: 'user-1' });
  });

  afterEach(async () => {
    await store.close();
  });

  it('two concurrent heads produce conflict=true', async () => {
    const r1 = makeRecord({ id: 'rec-1', entityId: 'entity-conflict', parentIds: [] });
    const r2 = makeRecord({ id: 'rec-2', entityId: 'entity-conflict', parentIds: [] });
    await store.ingestRemoteRecords([r1, r2]);

    const entity = await store.getEntity('entity-conflict');
    expect(entity).toBeDefined();
    expect(entity!.heads.length).toBe(2);
    expect(entity!.conflict).toBe(true);
    expect(entity!.current!.id).toBeDefined();
  });

  it('merge record resolves conflict', async () => {
    const r1 = makeRecord({ id: 'rec-1', entityId: 'entity-conflict', parentIds: [] });
    const r2 = makeRecord({ id: 'rec-2', entityId: 'entity-conflict', parentIds: [] });
    const r3 = makeRecord({
      id: 'rec-3',
      entityId: 'entity-conflict',
      parentIds: ['rec-1', 'rec-2'],
    });
    await store.ingestRemoteRecords([r1, r2, r3]);

    const entity = await store.getEntity('entity-conflict');
    expect(entity).toBeDefined();
    expect(entity!.heads.length).toBe(1);
    expect(entity!.conflict).toBe(false);
    expect(entity!.current!.id).toBe('rec-3');
  });
});

describe('LocalStore — outbox contents', () => {
  let store: LocalStore;

  beforeEach(() => {
    store = new LocalStore({ userId: 'user-1' });
  });

  afterEach(async () => {
    await store.close();
  });

  it('addLocalRecord puts record in outbox with pending status', async () => {
    const record = makeRecord({ id: 'rec-outbox-1' });
    await store.addLocalRecord(record);

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].id).toBe(record.id);
    expect(outbox[0].status).toBe('pending');
    expect(outbox[0].reason).toBeUndefined();
  });

  it('markOutboxSent removes the record from outbox', async () => {
    const record = makeRecord({ id: 'rec-outbox-sent' });
    await store.addLocalRecord(record);

    await store.markOutboxSent(record.id);

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(0);
  });

  it('markOutboxRejected sets status and reason', async () => {
    const record = makeRecord({ id: 'rec-outbox-rejected' });
    await store.addLocalRecord(record);

    await store.markOutboxRejected(record.id, 'forbidden: cannot write mission');

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].status).toBe('rejected');
    expect(outbox[0].reason).toBe('forbidden: cannot write mission');
  });

  it('getPendingOutbox returns only pending records', async () => {
    const r1 = makeRecord({ id: 'rec-pending-1' });
    const r2 = makeRecord({ id: 'rec-pending-2' });
    await store.addLocalRecord(r1);
    await store.addLocalRecord(r2);
    await store.markOutboxRejected(r2.id, 'some reason');

    const pending = await store.getPendingOutbox();
    expect(pending.length).toBe(1);
    expect(pending[0].id).toBe(r1.id);
  });
});

describe('LocalStore — user id isolation', () => {
  let storeA: LocalStore;
  let storeB: LocalStore;

  beforeEach(async () => {
    storeA = new LocalStore({ userId: 'user-a' });
    storeB = new LocalStore({ userId: 'user-b' });
  });

  afterEach(async () => {
    await storeA.close();
    await storeB.close();
  });

  it('stores are isolated by user id', async () => {
    const r = makeRecord({ id: 'rec-user-a' });
    await storeA.addLocalRecord(r);

    const recordsA = await storeA.getRecordsByIncident(INCIDENT);
    expect(recordsA.length).toBe(1);

    const recordsB = await storeB.getRecordsByIncident(INCIDENT);
    expect(recordsB.length).toBe(0);
  });
});

describe('LocalStore — read notifications', () => {
  let store: LocalStore;

  beforeEach(() => {
    store = new LocalStore({ userId: 'user-read-notifications' });
  });

  afterEach(async () => {
    await store.close();
  });

  it('starts with no read ids and tracks marked-read ids per incident', async () => {
    expect(await store.getReadNotificationIds(INCIDENT)).toEqual([]);

    await store.markNotificationRead(INCIDENT, 'task_assigned:task-a');

    expect(await store.getReadNotificationIds(INCIDENT)).toEqual(['task_assigned:task-a']);
    // Other incidents are unaffected.
    expect(await store.getReadNotificationIds('incident-2')).toEqual([]);
  });

  it('markNotificationRead is idempotent', async () => {
    await store.markNotificationRead(INCIDENT, 'conflict:task-c');
    await store.markNotificationRead(INCIDENT, 'conflict:task-c');

    expect(await store.getReadNotificationIds(INCIDENT)).toEqual(['conflict:task-c']);
  });

  it('markAllNotificationsRead stores all given ids', async () => {
    await store.markAllNotificationsRead(INCIDENT, ['a:1', 'a:2', 'a:3']);

    expect(await store.getReadNotificationIds(INCIDENT)).toEqual(['a:1', 'a:2', 'a:3']);
  });
});

describe('LocalStore — subscribe (M39)', () => {
  let store: LocalStore;

  beforeEach(() => {
    store = new LocalStore({ userId: 'user-sub' });
  });

  afterEach(async () => {
    await store.close();
  });

  it('notifies subscribers when remote records are ingested', async () => {
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls++;
    });

    await store.ingestRemoteRecords([makeRecord({ id: 'rec-sub-1' })]);
    expect(calls).toBe(1);

    await store.ingestRemoteRecords([
      makeRecord({ id: 'rec-sub-2' }),
      makeRecord({ id: 'rec-sub-3', entityId: 'entity-3' }),
    ]);
    expect(calls).toBe(2);

    unsubscribe();
    await store.ingestRemoteRecords([makeRecord({ id: 'rec-sub-4' })]);
    expect(calls).toBe(2);
  });

  it('notifies subscribers when local records are written', async () => {
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls++;
    });

    await store.addLocalRecord(makeRecord({ id: 'rec-local-1' }));
    expect(calls).toBe(1);

    unsubscribe();
  });

  it('does not notify when the ingestion batch is empty', async () => {
    let calls = 0;
    const unsubscribe = store.subscribe(() => {
      calls++;
    });

    await store.ingestRemoteRecords([]);
    expect(calls).toBe(0);

    unsubscribe();
  });

  it('a throwing listener does not prevent other listeners from running', async () => {
    let goodCalls = 0;
    const good = store.subscribe(() => {
      goodCalls++;
    });
    const bad = store.subscribe(() => {
      throw new Error('boom');
    });

    await store.ingestRemoteRecords([makeRecord({ id: 'rec-err-1' })]);

    expect(goodCalls).toBe(1);
    bad();
    good();
  });
});

describe('LocalStore.shutdown (B6)', () => {
  it('rejects further reads and writes instead of re-opening the database', async () => {
    const store = new LocalStore({ userId: 'user-shut' });
    await store.getPendingOutbox();
    await store.shutdown();
    await expect(store.getPendingOutbox()).rejects.toThrow(/shut down/);
    await expect(store.getOutbox()).rejects.toThrow(/shut down/);
  });

  it('delete() still works on a shut-down store', async () => {
    const store = new LocalStore({ userId: 'user-shut-del' });
    await store.shutdown();
    await expect(store.delete()).resolves.toBeUndefined();
  });
});

describe('LocalStore — first-open race (B11 fix round 1)', () => {
  it('a write and a read started together on a fresh store use the same database', async () => {
    const store = new LocalStore({ userId: 'user-race-1' });
    const record = makeRecord({ id: 'race-1', entityId: 'race-entity' });
    // Both calls open the store concurrently (no earlier call opened it).
    const [, pendingDuring] = await Promise.all([store.addLocalRecord(record), store.getPendingOutbox()]);
    expect(pendingDuring.length).toBeLessThanOrEqual(1);
    expect(await store.getPendingOutbox()).toHaveLength(1);
  });
});

describe('LocalStore — shutdown during first open (B11 fix round 2)', () => {
  it('a call that started opening before shutdown() does not re-open the database', async () => {
    const store = new LocalStore({ userId: 'user-race-2' });
    const pending = store.getOutbox(); // starts opening (awaits the Dexie loader)
    await store.shutdown(); // logout happens meanwhile
    await expect(pending).rejects.toThrow(/shut down/);
  });
});

describe('LocalStore — B13 fix round 1', () => {
  let store: LocalStore;
  beforeEach(() => {
    store = new LocalStore({ userId: 'user-b13fix' });
  });
  afterEach(async () => {
    await store.close();
  });

  it('setCursor never moves the cursor backwards', async () => {
    await store.setCursor('inc-1', 10);
    await store.setCursor('inc-1', 7);
    expect(await store.getCursor('inc-1')).toBe(10);
    await store.setCursor('inc-1', 12);
    expect(await store.getCursor('inc-1')).toBe(12);
  });

  it('requeues entries rejected with "incidentId mismatch" (only those), idempotently', async () => {
    await store.addLocalRecord(makeRecord({ id: 'mis-1', incidentId: 'inc-B' }));
    await store.addLocalRecord(makeRecord({ id: 'real-1', entityId: 'e-2' }));
    await store.markOutboxRejected('mis-1', 'record mis-1: incidentId mismatch');
    await store.markOutboxRejected('real-1', 'not allowed');
    expect(await store.requeueMismatchRejected()).toBe(1);
    expect(await store.requeueMismatchRejected()).toBe(0);
    const byId = Object.fromEntries((await store.getOutbox()).map((e) => [e.id, e]));
    expect(byId['mis-1'].status).toBe('pending');
    expect(byId['mis-1'].reason).toBeUndefined();
    expect(byId['real-1'].status).toBe('rejected');
  });
});

describe('LocalStore.delete while another tab blocks it (B13 fix round 1)', () => {
  it('gives up with an error after the wait instead of hanging forever', async () => {
    const original = (globalThis as any).__TEST_DEXIE__;
    let blockedSeen = 0;
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (globalThis as any).__TEST_DEXIE__ = class extends original {
      handlers: Array<() => void> = [];
      on(event: string, fn: () => void) {
        if (event === 'blocked') this.handlers.push(fn);
      }
      delete() {
        for (const h of this.handlers) h();
        blockedSeen = this.handlers.length;
        return new Promise<void>(() => {}); // never resolves: another tab holds it open
      }
    };
    const prev = LocalStore.DELETE_BLOCKED_TIMEOUT_MS;
    LocalStore.DELETE_BLOCKED_TIMEOUT_MS = 30;
    try {
      const s = new LocalStore({ userId: 'user-blocked' });
      await expect(s.delete()).rejects.toThrow(/blocked/i);
      expect(blockedSeen).toBe(1);
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      LocalStore.DELETE_BLOCKED_TIMEOUT_MS = prev;
      (globalThis as any).__TEST_DEXIE__ = original;
    }
  });
});
