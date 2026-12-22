// The home page shows tasks and decisions from every open incident of the
// user, also those whose screens were never opened on this device. It brings
// them up to date with one short run each (push, pull, stop), one after the
// other: no live stream and no engine left running per incident.
//
// Each run is announced the way a provider's and a background run are, so
// neither overlaps it, and logout with wipe waits for it (activeSync.ts).
import type { LocalStore } from '../localStore.js';
import { SyncEngine } from '../syncEngine.js';
import {
  activeIncidentIds,
  backgroundPassFor,
  registerActiveSync,
  trackBackgroundPass,
  withSettleTimeout,
} from './activeSync.js';

export interface RefreshOptions {
  onUnauthorized?: () => void;
  /** Stops before the next incident and ends the run in flight early. */
  signal: AbortSignal;
}

export async function refreshIncidents(
  store: LocalStore,
  userId: string,
  incidentIds: string[],
  { onUnauthorized, signal }: RefreshOptions,
): Promise<void> {
  let expired = false;
  for (const incidentId of incidentIds) {
    const inFlight = backgroundPassFor(incidentId);
    if (inFlight) await withSettleTimeout(inFlight);
    if (signal.aborted || expired || !navigator.onLine) return;
    // Its own screen is open and already keeps it up to date.
    if (activeIncidentIds().has(incidentId)) continue;
    const engine = new SyncEngine(store, userId, incidentId, '', {
      onUnauthorized: () => {
        expired = true;
        onUnauthorized?.();
      },
    });
    const stop = () => engine.stop();
    signal.addEventListener('abort', stop);
    const unregister = registerActiveSync(engine, store);
    const run = engine.runOnce();
    trackBackgroundPass(incidentId, run);
    try {
      await run;
    } catch (err) {
      console.error(`Could not refresh incident ${incidentId}:`, err);
    } finally {
      unregister();
      signal.removeEventListener('abort', stop);
    }
  }
}
