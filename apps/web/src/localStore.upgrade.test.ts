// Uses the real Dexie on fake-indexeddb: the subject is the database upgrade.
import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it } from 'vitest';
import { Dexie } from 'dexie';
import { LocalStore } from './localStore.js';

const USER = 'upgrade-user';

/** A database as the previous release left it, synced up to server_seq 57. */
async function createOldDatabase(): Promise<void> {
  const old = new Dexie(`stabsstod-${USER}`);
  old.version(1).stores({
    records: '++id, incidentId, entityId, serverSeq',
    outbox: '++id',
    entities: 'entityId',
    meta: 'incidentId',
    blobs: 'hash',
  });
  old.version(2).stores({ readNotifications: 'key, incidentId' });
  old.version(3).stores({ outbox: '++id, status' });
  await old.table('records').put({ id: 'rec-1', incidentId: 'incident-1', entityId: 'e-1' });
  await old.table('outbox').put({ id: 'rec-1', status: 'pending', createdAt: 1 });
  await old.table('meta').put({ incidentId: 'incident-1', serverSeq: 57 });
  old.close();
}

describe('LocalStore upgrade — download everything again, once', () => {
  let store = new LocalStore({ userId: USER });

  afterEach(async () => {
    await store.delete();
  });

  it('forgets the sync position but keeps local data, and only the first time', async () => {
    await createOldDatabase();
    store = new LocalStore({ userId: USER });

    // The next pull starts from the beginning...
    expect(await store.getCursor('incident-1')).toBeUndefined();
    // ...and nothing on the device is lost, unsent entries included.
    expect(await store.getRecordsByIncident('incident-1')).toHaveLength(1);
    expect(await store.getPendingOutbox()).toHaveLength(1);

    // A position stored after the upgrade survives the next start.
    await store.setCursor('incident-1', 80);
    await store.close();
    store = new LocalStore({ userId: USER });
    expect(await store.getCursor('incident-1')).toBe(80);
  });
});
