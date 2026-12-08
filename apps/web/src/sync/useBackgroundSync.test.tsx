// B13: the Layout hook that runs BackgroundSync for the logged-in user, and
// the header indicator with the total pending count.
import '../testMockDexie.js';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import type { RecordEnvelope } from '@stabsstod/shared';
import i18n from '../i18n.ts';
import { LocalStore } from '../localStore.js';
import { useBackgroundSync } from './useBackgroundSync.js';
import { GlobalSyncIndicator } from './GlobalSyncIndicator.js';
import { shutdownAllSync } from './activeSync.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

// Several LocalStore instances for one user must see the same data (as with
// real Dexie): share one mock database per name.
const BaseMockDexie = (globalThis as any).__TEST_DEXIE__;
const sharedDbs = new Map<string, unknown>();
(globalThis as any).__TEST_DEXIE__ = function SharedMockDexie(name: string) {
  if (!sharedDbs.has(name)) sharedDbs.set(name, new BaseMockDexie(name));
  return sharedDbs.get(name);
};

function makeRecord(id: string, incidentId: string): RecordEnvelope {
  return {
    id,
    entityId: `entity-${id}`,
    entityType: 'log_entry',
    incidentId,
    parentIds: [],
    functionId: null,
    authorId: 'u',
    deviceId: 'dev-1',
    hlc: '000000000000001-00001-dev-1',
    createdAtClient: new Date().toISOString(),
    kind: 'put',
    schemaVersion: 1,
    payload: {
      text: 'x',
      category: 'info',
      eventTime: new Date().toISOString(),
      visibility: 'incident',
    },
  };
}

describe('useBackgroundSync (B13)', () => {
  let failFetch = false;
  beforeEach(() => {
    failFetch = false;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: any, init?: any) => {
        if (failFetch) throw new TypeError('Failed to fetch');
        const url = String(input);
        if (url.includes('/api/sync/push')) {
          const body = JSON.parse(String(init.body));
          return {
            ok: true,
            status: 200,
            json: async () => ({ results: body.records.map(() => ({ status: 'accepted' })) }),
          } as unknown as Response;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ records: [], nextSince: 0, hasMore: false }),
        } as unknown as Response;
      }),
    );
  });
  afterEach(async () => {
    await shutdownAllSync();
    vi.unstubAllGlobals();
  });

  it('pushes another incident\'s pending record and reports the count going to 0', async () => {
    const seed = new LocalStore({ userId: 'u-hook-1' });
    await seed.addLocalRecord(makeRecord('rec-hook', 'inc-hook'));
    const { result } = renderHook(() => useBackgroundSync('u-hook-1', false));
    await waitFor(() =>
      expect(
        (globalThis.fetch as any).mock.calls.some((c: unknown[]) =>
          String(c[0]).includes('/api/sync/push'),
        ),
      ).toBe(true),
    );
    await waitFor(async () => expect(await seed.getPendingOutbox()).toEqual([]));
    await waitFor(() => expect(result.current).toEqual({ pendingTotal: 0, problemTotal: 0 }));
    await seed.close();
  });

  it('reports the total pending count across incidents while offline', async () => {
    failFetch = true;
    const seed = new LocalStore({ userId: 'u-hook-2' });
    await seed.addLocalRecord(makeRecord('r1', 'inc-1'));
    await seed.addLocalRecord(makeRecord('r2', 'inc-2'));
    await seed.addLocalRecord(makeRecord('r3', 'inc-3'));
    await seed.markOutboxRejected('r3', 'bad');
    const { result } = renderHook(() => useBackgroundSync('u-hook-2', false));
    await waitFor(() => expect(result.current).toEqual({ pendingTotal: 2, problemTotal: 1 }));
    await seed.close();
  });

  it('does nothing without a user', () => {
    const { result } = renderHook(() => useBackgroundSync(null, false));
    expect(result.current).toEqual({ pendingTotal: 0, problemTotal: 0 });
    expect(globalThis.fetch).not.toHaveBeenCalled();
  });
});

describe('GlobalSyncIndicator (B13)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('sv');
  });

  function renderIt(isOnline: boolean, pendingTotal: number, problemTotal = 0) {
    return render(
      <I18nextProvider i18n={i18n}>
        <GlobalSyncIndicator
          isOnline={isOnline}
          pendingTotal={pendingTotal}
          problemTotal={problemTotal}
        />
      </I18nextProvider>,
    );
  }

  it('shows the offline banner with the total pending count', () => {
    renderIt(false, 3);
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.getByText('3 ej synkade')).toBeInTheDocument();
  });

  it('shows the pending count online too when something waits', async () => {
    await i18n.changeLanguage('en');
    renderIt(true, 2);
    expect(screen.queryByText('Offline')).toBeNull();
    expect(screen.getByText('2 not synced')).toBeInTheDocument();
  });

  it('shows nothing online with nothing pending; offline without count', () => {
    const { container } = renderIt(true, 0);
    expect(container.textContent).toBe('');
    renderIt(false, 0);
    expect(screen.getByText('Offline')).toBeInTheDocument();
    expect(screen.queryByText(/ej synkade/)).toBeNull();
  });

  it('shows sync problems across incidents, online and offline (B13 fix round 1)', () => {
    renderIt(true, 0, 2);
    expect(screen.getByText('2 synkproblem')).toBeInTheDocument();
    cleanup();
    renderIt(false, 1, 3);
    expect(screen.getByText('1 ej synkade')).toBeInTheDocument();
    expect(screen.getByText('3 synkproblem')).toBeInTheDocument();
  });
});
