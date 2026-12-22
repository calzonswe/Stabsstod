import { describe, expect, it, beforeEach, afterEach, vi } from 'vitest';
import { indexedDB } from 'fake-indexeddb';
import type { RecordEnvelope } from '@stabsstod/shared';
import { LocalStore } from './localStore.js';
import { INCIDENT_STATUS_EVENT, SyncEngine } from './syncEngine.js';
import type { LocalStore as LocalStoreType } from './localStore.js';
import type { SyncEngine as SyncEngineType } from './syncEngine.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

(globalThis as any).indexedDB = indexedDB;

class MockEventSource {
  static instances: MockEventSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private handlers: Record<string, Array<(e?: { data: string }) => void>> = {};
  constructor() {
    MockEventSource.instances.push(this);
    setTimeout(() => this.onopen?.(), 0);
  }
  addEventListener(type: string, handler: (e?: { data: string }) => void): void {
    (this.handlers[type] ??= []).push(handler);
  }
  removeEventListener(type: string, handler: (e?: { data: string }) => void): void {
    this.handlers[type] = (this.handlers[type] ?? []).filter((h) => h !== handler);
  }
  /** Test helper: fire a named event (e.g. 'records'). */
  emit(type: string, data?: string): void {
    for (const h of this.handlers[type] ?? []) h(data === undefined ? undefined : { data });
  }
  close(): void {
    this.handlers = {};
  }
}
(globalThis as any).EventSource = MockEventSource as any;

(globalThis as any).__TEST_DEXIE__ = class {
  records = makeMockTable();
  outbox = makeMockTable();
  entities = makeMockTable();
  meta = makeMockTable();
  blobs = makeMockTable('hash');
  async transaction(_mode: string, _a: unknown, _b: unknown, fn: () => Promise<void>) {
    return fn();
  }
  version() {
    return this;
  }
  upgrade() {
    return this;
  }
  stores() {
    return this;
  }
  async close() {
    return undefined;
  }
  async delete() {
    return undefined;
  }
};

function makeMockTable(keyField?: string) {
  const data = new Map<string, any>();
  return {
    async put(keyOrRecord: any, value?: any) {
      if (value === undefined) {
        const key =
          (keyField ? keyOrRecord[keyField] : undefined) ??
          keyOrRecord.id ??
          keyOrRecord.entityId ??
          keyOrRecord.incidentId ??
          keyOrRecord.hash;
        if (key !== undefined) data.set(key, keyOrRecord);
      } else {
        data.set(keyOrRecord, value);
      }
      return undefined;
    },
    async bulkPut(items: any[]) {
      items.forEach((i) => {
        const key = i.id ?? i.entityId ?? i.incidentId ?? i.hash;
        if (key !== undefined) data.set(key, i);
      });
      return undefined;
    },
    async get(key: any) {
      return data.get(key);
    },
    async delete(key: string) {
      data.delete(key);
      return undefined;
    },
    async toArray() {
      return Array.from(data.values());
    },
    where(field: string) {
      return {
        anyOf: (values: any[]) => ({
          async toArray() {
            const result: any[] = [];
            for (const v of data.values()) {
              if (values.includes(v[field])) result.push(v);
            }
            return result;
          },
          async first() {
            for (const v of data.values()) {
              if (values.includes(v[field])) return v;
            }
            return undefined;
          },
        }),
        equals: (value: any) => ({
          async toArray() {
            const result: any[] = [];
            for (const v of data.values()) {
              if (v[field] === value) result.push(v);
            }
            return result;
          },
          async first() {
            for (const v of data.values()) {
              if (v[field] === value) return v;
            }
            return undefined;
          },
        }),
      };
    },
    async update(key: string, changes: any) {
      const existing = data.get(key);
      if (existing) data.set(key, { ...existing, ...changes });
    },
  };
}

const INCIDENT = 'incident-1';
const BASE_URL = 'http://localhost:3000';

