// B13: background sync for incidents whose screens are not open.
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import '../testMockDexie.js';
import type { RecordEnvelope } from '@stabsstod/shared';
import { LocalStore } from '../localStore.js';
import { SyncEngine } from '../syncEngine.js';
import { BackgroundSync } from './backgroundSync.js';
import { registerActiveSync, shutdownAllSync, backgroundPassFor } from './activeSync.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

function makeRecord(id: string, incidentId: string): RecordEnvelope {
  return {
    id,
    entityId: `entity-${id}`,
    entityType: 'log_entry',
    incidentId,
    parentIds: [],
    functionId: null,
    authorId: 'u-bg',
    deviceId: 'dev-1',
    hlc: '000000000000001-00001-dev-1',
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload: {
      text: 'offline note',
      category: 'info',
      eventTime: new Date().toISOString(),
      visibility: 'incident',
    },
  };
}

interface Call {
  url: string;
  method: string;
  body?: any;
}

let calls: Call[];
let respond: (call: Call) => Promise<Response> | Response;

function ok(body: unknown): Response {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

function defaultRespond(call: Call): Response {
  if (call.url.includes('/api/sync/push')) {
    return ok({ results: call.body.records.map(() => ({ status: 'accepted' })) });
  }
  if (call.url.includes('/api/sync/pull')) {
    return ok({ records: [], nextSince: 0, hasMore: false });
  }
  if (call.url.includes('/api/attachments')) {
    return { ok: true, status: 201, json: async () => ({}) } as unknown as Response;
  }
  return { ok: false, status: 404, json: async () => ({}) } as unknown as Response;
}

const pushes = () => calls.filter((c) => c.url.includes('/api/sync/push'));

describe('BackgroundSync (B13)', () => {
  let store: LocalStore;
  let bg: BackgroundSync;
  const cleanups: Array<() => void> = [];

  beforeEach(() => {
    calls = [];
    respond = defaultRespond;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: any, init?: any) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        const body =
          typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
        const call = { url, method, body };
        calls.push(call);
        return respond(call);
      }),
    );
    store = new LocalStore({ userId: 'u-bg' });
  });

  afterEach(async () => {
    bg?.stop();
    await bg?.settle();
    for (const c of cleanups.splice(0)) c();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('pushes a pending record for an incident that has no provider', async () => {
    await store.addLocalRecord(makeRecord('rec-A', 'inc-A'));
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    expect(pushes().map((c) => [c.body.incidentId, c.body.records.map((r: any) => r.id)])).toEqual(
      [['inc-A', ['rec-A']]],
    );
    expect(await store.getPendingOutbox()).toEqual([]);
  });

  it('picks up a record written later within one 30 s tick', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    expect(pushes()).toEqual([]);
    await store.addLocalRecord(makeRecord('rec-late', 'inc-A'));
    await vi.advanceTimersByTimeAsync(BackgroundSync.INTERVAL_MS);
    await bg.settle();
    expect(pushes().map((c) => c.body.records[0].id)).toEqual(['rec-late']);
  });

  it('runs a pass when the browser comes back online', async () => {
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    await store.addLocalRecord(makeRecord('rec-online', 'inc-A'));
    window.dispatchEvent(new Event('online'));
    await bg.settle();
    expect(pushes().map((c) => c.body.records[0].id)).toEqual(['rec-online']);
  });

  it('skips an incident while its IncidentSyncProvider engine is registered', async () => {
    await store.addLocalRecord(makeRecord('rec-A', 'inc-A'));
    await store.addLocalRecord(makeRecord('rec-B', 'inc-B'));
    const providerEngine = new SyncEngine(store, 'u-bg', 'inc-A');
    cleanups.push(registerActiveSync(providerEngine, store));
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    expect(pushes().map((c) => c.body.incidentId)).toEqual(['inc-B']);
    expect((await store.getPendingOutbox()).map((e) => e.id)).toEqual(['rec-A']);
  });

  it('uploads queued attachment bytes for an incident that is not open', async () => {
    await store.addBlob('hash-1', new Uint8Array([1, 2, 3]).buffer, 'inc-C');
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    const uploads = calls.filter((c) => c.url.includes('/api/attachments'));
    expect(uploads.length).toBe(1);
    expect(uploads[0].url).toContain('incidentId=inc-C');
    expect(await store.listBlobs()).toEqual([]);
  });

  it('stops on 401: keeps the outbox, reports once, makes no more requests', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    respond = () => ({ ok: false, status: 401, json: async () => ({}) }) as unknown as Response;
    await store.addLocalRecord(makeRecord('rec-A', 'inc-A'));
    await store.addLocalRecord(makeRecord('rec-B', 'inc-B'));
    const onUnauthorized = vi.fn();
    bg = new BackgroundSync(store, 'u-bg', { onUnauthorized });
    bg.start();
    await bg.settle();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    // The pass stopped at the first 401 instead of trying inc-B too.
    expect(calls.length).toBe(1);
    expect((await store.getPendingOutbox()).map((e) => e.id).sort()).toEqual(['rec-A', 'rec-B']);
    await vi.advanceTimersByTimeAsync(5 * BackgroundSync.INTERVAL_MS);
    window.dispatchEvent(new Event('online'));
    await bg.settle();
    expect(calls.length).toBe(1);

    // After re-login it resumes.
    respond = defaultRespond;
    bg.resumeAfterLogin();
    await bg.settle();
    expect(await store.getPendingOutbox()).toEqual([]);
  });

  it('logout wipe: shutdownAllSync waits for the running pass, then nothing runs again', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    respond = async (call) => {
      if (call.url.includes('/api/sync/push')) await gate;
      return defaultRespond(call);
    };
    await store.addLocalRecord(makeRecord('rec-A', 'inc-A'));
    const shutdownSpy = vi.spyOn(store, 'shutdown');
    bg = new BackgroundSync(store, 'u-bg');
    cleanups.push(bg.register());
    bg.start();
    await vi.waitFor(() => expect(pushes().length).toBe(1));

    const done = shutdownAllSync();
    await new Promise((r) => setTimeout(r, 10));
    // The pass is still in flight: the store must not be closed under it.
    expect(shutdownSpy).not.toHaveBeenCalled();
    release();
    await done;
    expect(shutdownSpy).toHaveBeenCalledTimes(1);

    const before = calls.length;
    window.dispatchEvent(new Event('online'));
    await new Promise((r) => setTimeout(r, 10));
    expect(calls.length).toBe(before);
  });

  it('announces its pass per incident so a provider can wait for it', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    respond = async (call) => {
      if (call.url.includes('/api/sync/push')) await gate;
      return defaultRespond(call);
    };
    await store.addLocalRecord(makeRecord('rec-A', 'inc-A'));
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await vi.waitFor(() => expect(pushes().length).toBe(1));
    expect(backgroundPassFor('inc-A')).toBeInstanceOf(Promise);
    expect(backgroundPassFor('inc-B')).toBeNull();
    release();
    await bg.settle();
    expect(backgroundPassFor('inc-A')).toBeNull();
  });

  it('counts pending entries across all incidents', async () => {
    await store.addLocalRecord(makeRecord('r1', 'inc-A'));
    await store.addLocalRecord(makeRecord('r2', 'inc-B'));
    bg = new BackgroundSync(store, 'u-bg');
    expect(await bg.pendingCount()).toBe(2);
  });

  it('requeues entries wrongly rejected as "incidentId mismatch" and pushes them under their own incident', async () => {
    await store.addLocalRecord(makeRecord('rec-B', 'inc-B'));
    await store.markOutboxRejected('rec-B', 'record rec-B: incidentId mismatch');
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    expect(pushes().map((c) => [c.body.incidentId, c.body.records[0].id])).toEqual([
      ['inc-B', 'rec-B'],
    ]);
    expect(await store.getOutbox()).toEqual([]);
  });

  it('skips an incident for 10 minutes after a 403, then tries again', async () => {
    vi.useFakeTimers({
      toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval', 'Date'],
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    respond = (call) => {
      if (call.url.includes('/api/sync/push') && call.body.incidentId === 'inc-gone') {
        return { ok: false, status: 403, json: async () => ({}) } as unknown as Response;
      }
      return defaultRespond(call);
    };
    await store.addLocalRecord(makeRecord('rec-gone', 'inc-gone'));
    bg = new BackgroundSync(store, 'u-bg');
    bg.start();
    await bg.settle();
    const gonePushes = () => pushes().filter((c) => c.body.incidentId === 'inc-gone').length;
    expect(gonePushes()).toBe(1);
    const skipWarnings = () =>
      warn.mock.calls.filter((c) => String(c[0]).includes('inc-gone')).length;
    expect(skipWarnings()).toBe(1);

    // Ticks inside the 10 minutes: skipped, and no new log line per tick.
    await vi.advanceTimersByTimeAsync(BackgroundSync.FORBIDDEN_SKIP_MS - 60_000);
    await bg.settle();
    expect(gonePushes()).toBe(1);
    expect(skipWarnings()).toBe(1);

    // After 10 minutes it is tried again; the record is still pending.
    await vi.advanceTimersByTimeAsync(60_000 + BackgroundSync.INTERVAL_MS);
    await bg.settle();
    expect(gonePushes()).toBe(2);
    expect((await store.getPendingOutbox()).map((e) => e.id)).toEqual(['rec-gone']);
  });

  it('counts rejected entries across all incidents', async () => {
    await store.addLocalRecord(makeRecord('r1', 'inc-A'));
    await store.addLocalRecord(makeRecord('r2', 'inc-B'));
    await store.markOutboxRejected('r1', 'bad');
    bg = new BackgroundSync(store, 'u-bg');
    expect(await bg.problemCount()).toBe(1);
    expect(await bg.pendingCount()).toBe(1);
  });
});
