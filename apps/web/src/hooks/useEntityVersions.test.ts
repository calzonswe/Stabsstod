// useEntityVersions tests — B9

import { describe, expect, it } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import '../testMockDexie.js';
import { newRecord, hlcInitialState } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { useEntityVersions } from './useEntityVersions.js';

function put(entityId: string, entityType: 'actor' | 'resource', deviceId: string, wall: number) {
  return newRecord({
    entityId,
    entityType,
    incidentId: 'inc-ev',
    parentIds: [],
    functionId: null,
    authorId: 'a',
    deviceId,
    schemaVersion: 1,
    payload: { name: deviceId },
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    state: { ...hlcInitialState(), wall },
  }).record;
}

describe('useEntityVersions', () => {
  it('materializes only the requested types and follows store changes', async () => {
    const store = new LocalStore({ userId: 'u-ev' });
    await store.ingestRemoteRecords([put('act-1', 'actor', 'd1', 1000), put('res-1', 'resource', 'd1', 1000)]);
    const { result } = renderHook(() => useEntityVersions(store, 'inc-ev', ['actor']));
    await waitFor(() => expect(result.current.get('act-1')).toBeDefined());
    expect(result.current.has('res-1')).toBe(false);
    expect(result.current.get('act-1')?.conflict).toBe(false);

    // A concurrent version arrives → conflict is reported.
    await store.ingestRemoteRecords([put('act-1', 'actor', 'd2', 2000)]);
    await waitFor(() => expect(result.current.get('act-1')?.conflict).toBe(true));
    expect(result.current.get('act-1')?.heads).toHaveLength(2);
  });
});
