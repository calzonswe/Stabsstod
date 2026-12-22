// Sync engine — plan.md §5.3 / M12
//
// Coordinates the client sync loop:
//   - Push: pending outbox records → POST /api/sync/push (batches of ≤100)
//   - Pull: records since cursor → GET /api/sync/pull (pagination)
//   - SSE: GET /api/events → on 'records' event, trigger pull
//   - Backoff: exponential (1 s → 30 s) on network errors
//   - Online/offline + visibility-change triggers
//   - Rejected records stay in outbox with reason, shown in "Sync problems"
//   - Attachment bytes queued in Dexie `blobs` are uploaded after every
//     successful sync, with their own backoff (B12 fix round 1, blobUpload.ts)
//
// All writes go first to local Dexie (LocalStore). The sync engine reconciles
// local outbox with the server and pulls new records down.

import { LocalStore, type OutboxEntry } from './localStore.js';
import { MAX_PUSH_BYTES, type RecordEnvelope } from '@stabsstod/shared';
import { uploadPendingBlobs } from './sync/blobUpload.js';

/** Window event fired when the server announces an incident status change. */
export const INCIDENT_STATUS_EVENT = 'stabsstod:incident-status';

export type SyncState = 'synced' | 'syncing' | 'offline' | 'problems' | 'error';

export interface SyncStatus {
  state: SyncState;
  pendingCount: number;
  problemCount: number;
}

interface PushResult {
  status: 'accepted' | 'duplicate' | 'rejected';
  serverSeq?: number;
  reason?: string;
}

interface PullResponse {
  records: RecordEnvelope[];
  nextSince: number;
  hasMore: boolean;
}

const MAX_BATCH = 100;
const INITIAL_BACKOFF_MS = 1000;
const MAX_BACKOFF_MS = 30_000;

export interface SyncEngineOptions {
  /** Called when the server answers 401 (session expired). The outbox is left untouched. */
  onUnauthorized?: () => void;
}

/** A non-OK HTTP answer from push/pull (other than 401). */
class HttpStatusError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'HttpStatusError';
  }
}

class UnauthorizedError extends Error {
  constructor() {
    super('Unauthorized (HTTP 401)');
    this.name = 'UnauthorizedError';
  }
}

export class SyncEngine {
  private store: LocalStore;
  private incidentId: string;
  private baseUrl: string;
  private onUnauthorized: (() => void) | undefined;
  // Set after a 401: no sync attempts or backoff retries until re-login.
  private unauthorized = false;
  private status: SyncStatus = { state: 'synced', pendingCount: 0, problemCount: 0 };
  private backoffMs = INITIAL_BACKOFF_MS;
  running = false;
  private sse: EventSource | null = null;
  private listeners = new Set<(status: SyncStatus) => void>();
  private syncPromise: Promise<void> | null = null;
  // A trigger (SSE 'records' event, tab focus, online) arrived while a sync
  // was in flight. That sync's pull may already have executed before the
  // triggering records reached the server, so the trigger is not dropped:
  // one follow-up sync runs after the in-flight sync completes.
  private pendingTrigger = false;
  // Waiters for settle(): resolved when no sync is in flight and no trigger
  // is pending.
  private settledResolvers: Array<() => void> = [];

  constructor(
    store: LocalStore,
    _userId: string,
    incidentId: string,
    baseUrl = '',
    opts: SyncEngineOptions = {},
  ) {
    this.onUnauthorized = opts.onUnauthorized;
    this.store = store;
    this.incidentId = incidentId;
    this.baseUrl = baseUrl;
  }

  // HTTP status of the last failed sync (null after a success or a network
  // error). BackgroundSync uses it to back off from 403 (no access).
  private lastFailureStatus: number | null = null;

  getLastFailureStatus(): number | null {
    return this.lastFailureStatus;
  }

  getIncidentId(): string {
    return this.incidentId;
  }

