// B13: runs BackgroundSync (backgroundSync.ts) for the logged-in user from
// the app Layout, and returns the number of changes on this device that are
// not yet on the server and the number the server rejected ("sync
// problems"), across all incidents (shown in the header).
//
// Its LocalStore is its own Dexie handle to the user's database (several
// handles to one database in a page are fine). Logout with wipe stops it via
// the activeSync registry; a normal unmount (logout without wipe, user
// change) stops it and closes the handle once the run in flight is done.
import { useEffect, useRef, useState } from 'react';
import { LocalStore } from '../localStore.js';
import { BackgroundSync } from './backgroundSync.js';

/** How often the pending count in the header is refreshed. */
export const PENDING_COUNT_REFRESH_MS = 5_000;

export interface SyncTotals {
  pendingTotal: number;
  problemTotal: number;
}

const ZERO: SyncTotals = { pendingTotal: 0, problemTotal: 0 };

export function useBackgroundSync(
  userId: string | null,
  sessionExpired: boolean,
  onUnauthorized?: () => void,
): SyncTotals {
  const [totals, setTotals] = useState<SyncTotals>(ZERO);
  const [bg, setBg] = useState<BackgroundSync | null>(null);
  const unauthorizedRef = useRef(onUnauthorized);
  unauthorizedRef.current = onUnauthorized;

  useEffect(() => {
    if (!userId) {
      setTotals(ZERO);
      return;
    }
    const store = new LocalStore({ userId });
    let alive = true;
    // Declared as a function so BackgroundSync can call it after each pass.
    function refresh() {
      Promise.all([instance.pendingCount(), instance.problemCount()]).then(
        ([pendingTotal, problemTotal]) => {
          if (!alive) return;
          setTotals((prev) =>
            prev.pendingTotal === pendingTotal && prev.problemTotal === problemTotal
              ? prev
              : { pendingTotal, problemTotal },
          );
        },
        // The store is shut down (logout wipe) or unavailable: keep the last value.
        () => undefined,
      );
    }
    const instance = new BackgroundSync(store, userId, {
      onUnauthorized: () => unauthorizedRef.current?.(),
      onPassEnd: refresh,
    });
    const unregister = instance.register();
    instance.start();
    setBg(instance);
    refresh();
    const timer = setInterval(refresh, PENDING_COUNT_REFRESH_MS);
    window.addEventListener('online', refresh);
    window.addEventListener('offline', refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener('online', refresh);
      window.removeEventListener('offline', refresh);
      unregister();
      instance.stop();
      setBg(null);
      void instance.settle().then(() => store.close());
    };
  }, [userId]);

  // A 401 anywhere (provider engine or this one) pauses background pushes;
  // re-login lifts the pause and runs a pass right away.
  useEffect(() => {
    if (!bg) return;
    if (sessionExpired) bg.pause();
    else bg.resumeAfterLogin();
  }, [bg, sessionExpired]);

  return totals;
}
