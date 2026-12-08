// B13 fix round 1: cross-tab notice that a user's local data is being wiped.
//
// Logout with "delete local data" in one tab must also stop the other tabs
// of the same browser: otherwise their sync engines and BackgroundSync keep
// an open handle to the database (blocking the delete) or re-create it right
// after. The wiping tab announces the wipe before it deletes; every other tab
// stops all sync (shutdownAllSync), shuts its stores and signs out (the
// router then shows the login page).
//
// Transport: BroadcastChannel 'stabsstod-auth'. As a fallback (and belt and
// braces) the message is also written to localStorage, which fires a
// 'storage' event in the other tabs. Handling the same message twice is
// harmless.
export interface WipeEvent {
  type: 'wipe';
  userId: string;
}
export type AuthBroadcastEvent = WipeEvent;

const CHANNEL_NAME = 'stabsstod-auth';
// Identifies this tab: a BroadcastChannel also delivers to the other channel
// objects in the sending tab, and the sender must not act on its own notice.
const TAB_ID = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
export const AUTH_STORAGE_EVENT_KEY = 'stabsstod-auth-event';

function hasBroadcastChannel(): boolean {
  return typeof globalThis.BroadcastChannel === 'function';
}

function parse(data: unknown): AuthBroadcastEvent | null {
  if (typeof data !== 'object' || data === null) return null;
  const d = data as { type?: unknown; userId?: unknown; from?: unknown };
  if (d.from === TAB_ID) return null;
  if (d.type === 'wipe' && typeof d.userId === 'string') return { type: 'wipe', userId: d.userId };
  return null;
}

export function announceWipe(userId: string): void {
  const msg = { type: 'wipe' as const, userId, from: TAB_ID };
  if (hasBroadcastChannel()) {
    try {
      const ch = new BroadcastChannel(CHANNEL_NAME);
      ch.postMessage(msg);
      ch.close();
    } catch (err) {
      console.warn('Could not announce the wipe over BroadcastChannel:', err);
    }
  }
  try {
    // `at` makes every write a change, so the storage event always fires.
    localStorage.setItem(AUTH_STORAGE_EVENT_KEY, JSON.stringify({ ...msg, at: Date.now() }));
  } catch {
    // Storage unavailable: BroadcastChannel (if any) is the only path.
  }
}

/** Listen for announcements from other tabs. Returns the unsubscribe function. */
export function onAuthBroadcast(handler: (e: AuthBroadcastEvent) => void): () => void {
  const cleanups: Array<() => void> = [];
  if (hasBroadcastChannel()) {
    const ch = new BroadcastChannel(CHANNEL_NAME);
    const onMessage = (e: MessageEvent) => {
      const evt = parse(e.data);
      if (evt) handler(evt);
    };
    ch.addEventListener('message', onMessage);
    cleanups.push(() => {
      ch.removeEventListener('message', onMessage);
      ch.close();
    });
  }
  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTH_STORAGE_EVENT_KEY || !e.newValue) return;
    let data: unknown;
    try {
      data = JSON.parse(e.newValue);
    } catch {
      return;
    }
    const evt = parse(data);
    if (evt) handler(evt);
  };
  window.addEventListener('storage', onStorage);
  cleanups.push(() => window.removeEventListener('storage', onStorage));
  return () => {
    for (const c of cleanups) c();
  };
}