  /**
   * B13: the outbox holds entries for every incident of this user; an engine
   * only handles its own incident's. (Before B13 push sent all pending
   * entries under this incident's id and the server rejected the others with
   * "incidentId mismatch".)
   */
  private async pendingForIncident(): Promise<OutboxEntry[]> {
    const pending = await this.store.getPendingOutbox();
    return pending.filter((e) => e.record.incidentId === this.incidentId);
  }

  getStatus(): SyncStatus {
    return { ...this.status };
  }

  onStatusChange(listener: (status: SyncStatus) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  setStatus(next: SyncStatus): void {
    this.status = next;
    for (const listener of this.listeners) {
      listener(next);
    }
  }

  static PERIODIC_MS = 20_000;
  // Attachment upload queue: one run at a time; a trigger during a run
  // causes one follow-up run. Transient failures retry 5 s → 5 min.
  static UPLOAD_RETRY_INITIAL_MS = 5_000;
  static UPLOAD_RETRY_MAX_MS = 300_000;
  private uploadPromise: Promise<void> | null = null;
  private uploadAgain = false;
  private uploadRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private uploadBackoffMs = SyncEngine.UPLOAD_RETRY_INITIAL_MS;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private retryBackoffMs = INITIAL_BACKOFF_MS;
  private cleanups: Array<() => void> = [];
  private periodicTimer: ReturnType<typeof setInterval> | null = null;

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;
    const onOnline = () => this.handleOnline();
    const onOffline = () => this.handleOffline();
    const onVisibility = () => {
      if (!document.hidden) void this.syncOnce();
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    document.addEventListener('visibilitychange', onVisibility);
    this.cleanups.push(
      () => window.removeEventListener('online', onOnline),
      () => window.removeEventListener('offline', onOffline),
      () => document.removeEventListener('visibilitychange', onVisibility),
      this.store.onLocalWrite(() => void this.syncOnce()),
    );
    this.periodicTimer = setInterval(() => void this.periodicTick(), SyncEngine.PERIODIC_MS);
    await this.handleOnline();
  }

  /**
   * B13 background sync: one push + pull + attachment upload run, without
   * SSE, window listeners or timers, then stop. Used for incidents whose
   * screens are not open. stop() during the run makes it end early (the
   * request in flight still completes; no uploads or retries follow).
   */
  async runOnce(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      await this.syncOnce();
      await this.settleUploads();
    } finally {
      this.stop();
    }
  }

  /**
   * Resolve when the engine is fully settled: no sync in flight and no
   * pending trigger (i.e. no follow-up sync is about to start).
   */
  async settle(): Promise<void> {
    if (this.syncPromise === null && !this.pendingTrigger) return;
    await new Promise<void>((res) => this.settledResolvers.push(res));
  }

  private resolveSettled(): void {
    if (this.syncPromise !== null || this.pendingTrigger) return;
    const resolvers = this.settledResolvers;
    this.settledResolvers = [];
    for (const r of resolvers) r();
  }

  stop(): void {
    this.running = false;
    this.pendingTrigger = false;
    this.disconnectSSE();
    for (const cleanup of this.cleanups.splice(0)) cleanup();
    if (this.periodicTimer !== null) clearInterval(this.periodicTimer);
    this.periodicTimer = null;
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.clearRetry();
    if (this.uploadRetryTimer !== null) clearTimeout(this.uploadRetryTimer);
    this.uploadRetryTimer = null;
  }

  /** Start (or queue) an upload run of this incident's pending attachment bytes. */
  kickUploads(): void {
    if (!this.running || this.unauthorized) return;
    if (this.uploadPromise) {
      this.uploadAgain = true;
      return;
    }
    this.uploadAgain = false;
    if (this.uploadRetryTimer !== null) clearTimeout(this.uploadRetryTimer);
    this.uploadRetryTimer = null;
    this.uploadPromise = (async () => {
      try {
        const r = await uploadPendingBlobs(this.store, this.incidentId, { baseUrl: this.baseUrl });
        if (r.unauthorized) {
          // Same as a 401 from push/pull: stop until re-login (B13).
          console.error('Attachment upload stopped: session expired (401). Waiting for re-login.');
          this.unauthorized = true;
          this.onUnauthorized?.();
          return;
        }
        if (r.transientFailures > 0 && this.running) {
          const delay = this.uploadBackoffMs;
          this.uploadBackoffMs = Math.min(this.uploadBackoffMs * 2, SyncEngine.UPLOAD_RETRY_MAX_MS);
          this.uploadRetryTimer = setTimeout(() => {
            this.uploadRetryTimer = null;
            this.kickUploads();
          }, delay);
        } else {
          this.uploadBackoffMs = SyncEngine.UPLOAD_RETRY_INITIAL_MS;
        }
      } catch (err) {
        console.error('Attachment upload run failed:', err);
      } finally {
        this.uploadPromise = null;
        if (this.uploadAgain && this.running) this.kickUploads();
      }
    })();
  }

