// Uses the real Dexie on fake-indexeddb (not the mock): only a real database
// has transactions that can roll back.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import type { RecordEnvelope } from '@stabsstod/shared';
import { LocalStore } from './localStore.js';

const record: RecordEnvelope = {
  id: 'rec-atomic-1',
  entityId: 'entity-atomic-1',
  entityType: 'log_entry',
  incidentId: 'incident-1',
  parentIds: [],
  functionId: 'fn-1',
  authorId: 'author-1',
  deviceId: 'device-1',
  hlc: '000000000000001-00001-device-1',
  createdAtClient: '2026-12-22T10:00:00.000Z',
  kind: 'put',
  schemaVersion: 1,
  payload: {
    text: 'test entry',
    category: 'info',
    eventTime: '2026-12-22T10:00:00.000Z',
    visibility: 'incident',
  },
};

describe('LocalStore — a local save is all or nothing', () => {
  const store = new LocalStore({ userId: 'atomic-user' });

  afterEach(async () => {
    await store.delete();
  });

  it('keeps no record when it cannot be queued for sending', async () => {
    await store.getOutbox(); // opens the database
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = await (store as any).ensureDb();
    db.outbox.hook('creating', () => {
      throw new Error('disk full');
    });

    await expect(store.addLocalRecord(record)).rejects.toThrow('disk full');
    expect(await store.getRecordsByIncident('incident-1')).toEqual([]);
  });
});
