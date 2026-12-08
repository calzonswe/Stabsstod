// useSituationSnapshots — plan.md §5 / M18
//
// The situation picture: each save is a NEW VERSION of the same entity.
// "Current picture" = the latest version's materialized current record.
// History keeps all versions for the diff view.

import { useCallback, useEffect, useState } from 'react';
import {
  materializeOne,
  newRecord,
  fixedEntityId,
  type RecordEnvelope,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

export interface SituationSnapshotPayloadShape {
  whatHappened?: string;
  current?: string;
  consequences?: string;
  fis?: { fakta?: string; innebord?: string; slutsats?: string };
  protectedValues: string[];
}

export interface SituationVersionView {
  entityId: string;
  current: RecordEnvelope | null;
  lastPut: RecordEnvelope | null;
  /** Versions, oldest → newest (kind 'put'). */
  versions: RecordEnvelope[];
  retracted: boolean;
  /** Materialized heads/conflict/history — feeds EntityActions (B9). */
  heads: RecordEnvelope[];
  conflict: boolean;
  history: RecordEnvelope[];
}

export interface UseSituationSnapshotsResult {
  snapshot: SituationVersionView | null;
  loading: boolean;
  error: string;
  /** baseParentIds: heads when editing started (default: heads now). */
  saveVersion: (
    payload: SituationSnapshotPayloadShape,
    functionId: string | null,
    baseParentIds?: string[],
  ) => Promise<string | null>;
  retractSnapshot: (reason: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useSituationSnapshots(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
): UseSituationSnapshotsResult {
  const [snapshot, setSnapshot] = useState<SituationVersionView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const deviceId = getDeviceId();

  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      const records = await store.getRecordsByIncident(incidentId);
      const snapshotRecords = records.filter(
        (r) => r.entityType === 'situation_snapshot',
      );
      if (snapshotRecords.length === 0) {
        setSnapshot(null);
      } else {
        // All snapshots share one entityId per incident (single current picture).
        const entityId = snapshotRecords[0].entityId;
        const mat = materializeOne(snapshotRecords, entityId);
        if (!mat) {
          setSnapshot(null);
        } else {
          const versions = mat.history
            .filter((r) => r.kind === 'put')
            .sort((a, b) => a.hlc.localeCompare(b.hlc));
          setSnapshot({
            entityId,
            current: mat.current,
            lastPut: [...mat.history].reverse().find((r) => r.kind === 'put') ?? null,
            versions,
            retracted: mat.retracted,
            heads: mat.heads,
            conflict: mat.conflict,
            history: mat.history,
          });
        }
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to load situation picture');
    } finally {
      setLoading(false);
    }
  }, [store, incidentId]);

  useEffect(() => {
    void refresh();
    if (!store) return;
    // M39: re-query on ingestion. Local writes route through
    // ingestRemoteRecords, so this covers server pulls too.
    return store.subscribe(() => {
      void refresh();
    });
  }, [refresh, store]);

  const saveVersion = useCallback(
    async (
      payload: SituationSnapshotPayloadShape,
      functionId: string | null,
      baseParentIds?: string[],
    ): Promise<string | null> => {
      if (!store) return null;
      try {
        const records = await store.getRecordsByIncident(incidentId);
        const existing = records.filter((r) => r.entityType === 'situation_snapshot');
        const entityId =
          existing[0]?.entityId ?? fixedEntityId('situation_snapshot', incidentId);
        const heads = existing.length
          ? (materializeOne(existing, entityId)?.heads ?? [])
          : [];
        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId,
          entityType: 'situation_snapshot',
          incidentId,
          // D5 fix round 1: the version the user started from, so a version
          // that arrived meanwhile becomes a conflict, not a silent overwrite.
          parentIds: baseParentIds ?? heads.map((h) => h.id),
          // B11: the writer's function (chief/deputy: null) — the server
          // rejects null from anyone but chief/deputy.
          functionId,
          authorId,
          deviceId,
          schemaVersion: 1,
          payload,
          createdAtClient: new Date().toISOString(),
          kind: 'put',
          state,
        });
        saveHlcState(nextState, deviceId);
        await store.addLocalRecord(record);
        await refresh();
        return record.id;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to save situation picture');
        return null;
      }
    },
    [store, incidentId, authorId, deviceId, refresh],
  );

  const retractSnapshot = useCallback(
    async (reason: string): Promise<void> => {
      if (!store || !snapshot) return;
      try {
        const records = await store.getRecordsByEntity(snapshot.entityId);
        const mat = materializeOne(records, snapshot.entityId);
        if (!mat) return;
        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId: snapshot.entityId,
          entityType: 'situation_snapshot',
          incidentId,
          parentIds: mat.heads.map((h) => h.id),
          functionId: mat.current?.functionId ?? null,
          authorId,
          deviceId,
          schemaVersion: 1,
          payload: { reason },
          createdAtClient: new Date().toISOString(),
          kind: 'retract',
          state,
        });
        saveHlcState(nextState, deviceId);
        await store.addLocalRecord(record);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to retract situation picture');
      }
    },
    [store, incidentId, authorId, deviceId, snapshot, refresh],
  );

  return { snapshot, loading, error, saveVersion, retractSnapshot, refresh };
}
