// Client local store — plan.md §5.3 / M11
//
// Dexie-based IndexedDB store for offline-first operation. All writes go first
// to local Dexie (records + outbox); the UI reads immediately from local data.
//
// DB name includes the user id: stabsstod-<userId> so users sharing a device do
// not see each other's data.
//
// Tables:
//   records   (PK id, indexes [incidentId+entityId], serverSeq)
//   outbox    (PK id)
//   entities  (derived cache, PK entityId)
//   meta      (sync cursors per incident)
//   blobs     (attachment bytes awaiting upload, PK hash)
//   readNotifications (read notification ids per incident,
//                      PK key = `${incidentId}:${notificationId}`)
//
// Dexie is imported lazily (inside methods) rather than at module top level,
// because Dexie checks globalThis.indexedDB at module load time and jsdom/
// Vitest does not provide it until test setup runs.

import type { Table } from 'dexie';
import { isValidRecordPayload, materialize, type RecordEnvelope } from '@stabsstod/shared';

export interface LocalStoreOptions {
  userId: string;
}

export interface OutboxEntry {
  id: string;
  record: RecordEnvelope;
  status: 'pending' | 'rejected';
  reason?: string;
  createdAt: number;
}

export interface MaterializedEntity {
  entityId: string;
  current: RecordEnvelope | null;
  heads: RecordEnvelope[];
  conflict: boolean;
  history: RecordEnvelope[];
  retracted: boolean;
}

/** Why a queued upload will not be retried automatically (B12 fix round 1). */
export type BlobUploadFailure = 'tooLarge' | 'forbidden' | 'rejected';

/**
 * Attachment bytes waiting for upload. incidentId/failure are not indexed, so
 * no schema version bump is needed; rows from before B12 lack incidentId.
 */
export interface BlobRow {
  hash: string;
  data: ArrayBuffer;
  size: number;
  incidentId?: string;
  failure?: BlobUploadFailure | null;
}

export type BlobInfo = Omit<BlobRow, 'data'>;

export interface ReadNotificationRow {
  /** `${incidentId}:${notificationId}` — primary key. */
  key: string;
  incidentId: string;
  notificationId: string;
}

interface StabsStodDB {
  records: Table<RecordEnvelope, string>;
  outbox: Table<OutboxEntry, string>;
  entities: Table<MaterializedEntity & { entityId: string }, string>;
  meta: Table<{ incidentId: string; serverSeq: number }, string>;
  blobs: Table<BlobRow, string>;
  readNotifications: Table<ReadNotificationRow, string>;
  /** One read-write transaction over records and outbox. */
  writeTransaction(fn: () => Promise<void>): Promise<void>;
  close(): Promise<void>;
  delete(): Promise<void>;
  /** Called when a delete/upgrade waits for another tab's open handle. */
  onBlocked(fn: () => void): void;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let DexieClass: any = null;
let dexieLoading: Promise<void> | null = null;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function loadDexie(): Promise<any> {
  const testOverride = (globalThis as { __TEST_DEXIE__?: unknown }).__TEST_DEXIE__;
  if (testOverride) return testOverride;
  if (DexieClass) return DexieClass;
  if (!dexieLoading) {
    dexieLoading = (async () => {
      const mod = await import('dexie');
      DexieClass = mod.Dexie;
    })();
  }
  try {
    await dexieLoading;
  } catch (err) {
    // A failed import (e.g. a chunk that did not load while offline) must
    // not stick: the next call tries again instead of reusing the rejection.
    dexieLoading = null;
    throw err;
  }
  return DexieClass;
}

export class LocalStore {
  private db: StabsStodDB | null = null;
  // Set by shutdown(): the store never opens the database again.
  private shut = false;
  private readonly userId: string;
  // Live subscribers (M39): hooks re-query the store after every ingestion.
  private readonly listeners = new Set<() => void>();
  private readonly writeListeners = new Set<() => void>();

  /** Called after every local write (M-B1): the sync engine pushes immediately. */
  onLocalWrite(listener: () => void): () => void {
    this.writeListeners.add(listener);
    return () => {
      this.writeListeners.delete(listener);
    };
  }

