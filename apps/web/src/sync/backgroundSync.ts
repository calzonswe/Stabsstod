// B13: background sync for incidents whose screens are not open.
//
// A SyncEngine with SSE runs only for the incident on screen
// (IncidentSyncProvider). Records written offline in incident A, and
// attachment bytes queued for A, would otherwise wait until A is opened
// again. BackgroundSync closes that gap for the logged-in user:
//
//   - every 30 s, on `online`, and right after login (start / resume) it reads
//     the user's pending outbox and attachment queue and groups them by
//     incident;
//   - for each incident that is NOT served by a provider engine right now
//     (activeIncidentIds) it runs one short-lived SyncEngine.runOnce():
//     push, pull, attachment upload. No SSE, no long-lived engine. Incidents
//     are handled one after the other, never in parallel;
//   - a 401 stops the whole pass and pauses until resumeAfterLogin(); the
//     outbox is left untouched;
//   - it is registered in activeSync, so logout-with-wipe stops it and waits
//     for the run in flight before the database is deleted.
//
// Coordination with a provider: the incident being pushed is announced with
// trackBackgroundPass. A provider that mounts for that incident waits (at
// most 5 s) for the run to end before starting its own engine, so two
// engines never push the same incident at once. If the wait times out (a
// hung request) the provider starts anyway; that is still safe because the
// server de-duplicates records by id (a second push answers "duplicate").
import type { LocalStore } from '../localStore.js';
import { SyncEngine } from '../syncEngine.js';
import { activeIncidentIds, registerBackgroundSync, trackBackgroundPass } from './activeSync.js';

export interface BackgroundSyncOptions {
  baseUrl?: string;
  /** Called once when the server answers 401 (session expired). */
  onUnauthorized?: () => void;
  /** Called after every pass (e.g. to refresh the pending count). */
  onPassEnd?: () => void;
}

export class BackgroundSync {
  static INTERVAL_MS = 30_000;
  /** After a 403 (no access to the incident) the incident is skipped this long. */
  static FORBIDDEN_SKIP_MS = 10 * 60_000;

  private running = false;
  private paused = false;
  private passPromise: Promise<void> | null = null;
  private requeued = false;
  // incidentId -> time (ms) until which it is skipped after a 403.
  private readonly forbiddenUntil = new Map<string, number>();
  private currentEngine: SyncEngine | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly onOnline = () => {
    void this.runPass();
  };

  constructor(
    private readonly store: LocalStore,
    private readonly userId: string,
    private readonly opts: BackgroundSyncOptions = {},
  ) {}

  /** Register with the activeSync registry (logout stops it). Returns unregister. */
  register(): () => void {
    return registerBackgroundSync(this, this.store);
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    window.addEventListener('online', this.onOnline);
    this.timer = setInterval(() => void this.runPass(), BackgroundSync.INTERVAL_MS);
    void this.runPass();
  }

  /** Idempotent. The request in flight completes; nothing new starts. */
  stop(): void {
    this.running = false;
    window.removeEventListener('online', this.onOnline);
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.currentEngine?.stop();
  }

  /** Resolve when no pass is in flight. */
  async settle(): Promise<void> {
    while (this.passPromise) await this.passPromise;
  }

  /** Session expired elsewhere (e.g. a provider engine got 401): stop pushing. */
  pause(): void {
    this.paused = true;
    this.currentEngine?.stop();
  }

  /** After a successful re-login: lift the pause and run a pass right away. */
  resumeAfterLogin(): void {
    if (!this.paused) return;
    this.paused = false;
    void this.runPass();
  }

  /** Pending (unsent, not rejected) outbox entries across all incidents. */
  async pendingCount(): Promise<number> {
    return (await this.store.getPendingOutbox()).length;
  }

  /** Rejected outbox entries (sync problems) across all incidents. */
  async problemCount(): Promise<number> {
    return (await this.store.getOutbox()).filter((e) => e.status === 'rejected').length;
  }

  /** One pass over every incident with queued work. Concurrent calls share the pass. */
  runPass(): Promise<void> {
    if (!this.running || this.paused || !navigator.onLine) return Promise.resolve();
    if (this.passPromise) return this.passPromise;
    this.passPromise = this.pass()
      .catch((err: unknown) => {
        console.error('Background sync pass failed:', err);
      })
      .finally(() => {
        this.passPromise = null;
        this.opts.onPassEnd?.();
      });
    return this.passPromise;
  }

  private async incidentsWithWork(): Promise<string[]> {
    const ids = new Set<string>();
    for (const e of await this.store.getPendingOutbox()) ids.add(e.record.incidentId);
    // Blobs with a stored failure are not retried automatically (B12), and
    // rows from before B12 have no incidentId: both are left to the
    // incident's own screen.
    for (const b of await this.store.listBlobs()) {
      if (b.incidentId && !b.failure) ids.add(b.incidentId);
    }
    return [...ids];
  }

  private async pass(): Promise<void> {
    if (!this.requeued) {
      // One-time recovery (B13 fix round 1) of entries the pre-B13 engine
      // pushed under the wrong incident; see LocalStore.requeueMismatchRejected.
      const n = await this.store.requeueMismatchRejected();
      if (n > 0) console.warn(`Background sync: requeued ${n} change(s) wrongly rejected as "incidentId mismatch"`);
      this.requeued = true;
    }
    const ids = await this.incidentsWithWork();
    for (const incidentId of ids) {
      if (!this.running || this.paused || !navigator.onLine) return;
      const skipUntil = this.forbiddenUntil.get(incidentId);
      if (skipUntil !== undefined) {
        if (Date.now() < skipUntil) continue;
        this.forbiddenUntil.delete(incidentId);
      }
      // Checked right before the run, in the same tick as trackBackgroundPass,
      // so a provider that registered meanwhile is never overlapped.
      if (activeIncidentIds().has(incidentId)) continue;
      const engine = new SyncEngine(this.store, this.userId, incidentId, this.opts.baseUrl ?? '', {
        onUnauthorized: () => {
          if (this.paused) return;
          this.paused = true;
          this.opts.onUnauthorized?.();
        },
      });
      this.currentEngine = engine;
      const run = engine.runOnce();
      trackBackgroundPass(incidentId, run);
      try {
        await run;
        if (engine.getLastFailureStatus() === 403) {
          // No access (any more): the changes stay on this device, but do
          // not ask again every 30 s. Logged once per skip period.
          this.forbiddenUntil.set(incidentId, Date.now() + BackgroundSync.FORBIDDEN_SKIP_MS);
          console.warn(
            `Background sync: no access to incident ${incidentId} (403); its changes stay on this device, next try in 10 minutes`,
          );
        }
      } catch (err) {
        console.error(`Background sync for incident ${incidentId} failed:`, err);
      } finally {
        this.currentEngine = null;
      }
    }
  }
}
