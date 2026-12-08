import { render, screen, cleanup, waitFor } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n.ts';
import { AuthProvider, useAuth } from './AuthContext.js';
import { LocalStore } from '../localStore.js';
import '../testMockDexie.js';
import { SyncEngine } from '../syncEngine.js';
import { IncidentSyncProvider } from '../sync/IncidentSyncProvider.js';
import { MockBroadcastChannel } from '../sync/testBroadcastChannel.js';
import { registerBackgroundSync } from '../sync/activeSync.js';

const STORAGE_KEY = 'stabsstod-auth-user';
const USER = { id: 'u1', username: 'admin', role: 'admin' as const, mustChangePassword: false };

function storedUser(): unknown {
  const raw = localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
}

function Probe() {
  const { user, loading, login, logout, changePassword, logoutError } = useAuth();
  return (
    <div>
      <span data-testid="logout-error">{String(logoutError)}</span>
      <span data-testid="loading">{String(loading)}</span>
      <span data-testid="user">{user ? user.username : 'none'}</span>
      <span data-testid="must-change">{user ? String(user.mustChangePassword) : 'n/a'}</span>
      <button onClick={() => void login('admin', 'pw')}>login</button>
      <button onClick={() => void logout()}>logout</button>
      <button onClick={() => void logout({ wipeLocal: true })}>logout-wipe</button>
      <button onClick={() => void logout({ wipeLocal: false })}>logout-keep</button>
      <button onClick={() => void changePassword('old', 'new')}>change-password</button>
    </div>
  );
}

function renderProbe() {
  return render(
    <I18nextProvider i18n={i18n}>
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </I18nextProvider>,
  );
}

