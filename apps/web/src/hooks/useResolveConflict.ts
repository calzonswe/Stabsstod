// useResolveConflict — plan.md §5.2 / B9
//
// Resolving a conflict = writing ONE new version of the entity whose
// parentIds are ALL current heads. materialize() then sees a single head and
// the conflict is gone everywhere once the record syncs. The payload is the
// version the user chose to keep (possibly merged by hand).
//
// The write goes through the normal local path (HLC tick + addLocalRecord →
// records table + outbox), so it works offline and syncs like any edit.

import { useCallback } from 'react';
import { newRecord, type EntityType } from '@stabsstod/shared';
import type { LocalStore, MaterializedEntity } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

export interface ResolveConflictArgs {
  entity: MaterializedEntity;
  /** Payload of the version the user keeps (may be merged). */
  chosenPayload: unknown;
  actorUserId: string;
  functionId: string | null;
  /** 'retract' when the user keeps a retraction. Default 'put'. */
  kind?: 'put' | 'retract';
}

export async function resolveConflict(
  store: LocalStore | null,
  { entity, chosenPayload, actorUserId, functionId, kind = 'put' }: ResolveConflictArgs,
): Promise<void> {
  if (!store) {
    throw new Error('resolveConflict: no local store (not signed in?)');
  }
  const template = entity.current ?? entity.heads[0];
  if (!template || entity.heads.length === 0) {
    throw new Error(`resolveConflict: entity ${entity.entityId} has no versions`);
  }
  const deviceId = getDeviceId();
  const { record, state } = newRecord({
    entityId: entity.entityId,
    entityType: template.entityType as EntityType,
    incidentId: template.incidentId,
    parentIds: entity.heads.map((h) => h.id),
    functionId,
    authorId: actorUserId,
    deviceId,
    schemaVersion: template.schemaVersion,
    payload: chosenPayload,
    createdAtClient: new Date().toISOString(),
    kind,
    state: loadHlcState(),
  });
  saveHlcState(state, deviceId);
  await store.addLocalRecord(record);
}

export function useResolveConflict(
  store: LocalStore | null,
): (args: ResolveConflictArgs) => Promise<void> {
  return useCallback((args: ResolveConflictArgs) => resolveConflict(store, args), [store]);
}
