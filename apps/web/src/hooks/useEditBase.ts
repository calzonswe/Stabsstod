// useEditBase — D7 fix round 1
//
// Editors save against the version they started from. The base (head ids when
// editing began) is read DIRECTLY from the local store, never from component
// state that may still be loading, so an early click cannot capture an empty
// base. `stale` turns true when a newer version has arrived since.
//
//   begin()  start editing (idempotent); resolves to the base head ids
//   ensure() the base to save against; if editing was never begun it logs a
//            warning and begins now (fresh heads) instead of failing silently
//   adopt()  continue from a just-saved version (user kept typing while saving)
//   reset()  editing finished or cancelled

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { materialize } from '@stabsstod/shared';
import type { LocalStore } from '../localStore.js';

export interface EditBase {
  active: boolean;
  stale: boolean;
  begin: () => Promise<string[]>;
  ensure: () => Promise<string[]>;
  adopt: (ids: string[]) => void;
  reset: () => void;
}

export function useEditBase(
  store: LocalStore | null,
  incidentId: string,
  entityType: string,
): EditBase {
  const [active, setActive] = useState(false);
  const [stale, setStale] = useState(false);
  const baseRef = useRef<Promise<string[]> | null>(null);
  const baseIdsRef = useRef<string[] | null>(null);

  const readHeads = useCallback(async (): Promise<string[]> => {
    if (!store) return [];
    const records = (await store.getRecordsByIncident(incidentId)).filter(
      (r) => r.entityType === entityType,
    );
    const ids: string[] = [];
    for (const m of materialize(records).values()) for (const h of m.heads) ids.push(h.id);
    return ids;
  }, [store, incidentId, entityType]);

  const begin = useCallback((): Promise<string[]> => {
    if (baseRef.current) return baseRef.current;
    setActive(true);
    setStale(false);
    const p = readHeads().then(
      (ids) => {
        baseIdsRef.current = ids;
        return ids;
      },
      (err) => {
        baseRef.current = null;
        baseIdsRef.current = null;
        setActive(false);
        console.error('useEditBase: could not read the current version', entityType, err);
        throw err;
      },
    );
    baseRef.current = p;
    return p;
  }, [readHeads, entityType]);

  const ensure = useCallback((): Promise<string[]> => {
    if (!baseRef.current) {
      console.warn('useEditBase: save without begin(); using the current versions as base', entityType);
    }
    return begin();
  }, [begin, entityType]);

  const adopt = useCallback((ids: string[]) => {
    baseRef.current = Promise.resolve(ids);
    baseIdsRef.current = ids;
    setStale(false);
  }, []);

  const reset = useCallback(() => {
    baseRef.current = null;
    baseIdsRef.current = null;
    setActive(false);
    setStale(false);
  }, []);

  // While editing: compare the store's current heads with the base on every
  // store change (and once the base has been read).
  useEffect(() => {
    if (!active || !store) return;
    let alive = true;
    const check = async () => {
      const base = baseIdsRef.current;
      if (base === null) return;
      try {
        const now = await readHeads();
        if (alive && baseIdsRef.current === base) {
          setStale(now.slice().sort().join(',') !== base.slice().sort().join(','));
        }
      } catch (err) {
        console.error('useEditBase: stale check failed', entityType, err);
      }
    };
    void baseRef.current?.then(check, () => undefined);
    const off = store.subscribe(() => void check());
    return () => {
      alive = false;
      off();
    };
  }, [active, store, readHeads, entityType]);

  return useMemo(
    () => ({ active, stale, begin, ensure, adopt, reset }),
    [active, stale, begin, ensure, adopt, reset],
  );
}