async function waitForAuthSettled(): Promise<void> {
  await waitFor(() => expect(screen.getByTestId('loading')).toHaveTextContent('false'));
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('AuthProvider (offline-first session)', () => {
  it('stores the user when /api/auth/me succeeds', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ user: USER }) }));
    renderProbe();
    await screen.findByText('admin');
    expect(storedUser()).toEqual({ ...USER });
  });

  it('restores the stored user when /api/auth/me fails (offline)', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await screen.findByText('admin');
  });

  it('stays signed out when offline with no stored user', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(storedUser()).toBeNull();
  });

  it('signs out and clears storage when /api/auth/me reports 401', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', async () => ({
      ok: false,
      status: 401,
      json: async () => ({ error: 'not authenticated' }),
    }));
    renderProbe();
    await waitForAuthSettled();
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    expect(storedUser()).toBeNull();
  });

  it('login stores the returned user', async () => {
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/login')) {
        return { ok: true, status: 200, json: async () => ({ user: USER }) };
      }
      if (url.includes('/api/auth/me')) {
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'not authenticated' }),
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    renderProbe();
    await waitForAuthSettled();
    await screen.getByText('login').click();
    await screen.findByText('admin');
    expect(storedUser()).toEqual({ ...USER });
  });

  it('changePassword clears mustChangePassword and persists it', async () => {
    const pending = { ...USER, mustChangePassword: true };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(pending));
    vi.stubGlobal('fetch', async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/me')) {
        return { ok: true, status: 200, json: async () => ({ user: pending }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    });
    renderProbe();
    await waitForAuthSettled();
    expect(screen.getByTestId('must-change')).toHaveTextContent('true');
    await screen.getByText('change-password').click();
    await waitFor(() => expect(screen.getByTestId('must-change')).toHaveTextContent('false'));
    expect(storedUser()).toMatchObject({ mustChangePassword: false });
  });

  it('logout clears state and storage even when offline', async () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    expect(screen.getByTestId('user')).toHaveTextContent('admin');
    await screen.getByText('logout').click();
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'));
    expect(storedUser()).toBeNull();
  });

  it('logout({ wipeLocal: true }) deletes the local store', async () => {
    const del = vi.spyOn(LocalStore.prototype, 'delete').mockResolvedValue(undefined);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    await screen.getByText('logout-wipe').click();
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'));
    expect(del).toHaveBeenCalledTimes(1);
    del.mockRestore();
  });

  it('logout({ wipeLocal: false }) keeps the local store', async () => {
    const del = vi.spyOn(LocalStore.prototype, 'delete').mockResolvedValue(undefined);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    await screen.getByText('logout-keep').click();
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'));
    expect(del).not.toHaveBeenCalled();
    del.mockRestore();
  });

  it('logout with wipe stops running engines before deleting the local store', async () => {
    const order: string[] = [];
    vi.spyOn(SyncEngine.prototype, 'stop').mockImplementation(() => void order.push('stop'));
    vi.spyOn(LocalStore.prototype, 'shutdown').mockImplementation(async () => void order.push('close'));
    const del = vi
      .spyOn(LocalStore.prototype, 'delete')
      .mockImplementation(async () => void order.push('delete'));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    vi.stubGlobal('EventSource', class { close() {} addEventListener() {} });
    render(
      <I18nextProvider i18n={i18n}>
        <AuthProvider>
          <Probe />
          <IncidentSyncProvider incidentId="inc-x" userId={USER.id}>
            <span />
          </IncidentSyncProvider>
        </AuthProvider>
      </I18nextProvider>,
    );
    await waitForAuthSettled();
    order.length = 0;
    await screen.getByText('logout-wipe').click();
    await waitFor(() => expect(del).toHaveBeenCalled());
    expect(order.indexOf('stop')).toBeGreaterThanOrEqual(0);
    expect(order.indexOf('close')).toBeGreaterThan(order.indexOf('stop'));
    expect(order.indexOf('delete')).toBeGreaterThan(order.indexOf('close'));
    vi.restoreAllMocks();
  });

  it('reports an error when the wipe fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(LocalStore.prototype, 'delete').mockRejectedValue(new Error('boom'));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    await screen.getByText('logout-wipe').click();
    await waitFor(() => expect(screen.getByTestId('logout-error')).toHaveTextContent('true'));
    expect(screen.getByTestId('user')).toHaveTextContent('none');
    vi.restoreAllMocks();
  });

  it('logout with wipe tells other tabs before deleting (B13 fix round 1)', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const order: string[] = [];
    const del = vi
      .spyOn(LocalStore.prototype, 'delete')
      .mockImplementation(async () => void order.push('delete'));
    const otherTab = new MockBroadcastChannel('stabsstod-auth');
    otherTab.onmessage = () => void order.push('other-tab-told');
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    await screen.getByText('logout-wipe').click();
    await waitFor(() => expect(del).toHaveBeenCalled());
    expect(MockBroadcastChannel.posted).toContainEqual({
      name: 'stabsstod-auth',
      data: expect.objectContaining({ type: 'wipe', userId: USER.id }),
    });
    await waitFor(() => expect(order).toContain('other-tab-told'));
    MockBroadcastChannel.reset();
    vi.restoreAllMocks();
  });

  it('a wipe announced by another tab stops sync here and signs out (B13 fix round 1)', async () => {
    vi.stubGlobal('BroadcastChannel', MockBroadcastChannel);
    const del = vi.spyOn(LocalStore.prototype, 'delete').mockResolvedValue(undefined);
    localStorage.setItem(STORAGE_KEY, JSON.stringify(USER));
    vi.stubGlobal('fetch', () => Promise.reject(new Error('failed to fetch')));
    renderProbe();
    await waitForAuthSettled();
    expect(screen.getByTestId('user')).toHaveTextContent('admin');
    const fakeStore = new LocalStore({ userId: USER.id });
    const shutdown = vi.spyOn(fakeStore, 'shutdown');
    const bg = { stop: vi.fn(), settle: vi.fn(async () => {}) };
    const unregister = registerBackgroundSync(bg, fakeStore);

    // A wipe for another user is ignored.
    new MockBroadcastChannel('stabsstod-auth').postMessage({ type: 'wipe', userId: 'someone-else' });
    await new Promise((r) => setTimeout(r, 10));
    expect(bg.stop).not.toHaveBeenCalled();

    new MockBroadcastChannel('stabsstod-auth').postMessage({ type: 'wipe', userId: USER.id });
    await waitFor(() => expect(screen.getByTestId('user')).toHaveTextContent('none'));
    expect(bg.stop).toHaveBeenCalled();
    expect(shutdown).toHaveBeenCalled();
    // This tab does not delete: the announcing tab does.
    expect(del).not.toHaveBeenCalled();
    unregister();
    MockBroadcastChannel.reset();
    vi.restoreAllMocks();
  });
});
