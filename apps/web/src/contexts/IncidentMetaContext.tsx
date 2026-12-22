// D2: one shared copy of an incident's header data (incident, members,
// functions) for every screen under IncidentLayout, so names can be shown
// instead of ids everywhere. The last good answer is cached in localStorage
// per user and incident, because the app must keep showing names offline.
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export interface MetaMember {
  id: string;
  username: string;
  displayName: string | null;
  role: string;
  functionIds: string[];
}
export interface MetaFunction {
  id: string;
  name: string;
}
export interface MetaIncident {
  id: string;
  name: string;
  role: string;
  [key: string]: unknown;
}
export interface IncidentMeta {
  incident: MetaIncident | null;
  members: MetaMember[];
  functions: MetaFunction[];
  /** False until the first fetch has finished (or a cached copy was found). */
  loaded: boolean;
  /** True when real member data is present (fetched or cached). */
  hasData: boolean;
  reload: () => Promise<void>;
}

export const IncidentMetaContext = createContext<IncidentMeta | null>(null);

const CACHE_PREFIX = 'stabsstod:incidentMeta:';

interface Cached {
  incident: MetaIncident | null;
  members: MetaMember[];
  functions: MetaFunction[];
}

function readCache(key: string): Cached | null {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    if (!raw) return null;
    const v = JSON.parse(raw) as Cached;
    if (!Array.isArray(v.members) || !Array.isArray(v.functions)) return null;
    return v;
  } catch (err) {
    console.warn('Could not read the cached incident members:', err);
    return null;
  }
}

/** The incidents this user has opened on this device (for the home page, offline). */
export function cachedIncidents(userId: string): (MetaIncident & { functionIds: string[] })[] {
  try {
    const ls = globalThis.localStorage;
    return Object.keys(ls ?? {})
      .filter((k) => k.startsWith(`${CACHE_PREFIX}${userId}:`))
      .flatMap((k) => {
        const cached = readCache(k);
        if (!cached?.incident) return [];
        const me = cached.members.find((m) => m.id === userId);
        return [{ ...cached.incident, functionIds: me?.functionIds ?? [] }];
      });
  } catch (err) {
    console.warn('Could not read the cached incidents:', err);
    return [];
  }
}

// Set by a wipe: stops a late reload() from re-writing the cache.
let wiped = false;

function removeCache(key: string): void {
  try {
    globalThis.localStorage?.removeItem(key);
  } catch (err) {
    console.warn('Could not drop the cached incident members:', err);
  }
}

function writeCache(key: string, value: Cached): void {
  if (wiped) return;
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn('Could not cache the incident members:', err);
  }
}

/** Removes every cached member list (called when local data is wiped). */
export function clearIncidentMetaCache(): void {
  wiped = true;
  try {
    const ls = globalThis.localStorage;
    if (!ls) return;
    for (const k of Object.keys(ls)) {
      if (k.startsWith(CACHE_PREFIX)) ls.removeItem(k);
    }
  } catch (err) {
    console.warn('Could not clear the cached incident members:', err);
  }
}

export function IncidentMetaProvider({
  incidentId,
  userId,
  children,
}: {
  incidentId: string;
  userId: string;
  children: ReactNode;
}) {
  const key = `${CACHE_PREFIX}${userId}:${incidentId}`;
  const [initial] = useState(() => readCache(key));
  const [data, setData] = useState<Cached>(
    initial ?? { incident: null, members: [], functions: [] },
  );
  const [loaded, setLoaded] = useState(initial !== null);
  const [hasData, setHasData] = useState(initial !== null);

  const reload = useCallback(async () => {
    try {
      const res = await fetch(`/api/incidents/${incidentId}`, { credentials: 'include' });
      if (res.status === 403 || res.status === 404) {
        // No longer allowed to see this incident: do not keep its names.
        removeCache(key);
        setData({ incident: null, members: [], functions: [] });
        setHasData(false);
        return;
      }
      if (!res.ok) throw new Error(`API /api/incidents/${incidentId} failed: ${res.status}`);
      const body = (await res.json()) as {
        incident?: MetaIncident;
        members?: MetaMember[];
        functions?: MetaFunction[];
      };
      const next: Cached = {
        incident: body.incident ?? null,
        members: body.members ?? [],
        functions: body.functions ?? [],
      };
      setData(next);
      setHasData(true);
      writeCache(key, next);
    } catch (err) {
      // Offline or server down: keep showing the cached names.
      console.warn('Could not refresh the incident members; using the cached copy:', err);
    } finally {
      setLoaded(true);
    }
  }, [incidentId, key]);

  useEffect(() => {
    wiped = false; // a new session starts here
    void reload();
  }, [reload]);

  const value = useMemo<IncidentMeta>(() => ({ ...data, loaded, hasData, reload }), [data, loaded, hasData, reload]);
  return <IncidentMetaContext.Provider value={value}>{children}</IncidentMetaContext.Provider>;
}

/** The shared incident data, or null outside an IncidentLayout. */
export function useIncidentMeta(): IncidentMeta | null {
  return useContext(IncidentMetaContext);
}
