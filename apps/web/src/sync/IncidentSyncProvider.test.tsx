// B2: one shared LocalStore + SyncEngine per open incident.
import { StrictMode } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { render, cleanup, waitFor } from '@testing-library/react';
import '../testMockDexie.js';
import { SyncEngine } from '../syncEngine.js';
import type { LocalStore } from '../localStore.js';
import { newRecord, hlcInitialState } from '@stabsstod/shared';
import { trackBackgroundPass } from './activeSync.js';
import {
  IncidentSyncProvider,
  useIncidentSync,
  type IncidentSync,
} from './IncidentSyncProvider.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

class MockEventSource {
  static instances: MockEventSource[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor() {
    MockEventSource.instances.push(this);
  }
  addEventListener(): void {}
  close(): void {
    this.closed = true;
  }
}

function jsonResponse(body: unknown) {
  return { ok: true, status: 200, json: async () => body } as unknown as Response;
}

const seen: IncidentSync[] = [];
function Probe() {
  seen.push(useIncidentSync());
  return null;
}

describe('IncidentSyncProvider (B2)', () => {
  beforeEach(() => {
    seen.length = 0;
    MockEventSource.instances = [];
    vi.stubGlobal('EventSource', MockEventSource as any);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ records: [], nextSince: 0, hasMore: false, results: [] })),
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('gives every consumer the same store and stops the engine on unmount', async () => {
    const stopSpy = vi.spyOn(SyncEngine.prototype, 'stop');
    const { unmount } = render(
      <IncidentSyncProvider incidentId="inc-b2" userId="user-b2">
        <Probe />
        <Probe />
      </IncidentSyncProvider>,
    );
    expect(seen.length).toBeGreaterThanOrEqual(2);
    const stores = new Set<LocalStore>(seen.map((s) => s.store));
    expect(stores.size).toBe(1);
    expect(seen[0].incidentId).toBe('inc-b2');
    await waitFor(() => expect(MockEventSource.instances.length).toBe(1));

    unmount();
    expect(stopSpy).toHaveBeenCalled();
    expect(MockEventSource.instances.every((es) => es.closed)).toBe(true);
  });

  it('throws when used outside the provider', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Probe />)).toThrow(/IncidentSyncProvider/);
  });

  it('keeps the engine running after a StrictMode unmount/remount', async () => {
    const startSpy = vi.spyOn(SyncEngine.prototype, 'start');
    render(
      <StrictMode>
        <IncidentSyncProvider incidentId="inc-strict" userId="user-strict">
          <Probe />
        </IncidentSyncProvider>
      </StrictMode>,
    );
    // StrictMode runs effects mount -> unmount -> mount: start, stop, start.
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(2));
    const engine = startSpy.mock.instances[1] as unknown as SyncEngine;
    expect(engine.running).toBe(true);
    // Exactly one live SSE connection after the remount.
    await waitFor(() =>
      expect(MockEventSource.instances.filter((es) => !es.closed).length).toBe(1),
    );
  });

  it('pushes a local write through the shared engine', async () => {
    const fetchMock = globalThis.fetch as unknown as ReturnType<typeof vi.fn>;
    render(
      <IncidentSyncProvider incidentId="inc-push" userId="user-push">
        <Probe />
      </IncidentSyncProvider>,
    );
    const store = seen[0].store;
    const { record } = newRecord({
      entityId: 'log-1',
      entityType: 'log_entry',
      incidentId: 'inc-push',
      parentIds: [],
      functionId: null,
      authorId: 'user-push',
      deviceId: 'dev-1',
      schemaVersion: 1,
      payload: {
        text: 'hello',
        category: 'info',
        eventTime: new Date().toISOString(),
        visibility: 'incident',
      },
      createdAtClient: new Date().toISOString(),
      kind: 'put',
      state: hlcInitialState(),
    });
    await store.addLocalRecord(record);
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some((call: unknown[]) => String(call[0]).includes('/api/sync/push')),
      ).toBe(true),
    );
  });

  it('waits for a background pass on the same incident before starting (B13)', async () => {
    const startSpy = vi.spyOn(SyncEngine.prototype, 'start');
    let release!: () => void;
    trackBackgroundPass('inc-bg', new Promise<void>((r) => (release = r)));
    render(
      <IncidentSyncProvider incidentId="inc-bg" userId="user-bg">
        <Probe />
      </IncidentSyncProvider>,
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startSpy).not.toHaveBeenCalled();
    release();
    await waitFor(() => expect(startSpy).toHaveBeenCalledTimes(1));
  });

  it('does not start after unmount while it was waiting for a background pass', async () => {
    const startSpy = vi.spyOn(SyncEngine.prototype, 'start');
    let release!: () => void;
    trackBackgroundPass('inc-bg2', new Promise<void>((r) => (release = r)));
    const { unmount } = render(
      <IncidentSyncProvider incidentId="inc-bg2" userId="user-bg">
        <Probe />
      </IncidentSyncProvider>,
    );
    unmount();
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(startSpy).not.toHaveBeenCalled();
  });
});
