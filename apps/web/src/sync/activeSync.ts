// B6: registry of running sync engines, so logout-with-wipe can stop every
// engine (and let in-flight syncs finish) and close their stores BEFORE the
// local database is deleted. Otherwise a still-running engine could re-open
// and re-create the database right after the wipe.
//
// B13: the registry also
//   - holds the app-level BackgroundSync (registerBackgroundSync), so logout
//     stops it the same way;
//   - tells BackgroundSync which incidents are served by an open
//     IncidentSyncProvider (activeIncidentIds), so it skips them;
//   - records which incident a background pass is pushing right now
//     (backgroundPassFor), so a provider that mounts for that incident can
//     wait for the pass to end instead of running a second engine alongside.
import type { LocalStore } from '../localStore.js';
import type { SyncEngine } from '../syncEngine.js';

/** Anything that can be stopped and then awaited until its work is done. */
export interface Stoppable {
  stop(): void;
  settle(): Promise<void>;
}

interface Active {
  engine: Stoppable;
  store: LocalStore;
  /** Incident served by a provider engine; null for the background sync. */
  incidentId: string | null;
}

const SETTLE_TIMEOUT_MS = 5000;
const active = new Set<Active>();
const backgroundPasses = new Map<string, Promise<void>>();

function add(entry: Active): () => void {
  active.add(entry);
  return () => {
    active.delete(entry);
  };
}

/** Register a running provider engine; returns the unregister function. */
export function registerActiveSync(engine: SyncEngine, store: LocalStore): () => void {
  return add({ engine, store, incidentId: engine.getIncidentId() });
}

/** Register the app-level background sync; returns the unregister function. */
export function registerBackgroundSync(bg: Stoppable, store: LocalStore): () => void {
  return add({ engine: bg, store, incidentId: null });
}

/** Incidents that currently have a provider engine (their screens are open). */
export function activeIncidentIds(): Set<string> {
  const ids = new Set<string>();
  for (const e of active) if (e.incidentId !== null) ids.add(e.incidentId);
  return ids;
}

/** Called by BackgroundSync around its run for one incident. */
export function trackBackgroundPass(incidentId: string, run: Promise<void>): void {
  backgroundPasses.set(incidentId, run);
  const clear = () => {
    if (backgroundPasses.get(incidentId) === run) backgroundPasses.delete(incidentId);
  };
  run.then(clear, clear);
}

/** The background run for this incident that is in flight, or null. */
export function backgroundPassFor(incidentId: string): Promise<void> | null {
  return backgroundPasses.get(incidentId) ?? null;
}

/** Wait for a promise, but never longer than SETTLE_TIMEOUT_MS (a hung request must not block). */
export function withSettleTimeout(p: Promise<void>): Promise<void> {
  return Promise.race([
    p.catch(() => undefined),
    new Promise<void>((r) => setTimeout(r, SETTLE_TIMEOUT_MS)),
  ]);
}

/** Stop all engines, wait for in-flight syncs to finish, then shut down their stores (no re-opening). */
export async function shutdownAllSync(): Promise<void> {
  const entries = [...active];
  for (const e of entries) e.engine.stop();
  for (const e of entries) {
    // A hung request must not block logout forever.
    await withSettleTimeout(e.engine.settle());
    await e.store.shutdown();
  }
  active.clear();
}
