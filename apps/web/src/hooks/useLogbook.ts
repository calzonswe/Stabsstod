// useLogbook — plan.md §5 / M16
//
// Hook encapsulating the logbook module's offline-first data flow:
//   create/retract → newRecord (HLC tick) → LocalStore.addLocalRecord
//   (records table + outbox) → materialized immediately → UI updates.
// The SyncEngine pushes the outbox to the server when online.
//
// List data is derived from the local records (materializeOne per entity),
// so it works fully offline.

import { useCallback, useEffect, useState } from 'react';
import {
  materializeOne,
  newRecord,
  type RecordEnvelope,
} from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';
import { getDeviceId, loadHlcState, saveHlcState } from '../hlcStore.js';

export interface LogEntryView {
  entityId: string;
  current: RecordEnvelope | null;
  /** Last kind:'put' record — used for display when current is a retract. */
  lastPut: RecordEnvelope | null;
  /** The version that made the entry: its place in the log and its author. */
  firstPut: RecordEnvelope | null;
  conflict: boolean;
  heads: RecordEnvelope[];
  history: RecordEnvelope[];
  retracted: boolean;
}

export interface LogEntryDraft {
  text: string;
  category: 'event' | 'info' | 'decision' | 'contact' | 'other';
  eventTime: string; // ISO datetime
  source?: string;
}

export interface UseLogbookResult {
  entries: LogEntryView[];
  loading: boolean;
  error: string;
  createEntry: (draft: LogEntryDraft) => Promise<void>;
  /**
   * Save a corrected version. `parentIds` are the heads the user started from,
   * so a version that arrived meanwhile shows up as a conflict instead of
   * being overwritten.
   */
  updateEntry: (entry: LogEntryView, draft: LogEntryDraft, parentIds: string[]) => Promise<void>;
  retractEntry: (entityId: string, reason: string) => Promise<void>;
  refresh: () => Promise<void>;
}

export function useLogbook(
  store: LocalStore | null,
  incidentId: string,
  authorId: string,
  /** The author's own function: staff may only write records in their function. */
  functionId: string | null = null,
): UseLogbookResult {
  const [entries, setEntries] = useState<LogEntryView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const deviceId = getDeviceId();

  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      const records = await store.getRecordsByIncident(incidentId);
      const logRecords = records.filter((r) => r.entityType === 'log_entry');
      const byEntity = new Map<string, RecordEnvelope[]>();
      for (const r of logRecords) {
        const list = byEntity.get(r.entityId) ?? [];
        list.push(r);
        byEntity.set(r.entityId, list);
      }
      const views: LogEntryView[] = [];
      for (const [entityId, entityRecords] of byEntity) {
        const mat = materializeOne(entityRecords, entityId);
        if (!mat) continue;
        const lastPut =
          [...mat.history].reverse().find((r) => r.kind === 'put') ?? null;
        views.push({
          entityId,
          current: mat.current,
          lastPut,
          firstPut: mat.history.find((r) => r.kind === 'put') ?? null,
          conflict: mat.conflict,
          heads: mat.heads,
          history: mat.history,
          retracted: mat.retracted,
        });
      }
      // Newest first by when the entry was made: correcting or retracting an
      // old entry must not move it in the log.
      views.sort((a, b) =>
        (b.firstPut ?? b.current)!.hlc.localeCompare((a.firstPut ?? a.current)!.hlc),
      );
      setEntries(views);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'failed to load log entries');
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

  const createEntry = useCallback(
    async (draft: LogEntryDraft): Promise<void> => {
      if (!store) return;
      try {
        const state = loadHlcState();
        const entityId = crypto.randomUUID();
        const { record, state: nextState } = newRecord({
          entityId,
          entityType: 'log_entry',
          incidentId,
          parentIds: [],
          functionId,
          authorId,
          deviceId,
          schemaVersion: 1,
          payload: { ...draft, visibility: 'incident' },
          createdAtClient: new Date().toISOString(),
          kind: 'put',
          state,
        });
        saveHlcState(nextState, deviceId);
        await store.addLocalRecord(record);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to create log entry');
      }
    },
    [store, incidentId, authorId, functionId, deviceId, refresh],
  );

  const updateEntry = useCallback(
    async (entry: LogEntryView, draft: LogEntryDraft, parentIds: string[]): Promise<void> => {
      if (!store) return;
      try {
        const { record, state } = newRecord({
          entityId: entry.entityId,
          entityType: 'log_entry',
          incidentId,
          parentIds,
          functionId: entry.current?.functionId ?? null,
          authorId,
          deviceId,
          schemaVersion: 1,
          // Keep what the form does not show (visibility).
          payload: { ...(entry.lastPut?.payload as object | undefined), ...draft },
          createdAtClient: new Date().toISOString(),
          kind: 'put',
          state: loadHlcState(),
        });
        saveHlcState(state, deviceId);
        await store.addLocalRecord(record);
        await refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : 'failed to update log entry');
      }
    },
    [store, incidentId, authorId, deviceId, refresh],
  );

  const retractEntry = useCallback(
    async (entityId: string, reason: string): Promise<void> => {
      if (!store) return;
      try {
        // Current heads of the entity become the parents of the retract.
        const records = await store.getRecordsByEntity(entityId);
        const mat = materializeOne(records, entityId);
        if (!mat) return;
        const parentIds = mat.heads.map((h) => h.id);
        const state = loadHlcState();
        const { record, state: nextState } = newRecord({
          entityId,
          entityType: 'log_entry',
          incidentId,
          parentIds,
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
        setError(err instanceof Error ? err.message : 'failed to retract log entry');
      }
    },
    [store, incidentId, authorId, deviceId, refresh],
  );

  return {
    entries,
    loading,
    error,
    createEntry,
    updateEntry,
    retractEntry,
    refresh,
  };
}
