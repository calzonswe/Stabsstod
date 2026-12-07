// B6: registry of running sync engines, so logout-with-wipe can stop every
// engine (and let in-flight syncs finish) and close their stores BEFORE the
// local database is deleted. Otherwise a still-running engine could re-open
// and re-create the database right after the wipe.
import type { LocalStore } from '../localStore.js';
import type { SyncEngine } from '../syncEngine.js';

interface Active {
  engine: SyncEngine;
  store: LocalStore;
}

const SETTLE_TIMEOUT_MS = 5000;
const active = new Set<Active>();

/** Register a running engine; returns the unregister function. */
export function registerActiveSync(engine: SyncEngine, store: LocalStore): () => void {
  const entry = { engine, store };
  active.add(entry);
  return () => {
    active.delete(entry);
  };
}

/** Stop all engines, wait for in-flight syncs to finish, then shut down their stores (no re-opening). */
export async function shutdownAllSync(): Promise<void> {
  const entries = [...active];
  for (const e of entries) e.engine.stop();
  for (const e of entries) {
    // A hung request must not block logout forever.
    await Promise.race([
      e.engine.settle(),
      new Promise<void>((r) => setTimeout(r, SETTLE_TIMEOUT_MS)),
    ]);
    await e.store.shutdown();
  }
  active.clear();
}
