// useResolveConflict tests — B9
//
// Given an entity with two concurrent heads, resolving writes ONE 'put'
// record whose parentIds are ALL current head ids, through the normal local
// write path (records + outbox), and the conflict disappears.

import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import '../testMockDexie.js';
import { materializeOne, newRecord, type RecordEnvelope } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { useResolveConflict } from './useResolveConflict.js';

const INCIDENT = 'incident-b9-hook';

async function seedTwoHeads(store: LocalStore, entityId: string): Promise<RecordEnvelope[]> {
  const heads: RecordEnvelope[] = [];
  for (const [i, text] of ['Version A', 'Version B'].entries()) {
    const { record, state } = newRecord({
      entityId,
      entityType: 'fact_item',
      incidentId: INCIDENT,
      parentIds: [],
      functionId: 'fn-1',
      authorId: `author-${i}`,
      deviceId: `device-${i}`,
      schemaVersion: 1,
      payload: { text, status: 'unconfirmed' },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: loadHlcState(),
    });
    saveHlcState(state, getDeviceId());
    await store.ingestRemoteRecords([record]);
    heads.push(record);
  }
  return heads;
}

describe('useResolveConflict', () => {
  it('writes one put whose parents are all heads, and the conflict is gone', async () => {
    const store = new LocalStore({ userId: 'user-b9-hook-1' });
    const entityId = 'entity-b9-hook-1';
    const heads = await seedTwoHeads(store, entityId);
    const entity = await store.getEntity(entityId);
    expect(entity?.conflict).toBe(true);

    const { result } = renderHook(() => useResolveConflict(store));
    await result.current({
      entity: entity!,
      chosenPayload: heads[0].payload,
      actorUserId: 'resolver-1',
      functionId: 'fn-1',
    });

    const records = await store.getRecordsByEntity(entityId);
    expect(records).toHaveLength(3);
    const written = records.find((r) => !heads.some((h) => h.id === r.id))!;
    expect(written.kind).toBe('put');
    expect([...written.parentIds].sort()).toEqual(heads.map((h) => h.id).sort());
    expect(written.payload).toEqual(heads[0].payload);
    expect(written.authorId).toBe('resolver-1');
    expect(written.functionId).toBe('fn-1');
    expect(written.entityType).toBe('fact_item');
    expect(written.incidentId).toBe(INCIDENT);

    // Goes through the normal write path: it is queued for sync.
    const outbox = await store.getOutbox();
    expect(outbox.some((o) => o.id === written.id)).toBe(true);

    const mat = materializeOne(records, entityId);
    expect(mat?.conflict).toBe(false);
    expect(mat?.current?.id).toBe(written.id);
    expect((await store.getEntity(entityId))?.conflict).toBe(false);
  });

  it('writes a retract when the chosen version is a retraction', async () => {
    const store = new LocalStore({ userId: 'user-b9-hook-2' });
    const entityId = 'entity-b9-hook-2';
    const heads = await seedTwoHeads(store, entityId);
    const entity = await store.getEntity(entityId);

    const { result } = renderHook(() => useResolveConflict(store));
    await result.current({
      entity: entity!,
      chosenPayload: { reason: 'Felaktig' },
      actorUserId: 'resolver-2',
      functionId: null,
      kind: 'retract',
    });

    const records = await store.getRecordsByEntity(entityId);
    const written = records.find((r) => !heads.some((h) => h.id === r.id))!;
    expect(written.kind).toBe('retract');
    expect([...written.parentIds].sort()).toEqual(heads.map((h) => h.id).sort());
    expect(materializeOne(records, entityId)?.retracted).toBe(true);
  });

  it('rejects when there is no store or no heads', async () => {
    const { result } = renderHook(() => useResolveConflict(null));
    await expect(
      result.current({
        entity: {
          entityId: 'x',
          current: null,
          heads: [],
          conflict: false,
          history: [],
          retracted: false,
        },
        chosenPayload: {},
        actorUserId: 'u',
        functionId: null,
      }),
    ).rejects.toThrow();
  });
});
