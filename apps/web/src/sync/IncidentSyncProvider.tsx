// B2: one shared LocalStore + SyncEngine per open incident.
//
// Every incident screen (workspace, dashboard, function home, wall display,
// sitrep, closure plan, evaluation) sits under this provider, so they all
// read from the same local store and every local write is pushed by the same
// engine, which also keeps the live SSE stream open.
//
// Lifecycle: the store and engine are created with useMemo and the engine is
// started in an effect and stopped in its cleanup. The store is NOT closed on
// unmount: a Dexie handle that stays open is harmless (the next mount opens
// its own handle to the same database), while closing it would break a React
// StrictMode remount, which re-runs the effect with the same memoized store.
// The one exception is logout with wipe: shutdownAllSync() (activeSync.ts)
// stops the engine and shuts the store down for good before the database is
// deleted. SyncEngine.stop() is idempotent and start() works again after
// stop(), so the StrictMode mount -> unmount -> mount sequence ends with
// exactly one running engine.
import { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { LocalStore } from '../localStore.js';
import { backgroundPassFor, registerActiveSync, withSettleTimeout } from './activeSync.js';
import { useOptionalAuth } from '../contexts/AuthContext.js';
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
  const auth = useOptionalAuth();
  const markSessionExpired = auth?.markSessionExpired;
  const sessionExpired = auth?.sessionExpired ?? false;
  // Keep the latest callback in a ref so the engine is not rebuilt on re-render.
  const expiredRef = useRef(markSessionExpired);
  expiredRef.current = markSessionExpired;
  const engine = useMemo(
    () =>
      new SyncEngine(store, userId, incidentId, '', {
        onUnauthorized: () => expiredRef.current?.(),
      }),
    [store, userId, incidentId],
  );

  // Re-login done (sessionExpired flipped back to false): resume syncing.
  useEffect(() => {
    if (!sessionExpired) void engine.resumeAfterLogin();
  }, [sessionExpired, engine]);
  const [status, setStatus] = useState<SyncStatus>(() => engine.getStatus());

  useEffect(() => {
    // The engine may have been replaced (other incident/user): show its status.
    setStatus(engine.getStatus());
    const off = engine.onStatusChange(setStatus);
    // Registering first means BackgroundSync skips this incident from now on.
    const unregister = registerActiveSync(engine, store);
    let cancelled = false;
    const startEngine = () => {
      if (cancelled) return;
      void engine.start().catch((err: unknown) => {
        console.error('Sync engine failed to start:', err);
      });
    };
    // B13: a background pass may be pushing this incident right now. Let it
    // finish (at most 5 s) so two engines never push the same incident at
    // once. Without one, start synchronously (StrictMode relies on that).
    const bgPass = backgroundPassFor(incidentId);
    if (bgPass) void withSettleTimeout(bgPass).then(startEngine);
    else startEngine();
    return () => {
      cancelled = true;
      off();
      unregister();
      engine.stop();
    };
  }, [engine, store, incidentId]);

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