  /** Resolve when no upload run is in flight (tests). */
  async settleUploads(): Promise<void> {
    while (this.uploadPromise) await this.uploadPromise;
  }

  /** Call after a successful re-login: lifts the 401 stop and syncs. */
  async resumeAfterLogin(): Promise<void> {
    if (!this.unauthorized) return;
    this.unauthorized = false;
    this.retryBackoffMs = INITIAL_BACKOFF_MS;
    await this.syncOnce();
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  /** Safety net: skip when nothing is pending and SSE is connected. */
  private async periodicTick(): Promise<void> {
    if (!this.running) return;
    if (this.sse !== null) {
      const pending = await this.pendingForIncident();
      if (pending.length === 0) return;
    }
    await this.syncOnce();
  }

  /** One-shot retry after a failed sync: 1 s, 2 s, ... capped at 30 s. */
  private scheduleRetry(): void {
    if (!this.running || this.retryTimer !== null) return;
    const delay = this.retryBackoffMs;
    this.retryBackoffMs = Math.min(this.retryBackoffMs * 2, MAX_BACKOFF_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      void this.syncOnce();
    }, delay);
  }

  private handleOnline(): void {
    if (!this.running) return;
    if (navigator.onLine) {
      this.backoffMs = INITIAL_BACKOFF_MS;
      void this.syncOnce();
      this.connectSSE();
    } else {
      this.handleOffline();
    }
  }

  private handleOffline(): void {
    this.disconnectSSE();
    this.updateCounts();
  }

  async syncOnce(): Promise<void> {
    if (!this.running || this.unauthorized) return;
    if (!navigator.onLine) {
      // Offline: nothing to push, but the status must still follow local
      // writes (E1: the badge claimed "Synkad" with unsynced entries).
      await this.updateCounts();
      return;
    }
    if (this.syncPromise) {
      // A trigger was lost if we returned here without remembering it:
      // its pull may already have run before the triggering records were
      // committed server-side.
      this.pendingTrigger = true;
      return this.syncPromise;
    }
    this.pendingTrigger = false;

    this.syncPromise = (async () => {
      try {
        // Only show 'syncing' when there is something to push (no flicker
        // on idle ticks).
        const pendingNow = await this.pendingForIncident();
        if (pendingNow.length > 0) {
          this.setStatus({
            state: 'syncing',
            pendingCount: pendingNow.length,
            problemCount: this.status.problemCount,
          });
        }

        await this.push();
        await this.pull();
        this.lastFailureStatus = null;
        this.backoffMs = INITIAL_BACKOFF_MS;
        this.retryBackoffMs = INITIAL_BACKOFF_MS;
        this.clearRetry();
        await this.updateCounts();
        this.kickUploads();
      } catch (err) {
        if (err instanceof UnauthorizedError) {
          // Session expired: keep the outbox as is, stop retrying until the
          // user has logged in again (resumeAfterLogin).
          console.error('Sync stopped: session expired (401). Waiting for re-login.');
          this.unauthorized = true;
          this.clearRetry();
          const pending = await this.pendingForIncident();
          this.setStatus({
            state: 'error',
            pendingCount: pending.length,
            problemCount: this.status.problemCount,
          });
          this.onUnauthorized?.();
          return;
        }
        console.error('Sync error:', err);
        this.lastFailureStatus = err instanceof HttpStatusError ? err.status : null;
        const isNetworkError = err instanceof TypeError;
        const pending = await this.pendingForIncident();
        this.setStatus({
          state: isNetworkError || !navigator.onLine ? 'offline' : 'error',
          pendingCount: pending.length,
          problemCount: this.status.problemCount,
        });
        this.scheduleRetry();
      } finally {
        this.syncPromise = null;
        if (this.pendingTrigger && this.running) {
          this.pendingTrigger = false;
          void this.syncOnce();
        }
        this.resolveSettled();
      }
    })();

    return this.syncPromise;
  }

