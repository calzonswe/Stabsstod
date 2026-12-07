// B2: one shared LocalStore + SyncEngine per open incident.
//
// Every incident screen (workspace, dashboard, function home, wall display,
// sitrep, closure plan, evaluation) sits under this provider, so they all
// read from the same local store and every local write is pushed by the same
// engine, which also keeps the live SSE stream open.
//
// Lifecycle: the store and engine are created with useMemo and the engine is
// started in an effect and stopped in its cleanup. The store is deliberately
// NOT closed on unmount: a Dexie handle that stays open is harmless (the next
// mount opens its own handle to the same database), while closing it would
// break a React StrictMode remount, which re-runs the effect with the same
// memoized store. SyncEngine.stop() is idempotent and start() works again
// after stop(), so the StrictMode mount -> unmount -> mount sequence ends with
// exactly one running engine.
import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { LocalStore } from '../localStore.js';
import { SyncEngine, type SyncStatus } from '../syncEngine.js';

export interface IncidentSync {
  incidentId: string;
  store: LocalStore;
  status: SyncStatus;
  syncNow: () => Promise<void>;
  /** Reset all rejected outbox entries to pending and sync again. */
  retryRejected: () => Promise<void>;
}

// Exported so tests can inject a status without running a real engine.
export const IncidentSyncContext = createContext<IncidentSync | null>(null);

export function IncidentSyncProvider({
  incidentId,
  userId,
  children,
}: {
  incidentId: string;
  userId: string;
  children: ReactNode;
}) {
  const store = useMemo(() => new LocalStore({ userId }), [userId]);
  const engine = useMemo(
    () => new SyncEngine(store, userId, incidentId),
    [store, userId, incidentId],
  );
  const [status, setStatus] = useState<SyncStatus>(() => engine.getStatus());

  useEffect(() => {
    // The engine may have been replaced (other incident/user): show its status.
    setStatus(engine.getStatus());
    const off = engine.onStatusChange(setStatus);
    void engine.start().catch((err: unknown) => {
      console.error('Sync engine failed to start:', err);
    });
    return () => {
      off();
      engine.stop();
    };
  }, [engine]);

  const value = useMemo<IncidentSync>(
    () => ({
      incidentId,
      store,
      status,
      syncNow: () => engine.syncOnce(),
      retryRejected: () => engine.retryRejected(),
    }),
    [incidentId, store, status, engine],
  );
  return <IncidentSyncContext.Provider value={value}>{children}</IncidentSyncContext.Provider>;
}

export function useIncidentSync(): IncidentSync {
  const v = useContext(IncidentSyncContext);
  if (!v) throw new Error('useIncidentSync must be used inside IncidentSyncProvider');
  return v;
}
