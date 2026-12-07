// useEntityVersions — B9
//
// Materialized versions (heads, current, conflict, history) for every entity
// of the given types in an incident, keyed by entityId. Used by pages whose
// own hook does not expose heads/history, to feed EntityActions (conflict
// badge, resolve and version history). Re-queries on every store change.

import { useCallback, useEffect, useState } from 'react';
import { materialize } from '@stabsstod/shared';
import type { LocalStore, MaterializedEntity } from '../localStore.js';

export function useEntityVersions(
  store: LocalStore | null,
  incidentId: string,
  entityTypes: readonly string[],
): Map<string, MaterializedEntity> {
  const [versions, setVersions] = useState<Map<string, MaterializedEntity>>(() => new Map());
  const typesKey = entityTypes.join(',');

  const refresh = useCallback(async () => {
    if (!store) return;
    try {
      const types = new Set(typesKey.split(','));
      const records = (await store.getRecordsByIncident(incidentId)).filter((r) =>
        types.has(r.entityType),
      );
      setVersions(new Map(materialize(records)));
    } catch (err) {
      // Keep the last known versions; the page's own hook reports load errors.
      console.error('useEntityVersions: failed to load versions', incidentId, err);
    }
  }, [store, incidentId, typesKey]);

  useEffect(() => {
    void refresh();
    if (!store) return;
    return store.subscribe(() => {
      void refresh();
    });
  }, [refresh, store]);

  return versions;
}