function makeRecord(overrides: Record<string, unknown> = {}): RecordEnvelope {
  return {
    id: `rec-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    entityId: 'entity-1',
    entityType: 'log_entry',
    incidentId: INCIDENT,
    parentIds: [],
    functionId: 'fn-1',
    authorId: 'author-1',
    deviceId: 'device-1',
    hlc: '000000000000001-00001-device-1',
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload: {
      text: 'test',
      category: 'info',
      eventTime: new Date().toISOString(),
      visibility: 'incident',
    },
    ...overrides,
  };
}

interface FakePushResult {
  status: 'accepted' | 'duplicate' | 'rejected';
  serverSeq?: number;
  reason?: string;
}

class FakeAPI {
  records: Map<string, RecordEnvelope & { serverSeq: number }> = new Map();
  serverSeq = 0;
  fail = false;
  members: Map<string, Set<string>> = new Map();

  addMember(incidentId: string, userId: string): void {
    let s = this.members.get(incidentId);
    if (!s) {
      s = new Set();
      this.members.set(incidentId, s);
    }
    s.add(userId);
  }

  isMember(incidentId: string, userId: string): boolean {
    return this.members.get(incidentId)?.has(userId) ?? false;
  }

  async handlePush(body: {
    incidentId: string;
    records: RecordEnvelope[];
  }): Promise<{ results: FakePushResult[] }> {
    if (this.fail) throw new TypeError('Failed to fetch');
    if (!this.isMember(body.incidentId, 'usera') && !this.isMember(body.incidentId, 'userb')) {
      return { results: [{ status: 'rejected', reason: 'not a member' }] };
    }
    const results: FakePushResult[] = [];
    for (const record of body.records) {
      if (this.records.has(record.id)) {
        results.push({ status: 'duplicate' });
        continue;
      }
      this.serverSeq += 1;
      this.records.set(record.id, { ...record, serverSeq: this.serverSeq });
      results.push({ status: 'accepted', serverSeq: this.serverSeq });
    }
    return { results };
  }

  async handlePull(params: {
    incidentId: string;
    since: number;
    limit: number;
  }): Promise<{ records: RecordEnvelope[]; nextSince: number; hasMore: boolean }> {
    if (this.fail) throw new TypeError('Failed to fetch');
    const all = Array.from(this.records.values())
      .filter((r) => r.incidentId === params.incidentId && r.serverSeq > params.since)
      .sort((a, b) => a.serverSeq - b.serverSeq)
      .slice(0, params.limit);
    const nextSince = all.length > 0 ? all[all.length - 1].serverSeq : params.since;
    return {
      records: all,
      nextSince,
      hasMore: all.length === params.limit,
    };
  }
}

let fakeAPI: FakeAPI;

function makeFetchStub(): {
  api: FakeAPI;
} {
  fakeAPI = new FakeAPI();
  fakeAPI.addMember(INCIDENT, 'usera');
  fakeAPI.addMember(INCIDENT, 'userb');

  async function fetchFn(input: any, init?: any): Promise<Response> {
    if (fakeAPI.fail) {
      throw new TypeError('Failed to fetch');
    }
    const url = typeof input === 'string' ? input : String(input);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;

    if (url.includes('/api/sync/push') && method === 'POST') {
      const res = await fakeAPI.handlePush(body);
      return { ok: true, status: 200, json: async () => res } as unknown as Response;
    }
    if (url.includes('/api/sync/pull') && method === 'GET') {
      const since = Number(new URL(url).searchParams.get('since')) || 0;
      const limit = Math.min(Number(new URL(url).searchParams.get('limit')) || 500, 500);
      const res = await fakeAPI.handlePull({
        incidentId: new URL(url).searchParams.get('incidentId') ?? INCIDENT,
        since,
        limit,
      });
      return { ok: true, status: 200, json: async () => res } as unknown as Response;
    }
    return {
      ok: false,
      status: 404,
      json: async () => ({ error: 'not found' }),
    } as unknown as Response;
  }

  globalThis.fetch = fetchFn as typeof fetch;

  return { api: fakeAPI };
}

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: () => undefined,
}));

describe('SyncEngine — status', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'user-1' });
    engine = new SyncEngine(store, 'user-1', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
  });

  it('marks rejected records in outbox', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/api/sync/push') && init?.method === 'POST') {
        const records = JSON.parse(String(init.body)).records;
        const results = records.map((_r: any, i: number) =>
          i === 0
            ? { status: 'rejected' as const, reason: 'forbidden: cannot write' }
            : { status: 'accepted' as const },
        );
        return { ok: true, status: 200, json: async () => ({ results }) } as unknown as Response;
      }
      return originalFetch(input, init);
    };

    const r1 = makeRecord({ id: 'rec-reject-1' });
    const r2 = makeRecord({ id: 'rec-reject-2' });
    await store.addLocalRecord(r1);
    await store.addLocalRecord(r2);

    await engine.start();
    await engine.syncOnce();
    await engine.settle();

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].id).toBe('rec-reject-1');
    expect(outbox[0].status).toBe('rejected');
    expect(outbox[0].reason).toBe('forbidden: cannot write');

    const status = engine.getStatus();
    expect(status.state).toBe('problems');
    expect(status.problemCount).toBe(1);

    globalThis.fetch = originalFetch;
  });

  it('goes offline when fetch fails', async () => {
    fakeAPI.fail = true;
    engine.running = true;
    const record = makeRecord({ id: 'rec-offline-1' });
    await store.addLocalRecord(record);

    await engine.syncOnce();
    await engine.settle();

    const outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    // Record should remain in outbox (not removed by successful push)
    expect(outbox[0].id).toBe(record.id);

    const status = engine.getStatus();
    expect(status.state).toBe('offline');

    fakeAPI.fail = false;
  });

  it('retryRejected resets all rejected entries to pending and pushes them', async () => {
    let pushes = 0;
    const pushedIds: string[] = [];
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/api/sync/push') && init?.method === 'POST') {
        pushes++;
        const records = JSON.parse(String(init.body)).records;
        for (const r of records) pushedIds.push(r.id);
        const results = records.map(() =>
          pushes === 1
            ? { status: 'rejected' as const, reason: 'nope' }
            : { status: 'accepted' as const },
        );
        return { ok: true, status: 200, json: async () => ({ results }) } as unknown as Response;
      }
      return originalFetch(input, init);
    };
    try {
      await store.addLocalRecord(makeRecord({ id: 'rr-1' }));
      await store.addLocalRecord(makeRecord({ id: 'rr-2' }));
      await engine.start();
      await engine.syncOnce();
      expect((await store.getOutbox()).every((e) => e.status === 'rejected')).toBe(true);
      expect(engine.getStatus().problemCount).toBe(2);

      pushedIds.length = 0;
      await engine.retryRejected();
      await engine.settle();

      expect(pushedIds.sort()).toEqual(['rr-1', 'rr-2']);
      expect(await store.getOutbox()).toHaveLength(0);
      expect(engine.getStatus()).toMatchObject({ state: 'synced', problemCount: 0 });
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('retries rejected records and clears problems', async () => {
    let callCount = 0;
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/api/sync/push') && init?.method === 'POST') {
        callCount++;
        const records = JSON.parse(String(init.body)).records;
        const results = records.map(() =>
          callCount === 1
            ? { status: 'rejected' as const, reason: 'temporary failure' }
            : { status: 'accepted' as const },
        );
        return { ok: true, status: 200, json: async () => ({ results }) } as unknown as Response;
      }
      return originalFetch(input, init);
    };

    const record = makeRecord({ id: 'rec-retry-1' });
    await store.addLocalRecord(record);

    await engine.start();
    await engine.syncOnce();

    let outbox = await store.getOutbox();
    expect(outbox.length).toBe(1);
    expect(outbox[0].status).toBe('rejected');

    await engine.retryProblem(outbox[0].id);
    await engine.syncOnce();
    await engine.settle();

    outbox = await store.getOutbox();
    expect(outbox.length).toBe(0);

    const status = engine.getStatus();
    expect(status.state).toBe('synced');

    globalThis.fetch = originalFetch;
  });

  it('onStatusChange notifies listeners', () => {
    const listener = vi.fn();
    const unsubscribe = engine.onStatusChange(listener);

    engine.setStatus({ state: 'syncing', pendingCount: 1, problemCount: 0 });
    expect(listener).toHaveBeenCalledWith({
      state: 'syncing',
      pendingCount: 1,
      problemCount: 0,
    });

    unsubscribe();
    engine.setStatus({ state: 'synced', pendingCount: 0, problemCount: 0 });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('SyncEngine — integration', () => {
  let storeA: LocalStoreType;
  let storeB: LocalStoreType;
  let engineA: SyncEngineType;
  let engineB: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    storeA = new LocalStore({ userId: 'usera' });
    storeB = new LocalStore({ userId: 'userb' });
    engineA = new SyncEngine(storeA, 'usera', INCIDENT, BASE_URL);
    engineB = new SyncEngine(storeB, 'userb', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engineA.settle();
    await engineB.settle();
    engineA.stop();
    engineB.stop();
    await storeA.close();
    await storeB.close();
  });

  it('A and B converge', async () => {
    engineA.running = true;
    engineB.running = true;
    const recA = makeRecord({ id: 'rec-int-a', authorId: 'usera' });
    await storeA.addLocalRecord(recA);
    const recB = makeRecord({ id: 'rec-int-b', entityId: 'entity-2', authorId: 'userb' });
    await storeB.addLocalRecord(recB);
    await engineA.syncOnce();
    await engineB.syncOnce();
    expect((await storeA.getOutbox()).length).toBe(0);
    expect((await storeB.getOutbox()).length).toBe(0);
  });

  it('A goes offline, edits, reconnects, and converges', async () => {
    engineA.running = true;
    engineB.running = true;
    const recA1 = makeRecord({ id: 'rec-off-a1', authorId: 'usera' });
    await storeA.addLocalRecord(recA1);
    await engineA.syncOnce();
    expect((await storeA.getOutbox()).length).toBe(0);
    const recA2 = makeRecord({ id: 'rec-off-a2', authorId: 'usera' });
    await storeA.addLocalRecord(recA2);
    expect((await storeA.getOutbox()).length).toBe(1);
    const recB = makeRecord({ id: 'rec-off-b', entityId: 'entity-2', authorId: 'userb' });
    await storeB.addLocalRecord(recB);
    await engineB.syncOnce();
    expect((await storeB.getOutbox()).length).toBe(0);
    await engineA.syncOnce();
    expect((await storeA.getOutbox()).length).toBe(0);
    await engineA.syncOnce();
    await engineB.syncOnce();
    const recordsA = await storeA.getRecordsByIncident(INCIDENT);
    const recordsB = await storeB.getRecordsByIncident(INCIDENT);
    expect(recordsA.map((r: RecordEnvelope) => r.id).sort()).toEqual(
      ['rec-off-a1', 'rec-off-a2', 'rec-off-b'].sort(),
    );
    expect(recordsB.map((r: RecordEnvelope) => r.id).sort()).toEqual(
      ['rec-off-a1', 'rec-off-a2', 'rec-off-b'].sort(),
    );
  });

  it('duplicate delivery is harmless', async () => {
    engineA.running = true;
    const recA = makeRecord({ id: 'rec-dup-1', authorId: 'usera' });
    await storeA.addLocalRecord(recA);
    await engineA.syncOnce();
    expect((await storeA.getOutbox()).length).toBe(0);
    await storeA.addLocalRecord(recA);
    await engineA.syncOnce();
    expect((await storeA.getOutbox()).length).toBe(0);
  });
});

describe('SyncEngine — same-origin baseUrl (M39)', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'user-sameorigin' });
    // IncidentDetail wires the engine without a baseUrl: endpoints must
    // resolve against the page origin (constructor default is '').
    engine = new SyncEngine(store, 'user-sameorigin', INCIDENT);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
  });

  it('pushes and pulls against same-origin endpoints with an empty baseUrl', async () => {
    // Seed a remote record on the "server" so the pull has something to fetch.
    const remote = makeRecord({ id: 'rec-sameorigin-remote', entityId: 'entity-remote' });
    fakeAPI.serverSeq += 1;
    fakeAPI.records.set(remote.id, { ...remote, serverSeq: fakeAPI.serverSeq });

    const local = makeRecord({ id: 'rec-sameorigin-local' });
    await store.addLocalRecord(local);

    await engine.start();
    await engine.syncOnce();
    await engine.settle();

    // The local record was pushed (outbox drained, no errors).
    expect((await store.getOutbox()).length).toBe(0);
    // The remote record was pulled into the local store.
    const ids = (await store.getRecordsByIncident(INCIDENT)).map((r: RecordEnvelope) => r.id);
    expect(ids).toContain('rec-sameorigin-remote');
    // An empty baseUrl must not throw and must not look like an offline state.
    expect(engine.getStatus().state).toBe('synced');
  });
});

describe('SyncEngine — trigger loss (M39)', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'user-race' });
    engine = new SyncEngine(store, 'user-race', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
  });

  /**
   * Gate the first pull behind a promise so the test can control exactly
   * when it runs, and return a fixed empty response for it. Later pulls
   * delegate to the real fetch stub (reading from fakeAPI).
   */
  function gateFirstPull() {
    let release: () => void = () => {};
    const gate = new Promise<void>((res) => (release = res));
    let pullCount = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = typeof input === 'string' ? input : String(input);
      if (url.includes('/api/sync/pull')) {
        pullCount += 1;
        if (pullCount === 1) {
          await gate;
          // At the moment this pull executes, the server has no new records.
          return {
            ok: true,
            status: 200,
            json: async () => ({ records: [], nextSince: 0, hasMore: false }),
          } as unknown as Response;
        }
        return realFetch(input, init);
      }
      return realFetch(input, init);
    }) as typeof fetch;
    return {
      release,
      pullCount: () => pullCount,
      restore: () => {
        globalThis.fetch = realFetch;
      },
    };
  }

  it('an incident-status SSE event is re-announced as a window event (D5 fix round 1)', async () => {
    await engine.start();
    const sse = MockEventSource.instances.at(-1)!;
    const seen: unknown[] = [];
    const onStatus = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(INCIDENT_STATUS_EVENT, onStatus);
    sse.emit('incident-status', JSON.stringify({ type: 'incident-status', incidentId: INCIDENT, status: 'closed' }));
    sse.emit('incident-status', 'not json');
    window.removeEventListener(INCIDENT_STATUS_EVENT, onStatus);
    expect(seen).toEqual([{ incidentId: INCIDENT, status: 'closed' }]);
  });

  it('a records event arriving during an in-flight sync is not lost', async () => {
    const gated = gateFirstPull();
    await engine.start(); // starts sync #1 (its pull is gated) + connects SSE
    const sse = MockEventSource.instances.at(-1)!;
    await expect.poll(gated.pullCount).toBe(1);

    // The server receives another client's record while our pull has
    // already executed (it returned empty above).
    const late = makeRecord({ id: 'rec-race-late', entityId: 'entity-race' });
    fakeAPI.serverSeq += 1;
    fakeAPI.records.set(late.id, { ...late, serverSeq: fakeAPI.serverSeq });

    // Release the gated pull, then — while sync #1 is still in flight —
    // deliver the SSE broadcast for the late record.
    gated.release();
    sse.emit('records');

    // The engine must run a follow-up sync and pull the late record.
    await expect
      .poll(async () =>
        (await store.getRecordsByIncident(INCIDENT)).some((r) => r.id === 'rec-race-late'),
      )
      .toBe(true);

    gated.restore();
  }, 10_000);

  it('pulls new records when the SSE connection opens (catch-up)', async () => {
    // The record lands on the server while our SSE connection is down, so
    // no broadcast is delivered; only the open-time catch-up can find it.
    const remote = makeRecord({ id: 'rec-sse-open-remote', entityId: 'entity-sse-open' });
    fakeAPI.serverSeq += 1;
    fakeAPI.records.set(remote.id, { ...remote, serverSeq: fakeAPI.serverSeq });

    const gated = gateFirstPull();
    await engine.start(); // sync #1 gated + SSE "opens" shortly after
    gated.release(); // sync #1 completes with no records

    await expect
      .poll(async () =>
        (await store.getRecordsByIncident(INCIDENT)).some((r) => r.id === 'rec-sse-open-remote'),
      )
      .toBe(true);

    gated.restore();
  }, 10_000);
});

describe('SyncEngine — triggers', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'usera' });
    engine = new SyncEngine(store, 'usera', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
  });

  it('pushes a local write without any other trigger', async () => {
    await engine.start();
    await engine.settle();
    await store.addLocalRecord(makeRecord({ id: 'rec-trigger-1', authorId: 'usera' }));
    await vi.waitFor(() => expect(fakeAPI.records.has('rec-trigger-1')).toBe(true), {
      timeout: 1000,
    });
  });

  it('shows "offline" with the pending count after a local write while the browser is offline (E1)', async () => {
    await engine.start();
    await engine.settle();
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    try {
      await store.addLocalRecord(makeRecord({ id: 'rec-off-1', authorId: 'usera' }));
      await vi.waitFor(
        () => expect(engine.getStatus()).toMatchObject({ state: 'offline', pendingCount: 1 }),
        { timeout: 1000 },
      );
      expect(fakeAPI.records.has('rec-off-1')).toBe(false);
    } finally {
      onLine.mockRestore();
    }
  });

  it('retries periodically while records are pending', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await engine.start();
      await engine.settle();
      fakeAPI.fail = true;
      await store.addLocalRecord(makeRecord({ id: 'rec-retry-1', authorId: 'usera' }));
      await engine.settle();
      fakeAPI.fail = false;
      await vi.advanceTimersByTimeAsync(SyncEngine.PERIODIC_MS + 100);
      await engine.settle();
      expect(fakeAPI.records.has('rec-retry-1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops listening after stop()', async () => {
    await engine.start();
    await engine.settle();
    engine.stop();
    await store.addLocalRecord(makeRecord({ id: 'rec-after-stop', authorId: 'usera' }));
    await new Promise((r) => setTimeout(r, 50));
    expect(fakeAPI.records.has('rec-after-stop')).toBe(false);
  });
});

describe('SyncEngine — fix round 1', () => {
  let store: LocalStoreType;
  let engine: SyncEngineType;

  beforeEach(() => {
    makeFetchStub();
    store = new LocalStore({ userId: 'usera' });
    engine = new SyncEngine(store, 'usera', INCIDENT, BASE_URL);
  });

  afterEach(async () => {
    await engine.settle();
    engine.stop();
    await store.close();
    vi.useRealTimers();
  });

  it('SSE reconnect timer is cleared by stop()', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await engine.start();
    await engine.settle();
    MockEventSource.instances.at(-1)!.onerror?.();
    const before = MockEventSource.instances.length;
    engine.stop();
    await vi.advanceTimersByTimeAsync(40_000);
    expect(MockEventSource.instances.length).toBe(before);
  });

  it('retries a failed sync after ~1 s, then ~2 s', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await engine.start();
    await vi.advanceTimersByTimeAsync(50); // let the mock SSE onopen sync run
    await engine.settle();
    let pushes = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      if (String(input).includes('/api/sync/push')) {
        pushes += 1;
        throw new TypeError('Failed to fetch');
      }
      return realFetch(input, init);
    }) as typeof fetch;
    await store.addLocalRecord(makeRecord({ id: 'rec-backoff', authorId: 'usera' }));
    await engine.settle();
    expect(pushes).toBe(1);
    await vi.advanceTimersByTimeAsync(1100);
    await engine.settle();
    expect(pushes).toBe(2);
    await vi.advanceTimersByTimeAsync(1500);
    await engine.settle();
    expect(pushes).toBe(2); // next retry is 2 s away
    await vi.advanceTimersByTimeAsync(700);
    await engine.settle();
    expect(pushes).toBe(3);
  });

  it('never stays in syncing after an HTTP 5xx; keeps pendingCount', async () => {
    await engine.start();
    await engine.settle();
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      if (String(input).includes('/api/sync/push')) {
        return { ok: false, status: 503, json: async () => ({}) } as unknown as Response;
      }
      return realFetch(input, init);
    }) as typeof fetch;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.addLocalRecord(makeRecord({ id: 'rec-5xx', authorId: 'usera' }));
    await engine.settle();
    expect(engine.getStatus().state).toBe('error');
    expect(engine.getStatus().pendingCount).toBe(1);
  });

  it('idle periodic tick does not flip status to syncing', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await engine.start();
    await engine.settle();
    await vi.advanceTimersByTimeAsync(100);
    const states: string[] = [];
    engine.onStatusChange((s) => states.push(s.state));
    await vi.advanceTimersByTimeAsync(SyncEngine.PERIODIC_MS * 2 + 100);
    await engine.settle();
    expect(states).not.toContain('syncing');
  });
});

describe('SyncEngine — 401 (B6)', () => {
  it('calls onUnauthorized, keeps the outbox and stops retrying', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    const originalFetch = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return { ok: false, status: 401, json: async () => ({}) } as unknown as Response;
    }) as typeof fetch;
    const store = new LocalStore({ userId: 'user-401' });
    const onUnauthorized = vi.fn();
    const engine = new SyncEngine(store, 'user-401', INCIDENT, BASE_URL, { onUnauthorized });
    try {
      await store.addLocalRecord(makeRecord({ id: 'rec-401' }));
      const before = (await store.getPendingOutbox()).length;
      expect(before).toBe(1);
      await engine.start();
      await engine.settle();
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
      expect((await store.getPendingOutbox()).length).toBe(before);
      const callsAfter401 = calls;
      await vi.advanceTimersByTimeAsync(120_000);
      expect(calls).toBe(callsAfter401);
      expect(onUnauthorized).toHaveBeenCalledTimes(1);
    } finally {
      engine.stop();
      await store.close();
      globalThis.fetch = originalFetch;
      vi.useRealTimers();
    }
  });
});

describe('SyncEngine — one incident per engine (B13)', () => {
  it('pushes only its own incident\'s outbox entries and counts only them', async () => {
    const originalFetch = globalThis.fetch;
    const pushed: Array<{ incidentId: string; ids: string[] }> = [];
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input);
      if (url.includes('/api/sync/push')) {
        const body = JSON.parse(String(init.body));
        pushed.push({ incidentId: body.incidentId, ids: body.records.map((r: any) => r.id) });
        const results = body.records.map(() => ({ status: 'accepted' }));
        return { ok: true, status: 200, json: async () => ({ results }) } as unknown as Response;
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({ records: [], nextSince: 0, hasMore: false }),
      } as unknown as Response;
    }) as typeof fetch;
    const store = new LocalStore({ userId: 'user-b13' });
    const engine = new SyncEngine(store, 'user-b13', 'inc-A', BASE_URL);
    try {
      await store.addLocalRecord(makeRecord({ id: 'rec-A', incidentId: 'inc-A' }));
      await store.addLocalRecord(makeRecord({ id: 'rec-B', incidentId: 'inc-B', entityId: 'e-B' }));
      await engine.runOnce();
      expect(pushed).toEqual([{ incidentId: 'inc-A', ids: ['rec-A'] }]);
      // B's entry is untouched (not rejected with "incidentId mismatch").
      const outbox = await store.getOutbox();
      expect(outbox.map((e) => [e.id, e.status])).toEqual([['rec-B', 'pending']]);
      expect(engine.getStatus().pendingCount).toBe(0);
      expect(engine.running).toBe(false);
    } finally {
      engine.stop();
      await store.close();
      globalThis.fetch = originalFetch;
    }
  });

  it('runOnce opens no SSE connection and leaves no timers or listeners', async () => {
    makeFetchStub();
    const store = new LocalStore({ userId: 'user-b13-once' });
    const engine = new SyncEngine(store, 'user-b13-once', INCIDENT, BASE_URL);
    const before = MockEventSource.instances.length;
    try {
      await engine.runOnce();
      expect(MockEventSource.instances.length).toBe(before);
      expect(engine.running).toBe(false);
      // A local write after the run triggers nothing.
      await store.addLocalRecord(makeRecord({ id: 'rec-after' }));
      await engine.settle();
      expect(fakeAPI.records.has('rec-after')).toBe(false);
    } finally {
      await store.close();
    }
  });
});

describe('SyncEngine — push batches respect the server body limit', () => {
  const LIMIT = 1024 * 1024; // Fastify's limit on POST /api/sync/push
  let sizes: number[];
  let accepted: Set<string>;

  beforeEach(() => {
    sizes = [];
    accepted = new Set();
    vi.stubGlobal('fetch', async (input: unknown, init?: { body?: string }) => {
      const url = String(input);
      if (url.includes('/api/sync/push')) {
        const body = init!.body!;
        const bytes = new TextEncoder().encode(body).length;
        sizes.push(bytes);
        if (bytes > LIMIT) return new Response('{}', { status: 413 });
        const { records } = JSON.parse(body) as { records: RecordEnvelope[] };
        records.forEach((r) => accepted.add(r.id));
        return Response.json({ results: records.map(() => ({ status: 'accepted' })) });
      }
      return Response.json({ records: [], nextSince: 0, hasMore: false });
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const bigRecord = (id: string, chars: number) =>
    makeRecord({
      id,
      entityId: id,
      // 'å' is two bytes in UTF-8: the limit is in bytes, not characters.
      payload: {
        text: 'å'.repeat(chars),
        category: 'info',
        eventTime: new Date().toISOString(),
        visibility: 'incident',
      },
    });

  async function syncAll(records: RecordEnvelope[]) {
    const store = new LocalStore({ userId: 'usera' });
    for (const r of records) await store.addLocalRecord(r);
    const engine = new SyncEngine(store, 'usera', INCIDENT, BASE_URL);
    await engine.runOnce();
    return store;
  }

  it('sends a large backlog in several requests, each within the limit', async () => {
    const records = Array.from({ length: 100 }, (_, i) => bigRecord(`big-${i}`, 6_000));
    const store = await syncAll(records);

    expect(Math.max(...sizes)).toBeLessThanOrEqual(LIMIT);
    expect(accepted.size).toBe(100);
    expect(await store.getOutbox()).toEqual([]);
  });

  it('parks a record that can never fit and still sends the others', async () => {
    const store = await syncAll([
      bigRecord('too-big', 600_000),
      bigRecord('small', 10),
    ]);

    expect([...accepted]).toEqual(['small']);
    const left = await store.getOutbox();
    expect(left.map((e) => [e.id, e.status])).toEqual([['too-big', 'rejected']]);
    expect(left[0].reason).toContain('too large');
  });
});
