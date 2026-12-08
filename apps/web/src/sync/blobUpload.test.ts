// Blob upload queue — B12 fix round 1 (plan.md §5.6: bytes are queued in
// Dexie `blobs` while offline and uploaded when connected).
//
// Accept: pending uploads come from Dexie (survive a reload), are uploaded
// automatically after a successful sync, 413/403 become a stored per-item
// failure that is not retried automatically, transient errors are retried.

import { describe, expect, it, afterEach, vi } from 'vitest';
import '../testMockDexie.js';
import { newRecord, hlcInitialState } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { pendingBlobsForIncident, uploadPendingBlobs } from './blobUpload.js';
import { SyncEngine } from '../syncEngine.js';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function bytes(s: string): ArrayBuffer {
  return new TextEncoder().encode(s).buffer as ArrayBuffer;
}

type Call = { url: string; init?: RequestInit };

function mockFetch(answer: (url: string) => Response | Promise<Response>): Call[] {
  const calls: Call[] = [];
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return answer(url);
  });
  return calls;
}

const uploadCalls = (calls: Call[]) =>
  calls.filter((c) => c.url.includes('/api/attachments') && c.init?.method === 'POST');

describe('blob upload queue (B12 fix round 1)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uploads the incident\'s pending blobs as raw bytes and removes them on success', async () => {
    const store = new LocalStore({ userId: 'u-blob-1' });
    await store.addBlob(HASH_A, bytes('first'), 'inc-1');
    await store.addBlob(HASH_B, bytes('other incident'), 'inc-2');
    const calls = mockFetch(() => new Response('{}', { status: 201 }));

    const result = await uploadPendingBlobs(store, 'inc-1');

    const posts = uploadCalls(calls);
    expect(posts).toHaveLength(1);
    const u = new URL(posts[0].url, 'http://localhost');
    expect(u.searchParams.get('incidentId')).toBe('inc-1');
    expect(u.searchParams.get('hash')).toBe(HASH_A);
    expect(result).toEqual({ uploaded: 1, transientFailures: 0, unauthorized: false });
    expect(await store.getBlob(HASH_A)).toBeUndefined();
    // The other incident's blob is untouched.
    expect(await store.getBlob(HASH_B)).toBeDefined();
  });

  it('pending uploads are read from Dexie (not memory), including their failure', async () => {
    const store = new LocalStore({ userId: 'u-blob-2' });
    await store.addBlob(HASH_A, bytes('queued before reload'), 'inc-1');
    await store.setBlobFailure(HASH_A, 'tooLarge');
    const pending = await pendingBlobsForIncident(store, 'inc-1');
    expect(pending).toEqual([
      { hash: HASH_A, size: 20, incidentId: 'inc-1', failure: 'tooLarge' },
    ]);
  });

  it('413 and 403 become a stored failure and are not retried automatically', async () => {
    const store = new LocalStore({ userId: 'u-blob-3' });
    await store.addBlob(HASH_A, bytes('too big'), 'inc-1');
    await store.addBlob(HASH_B, bytes('not allowed'), 'inc-1');
    const calls = mockFetch((url) =>
      url.includes(HASH_A) ? new Response('{}', { status: 413 }) : new Response('{}', { status: 403 }),
    );

    await uploadPendingBlobs(store, 'inc-1');
    const pending = await pendingBlobsForIncident(store, 'inc-1');
    const byHash = Object.fromEntries(pending.map((p) => [p.hash, p.failure]));
    expect(byHash[HASH_A]).toBe('tooLarge');
    expect(byHash[HASH_B]).toBe('forbidden');
    expect(uploadCalls(calls)).toHaveLength(2);

    // Automatic run: skipped.
    await uploadPendingBlobs(store, 'inc-1');
    expect(uploadCalls(calls)).toHaveLength(2);

    // Manual retry: tried again.
    await uploadPendingBlobs(store, 'inc-1', { includeFailed: true });
    expect(uploadCalls(calls)).toHaveLength(4);
  });

  it('a server error or network error keeps the blob pending (retried later)', async () => {
    const store = new LocalStore({ userId: 'u-blob-4' });
    await store.addBlob(HASH_A, bytes('retry me'), 'inc-1');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));
    const result = await uploadPendingBlobs(store, 'inc-1');
    expect(result.transientFailures).toBe(1);
    const pending = await pendingBlobsForIncident(store, 'inc-1');
    expect(pending).toHaveLength(1);
    expect(pending[0].failure ?? null).toBeNull();
  });

  it('a legacy blob without incidentId belongs to the incident whose attachment record has its hash', async () => {
    const store = new LocalStore({ userId: 'u-blob-5' });
    await store.addBlob(HASH_A, bytes('legacy'));
    const { record } = newRecord({
      entityId: 'attach-1',
      entityType: 'attachment',
      incidentId: 'inc-1',
      parentIds: [],
      functionId: null,
      authorId: 'u-blob-5',
      deviceId: 'dev',
      schemaVersion: 1,
      payload: { filename: 'x.txt', mime: 'text/plain', size: 6, hash: HASH_A, linkedEntityIds: [] },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: hlcInitialState(),
    });
    await store.ingestRemoteRecords([record]);
    expect((await pendingBlobsForIncident(store, 'inc-1')).map((p) => p.hash)).toEqual([HASH_A]);
    expect(await pendingBlobsForIncident(store, 'inc-2')).toEqual([]);
  });

  it('the sync engine uploads pending blobs after a successful sync', async () => {
    const store = new LocalStore({ userId: 'u-blob-6' });
    await store.addBlob(HASH_A, bytes('engine'), 'inc-1');
    const calls = mockFetch((url) => {
      if (url.includes('/api/sync/pull')) {
        return new Response(JSON.stringify({ records: [], nextSince: 0, hasMore: false }), {
          status: 200,
        });
      }
      if (url.includes('/api/attachments')) return new Response('{}', { status: 201 });
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    });
    const engine = new SyncEngine(store, 'u-blob-6', 'inc-1', '');
    engine.running = true;
    try {
      await engine.syncOnce();
      await engine.settleUploads();
      expect(uploadCalls(calls)).toHaveLength(1);
      expect(await store.getBlob(HASH_A)).toBeUndefined();
    } finally {
      engine.stop();
    }
  });
});