  // ---------------------------------------------------------------------------
  // Push: outbox → server
  // ---------------------------------------------------------------------------

  private async push(): Promise<void> {
    const toPush = await this.pendingForIncident();
    if (toPush.length === 0) return;

    for (const batch of await this.toBatches(toPush.map((e) => e.record))) {
      const res = await globalThis.fetch(`${this.baseUrl}/api/sync/push`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incidentId: this.incidentId, records: batch }),
      });
      if (res.status === 401) throw new UnauthorizedError();
      if (!res.ok) {
        throw new HttpStatusError(`Push failed: HTTP ${res.status}`, res.status);
      }

      const body: { results: PushResult[] } = await res.json();

      for (let j = 0; j < batch.length; j++) {
        const result = body.results[j];
        const recordId = batch[j].id;

        if (result.status === 'accepted' || result.status === 'duplicate') {
          await this.store.markOutboxSent(recordId);
        } else if (result.status === 'rejected') {
          await this.store.markOutboxRejected(
            recordId,
            result.reason ?? 'rejected by server',
          );
        }
      }
    }
  }

  /**
   * Split the backlog so that no request exceeds the server's limits, on
   * record count and on body bytes. A record too large to be sent even alone
   * is parked under "Sync problems" so that it does not block the others.
   */
  private async toBatches(records: RecordEnvelope[]): Promise<RecordEnvelope[][]> {
    const encoder = new TextEncoder();
    const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length;
    const emptyBody = bytes({ incidentId: this.incidentId, records: [] });

    const batches: RecordEnvelope[][] = [];
    let batch: RecordEnvelope[] = [];
    let size = emptyBody;
    for (const record of records) {
      const recordSize = bytes(record) + 1; // + the separating comma
      if (emptyBody + recordSize > MAX_PUSH_BYTES) {
        await this.store.markOutboxRejected(record.id, 'record is too large to send');
        continue;
      }
      if (batch.length === MAX_BATCH || size + recordSize > MAX_PUSH_BYTES) {
        batches.push(batch);
        batch = [];
        size = emptyBody;
      }
      batch.push(record);
      size += recordSize;
    }
    if (batch.length > 0) batches.push(batch);
    return batches;
  }

  // ---------------------------------------------------------------------------
  // Pull: server → local Dexie
  // ---------------------------------------------------------------------------

  private async pull(): Promise<void> {
    let since = (await this.store.getCursor(this.incidentId)) ?? 0;

    // Safety limit to avoid infinite loops on bad servers
    let rounds = 0;
    const maxRounds = 10;

    while (rounds < maxRounds) {
      rounds += 1;

      // baseUrl may be '' (same origin, the default): resolve against the
      // page origin so the URL is always valid.
      const url = new URL(`${this.baseUrl}/api/sync/pull`, window.location.origin);
      url.searchParams.set('incidentId', this.incidentId);
      url.searchParams.set('since', String(since));
      url.searchParams.set('limit', '500');

      const res = await globalThis.fetch(url.toString(), { credentials: 'include' });
      if (res.status === 401) throw new UnauthorizedError();
      if (!res.ok) {
        throw new HttpStatusError(`Pull failed: HTTP ${res.status}`, res.status);
      }

      const body: PullResponse = await res.json();

      if (body.records.length > 0) {
        await this.store.ingestRemoteRecords(body.records);
        since = body.nextSince;
        await this.store.setCursor(this.incidentId, since);
      }

      if (!body.hasMore) break;
    }
  }

  // ---------------------------------------------------------------------------
  // SSE: server → client push notifications
  // ---------------------------------------------------------------------------

  private connectSSE(): void {
    if (!this.running) return;
    this.disconnectSSE();

    // Same as pull(): baseUrl may be '' (same origin).
    const url = new URL(`${this.baseUrl}/api/events`, window.location.origin);
    url.searchParams.set('incidentId', this.incidentId);

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const EventSourceCtor = globalThis.EventSource as any;
    this.sse = new EventSourceCtor(url.toString(), { withCredentials: true });

    const sse = this.sse;
    if (sse && typeof sse.addEventListener === 'function') {
      sse.addEventListener('records', () => {
        void this.syncOnce();
      });
      // D5 fix round 1: the incident's status changed (e.g. closed). Pages
      // that show the incident listen for INCIDENT_STATUS_EVENT and update
      // at once, so a closed incident turns read-only without a reload.
      sse.addEventListener('incident-status', (e: { data?: string }) => {
        try {
          const msg = JSON.parse(e?.data ?? '') as { incidentId?: unknown; status?: unknown };
          if (typeof msg.status !== 'string') return;
          window.dispatchEvent(
            new CustomEvent(INCIDENT_STATUS_EVENT, {
              detail: { incidentId: this.incidentId, status: msg.status },
            }),
          );
        } catch (err) {
          console.error('SyncEngine: bad incident-status event', err);
        }
      });
    }

    sse!.onopen = () => {
      this.backoffMs = INITIAL_BACKOFF_MS;
      // Catch up on records broadcast while the SSE connection was down —
      // the server does not replay missed events, so the open is the
      // natural moment to reconcile by pull.
      void this.syncOnce();
    };

    sse!.onerror = () => {
      this.disconnectSSE();
      if (this.running) {
        if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
          this.reconnectTimer = null;
          this.connectSSE();
        }, this.backoffMs);
        this.backoffMs = Math.min(this.backoffMs * 2, MAX_BACKOFF_MS);
      }
    };
  }

  private disconnectSSE(): void {
    if (this.sse) {
      this.sse.close();
      this.sse = null;
    }
  }

  // ---------------------------------------------------------------------------
  // Status helpers
  // ---------------------------------------------------------------------------

  private async updateCounts(): Promise<void> {
    const all = (await this.store.getOutbox()).filter(
      (e) => e.record.incidentId === this.incidentId,
    );
    const pending = all.filter((e) => e.status === 'pending');
    const rejected = all.filter((e) => e.status === 'rejected');
    let state: SyncState;
    if (!navigator.onLine && pending.length > 0) {
      state = 'offline';
    } else if (rejected.length > 0) {
      state = 'problems';
    } else if (pending.length > 0) {
      state = 'syncing';
    } else {
      state = 'synced';
    }
    this.setStatus({ state, pendingCount: pending.length, problemCount: rejected.length });
  }

  async getProblemRecords(): Promise<OutboxEntry[]> {
    const all = await this.store.getOutbox();
    return all.filter((e) => e.status === 'rejected' && e.record.incidentId === this.incidentId);
  }

  async retryProblem(recordId: string): Promise<void> {
    const problems = await this.getProblemRecords();
    const entry = problems.find((e) => e.id === recordId);
    if (!entry) return;

    // Reset to pending so the next push picks it up
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const db = await (this.store as any).ensureDb();
    await db.outbox.put({
      id: entry.id,
      record: entry.record,
      status: 'pending',
      reason: undefined,
      createdAt: entry.createdAt,
    });

    await this.updateCounts();
    void this.syncOnce();
  }

  /** Reset every rejected outbox entry to pending, then sync once. */
  async retryRejected(): Promise<void> {
    const problems = await this.getProblemRecords();
    if (problems.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const db = await (this.store as any).ensureDb();
      for (const entry of problems) {
        await db.outbox.put({
          id: entry.id,
          record: entry.record,
          status: 'pending',
          reason: undefined,
          createdAt: entry.createdAt,
        });
      }
      await this.updateCounts();
    }
    await this.syncOnce();
  }
}
