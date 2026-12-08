// Test helper (B9): seed concurrent versions of one entity.
//
// Each payload becomes a 'put' record with NO parents, written from a
// different device — exactly what two offline clients editing the same
// entity produce. materialize() then reports `conflict: true` with one head
// per payload. Records are ingested as if pulled from the server.

import { newRecord, type EntityType, type RecordEnvelope } from '@stabsstod/shared';
import type { LocalStore } from './localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from './hlcStore.js';

export async function seedConcurrentVersions(
  store: LocalStore,
  opts: {
    entityId: string;
    entityType: EntityType;
    incidentId: string;
    functionId?: string | null;
    payloads: unknown[];
  },
): Promise<RecordEnvelope[]> {
  const heads: RecordEnvelope[] = [];
  for (const [i, payload] of opts.payloads.entries()) {
    const { record, state } = newRecord({
      entityId: opts.entityId,
      entityType: opts.entityType,
      incidentId: opts.incidentId,
      parentIds: [],
      functionId: opts.functionId ?? null,
      authorId: `author-${i}`,
      deviceId: `device-${i}`,
      schemaVersion: 1,
      payload,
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

/**
 * Test helper (D5): seed an entity that was created and then retracted
 * (a put, then a retract whose parent is the put), as if pulled from the
 * server.
 */
export async function seedRetracted(
  store: LocalStore,
  opts: {
    entityId: string;
    entityType: EntityType;
    incidentId: string;
    functionId?: string | null;
    authorId?: string;
    payload: unknown;
    reason: string;
  },
): Promise<RecordEnvelope[]> {
  const out: RecordEnvelope[] = [];
  let parentIds: string[] = [];
  for (const kind of ['put', 'retract'] as const) {
    const { record, state } = newRecord({
      entityId: opts.entityId,
      entityType: opts.entityType,
      incidentId: opts.incidentId,
      parentIds,
      functionId: opts.functionId ?? null,
      authorId: opts.authorId ?? 'author-0',
      deviceId: 'device-retract',
      schemaVersion: 1,
      payload: kind === 'put' ? opts.payload : { reason: opts.reason },
      createdAtClient: new Date().toISOString(),
      kind,
      state: loadHlcState(),
    });
    saveHlcState(state, getDeviceId());
    await store.ingestRemoteRecords([record]);
    parentIds = [record.id];
    out.push(record);
  }
  return out;
}
