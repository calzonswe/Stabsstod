// useMissionDirection — plan.md §5 / M20
//
// Two single-entity-per-incident versioned modules:
//   mission   — written by decision_maker / chief_of_staff / deputy_chief
//               (can() gates the UI); "acknowledge — same understanding" by
//               the chief_of_staff creates a NEW VERSION with
//               acknowledgedByChief set.
//   direction — desired vs actual direction + divergence note, written by
//               chief_of_staff / deputy_chief only.
//
// Both follow the offline-first flow: newRecord → LocalStore.addLocalRecord
// (records + outbox) → materialized view.

import { useCallback, useEffect, useState } from 'react';
import {
  materializeOne,
  newRecord,
  fixedEntityId,
  type RecordEnvelope,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

export interface MissionPayloadShape {
  content: string;
  staffShouldDo?: string;
  staffShouldNotDo?: string;
  deadline?: string;
  issuedBy: string;
  acknowledgedByChief?: { userId: string; at: string };
}

export interface DirectionPayloadShape {
  desired: string;
  actual?: string;
  divergenceNote?: string;
  validFrom: string;
}

/** Shared single-entity versioned view (mission or direction). */
export interface VersionedEntityView {
  entityId: string;
  current: RecordEnvelope | null;
  lastPut: RecordEnvelope | null;
  versions: RecordEnvelope[];
  retracted: boolean;
  /** Materialized heads/conflict/history — feeds EntityActions (B9). */
  heads: RecordEnvelope[];
  conflict: boolean;
  history: RecordEnvelope[];
}

function useVersionedEntity(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
  entityType: 'mission' | 'direction',
  entityIdBase: string,
): {
  view: VersionedEntityView | null;
  loading: boolean;
  error: string;
  saveVersion: (
    build: (entityId: string, parentIds: string[], functionId: string | null) => Record<string, unknown>,
    baseParentIds?: string[],
  ) => Promise<void>;
  retract: (reason: string) => Promise<void>;
  refresh: () => Promise<void>;
} {
  const [view, setView] = useState<VersionedEntityView | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const deviceId = getDeviceId();

  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      const records = await store.getRecordsByIncident(incidentId);
      const mine = records.filter((r) => r.entityType === entityType);
      if (mine.length === 0) {
        setView(null);
      } else {
        const entityId = mine[0].entityId;
        const mat = materializeOne(mine, entityId);
        if (!mat) {
          setView(null);
        } else {
          setView({
            entityId,
            current: mat.current,
            lastPut: [...mat.history].reverse().find((r) => r.kind === 'put') ?? null,
            versions: mat.history
              .filter((r) => r.kind === 'put')
              .sort((a, b) => a.hlc.localeCompare(b.hlc)),
            retracted: mat.retracted,
            heads: mat.heads,
            conflict: mat.conflict,
            history: mat.history,
          });
        }
      }
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : `failed to load ${entityType}`);
    } finally {
      setLoading(false);
    }
  }, [store, incidentId, entityType]);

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
      build: (
        entityId: string,
        parentIds: string[],
        functionId: string | null,
      ) => Record<string, unknown>,
      /**
       * Heads when the user started editing (D5 fix round 1): the new
       * version's parents, so a version that arrived meanwhile becomes a
       * conflict instead of being silently replaced. Default: heads now.
       */
      baseParentIds?: string[],
    ): Promise<void> => {
      if (!store) return;
      try {
        const records = await store.getRecordsByIncident(incidentId);
        const existing = records.filter((r) => r.entityType === entityType);
        const entityId = existing[0]?.entityId ?? entityIdBase;
        const heads = existing.length
          ? (materializeOne(existing, entityId)?.heads ?? [])
          : [];
        const state = loadHlcState();
        const parentIds = baseParentIds ?? heads.map((h) => h.id);
        const payload = build(
          entityId,
          parentIds,
          existing[0]?.functionId ?? null,
        );
        const { record, state: nextState } = newRecord({
          entityId,
          entityType,
          incidentId,
          parentIds,
          functionId: existing[0]?.functionId ?? null,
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
      } catch (err) {
        setError(err instanceof Error ? err.message : `failed to save ${entityType}`);
      }
    },
    [store, incidentId, authorId, deviceId, entityIdBase, entityType, refresh],
  );

  const retract = useCallback(
    async (reason: string): Promise<void> => {
      if (!store || !view) return;
      try {
        const records = await store.getRecordsByEntity(view.entityId);
        const mat = materializeOne(records, view.entityId);
        if (!mat) return;
        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId: view.entityId,
          entityType,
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
        setError(err instanceof Error ? err.message : `failed to retract ${entityType}`);
        throw err; // the retract dialog stays open and says so (D5 fix round 1)
      }
    },
    [store, incidentId, authorId, deviceId, view, entityType, refresh],
  );

  return { view, loading, error, saveVersion, retract, refresh };
}

export function useMission(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
): {
  mission: VersionedEntityView | null;
  loading: boolean;
  error: string;
  saveMission: (payload: MissionPayloadShape, baseParentIds?: string[]) => Promise<void>;
  acknowledge: () => Promise<void>;
  retractMission: (reason: string) => Promise<void>;
  refresh: () => Promise<void>;
} {
  const { view, loading, error, saveVersion, retract, refresh } = useVersionedEntity(
    store,
    incidentId,
    authorId,
    'mission',
    fixedEntityId('mission', incidentId),
  );

  const saveMission = useCallback(
    async (payload: MissionPayloadShape, baseParentIds?: string[]): Promise<void> => {
      await saveVersion(() => ({ ...payload }), baseParentIds);
    },
    [saveVersion],
  );

  // Acknowledge = new version: last put payload + acknowledgedByChief set.
  const acknowledge = useCallback(
    async (): Promise<void> => {
      await saveVersion(() => {
        const last = view?.lastPut?.payload as MissionPayloadShape | undefined;
        return {
          ...(last ?? {}),
          acknowledgedByChief: {
            userId: authorId,
            at: new Date().toISOString(),
          },
        };
      });
    },
    [saveVersion, view, authorId],
  );

  return {
    mission: view,
    loading,
    error,
    saveMission,
    acknowledge,
    retractMission: retract,
    refresh,
  };
}

export function useDirection(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
): {
  direction: VersionedEntityView | null;
  loading: boolean;
  error: string;
  saveDirection: (payload: DirectionPayloadShape, baseParentIds?: string[]) => Promise<void>;
  retractDirection: (reason: string) => Promise<void>;
  refresh: () => Promise<void>;
} {
  const { view, loading, error, saveVersion, retract, refresh } = useVersionedEntity(
    store,
    incidentId,
    authorId,
    'direction',
    fixedEntityId('direction', incidentId),
  );

  const saveDirection = useCallback(
    async (payload: DirectionPayloadShape, baseParentIds?: string[]): Promise<void> => {
      await saveVersion(() => ({ ...payload }), baseParentIds);
    },
    [saveVersion],
  );

  return {
    direction: view,
    loading,
    refresh,
    error,
    saveDirection,
    retractDirection: retract,
  };
}