  constructor(opts: LocalStoreOptions) {
    this.userId = opts.userId;
  }

  /**
   * Subscribe to store changes. The listener is invoked (synchronously, after
   * the data is committed) when records are ingested — both locally written
   * records (addLocalRecord delegates to ingestRemoteRecords) and records
   * pulled from the server. Returns an unsubscribe function.
   */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch (err) {
        console.error('localStore listener failed', err);
      }
    }
  }

  private async ensureDb(): Promise<StabsStodDB> {
    if (this.shut) {
      throw new Error(`LocalStore for user ${this.userId} is shut down`);
    }
    if (!this.db) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const Dexie = (await loadDexie()) as any;
      // Two first calls can race across the await above: the one resuming
      // second must reuse the first one's handle, or writes made through the
      // first handle become invisible behind a second database object.
      if (this.db) return this.db;
      // shutdown() (logout) may have run during the await: never re-open.
      if (this.shut) {
        throw new Error(`LocalStore for user ${this.userId} is shut down`);
      }
      const opts: Record<string, unknown> = {};
      const idb = (globalThis as { indexedDB?: unknown }).indexedDB;
      if (idb) opts.indexedDB = idb;
      const dexie = new Dexie(`stabsstod-${this.userId}`, opts);
      dexie.version(1).stores({
        records: '++id, incidentId, entityId, serverSeq',
        outbox: '++id',
        entities: 'entityId',
        meta: 'incidentId',
        blobs: 'hash',
      });
      // v2: read/unread notification state (client-only, M34).
      dexie.version(2).stores({
        readNotifications: 'key, incidentId',
      });
      // v3: outbox status index. getPendingOutbox() queries where('status');
      // in real IndexedDB that throws SchemaError without the index (the test
      // mock Dexie does not enforce schemas, which is why it went unnoticed).
      dexie.version(3).stores({
        outbox: '++id, status',
      });
      // v4: forget the pull cursors, once. Before the server serialized its
      // writes per incident, a cursor could move past a record that was not
      // yet committed; pulling from the start again recovers it. Records and
      // the outbox are untouched.
      dexie
        .version(4)
        .stores({})
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .upgrade((tx: any) => tx.table('meta').clear());
      this.db = {
        records: dexie.records,
        outbox: dexie.outbox,
        entities: dexie.entities,
        meta: dexie.meta,
        blobs: dexie.blobs,
        readNotifications: dexie.readNotifications,
        writeTransaction: (fn: () => Promise<void>) =>
          dexie.transaction('rw', dexie.records, dexie.outbox, fn),
        close: () => dexie.close(),
        delete: () => dexie.delete(),
        onBlocked: (fn: () => void) => {
          if (typeof dexie.on === 'function') dexie.on('blocked', fn);
        },
      } as unknown as StabsStodDB;
    }
    return this.db;
  }

  // ---------------------------------------------------------------------------
  // Records (local + outbox)
  // ---------------------------------------------------------------------------

  async addLocalRecord(record: RecordEnvelope): Promise<void> {
    // Refuse what the server would reject (same shared check as its push):
    // otherwise the user sees the item as saved and it later lands in "sync
    // problems" (D5). Callers show the error.
    if (!isValidRecordPayload(record)) {
      console.error('LocalStore: refused record with invalid payload', record.entityType, record.payload);
      throw new Error(`invalid payload for ${record.entityType}`);
    }
    const db = await this.ensureDb();
    // Both or neither: a record without its outbox entry would show as saved
    // on this device and never be sent.
    await db.writeTransaction(async () => {
      await db.records.put(record);
      await db.outbox.put({
        id: record.id,
        record,
        status: 'pending',
        reason: undefined,
        createdAt: Date.now(),
      });
    });
    await this.ingestRemoteRecords([record]);
    for (const listener of this.writeListeners) listener();
  }

  async ingestRemoteRecords(records: RecordEnvelope[]): Promise<void> {
    if (records.length === 0) {
      return;
    }

    const db = await this.ensureDb();
    // Note: addLocalRecord() routes through this method, so locally written
    // records notify subscribers too — one notification path for everything.
    await db.records.bulkPut(records);

    const entityIds = Array.from(new Set(records.map((r) => r.entityId)));
    const allRecords = await db.records
      .where('entityId')
      .anyOf(entityIds)
      .toArray();

    const byEntity = new Map<string, RecordEnvelope[]>();
    for (const record of allRecords) {
      const list = byEntity.get(record.entityId) ?? [];
      list.push(record);
      byEntity.set(record.entityId, list);
    }

    const entitiesToUpsert = Array.from(byEntity.entries()).map(
      ([entityId, entityRecords]) => {
        const materialized = materialize(entityRecords).get(entityId);
        return {
          entityId,
          current: materialized?.current ?? null,
          heads: materialized?.heads ?? [],
          conflict: materialized?.conflict ?? false,
          history: materialized?.history ?? [],
          retracted: materialized?.retracted ?? false,
        };
      },
    );

    await db.entities.bulkPut(entitiesToUpsert);

    this.notify();
  }

  async getEntity(entityId: string): Promise<MaterializedEntity | undefined> {
    const db = await this.ensureDb();
    return db.entities.get(entityId);
  }

  async getRecordsByIncident(incidentId: string): Promise<RecordEnvelope[]> {
    const db = await this.ensureDb();
    return db.records.where('incidentId').equals(incidentId).toArray();
  }

  async getRecordsByEntity(entityId: string): Promise<RecordEnvelope[]> {
    const db = await this.ensureDb();
    return db.records.where('entityId').equals(entityId).toArray();
  }

  // ---------------------------------------------------------------------------
  // Outbox
  // ---------------------------------------------------------------------------

  async getOutbox(): Promise<OutboxEntry[]> {
    const db = await this.ensureDb();
    return db.outbox.toArray();
  }

  async markOutboxSent(recordId: string): Promise<void> {
    const db = await this.ensureDb();
    await db.outbox.delete(recordId);
  }

  async markOutboxRejected(recordId: string, reason: string): Promise<void> {
    const db = await this.ensureDb();
    await db.outbox.update(recordId, { status: 'rejected', reason });
  }

  /**
   * B13 fix round 1 — one-time recovery. Before B13 an engine pushed every
   * incident's pending entries under its own incident id, and the server
   * rejected the others with "... incidentId mismatch". Those entries are
   * valid for their own incident: put them back to pending so they are pushed
   * correctly now. Idempotent; returns how many were requeued.
   */
  async requeueMismatchRejected(): Promise<number> {
    const db = await this.ensureDb();
    const all: OutboxEntry[] = await db.outbox.toArray();
    const stranded = all.filter(
      (e) => e.status === 'rejected' && (e.reason ?? '').endsWith('incidentId mismatch'),
    );
    for (const e of stranded) {
      await db.outbox.put({ ...e, status: 'pending', reason: undefined });
    }
    return stranded.length;
  }

  async getPendingOutbox(): Promise<OutboxEntry[]> {
    const db = await this.ensureDb();
    return db.outbox.where('status').equals('pending').toArray();
  }

  // ---------------------------------------------------------------------------
  // Meta (sync cursors)
  // ---------------------------------------------------------------------------

  async getCursor(incidentId: string): Promise<number | undefined> {
    const db = await this.ensureDb();
    const row = await db.meta.where('incidentId').equals(incidentId).first();
    return row?.serverSeq;
  }

  /**
   * Store the pull cursor. Never moves it backwards (B13 fix round 1): when two
   * engines overlap (provider + background run, two tabs), the one finishing
   * last must not undo the other's progress.
   */
  async setCursor(incidentId: string, serverSeq: number): Promise<void> {
    const db = await this.ensureDb();
    const row = await db.meta.where('incidentId').equals(incidentId).first();
    if (row && row.serverSeq >= serverSeq) return;
    await db.meta.put({ incidentId, serverSeq });
  }

  // ---------------------------------------------------------------------------
  // Blobs
  // ---------------------------------------------------------------------------

  async addBlob(hash: string, data: ArrayBuffer, incidentId?: string): Promise<void> {
    const db = await this.ensureDb();
    await db.blobs.put({ hash, data, size: data.byteLength, incidentId, failure: null });
    this.notify();
  }

  /** All queued blobs without their bytes (for the upload queue and UI). */
  async listBlobs(): Promise<BlobInfo[]> {
    const db = await this.ensureDb();
    const rows = await db.blobs.toArray();
    return rows.map(({ hash, size, incidentId, failure }) => ({ hash, size, incidentId, failure }));
  }

  /** Mark (or clear, with null) a permanent upload failure. */
  async setBlobFailure(hash: string, failure: BlobUploadFailure | null): Promise<void> {
    const db = await this.ensureDb();
    await db.blobs.update(hash, { failure });
    this.notify();
  }

  async getBlob(hash: string): Promise<ArrayBuffer | undefined> {
    const db = await this.ensureDb();
    const row = await db.blobs.where('hash').equals(hash).first();
    return row?.data;
  }

  async removeBlob(hash: string): Promise<void> {
    const db = await this.ensureDb();
    await db.blobs.delete(hash);
    this.notify();
  }

  // ---------------------------------------------------------------------------
  // Read notifications (client-only read/unread state, M34)
  // ---------------------------------------------------------------------------

  /** Notification ids already marked read for the incident. */
  async getReadNotificationIds(incidentId: string): Promise<string[]> {
    const db = await this.ensureDb();
    const rows = await db.readNotifications.where('incidentId').equals(incidentId).toArray();
    return rows.map((r) => r.notificationId);
  }

  async markNotificationRead(incidentId: string, notificationId: string): Promise<void> {
    const db = await this.ensureDb();
    await db.readNotifications.put({
      key: `${incidentId}:${notificationId}`,
      incidentId,
      notificationId,
    });
  }

  async markAllNotificationsRead(incidentId: string, notificationIds: string[]): Promise<void> {
    const db = await this.ensureDb();
    await db.readNotifications.bulkPut(
      notificationIds.map((notificationId) => ({
        key: `${incidentId}:${notificationId}`,
        incidentId,
        notificationId,
      })),
    );
  }

  // ---------------------------------------------------------------------------
  // Lifecycle
  // ---------------------------------------------------------------------------

  async close(): Promise<void> {
    if (this.db) {
      await this.db.close();
      this.db = null;
    }
  }

  /**
   * Delete this user's whole local database. Opens it first when this
   * instance has no handle yet (a no-op if the database does not exist).
   */
  /**
   * Close for good (logout): any later read or write rejects instead of
   * silently re-opening and re-creating the database. delete() still works.
   */
  async shutdown(): Promise<void> {
    this.shut = true;
    await this.close();
  }

  /** How long delete() waits for other tabs to close the database. */
  static DELETE_BLOCKED_TIMEOUT_MS = 5000;

  async delete(): Promise<void> {
    // Deliberately bypasses the shut-down guard: delete by name, no reuse.
    this.shut = false;
    try {
      const db = await this.ensureDb();
      // Another tab with an open handle blocks the delete until it closes
      // (B13 fix round 1: other tabs are told to shut down via
      // authBroadcast). Wait a bounded time, then fail loudly so the user
      // sees that the local data was not deleted.
      db.onBlocked(() => console.warn('Deleting local data: waiting for other tabs to close it'));
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          db.delete(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(
              () =>
                reject(
                  new Error(
                    'Deleting local data is blocked: another tab still has it open',
                  ),
                ),
              LocalStore.DELETE_BLOCKED_TIMEOUT_MS,
            );
          }),
        ]);
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    } finally {
      this.db = null;
      this.shut = true;
    }
  }

  // ---------------------------------------------------------------------------
  // React live query hook
  // ---------------------------------------------------------------------------

  useEntity(entityId: string | null) {
    void entityId;
    return undefined;
  }

  useRecordsByIncident(incidentId: string | null) {
    void incidentId;
    return [];
  }
}
