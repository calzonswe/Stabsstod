// Editors save against the version they started from (D5 fix round 1, F1).
//
// The base (heads when editing started) becomes the new version's parentIds,
// so a version that arrived during editing produces a real conflict instead
// of being silently replaced.

import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import '../testMockDexie.js';
import { fixedEntityId, materializeOne, newRecord, type EntityType, type RecordEnvelope } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';
import { useSituationSnapshots } from './useSituationSnapshots.js';
import { useDirection, useMission } from './useMissionDirection.js';

const INCIDENT = 'incident-edit-base';

async function remotePut(
  store: LocalStore,
  entityType: EntityType,
  payload: unknown,
  parentIds: string[],
): Promise<RecordEnvelope> {
  const { record, state } = newRecord({
    entityId: fixedEntityId(entityType, INCIDENT),
    entityType,
    incidentId: INCIDENT,
    parentIds,
    functionId: null,
    authorId: 'other-user',
    deviceId: 'other-device',
    schemaVersion: 1,
    payload,
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    state: loadHlcState(),
  });
  saveHlcState(state, getDeviceId());
  await store.ingestRemoteRecords([record]);
  return record;
}

async function conflictOf(store: LocalStore, entityType: EntityType) {
  const id = fixedEntityId(entityType, INCIDENT);
  return materializeOne(await store.getRecordsByEntity(id), id);
}

describe('editors save against their base version (F1)', () => {
  it('situation picture: a version that arrived during editing becomes a conflict', async () => {
    const store = new LocalStore({ userId: 'user-edit-base-1' });
    const v1 = await remotePut(store, 'situation_snapshot', { whatHappened: 'v1', protectedValues: [] }, []);
    const { result } = renderHook(() => useSituationSnapshots(store, INCIDENT, 'me'));
    await waitFor(() => expect(result.current.snapshot?.lastPut?.id).toBe(v1.id));
    const base = result.current.snapshot!.heads.map((h) => h.id); // editing starts
    const v2 = await remotePut(store, 'situation_snapshot', { whatHappened: 'v2 annan', protectedValues: [] }, [v1.id]);
    await result.current.saveVersion({ whatHappened: 'min ändring', protectedValues: [] }, null, base);
    const mat = await conflictOf(store, 'situation_snapshot');
    const mine = mat!.history.find((r) => r.authorId === 'me')!;
    expect(mine.parentIds).toEqual([v1.id]);
    expect(mat!.conflict).toBe(true);
    expect(mat!.heads.map((h) => h.id).sort()).toEqual([mine.id, v2.id].sort());
  });

  it('mission and direction: same rule', async () => {
    const store = new LocalStore({ userId: 'user-edit-base-2' });
    const m1 = await remotePut(store, 'mission', { content: 'm1', issuedBy: 'x' }, []);
    const d1 = await remotePut(store, 'direction', { desired: 'd1', validFrom: new Date().toISOString() }, []);
    const { result } = renderHook(() => ({
      m: useMission(store, INCIDENT, 'me'),
      d: useDirection(store, INCIDENT, 'me'),
    }));
    await waitFor(() => expect(result.current.m.mission?.lastPut?.id).toBe(m1.id));
    await waitFor(() => expect(result.current.d.direction?.lastPut?.id).toBe(d1.id));
    const mBase = result.current.m.mission!.heads.map((h) => h.id);
    const dBase = result.current.d.direction!.heads.map((h) => h.id);
    await remotePut(store, 'mission', { content: 'm2', issuedBy: 'x' }, [m1.id]);
    await remotePut(store, 'direction', { desired: 'd2', validFrom: new Date().toISOString() }, [d1.id]);
    await result.current.m.saveMission({ content: 'min', issuedBy: 'me' }, mBase);
    await result.current.d.saveDirection({ desired: 'min', validFrom: new Date().toISOString() }, dBase);
    expect((await conflictOf(store, 'mission'))!.conflict).toBe(true);
    expect((await conflictOf(store, 'direction'))!.conflict).toBe(true);
  });

  it('without a base the save still follows the heads at save time (acknowledge etc.)', async () => {
    const store = new LocalStore({ userId: 'user-edit-base-3' });
    const v1 = await remotePut(store, 'situation_snapshot', { whatHappened: 'v1', protectedValues: [] }, []);
    const { result } = renderHook(() => useSituationSnapshots(store, INCIDENT, 'me'));
    await waitFor(() => expect(result.current.snapshot?.lastPut?.id).toBe(v1.id));
    await result.current.saveVersion({ whatHappened: 'v2', protectedValues: [] }, null);
    expect((await conflictOf(store, 'situation_snapshot'))!.conflict).toBe(false);
  });
});
